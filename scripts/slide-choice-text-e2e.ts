// Choice buttons under a Slides Scene follow the Decision scenes Text size.
// A Slides Scene ends in three choices. With nothing set the buttons keep their
// normal size and carry no new markup. Setting Decision scenes Text size to
// Extra large from the View menu (Choice buttons, while on the slide) makes the
// buttons grow; This Scene can override it. Under slide Fit all the slide and
// the bigger choice band must both fit the window with nothing to scroll.
// Runs at 1366x768, 1280x720 at 1.5 and on iPhone 15. Synthetic content only.
// Usage: bun scripts/slide-choice-text-e2e.ts [out-dir]   (CYNARIO_BASE_URL reuses a server)
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices, type BrowserContextOptions, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const harness = createDevServerHarness({ port: 4437, externalUrl: process.env.CYNARIO_BASE_URL });
const ID = 'slide-choice-text';
const now = '2026-12-01T00:00:00.000Z';

const slide = [
  '## Ransomware note on the file server',
  '',
  '- The help desk has three calls about locked files.',
  '- The backup job last finished at 02:00.',
  '- Legal asks whether customer data was touched.',
  '- The press office wants a holding line by noon.',
].join('\n');
const choices = ['Isolate the file server', 'Call the incident lead', 'Restore from backup'];
const scenario = {
  id: ID,
  version: '3',
  startNodeId: 'brief',
  meta: { title: 'Slide choices', created: now, modified: now },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'brief',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Briefing slide',
        sceneMode: 'slides',
        content: slide,
        outputs: choices.map((label, i) => ({ id: `c${i}`, label })),
      },
    },
    ...choices.map((label, i) => ({
      id: `end${i}`,
      type: 'outcome',
      position: { x: 0, y: 0 },
      data: { title: `After ${label}`, sceneMode: 'decision', content: 'Done.' },
    })),
  ],
  edges: choices.map((_, i) => ({
    id: `e${i}`,
    source: 'brief',
    target: `end${i}`,
    sourceHandle: `c${i}`,
  })),
} as unknown as Scenario;

const profiles: [string, BrowserContextOptions][] = [
  ['desktop-1366x768', { viewport: { width: 1366, height: 768 } }],
  ['desktop-1280x720-1.5', { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 }],
  ['iphone-15', devices['iPhone 15']],
];

async function seed(p: Page, settings: unknown) {
  await p.addInitScript(
    ({ scenario, settings }) => {
      try {
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
        if (settings) localStorage.setItem('cynario_settings', JSON.stringify(settings));
      } catch {
        /* opaque document */
      }
    },
    { scenario, settings }
  );
}
async function openSlide(p: Page) {
  await p.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
  const frame = p.locator('iframe[data-runtime-slide-layout]').first();
  await frame.waitFor({ state: 'visible', timeout: 30_000 });
  await frame
    .contentFrame()
    .getByRole('heading', { name: 'Ransomware note on the file server' })
    .waitFor({ timeout: 30_000 });
  await choiceButton(p).waitFor({ state: 'visible', timeout: 15_000 });
  await p.waitForTimeout(600);
}
const choiceButton = (p: Page) =>
  p.locator('[data-standard-choice]', { hasText: 'Isolate the file server' }).first();
async function measure(p: Page) {
  return p.evaluate(() => {
    const main = document.querySelector('main[data-scenario-player-content]') as HTMLElement;
    const button = [...document.querySelectorAll<HTMLElement>('[data-standard-choice]')].find(
      (b) => b.textContent?.includes('Isolate the file server')
    )!;
    const band = button.closest('[data-decision-choice-band]')!.getBoundingClientRect();
    const frame = document.querySelector('iframe[data-runtime-slide-layout]')!;
    const slide = frame.getBoundingClientRect();
    const root = main.closest('.min-h-screen')!;
    return {
      fontPx: parseFloat(getComputedStyle(button).fontSize),
      attr: main.getAttribute('data-view-choice-text'),
      scaleVar: getComputedStyle(main).getPropertyValue('--cy-view-choice-scale').trim(),
      pageScrolls:
        root.getBoundingClientRect().bottom + scrollY > innerHeight + 1 ||
        document.documentElement.scrollHeight > innerHeight + 1,
      bandBottom: Math.round(band.bottom),
      slideBottom: Math.round(slide.bottom),
      bandTop: Math.round(band.top),
      slideHeight: Math.round(slide.height),
      innerHeight,
    };
  });
}
async function openView(p: Page) {
  await p.getByRole('button', { name: 'View', exact: true }).click();
  const panel = p.getByRole('dialog', { name: 'View', exact: true });
  await panel.waitFor();
  return panel;
}
async function closeView(panel: Locator) {
  await panel.getByRole('button', { name: 'Close View', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
}
async function level(panel: Locator, name: string) {
  const radio = panel.getByRole('radio', { name, exact: true });
  await radio.click();
  assert.equal(await radio.getAttribute('aria-checked'), 'true');
}
async function choose(panel: Locator, name: string, option: string) {
  const button = panel
    .getByRole('group', { name: new RegExp(`^${name}`) })
    .getByRole('button', { name: option, exact: true });
  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'), 'true', `${name}: ${option}`);
}
async function shot(p: Page, name: string) {
  if (out) await p.screenshot({ path: join(out, `${name}.png`) });
}

await harness.start();
const browser = await chromium.launch();
const failures: string[] = [];
const report: Record<string, unknown> = {};
if (out) await mkdir(out, { recursive: true });
try {
  for (const [name, options] of profiles) {
    const touch = !!options.hasTouch;
    // 1. Nothing set: identical to today.
    let context = await browser.newContext(options);
    let p = await context.newPage();
    p.on('pageerror', (e) => failures.push(`${name} default: ${e.message}`));
    await seed(p, null);
    await openSlide(p);
    const base = await measure(p);
    report[`${name}-default`] = base;
    assert.equal(base.attr, null, `${name}: no choice size markup by default`);
    assert.equal(base.scaleVar, '', `${name}: no choice scale by default`);
    let panel = await openView(p);
    assert.equal(
      await panel.locator('[data-view-slide-choices]').count(),
      0,
      `${name}: All scenes shows no Choice buttons section`
    );
    await closeView(panel);
    await context.close();

    // 2. Decision scenes Text size, set from the slide, under slide Fit all.
    context = await browser.newContext(options);
    p = await context.newPage();
    p.on('pageerror', (e) => failures.push(`${name}: ${e.message}`));
    await seed(p, { viewCascade: { v: 1, all: { slideSize: 'fit-all' } } });
    await openSlide(p);
    panel = await openView(p);
    await level(panel, 'Slide scenes');
    await panel.locator('[data-view-slide-choices]').waitFor();
    await choose(panel, 'Choice text size', 'Extra large');
    await shot(p, `${name}-view-choice-buttons`);
    assert.deepEqual(
      await p.evaluate(
        () => JSON.parse(localStorage.getItem('cynario_settings')!).viewCascade.decision
      ),
      { textSize: 'extra-large' },
      `${name}: written at Decision scenes`
    );
    await closeView(panel);
    await p.waitForTimeout(800);
    const xl = await measure(p);
    report[`${name}-extra-large-fit-all`] = xl;
    assert.equal(xl.attr, 'extra-large', `${name}: choice size applied`);
    assert.ok(
      Math.abs(xl.fontPx - base.fontPx * 1.6) < 0.6,
      `${name}: font ${base.fontPx} -> ${xl.fontPx}`
    );
    if (!touch) {
      assert.equal(xl.pageScrolls, false, `${name}: nothing to scroll under Fit all`);
      assert.ok(xl.slideBottom <= xl.bandTop + 1, `${name}: slide ends above the choices`);
      assert.ok(xl.bandBottom <= xl.innerHeight + 1, `${name}: choices inside the window`);
      assert.ok(xl.slideHeight > 120, `${name}: slide still visible (${xl.slideHeight}px)`);
    }
    await shot(p, `${name}-slide-choices-extra-large`);

    // This Scene overrides Decision scenes for this slide only.
    panel = await openView(p);
    await level(panel, 'This Scene');
    await choose(panel, 'Choice text size', 'Large');
    await closeView(panel);
    await p.waitForTimeout(400);
    const own = await measure(p);
    assert.equal(own.attr, 'large', `${name}: This Scene choice size`);
    assert.ok(Math.abs(own.fontPx - base.fontPx * 1.3) < 0.6, `${name}: font ${own.fontPx}`);
    if (!touch) assert.equal(own.pageScrolls, false, `${name}: Large still fits`);
    await context.close();
  }
} finally {
  await browser.close();
  harness.stop();
}
console.log(JSON.stringify(report, null, 1));
assert.deepEqual(failures, []);
console.log('slide-choice-text-e2e: ok');
