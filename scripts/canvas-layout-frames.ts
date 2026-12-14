/**
 * Canvas-layout Playwright frame capture (dd-2026-07-11 canvas-layout, Phase 3
 * gate) — before/after screenshots of the 14-scene Builder Test Harness
 * (`createMarkupBakeoffScenario`) run through Auto-layout in every
 * `layoutEngine` × `layoutDirection` combination:
 *
 *   Narrative Map/TB (default), Narrative Map/LR, Dagre/TB, Dagre/LR
 *
 * This is a manual verification aid, not a CI gate — it just drops PNGs in
 * `.canvas-layout-frames/` for eyeballing the geometry rework (direction-aware
 * handles + LR right-column outputs) and the elkjs engine side by side with
 * dagre. Run: `bun scripts/canvas-layout-frames.ts`.
 */
import { chromium } from 'playwright';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const PORT = 4371; // distinct from desktop (4341) / mobile (4331) smoke ports
const SHOT_DIR = path.join(process.cwd(), '.canvas-layout-frames');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const harness = createDevServerHarness({ port: PORT });
const BASE_URL = harness.baseUrl;

type Engine = 'dagre' | 'elk';
type Direction = 'TB' | 'LR';
const COMBOS: { engine: Engine; direction: Direction }[] = [
  { engine: 'dagre', direction: 'TB' },
  { engine: 'dagre', direction: 'LR' },
  { engine: 'elk', direction: 'TB' },
  { engine: 'elk', direction: 'LR' },
];

async function main() {
  await harness.start();

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();

  console.log('→ Loading the Builder Test Harness (14-scene hub+linear scenario)…');
  // /scenarios (not "/") — ScenarioList's "Load test harness" button only
  // renders at variant="full" (the default), which /scenarios.astro uses;
  // the landing page passes variant="landing" and hides it.
  await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /Load test harness/i }).click();

  // The harness card renders with a fresh id each click — find it by its
  // `.scenario-card` wrapper containing the title text, then follow its
  // "Edit" link into the builder. Newest-modified sorts first, so `.first()`.
  const card = page.locator('.scenario-card', { hasText: '🧪 Builder Test Harness' }).first();
  await card.getByRole('link', { name: 'Edit' }).click();
  await page.waitForURL(/\/builder\?id=/);

  await page.waitForSelector('.unified-node', { timeout: 20_000 });
  const nodeCount = await page.locator('.unified-node').count();
  console.log(`✓ builder open, ${nodeCount} nodes rendered (before any auto-layout)`);

  const builderUrl = page.url();

  await page.screenshot({ path: path.join(SHOT_DIR, '00-before-import.png'), fullPage: false });
  console.log('  ✓ 00-before-import.png');

  for (const { engine, direction } of COMBOS) {
    // Set the settings BEFORE the builder mounts (module-level settings store
    // reads localStorage once at import time), then reload to the same
    // scenario. Merges over defaultSettings, so partial keys are safe.
    await page.evaluate(
      ({ engine, direction }) => {
        localStorage.setItem(
          'cynario_settings',
          JSON.stringify({
            layoutEngine: engine,
            layoutDirection: direction,
            layoutPolicyVersion: 2,
          })
        );
      },
      { engine, direction }
    );
    await page.goto(builderUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('.unified-node', { timeout: 20_000 });

    await page.getByRole('button', { name: 'Auto-layout nodes' }).click();
    // Let the layout solve (elk is async) + the 400ms fitView animation settle.
    await page.waitForTimeout(900);

    const filename = `after-${engine}-${direction}.png`;
    await page.screenshot({ path: path.join(SHOT_DIR, filename), fullPage: false });
    console.log(`  ✓ ${filename}`);

    if (direction === 'LR') {
      // Verify the node-geometry rework close up: west target handle + the
      // right-column output-row anatomy. fitView left us at ~30% (too small
      // to read); zoom in several steps (no clicking — avoids opening a
      // node's editor overlay) and take a plain, un-clipped viewport shot so
      // there is no risk of clipping a now off-screen node.
      const zoomIn = page.getByRole('button', { name: 'Zoom in' });
      for (let i = 0; i < 40; i++) await zoomIn.click({ delay: 0 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(SHOT_DIR, `closeup-${engine}-LR.png`) });
      console.log(`  ✓ closeup-${engine}-LR.png`);
    }
  }

  await browser.close();
  harness.stop();
  console.log(`\nDone — frames in ${SHOT_DIR}/`);
}

main().catch((err) => {
  console.error(err);
  harness.stop();
  process.exit(1);
});
