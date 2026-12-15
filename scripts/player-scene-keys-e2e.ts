// Against a local dev or production server: bun scripts/player-scene-keys-e2e.ts http://127.0.0.1:4321
import assert from 'node:assert/strict';
import { chromium, type BrowserContext, type Page } from 'playwright';
import scenario from '../src/lib/publicTabletopScenario.json';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:4321').origin;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname));
const browser = await chromium.launch({ headless: true });
const errors: string[] = [];
async function localOnly(context: BrowserContext) {
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)));
  await context.route(/^https?:/, (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort()
  );
}
async function seed(context: BrowserContext) {
  await localOnly(context);
  await context.addInitScript(
    ({ s, origin }) => {
      if (window !== window.top || location.origin !== origin) return;
      localStorage.setItem(`cynario_scenario_${s.id}`, JSON.stringify(s));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([s.id]));
    },
    { s: scenario, origin }
  );
}
const setup = [
  /^Technical: investigation/,
  /^Mid-sized: blended/,
  /^Core: complete/,
  /^Facilitated group:/,
  /^Begin this exercise$/,
];
const nav = (p: Page) => p.locator('[data-slides-navigation]');
const heading = (p: Page) => p.locator('[data-scenario-player-content] h2').first();
const slide = async (p: Page, n: number) => {
  try {
    await nav(p).getByText(`Slide ${n} of 4`, { exact: true }).waitFor();
    // A preview may paint before its durable command acknowledgement. Use the
    // same enabled-state boundary that a click on Presenter navigation respects.
    if (new URL(p.url()).pathname.startsWith('/presenter')) {
      await nav(p).locator('button:enabled').first().waitFor();
    }
  } catch (cause) {
    const state = await p.evaluate(() => ({
      focus: document.activeElement?.outerHTML.slice(0, 180),
      nav: document.querySelector('[data-slides-navigation]')?.textContent,
      dialog: document.querySelector('[role="dialog"]')?.getAttribute('aria-label'),
    }));
    throw new Error(`Expected slide ${n} at ${p.url()}: ${JSON.stringify(state)}`, { cause });
  }
};
async function headingInView(p: Page) {
  const bounds = await heading(p).evaluate((h) => ({
    focused: document.activeElement === h,
    top: h.getBoundingClientRect().top,
    bottom: h.getBoundingClientRect().bottom,
    stickyBottom: document.querySelector('header.sticky')!.getBoundingClientRect().bottom,
    viewport: innerHeight,
  }));
  assert.ok(
    bounds.focused && bounds.top >= bounds.stickyBottom - 1 && bounds.bottom <= bounds.viewport,
    JSON.stringify(bounds)
  );
  return bounds;
}
async function ordinary() {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true });
  await localOnly(ctx);
  const p = await ctx.newPage();
  await p.goto(`${origin}/scenario?id=${scenario.id}`);
  await p.locator(`[data-mp-play="${scenario.id}"]`).click();
  await p.waitForURL((url) => url.pathname.replace(/\/$/, '') === '/player');
  const firstChoice = p.getByRole('button', { name: setup[0] });
  await firstChoice.waitFor();
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'BODY');
  await p.keyboard.press('ArrowRight');
  await firstChoice.scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await p.evaluate(() => scrollY > 0), 'long setup scene must scroll on phone');
  for (const name of setup) {
    await p.getByRole('button', { name }).click();
    await p.waitForFunction(() =>
      document.activeElement?.matches('[data-scenario-player-content] h2')
    );
    const b = await headingInView(p);
    console.log(
      `phone: ${await heading(p).innerText()} heading top ${b.top.toFixed(1)}, header bottom ${b.stickyBottom.toFixed(1)}`
    );
  }
  await slide(p, 1);
  await p.reload(); // fresh ordinary document, resumed directly into the real first deck
  await slide(p, 1);
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'BODY');
  await p.keyboard.press('ArrowRight');
  await slide(p, 2);
  const iframe = p.frameLocator('iframe[data-host-controlled]');
  await iframe.locator('.present h1').first().click();
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'IFRAME');
  // Neither a lookalike message in the host nor a message from the focused opaque
  // frame with a missing capability may move the deck. A real frame key still can.
  const frameEl = p.locator('iframe[data-host-controlled]');
  assert.equal(await frameEl.getAttribute('sandbox'), 'allow-scripts');
  await p.evaluate(() =>
    window.postMessage({ type: 'cynario:slide-arrow', key: 'ArrowRight' }, location.origin)
  );
  await iframe
    .locator('html')
    .evaluate(() =>
      parent.postMessage({ type: 'cynario:slide-arrow', key: 'ArrowRight', token: 'wrong' }, '*')
    );
  await p.keyboard.press('ArrowLeft');
  await slide(p, 1);
  const stage = p.locator('[data-slides-stage]');
  await stage.focus();
  for (const key of ['Shift+ArrowRight', 'Alt+ArrowRight', 'Control+ArrowRight', 'Meta+ArrowRight'])
    await p.keyboard.press(key);
  await slide(p, 1);
  await p.keyboard.press('ArrowRight');
  await slide(p, 2);
  await nav(p).focus();
  await p.keyboard.press('ArrowLeft');
  await slide(p, 1);
  await nav(p).getByRole('button', { name: 'Next slide' }).click();
  await slide(p, 2);
  const pageY = await p.evaluate(() => scrollY);
  await p.keyboard.press('ArrowRight');
  await slide(p, 3);
  assert.equal(await p.evaluate(() => scrollY), pageY, 'no scene-entry scroll within a deck');
  const view = p.getByRole('button', { name: 'View', exact: true });
  await view.click();
  const dialog = p.getByRole('dialog', { name: 'View', exact: true });
  await dialog.waitFor();
  await p.keyboard.press('ArrowLeft');
  await slide(p, 3);
  await p.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(
    await view.evaluate((e) => e === document.activeElement),
    true,
    'View retains focus'
  );
  await p.keyboard.press('ArrowRight');
  await slide(p, 3);
  // Probe native editing in the focused opaque reader without adding a synthetic scene.
  await iframe.locator('[data-slide-scroll]').evaluate((el) => {
    const input = document.createElement('input');
    input.id = 'key-edit-probe';
    el.append(input);
  });
  const input = iframe.locator('#key-edit-probe');
  await input.fill('ac');
  await input.press('ArrowLeft');
  await p.keyboard.type('b');
  assert.equal(await input.inputValue(), 'abc');
  await slide(p, 3);
  await iframe.locator('.present h1').first().click();
  await p.keyboard.press('ArrowRight');
  await slide(p, 4);
  await p.keyboard.press('ArrowRight');
  await slide(p, 4);
  assert.equal(await heading(p).innerText(), 'Friday handoff at the Institution');
  const exit = p.getByRole('button', { name: 'Read the first detection and customer reports' });
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await p.waitForFunction(
    (el) => {
      const box = el.getBoundingClientRect();
      const dock = document.querySelector('[data-slides-navigation]')!.getBoundingClientRect();
      const header = document.querySelector('header.sticky')!.getBoundingClientRect();
      return box.top >= header.bottom && box.bottom <= dock.top + 1;
    },
    await exit.elementHandle()
  );
  await exit.tap();
  await p.getByRole('heading', { name: 'First reports at 17:42', exact: true }).waitFor();
  await headingInView(p);
  await ctx.close();
}
async function facilitated() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  await seed(ctx);
  const p = await ctx.newPage();
  await p.goto(`${origin}/presenter?id=${scenario.id}`);
  const opened = ctx.waitForEvent('page');
  await p
    .getByRole('button', { name: 'Start presentation and open participant', exact: true })
    .click();
  const participant = await opened;
  const controls = p.getByRole('region', { name: 'Presenter controls', exact: true });
  const technical = controls.getByRole('button', { name: setup[0] });
  const executive = controls.getByRole('button', { name: /^Executive:/ });
  await technical.waitFor();
  await participant.bringToFront();
  await participant.keyboard.press('ArrowRight');
  await participant.keyboard.press('Enter');
  await technical.waitFor();
  await p.bringToFront();
  // Start from the same trusted workspace focus stop used after a Presenter command.
  await p.locator('main[data-slide-key-target]').focus();
  for (const [key, expected] of [
    ['ArrowRight', technical],
    ['ArrowDown', executive],
    ['ArrowLeft', technical],
  ] as const) {
    await p.keyboard.press(key);
    assert.ok(await expected.evaluate((el) => el === document.activeElement));
  }
  await p.keyboard.press('Enter');
  for (const name of setup.slice(1)) await controls.getByRole('button', { name }).click();
  await slide(p, 1);
  await p.bringToFront();
  const next = nav(p).getByRole('button', { name: 'Next slide' });
  await p.waitForFunction(
    () =>
      document.querySelector<HTMLButtonElement>(
        '[data-slides-navigation] button[aria-label="Next slide"]'
      )?.disabled === false
  );
  assert.equal(await p.evaluate(() => document.activeElement?.tagName), 'BODY');
  await p.keyboard.press('ArrowRight');
  await slide(p, 2);
  await participant.bringToFront();
  const readOnly = participant.frameLocator('iframe[data-interaction-locked]');
  const projected = readOnly.getByRole('heading', {
    name: 'Technology supporting the work',
    includeHidden: true,
  });
  await projected.waitFor();
  await participant.keyboard.press('ArrowRight');
  await readOnly.locator('[data-slide-scroll]').click();
  await participant.keyboard.press('ArrowRight');
  await slide(p, 2);
  await projected.waitFor();
  assert.equal(await readOnly.locator('script[data-slide-keys]').count(), 0);
  await p.bringToFront();
  await next.click();
  await slide(p, 3);
  // This tabletop has no editable slide. Add a standard native field to the
  // Presenter host to exercise document-level routing with real caret events.
  await p.locator('main').evaluate((el) => {
    const input = document.createElement('input');
    input.id = 'presenter-key-probe';
    el.prepend(input);
  });
  const field = p.locator('#presenter-key-probe');
  await field.fill('ac');
  await field.press('ArrowLeft');
  await p.keyboard.type('b');
  assert.equal(await field.inputValue(), 'abc');
  await slide(p, 3);
  await p.locator('[data-presenter-preview-region]').focus();
  await p.keyboard.press('ArrowLeft');
  await slide(p, 2);
  await p.locator('[data-slide-select]').first().click();
  await slide(p, 1);
  await p.keyboard.press('ArrowRight');
  await slide(p, 2);
  await p.getByRole('button', { name: 'Display', exact: true }).click();
  const dialog = p.getByRole('dialog', { name: 'Display', exact: true });
  await dialog.waitFor();
  await p.keyboard.press('ArrowRight');
  await slide(p, 2);
  await p.keyboard.press('Escape');
  await nav(p).focus();
  await p.keyboard.press('ArrowRight');
  await slide(p, 3);
  await p.keyboard.press('ArrowRight');
  await slide(p, 4);
  await p.keyboard.press('ArrowRight');
  await slide(p, 4);
  await controls
    .getByRole('button', { name: 'Read the first detection and customer reports' })
    .waitFor();
  await ctx.close();
}
try {
  await ordinary();
  await facilitated();
  assert.deepEqual(errors, []);
  console.log(
    'PASS: ordinary and Presenter arrows, sandbox reader, participant isolation, explicit branching and mobile scene entry.'
  );
} finally {
  await browser.close();
}
