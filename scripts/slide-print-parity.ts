// Browser gate: printed slides in the run PDF match the slides the player showed.
// One synthetic Slides scene per player theme (briefing-v1, black, white, simple, night, league).
// Each pass plays the run, measures every slide in the player, then opens the run PDF preview and
// measures the printed stage: the font family that actually renders (first family in the stack
// that is a loaded face or a system family) for heading, body and code, text color, stage
// background and heading to body size ratio. Passes:
// - solo, deck colors
// - solo, View "Use app colors" with the Light and with the Dark app Appearance; the device
//   setting is switched back to deck colors before printing, so the PDF must use the colors the
//   run recorded, not today's setting
// - presented (Presenter participant window), deck colors
// It also checks that the Grayscale and No backgrounds paper options keep slide text dark on
// white. Synthetic data only.
//
// Run: bun scripts/slide-print-parity.ts
// SLIDE_PARITY_OUT=<dir> keeps phone-readable player-above-PDF PNGs for a few themes.
// SLIDE_PARITY_URL=<loopback url> uses an existing server; SLIDE_PARITY_CAPTURE_ONLY=1 reports
// drift without failing (for capturing "before" images from an older build).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Frame, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario';

const id = 'harbor-type-parity';
const THEMES = ['briefing-v1', 'black', 'white', 'simple', 'night', 'league'] as const;
type Theme = (typeof THEMES)[number];
const SHOTS: readonly Theme[] = ['night', 'league', 'briefing-v1'];
const deck = (theme: Theme) => `---
theme: ${theme}
---
## ${theme} pier light check

The guard radios the shift lead at 02:10 and reads the tag \`RADIO-2\` aloud.`;

const scenario: Scenario = {
  id,
  version: '3',
  startNodeId: 'start',
  meta: {
    title: 'Harbor type parity',
    description: 'A fictional harbor drill, one slide per deck theme.',
    created: '2026-12-07T09:00:00.000Z',
    modified: '2026-12-07T09:00:00.000Z',
  },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Night shift begins',
        content: 'The harbor office is quiet.',
        sceneMode: 'decision',
        outputs: [{ id: 'go', type: 'button', label: 'Open the first deck', order: 0 }],
      },
    },
    ...THEMES.map((theme, i) => ({
      id: `deck-${theme}`,
      type: 'info' as const,
      position: { x: 300 * (i + 1), y: 0 },
      data: {
        title: `Deck ${theme}`,
        content: deck(theme),
        sceneMode: 'slides' as const,
        outputs: [
          {
            id: 'next',
            type: 'button' as const,
            label: i + 1 < THEMES.length ? `Next deck ${i + 2}` : 'Finish the drill',
            order: 0,
          },
        ],
      },
    })),
    {
      id: 'end',
      type: 'outcome',
      position: { x: 300 * (THEMES.length + 1), y: 0 },
      data: {
        title: 'Drill complete',
        content: 'Everyone knows who to call.',
        sceneMode: 'decision',
        outputs: [],
        outcome: { type: 'success', score: 90 },
      },
    },
  ],
  edges: [
    { id: 'e0', source: 'start', sourceHandle: 'go', target: `deck-${THEMES[0]}` },
    ...THEMES.map((theme, i) => ({
      id: `e${i + 1}`,
      source: `deck-${theme}`,
      sourceHandle: 'next',
      target: i + 1 < THEMES.length ? `deck-${THEMES[i + 1]}` : 'end',
    })),
  ],
};

const captureOnly = process.env.SLIDE_PARITY_CAPTURE_ONLY === '1';
const out = process.env.SLIDE_PARITY_OUT;
if (out) mkdirSync(out, { recursive: true });
const externalUrl = process.env.SLIDE_PARITY_URL;
if (externalUrl) assert.ok(['localhost', '127.0.0.1'].includes(new URL(externalUrl).hostname));
const harness = createDevServerHarness({ port: 4537, externalUrl });
const DESKTOP = { width: 1280, height: 860 };
const REVIEW = { width: 1500, height: 2300 };
const drift: string[] = [];
const check = (ok: boolean, message: string) => {
  if (!ok) drift.push(message);
};

interface Look {
  theme: string;
  heading: string;
  body: string;
  code: string;
  color: string;
  headingColor: string;
  background: string;
  ratio: number;
}

/** Runs inside a slide document (player frame or the PDF preview). `root` is the slide. */
function measureSlide(root: Element): Omit<Look, 'theme'> & { transparent: boolean } {
  const doc = root.ownerDocument;
  const loaded = new Set<string>();
  doc.fonts.forEach((face) => {
    if (face.status === 'loaded') loaded.add(face.family.replace(/^['"]|['"]$/g, '').toLowerCase());
  });
  const generic = /^(system-ui|sans-serif|serif|monospace|ui-monospace|ui-sans-serif|cursive)$/;
  const resolved = (el: Element | null) => {
    if (!el) return 'missing';
    const stack = getComputedStyle(el)
      .fontFamily.split(',')
      .map((f) => f.trim().replace(/^['"]|['"]$/g, ''));
    return (
      stack.find((f) => generic.test(f.toLowerCase()) || loaded.has(f.toLowerCase())) ?? stack[0]
    );
  };
  const h = root.querySelector('h2');
  const p = [...root.querySelectorAll('p')].find((el) => el.textContent?.includes('02:10'));
  const code = root.querySelector('code');
  let background = 'rgba(0, 0, 0, 0)';
  for (let el: Element | null = p ?? root; el; el = el.parentElement) {
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') {
      background = bg;
      break;
    }
  }
  const size = (el: Element | null | undefined) =>
    el ? parseFloat(getComputedStyle(el).fontSize) : NaN;
  return {
    heading: resolved(h),
    body: resolved(p ?? null),
    code: resolved(code),
    color: p ? getComputedStyle(p).color : 'missing',
    headingColor: h ? getComputedStyle(h).color : 'missing',
    background,
    transparent: background === 'rgba(0, 0, 0, 0)',
    ratio: Math.round((size(h) / size(p)) * 100) / 100,
  };
}

async function seed(page: Page, appearance: 'dark' | 'light', appColors: boolean) {
  await page.goto(`${harness.baseUrl}/scenarios/`);
  await page.evaluate(
    ({ value, app, look }) => {
      localStorage.setItem(`cynario_scenario_${value.id}`, JSON.stringify(value));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([value.id]));
      localStorage.setItem('cynario_theme', look);
      const settings = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
      settings.viewCascade = app ? { v: 1, slides: { slideColors: 'app' } } : { v: 1 };
      localStorage.setItem('cynario_settings', JSON.stringify(settings));
    },
    { value: scenario, app: appColors, look: appearance }
  );
}

/** Measure the slide shown in a player page, painting through to the page behind it. */
async function playerLook(page: Page, theme: Theme): Promise<{ look: Look; shot: Buffer }> {
  const frameEl = page.locator('iframe.slides-frame:visible').first();
  let look: ReturnType<typeof measureSlide> | null = null;
  // The player may swap in a fresh frame while it settles (app colors, fit); measure the one that
  // stays, showing this theme's slide.
  for (let attempt = 0; attempt < 8 && !look; attempt++) {
    try {
      await frameEl.waitFor({ timeout: 30_000 });
      await page.waitForTimeout(attempt ? 600 : 900);
      const frame = (await (await frameEl.elementHandle())!.contentFrame()) as Frame;
      await frame.waitForFunction(
        (name) =>
          [...document.querySelectorAll('h2')].some((h) => h.textContent?.includes(`${name} `)),
        theme,
        { timeout: 15_000 }
      );
      await frame.evaluate(() => document.fonts.ready.then(() => undefined));
      look = (await frame.evaluate(
        `(${measureSlide.toString()})(document.querySelector('.slides section') ?? document.body)`
      )) as ReturnType<typeof measureSlide>;
    } catch (error) {
      if (attempt === 7) throw error;
    }
  }
  if (!look) throw new Error(`${theme}: slide not measured`);
  if (look.transparent)
    look.background = await frameEl.evaluate((el) => {
      for (let host: Element | null = el; host; host = host.parentElement) {
        const bg = getComputedStyle(host).backgroundColor;
        if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
      }
      return 'rgba(0, 0, 0, 0)';
    });
  const { transparent: _t, ...rest } = look;
  return { look: { theme, ...rest }, shot: await frameEl.screenshot() };
}

async function playSolo(context: BrowserContext, appearance: 'dark' | 'light', app: boolean) {
  const page = await context.newPage();
  await seed(page, appearance, app);
  await page.goto(`${harness.baseUrl}/player?id=${id}`);
  await page.getByRole('button', { name: 'Open the first deck' }).click({ timeout: 60_000 });
  const looks: Look[] = [];
  const shots = new Map<Theme, Buffer>();
  for (const [i, theme] of THEMES.entries()) {
    const { look, shot } = await playerLook(page, theme);
    looks.push(look);
    shots.set(theme, shot);
    const next = i + 1 < THEMES.length ? `Next deck ${i + 2}` : 'Finish the drill';
    await page.getByRole('button', { name: next }).click({ timeout: 30_000 });
  }
  await page.locator('[data-solo-run-exports]').waitFor({ timeout: 30_000 });
  return { page, looks, shots };
}

async function openPreview(page: Page, entry: 'solo' | 'presented') {
  await page.setViewportSize(REVIEW);
  await page.goto(`${harness.baseUrl}/scenarios/review?id=${id}`);
  await page.locator('[data-run-history-page]').waitFor({ timeout: 60_000 });
  await page.locator(`[data-run-history-entry="${entry}"] [data-run-history-review]`).click();
  await page.locator('[data-run-report]').first().waitFor({ timeout: 60_000 });
  // Full facilitator draws every recorded slide (a solo participant copy draws none).
  await page.locator('[data-run-audience-choice="full-facilitator"]').click();
  const ack = page.locator('[data-audit-acknowledge], [data-solo-acknowledge]').first();
  await ack.waitFor({ timeout: 30_000 });
  await ack.check();
  await page.locator('[data-audit-confirm], [data-solo-confirm-yes]').first().click();
  await page.locator('[data-run-report="full-facilitator"]').waitFor({ timeout: 60_000 });
  await page.locator('.export-side [data-run-preview]').click();
  const preview = page.getByRole('dialog', { name: 'Print preview' });
  await preview.locator('[data-print]:enabled').waitFor({ timeout: 60_000 });
  await preview.getByRole('radio', { name: 'One slide per page', exact: true }).check();
  await preview.locator('[data-print]:enabled').waitFor();
  return preview;
}

/** Lay out every printed sheet and measure each deck stage, in run order. */
async function printedLooks(preview: Locator, colour = 'colour'): Promise<Look[]> {
  await preview
    .locator('[data-setup]')
    .first()
    .evaluate((el) => ((el as HTMLDetailsElement).open = true));
  await preview.locator('[data-colour]').selectOption(colour);
  await preview.locator('[data-print]:enabled').waitFor();
  await preview.locator('iframe').evaluate((el) => {
    (el as HTMLIFrameElement).contentWindow!.print = () => {};
  });
  await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
  await preview.page().waitForTimeout(500);
  // A string expression runs through the debugger protocol, outside the page's own policy.
  const looks = (await preview.page().evaluate(`(() => {
    const frame = document.querySelector('dialog[open] iframe');
    const stages = [...frame.contentDocument.querySelectorAll('.stage:not(.stage-page)')];
    return stages.map((stage) => ({ theme: stage.dataset.stageTheme, ...(${measureSlide.toString()})(stage) }));
  })()`)) as (Look & { transparent?: boolean })[];
  await preview
    .locator('iframe')
    .evaluate((el) =>
      (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
    );
  await preview.locator('[data-print]:enabled').waitFor();
  return looks.map(({ transparent: _t, ...look }) => look);
}

async function stageShot(preview: Locator, theme: Theme): Promise<Buffer | null> {
  const frame = preview.frameLocator('iframe');
  for (let n = 0; n < THEMES.length + 3; n++) {
    const stage = frame.locator(`.stage[data-stage-theme="${theme}"]:not(.stage-page)`).first();
    if (await stage.count()) {
      await stage.scrollIntoViewIfNeeded();
      return stage.screenshot();
    }
    const next = preview.locator('[data-next]');
    if (!(await next.isEnabled())) break;
    await next.click();
  }
  return null;
}

/** Player above, PDF below, one screen per image at a phone-readable width. */
async function stack(context: BrowserContext, name: string, top: Buffer, bottom: Buffer | null) {
  if (!out || !bottom) return;
  const page = await context.newPage();
  await page.setViewportSize({ width: 820, height: 1200 });
  const img = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;
  await page.setContent(`<!doctype html><body style="margin:0;padding:18px;background:#f1f1ef;font:600 26px system-ui;color:#222">
    <p style="margin:0 0 8px">Player</p><img src="${img(top)}" style="width:100%;border:1px solid #999">
    <p style="margin:22px 0 8px">PDF preview</p><img src="${img(bottom)}" style="width:100%;border:1px solid #999"></body>`);
  await page.waitForTimeout(200);
  writeFileSync(join(out, `${name}.png`), await page.screenshot({ fullPage: true }));
  await page.close();
}

function compare(label: string, player: Look[], printed: Look[]) {
  // The measured values, so a passing log still shows what was compared.
  console.log(`${label}:`);
  for (const [i, p] of player.entries())
    console.log(
      `  ${p.theme}: ${p.heading} / ${p.body} / ${p.code}, ${p.color} on ${p.background}, ratio ${p.ratio}` +
        (printed[i] ? '' : ' (not printed)')
    );
  check(
    printed.length === player.length,
    `${label}: ${printed.length} printed slides for ${player.length} played`
  );
  for (const [i, want] of player.entries()) {
    const got = printed[i];
    const at = `${label} ${want.theme}`;
    if (!got) continue;
    check(got.theme === want.theme, `${at}: printed theme ${got.theme}`);
    for (const key of ['heading', 'body', 'code', 'color', 'headingColor', 'background'] as const)
      check(got[key] === want[key], `${at}: ${key} player ${want[key]} PDF ${got[key]}`);
    check(
      Math.abs(got.ratio - want.ratio) <= 0.05 * want.ratio,
      `${at}: heading size ratio player ${want.ratio} PDF ${got.ratio}`
    );
  }
}

const luminance = (rgb: string) => {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? ['0', '0', '0']).slice(0, 3).map(Number);
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};

const errors: string[] = [];
await harness.start();
const browser = await chromium.launch();
try {
  const fresh = async () => {
    const context = await browser.newContext({ viewport: DESKTOP, acceptDownloads: true });
    context.setDefaultTimeout(30_000);
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === harness.baseUrl ? route.continue() : route.abort()
    );
    context.on('weberror', (error) => errors.push(error.error().message));
    return context;
  };

  // Solo, deck colors; then the paper options.
  let context = await fresh();
  const deckRun = await playSolo(context, 'dark', false);
  let preview = await openPreview(deckRun.page, 'solo');
  compare('solo deck colors', deckRun.looks, await printedLooks(preview));
  for (const theme of SHOTS)
    await stack(
      context,
      `deck-colors-${theme}`,
      deckRun.shots.get(theme)!,
      await stageShot(preview, theme)
    );
  for (const colour of ['gray', 'ink']) {
    for (const look of await printedLooks(preview, colour)) {
      const ratio = contrast(look.color, look.background);
      check(
        ratio >= 4.5,
        `paper ${colour} ${look.theme}: text ${look.color} on ${look.background}`
      );
    }
  }
  await preview.getByRole('button', { name: 'Close preview' }).click();

  // Solo with "Use app colors", Light then Dark. Switch the device back to deck colors before
  // printing: the PDF must keep what the run showed.
  for (const appearance of ['light', 'dark'] as const) {
    context = await fresh();
    const run = await playSolo(context, appearance, true);
    await run.page.evaluate(() => {
      const settings = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
      settings.viewCascade = { v: 1 };
      localStorage.setItem('cynario_settings', JSON.stringify(settings));
    });
    preview = await openPreview(run.page, 'solo');
    compare(`solo app colors ${appearance}`, run.looks, await printedLooks(preview));
    for (const theme of SHOTS)
      await stack(
        context,
        `app-colors-${appearance}-${theme}`,
        run.shots.get(theme)!,
        await stageShot(preview, theme)
      );
    await preview.getByRole('button', { name: 'Close preview' }).click();
  }

  // Presented: measure the participant window.
  context = await fresh();
  const presenter = await context.newPage();
  await seed(presenter, 'dark', false);
  await presenter.goto(`${harness.baseUrl}/presenter?id=${id}`);
  const participantOpened = context.waitForEvent('page', { timeout: 90_000 });
  await presenter
    .getByRole('button', { name: /Start presentation and open participant/ })
    .click({ timeout: 90_000 });
  const participant = await participantOpened;
  await participant.setViewportSize(DESKTOP);
  await presenter.getByRole('button', { name: 'Open the first deck', exact: true }).first().click();
  const presented: Look[] = [];
  const presentedShots = new Map<Theme, Buffer>();
  for (const [i, theme] of THEMES.entries()) {
    await participant.locator('iframe.slides-frame:visible').first().waitFor({ timeout: 30_000 });
    await participant.waitForTimeout(900);
    const { look, shot } = await playerLook(participant, theme);
    presented.push(look);
    presentedShots.set(theme, shot);
    const next = i + 1 < THEMES.length ? `Next deck ${i + 2}` : 'Finish the drill';
    await presenter.getByRole('button', { name: next, exact: true }).first().click();
    await presenter.waitForTimeout(600);
  }
  await presenter.getByRole('link', { name: 'Review this run' }).waitFor({ timeout: 30_000 });
  const review = await context.newPage();
  preview = await openPreview(review, 'presented');
  compare('presented deck colors', presented, await printedLooks(preview));
  for (const theme of SHOTS)
    await stack(
      context,
      `presented-${theme}`,
      presentedShots.get(theme)!,
      await stageShot(preview, theme)
    );

  check(errors.length === 0, `page errors: ${errors.join('; ')}`);
  if (drift.length) {
    console.log(`slide print parity: ${drift.length} differences`);
    for (const line of drift) console.log(`  ${line}`);
    if (!captureOnly) assert.fail('printed slides drift from the player');
  } else console.log('slide print parity: every theme matches in every pass');
} finally {
  await browser.close();
  await harness.stop();
}
