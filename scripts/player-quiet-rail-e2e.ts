// Companion to player-scene-keys-e2e.ts (real Marketplace tabletop + Presenter/participant).
// bun scripts/player-quiet-rail-e2e.ts http://127.0.0.1:4321 [screenshot-directory]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Locator, type Page } from 'playwright';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:4321').origin;
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(origin).hostname));
const names = ['Stack route', 'Unavailable route', 'Hidden route', 'Alternate route'];
const exitLabel = 'Open the single slide';
const out = (id: string, label: string) => ({ id, label, type: 'button' });
const node = (
  id: string,
  type: string,
  title: string,
  content: string,
  outputs: ReturnType<typeof out>[],
  slides = false
) => ({
  id,
  type,
  position: { x: 0, y: 0 },
  data: {
    title,
    content,
    sceneMode: slides ? 'slides' : 'decision',
    ...(slides ? { contentType: 'slides' } : {}),
    outputs,
  },
});
const edge = (from: string, to: string, handle: string, gate?: 'show' | 'require') => ({
  id: `edge-${from}-${handle}`,
  source: from,
  target: to,
  sourceHandle: handle,
  ...(gate
    ? {
        data: {
          logic: { visibility: { gate, condition: { var: 'allowed' }, reason: 'Not available' } },
        },
      }
    : {}),
});
const header = '---\ntheme: briefing-v1\n---\n\n';
const scenario = {
  id: '299a7947-dab2-4cab-abbd-d6aa53c1717d',
  version: '2.0',
  startNodeId: 'choice',
  meta: {
    title: 'Quiet rail regression',
    created: '2026-01-01T00:00:00Z',
    modified: '2026-01-01T00:00:00Z',
  },
  settings: { markup: { v: 1, engine: 'markdoc' } },
  variables: [
    { id: 'allowed', label: 'Allowed', type: 'boolean', initial: false },
    { id: 'entry', label: 'Entry', type: 'string', initial: '' },
  ],
  nodes: [
    node(
      'choice',
      'start',
      'Choose a route',
      'Arrows move focus. Enter chooses.',
      names.map((name, i) => out(`r${i}`, name))
    ),
    node(
      'stack',
      'info',
      'Asymmetric stacks',
      header +
        '# One\n\n' +
        'Scrollable paragraph, to test the native reader.\n\n'.repeat(50) +
        '--\n\n# Two\n\n--\n\n# Three\n\n---\n\n# Four\n\n---\n\n# Five\n\n--\n\n# Six',
      [out('single', exitLabel), out('finish', 'Finish the exercise')],
      true
    ),
    node(
      'single',
      'info',
      'One slide',
      header + '# Only slide',
      [out('form', 'Open the entry form')],
      true
    ),
    node('form', 'decision', 'Entry form', '[Skip this field](choice:skip)', [
      Object.assign(out('entry', 'Your entry'), {
        type: 'text',
        input: { var: 'entry', placeholder: 'Type a response' },
      }),
      out('skip', 'Skip this field'),
    ]),
    node('done', 'outcome', 'Finished', 'Finished.', []),
  ],
  edges: [
    ...names.map((_, i) =>
      edge('choice', 'stack', `r${i}`, i === 1 ? 'require' : i === 2 ? 'show' : undefined)
    ),
    edge('stack', 'single', 'single'),
    edge('stack', 'done', 'finish'),
    edge('single', 'form', 'form'),
    edge('form', 'done', 'entry'),
    edge('form', 'done', 'skip'),
  ],
};
const deckFixtures = {
  4: { title: 'Shift briefing', stacks: [1, 2, 1], current: 3 },
  17: { title: 'Incident briefing', stacks: [1, 1, 3, 1, 1, 2, 1, 1, 1, 1, 2, 1, 1], current: 8 },
  50: {
    title: 'Full tabletop exercise',
    stacks: [
      1, 1, 2, 1, 1, 1, 3, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 4, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 2, 1,
      1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    ],
    current: 24,
  },
} as const;
type DeckSize = keyof typeof deckFixtures;
const fixtureNames = [
  'Overview',
  'The first signal',
  'Determine severity',
  'Signal details',
  'Confirm scope',
  'Triage status',
  'Containment options',
  'Set the response priorities',
  'Notify the team',
];
function gridScenario(size: DeckSize): typeof scenario {
  const { title, stacks } = deckFixtures[size];
  let ordinal = 0;
  const slides = stacks
    .map((stack) =>
      Array.from({ length: stack }, () => {
        const number = ++ordinal;
        const heading = fixtureNames[number - 1] ?? `Exercise checkpoint ${number}`;
        return `# ${heading}\n\nReview the current situation and note what changed.\n\n- What do we know?\n- What should we verify next?`;
      }).join('\n\n--\n\n')
    )
    .join('\n\n---\n\n');
  assert.equal(ordinal, size);
  return {
    ...scenario,
    meta: { ...scenario.meta, title },
    nodes: [
      node('choice', 'start', 'Choose a route', 'Open the exercise slide deck.', [
        out('r0', names[0]),
      ]),
      node('stack', 'info', title, header + slides, [out('finish', 'Finish exercise')], true),
      node('done', 'outcome', 'Finished', 'Finished.', []),
    ],
    edges: [edge('choice', 'stack', 'r0'), edge('stack', 'done', 'finish')],
  };
}
const screenshotDirectory = process.argv[3];
const browser = await chromium.launch();
const errors: string[] = [];
async function start(touch: boolean, width: number, height: number, size?: DeckSize) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: size ? 'reduce' : 'no-preference',
  });
  await ctx.route(/^https?:/, (r) =>
    new URL(r.request().url()).origin === origin ? r.continue() : r.abort()
  );
  await ctx.addInitScript(
    ({ s, origin }) => {
      if (window !== top || location.origin !== origin) return;
      localStorage.setItem(`cynario_scenario_${s.id}`, JSON.stringify(s));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([s.id]));
    },
    { s: size ? gridScenario(size) : scenario, origin }
  );
  const p = await ctx.newPage();
  p.setDefaultTimeout(5500);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${origin}/player?launch=1&id=${scenario.id}&origin=marketplace`);
  await p.getByRole('button', { name: names[0] }).waitFor();
  return p;
}
const nav = (p: Page) => p.locator('[data-slides-navigation]');
const button = (p: Page, name: string) => nav(p).getByRole('button', { name, exact: true });
const ordinal = (p: Page, n: number, total = 6) =>
  nav(p)
    .locator('[data-slides-progress] [aria-live="polite"]')
    .filter({ hasText: new RegExp(`^Slide ${n} of ${total}$`) })
    .waitFor();
const active = (x: Locator) => x.evaluate((el) => document.activeElement === el);
async function untouched(p: Page, n: number, total = 6) {
  // A message from an opaque frame is delivered asynchronously. Check after it could have arrived.
  await p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))
      )
  );
  await ordinal(p, n, total);
}
async function dockBounds(p: Page, expectedDock: boolean) {
  const el = nav(p);
  if (expectedDock)
    await p.waitForFunction(() => {
      const n = document.querySelector<HTMLElement>('[data-slides-navigation]');
      const reserved = n
        ?.closest<HTMLElement>('[data-slides-runtime-root]')
        ?.style.getPropertyValue('--touch-slide-dock');
      return (
        !!n && !!reserved && Math.abs(parseFloat(reserved) - n.getBoundingClientRect().height) <= 1
      );
    });
  const b = await el.evaluate((n) => {
    const box = n.getBoundingClientRect();
    const root = n.closest<HTMLElement>('[data-slides-runtime-root]')!;
    return {
      height: box.height,
      top: box.top,
      bottom: box.bottom,
      viewport: innerHeight,
      width: innerWidth,
      docWidth: document.documentElement.scrollWidth,
      position: getComputedStyle(n).position,
      reserve: parseFloat(root.style.getPropertyValue('--touch-slide-dock')) || 0,
      targets: Array.from(n.querySelectorAll('button,summary'), (c) => {
        const r = c.getBoundingClientRect();
        return [r.x, r.right, r.width, r.height];
      }),
    };
  });
  assert.equal(b.position === 'fixed', expectedDock, JSON.stringify(b));
  assert.ok(b.docWidth <= b.width + 1, JSON.stringify(b));
  if (expectedDock) {
    assert.ok(
      Math.abs(b.viewport - b.bottom) < 1 && Math.abs(b.height - b.reserve) <= 1,
      JSON.stringify(b)
    );
    assert.ok(
      b.targets.every(([x, right, w, h]) => x >= 0 && right <= b.width + 1 && w >= 44 && h >= 44),
      JSON.stringify(b)
    );
  }
  return b;
}
async function keyboard() {
  const p = await start(false, 768, 850);
  const choice = (name: string) => p.getByRole('button', { name: new RegExp(name) });
  const first = choice(names[0]),
    last = choice(names[3]);
  assert.equal(await choice(names[1]).isDisabled(), true);
  assert.equal(await choice(names[2]).count(), 0);
  for (const [key, target] of [
    ['ArrowRight', first],
    ['ArrowDown', last],
    ['ArrowRight', last],
    ['ArrowUp', first],
  ] as const) {
    await p.keyboard.press(key);
    assert.ok(await active(target), `Expected focus on ${await target.innerText()}`);
  }
  await p.keyboard.press('Enter');
  await ordinal(p, 1);
  assert.equal(await button(p, 'Previous slide').isDisabled(), true);
  assert.equal(await choice(exitLabel).count(), 0);
  await dockBounds(p, false);
  // Back lives at the left of the same rail, named for where it goes.
  const back = nav(p)
    .locator('[data-slides-rail-leading]')
    .getByRole('button', { name: 'Back to Choose a route', exact: true });
  const backBox = (await back.boundingBox())!;
  assert.ok(backBox.width >= 44 && backBox.height >= 44, JSON.stringify(backBox));
  assert.equal(await p.getByRole('button', { name: /Go back/ }).count(), 0);
  // Space inside a long slide scrolls it first and moves on only at its end.
  await p.locator('iframe[data-slide-frame-pending]').waitFor({ state: 'detached' });
  const reader = p.frameLocator('iframe[data-host-controlled]').locator('[data-slide-scroll]');
  await reader.focus();
  await p.keyboard.press('Space');
  await reader.evaluate(
    (el) =>
      new Promise<void>((resolve, reject) => {
        const started = performance.now();
        const check = () => {
          if (el.scrollTop > 0) resolve();
          else if (performance.now() - started > 2000) reject(Error('Space did not scroll'));
          else requestAnimationFrame(check);
        };
        check();
      })
  );
  await untouched(p, 1);
  await reader.evaluate((el) => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
  await p.keyboard.press('Space');
  await ordinal(p, 2);
  // Focus follows into the next slide, so Shift+Space works from inside it too.
  await p.waitForFunction(() =>
    document.activeElement?.matches('iframe[data-host-controlled][title="Slide 2 of 6"]')
  );
  await p.keyboard.press('Shift+Space');
  await ordinal(p, 1);
  // From the page body, Space and Shift+Space step through the deck in order.
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await p.keyboard.press('Space');
  await ordinal(p, 2);
  await p.keyboard.press('Space');
  await ordinal(p, 3);
  await p.keyboard.press('Shift+Space');
  await ordinal(p, 2);
  await p.keyboard.press('Shift+Space');
  await ordinal(p, 1);
  await nav(p).focus();
  for (const [key, n] of [
    ['ArrowDown', 2],
    ['Space', 3],
    ['Shift+Space', 2],
    ['ArrowRight', 4],
    ['ArrowLeft', 1],
    ['ArrowRight', 4],
    ['ArrowRight', 5],
    ['ArrowDown', 6],
  ] as const) {
    await p.keyboard.press(key);
    await ordinal(p, n);
  }
  assert.equal(await button(p, 'Next slide').isDisabled(), true);
  await p.keyboard.press('ArrowRight');
  await untouched(p, 6);
  // Native disclosure: Tab/Enter opens; neither the summary nor another trusted focus stop
  // should drive the scene behind the open keyboard-shortcuts explanation.
  const summary = nav(p).locator('summary');
  await summary.focus();
  await p.keyboard.press('Enter');
  await nav(p).locator('details[open]').waitFor();
  await p.keyboard.press('ArrowLeft');
  await untouched(p, 6);
  await p.keyboard.press('Tab');
  assert.ok(
    await active(button(p, 'Slide left')),
    'Tab from open help reaches the first enabled direction'
  );
  await p.keyboard.press('ArrowLeft');
  await untouched(p, 6);
  await p.keyboard.press('Escape');
  await nav(p).locator('details[open]').waitFor({ state: 'detached' });
  assert.ok(await active(summary));
  await choice(exitLabel).focus();
  await p.keyboard.press('Enter');
  await ordinal(p, 1, 1);
  for (const name of ['Previous slide', 'Next slide'])
    assert.equal(await button(p, name).isDisabled(), true);
  assert.equal(await nav(p).getByRole('group', { name: 'Slide directions' }).count(), 0);
  await nav(p).focus();
  for (const key of ['ArrowLeft', 'ArrowUp', 'ArrowDown', 'ArrowRight', 'Space'])
    await p.keyboard.press(key);
  await untouched(p, 1, 1);
  // On the last slide Space never picks a choice: exits stay explicit.
  await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await p.keyboard.press('Space');
  await untouched(p, 1, 1);
  assert.equal(await p.getByRole('heading', { name: 'Entry form', exact: true }).count(), 0);
  await choice('Open the entry form').focus();
  await p.keyboard.press('Enter');
  const entry = p.getByRole('textbox');
  // A decision scene gets the same quiet rail, holding only Back.
  await p
    .locator('[data-player-quiet-rail]')
    .getByRole('button', { name: 'Back to One slide', exact: true })
    .waitFor();
  await entry.fill('ac');
  await p.keyboard.press('ArrowLeft');
  await p.keyboard.type('b');
  assert.equal(await entry.inputValue(), 'abc');
  const skip = p.getByRole('link', { name: 'Skip this field' });
  await p.getByRole('heading', { name: 'Entry form', exact: true }).focus();
  // ↓ outside the choices is left to the page so unread text stays reachable; → enters them.
  await p.keyboard.press('ArrowDown');
  assert.ok(!(await active(skip)), 'ArrowDown from the heading must not jump to a choice');
  await p.keyboard.press('ArrowRight');
  assert.ok(await active(skip));
  await p.keyboard.press('Enter');
  await p.getByRole('heading', { name: 'Finished', exact: true }).waitFor();
  await p.context().close();
}
async function touch() {
  const p = await start(true, 768, 850);
  await p.getByRole('button', { name: names[0], exact: true }).tap();
  await ordinal(p, 1);
  await p.waitForFunction(
    () =>
      document.querySelector('[data-slides-navigation]')?.getBoundingClientRect().bottom ===
      innerHeight
  );
  const tablet = await dockBounds(p, true);
  // A fit measurement can replace the first document; read the settled one.
  await p.locator('iframe[data-slide-frame-pending]').waitFor({ state: 'detached' });
  const reader = p.frameLocator('iframe[data-host-controlled]').locator('[data-slide-scroll]');
  await reader.focus();
  await p.keyboard.press('ArrowDown');
  await reader.evaluate(
    (el) =>
      new Promise<void>((resolve, reject) => {
        const started = performance.now();
        const check = () => {
          if (el.scrollTop > 0) resolve();
          else if (performance.now() - started > 2000)
            reject(Error('native reader did not scroll'));
          else requestAnimationFrame(check);
        };
        check();
      })
  );
  await untouched(p, 1);
  // Chromium's synthetic touch input drives the compositor; this is not a physical-device swipe.
  await reader.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
  const frame = await p.locator('iframe[data-host-controlled]').boundingBox();
  assert.ok(frame && frame.height >= 120);
  const x = frame.x + frame.width / 2,
    y = frame.y + Math.min(frame.height * 0.8, 240);
  const session = await p.context().newCDPSession(p);
  try {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 6; i++)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y - i * 12 }],
      });
    // Release a stationary finger, not a fling whose subsequent tap merely stops momentum.
    await p.waitForTimeout(200);
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(
      await reader.evaluate((el) => el.scrollTop > 0),
      'emulated swipe must scroll the reader'
    );
    await untouched(p, 1);
  } finally {
    await session.detach();
  }
  await button(p, 'Slide down').tap();
  await ordinal(p, 2);
  await button(p, 'Slide right').tap();
  await ordinal(p, 4);
  await button(p, 'Slide left').tap();
  await ordinal(p, 1);
  await button(p, 'Next slide').tap();
  await ordinal(p, 2);
  for (const [w, h] of [
    [375, 667],
    [667, 320],
    [375, 667],
  ]) {
    await p.setViewportSize({ width: w, height: h });
    await ordinal(p, 2);
    const dock = await dockBounds(p, true);
    if (w > h) assert.ok(dock.height < 60, 'standard landscape text: all controls fit one row');
  }
  await button(p, 'Slide right').tap();
  await ordinal(p, 4);
  await button(p, 'Slide right').tap();
  await ordinal(p, 5);
  await button(p, 'Slide down').tap();
  await ordinal(p, 6);
  const exit = p.getByRole('button', { name: exitLabel, exact: true });
  // Large-text proxy on the host, not OS scaling or browser zoom. Both exits must still be
  // reachable by native outer scroll with the measured stack controls in place.
  await p.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await p.setViewportSize({ width: 320, height: 667 });
  await dockBounds(p, true);
  const summary = nav(p).locator('summary');
  await summary.tap();
  const help = await nav(p).locator('details[open] .help').boundingBox();
  assert.ok(
    help && help.x >= 0 && help.y >= 0 && help.x + help.width <= 320,
    `Shortcut text outside viewport: ${JSON.stringify(help)}`
  );
  await summary.tap();
  await p.setViewportSize({ width: 667, height: 320 });
  await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const short = await dockBounds(p, true);
  assert.ok(
    short.height < short.viewport / 3,
    'landscape dock uses no more than a third at 200% host text'
  );
  for (const b of [exit, p.getByRole('button', { name: 'Finish the exercise', exact: true })]) {
    await b.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await b.tap({ trial: true }); // Playwright's hit test includes fixed overlays.
  }
  await exit.tap();
  await ordinal(p, 1, 1);
  console.log(
    `touch Chromium: ${tablet.width}×${tablet.viewport} dock ${tablet.height}px; large-root-text landscape ${short.width}×${short.viewport} dock ${short.height}px; both final exits hit-testable`
  );
  await p.context().close();
}
async function slideGrid(size: DeckSize, touch: boolean) {
  const width = touch ? 390 : 1280;
  const { current } = deckFixtures[size];
  const p = await start(touch, width, touch ? 844 : 800, size);
  try {
    await p.getByRole('button', { name: names[0], exact: true }).click();
    await ordinal(p, 1, size);
    await button(p, 'Back to Choose a route').waitFor();
    const grid = nav(p).locator('[data-slide-progress-grid]');
    const inlineCell = (number: number) => grid.locator(`[data-slide-cell="${number}"]`);
    const trigger = nav(p).locator('[data-slide-picker-trigger]');
    const sheet = p.getByRole('dialog', { name: 'Choose a slide' });
    const sheetCell = (number: number) =>
      sheet.getByRole('button', { name: new RegExp(`^Slide ${number} of ${size}:`) });

    if (size === 4) {
      assert.equal(await nav(p).locator('[data-slide-progress-bar] i').count(), 4);
      assert.equal(await grid.count(), 0);
    } else if (!touch || size === 17) {
      assert.equal(await grid.locator('[data-slide-cell]').count(), size);
      assert.deepEqual(
        await grid
          .locator('[data-slide-column]')
          .evaluateAll((items) => items.map((c) => c.childElementCount)),
        [...deckFixtures[size].stacks]
      );
      assert.equal(await inlineCell(1).getAttribute('data-slide-state'), 'current');
      assert.equal(await inlineCell(2).getAttribute('data-slide-state'), 'ahead');
    } else {
      assert.equal(await grid.count(), 0, '50-slide touch rail keeps the counter only');
    }

    if (touch) {
      if (size === 17) {
        assert.equal(await grid.getAttribute('aria-hidden'), 'true');
        assert.equal(await grid.locator('button').count(), 0);
        await inlineCell(current).tap();
        await untouched(p, 1, size);
      }
      await trigger.tap();
      await sheet.waitFor();
      if (size === 17) {
        const bounds = (await sheet.boundingBox())!;
        assert.ok(
          Math.abs(bounds.y + bounds.height - 844) <= 1,
          'sheet anchors at the viewport bottom'
        );
        assert.equal(await sheet.locator('[data-slide-picker-cell]').count(), size);
        assert.ok(
          await sheet.locator('[data-slide-picker-cell]').evaluateAll((cells) =>
            cells.every((c) => {
              const { width, height } = c.getBoundingClientRect();
              return width >= 44 && height >= 44;
            })
          )
        );
        await p.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        assert.ok(await active(trigger), 'Escape restores focus to the counter');
        await trigger.tap();
        await sheet.waitFor();
        await p.setViewportSize({ width: 1100, height: 844 });
        await sheet.waitFor({ state: 'hidden' });
        await p.setViewportSize({ width, height: 844 });
        await trigger.waitFor();
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
        await trigger.tap();
        await sheet.waitFor();
      }
      await sheetCell(current).tap();
      await sheet.waitFor({ state: 'hidden' });
    } else if (size === 4) {
      for (let i = 1; i < current; i++) await button(p, 'Next slide').click();
    } else {
      if (size === 17) {
        await inlineCell(7).hover();
        await grid.getByText('Slide 7 of 17: Containment options', { exact: true }).waitFor();
        await inlineCell(3).focus();
        await p.keyboard.press('ArrowDown');
        assert.ok(await active(inlineCell(4)), 'grid focus moves down the vertical stack');
        await grid.getByText('Slide 4 of 17: Signal details', { exact: true }).waitFor();
        await untouched(p, 1, size);
        await p.keyboard.press('Space');
        await ordinal(p, 4, size);
        await p.keyboard.press('Escape');
        await grid.locator('[data-slide-tooltip]').waitFor({ state: 'hidden' });
      }
      await inlineCell(current).click();
      await nav(p).focus();
    }
    if (!touch) await p.mouse.move(0, 0);
    await ordinal(p, current, size);
    if ((!touch && size > 8) || (touch && size === 17)) {
      assert.equal(await inlineCell(1).getAttribute('data-slide-state'), 'seen');
      assert.equal(await inlineCell(current).getAttribute('data-slide-state'), 'current');
      assert.equal(await inlineCell(size).getAttribute('data-slide-state'), 'ahead');
    }
    await dockBounds(p, touch);
    await p.locator('iframe[data-slide-frame-pending]').waitFor({ state: 'detached' });
    if (screenshotDirectory) {
      await mkdir(screenshotDirectory, { recursive: true });
      await p.screenshot({
        path: join(screenshotDirectory, `rail-${size}-${width}.png`),
        animations: 'disabled',
      });
    }
  } finally {
    await p.context().close();
  }
}
try {
  const outcomes = await Promise.allSettled([touch(), keyboard()]);
  for (const outcome of outcomes) if (outcome.status === 'rejected') console.error(outcome.reason);
  for (const size of screenshotDirectory ? ([4, 17, 50] as const) : ([17] as const)) {
    await slideGrid(size, false);
    await slideGrid(size, true);
  }
  assert.ok(outcomes.every((o) => o.status === 'fulfilled'));
  assert.deepEqual(errors, []);
  console.log(
    'PASS: decision gates and keyboard, H/V vs linear movement, disclosure, dock geometry, native scrolling, explicit exits and desktop/touch slide grid.'
  );
} finally {
  await browser.close();
}
