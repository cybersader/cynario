// Fit all slide size: a dense slide (title, a large graphic, three paragraphs)
// must fit the Player window with no scroll bars and no empty scrollbar track,
// while Keep shape and Fill page keep their existing behavior. The graphic is an
// inline SVG, an image from a data URL with no width or height, or a lazily
// loaded image that arrives after the first layout pass. A second slide builds a
// list one item per step under a top diagram: under Fit all the diagram's box and
// the content scale must be identical on every step. Size hints: a banner marked
// keep holds its own size while the text scales, and art marked first shrinks
// before a larger diagram. Synthetic content only.
// Usage: bun scripts/slides-fit-all-e2e.ts [out-dir]   (CYNARIO_BASE_URL reuses a server)
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const harness = createDevServerHarness({ port: 4433, externalUrl: process.env.CYNARIO_BASE_URL });
const ID = 'fit-all-slides';
const now = '2026-11-30T00:00:00.000Z';

const venn = [
  '<svg viewBox="0 0 960 700" width="100%" role="img" aria-label="Synthetic overlap diagram">',
  '<circle cx="360" cy="330" r="250" fill="#4a90d9" fill-opacity=".45" />',
  '<circle cx="600" cy="330" r="250" fill="#d94a4a" fill-opacity=".45" />',
  '<text x="230" y="340" font-size="40">People</text>',
  '<text x="640" y="340" font-size="40">Process</text>',
  '<text x="430" y="660" font-size="32">Shared controls</text>',
  '</svg>',
].join('');
const paragraphs = [
  'The left circle shows the people who notice an incident first and raise the alarm.',
  'The right circle shows the written process that decides who is called and in what order.',
  'Where they overlap is the part that works only when both are practiced together before a real event.',
];
// A 1600x1200 picture, sized only by its own pixels (no width or height attributes).
const photo = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 1600 1200">',
  '<rect width="1600" height="1200" fill="#2d6a8f"/>',
  '<circle cx="800" cy="600" r="420" fill="#f2c14e"/>',
  '</svg>',
].join('');
const SLOW_IMAGE = '/e2e-fit-all/slow-photo.svg';
const GRAPHICS = {
  svg: venn,
  // Text only: a dense list with no graphic to shrink, so only the content zoom helps.
  text: Array.from(
    { length: 7 },
    (_, i) => `- Step ${i + 1}: call the next person on the list and note the time.`
  ).join('\n'),
  'image-data': `<img src="data:image/svg+xml;base64,${Buffer.from(photo).toString('base64')}" alt="Synthetic photo">`,
  'image-lazy': `<img src="${SLOW_IMAGE}" loading="lazy" alt="Synthetic photo">`,
} as const;
type Graphic = keyof typeof GRAPHICS;
const slide = (theme: string, graphic: Graphic) =>
  [
    ...(theme === 'briefing-v1' ? ['---', 'theme: briefing-v1', '---', ''] : []),
    '# How the pieces overlap',
    '',
    GRAPHICS[graphic],
    '',
    ...paragraphs.flatMap((p) => [p, '']),
  ].join('\n');

// The last item adds a row on step 3, which is what pushes the slide over the limit.
const BUILT_LIST = [
  '<ul data-build>',
  ...[
    'First, the person who notices the alert calls the on-call lead and notes the time.',
    'Second, the on-call lead opens the incident channel and assigns a scribe for the record.',
    'Third, the scribe confirms who owns the affected systems and invites them to the call.',
  ].map((item) => `<li>${item}</li>`),
  '</ul>',
].join('');
const steppedSlide = (theme: string) =>
  [
    ...(theme === 'briefing-v1' ? ['---', 'theme: briefing-v1', '---', ''] : []),
    '# Who gets called',
    '',
    venn,
    '',
    paragraphs[0],
    '',
    BUILT_LIST,
  ].join('\n');

// Size hints. A wide banner marked keep above dense text: Fit all must scale the
// text and leave the banner at its own size. A large diagram above small art
// marked first: Fit all must shrink the marked art, not the larger diagram.
const banner = (hint: string) =>
  [
    `<svg data-fit="${hint}" viewBox="0 0 960 260" width="100%" role="img" aria-label="Synthetic banner">`,
    '<rect x="10" y="10" width="940" height="240" rx="24" fill="#2d6a8f" />',
    '<text x="60" y="150" font-size="72" fill="#fff">Incident bridge</text>',
    '</svg>',
  ].join('');
const DENSE = [
  ...paragraphs,
  'Each team writes its own part of the plan and reviews the shared parts once a quarter.',
  'The scribe keeps a timeline so the review afterwards can see what slowed the response.',
  'Practice runs use made up systems, so nobody has to touch production during the drill.',
];
const keepSlide = (theme: string) =>
  [
    ...(theme === 'briefing-v1' ? ['---', 'theme: briefing-v1', '---', ''] : []),
    banner('keep'),
    '',
    // Reveal's black theme sets larger type than the briefing theme.
    ...DENSE.slice(0, theme === 'briefing-v1' ? 6 : 4).flatMap((p) => [p, '']),
  ].join('\n');
const firstSlide = (theme: string) =>
  [
    ...(theme === 'briefing-v1' ? ['---', 'theme: briefing-v1', '---', ''] : []),
    '# How the pieces overlap',
    '',
    venn.replace('viewBox="0 0 960 700"', 'viewBox="0 0 960 400"'),
    '',
    paragraphs[0],
    '',
    banner('first'),
    '',
    paragraphs[1],
    '',
  ].join('\n');
type Fixture = Graphic | 'steps' | 'keep' | 'first';
const content = (theme: string, graphic: Fixture) =>
  graphic === 'steps'
    ? steppedSlide(theme)
    : graphic === 'keep'
      ? keepSlide(theme)
      : graphic === 'first'
        ? firstSlide(theme)
        : slide(theme, graphic);

function fixture(theme: string, graphic: Fixture): Scenario {
  return {
    id: ID,
    version: '3',
    startNodeId: 'intro',
    meta: { title: 'Fit all slides', created: now, modified: now },
    settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
    nodes: [
      {
        id: 'intro',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Intro',
          content: 'Press continue.',
          outputs: [{ id: 'go', label: 'Continue' }],
        },
      },
      {
        id: 'deck',
        type: 'node',
        position: { x: 0, y: 200 },
        data: {
          title: 'Dense slide',
          sceneMode: 'slides',
          content: content(theme, graphic),
          outputs: [{ id: 'next', label: 'Debrief' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 0, y: 400 },
        data: { title: 'Debrief', content: 'Done.' },
      },
    ],
    edges: [
      { id: 'e1', source: 'intro', target: 'deck', sourceHandle: 'go' },
      { id: 'e2', source: 'deck', target: 'end', sourceHandle: 'next' },
    ],
  } as unknown as Scenario;
}

async function metrics(page: Page) {
  const frame = page.locator('iframe[data-runtime-slide-layout]').first();
  const inner = await frame
    .contentFrame()
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const content = el.querySelector<HTMLElement>('[data-slide-content]');
      const svg = el.querySelector('svg, img');
      const style = getComputedStyle(el);
      const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      return {
        overflow: document.documentElement.hasAttribute('data-slide-overflow'),
        fitAll: document.documentElement.hasAttribute('data-cynario-fit-all'),
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        zoom: content ? getComputedStyle(content).zoom : '',
        svgHeight: Math.round(svg?.getBoundingClientRect().height ?? 0),
        imageLoaded: !(svg instanceof HTMLImageElement) || (svg.complete && svg.naturalWidth > 0),
        gutter: style.scrollbarGutter,
        // Width taken by a scrollbar track (or a reserved gutter) beside the content.
        track: Math.round(el.offsetWidth - el.clientWidth - borders),
        // Every paragraph's bottom edge is inside the frame's own viewport.
        lastVisible: (() => {
          const last = [...el.querySelectorAll('p')].at(-1);
          return !!last && last.getBoundingClientRect().bottom <= innerHeight + 1;
        })(),
      };
    });
  const host = await page.evaluate(() => {
    const frame = document.querySelector('iframe[data-runtime-slide-layout]')!;
    const box = frame.getBoundingClientRect();
    const scroller = document.scrollingElement!;
    const nav = document.querySelector('[data-slides-navigation]')?.getBoundingClientRect();
    return {
      frame: { w: Math.round(box.width), h: Math.round(box.height), top: Math.round(box.top) },
      pageScrolls: scroller.scrollHeight > innerHeight + 1,
      navBottom: Math.round(nav?.bottom ?? 0),
      viewport: innerHeight,
    };
  });
  return { ...inner, ...host };
}

async function stepMetrics(page: Page) {
  return page
    .locator('iframe[data-runtime-slide-layout]')
    .first()
    .contentFrame()
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const content = el.querySelector<HTMLElement>('[data-slide-content]');
      const box = el.querySelector('svg')!.getBoundingClientRect();
      const items = [...el.querySelectorAll('li')];
      const reserved = items.filter((li) => li.hasAttribute('data-step-reserved'));
      return {
        overflow: document.documentElement.hasAttribute('data-slide-overflow'),
        fitAll: document.documentElement.hasAttribute('data-cynario-fit-all'),
        scrolls: el.scrollHeight > el.clientHeight,
        zoom: content ? getComputedStyle(content).zoom : '',
        mediaFitted: !!el.querySelector('[data-slide-fit-media]'),
        diagram: [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 10) / 10),
        items: items.length,
        shown: items.length - reserved.length,
        // Reserved items take space but are never painted, focusable or announced.
        hiddenOk: reserved.every(
          (li) =>
            getComputedStyle(li).visibility === 'hidden' &&
            li.getAttribute('aria-hidden') === 'true' &&
            li.hasAttribute('inert')
        ),
      };
    });
}

async function hintMetrics(page: Page) {
  return page
    .locator('iframe[data-runtime-slide-layout]')
    .first()
    .contentFrame()
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const content = el.querySelector<HTMLElement>('[data-slide-content]')!;
      const graphics = [...el.querySelectorAll<SVGSVGElement>('svg[data-cynario-fit]')];
      const box = (node: Element) =>
        [node.getBoundingClientRect().width, node.getBoundingClientRect().height].map(
          (n) => Math.round(n * 10) / 10
        );
      // One glyph's painted height tracks the text scale regardless of reflow.
      const glyph = document.createRange();
      const words = document
        .createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) =>
            n.parentElement?.closest('p') &&
            !n.parentElement.closest('svg') &&
            n.textContent!.trim()
              ? NodeFilter.FILTER_ACCEPT
              : NodeFilter.FILTER_SKIP,
        })
        .nextNode()!;
      glyph.setStart(words, 0);
      glyph.setEnd(words, 1);
      const textSize = () => glyph.getBoundingClientRect().height;
      const painted = graphics.map(box);
      const paintedText = textSize();
      // Natural size: the same frame with the content scale and counter-scale removed.
      const saved = [content, ...graphics].map((n) => n.style.getPropertyValue('zoom'));
      [content, ...graphics].forEach((n) => n.style.removeProperty('zoom'));
      const natural = graphics.map(box);
      const naturalText = textSize();
      [content, ...graphics].forEach((n, i) => saved[i] && n.style.setProperty('zoom', saved[i]));
      return {
        overflow: document.documentElement.hasAttribute('data-slide-overflow'),
        fitAll: document.documentElement.hasAttribute('data-cynario-fit-all'),
        scrolls: el.scrollHeight > el.clientHeight,
        zoom: getComputedStyle(content).zoom,
        hints: graphics.map((g) => g.dataset.cynarioFit),
        painted,
        natural,
        textRatio: Math.round((paintedText / naturalText) * 1000) / 1000,
        fitted: [...el.querySelectorAll<HTMLElement>('[data-slide-fit-media]')].map(
          (n) => n.dataset.cynarioFit ?? 'none'
        ),
      };
    });
}

await harness.start();
const browser = await chromium.launch();
const report: Record<string, unknown> = {};
const failures: string[] = [];
if (out) await mkdir(out, { recursive: true });
try {
  const screens = [
    { name: '1920x1080', options: { viewport: { width: 1920, height: 1080 } } },
    { name: '1280x1024', options: { viewport: { width: 1280, height: 1024 } } },
    // Windows display scaling: 1920x1080 monitors at 125% and 150%, and a 1366x768 laptop.
    {
      name: '1536x864@1.25',
      options: { viewport: { width: 1536, height: 864 }, deviceScaleFactor: 1.25 },
    },
    {
      name: '1280x720@1.5',
      options: { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 },
    },
    { name: '1366x768', options: { viewport: { width: 1366, height: 768 } } },
    { name: 'iphone-15', options: devices['iPhone 15'] },
    { name: 'ipad-mini', options: devices['iPad Mini'] },
  ];
  const stepScreens = screens.filter((s) =>
    ['1366x768', '1280x720@1.5', 'iphone-15'].includes(s.name)
  );
  const hintScreens = screens.filter((s) => ['1366x768', '1280x720@1.5'].includes(s.name));
  for (const theme of ['black', 'briefing-v1']) {
    for (const screen of hintScreens) {
      for (const hint of ['keep', 'first'] as const) {
        const context = await browser.newContext(screen.options);
        await context.addInitScript(
          ({ scenario }) => {
            try {
              localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
              localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
              localStorage.setItem(
                'cynario_settings',
                JSON.stringify({
                  participantComfort: { v: 1, enabled: true, slides: { layout: 'fit-all' } },
                })
              );
            } catch {
              /* opaque document */
            }
          },
          { scenario: fixture(theme, hint) }
        );
        const page = await context.newPage();
        const name = `${theme}-hint-${hint}-${screen.name}`;
        page.on('pageerror', (error) => failures.push(`${name}: ${error.message}`));
        try {
          await page.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
          await page.addStyleTag({ content: '#__pkbar{display:none!important}' });
          await page.getByRole('button', { name: 'Continue' }).first().click();
          const frame = page.locator('iframe[data-runtime-slide-layout]').first();
          await frame.contentFrame().locator('.reveal.ready').waitFor({ timeout: 30_000 });
          let m = await hintMetrics(page);
          for (let i = 0; i < 20; i++) {
            await page.waitForTimeout(250);
            const next = await hintMetrics(page);
            if (JSON.stringify(next) === JSON.stringify(m)) break;
            m = next;
          }
          report[name] = m;
          if (out) await page.screenshot({ path: join(out, `${name}.png`) });
          assert.ok(m.fitAll, `${name}: Fit all attribute`);
          assert.ok(!m.overflow && !m.scrolls, `${name}: no overflow`);
          assert.deepEqual(m.hints, [hint], `${name}: hint reaches the frame`);
          if (hint === 'keep') {
            assert.ok(Number(m.zoom) < 1, `${name}: text scales (zoom ${m.zoom})`);
            assert.ok(m.textRatio < 1, `${name}: text painted smaller`);
            assert.deepEqual(m.fitted, [], `${name}: kept banner never shrinks`);
            m.painted.forEach((size, i) =>
              size.forEach((v, j) =>
                assert.ok(
                  Math.abs(v - m.natural[i][j]) <= 0.5,
                  `${name}: kept banner ${m.painted[i]} equals natural ${m.natural[i]}`
                )
              )
            );
          } else {
            assert.ok(m.fitted.includes('first'), `${name}: the first-marked art shrinks`);
          }
        } catch (error) {
          failures.push((error as Error).message);
        } finally {
          await context.close();
        }
      }
    }
  }
  for (const theme of process.env.FIT_ALL_HINTS_ONLY ? [] : ['black', 'briefing-v1']) {
    for (const screen of stepScreens) {
      const desktop = !screen.name.startsWith('i');
      for (const layout of desktop
        ? (['fit', 'readable', 'fit-all'] as const)
        : (['fit-all'] as const)) {
        const { defaultBrowserType: _engine, ...options } =
          screen.options as (typeof devices)['iPhone 15'];
        const context = await browser.newContext(options);
        await context.addInitScript(
          ({ scenario, layout }) => {
            try {
              localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
              localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
              localStorage.setItem(
                'cynario_settings',
                JSON.stringify({ participantComfort: { v: 1, enabled: true, slides: { layout } } })
              );
            } catch {
              /* opaque document */
            }
          },
          { scenario: fixture(theme, 'steps'), layout }
        );
        const page = await context.newPage();
        const name = `${theme}-steps-${screen.name}-${layout}`;
        page.on('pageerror', (error) => failures.push(`${name}: ${error.message}`));
        try {
          await page.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
          await page.addStyleTag({ content: '#__pkbar{display:none!important}' });
          await page.getByRole('button', { name: 'Continue' }).first().click();
          const perStep: Array<
            Awaited<ReturnType<typeof stepMetrics>> & { frame: number[]; exitReserved: boolean }
          > = [];
          for (let step = 0; step <= 3; step++) {
            if (step > 0) await page.getByRole('button', { name: 'Next slide' }).first().click();
            const frame = page.locator('iframe[data-runtime-slide-layout]').first();
            await frame.contentFrame().locator('.reveal.ready').waitFor({ timeout: 30_000 });
            const read = async () => ({
              ...(await stepMetrics(page)),
              ...(await page.evaluate(() => {
                const box = document
                  .querySelector('iframe[data-runtime-slide-layout]')!
                  .getBoundingClientRect();
                const reserved = document.querySelector('[data-slides-exit-reserved]');
                return {
                  frame: [box.width, box.height].map(Math.round),
                  // The exit choices keep their space, unseen, until the last step.
                  exitReserved:
                    !!reserved &&
                    reserved.hasAttribute('inert') &&
                    reserved.getAttribute('aria-hidden') === 'true' &&
                    getComputedStyle(reserved.querySelector('button')!).visibility === 'hidden',
                };
              })),
            });
            let m = await read();
            for (let i = 0; i < 20; i++) {
              await page.waitForTimeout(250);
              const next = await read();
              if (JSON.stringify(next) === JSON.stringify(m) && m.shown === step) break;
              m = next;
            }
            perStep.push(m);
            if (out) await page.screenshot({ path: join(out, `${name}-step${step}.png`) });
          }
          report[name] = perStep;
          perStep.forEach((m, step) => {
            assert.equal(m.shown, step, `${name} step ${step}: items shown`);
            assert.ok(
              m.hiddenOk,
              `${name} step ${step}: later items hidden from sight and readers`
            );
          });
          if (desktop && layout === 'fit-all') {
            const [first] = perStep;
            assert.ok(
              first.zoom !== '1' || first.mediaFitted,
              `${name}: final state needs a shrink in this fixture`
            );
            perStep.forEach((m, step) => {
              assert.ok(m.fitAll, `${name} step ${step}: Fit all attribute`);
              assert.ok(!m.overflow && !m.scrolls, `${name} step ${step}: no overflow`);
              assert.equal(m.items, 3, `${name} step ${step}: every step's space reserved`);
              assert.deepEqual(
                m.diagram,
                first.diagram,
                `${name} step ${step}: diagram box steady`
              );
              assert.equal(m.zoom, first.zoom, `${name} step ${step}: content scale steady`);
              assert.deepEqual(m.frame, first.frame, `${name} step ${step}: frame size steady`);
              assert.equal(m.exitReserved, step < 3, `${name} step ${step}: exit band reserved`);
            });
          } else {
            // Keep shape, Fill page and touch framing are unchanged: later steps are
            // absent from the document, never reserved.
            perStep.forEach((m, step) => {
              assert.ok(!m.fitAll, `${name} step ${step}: no Fit all attribute`);
              assert.equal(m.items, step, `${name} step ${step}: later steps not in the document`);
              assert.ok(!m.exitReserved, `${name} step ${step}: no reserved exit band`);
            });
          }
        } catch (error) {
          failures.push((error as Error).message);
        } finally {
          await context.close();
        }
      }
    }
  }
  for (const theme of process.env.FIT_ALL_STEPS_ONLY || process.env.FIT_ALL_HINTS_ONLY
    ? []
    : ['black', 'briefing-v1']) {
    for (const graphic of Object.keys(GRAPHICS) as Graphic[]) {
      for (const screen of screens) {
        const desktop = !screen.name.startsWith('i');
        // Phones and tablets: the standalone Player picks its own touch framing
        // whatever the saved size is, so only the Fit all choice is recorded there.
        for (const layout of desktop
          ? (['fit', 'readable', 'fit-all'] as const)
          : (['fit-all'] as const)) {
          const { defaultBrowserType: _engine, ...options } =
            screen.options as (typeof devices)['iPhone 15'];
          const context = await browser.newContext(options);
          // The lazy picture arrives well after the first layout pass.
          await context.route(`**${SLOW_IMAGE}`, async (route) => {
            await new Promise((r) => setTimeout(r, 1500));
            await route.fulfill({ contentType: 'image/svg+xml', body: photo });
          });
          await context.addInitScript(
            ({ scenario, layout }) => {
              try {
                localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
                localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
                localStorage.setItem(
                  'cynario_settings',
                  JSON.stringify({
                    participantComfort: { v: 1, enabled: true, slides: { layout } },
                  })
                );
              } catch {
                /* opaque document */
              }
            },
            { scenario: fixture(theme, graphic), layout }
          );
          const page = await context.newPage();
          page.on('pageerror', (error) => failures.push(`${theme} ${layout}: ${error.message}`));
          await page.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
          await page.addStyleTag({ content: '#__pkbar{display:none!important}' });
          await page.getByRole('button', { name: 'Continue' }).first().click();
          const frame = page.locator('iframe[data-runtime-slide-layout]').first();
          await frame.waitFor({ state: 'visible' });
          await frame.contentFrame().locator('.reveal.ready').waitFor({ timeout: 30_000 });
          if (graphic === 'image-lazy') {
            await frame
              .contentFrame()
              .locator('img')
              .evaluate((img: HTMLImageElement) =>
                img.complete && img.naturalWidth
                  ? undefined
                  : new Promise((r) => img.addEventListener('load', r, { once: true }))
              );
          }
          // Settle: font load, image load, resize observers and the in-frame layout pass.
          let m = await metrics(page);
          for (let i = 0; i < 20; i++) {
            await page.waitForTimeout(250);
            const next = await metrics(page);
            if (JSON.stringify(next) === JSON.stringify(m)) break;
            m = next;
          }
          const name = `${theme}-${graphic}-${screen.name}-${layout}`;
          report[name] = m;
          if (out) await page.screenshot({ path: join(out, `${name}.png`) });
          // Collect every failed check, so one run reports the whole matrix.
          try {
            if (!desktop) {
              // Unchanged automatic touch framing (Keep shape) on phones and tablets.
              assert.equal(
                await frame.getAttribute('data-runtime-slide-layout'),
                'fit',
                `${name}: touch framing`
              );
              assert.ok(!m.fitAll, `${name}: touch framing never carries Fit all`);
              continue;
            }
            assert.equal(
              await frame.getAttribute('data-runtime-slide-layout'),
              layout,
              `${name}: layout attribute`
            );
            if (layout === 'fit-all') {
              assert.ok(m.fitAll, `${name}: frame carries the Fit all attribute`);
              assert.ok(!m.overflow, `${name}: no data-slide-overflow`);
              assert.ok(m.imageLoaded, `${name}: picture loaded before measuring`);
              assert.ok(m.scrollHeight <= m.clientHeight, `${name}: no inner scroll`);
              assert.equal(m.gutter, 'auto', `${name}: no reserved scrollbar gutter`);
              assert.equal(m.track, 0, `${name}: no visible scrollbar track`);
              assert.ok(m.lastVisible, `${name}: last paragraph visible`);
              if (desktop) {
                assert.ok(!m.pageScrolls, `${name}: page does not scroll`);
                assert.ok(m.navBottom <= m.viewport + 1, `${name}: slide controls on screen`);
              }
            } else {
              assert.ok(!m.fitAll, `${name}: no Fit all attribute outside Fit all`);
              assert.equal(m.zoom, '1', `${name}: existing mode never scales content`);
              // Unchanged: the owner's dense slide still overflows in the existing modes.
              if (graphic === 'svg' && desktop) {
                assert.ok(m.overflow, `${name}: existing mode still scrolls this slide`);
              }
            }
          } catch (error) {
            failures.push((error as Error).message);
          } finally {
            await context.close();
          }
        }
      }
    }
  }
} finally {
  await browser.close();
  harness.stop();
}
console.log(JSON.stringify(report, null, 1));
if (out) await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 1));
for (const failure of failures) console.error(`FAIL ${failure}`);
assert.deepEqual(failures, []);
console.log('slides-fit-all-e2e: ok');
