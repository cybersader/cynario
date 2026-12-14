/**
 * Screenshot capture for the mobile game-craft scene-detail explorations
 * (dd-2026-07-12 — "how do you SEE and CREATE a link on a phone", "explode a
 * scene"). Captures landing A (owner-picked default, now with variant C's
 * inline "+" grafted on + a visibly editable title) and the three scene-
 * detail variants (Radial focus / Flowing thread / Path list), each in light
 * AND dark, at the 390px profile — against a SEEDED multi-scene branching
 * scenario (a small IR tabletop with a convergence — two branches meeting at
 * one scene — and one deliberately unlinked path), not the empty default
 * scenario, because linking is the whole subject of this review.
 *
 * Output: design-review/mobile-flow-explorations/{landing-a,
 *   scene-radial,scene-thread,scene-checklist}-{light,dark}.png
 *
 *   bun scripts/capture-mobile-flow-explorations.ts
 *   bun scripts/capture-mobile-flow-explorations.ts --url http://localhost:4321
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

const PORT = Number(flag('port') ?? 4352);
const EXTERNAL_URL = flag('url');

const OUT_DIR = path.join(process.cwd(), 'design-review', 'mobile-flow-explorations');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SCENARIO_ID = 'design-review-lateral-movement';

/**
 * A small IR tabletop: Start branches to Investigate / Escalate, both of
 * which lead to Contain (a real convergence — Contain has TWO incoming
 * paths), which leads to the terminal Debrief. Escalate's "Wait for
 * approval" output is deliberately left unconnected so the linking
 * affordances have something real to fix.
 */
const SEED_SCENARIO: Scenario = {
  id: SCENARIO_ID,
  version: '2.0',
  startNodeId: 'start',
  meta: {
    title: 'Lateral Movement Tabletop',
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
        outputs: [
          { id: 'o-esc-1', label: 'Wait for approval' },
          { id: 'o-esc-2', label: 'Contain the host' },
        ],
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
    // o-esc-1 ("Wait for approval") is deliberately left unconnected.
    { id: 'e4', source: 'escalate', target: 'contain', sourceHandle: 'o-esc-2' },
    { id: 'e5', source: 'contain', target: 'debrief', sourceHandle: 'o-contain-1' },
  ],
  settings: { allowReplay: true, showProgress: false, mode: 'basic' },
};

const THEMES = ['light', 'dark'] as const;
const SCENE_DETAIL_VARIANTS = ['radial', 'thread', 'checklist'] as const;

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
      // Seed the branching scenario + theme + landing settings on a page we
      // already control, then navigate fresh into it via ?id=.
      await page.goto(`${server.baseUrl}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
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

      // Landing A — real branching data, the grafted inline "+", visible title affordance.
      await page.goto(`${server.baseUrl}/builder?id=${SCENARIO_ID}`, {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page.waitForTimeout(600);
      const landingFile = path.join(OUT_DIR, `landing-a-${theme}.png`);
      await page.screenshot({ path: landingFile, fullPage: false });
      console.log(`✓ ${path.relative(process.cwd(), landingFile)}`);

      // Each scene-detail variant, opened on "Escalate" — one connected path,
      // one deliberately unlinked path, and one incoming path from Start: the
      // richest single scene for showing linking.
      for (const variant of SCENE_DETAIL_VARIANTS) {
        await page.evaluate((v) => {
          try {
            const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
            localStorage.setItem(
              'cynario_settings',
              JSON.stringify({ ...existing, mobileSceneDetailVariant: v })
            );
          } catch {
            /* best-effort */
          }
        }, variant);
        await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
        await page.getByRole('button', { name: 'Open Escalate' }).first().click({ timeout: 8000 });
        await page.waitForTimeout(500);
        const file = path.join(OUT_DIR, `scene-${variant}-${theme}.png`);
        await page.screenshot({ path: file, fullPage: false });
        console.log(`✓ ${path.relative(process.cwd(), file)}`);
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
