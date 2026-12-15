/**
 * Screenshot capture for the mobile full-screen WRITE editor + at-scale
 * EXPLORE views (dd-2026-07-12 mobile WRITE + EXPLORE direction — "the
 * editing box should take up the whole screen… just the background of the
 * phone" + a bottom formatting toolbar; scenario views = vertical scrolling +
 * search bar + filter chips).
 *
 * Captures, at 390px, light AND dark:
 *   - the full-screen Write editor with each bottom-toolbar personality
 *     (Minimal / Labeled), mid-edit (focused + typing, toolbar visible)
 *   - each Explore variant (Library / Grouped / Timeline) against a SEEDED
 *     12-scene branching scenario (varied sceneMode, a real convergence, one
 *     deliberately unreachable scene) so search + filter chips have
 *     something real to filter.
 *
 * Output: design-review/mobile-write-explore/{write-minimal,write-labeled,
 *   explore-library,explore-grouped,explore-timeline}-{light,dark}.png
 *
 *   bun scripts/capture-mobile-write-explore.ts
 *   bun scripts/capture-mobile-write-explore.ts --url http://localhost:4321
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

const PORT = Number(flag('port') ?? 4353);
const EXTERNAL_URL = flag('url');

const OUT_DIR = path.join(process.cwd(), 'design-review', 'mobile-write-explore');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SCENARIO_ID = 'design-review-write-explore';

/**
 * A 12-scene IR tabletop: Start branches to Investigate / Escalate, which
 * fan out further before converging on Contain → Debrief (two real terminal
 * outcomes: Debrief and a "Post-mortem skipped" bad ending). One scene
 * (`orphan-note`) is a genuinely UNREACHABLE scene (no incoming edges at
 * all) so the Explore views' "Unreachable"/"unlinked" affordances have real
 * data, and `escalate`'s "Wait for approval" output is left unconnected so
 * search/filter chips see a mix of linked and unlinked paths.
 */
const SEED_SCENARIO: Scenario = {
  id: SCENARIO_ID,
  version: '2.0',
  startNodeId: 'start',
  meta: {
    title: 'Lateral Movement Tabletop (Explore review)',
    created: '2026-07-01T00:00:00.000Z',
    modified: '2026-07-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'start',
      type: 'node',
      position: { x: 250, y: 0 },
      data: {
        title: 'Start',
        sceneMode: 'decision',
        content: 'An alert fires in the SIEM at 2am. Something is moving laterally.',
        outputs: [
          { id: 'o-start-1', label: 'Investigate the alert' },
          { id: 'o-start-2', label: 'Escalate immediately' },
        ],
      },
    },
    {
      id: 'investigate',
      type: 'node',
      position: { x: 60, y: 140 },
      data: {
        title: 'Investigate',
        sceneMode: 'decision',
        content: 'You pull the logs and see unusual traffic between two workstations.',
        outputs: [
          { id: 'o-inv-1', label: 'Pivot to the second host' },
          { id: 'o-inv-2', label: 'Contain the host' },
        ],
      },
    },
    {
      id: 'pivot',
      type: 'node',
      position: { x: 60, y: 280 },
      data: {
        title: 'Pivot analysis',
        sceneMode: 'quiz',
        content: 'Which indicator confirms lateral movement rather than noisy traffic?',
        outputs: [{ id: 'o-pivot-1', label: 'Confirmed — escalate containment' }],
      },
    },
    {
      id: 'escalate',
      type: 'node',
      position: { x: 440, y: 140 },
      data: {
        title: 'Escalate',
        sceneMode: 'quiz',
        content: "You page the on-call lead before anyone confirms what's happening.",
        outputs: [
          { id: 'o-esc-1', label: 'Wait for approval' },
          { id: 'o-esc-2', label: 'Contain the host' },
        ],
      },
    },
    {
      id: 'brief-lead',
      type: 'node',
      position: { x: 440, y: 280 },
      data: {
        title: 'Brief the on-call lead',
        sceneMode: 'slides',
        content: 'Walk the lead through the timeline so far.\n\n---\n\nThey approve containment.',
        outputs: [{ id: 'o-brief-1', label: 'Contain the host' }],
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
        outputs: [
          { id: 'o-contain-1', label: 'Write the report' },
          { id: 'o-contain-2', label: 'Skip the write-up' },
        ],
      },
    },
    {
      id: 'video-brief',
      type: 'node',
      position: { x: 250, y: 560 },
      data: {
        title: 'Recorded debrief',
        sceneMode: 'video',
        content: 'A short recorded walkthrough of the response for the wider team.',
        outputs: [{ id: 'o-video-1', label: 'Continue' }],
      },
    },
    {
      id: 'debrief',
      type: 'node',
      position: { x: 100, y: 700 },
      data: {
        title: 'Debrief',
        sceneMode: 'custom',
        content: "Incident closed. Document what worked and what didn't.",
        outputs: [],
      },
    },
    {
      id: 'skipped-ending',
      type: 'node',
      position: { x: 400, y: 700 },
      data: {
        title: 'Post-mortem skipped',
        sceneMode: 'decision',
        content: 'No write-up means the next responder starts from zero. A weak ending.',
        outputs: [],
      },
    },
    {
      id: 'orphan-note',
      type: 'node',
      position: { x: 700, y: 0 },
      data: {
        title: 'Retired scene',
        sceneMode: 'custom',
        content: 'An old draft scene nothing links to anymore.',
        outputs: [],
      },
    },
    {
      id: 'runbook-ref',
      type: 'node',
      position: { x: 700, y: 140 },
      data: {
        title: 'IR runbook reference',
        sceneMode: 'custom',
        content: 'Reference material, also unlinked from the live flow.',
        outputs: [],
      },
    },
    {
      id: 'tooling-notes',
      type: 'node',
      position: { x: 700, y: 280 },
      data: {
        title: 'Tooling notes',
        sceneMode: 'decision',
        content: 'Draft notes on EDR coverage, not yet wired into the scenario.',
        outputs: [{ id: 'o-tool-1', label: 'Back to triage' }],
      },
    },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'investigate', sourceHandle: 'o-start-1' },
    { id: 'e2', source: 'start', target: 'escalate', sourceHandle: 'o-start-2' },
    { id: 'e3', source: 'investigate', target: 'pivot', sourceHandle: 'o-inv-1' },
    { id: 'e4', source: 'investigate', target: 'contain', sourceHandle: 'o-inv-2' },
    { id: 'e5', source: 'pivot', target: 'contain', sourceHandle: 'o-pivot-1' },
    // o-esc-1 ("Wait for approval") deliberately left unconnected.
    { id: 'e6', source: 'escalate', target: 'brief-lead', sourceHandle: 'o-esc-2' },
    { id: 'e7', source: 'brief-lead', target: 'contain', sourceHandle: 'o-brief-1' },
    { id: 'e8', source: 'contain', target: 'video-brief', sourceHandle: 'o-contain-1' },
    { id: 'e9', source: 'contain', target: 'skipped-ending', sourceHandle: 'o-contain-2' },
    { id: 'e10', source: 'video-brief', target: 'debrief', sourceHandle: 'o-video-1' },
    // tooling-notes → contain is a genuine cycle-safe extra edge but tooling-notes
    // itself has no INCOMING edge, so it stays unreachable (BFS depth -1) —
    // deliberately, alongside orphan-note and runbook-ref (no edges at all).
  ],
  settings: { allowReplay: true, showProgress: false, mode: 'basic' },
};

const THEMES = ['light', 'dark'] as const;

async function seed(
  page: import('playwright').Page,
  baseUrl: string,
  theme: 'light' | 'dark'
): Promise<void> {
  await page.goto(`${baseUrl}/builder`, {
    waitUntil: 'networkidle',
    timeout: 30_000,
  });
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

    for (const theme of THEMES) {
      await seed(page, server.baseUrl, theme);

      // ── Write editor — Minimal + Labeled, mid-edit ─────────────────────
      for (const toolbar of ['minimal', 'labeled'] as const) {
        await page.goto(`${server.baseUrl}/builder?id=${SCENARIO_ID}`, {
          waitUntil: 'networkidle',
          timeout: 30_000,
        });
        await page.evaluate((tb) => {
          try {
            const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
            localStorage.setItem(
              'cynario_settings',
              JSON.stringify({
                ...existing,
                // Force back to the landing surface — a prior iteration (the
                // Explore capture loop, or dark/light re-runs) may have left
                // `mobileScenesSurface: 'explore'` in localStorage, which has
                // no "Open Start" affordance.
                mobileScenesSurface: 'landing',
                mobileSceneDetailVariant: 'radial',
                mobileEditorToolbar: tb,
              })
            );
          } catch {
            /* best-effort */
          }
        }, toolbar);
        await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
        await page.getByRole('button', { name: 'Open Start' }).first().click({ timeout: 8000 });
        await page.waitForTimeout(300);
        await page.getByRole('button', { name: /Start/ }).first().click({ timeout: 8000 });
        await page.waitForTimeout(400);
        // Simulate active editing — focus the surface + type, so the frame
        // shows the toolbar doing real work, not a blank idle box. "Keyboard
        // up" itself isn't renderable in headless Chromium (no OS chrome),
        // so a focused, mid-type editor + visible toolbar is the honest
        // stand-in the task's "if emulatable" caveat allows for.
        const cmContent = page.locator('.cm-content').first();
        await cmContent.click({ timeout: 5000 }).catch(() => undefined);
        await page.keyboard.press('End').catch(() => undefined);
        await page.keyboard.type(' The host isolation just completed.').catch(() => undefined);
        await page.waitForTimeout(300);
        const writeFile = path.join(OUT_DIR, `write-${toolbar}-${theme}.png`);
        await page.screenshot({ path: writeFile, fullPage: false });
        console.log(`✓ ${path.relative(process.cwd(), writeFile)}`);
      }

      // ── Explore — Library / Grouped / Timeline ──────────────────────────
      for (const variant of ['library', 'grouped', 'timeline'] as const) {
        await page.goto(`${server.baseUrl}/builder?id=${SCENARIO_ID}`, {
          waitUntil: 'networkidle',
          timeout: 30_000,
        });
        await page.evaluate((v) => {
          try {
            const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
            localStorage.setItem(
              'cynario_settings',
              JSON.stringify({
                ...existing,
                mobileScenesSurface: 'explore',
                mobileExploreVariant: v,
              })
            );
          } catch {
            /* best-effort */
          }
        }, variant);
        await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
        await page.getByPlaceholder('Search scenes…').first().waitFor({ timeout: 8000 });
        await page.waitForTimeout(400);
        const exploreFile = path.join(OUT_DIR, `explore-${variant}-${theme}.png`);
        await page.screenshot({ path: exploreFile, fullPage: false });
        console.log(`✓ ${path.relative(process.cwd(), exploreFile)}`);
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
