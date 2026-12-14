// scripts/capture-marketplace-shots.mjs — capture the marketplace trust/verify
// documentation shots (dd-2026-07-09-marketplace-federation-ia.md §4.4).
//
// Four shots, driving the REAL app (no mockups):
//   • marketplace-browse.png            — /marketplace, the shelf.
//   • marketplace-sources.png           — /marketplace/sources: the per-source
//     integrity line + the "How sources & trust work" help link.
//   • marketplace-detail-official.png   — /scenario?id=<bundled Example>: the
//     honest OFFICIAL provenance line ("ships with the app, not independently
//     signed").
//   • marketplace-detail-thirdparty.png — /scenario?id=<a seeded FILE-source
//     entry>: the honest THIRD-PARTY / inline-basis provenance panel (declares
//     a hash+sig, but travels inline so neither is independently checked —
//     real behavior of resolveContent(), never invented).
//
// The third-party entry is seeded as an already-imported, already-TRUSTED file
// source (mirrors what a recipient sees after add-by-file → grant trust) so
// the shots show the settled state, not the add flow itself. Its hash/sig/key
// are realistic-looking random hex — inline content is never checked against
// them either way, so what matters for the shot is the vocabulary, not the
// bytes.
//
// Run:      bun scripts/capture-marketplace-shots.mjs
// Tunables: env PORT (default 4331), WIDTH/HEIGHT, THEMES (csv, default "dark").
//           THEMES=light,dark also produces the light-mode set for review —
//           only the "dark" set is wired into the docs guide by default.
// Output:   docs-site/src/assets/marketplace/<shot>[-light].png

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import thirdPartyScenario from './fixtures/first-response.scenario.json' with { type: 'json' };

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'docs-site', 'src', 'assets', 'marketplace');

const PORT = +(process.env.PORT || 4331);
const BASE = `http://localhost:${PORT}`;
const WIDTH = +(process.env.WIDTH || 1360);
const HEIGHT = +(process.env.HEIGHT || 920);
const THEMES = (process.env.THEMES || 'dark').split(',').map((s) => s.trim());
const MAX_KB = 300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hex = (n) => randomBytes(n).toString('hex');

const OFFICIAL_SCENARIO_ID = 'sample-phishing-demo'; // SAMPLE_SCENARIO_ID in src/lib/sampleScenario.ts
const THIRDPARTY_SCENARIO_ID = thirdPartyScenario.id;
const THIRDPARTY_SOURCE_ID = 'src-demo-org';

async function waitForServer(url, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`dev server never became ready at ${url}`);
}

async function recompress(pngPath) {
  let buf = await sharp(pngPath).png({ compressionLevel: 9, palette: true }).toBuffer();
  if (buf.length > MAX_KB * 1024) {
    buf = await sharp(pngPath)
      .png({ compressionLevel: 9, palette: true, quality: 78, colors: 128 })
      .toBuffer();
  }
  writeFileSync(pngPath, buf);
  return (buf.length / 1024).toFixed(0);
}

async function shootTheme(browser, theme, sizes) {
  const suffix = theme === 'dark' ? '' : `-${theme}`;
  const context = await browser.newContext({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
    colorScheme: theme,
  });

  const thirdPartySource = {
    id: THIRDPARTY_SOURCE_ID,
    name: 'Acme Security Team',
    trust: 'org',
    trusted: true,
    note: 'Imported from a file, trusted',
    bundledEntries: [
      {
        id: THIRDPARTY_SCENARIO_ID,
        title: thirdPartyScenario.meta.title,
        description: thirdPartyScenario.meta.description,
        tags: thirdPartyScenario.meta.tags,
        author: thirdPartyScenario.meta.author,
        source: THIRDPARTY_SOURCE_ID,
        hash: hex(32),
        sig: hex(64),
        publicKey: hex(32),
        thumbnail: { kind: 'auto' },
        difficulty: 'intermediate',
        estimatedMinutes: 12,
        published: '2026-07-02',
        updated: '2026-08-09',
        durationMinutes: 30,
        categoryIds: ['incident-response'],
        publisherTags: ['travel', 'device-loss'],
        featured: true,
        content: thirdPartyScenario,
      },
    ],
  };

  await context.addInitScript(
    ([themeName, sources]) => {
      try {
        localStorage.setItem('cynario_theme', themeName);
        localStorage.setItem('cynario_marketplace_sources', JSON.stringify(sources));
      } catch (e) {
        console.error('seed failed', e);
      }
    },
    [theme, [thirdPartySource]]
  );

  context.setDefaultTimeout(60000);
  const page = await context.newPage();

  // ── browse ──
  await page.goto(`${BASE}/marketplace`, { waitUntil: 'networkidle' });
  await sleep(900);
  let p = join(OUT, `marketplace-browse${suffix}.png`);
  await page.screenshot({ path: p, fullPage: false });
  sizes.push([`marketplace-browse${suffix}.png`, await recompress(p)]);

  // ── sources ──
  await page.goto(`${BASE}/marketplace/sources`, { waitUntil: 'networkidle' });
  await sleep(900);
  p = join(OUT, `marketplace-sources${suffix}.png`);
  await page.screenshot({ path: p, fullPage: true });
  sizes.push([`marketplace-sources${suffix}.png`, await recompress(p)]);

  // ── detail: official (bundled Example) ──
  await page.goto(`${BASE}/scenario?id=${OFFICIAL_SCENARIO_ID}`, { waitUntil: 'networkidle' });
  await sleep(1100);
  p = join(OUT, `marketplace-detail-official${suffix}.png`);
  await page.screenshot({ path: p, fullPage: true });
  sizes.push([`marketplace-detail-official${suffix}.png`, await recompress(p)]);

  // ── detail: third-party (seeded, trusted file source, inline basis) ──
  await page.goto(`${BASE}/scenario?id=${THIRDPARTY_SCENARIO_ID}`, { waitUntil: 'networkidle' });
  await sleep(1100);
  p = join(OUT, `marketplace-detail-thirdparty${suffix}.png`);
  await page.screenshot({ path: p, fullPage: true });
  sizes.push([`marketplace-detail-thirdparty${suffix}.png`, await recompress(p)]);

  await context.close();
}

async function main() {
  mkdirSync(OUT, { recursive: true });

  console.log(`Starting dev server on :${PORT}…`);
  const astroBin = join(ROOT, 'node_modules', '.bin', 'astro');
  const server = spawn(astroBin, ['dev', '--port', String(PORT)], {
    cwd: ROOT,
    stdio: 'ignore',
    env: process.env,
  });
  const cleanup = () => {
    try {
      server.kill('SIGTERM');
    } catch {
      /* already gone */
    }
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(1);
  });

  try {
    await waitForServer(`${BASE}/marketplace`);
    const browser = await chromium.launch({ args: ['--no-sandbox'] });
    const sizes = [];
    for (const theme of THEMES) {
      console.log(`Theme: ${theme}`);
      await shootTheme(browser, theme, sizes);
    }
    await browser.close();

    console.log('\nDone. Shots written to docs-site/src/assets/marketplace/:');
    for (const [name, kb] of sizes) console.log(`  ${name.padEnd(34)} ${kb} KB`);
    const over = sizes.filter(([, kb]) => +kb > MAX_KB);
    if (over.length) console.warn(`\n⚠ ${over.length} shot(s) over ${MAX_KB} KB.`);
  } finally {
    cleanup();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
