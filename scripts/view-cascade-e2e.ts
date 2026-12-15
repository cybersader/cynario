// View settings cascade: All scenes, then Slide or Decision scenes, then This
// Scene. Sets Text size at each level and checks the effective size on a
// Decision scene, a slide and the overridden Scene, then Reset to default.
// Decision Fit all must remove page scrolling with choices at 44 px or more,
// and with nothing set the Player must carry none of the new attributes.
// Runs on desktop, iPhone 15 and iPad Mini. Synthetic content only.
// Usage: bun scripts/view-cascade-e2e.ts [out-dir]   (CYNARIO_BASE_URL reuses a server)
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices, type BrowserContextOptions, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const harness = createDevServerHarness({ port: 4436, externalUrl: process.env.CYNARIO_BASE_URL });
const ID = 'view-cascade';
const now = '2026-12-01T00:00:00.000Z';

const longPrompt = Array.from(
  { length: 5 },
  (_, i) =>
    `Step ${i + 1}. The incident lead reads the latest alert, checks who owns the affected system, and writes one line in the shared log before the next update.`
).join('\n\n');

function node(id: string, title: string, mode: string, content: string, next?: string) {
  return {
    id,
    type: id === 'intro' ? 'start' : next ? 'node' : 'outcome',
    position: { x: 0, y: 0 },
    data: {
      title,
      sceneMode: mode,
      content,
      ...(next ? { outputs: [{ id: `go-${id}`, label: `Go from ${title}` }] } : {}),
    },
  };
}
const slide = (heading: string) => `## ${heading}\n\nEach team owns one step of the response.`;
const scenario = {
  id: ID,
  version: '3',
  startNodeId: 'intro',
  meta: { title: 'View cascade', created: now, modified: now },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    node('intro', 'Briefing', 'decision', 'Read the room brief, then continue.', 'a'),
    node('a', 'Slide A', 'slides', slide('Slide A heading'), 'b'),
    node('b', 'Slide B', 'slides', slide('Slide B heading'), 'd'),
    node('d', 'Long decision', 'decision', longPrompt, 'end'),
    node('end', 'Debrief', 'decision', 'Done.'),
  ],
  edges: [
    ['intro', 'a'],
    ['a', 'b'],
    ['b', 'd'],
    ['d', 'end'],
  ].map(([source, target]) => ({
    id: `${source}-${target}`,
    source,
    target,
    sourceHandle: `go-${source}`,
  })),
} as unknown as Scenario;

const profiles: [string, BrowserContextOptions][] = [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['iphone-15', devices['iPhone 15']],
  ['ipad-mini', devices['iPad Mini']],
];

const viewTrigger = (p: Page) => p.getByRole('button', { name: 'View', exact: true });
async function openView(p: Page) {
  await viewTrigger(p).click();
  const panel = p.getByRole('dialog', { name: 'View', exact: true });
  await panel.waitFor();
  return panel;
}
async function closeView(p: Page, panel: Locator) {
  await panel.getByRole('button', { name: 'Close View', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
}
const group = (panel: Locator, name: string) =>
  panel.getByRole('group', { name: new RegExp(`^${name}`) });
async function choose(panel: Locator, name: string, option: string) {
  const button = group(panel, name).getByRole('button', { name: option, exact: true });
  await button.click();
  assert.equal(await button.getAttribute('aria-pressed'), 'true', `${name}: ${option} selected`);
}
async function level(panel: Locator, name: string) {
  const radio = panel.getByRole('radio', { name, exact: true });
  await radio.click();
  assert.equal(await radio.getAttribute('aria-checked'), 'true');
}
async function next(p: Page, title: string) {
  await p
    .getByRole('button', { name: `Go from ${title}` })
    .first()
    .click();
}
async function slideText(p: Page, heading: string) {
  const frame = p.locator('iframe[data-runtime-slide-layout]').first();
  await frame.waitFor({ state: 'visible' });
  const doc = frame.contentFrame();
  await doc.getByRole('heading', { name: heading }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(300);
  return doc.locator('html').evaluate((el) => el.getAttribute('data-view-text'));
}
async function decisionScale(p: Page) {
  return p
    .locator('main[data-scenario-player-content]')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--cy-view-type-scale').trim());
}
async function targets(p: Page, panel: Locator, touch: boolean) {
  const small = await panel.locator('button:visible').evaluateAll((els) =>
    els
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.height < 44)
      .map((r) => Math.round(r.height))
  );
  // Desktop keeps the compact pointer sizes; touch screens get 44 px targets.
  if (touch) assert.deepEqual(small, [], 'View touch targets are 44 px or more');
  const { width } = p.viewportSize()!;
  const box = (await panel.boundingBox())!;
  assert.ok(box.x >= 0 && box.x + box.width <= width + 1, 'View fits the screen width');
}
/** The Player fills the screen; it scrolls when its content runs past the bottom. */
function pageScrolls() {
  const root = document
    .querySelector('main[data-scenario-player-content]')!
    .closest('.min-h-screen')!;
  return root.getBoundingClientRect().bottom + scrollY > innerHeight + 1;
}
async function shot(p: Page, name: string) {
  if (out) await p.screenshot({ path: join(out, `${name}.png`) });
}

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

await harness.start();
const browser = await chromium.launch();
const failures: string[] = [];
const report: Record<string, unknown> = {};
if (out) await mkdir(out, { recursive: true });
try {
  for (const [name, options] of profiles) {
    const touch = !!options.hasTouch;
    // 1. Nothing set: identical to today, no new attributes anywhere.
    {
      const context = await browser.newContext(options);
      const p = await context.newPage();
      await seed(p, null);
      p.on('pageerror', (e) => failures.push(`${name} default: ${e.message}`));
      p.on(
        'console',
        (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 300))
      );
      await p.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
      await p
        .getByRole('heading', { name: 'Briefing' })
        .waitFor({ timeout: 15_000 })
        .catch(async (e) => {
          console.log((await p.locator('body').innerText()).slice(0, 1500), failures);
          throw e;
        });
      assert.equal(await decisionScale(p), '', `${name}: no text scale by default`);
      await next(p, 'Briefing');
      assert.equal(await slideText(p, 'Slide A heading'), null, `${name}: slide default size`);
      await next(p, 'Slide A');
      await slideText(p, 'Slide B heading');
      await next(p, 'Slide B');
      await p.getByRole('heading', { name: 'Long decision' }).waitFor();
      const main = p.locator('main[data-scenario-player-content]');
      assert.deepEqual(
        await main.evaluate((el) => [
          el.hasAttribute('data-decision-fit'),
          el.style.zoom,
          el.style.getPropertyValue('--cy-decision-fit'),
        ]),
        [false, '', ''],
        `${name}: no Fit all markup by default`
      );
      await context.close();
    }

    // 2. Cascade.
    const context = await browser.newContext(options);
    const p = await context.newPage();
    await seed(p, null);
    p.on('pageerror', (e) => failures.push(`${name}: ${e.message}`));
    await p.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
    await p.getByRole('heading', { name: 'Briefing' }).waitFor();

    let panel = await openView(p);
    assert.equal(
      await panel.getByRole('radio', { name: 'All scenes' }).getAttribute('aria-checked'),
      'true',
      `${name}: opens on All scenes`
    );
    await choose(panel, 'Text size', 'Large');
    await targets(p, panel, touch);
    await shot(p, `${name}-view-all-scenes-decision`);
    await closeView(p, panel);
    assert.equal(await decisionScale(p), '1.3', `${name}: All scenes Large on a Decision`);

    await next(p, 'Briefing');
    assert.equal(await slideText(p, 'Slide A heading'), 'large', `${name}: slide inherits All`);
    panel = await openView(p);
    await level(panel, 'Slide scenes');
    await choose(panel, 'Text size', 'Extra large');
    assert.equal(await slideText(p, 'Slide A heading'), 'extra-large', `${name}: Slide scenes`);
    await level(panel, 'This Scene');
    await choose(panel, 'Text size', 'Standard');
    assert.equal(await slideText(p, 'Slide A heading'), null, `${name}: This Scene Standard`);
    await shot(p, `${name}-view-this-scene`);
    await level(panel, 'All scenes');
    const marker = await group(panel, 'Text size').locator('[data-view-override]').textContent();
    assert.equal(marker, 'Set for this Scene: Standard', `${name}: override marker`);
    await shot(p, `${name}-view-all-scenes-marker`);
    await level(panel, 'Slide scenes');
    await shot(p, `${name}-view-slide-scenes-marker`);
    await targets(p, panel, touch);
    if (touch) {
      // Tapping the slide closes View.
      const box = (await p.locator('[data-slides-stage]').boundingBox())!;
      const pane = (await panel.boundingBox())!;
      const y = Math.max(box.y + 10, Math.min(box.y + box.height - 10, pane.y + pane.height + 20));
      const x =
        pane.y + pane.height + 20 > box.y + box.height - 10
          ? Math.min(pane.x - 10, box.x + 10)
          : box.x + box.width / 2;
      report[`${name}-tap-point`] = { x, y, box, pane };
      await p.touchscreen.tap(x, y);
      await panel.waitFor({ state: 'hidden' });
    } else await closeView(p, panel);

    await next(p, 'Slide A');
    assert.equal(
      await slideText(p, 'Slide B heading'),
      'extra-large',
      `${name}: another slide uses Slide scenes`
    );
    // Reset to default on This Scene returns to the type value.
    panel = await openView(p);
    await level(panel, 'This Scene');
    await choose(panel, 'Text size', 'Large');
    assert.equal(await slideText(p, 'Slide B heading'), 'large');
    await panel.getByRole('button', { name: /^Reset Text size for this Scene/ }).click();
    assert.equal(await slideText(p, 'Slide B heading'), 'extra-large', `${name}: reset`);
    assert.equal(await panel.locator('[data-view-reset]').count(), 0, `${name}: reset hidden`);
    await closeView(p, panel);

    await next(p, 'Slide B');
    await p.getByRole('heading', { name: 'Long decision' }).waitFor();
    assert.equal(await decisionScale(p), '1.3', `${name}: Decision keeps All scenes Large`);
    const scrolls = await p.evaluate(pageScrolls);
    report[`${name}-decision-scrolls-normally`] = scrolls;

    // Decision Fit all at the Decision scenes level.
    panel = await openView(p);
    await level(panel, 'Decision scenes');
    // The page reflows as the Scene shrinks; View may close with it on a small screen.
    await group(panel, 'Size').getByRole('button', { name: 'Fit all', exact: true }).click();
    await p.waitForTimeout(500);
    report[`${name}-view-open-after-fit`] = await panel.isVisible();
    if (await panel.isVisible()) {
      await shot(p, `${name}-view-decision-fit-all`);
      await closeView(p, panel);
    }
    assert.deepEqual(
      await p.evaluate(
        () => JSON.parse(localStorage.getItem('cynario_settings')!).viewCascade.decision
      ),
      { decisionSize: 'fit-all' }
    );
    await p.waitForTimeout(800);
    const fit = await p.evaluate(() => {
      const main = document.querySelector('main[data-scenario-player-content]') as HTMLElement;
      const choice = [...document.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Go from Long decision')
      )!;
      return {
        scale: Number(main.getAttribute('data-decision-fit')),
        scrolls: (() => {
          const root = main.closest('.min-h-screen')!;
          return root.getBoundingClientRect().bottom + scrollY > innerHeight + 1;
        })(),
        choiceHeight: choice.getBoundingClientRect().height,
      };
    });
    report[`${name}-fit-all`] = fit;
    if (scrolls) {
      assert.ok(fit.scale >= 0.6 && fit.scale < 1, `${name}: Fit all scale ${fit.scale}`);
      assert.equal(fit.scrolls, false, `${name}: Fit all leaves nothing to scroll`);
    }
    assert.ok(fit.choiceHeight >= 44, `${name}: choice is ${fit.choiceHeight}px tall`);
    await shot(p, `${name}-decision-fit-all`);
    await context.close();
  }
} finally {
  await browser.close();
  harness.stop();
}
console.log(JSON.stringify(report, null, 1));
assert.deepEqual(failures, []);
console.log('view-cascade-e2e: ok');
