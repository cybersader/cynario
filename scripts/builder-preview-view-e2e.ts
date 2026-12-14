// Builder "Preview as": the Scene Preview shows what the Player shows.
// In the Builder, a dense slide previewed on Scaled laptop 1366x768 with Fit all
// has no overflow, and the slide frame is the same size the real Player picks
// in a 1366x657 browser area. Keep shape shows the in-slide overflow cue. Build
// steps keep one size under Fit all. A long Decision Scene with Fit all stops
// scrolling at the same scale the Player picks. Preview changes never write the
// Player's View settings or the Scenario. Phone: the control opens and fits.
// Synthetic content only.
// Usage: bun scripts/builder-preview-view-e2e.ts [out-dir]   (CYNARIO_BASE_URL reuses a server)
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const harness = createDevServerHarness({ port: 4438, externalUrl: process.env.CYNARIO_BASE_URL });
const ID = 'builder-preview-view';
const now = '2026-12-01T00:00:00.000Z';
const TIMEOUT = 60_000;

const denseSlide = [
  '# Who does what in the first hour',
  '',
  ...Array.from(
    { length: 11 },
    (_, i) => `- Step ${i + 1}: the lead confirms the owner and writes one line in the log.`
  ),
].join('\n');
const builtSlide = [
  '# Who gets called',
  '',
  'Each person below is added on a later step of this slide.',
  '',
  '<ul data-build>',
  ...[
    'First, the person who notices the alert calls the on-call lead and notes the time.',
    'Second, the on-call lead opens the incident channel and assigns a scribe for the record.',
    'Third, the scribe confirms who owns the affected systems and invites them to the call.',
    'Fourth, the owner of each system reports what changed in the last day.',
  ].map((item) => `<li>${item}</li>`),
  '</ul>',
].join('\n');
const longPrompt = Array.from(
  { length: 4 },
  (_, i) =>
    `Step ${i + 1}. The incident lead reads the latest alert, checks who owns the affected system, and writes one line in the shared log before the next update.`
).join('\n\n');

const scenario = {
  id: ID,
  version: '3',
  startNodeId: 'dense',
  meta: { title: 'Preview as proof', created: now, modified: now },
  settings: {},
  nodes: [
    {
      id: 'dense',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Dense slides',
        sceneMode: 'slides',
        content: `${denseSlide}\n\n---\n\n${builtSlide}`,
        outputs: [{ id: 'go-dense', label: 'Continue' }],
      },
    },
    {
      id: 'decide',
      type: 'decision',
      position: { x: 400, y: 0 },
      data: {
        title: 'Long decision',
        sceneMode: 'decision',
        content: longPrompt,
        outputs: [
          { id: 'a', label: 'Call the on-call lead now' },
          { id: 'b', label: 'Wait for the next alert' },
        ],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 800, y: 0 },
      data: { title: 'End', content: 'Done.' },
    },
  ],
  edges: [
    { id: 'e1', source: 'dense', target: 'decide', sourceHandle: 'go-dense' },
    { id: 'e2', source: 'decide', target: 'end', sourceHandle: 'a' },
    { id: 'e3', source: 'decide', target: 'end', sourceHandle: 'b' },
  ],
} as unknown as Scenario;

// The author's own Player setting. Preview must never change it.
const playerSettings = { viewCascade: { v: 1, decision: { textSize: 'large' } } };

function check(condition: unknown, message: string): asserts condition {
  assert.ok(condition, message);
  console.log(`  PASS ${message}`);
}
async function shot(p: Page, name: string) {
  if (out) await p.screenshot({ path: join(out, `${name}.png`) });
}

async function seed(p: Page, sceneId: string, extra: Record<string, unknown> = {}) {
  await p.addInitScript(
    ({ scenario, sceneId, settings }) => {
      try {
        if (sessionStorage.getItem('seeded')) return;
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
        localStorage.setItem(
          `cynario_builder_workspace_${scenario.id}`,
          JSON.stringify({ v: 1, tabs: [{ id: sceneId, pinned: true }], activeSceneId: sceneId })
        );
        localStorage.setItem('cynario_settings', JSON.stringify(settings));
      } catch {
        /* opaque document */
      }
    },
    { scenario, sceneId, settings: { ...playerSettings, ...extra } }
  );
}

async function openBuilder(p: Page, title: string) {
  await p.goto(`${harness.baseUrl}/builder?id=${ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT,
  });
  try {
    await p.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2_000 });
  } catch {
    /* no tour */
  }
  if ((await p.getByLabel('Scene name').count()) === 0) {
    const n = p.locator('.svelte-flow__node').getByText(title, { exact: true });
    await n.waitFor({ state: 'visible', timeout: TIMEOUT });
    await n.dblclick();
  }
  await p.locator('[data-preview-toolbar]:visible').first().waitFor({ timeout: TIMEOUT });
}

async function openPreviewAs(p: Page) {
  await p.locator('[data-preview-view-trigger]:visible').first().click();
  const panel = p.getByRole('dialog', { name: 'Preview as', exact: true });
  await panel.waitFor();
  return panel;
}
async function choose(panel: Locator, group: string, option: string) {
  const button = panel
    .getByRole('group', { name: new RegExp(`^${group}`) })
    .getByRole('button', { name: option, exact: true });
  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'), 'true', `${group}: ${option}`);
}
async function closePanel(panel: Locator) {
  await panel.getByRole('button', { name: 'Close Preview as', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
}

const frameSel = (root: string) => `${root} iframe[data-runtime-slide-layout]`;
async function readSlide(p: Page, root: string) {
  const frame = p.locator(frameSel(root)).first();
  const size = await frame.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]);
  const choiceScale = await frame.evaluate((el) =>
    el
      .closest<HTMLElement>('[data-scenario-player-content]')
      ?.style.getPropertyValue('--cy-view-choice-scale')
  );
  const inner = await frame
    .contentFrame()
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const content = el.querySelector<HTMLElement>('[data-slide-content]');
      const items = [...el.querySelectorAll('li')];
      return {
        overflow: document.documentElement.hasAttribute('data-slide-overflow'),
        fitAll: document.documentElement.hasAttribute('data-cynario-fit-all'),
        scrolls: el.scrollHeight > el.clientHeight,
        zoom: content ? getComputedStyle(content).zoom : '',
        shown: items.filter((li) => !li.hasAttribute('data-step-reserved')).length,
      };
    });
  return { size, choiceScale, ...inner };
}
async function slideState(p: Page, root: string, heading: string) {
  const frame = p.locator(frameSel(root)).first();
  await frame.waitFor({ state: 'attached', timeout: TIMEOUT });
  await frame.contentFrame().getByRole('heading', { name: heading }).waitFor({ timeout: TIMEOUT });
  let last = '';
  for (let i = 0; i < 20; i++) {
    await p.waitForTimeout(250);
    const m = await readSlide(p, root);
    const key = JSON.stringify(m);
    if (key === last) return m;
    last = key;
  }
  return readSlide(p, root);
}

async function storedState(p: Page) {
  return p.evaluate(
    (id) => ({
      viewCascade: JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').viewCascade,
      scenario: localStorage.getItem(`cynario_scenario_${id}`),
    }),
    ID
  );
}

const browser = await chromium.launch();

/** The real Player, same browser area, same View settings. */
async function playerSlide(width: number, height: number, slideSize: string) {
  const context = await browser.newContext({ viewport: { width, height } });
  const p = await context.newPage();
  await seed(p, 'dense', {
    viewCascade: { v: 1, all: { slideSize }, decision: { textSize: 'large' } },
  });
  await p.goto(`${harness.baseUrl}/player?id=${ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT,
  });
  const m = await slideState(p, 'body', 'Who does what in the first hour');
  if (out) await p.screenshot({ path: join(out, `player-${width}x${height}-${slideSize}.png`) });
  await context.close();
  return m;
}
async function playerDecision(width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height } });
  const p = await context.newPage();
  const now = '2026-12-01T00:00:00.000Z';
  const decisionFirst = { ...scenario, id: `${ID}-decision`, startNodeId: 'decide' };
  await p.addInitScript(
    ({ s, now }) => {
      localStorage.setItem(`cynario_scenario_${s.id}`, JSON.stringify(s));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([s.id]));
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({
          viewCascade: { v: 1, all: { decisionSize: 'fit-all' }, decision: { textSize: 'large' } },
        })
      );
      void now;
    },
    { s: decisionFirst, now }
  );
  await p.goto(`${harness.baseUrl}/player?id=${decisionFirst.id}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT,
  });
  await p.getByRole('heading', { name: 'Long decision' }).waitFor();
  await p.waitForTimeout(1500);
  const scale = await p
    .locator('main[data-scenario-player-content]')
    .getAttribute('data-decision-fit');
  if (out)
    await p.screenshot({ path: join(out, `player-${width}x${height}-decision-fit-all.png`) });
  await context.close();
  return Number(scale);
}

await harness.start();
const failures: string[] = [];
if (out) await mkdir(out, { recursive: true });
try {
  // ── Desktop Builder: slides ──────────────────────────────────────────────
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await context.newPage();
    p.on('pageerror', (e) => failures.push(`builder: ${e.message}`));
    await seed(p, 'dense');
    await openBuilder(p, 'Dense slides');
    const before = await storedState(p);
    await shot(p, 'desktop-01-pane-default');

    let panel = await openPreviewAs(p);
    await choose(panel, 'Screen', 'Scaled laptop 1366x768');
    await choose(panel, 'Slide size', 'Fit all');
    await shot(p, 'desktop-02-preview-as-panel');
    await closePanel(panel);
    const screen = '[data-preview-screen="scaled-laptop"]';
    await p.locator(screen).waitFor();
    check(
      await p
        .locator(screen)
        .evaluate((el: HTMLElement) => el.offsetWidth === 1366 && el.offsetHeight === 657),
      'Scaled laptop renders a 1366x657 browser area'
    );
    const fitAll = await slideState(p, screen, 'Who does what in the first hour');
    check(
      fitAll.fitAll && !fitAll.overflow && !fitAll.scrolls,
      'Scaled laptop, Fit all: dense slide has no overflow'
    );
    await shot(p, 'desktop-03-scaled-laptop-fit-all');

    const player = await playerSlide(1366, 657, 'fit-all');
    console.log('  preview', fitAll.size, fitAll.zoom, 'player', player.size, player.zoom);
    check(
      Math.abs(fitAll.size[0] - player.size[0]) <= 2 &&
        Math.abs(fitAll.size[1] - player.size[1]) <= 2,
      'Preview slide frame matches the Player at 1366x657 within 2 px'
    );
    check(fitAll.zoom === player.zoom, `Preview content zoom matches the Player (${player.zoom})`);
    check(
      fitAll.choiceScale === '1.3' && fitAll.choiceScale === player.choiceScale,
      'Slide choices inherit the same Decision text size as the Player'
    );

    panel = await openPreviewAs(p);
    await choose(panel, 'Slide size', 'Keep shape');
    await closePanel(panel);
    await p.locator(`${screen} iframe[data-runtime-slide-layout="fit"]`).first().waitFor();
    const keep = await slideState(p, screen, 'Who does what in the first hour');
    check(keep.overflow && !keep.fitAll, 'Keep shape: the in-slide overflow cue shows');
    const playerKeep = await playerSlide(1366, 657, 'fit');
    check(playerKeep.overflow, 'Player Keep shape at 1366x657 also overflows');
    check(
      Math.abs(keep.size[0] - playerKeep.size[0]) <= 2 &&
        Math.abs(keep.size[1] - playerKeep.size[1]) <= 2,
      'Keep shape frame matches the Player within 2 px'
    );
    await shot(p, 'desktop-04-scaled-laptop-keep-shape');

    // Build steps under Fit all: one size for every step.
    panel = await openPreviewAs(p);
    await choose(panel, 'Slide size', 'Fit all');
    await closePanel(panel);
    const next = p.locator(screen).getByRole('button', { name: 'Next slide' }).first();
    await next.click();
    const steps = [];
    for (let step = 0; step <= 4; step++) {
      if (step > 0) await next.click();
      steps.push(await slideState(p, screen, 'Who gets called'));
      if (step === 2) await shot(p, 'desktop-05-build-step-2-fit-all');
    }
    console.log('  steps', steps.map((s) => `${s.shown}:${s.size.join('x')}:${s.zoom}`).join(' '));
    check(steps.map((s) => s.shown).join() === '0,1,2,3,4', 'Preview steps through each build');
    check(
      steps.every(
        (s) => JSON.stringify([s.size, s.zoom]) === JSON.stringify([steps[0].size, steps[0].zoom])
      ),
      'Fit all keeps the same frame and zoom on every build step'
    );
    check(
      steps.every((s) => !s.overflow),
      'No overflow on any build step'
    );
    check(
      (await p.locator(`${screen} [data-slides-exit-reserved]`).count()) === 0,
      'Exit band shows on the last step'
    );

    // Appearance and Slide colors: preview only.
    panel = await openPreviewAs(p);
    const dark = panel
      .getByRole('radiogroup', { name: 'Appearance' })
      .getByRole('radio', { name: /^Dark/ });
    await dark.click();
    assert.equal(await dark.getAttribute('aria-checked'), 'true', 'Appearance: Dark');
    await choose(panel, 'Slide colors', 'Use app colors');
    await closePanel(panel);
    check(
      (await p.locator(screen).getAttribute('data-preview-app-theme')) === 'dark',
      'Appearance applies inside the preview screen'
    );
    check(
      (await p.evaluate(() => document.documentElement.dataset.appTheme)) !== 'dark',
      'Builder Appearance is unchanged'
    );
    await shot(p, 'desktop-06-dark-app-colors');

    const after = await storedState(p);
    check(
      JSON.stringify(after.viewCascade) === JSON.stringify(before.viewCascade),
      'Player View settings unchanged'
    );
    check(after.scenario === before.scenario, 'Scenario data unchanged');
    await context.close();
  }

  // ── Desktop Builder: Decision Fit all ────────────────────────────────────
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const p = await context.newPage();
    p.on('pageerror', (e) => failures.push(`decision: ${e.message}`));
    await seed(p, 'decide');
    await openBuilder(p, 'Long decision');
    const panel = await openPreviewAs(p);
    await choose(panel, 'Screen', 'Scaled laptop 1366x768');
    await choose(panel, 'Size', 'Fit all');
    await closePanel(panel);
    const screen = '[data-preview-screen="scaled-laptop"]';
    const main = p.locator(`${screen} main[data-preview-screen-content]`);
    await main.waitFor();
    await p.waitForTimeout(1500);
    const scale = Number(await main.getAttribute('data-decision-fit'));
    const fits = await p
      .locator(screen)
      .evaluate((el: HTMLElement) => el.scrollHeight <= el.clientHeight + 1);
    check(scale < 1 && fits, `Decision Fit all fits the screen (scale ${scale})`);
    const minChoice = await p
      .locator(`${screen} button[data-standard-choice]`)
      .evaluateAll((els) =>
        Math.min(
          ...els.map(
            (el) =>
              (el as HTMLElement).offsetHeight *
              Number(getComputedStyle(el.closest('main')!).zoom || 1)
          )
        )
      );
    check(minChoice >= 43.5, `Choices stay 44 px tall on the screen (${minChoice.toFixed(1)})`);
    const playerScale = await playerDecision(1366, 657);
    check(
      Math.abs(playerScale - scale) <= 0.02,
      `Decision scale matches the Player (${playerScale})`
    );
    await shot(p, 'desktop-07-decision-fit-all');
    await context.close();
  }

  // Touch Builder: both the narrow phone tab and the tablet layout.
  for (const device of [
    { name: 'phone', label: 'Phone', width: 390, height: 844, scale: 3 },
    { name: 'tablet', label: 'Tablet', width: 1024, height: 768, scale: 2 },
  ]) {
    const context = await browser.newContext({
      viewport: { width: device.width, height: device.height },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: device.scale,
    });
    const p = await context.newPage();
    p.on('pageerror', (e) => failures.push(`${device.name}: ${e.message}`));
    await seed(p, 'dense', { mobileMode: 'full' });
    await p.goto(`${harness.baseUrl}/builder?id=${ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT,
    });
    await p.waitForTimeout(1500);
    if ((await p.getByLabel('Scene name').count()) === 0) {
      await p.locator('.svelte-flow__node').getByText('Dense slides', { exact: true }).dblclick();
      await p.waitForTimeout(800);
    }
    await shot(p, `${device.name}-01-builder`);
    const previewTab = p
      .locator('button:visible')
      .filter({ hasText: /^Preview$/ })
      .last();
    if (await previewTab.count()) await previewTab.click();
    await p.locator('[data-preview-view-trigger]:visible').first().waitFor({ timeout: TIMEOUT });
    const panel = await openPreviewAs(p);
    const box = (await panel.boundingBox())!;
    check(
      box.x >= 0 && box.x + box.width <= device.width + 1,
      `Preview as fits the ${device.name} width`
    );
    const small = await panel
      .locator('button:visible')
      .evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().height).filter((h) => h < 44)
      );
    check(small.length === 0, `Preview as touch targets are 44 px or more (${small.join(',')})`);
    await choose(panel, 'Screen', device.label);
    await shot(p, `${device.name}-02-preview-as-panel`);
    await closePanel(panel);
    const screen = `[data-preview-screen="${device.name}"]`;
    await p.locator(screen).waitFor();
    const m = await slideState(p, screen, 'Who does what in the first hour');
    check(!m.fitAll, `${device.label} screen uses Keep shape like the Player on touch`);
    await shot(p, `${device.name}-03-${device.name}-screen`);
    await context.close();
  }
} catch (error) {
  failures.push(String(error instanceof Error ? error.stack : error));
} finally {
  await browser.close();
  await harness.stop();
}
if (failures.length) {
  console.error('FAIL\n' + failures.join('\n'));
  process.exit(1);
}
console.log('builder-preview-view-e2e: all checks passed');
