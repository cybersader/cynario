/**
 * Screenshot capture for mobile flow round 2 (dd-2026-07-12) — the two
 * surfaces the phone shell left thin, now built: the Play tab (real
 * `ScenarioPlayer` + phone-right chrome: progress hint, restart, jump-to-edit)
 * and the More tab (reorganized into thumb-reach groups: presence identity,
 * Share, Settings, Design review). Plus the honest live-session posture: a
 * THIRD Play frame with the presence bar actually live — reached by tapping
 * the real "Start live session" action in the reused ShareModal (More →
 * Share), which is genuinely real (Trystero `joinRoom` + presenceStore), not
 * a simulated/injected state. It shows "0 others here" (no second peer in
 * this single-context capture) — an honest, real state, not a faked full
 * room.
 *
 * Captures, at 390px, light AND dark:
 *   - play-idle   — the Play tab, ordinary (no live session)
 *   - more        — the reorganized More tab
 *   - play-live   — the Play tab with a real (self-started) live session
 *
 * Output: design-review/mobile-flow-round2/{play-idle,more,play-live}-{light,dark}.png
 *
 *   bun scripts/capture-mobile-flow-round2.ts
 *   bun scripts/capture-mobile-flow-round2.ts --url http://localhost:4321
 */

import { chromium } from 'playwright';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

const PORT = Number(flag('port') ?? 4354);
const EXTERNAL_URL = flag('url');

const OUT_DIR = path.join(process.cwd(), 'design-review', 'mobile-flow-round2');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SCENARIO_ID = 'design-review-flow-round2';

/**
 * A small branching IR tabletop — enough for the Play tab's progress hint
 * (percent-through) and the "jump to editing this scene" affordance to have
 * something real to point at.
 */
const SEED_SCENARIO: Scenario = {
  id: SCENARIO_ID,
  version: '2.0',
  startNodeId: 'start',
  meta: {
    title: 'Lateral Movement Tabletop (Flow round 2)',
    created: '2026-07-01T00:00:00.000Z',
    modified: '2026-07-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'node',
      position: { x: 250, y: 100 },
      data: {
        title: 'Start',
        sceneMode: 'decision',
        content:
          'An alert fires in the SIEM at 2am. Something is trying to move laterally across the network.',
        outputs: [
          { id: 'o-start-1', label: 'Investigate the alert' },
          { id: 'o-start-2', label: 'Escalate immediately' },
        ],
      },
    },
    {
      id: 'investigate',
      type: 'node',
      position: { x: 80, y: 260 },
      data: {
        title: 'Investigate',
        sceneMode: 'decision',
        content: 'You pull the logs and see unusual traffic between two workstations.',
        outputs: [{ id: 'o-inv-1', label: 'Contain the host' }],
      },
    },
    {
      id: 'escalate',
      type: 'node',
      position: { x: 420, y: 260 },
      data: {
        title: 'Escalate',
        sceneMode: 'quiz',
        content: "You page the on-call lead before anyone confirms what's happening.",
        outputs: [{ id: 'o-esc-1', label: 'Contain the host' }],
      },
    },
    {
      id: 'contain',
      type: 'node',
      position: { x: 250, y: 420 },
      data: {
        title: 'Contain the threat',
        sceneMode: 'decision',
        content: 'Isolate the endpoint from the network and kill the active session.',
        outputs: [{ id: 'o-contain-1', label: 'Write the report' }],
      },
    },
    {
      id: 'debrief',
      type: 'node',
      position: { x: 250, y: 580 },
      data: {
        title: 'Debrief',
        sceneMode: 'custom',
        content: "Incident closed. Document what worked and what didn't.",
        outputs: [],
      },
    },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'investigate', sourceHandle: 'o-start-1' },
    { id: 'e2', source: 'start', target: 'escalate', sourceHandle: 'o-start-2' },
    { id: 'e3', source: 'investigate', target: 'contain', sourceHandle: 'o-inv-1' },
    { id: 'e4', source: 'escalate', target: 'contain', sourceHandle: 'o-esc-1' },
    { id: 'e5', source: 'contain', target: 'debrief', sourceHandle: 'o-contain-1' },
  ],
  settings: { allowReplay: true, showProgress: false, mode: 'basic' },
};

const THEMES = ['light', 'dark'] as const;

async function seed(
  page: import('playwright').Page,
  baseUrl: string,
  theme: 'light' | 'dark'
): Promise<void> {
  await page.goto(`${baseUrl}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.evaluate(
    ({ scenario, t }) => {
      try {
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
        const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
        localStorage.setItem(
          'cynario_settings',
          JSON.stringify({ ...existing, mobileMode: 'lite', mobileLandingVariant: 'a' })
        );
        localStorage.setItem('cynario_theme', t);
      } catch {
        /* best-effort */
      }
    },
    { scenario: SEED_SCENARIO, t: theme }
  );
}

async function main(): Promise<void> {
  const server = createDevServerHarness({ port: PORT, externalUrl: EXTERNAL_URL });
  await server.start();

  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 3,
      isMobile: true,
      hasTouch: true,
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });
    const page = await context.newPage();
    // Hide the dev-only "Pick element" pill (`#__pkbar`, ScenarioBuilder's
    // element picker) — real product chrome only in these review frames.
    // `tapTargets` already excludes it by the same selector (mobileSmoke.ts).
    // Applied fresh after each navigation below (a style tag added before the
    // picker mounts its own inline styles can lose the cascade on source
    // order; adding it once the page has settled guarantees it wins).
    async function hidePickElementPill(): Promise<void> {
      await page
        .addStyleTag({ content: '#__pkbar{display:none!important}' })
        .catch(() => undefined);
    }

    for (const theme of THEMES) {
      await seed(page, server.baseUrl, theme);
      await page.goto(`${server.baseUrl}/builder?id=${SCENARIO_ID}`, {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page.waitForTimeout(500);

      // ── Play tab, ordinary (no live session) ────────────────────────────
      await page
        .getByRole('button', { name: 'Play', exact: true })
        .first()
        .click({ timeout: 8000 });
      await page.waitForTimeout(500);
      await hidePickElementPill();
      const playIdleFile = path.join(OUT_DIR, `play-idle-${theme}.png`);
      await page.screenshot({ path: playIdleFile, fullPage: false });
      console.log(`✓ ${path.relative(process.cwd(), playIdleFile)}`);

      // ── More tab, reorganized ────────────────────────────────────────────
      await page
        .getByRole('button', { name: 'More', exact: true })
        .first()
        .click({ timeout: 8000 });
      await page.waitForTimeout(400);
      await hidePickElementPill();
      const moreFile = path.join(OUT_DIR, `more-${theme}.png`);
      await page.screenshot({ path: moreFile, fullPage: false });
      console.log(`✓ ${path.relative(process.cwd(), moreFile)}`);

      // ── Play tab, live-session posture ──────────────────────────────────
      // Reached via the REAL "Start live session" action inside the reused
      // ShareModal (More → Share this scenario) — genuinely calls
      // `startLiveSession` (Trystero `joinRoom` + presenceStore), not an
      // injected/simulated status. A single browser context shows "0 others
      // here" (no second peer joined) — an honest real state, not a faked
      // full room.
      try {
        await page
          .getByRole('button', { name: 'Share this scenario' })
          .first()
          .click({ timeout: 8000 });
        await page
          .getByRole('button', { name: 'Work on this together, live' })
          .first()
          .click({ timeout: 8000 });
        await page
          .getByRole('button', { name: 'Start live session' })
          .first()
          .waitFor({ timeout: 15_000 });
        await page.getByRole('button', { name: 'Start live session' }).first().click();
        await page.getByText('Session open').first().waitFor({ timeout: 15_000 });
        // Close the modal via Escape (the full-viewport backdrop button and
        // the panel's own "Close" button share the accessible name "Close",
        // and the backdrop's click point is obscured by the panel on top of
        // it — Escape is the unambiguous real dismissal, wired to the SAME
        // `close()` the modal's own keydown handler calls). The live session
        // itself stays active (ending it is a separate action).
        await page.keyboard.press('Escape');
        await page.waitForTimeout(200);
        await page
          .getByRole('button', { name: 'Play', exact: true })
          .first()
          .click({ timeout: 8000 });
        await page.getByText('Watching live').first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(400);
        await hidePickElementPill();
        const playLiveFile = path.join(OUT_DIR, `play-live-${theme}.png`);
        await page.screenshot({ path: playLiveFile, fullPage: false });
        console.log(`✓ ${path.relative(process.cwd(), playLiveFile)}`);
      } catch (e) {
        console.log(
          `⚠ play-live-${theme}.png skipped — live session didn't reach 'connected' in time (${
            e instanceof Error ? e.message.split('\n')[0] : String(e)
          }). Likely no network egress to the Trystero signaling relay in this environment; the Play-tab wiring itself is exercised by test:mobile's mobile-play surface regardless.`
        );
      }
    }

    await context.close();
  } finally {
    await browser.close();
    server.stop();
  }
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
