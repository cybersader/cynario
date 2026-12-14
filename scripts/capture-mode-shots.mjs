// scripts/capture-mode-shots.mjs — capture the per-Mode documentation shots.
//
// For each authoring Mode (Decision, Slides, Quiz, Video, Custom — the full
// five-Mode set) this captures a PAIR of images:
//   • <mode>-authoring.png — the Scene-editor workspace: the mode bar, the markup
//     source (left), and the lens rail + live preview (right).
//   • <mode>-play.png       — the same Scene RENDERED in the player (what a learner
//     sees: choice buttons / the slides deck / graded choices / the video stage /
//     the raw Custom render).
// Decision and Quiz additionally get a THIRD shot, <mode>-insert-block.png — the
// Insert-block menu open, since both headline "Multiple choice" under "For this
// mode" (see authoring-modes.mdx); Slides/Video/Custom don't headline a block
// there, so their per-mode walkthrough pages describe that step in honest text
// instead of a near-duplicate screenshot.
//
// Why this stack (mirrors video/hero/render.mjs): it reuses the repo's already-
// present Playwright dev-dependency + system ffmpeg, so it adds ZERO new bundle
// weight. It drives the REAL Astro/Svelte app (a self-contained demo scenario is
// seeded into localStorage, then the builder + player render it) — no mockups.
//
// Run:      bun scripts/capture-mode-shots.mjs
// Tunables: env PORT (dev server, default 4330), WIDTH/HEIGHT, MODES (csv).
// Output:   docs-site/src/assets/modes/<mode>-authoring.png, <mode>-play.png,
//           (decision|quiz)-insert-block.png
//           (dark theme, 1360×920 @1x, sharp-recompressed to keep each < 300 KB)
//
// The demo scenario is intentionally generic incident-response training content
// (defanged): a phishing-triage walk with one Scene per Mode, including a Custom
// Scene that fires an onEnter rule (`setFlag escalated`), reads it back in a
// conditional block, and places an unplaced text capture (renders at the end).

import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, statSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'docs-site', 'src', 'assets', 'modes');
const PUBLIC_SHOTS = join(ROOT, 'public', 'mode-shots'); // temp video/poster (cleaned up)

const PORT = +(process.env.PORT || 4330);
const BASE = `http://localhost:${PORT}`;
const WIDTH = +(process.env.WIDTH || 1360);
const HEIGHT = +(process.env.HEIGHT || 920);
const MODES = (process.env.MODES || 'decision,slides,quiz,video,custom')
  .split(',')
  .map((s) => s.trim());
const SCENARIO_ID = 'mode-docs-shots';
const MAX_KB = 300;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The video stage sits behind a deliberate "Load video" gate (no auto-fetch).
// Click it so the frame + region overlays render, then let the poster paint.
async function loadVideoIfGated(page) {
  const btn = page.getByRole('button', { name: 'Load video' });
  const n = await btn.count();
  for (let i = 0; i < n; i++) {
    const b = btn.nth(i);
    if (await b.isVisible().catch(() => false)) await b.click().catch(() => {});
  }
  await sleep(2800);
}

// ── the demo scenario (deterministic ids so the driver can address each Scene) ──
function buildScenario() {
  const now = new Date().toISOString();
  const hub = 'sc-hub';
  const scenes = {
    decision: 'sc-decision',
    slides: 'sc-slides',
    quiz: 'sc-quiz',
    video: 'sc-video',
    custom: 'sc-custom',
  };
  const nodes = [
    {
      id: hub,
      type: 'start',
      position: { x: 60, y: 220 },
      data: {
        title: 'Incident Intake',
        content:
          '# Phishing Triage — Intake\n\nA report just landed in the abuse mailbox. Walk each stage of the response.',
        contentType: 'markdown',
        outputs: [
          { id: 'o-hub-d', type: 'button', label: 'Triage the alert →', order: 0 },
          { id: 'o-hub-s', type: 'button', label: 'Brief the team →', order: 1 },
          { id: 'o-hub-q', type: 'button', label: 'Check understanding →', order: 2 },
          { id: 'o-hub-v', type: 'button', label: 'Review the recording →', order: 3 },
          { id: 'o-hub-c', type: 'button', label: 'File the debrief →', order: 4 },
        ],
      },
    },
    {
      id: scenes.decision,
      type: 'decision',
      position: { x: 460, y: 20 },
      data: {
        title: 'Triage the Alert',
        sceneMode: 'decision',
        content:
          "# First Response\n\nAn analyst flags a suspicious message from `it-support@company-security.net`. Your org's real domain is `@yourcompany.com`.\n\n**What is your first move?**",
        contentType: 'markdown',
        outputs: [
          {
            id: 'o-d-quarantine',
            type: 'button',
            label: 'Quarantine the message org-wide',
            order: 0,
          },
          { id: 'o-d-ask', type: 'button', label: 'Ask the sender to confirm', order: 1 },
          { id: 'o-d-ignore', type: 'button', label: 'Mark it read and move on', order: 2 },
        ],
      },
    },
    {
      id: scenes.slides,
      type: 'node',
      position: { x: 460, y: 200 },
      data: {
        title: 'Brief the Team',
        sceneMode: 'slides',
        contentType: 'slides',
        content:
          '# Containment Briefing\n\nThree steps, one shared picture.\n\n---\n\n## 1. Detect\n\n- The lure spoofs IT support\n- Signal fired from the mail gateway\n- Severity: **elevated**\n\n---\n\n## 2. Contain\n\n- Pull the message from every inbox\n- Reset any credentials already entered\n- Block the sender domain\n\n---\n\n## 3. Recover\n\nConfirm the blast radius, notify affected users, and close the loop with a short write-up.',
        outputs: [{ id: 'o-s-next', type: 'button', label: 'Continue →', order: 0 }],
      },
    },
    {
      id: scenes.quiz,
      type: 'node',
      position: { x: 460, y: 380 },
      data: {
        title: 'Check Understanding',
        sceneMode: 'quiz',
        content:
          '# Spot the Tell\n\nThe sender address is `it-support@company-security.net`, but your org is `@yourcompany.com`.\n\n**What does the mismatched domain indicate?**',
        contentType: 'markdown',
        outputs: [
          {
            id: 'o-q-correct',
            type: 'button',
            label: 'A spoofed sender — treat it as phishing',
            order: 0,
            metadata: { mark: 'correct' },
          },
          {
            id: 'o-q-wrong',
            type: 'button',
            label: 'A normal internal notification',
            order: 1,
            metadata: { mark: 'wrong' },
          },
        ],
      },
    },
    {
      id: scenes.video,
      type: 'node',
      position: { x: 460, y: 560 },
      data: {
        title: 'Review the Recording',
        sceneMode: 'video',
        content:
          '# Walk the Recording\n\nClick a highlighted region on the screen capture to branch.',
        contentType: 'markdown',
        video: { src: '/mode-shots/sample-video.mp4', poster: '/mode-shots/poster.png' },
        outputs: [
          {
            id: 'o-v-header',
            type: 'area',
            label: 'The spoofed header',
            order: 0,
            presentations: {
              video: {
                v: 1,
                geometry: { kind: 'rect', x: 0.08, y: 0.14, width: 0.4, height: 0.2 },
                start: 0,
                end: null,
                color: 0,
              },
            },
          },
          {
            id: 'o-v-link',
            type: 'area',
            label: 'The credential-harvest link',
            order: 1,
            presentations: {
              video: {
                v: 1,
                geometry: { kind: 'rect', x: 0.54, y: 0.58, width: 0.38, height: 0.22 },
                start: 0,
                end: null,
                color: 1,
              },
            },
          },
        ],
      },
    },
    {
      id: scenes.custom,
      type: 'node',
      position: { x: 460, y: 740 },
      data: {
        title: 'File the Debrief',
        sceneMode: 'custom',
        content:
          '# File the Debrief\n\nRaw markup, a binding, and a Scene rule — nothing hidden. Arriving here fires a rule that flags the case; the note below is gated on it.\n\n{% if escalated %}\n\n🚨 **Escalating** — routed to the incident lead.\n\n{% else %}\n\nNo escalation needed — closing the case.\n\n{% endif %}',
        contentType: 'markdown',
        logic: {
          onEnter: [{ type: 'setFlag', var: 'escalated' }],
        },
        outputs: [
          {
            id: 'o-custom-note',
            type: 'text',
            label: 'One-line note for the incident lead',
            order: 0,
            input: { var: 'debriefNote', placeholder: 'What should the lead know first?' },
          },
          { id: 'o-custom-file', type: 'button', label: 'File and close', order: 1 },
        ],
      },
    },
  ];
  const edges = [
    { id: 'e-d', source: hub, target: scenes.decision, sourceHandle: 'o-hub-d' },
    { id: 'e-s', source: hub, target: scenes.slides, sourceHandle: 'o-hub-s' },
    { id: 'e-q', source: hub, target: scenes.quiz, sourceHandle: 'o-hub-q' },
    { id: 'e-v', source: hub, target: scenes.video, sourceHandle: 'o-hub-v' },
    { id: 'e-c', source: hub, target: scenes.custom, sourceHandle: 'o-hub-c' },
  ];
  return {
    scenario: {
      id: SCENARIO_ID,
      version: '2.0',
      startNodeId: hub,
      meta: {
        title: 'Mode Documentation Demo',
        description: 'One Scene per authoring Mode — the source for the docs screenshots.',
        author: 'Cynario',
        created: now,
        modified: now,
        tags: ['docs', 'modes'],
      },
      nodes,
      edges,
    },
    scenes,
  };
}

// ── a tiny, self-contained sample video + poster for the Video Mode stage ──
function makeSampleVideo() {
  mkdirSync(PUBLIC_SHOTS, { recursive: true });
  const mp4 = join(PUBLIC_SHOTS, 'sample-video.mp4');
  const png = join(PUBLIC_SHOTS, 'poster.png');
  // A 1280×720 "email client" mock frame: a header bar + a body with a link, so the
  // two clickable regions sit over meaningful content. 2s, silent, tiny.
  const vf = [
    'color=c=0x0f172a:s=1280x720:d=2',
    'drawbox=x=40:y=40:w=1200:h=90:color=0x1e293b:t=fill',
    "drawtext=text='From  it-support@company-security.net':x=70:y=72:fontsize=30:fontcolor=0xf8b4b4",
    'drawbox=x=40:y=170:w=1200:h=480:color=0x111827:t=fill',
    "drawtext=text='Your account needs re-verification.':x=90:y=230:fontsize=34:fontcolor=0xe5e7eb",
    "drawtext=text='Confirm your credentials here':x=700:y=470:fontsize=32:fontcolor=0x60a5fa",
  ].join(',');
  const r = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      vf,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      mp4,
    ],
    { stdio: 'inherit' }
  );
  if (r.status !== 0) throw new Error('ffmpeg failed to build the sample video');
  spawnSync(
    'ffmpeg',
    ['-y', '-hide_banner', '-loglevel', 'error', '-i', mp4, '-frames:v', '1', png],
    {
      stdio: 'inherit',
    }
  );
}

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
  // Keep each shot < 300 KB. Screenshots are already @1x; a lossless palette pass
  // usually suffices, but fall back to a light lossy pass for the busy ones.
  let buf = await sharp(pngPath).png({ compressionLevel: 9, palette: true }).toBuffer();
  if (buf.length > MAX_KB * 1024) {
    buf = await sharp(pngPath)
      .png({ compressionLevel: 9, palette: true, quality: 78, colors: 128 })
      .toBuffer();
  }
  writeFileSync(pngPath, buf);
  return (buf.length / 1024).toFixed(0);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  console.log('Building the sample video for the Video-Mode stage…');
  makeSampleVideo();

  const { scenario, scenes } = buildScenario();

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
    if (existsSync(PUBLIC_SHOTS)) rmSync(PUBLIC_SHOTS, { recursive: true, force: true });
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(1);
  });

  try {
    await waitForServer(`${BASE}/builder`);

    const browser = await chromium.launch({
      args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    });
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    });
    // Seed the demo scenario + dark theme BEFORE any page script runs.
    await context.addInitScript(
      ([id, scen]) => {
        try {
          localStorage.setItem('cynario_theme', 'dark');
          localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
          localStorage.setItem('cynario_scenario_' + id, JSON.stringify(scen));
        } catch (e) {
          console.error('seed failed', e);
        }
      },
      [SCENARIO_ID, scenario]
    );

    context.setDefaultTimeout(60000);
    const page = await context.newPage();
    const sizes = [];

    for (const mode of MODES) {
      const nodeId = scenes[mode];
      if (!nodeId) {
        console.warn(`skipping unknown mode "${mode}"`);
        continue;
      }

      // ── AUTHORING shot ──────────────────────────────────────────────────────
      await page.goto(`${BASE}/builder?id=${SCENARIO_ID}`, { waitUntil: 'networkidle' });
      const nodeSel = `.svelte-flow__node[data-id="${nodeId}"]`;
      await page.waitForSelector(nodeSel, { timeout: 45000 });
      await sleep(900); // let fitView settle
      await page.dblclick(nodeSel);
      // The editor section carries the mode tablist — anchor on it, screenshot the section.
      const tablist = page.getByRole('tablist', { name: 'Authoring mode' });
      await tablist.waitFor({ timeout: 45000 });
      const section = page.locator('section').filter({ has: tablist }).first();
      await sleep(1400); // markup CodeMirror + preview + (video) stage settle
      if (mode === 'video') await loadVideoIfGated(page);
      const aPath = join(OUT, `${mode}-authoring.png`);
      await section.screenshot({ path: aPath });
      const aKb = await recompress(aPath);
      sizes.push([`${mode}-authoring.png`, aKb]);
      console.log(`  ${mode}: authoring → ${aKb} KB`);

      // ── INSERT-BLOCK MENU shot (Decision + Quiz — both headline "Multiple choice"
      // under "For this mode", per authoring-modes.mdx) ─────────────────────────
      // The consolidated "Insert block" menu OPEN — its three groups (For this
      // mode, Everywhere, Place in this scene) with the `shows X; does Y` hints.
      // The panel is PORTALED to <body>, so a section screenshot would miss it;
      // capture a viewport clip spanning the union of the section + the open panel.
      if (mode === 'decision' || mode === 'quiz') {
        const trigger = page.getByRole('button', { name: /Insert block/ }).first();
        if (await trigger.count()) {
          await trigger.scrollIntoViewIfNeeded().catch(() => {});
          await trigger.click().catch(() => {});
          const menu = page.getByRole('menu').first();
          await menu.waitFor({ timeout: 20000 }).catch(() => {});
          await sleep(450);
          const secBox = await section.boundingBox();
          const menuBox = await menu.boundingBox().catch(() => null);
          if (secBox) {
            const clip = { ...secBox };
            if (menuBox) {
              clip.x = Math.min(secBox.x, menuBox.x);
              clip.y = Math.min(secBox.y, menuBox.y);
              clip.width = Math.max(secBox.x + secBox.width, menuBox.x + menuBox.width) - clip.x;
              clip.height = Math.max(secBox.y + secBox.height, menuBox.y + menuBox.height) - clip.y;
            }
            clip.x = Math.max(0, clip.x);
            clip.y = Math.max(0, clip.y);
            clip.width = Math.min(clip.width, WIDTH - clip.x);
            clip.height = Math.min(clip.height, HEIGHT - clip.y);
            const iPath = join(OUT, `${mode}-insert-block.png`);
            await page.screenshot({ path: iPath, clip });
            const iKb = await recompress(iPath);
            sizes.push([`${mode}-insert-block.png`, iKb]);
            console.log(`  ${mode}: insert-menu → ${iKb} KB`);
          }
          await page.keyboard.press('Escape').catch(() => {});
        }
      }

      // ── PLAYER shot ─────────────────────────────────────────────────────────
      const playerPath = await page.evaluate(
        ({ scenarioId, startNodeId }) => {
          const nonce = crypto.randomUUID();
          sessionStorage.setItem(
            `cynario:player-test-ticket:${nonce}`,
            JSON.stringify({
              format: 'cynario-player-test-ticket/1',
              scenarioId,
              startNodeId,
              overrides: {},
            })
          );
          const params = new URLSearchParams({
            launch: '1',
            id: scenarioId,
            origin: 'builder',
            testTicket: nonce,
          });
          return `/player?${params.toString()}`;
        },
        { scenarioId: SCENARIO_ID, startNodeId: nodeId }
      );
      await page.goto(`${BASE}${playerPath}`, {
        waitUntil: 'networkidle',
      });
      const main = page.locator('main').first();
      await main.waitFor({ timeout: 45000 });
      await sleep(mode === 'slides' || mode === 'video' ? 2600 : 1200);
      if (mode === 'video') await loadVideoIfGated(page);
      const pPath = join(OUT, `${mode}-play.png`);
      await main.screenshot({ path: pPath });
      const pKb = await recompress(pPath);
      sizes.push([`${mode}-play.png`, pKb]);
      console.log(`  ${mode}: player    → ${pKb} KB`);
    }

    await browser.close();

    console.log('\nDone. Shots written to docs-site/src/assets/modes/:');
    for (const [name, kb] of sizes) console.log(`  ${name.padEnd(26)} ${kb} KB`);
    const over = sizes.filter(([, kb]) => +kb > MAX_KB);
    if (over.length)
      console.warn(`\n⚠ ${over.length} shot(s) over ${MAX_KB} KB — consider a tighter crop.`);
  } finally {
    cleanup();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
