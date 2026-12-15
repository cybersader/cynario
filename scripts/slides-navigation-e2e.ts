import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';
import type { Scenario } from '../src/types/scenario.ts';
import { SLIDES_RUNTIME_ASSETS } from '../src/lib/slides/revealAssets.generated.ts';

const PORT = 4423;
const TIMEOUT_MS = 60_000;
const SCENARIO_ID = 'ordinary-slides-navigation-browser-proof';
const URLLESS_DEV_404_MESSAGES = new Set([
  'Failed to load resource: the server responded with a status of 404',
  'Failed to load resource: the server responded with a status of 404 (Not Found)',
]);
const harness = createDevServerHarness({ port: PORT });
const LITERAL_INLINE =
  '<span class="fragment" data-fragment-index="7">literal inline example</span>';
const LITERAL_BLOCK = '<em class="fragment" data-fragment-index="8">literal block example</em>';

const fixture: Scenario = {
  id: SCENARIO_ID,
  version: '3',
  startNodeId: 'slides-a',
  meta: {
    title: 'Ordinary Slides navigation proof',
    created: '2026-09-02T00:00:00.000Z',
    modified: '2026-09-02T00:00:00.000Z',
  },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  variables: [{ id: 'readinessNote', label: 'Readiness note', type: 'string', initial: '' }],
  nodes: [
    {
      id: 'slides-a',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Slides A',
        content: [
          '# Slides A opening',
          '',
          '[Authored focus target](#focus-target)',
          '',
          '<span class="fragment fade-in" data-fragment-index="2">Actual fragment fact</span>',
          '',
          `Literal inline: \`${LITERAL_INLINE}\`.`,
          '',
          '```html',
          LITERAL_BLOCK,
          '```',
          '',
          '<svg viewBox="0 0 12 12" width="12" height="12" role="img" aria-label="Inline graphic">',
          '<defs><linearGradient id="smoke-ink"><stop stop-color="blue"/></linearGradient></defs>',
          '<rect width="12" height="12" fill="url(#smoke-ink)" stroke="url(/svg-smoke-probe.svg#ink)"/>',
          '<use href="/svg-smoke-probe.svg#shape"/>',
          '</svg>',
          '',
          '--',
          '',
          '## Slides A vertical',
          '',
          '---',
          '',
          '# Slides A horizontal',
          '',
          '--',
          '',
          '## Slides A final',
        ].join('\n'),
        sceneMode: 'slides',
        outputs: [{ id: 'open-b', type: 'button', label: 'Open Slides B' }],
      },
    },
    {
      id: 'slides-b',
      type: 'info',
      position: { x: 100, y: 0 },
      data: {
        title: 'Slides B',
        content: [
          "# Surveyor's route",
          '',
          'Trace the route from the depot to the summit.',
          '',
          '<svg viewBox="0 0 720 120" width="720" height="120" role="img" aria-label="Field survey route">',
          '<g fill="#dbeafe"><rect x="8" y="26" width="178" height="68" rx="12"/><text x="97" y="68" fill="#172554" text-anchor="middle" font-size="26">Depot</text></g>',
          '<g data-build="draw" data-pace="slow">',
          '<g><path d="M186 60H266" stroke="#60a5fa" stroke-width="4"/><rect x="266" y="26" width="178" height="68" rx="12" fill="#dbeafe"/><text x="355" y="68" fill="#172554" text-anchor="middle" font-size="26">Lookout</text></g>',
          '<g><path d="M444 60H524" stroke="#60a5fa" stroke-width="4"/><rect x="524" y="26" width="178" height="68" rx="12" fill="#dbeafe"/><text x="613" y="68" fill="#172554" text-anchor="middle" font-size="26">Summit</text></g>',
          '</g></svg>',
          '',
          '--',
          '',
          '## Slides B vertical',
          '',
          '---',
          '',
          '# Slides B final',
        ].join('\n'),
        sceneMode: 'slides',
        outputs: [{ id: 'finish', type: 'button', label: 'Finish slides' }],
      },
    },
    {
      id: 'slides-input',
      type: 'info',
      position: { x: 200, y: 0 },
      data: {
        title: 'Input Slides',
        content:
          '# Input Slides opening\n\nInput stays gated.\n\n--\n\n## Input Slides vertical\n\n---\n\n# Input Slides final',
        sceneMode: 'slides',
        outputs: [
          {
            id: 'readiness-note',
            type: 'text',
            label: 'Tabletop readiness note',
            input: { var: 'readinessNote', placeholder: 'Type READY', required: true },
          },
        ],
      },
    },
    {
      id: 'complete',
      type: 'outcome',
      position: { x: 300, y: 0 },
      data: { title: 'Synthetic completion', content: 'Browser proof complete.', outputs: [] },
    },
  ],
  edges: [
    {
      id: 'open-b-edge',
      source: 'slides-a',
      sourceHandle: 'open-b',
      target: 'slides-b',
    },
    {
      id: 'finish-edge',
      source: 'slides-b',
      sourceHandle: 'finish',
      target: 'slides-input',
    },
    {
      id: 'readiness-edge',
      source: 'slides-input',
      sourceHandle: 'readiness-note',
      target: 'complete',
    },
  ],
};

async function seed(context: BrowserContext): Promise<void> {
  await context.addInitScript((scenario) => {
    try {
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    } catch {
      // The init script also runs against Chromium's initial opaque document.
    }
  }, fixture);
}

function currentFrame(page: Page): Locator {
  return page.locator('iframe[data-host-controlled]');
}

async function slideText(page: Page): Promise<string> {
  return (await currentFrame(page).getAttribute('srcdoc')) ?? '';
}

async function renderedSlideState(frame: Locator, heading: string) {
  const content = frame.contentFrame();
  await content.getByRole('heading', { name: heading, exact: true }).waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  await content.locator('.reveal.ready').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  return content.locator('html').evaluate(() => {
    const reveal = (
      window as typeof window & {
        Reveal?: {
          isReady(): boolean;
          getConfig(): Record<string, unknown>;
        };
      }
    ).Reveal;
    const section = document.querySelector<HTMLElement>('.slides > section.present');
    return {
      text: document.body.innerText,
      revealReady: reveal?.isReady() ?? false,
      readyClass: document.querySelector('.reveal')?.classList.contains('ready') ?? false,
      presentSections: document.querySelectorAll('.slides > section.present').length,
      sectionVisible:
        !!section &&
        getComputedStyle(section).display !== 'none' &&
        getComputedStyle(section).visibility !== 'hidden',
      config: reveal?.getConfig() ?? {},
      fragmentElements: document.querySelectorAll('.fragment, [data-fragment-index]').length,
      codeTexts: [...document.querySelectorAll('code')].map((element) => element.textContent ?? ''),
    };
  });
}

async function assertFrameContract(page: Page, ordinal: number, total: number): Promise<Locator> {
  const frame = currentFrame(page);
  // The next slide loads behind the visible one and is swapped in once it has loaded.
  await page
    .locator(`iframe[data-host-controlled][title="Slide ${ordinal} of ${total}"]`)
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.locator('iframe[data-slide-frame-pending]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('iframe[data-host-controlled]').count(), 1);
  assert.equal(await frame.getAttribute('title'), `Slide ${ordinal} of ${total}`);
  assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  const srcdoc = (await frame.getAttribute('srcdoc')) ?? '';
  assert.doesNotMatch(srcdoc, /<style\b|<script(?!\s+src=)/i);
  assert.match(srcdoc, /<link rel="stylesheet" href="\/runtime\/slides-/);
  assert.deepEqual((await frame.getAttribute('sandbox'))?.split(/\s+/), ['allow-scripts']);
  assert.equal(await frame.getAttribute('tabindex'), '0');
  assert.equal(await frame.getAttribute('inert'), null);
  assert.equal(await frame.getAttribute('data-host-controlled'), '');
  assert.equal(await frame.evaluate((element) => getComputedStyle(element).pointerEvents), 'auto');
  return frame;
}

async function expectSurface(
  page: Page,
  ordinal: number,
  total: number,
  heading: string
): Promise<ReturnType<typeof renderedSlideState> extends Promise<infer T> ? T : never> {
  const frame = await assertFrameContract(page, ordinal, total);
  const rendered = await renderedSlideState(frame, heading);
  assert.equal(rendered.revealReady, true);
  assert.equal(rendered.readyClass, true);
  assert.equal(rendered.presentSections, 1);
  assert.equal(rendered.sectionVisible, true);
  assert.equal(rendered.config.controls, false);
  assert.equal(rendered.config.keyboard, false);
  assert.equal(rendered.config.touch, false);
  assert.equal(rendered.config.fragments, false);
  return rendered;
}

async function revealedFact(page: Page): Promise<void> {
  await currentFrame(page)
    .contentFrame()
    .getByText('Actual fragment fact', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  assert.match((await expectSurface(page, 1, 4, 'Slides A opening')).text, /Actual fragment fact/);
}

async function pressStage(page: Page, key: string): Promise<void> {
  const stage = page.locator('[data-slides-stage]');
  await stage.focus();
  await page.keyboard.press(key);
}

async function activate(control: Locator, touch: boolean): Promise<void> {
  if (touch) await control.tap();
  else await control.click();
}

async function assertFocusTraversal(page: Page): Promise<void> {
  const stage = page.locator('[data-slides-stage]');
  const scrollRegion = currentFrame(page)
    .contentFrame()
    .locator('.slides > section.present > [data-slide-scroll]');
  const authoredLink = currentFrame(page)
    .contentFrame()
    .getByRole('link', { name: 'Authored focus target', exact: true });
  const next = page.getByRole('button', { name: 'Next slide', exact: true });
  const isFrameControlFocused = (control: Locator) =>
    control.evaluate(
      (element) =>
        element.ownerDocument.hasFocus() && element.ownerDocument.activeElement === element
    );

  assert.equal(await scrollRegion.count(), 1);
  assert.equal(await scrollRegion.getAttribute('tabindex'), '0');
  assert.equal(await scrollRegion.getAttribute('role'), 'region');
  assert.equal(await scrollRegion.getAttribute('aria-label'), 'Slide content');
  await stage.focus();
  await page.keyboard.press('Tab');
  assert.equal(
    await isFrameControlFocused(scrollRegion),
    true,
    'Tab did not enter the trusted iframe scroll region'
  );
  await page.keyboard.press('Tab');
  assert.equal(
    await isFrameControlFocused(authoredLink),
    true,
    'Tab did not move from the trusted scroll region to the unlocked iframe-authored link'
  );
  let returnedToHost = false;
  for (let index = 0; index < 3 && !returnedToHost; index += 1) {
    await page.keyboard.press('Tab');
    returnedToHost = await next.evaluate((element) => document.activeElement === element);
  }
  assert.equal(returnedToHost, true, 'Tab traversal was trapped inside the authored iframe');

  let returnedToAuthoredControl = false;
  for (let index = 0; index < 3 && !returnedToAuthoredControl; index += 1) {
    await page.keyboard.press('Shift+Tab');
    returnedToAuthoredControl = await isFrameControlFocused(authoredLink);
  }
  assert.equal(
    returnedToAuthoredControl,
    true,
    'Shift+Tab did not traverse back into the iframe-authored link'
  );
  await page.keyboard.press('Shift+Tab');
  assert.equal(
    await isFrameControlFocused(scrollRegion),
    true,
    'Shift+Tab did not return from the authored link to the trusted scroll region'
  );
  await page.keyboard.press('Shift+Tab');
  assert.equal(
    await stage.evaluate((element) => document.activeElement === element),
    true,
    'Shift+Tab traversal did not escape the trusted scroll region to the host stage'
  );
}

async function assertViewDismiss(page: Page, touch: boolean) {
  const trigger = page.getByRole('button', { name: 'View', exact: true });
  await activate(trigger, touch);
  const dialog = page.getByRole('dialog', { name: 'View' });
  const appearance = dialog.getByRole('radiogroup', { name: 'Appearance' });
  const choices = appearance.getByRole('radio');
  assert.deepEqual(
    (await choices.allTextContents()).map((s) => s.trim()),
    ['System', 'Soft light', 'Light', 'Dusk', 'Dark', 'High contrast']
  );
  const system = appearance.getByRole('radio', { name: 'System', exact: true });
  await system.focus();
  await page.keyboard.press('ArrowLeft');
  const contrast = appearance.getByRole('radio', { name: 'High contrast', exact: true });
  assert.ok(await contrast.isChecked());
  assert.ok(await contrast.evaluate((el) => el === document.activeElement));
  assert.equal(await choices.evaluateAll((els) => els.filter((el) => el.tabIndex === 0).length), 1);
  // Measure the longest name with the selection checkmark beside it.
  await activate(appearance.getByRole('radio', { name: 'High contrast', exact: true }), touch);
  const dims = await choices.evaluateAll((buttons) =>
    buttons.map((button) => {
      const label = button.lastElementChild!;
      const range = document.createRange();
      range.selectNodeContents(label.lastChild!);
      const [text] = range.getClientRects();
      const box = button.getBoundingClientRect();
      return {
        label: button.textContent?.trim(),
        right: box.right,
        textRight: text.right,
        row: box.top,
        left: box.left,
        oneLine: range.getClientRects().length === 1 && text.right <= box.right,
        height: box.height,
      };
    })
  );
  assert.equal(new Set(dims.map((d) => d.row)).size, 2);
  assert.equal(new Set(dims.map((d) => d.left)).size, 3);
  assert.ok(
    dims.every((d) => d.oneLine && d.height >= 44),
    JSON.stringify(dims)
  );
  await activate(appearance.getByRole('radio', { name: 'System', exact: true }), touch);
  assert.equal(await dialog.getByRole('group', { name: 'Slide size' }).count(), touch ? 0 : 1);
  const frame = currentFrame(page);
  await frame
    .contentFrame()
    .locator('html')
    .evaluate((root) => {
      document.addEventListener('click', () => root.setAttribute('data-test-clicked', ''), {
        once: true,
      });
    });
  const fb = (await frame.boundingBox())!;
  const db = (await dialog.boundingBox())!;
  const x = fb.x < db.x - 4 ? fb.x + 3 : fb.x + fb.width - 3;
  const y = fb.y + fb.height / 2;
  assert.ok(x < db.x || x > db.x + db.width || y > db.y + db.height);
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await frame.contentFrame().locator('html[data-test-clicked]').count(), 0);
  assert.doesNotMatch(
    (await expectSurface(page, 1, 4, 'Slides A opening')).text,
    /Actual fragment fact/
  );
  if (!touch) {
    // The dismissal itself must leave keyboard navigation working without refocusing the stage.
    // The first arrow reveals the slide's build step; the next one changes slide.
    await page.keyboard.press('ArrowDown');
    await currentFrame(page)
      .contentFrame()
      .getByText('Actual fragment fact', { exact: true })
      .waitFor();
    await page.keyboard.press('ArrowDown');
    await expectSurface(page, 2, 4, 'Slides A vertical');
    await page.keyboard.press('ArrowUp');
    assert.match(
      (await expectSurface(page, 1, 4, 'Slides A opening')).text,
      /Actual fragment fact/
    );
    await pressStage(page, 'Shift+Space');
    await expectSurface(page, 1, 4, 'Slides A opening');
  }
  await activate(trigger, touch);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await trigger.evaluate((el) => el === document.activeElement));
}

async function verifyProfile(
  browser: Browser,
  name: string,
  viewport: { width: number; height: number },
  touch: boolean
): Promise<void> {
  const context = await browser.newContext({
    viewport,
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: touch ? 'reduce' : 'no-preference',
  });
  // Hold the naturally started stroke so even a busy runner can inspect it.
  if (!touch)
    await context.addInitScript(() => {
      document.addEventListener(
        'animationstart',
        (event) => {
          if (event.animationName === 'cy-draw' && event.target instanceof SVGPathElement)
            for (const animation of event.target.getAnimations()) animation.pause();
        },
        true
      );
    });
  await seed(context);
  // A saved desktop preference must survive touch playback without affecting its frame or padding.
  if (touch)
    await context.addInitScript(() => {
      try {
        localStorage.setItem(
          'cynario_settings',
          JSON.stringify({
            participantComfort: { v: 1, enabled: true, slides: { layout: 'readable' } },
          })
        );
      } catch {
        /* opaque slide */
      }
    });
  const page = await context.newPage();
  const failures: string[] = [];
  const requests: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (URLLESS_DEV_404_MESSAGES.has(text) || isIgnoredConsole(text)) return;
    failures.push(`console: ${text}`);
  });
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('request', (request) => requests.push(request.url()));
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (!isIgnoredResource(request.url())) {
      failures.push(`requestfailed: ${request.failure()?.errorText ?? 'unknown'} ${request.url()}`);
    }
  });

  await page.goto(`${harness.baseUrl}/player?id=${encodeURIComponent(SCENARIO_ID)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });

  const stage = page.locator('[data-slides-stage]');
  const previous = page.getByRole('button', { name: 'Previous slide', exact: true });
  const next = page.getByRole('button', { name: 'Next slide', exact: true });
  await stage.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  if (touch) {
    const track = page.locator('.cy-presentation-track');
    await currentFrame(page).first().waitFor();
    assert.equal(await currentFrame(page).first().getAttribute('data-runtime-slide-layout'), 'fit');
    assert.deepEqual(
      await track.evaluate((el) => [
        getComputedStyle(el).paddingTop,
        getComputedStyle(el).paddingBottom,
      ]),
      ['16px', '8px']
    );
    assert.equal(
      await page.evaluate(
        () => JSON.parse(localStorage.getItem('cynario_settings')!).participantComfort.slides.layout
      ),
      'readable'
    );
  }
  assert.equal(await stage.getAttribute('tabindex'), '0');

  const first = await expectSurface(page, 1, 4, 'Slides A opening');
  assert.doesNotMatch(first.text, /Actual fragment fact/);
  assert.equal(first.fragmentElements, 0);
  assert.ok(first.codeTexts.includes(LITERAL_INLINE));
  assert.ok(first.codeTexts.some((value) => value.includes(LITERAL_BLOCK)));
  assert.match(await slideText(page), /class="fragment" data-fragment-index="7"/);
  const graphic = currentFrame(page).contentFrame().getByRole('img', { name: 'Inline graphic' });
  assert.equal(await graphic.getAttribute('viewBox'), '0 0 12 12');
  const inkId = await graphic.locator('linearGradient').getAttribute('id');
  assert.match(inkId ?? '', /^s[0-9a-f]{8}-smoke-ink$/, 'Gradient id is not scoped to its graphic');
  assert.equal(await graphic.locator('rect').getAttribute('fill'), `url(#${inkId})`);
  assert.equal(await graphic.locator('rect').getAttribute('stroke'), null);
  assert.equal(await graphic.locator('use').count(), 0);
  assert.ok((await graphic.boundingBox())?.width, 'Inline SVG has no rendered width');
  assert.ok(!requests.some((url) => url.includes('/svg-smoke-probe.svg')), 'SVG attempted a fetch');
  assert.equal(
    await currentFrame(page)
      .contentFrame()
      .getByRole('link', { name: 'Authored focus target', exact: true })
      .count(),
    1
  );
  assert.equal(await previous.isDisabled(), true);
  assert.equal(await next.isDisabled(), false);
  assert.equal(await page.getByRole('button', { name: 'Open Slides B', exact: true }).count(), 0);
  assert.equal(await page.locator('progress, [aria-label="Scenario completion"]').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /\b(?:25|33|50|67|75|100)%\b/);

  if (!touch) await assertFocusTraversal(page);
  await assertViewDismiss(page, touch);

  const requestBaseline = requests.length;
  assert.ok(requests.length > 0, 'Initial app request ledger was unexpectedly empty');
  assert.deepEqual(
    requests.filter((url) => !url.startsWith(harness.baseUrl)),
    [],
    'Initial app load escaped the local dev-server origin'
  );

  // An arrow reveals the slide's build step before it changes slide.
  await pressStage(page, 'ArrowDown');
  await revealedFact(page);
  await pressStage(page, 'ArrowDown');
  await expectSurface(page, 2, 4, 'Slides A vertical');
  assert.equal(await page.getByRole('button', { name: 'Open Slides B', exact: true }).count(), 0);

  await pressStage(page, 'ArrowRight');
  await expectSurface(page, 3, 4, 'Slides A horizontal');

  await pressStage(page, 'ArrowDown');
  await expectSurface(page, 4, 4, 'Slides A final');
  assert.equal(await page.getByRole('button', { name: 'Open Slides B', exact: true }).count(), 1);

  // Moving back lands on the target slide fully revealed, like Shift+Space.
  await pressStage(page, 'ArrowLeft');
  await currentFrame(page)
    .contentFrame()
    .getByText('Actual fragment fact', { exact: true })
    .waitFor();
  assert.match((await expectSurface(page, 1, 4, 'Slides A opening')).text, /Actual fragment fact/);
  assert.doesNotMatch(await slideText(page), /Slides A vertical/);

  // Shift+Space steps back within the slide, hiding the fragment again.
  await pressStage(page, 'Shift+Space');
  await expectSurface(page, 1, 4, 'Slides A opening');
  assert.doesNotMatch(await slideText(page), /Actual fragment fact/);

  await activate(next, touch);
  await currentFrame(page)
    .contentFrame()
    .getByText('Actual fragment fact', { exact: true })
    .waitFor();
  assert.match((await expectSurface(page, 1, 4, 'Slides A opening')).text, /Actual fragment fact/);
  await activate(next, touch);
  await expectSurface(page, 2, 4, 'Slides A vertical');
  await activate(next, touch);
  await expectSurface(page, 3, 4, 'Slides A horizontal');
  await activate(previous, touch);
  await expectSurface(page, 2, 4, 'Slides A vertical');
  await activate(next, touch);
  await expectSurface(page, 3, 4, 'Slides A horizontal');
  await activate(next, touch);
  await expectSurface(page, 4, 4, 'Slides A final');
  assert.equal(await next.isDisabled(), true);

  const controls = [await previous.boundingBox(), await next.boundingBox()];
  for (const bounds of controls) {
    assert.ok(bounds, `${name} slide control is not measurable`);
    assert.ok(bounds.width >= 44, `${name} slide control width ${bounds.width}px is below 44px`);
    assert.ok(bounds.height >= 44, `${name} slide control height ${bounds.height}px is below 44px`);
  }

  await page.getByRole('button', { name: 'Open Slides B', exact: true }).click();
  await expectSurface(page, 1, 3, "Surveyor's route");
  assert.match(await slideText(page), /Trace the route/);
  assert.doesNotMatch(
    await slideText(page),
    /Slides A|Actual fragment fact|literal inline example/
  );
  assert.equal(await page.getByRole('button', { name: 'Finish slides', exact: true }).count(), 0);

  await page.getByRole('button', { name: /^Back( to |$)/ }).click();
  await expectSurface(page, 1, 4, 'Slides A opening');
  assert.doesNotMatch(await slideText(page), /Slides A vertical|Slides A final/);

  await pressStage(page, 'ArrowRight');
  await revealedFact(page);
  await pressStage(page, 'ArrowRight');
  await expectSurface(page, 3, 4, 'Slides A horizontal');
  await pressStage(page, 'ArrowDown');
  await expectSurface(page, 4, 4, 'Slides A final');
  await page.getByRole('button', { name: 'Open Slides B', exact: true }).click();
  await expectSurface(page, 1, 3, "Surveyor's route");
  assert.doesNotMatch(await slideText(page), /Slides B vertical|Slides B final|Slides A/);

  const route = currentFrame(page)
    .contentFrame()
    .getByRole('group', { name: 'Field survey route' });
  const stops = () => route.locator('text').allTextContents();
  assert.deepEqual(await stops(), ['Depot']);
  assert.match(await route.ariaSnapshot(), /Depot/);
  assert.doesNotMatch(await route.ariaSnapshot(), /Lookout|Summit/);
  const artifacts = !touch && process.env.SLIDES_MARK_SCREENSHOTS;
  if (artifacts) {
    await mkdir(artifacts, { recursive: true });
    await page.screenshot({
      path: join(artifacts, 'before.png'),
      style: '#__pkbar { display: none !important }',
    });
  }
  await activate(next, touch);
  await route.getByText('Lookout').waitFor();
  assert.deepEqual(await stops(), ['Depot', 'Lookout']);
  const stroke = route.locator('path').first();
  assert.equal(
    await stroke.evaluate((el) => getComputedStyle(el).animationName),
    touch ? 'none' : 'cy-draw'
  );
  if (!touch) {
    // Sample the real CSS animation at fixed times instead of timing screenshots
    // against page load or the host's double-buffer swap.
    const sample = async (time: number) =>
      stroke.evaluate((el, ms) => {
        const animation = el.getAnimations()[0];
        if (!animation) throw new Error('The entering stroke has no active animation');
        animation.pause();
        animation.currentTime = ms;
        return parseFloat(getComputedStyle(el).strokeDashoffset);
      }, time);
    const start = await sample(0);
    if (artifacts) await route.screenshot({ path: join(artifacts, 'draw-start.png') });
    const mid = await sample(450);
    if (artifacts) await route.screenshot({ path: join(artifacts, 'draw-mid.png') });
    const end = await sample(895);
    if (artifacts) await route.screenshot({ path: join(artifacts, 'draw-end.png') });
    assert.ok(
      start > 0.95 && mid > 0.4 && mid < 0.6 && end < 0.05,
      `Stroke offsets: ${start}, ${mid}, ${end}`
    );
  }
  await activate(next, touch);
  await route.getByText('Summit').waitFor();
  assert.deepEqual(await stops(), ['Depot', 'Lookout', 'Summit']);
  assert.match(await route.ariaSnapshot(), /Summit/);
  if (artifacts)
    await page.screenshot({
      path: join(artifacts, 'after.png'),
      style: '#__pkbar { display: none !important }',
    });
  await activate(previous, touch);
  await route.getByText('Lookout').waitFor();
  await route.getByText('Summit').waitFor({ state: 'detached' });
  assert.equal(await route.locator('[data-cynario-enter]').count(), 0, 'Back replayed an entrance');
  await activate(next, touch);
  await route.getByText('Summit').waitFor();
  await activate(next, touch);
  await expectSurface(page, 2, 3, 'Slides B vertical');
  assert.equal(await page.getByRole('button', { name: 'Finish slides', exact: true }).count(), 0);
  await activate(next, touch);
  await expectSurface(page, 3, 3, 'Slides B final');
  assert.equal(await page.getByRole('button', { name: 'Finish slides', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Finish slides', exact: true }).click();

  await expectSurface(page, 1, 3, 'Input Slides opening');
  assert.equal(await page.getByLabel('Tabletop readiness note', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Submit', exact: true }).count(), 0);
  await activate(next, touch);
  await expectSurface(page, 2, 3, 'Input Slides vertical');
  assert.equal(await page.getByLabel('Tabletop readiness note', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Submit', exact: true }).count(), 0);
  await activate(next, touch);
  await expectSurface(page, 3, 3, 'Input Slides final');

  const readinessInput = page.getByLabel('Tabletop readiness note', { exact: true });
  const submit = page.getByRole('button', { name: 'Submit', exact: true });
  assert.equal(await readinessInput.count(), 1);
  assert.equal(await readinessInput.isEnabled(), true);
  assert.equal(await submit.count(), 1);
  assert.equal(await submit.isEnabled(), true);
  await readinessInput.focus();
  assert.equal(
    await readinessInput.evaluate((element) => document.activeElement === element),
    true,
    'Final-slide input could not receive focus'
  );
  const inputControls = [await readinessInput.boundingBox(), await submit.boundingBox()];
  for (const bounds of inputControls) {
    assert.ok(bounds, `${name} final-slide input control is not measurable`);
    assert.ok(bounds.width >= 44, `${name} input control width ${bounds.width}px is below 44px`);
    assert.ok(bounds.height >= 44, `${name} input control height ${bounds.height}px is below 44px`);
  }

  await activate(submit, touch);
  await page.getByRole('alert').getByText('This field is required.', { exact: true }).waitFor();
  assert.equal(await currentFrame(page).count(), 1);
  await readinessInput.fill('READY');
  await activate(submit, touch);
  await page.getByText('Synthetic completion', { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  assert.equal(await page.getByText('Synthetic completion', { exact: true }).count(), 1);
  assert.equal(await page.locator('iframe[data-host-controlled]').count(), 0);

  await page.getByRole('button', { name: 'Play again', exact: true }).click();
  await expectSurface(page, 1, 4, 'Slides A opening');
  assert.doesNotMatch(
    await slideText(page),
    /Slides A vertical|Slides A final|Slides B|Input Slides/
  );
  assert.equal(await page.getByRole('button', { name: 'Open Slides B', exact: true }).count(), 0);
  assert.equal(await page.getByLabel('Tabletop readiness note', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: 'Submit', exact: true }).count(), 0);

  const runtimeUrls = new Set(
    Object.values(SLIDES_RUNTIME_ASSETS).map((file) => `${harness.baseUrl}/runtime/${file}`)
  );
  assert.deepEqual(
    requests.slice(requestBaseline).filter((url) => !runtimeUrls.has(url)),
    [],
    'Slides navigation, iframe content, re-entry, or restart requested anything beyond the local runtime'
  );
  const presentationKeys = await page.evaluate(() =>
    Object.keys(localStorage).filter(
      (key) =>
        key.includes('presentation') || key.includes('presenter') || key.includes('mode_state')
    )
  );
  assert.deepEqual(presentationKeys, []);
  assert.deepEqual(failures, []);

  await context.close();
  console.log(
    `✓ Ordinary Slides ${name} ${viewport.width}×${viewport.height}: external runtime only, 0 authored/navigation requests`
  );
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  await verifyProfile(browser, 'desktop', { width: 1280, height: 900 }, false);
  await verifyProfile(browser, 'touch', { width: 390, height: 844 }, true);
  console.log('✓ Ordinary Slides navigation browser checkpoint passed.');
} finally {
  await browser?.close();
  harness.stop();
}
