// video/hero/render.mjs — render the landing hero backdrop from HTML → looping video.
//
// Pipeline (the "Hyperframes model": write HTML, render video):
//   composition.html  --Playwright headless Chromium-->  PNG frames
//   PNG frames         --ffmpeg-->  hero.webm (VP9) + hero.mp4 (H.264) + poster
//
// Why this stack (deviation from the idea doc's line-item "Remotion for hero",
// idea-html-video-generation.md): the doc's core thesis is HTML compositions,
// and it flags Remotion's React pipeline + non-MIT licence as a poor fit. This
// uses the repo's ALREADY-PRESENT Playwright devDependency + system ffmpeg, so
// it adds ZERO new bundle/dependency weight and nothing can leak into the app
// build. The composition is deterministic (window.seek(t)), so output is
// reproducible frame-for-frame.
//
// Re-render:   bun run gen:hero
// Tunables:    env FPS, DURATION, WIDTH, HEIGHT, CRF_WEBM, CRF_MP4
// Output:      public/hero/hero.webm, hero.mp4, hero-poster.jpg

import { chromium } from 'playwright';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '..', 'public', 'hero');

const FPS = +(process.env.FPS || 24);
const DURATION = +(process.env.DURATION || 10); // seconds, one seamless loop
const WIDTH = +(process.env.WIDTH || 1600);
const HEIGHT = +(process.env.HEIGHT || 900);
const CRF_WEBM = +(process.env.CRF_WEBM || 36);
const CRF_MP4 = +(process.env.CRF_MP4 || 28);
const TOTAL = FPS * DURATION;
const POSTER_FRAME = Math.round(TOTAL * 0.28); // a frame with the pulse near the fork

function ff(args) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdio: 'inherit',
  });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + args.join(' '));
}
const kb = (p) => (statSync(p).size / 1024).toFixed(0);

async function main() {
  if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });
  const frames = mkdtempSync(join(tmpdir(), 'cynario-hero-'));
  console.log(`Rendering ${TOTAL} frames @ ${WIDTH}x${HEIGHT} (${FPS}fps × ${DURATION}s)…`);

  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  // set the render flag BEFORE the page's inline script parses (disables the
  // live preview rAF loop so frames are driven only by seek()).
  await page.addInitScript(() => {
    window.__render = true;
  });
  await page.goto(pathToFileURL(join(HERE, 'composition.html')).href);
  await page.evaluate(([w, h]) => window.__hero.size(w, h, 1), [WIDTH, HEIGHT]);

  for (let i = 0; i < TOTAL; i++) {
    const t = i / TOTAL; // [0,1) — last frame flows into the first
    await page.evaluate((tt) => window.seek(tt), t);
    await page.screenshot({
      path: join(frames, `f${String(i).padStart(4, '0')}.png`),
      clip: { x: 0, y: 0, width: WIDTH, height: HEIGHT },
    });
    if (i % 24 === 0) process.stdout.write(`  ${i}/${TOTAL}\r`);
  }
  await browser.close();
  console.log(`  ${TOTAL}/${TOTAL} frames rendered.        `);

  const pat = join(frames, 'f%04d.png');
  console.log('Encoding hero.webm (VP9)…');
  ff([
    '-framerate', String(FPS), '-i', pat,
    '-c:v', 'libvpx-vp9', '-crf', String(CRF_WEBM), '-b:v', '0',
    '-pix_fmt', 'yuv420p', '-an', '-row-mt', '1',
    join(OUT, 'hero.webm'),
  ]);
  console.log('Encoding hero.mp4 (H.264)…');
  ff([
    '-framerate', String(FPS), '-i', pat,
    '-c:v', 'libx264', '-crf', String(CRF_MP4), '-preset', 'veryslow',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an',
    join(OUT, 'hero.mp4'),
  ]);
  console.log('Exporting hero-poster.jpg…');
  ff([
    '-i', join(frames, `f${String(POSTER_FRAME).padStart(4, '0')}.png`),
    '-q:v', '4', join(OUT, 'hero-poster.jpg'),
  ]);

  rmSync(frames, { recursive: true, force: true });

  const webm = join(OUT, 'hero.webm');
  const mp4 = join(OUT, 'hero.mp4');
  const poster = join(OUT, 'hero-poster.jpg');
  const total = (statSync(webm).size + statSync(mp4).size) / 1024 / 1024;
  console.log('\nDone:');
  console.log(`  hero.webm        ${kb(webm)} KB`);
  console.log(`  hero.mp4         ${kb(mp4)} KB`);
  console.log(`  hero-poster.jpg  ${kb(poster)} KB`);
  console.log(`  video total      ${total.toFixed(2)} MB (target < 2.5 MB)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
