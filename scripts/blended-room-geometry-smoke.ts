// Run from the project root: bun scripts/blended-room-geometry-smoke.ts
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const title =
  'Facilitating a team workshop: choosing a pace that works for everyone during the first round of a shared planning exercise, from the opening briefing through discussion and the final group decision';
const options = [
  'Keep the current pace',
  'Pause for questions',
  'Split into pairs for a short discussion',
];
const choice = (id: string, label: string, order = 0) => ({ id, type: 'button', label, order });
const fixture = {
  id: 'pace-workshop-smoke',
  version: '3',
  startNodeId: 'briefing',
  meta: { title, created: '2026-11-01T00:00:00Z', modified: '2026-11-01T00:00:00Z' },
  nodes: [
    {
      id: 'briefing',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Opening briefing',
        sceneMode: 'slides',
        content:
          '---\ntheme: briefing-v1\n---\n<p class="briefing-kicker">Phase 1: Preparation and framing</p>\n<h1>Set the pace for the room</h1>\n<dl class="briefing-facts"><dt>Discussion</dt><dd>Give everyone a moment to read the prompt before choosing a direction.</dd><dt>Decisions</dt><dd>Use the time to compare the options and agree on a next step.</dd></dl>',
        outputs: [choice('begin', 'Check the room')],
      },
    },
    {
      id: 'pace',
      type: 'decision',
      position: { x: 200, y: 0 },
      data: {
        title: 'How will you pace the next round?',
        sceneMode: 'decision',
        content:
          'The first round has just ended. Two tables are ready to move on. At the third, someone is still explaining their idea.\n\n**You have ten minutes left.** Choose how to use that time so every table can contribute.',
        outputs: options.map((label, i) => choice(`option-${i}`, label, i)),
      },
    },
    ...options.map((label, i) => ({
      id: `end-${i}`,
      type: 'outcome',
      position: { x: 400, y: 100 * i },
      data: {
        title: `Your approach: ${label}`,
        content: 'The group follows your lead.',
        outputs: [],
      },
    })),
  ],
  edges: [
    { id: 'open', source: 'briefing', sourceHandle: 'begin', target: 'pace' },
    ...options.map((_, i) => ({
      id: `edge-${i}`,
      source: 'pace',
      sourceHandle: `option-${i}`,
      target: `end-${i}`,
    })),
  ],
};
const dir = await mkdtemp(join('/tmp', 'blended-room-geometry-'));
const check = (value: unknown, message: string) => {
  if (!value) failures.push(message);
};
const failures: string[] = [];
const errors: string[] = [];
const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const address = probe.address();
assert.ok(address && typeof address !== 'string');
const port = address.port;
await new Promise<void>((r) => probe.close(() => r()));
const origin = process.env.PLAYER_SMOKE_URL ?? `http://127.0.0.1:${port}`;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname), 'local smoke only');
const harness = createDevServerHarness({ port, externalUrl: origin });
const server = process.env.PLAYER_SMOKE_URL
  ? undefined
  : spawn(
      'node',
      ['node_modules/astro/astro.js', 'dev', '--host', '127.0.0.1', '--port', String(port)],
      {
        env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
        stdio: ['ignore', 'ignore', 'inherit'],
      }
    );
const closed = server && once(server, 'exit');
let browser: Browser | undefined;
async function box(locator: Locator) {
  const b = await locator.boundingBox();
  assert.ok(b);
  return b;
}
const viewTrigger = (p: Page) => p.getByRole('button', { name: 'View', exact: true });
async function openView(p: Page) {
  await viewTrigger(p).click();
  const panel = p.getByRole('dialog', { name: 'View', exact: true });
  await panel.waitFor();
  return panel;
}
const setting = (panel: Locator, group: string, option: string) =>
  panel
    .getByRole('group', { name: group, exact: true })
    .getByRole('button', { name: option, exact: true });
async function closeView(p: Page, panel: Locator, escape = false) {
  if (escape) await p.keyboard.press('Escape');
  else await panel.getByRole('button', { name: 'Close View', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  assert.ok(
    await viewTrigger(p).evaluate((el) => el === document.activeElement),
    'focus returns to View'
  );
}
async function mode(p: Page, label: 'Reading' | 'Blended Room') {
  const panel = await openView(p);
  await setting(panel, 'Layout', label === 'Reading' ? 'Standard' : 'Wide').click();
  if (label === 'Blended Room') await setting(panel, 'Slide colors', 'Use app colors').click();
  await closeView(p, panel);
  await p
    .locator(
      label === 'Reading'
        ? '.cy-presentation-track:not(.room-stage)'
        : '.cy-presentation-track.room-stage'
    )
    .waitFor();
}
async function stable(p: Page) {
  await p.evaluate(async () => {
    await document.fonts.ready;
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
  });
}
async function afterReset(p: Page, panel: Locator, group: string, baseline: string) {
  const open = await panel.isVisible();
  check(
    open && (await setting(panel, group, baseline).evaluate((el) => el === document.activeElement)),
    `Reset ${group} keeps View open and focuses ${baseline}`
  );
  // Record the failure above but still exercise independent checks on the same run.
  if (!open) await openView(p);
}
async function screenshotView(p: Page, panel: Locator, name: string) {
  await stable(p);
  const bounds = await box(panel);
  const { width, height } = p.viewportSize()!;
  assert.ok(
    bounds.x >= 0 &&
      bounds.x + bounds.width <= width + 1 &&
      bounds.y >= 0 &&
      bounds.y + bounds.height <= height + 1,
    'View fits viewport'
  );
  assert.ok(
    await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
    'no horizontal panel overflow'
  );
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'no horizontal page overflow with View open'
  );
  await p.screenshot({ path: join(dir, name), animations: 'disabled' });
}
async function renderedText(locator: Locator) {
  await locator.waitFor({ state: 'visible' });
  return locator.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const glyph = range.getClientRects()[0];
    return { font: parseFloat(getComputedStyle(el).fontSize), height: glyph.height };
  });
}
async function header(p: Page, test: boolean) {
  const row = p.locator('[data-player-utility-row]');
  const titleEl = row.locator('h1');
  assert.equal((await titleEl.innerText()).trim(), title);
  const rb = await box(row);
  const hb = await box(row.locator('..'));
  const controls = [
    row.locator('a').first(),
    ...(test ? [row.getByRole('link', { name: 'Edit this Scene' })] : []),
    row.getByRole('button', { name: 'View', exact: true }),
  ];
  const buttons = [];
  for (const ctl of controls) {
    await ctl.click({ trial: true });
    buttons.push(await box(ctl));
  }
  console.log('header', {
    mode: test ? 'test' : 'ordinary',
    row: rb,
    header: hb,
    controls: buttons,
    clipped: await titleEl.evaluate((el) => el.scrollWidth > el.clientWidth),
  });
  check(
    rb.height <= 56 &&
      buttons.every(
        (b) =>
          b.width >= 44 &&
          b.height >= 44 &&
          b.x >= 0 &&
          b.x + b.width <= rb.width &&
          Math.abs(b.y - buttons[0].y) <= 2
      ),
    'header controls reachable in one compact row'
  );
}
async function decision(p: Page, phone: boolean) {
  const main = p.locator('main[data-room-decision]');
  await main.waitFor();
  await stable(p);
  const prose = await box(main.locator('.markdown-content'));
  const choices = main.locator('[data-standard-choice]');
  assert.deepEqual(
    (await choices.allInnerTexts()).map((s) => s.trim()),
    options
  );
  const boxes = await Promise.all((await choices.all()).map(box));
  const widths = await p.evaluate(() => [innerWidth, document.documentElement.scrollWidth]);
  console.log(phone ? 'phone decision' : 'desktop decision', { prose, choices: boxes, widths });
  check(widths[0] === widths[1], 'no page overflow');
  check(
    phone
      ? boxes[0].y >= prose.y + prose.height - 1
      : boxes[0].x >= prose.x + prose.width - 1 && Math.abs(boxes[0].y - prose.y) <= 4,
    phone ? 'choices follow prose' : 'choices alongside prose'
  );
  check(
    boxes.every((b) => b.width >= 44 && b.height >= 44 && b.x >= 0 && b.x + b.width <= widths[0]),
    'choices fit horizontally with usable targets'
  );
  await p.screenshot({
    path: join(dir, phone ? 'phone.png' : 'desktop.png'),
    animations: 'disabled',
  });
}
try {
  await harness.start();
  browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
    colorScheme: 'dark',
  });
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    return u.origin === origin || !['http:', 'https:'].includes(u.protocol)
      ? r.continue()
      : r.abort();
  });
  ctx.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)));
  await ctx.addInitScript(
    ({ fixture, origin }) => {
      if (location.origin !== origin || window !== top) return;
      localStorage.setItem('cynario_theme', 'dark');
      if (!localStorage.getItem(`cynario_scenario_${fixture.id}`)) {
        localStorage.setItem(`cynario_scenario_${fixture.id}`, JSON.stringify(fixture));
        localStorage.setItem('cynario_scenario_index', JSON.stringify([fixture.id]));
      }
      if (!localStorage.getItem('cynario_settings'))
        localStorage.setItem(
          'cynario_settings',
          JSON.stringify({ theme: 'dark', seenTours: { 'builder-first-run': 999 } })
        );
    },
    { fixture, origin }
  );
  const builder = await ctx.newPage();
  await builder.goto(`${origin}/builder?id=${fixture.id}`, { waitUntil: 'networkidle' });
  const popup = builder.waitForEvent('popup');
  await builder.getByRole('button', { name: 'Test scenario' }).click();
  const p = await popup;
  await p.getByText('Test Mode', { exact: true }).waitFor();
  assert.ok(new URL(p.url()).searchParams.get('testTicket'));
  await header(p, true);
  const frame = p.locator('iframe[data-host-controlled]');
  await frame.waitFor();
  await stable(p);
  const reading = await box(frame);
  await mode(p, 'Blended Room');
  await stable(p);
  const wide = await box(frame);
  const slide = frame.contentFrame();
  console.log(
    'theme check',
    await frame.evaluate((el) => ({
      doc: el.getAttribute('srcdoc')?.slice(0, 320),
      bg: getComputedStyle(el.closest('.cy-presentation-canvas')!).backgroundColor,
    }))
  );
  await slide.locator('html[data-cynario-room="dark"] .reveal').waitFor({ timeout: 5000 });
  const painted = await slide
    .locator('.reveal')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  const host = await p
    .locator('.cy-presentation-canvas')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  // App colors: the slide paints nothing, so the room canvas shows through it.
  assert.equal(painted, 'rgba(0, 0, 0, 0)', 'the slide surface shows the actual room canvas');
  console.log('painted slide matches room', { painted, host });
  await p.screenshot({ path: join(dir, 'blended-slide.png'), animations: 'disabled' });
  const slidePanel = await openView(p);
  await slidePanel.getByRole('radio', { name: 'All scenes', checked: true }).waitFor();
  await screenshotView(p, slidePanel, 'desktop-view-slides.png');
  const slideHeading = slide.getByRole('heading', { name: 'Set the pace for the room' });
  const normalHeading = await renderedText(slideHeading);
  await setting(slidePanel, 'Text size', 'Large').click();
  await slide.locator('html[data-view-text="large"]').waitFor();
  const largeHeading = await renderedText(slideHeading);
  assert.ok(
    largeHeading.font > normalHeading.font && largeHeading.height > normalHeading.height,
    'briefing heading has larger visible glyphs'
  );
  await slidePanel.getByRole('button', { name: 'Reset Text size to Standard' }).click();
  await slide.locator('html:not([data-view-text])').waitFor();
  assert.deepEqual(
    await renderedText(slideHeading),
    normalHeading,
    'reset restores briefing typography'
  );
  await afterReset(p, slidePanel, 'Text size', 'Standard');
  await setting(slidePanel, 'Appearance', 'Light').click();
  await slide.locator('html[data-cynario-room="light"]').waitFor();
  const lightCanvas = await p
    .locator('.cy-presentation-canvas')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.notEqual(lightCanvas, host, 'Appearance changes painted canvas');
  assert.equal(
    await slide.locator('.reveal').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgba(0, 0, 0, 0)'
  );
  await slidePanel.getByRole('button', { name: 'Reset Appearance to System' }).click();
  await slide.locator('html[data-cynario-room="dark"]').waitFor();
  await afterReset(p, slidePanel, 'Appearance', 'System');
  await closeView(p, slidePanel, true);
  await mode(p, 'Reading');
  await slide.locator('html[data-cynario-room="dark"] .reveal').waitFor();
  assert.equal(
    await slide.locator('.reveal').evaluate((el) => getComputedStyle(el).backgroundColor),
    'rgba(0, 0, 0, 0)',
    'Standard keeps the chosen app colors'
  );
  const standardPanel = await openView(p);
  assert.equal(
    await setting(standardPanel, 'Slide colors', 'Use app colors').getAttribute('aria-pressed'),
    'true'
  );
  await setting(standardPanel, 'Slide colors', 'Use slide colors').click();
  await closeView(p, standardPanel);
  await slide.locator('html:not([data-cynario-room]) .reveal').waitFor();
  assert.notEqual(
    await slide.locator('.reveal').evaluate((el) => getComputedStyle(el).backgroundColor),
    host,
    'Use slide colors restores authored paper'
  );
  await stable(p);
  const restored = await box(frame);
  console.log('slide iframe', { reading, wide, restored });
  check(wide.width > 1.15 * reading.width, 'actual iframe expands by at least 15%');
  check(Math.abs(restored.width - reading.width) < 2, 'restores Reading iframe width');
  await mode(p, 'Blended Room');
  await p.getByRole('button', { name: 'Check the room' }).click();
  await decision(p, false);
  // Change the same live decision at the mobile breakpoint; no fixture or run reset.
  await p.setViewportSize({ width: 375, height: 812 });
  await header(p, true);
  await decision(p, true);
  await p.getByRole('button', { name: options[1] }).click();
  await p.getByRole('heading', { name: `Your approach: ${options[1]}` }).waitFor();
  await p.getByRole('link', { name: 'Edit this Scene' }).click();
  await p.waitForURL(`${origin}/builder?id=${fixture.id}`);
  const phoneContext = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    serviceWorkers: 'block',
    storageState: await ctx.storageState(),
  });
  await phoneContext.route('**/*', (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort()
  );
  const ordinary = await phoneContext.newPage();
  ordinary.on('pageerror', (err) => errors.push(err.message));
  await ordinary.goto(`${origin}/player?id=${fixture.id}`, { waitUntil: 'networkidle' });
  await header(ordinary, false);
  check(
    (await ordinary.getByText('Test Mode', { exact: true }).count()) === 0,
    'ordinary run must not show test badge'
  );
  await mode(ordinary, 'Reading');
  await mode(ordinary, 'Blended Room');
  const sceneLog = () =>
    ordinary.evaluate((id) => localStorage.getItem(`cynario_playlog_${id}`), fixture.id);
  const before = await sceneLog();
  assert.ok(before, 'live ordinary run exists');
  const phonePanel = await openView(ordinary);
  // Choices live with Decision scenes now; Text size set for All scenes reaches them.
  await phonePanel.getByRole('radio', { name: 'All scenes', checked: true }).waitFor();
  await setting(phonePanel, 'Text size', 'Extra large').click();
  await screenshotView(ordinary, phonePanel, 'phone-view-decisions.png');
  await closeView(ordinary, phonePanel);
  assert.equal(
    await sceneLog(),
    before,
    'preparing Decision preferences does not mutate the current run'
  );
  await ordinary
    .locator('iframe')
    .contentFrame()
    .getByRole('heading', { name: 'Set the pace for the room' })
    .waitFor();
  await ordinary.getByRole('button', { name: 'Check the room' }).click();
  const prompt = ordinary.locator('main .markdown-content p').first();
  const enlarged = await renderedText(prompt);
  const decisionPanel = await openView(ordinary);
  await decisionPanel.getByRole('radio', { name: 'All scenes', checked: true }).waitFor();
  assert.equal(
    await setting(decisionPanel, 'Text size', 'Extra large').getAttribute('aria-pressed'),
    'true'
  );
  await decisionPanel.getByRole('button', { name: 'Reset Text size to Standard' }).click();
  const baseline = await renderedText(prompt);
  assert.ok(
    enlarged.font > baseline.font && enlarged.height > baseline.height,
    'Decision preset changes visible prose'
  );
  await afterReset(ordinary, decisionPanel, 'Text size', 'Standard');
  await decisionPanel.getByRole('button', { name: 'Reset Choices to List' }).click();
  await ordinary.locator('[data-choice-layout="list"]').waitFor();
  await afterReset(ordinary, decisionPanel, 'Choices', 'List');
  await closeView(ordinary, decisionPanel, true);
  await ordinary.getByRole('button', { name: options[2] }).click();
  await ordinary.getByRole('heading', { name: `Your approach: ${options[2]}` }).waitFor();
  await ordinary
    .locator('[data-player-utility-row]')
    .getByRole('link', { name: 'Back to My scenarios' })
    .click();
  await ordinary.waitForURL(/\/scenarios\/?$/);
  console.log('screenshots:', dir, '; page errors:', errors, '; failed checks:', failures);
  assert.deepEqual(errors, []);
  assert.deepEqual(failures, []);
} finally {
  await browser?.close();
  if (server) {
    server.kill('SIGTERM');
    await closed;
  }
}
