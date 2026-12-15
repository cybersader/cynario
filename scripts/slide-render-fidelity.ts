// Browser gate: printed slides in the run PDF preview match the player's slides.
// Plays a synthetic dark deck (inline SVG banner and diagram, an image, a table) solo and through
// the Presenter, then opens the run PDF preview and checks that every slide frame draws its SVG,
// never prints SVG or HTML source as text, carries no provenance wording inside the frame, uses
// the deck's own theme, and follows the player's View "Use app colors" choice.
// Synthetic data only.
//
// Run: bun scripts/slide-render-fidelity.ts
// SLIDE_FIDELITY_OUT=<dir> keeps phone-readable PNGs (player above, PDF below).
// SLIDE_FIDELITY_URL=<loopback url> uses an existing server; SLIDE_FIDELITY_CAPTURE_ONLY=1 skips
// the assertions (for capturing "before" images from an older build).
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type BrowserContext, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario';

const id = 'harbor-lights-night-drill';
const BANNER = `<svg width="100%" viewBox="0 0 1000 48" role="img" aria-label="BEFORE WE START: " xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="1000" height="48" rx="10" fill="#2a6f97" opacity="0.35"/><text x="24" y="32" font-size="22" font-weight="700" letter-spacing="3" fill="currentColor">BEFORE WE START: HARBOR-SIGNAL-27</text></svg>`;
const DIAGRAM = `<svg class="flow" viewBox="0 0 960 300" role="img" aria-label="Escalation path" xmlns="http://www.w3.org/2000/svg">
  <rect x="20" y="90" width="250" height="120" rx="14" fill="#ffffff" stroke="#7fb3d5" stroke-width="4"/>
  <text x="145" y="158" text-anchor="middle" font-size="30" fill="#14324a" style="font-weight:700">Dock guard</text>
  <line x1="270" y1="150" x2="355" y2="150" stroke="currentColor" stroke-width="6"/>
  <rect x="355" y="90" width="250" height="120" rx="14" fill="#ffffff" stroke="#7fb3d5" stroke-width="4"/>
  <text x="480" y="158" text-anchor="middle" font-size="30" fill="#14324a">Shift lead</text>
  <line x1="605" y1="150" x2="690" y2="150" stroke="currentColor" stroke-width="6"/>
  <rect x="690" y="90" width="250" height="120" rx="14" fill="#f2b134"/>
  <text x="815" y="158" text-anchor="middle" font-size="30" fill="#1b1b1b" letter-spacing="1">PORT-DIAGRAM-88</text>
</svg>`;
// A 2 x 2 PNG: the player shows it; the preview's closed policy cannot load any image.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAJCAIAAAC0SDtlAAABAUlEQVR42g3LIbFFIRRA0R/nBSAAAQjAoI9mkAgUCoFktj6aIQABCEAAwvy7/Pr7BUzABlzABySQAiXQAiOggRXYgRO4gRf4+wlGsIITvCBCEorQhCGosIQtHOEKT74QMREbcREfkUiKlEiLjIhGVmRHTuRGXvxCxmRsxmV8RjIpUzItMzKaWZmdOZmbefkLFVOxFVfxFamkSqm0yqhoZVV25VRu5dUvdEzHdlzHd6STOqXTOqOjndXZndO5nde/AAYsOPAgkKBAgwEKCzYcuPD4gmIUqzjFK6IkpShNGYoqS9nKUa7y9AsTM7ETN/ETmaRJmbTJmOhkTfbkTO7kTf4ByozmoQMiMVIAAAAASUVORK5CYII=';
const DECK = `---
theme: night
---
${BANNER}

## Ground rules

- Speak up when a step is unclear
- Note every time you would call someone

---

## Who hears first

${DIAGRAM}

The guard calls the shift lead before anyone else.

---

## Harbor map and contacts

![Harbor map placeholder](${PNG})

| Role | Channel |
| --- | --- |
| Shift lead | Radio 2 |
| Harbor office | Desk phone |`;

const scenario: Scenario = {
  id,
  version: '3',
  startNodeId: 'start',
  meta: {
    title: 'Harbor Lights night drill',
    description: 'A fictional night shift drill at a small harbor.',
    created: '2026-12-01T09:00:00.000Z',
    modified: '2026-12-01T09:00:00.000Z',
  },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Night shift begins',
        content: 'The harbor office is quiet. A guard radios in about a light on pier 4.',
        sceneMode: 'decision',
        outputs: [{ id: 'brief', type: 'button', label: 'Open the briefing', order: 0 }],
      },
    },
    {
      id: 'deck',
      type: 'info',
      position: { x: 300, y: 0 },
      data: {
        title: 'Briefing deck',
        content: DECK,
        sceneMode: 'slides',
        outputs: [{ id: 'done', type: 'button', label: 'Finish the drill', order: 0 }],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 600, y: 0 },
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
    { id: 'e1', source: 'start', sourceHandle: 'brief', target: 'deck' },
    { id: 'e2', source: 'deck', sourceHandle: 'done', target: 'end' },
  ],
};

const captureOnly = process.env.SLIDE_FIDELITY_CAPTURE_ONLY === '1';
const out = process.env.SLIDE_FIDELITY_OUT;
if (out) mkdirSync(out, { recursive: true });
const externalUrl = process.env.SLIDE_FIDELITY_URL;
if (externalUrl) assert.ok(['localhost', '127.0.0.1'].includes(new URL(externalUrl).hostname));
const harness = createDevServerHarness({ port: 4533, externalUrl });
const DESKTOP = { width: 1280, height: 860 };
// Tall enough that the fitted preview page is large: element shots stay inside the window.
const REVIEW = { width: 1500, height: 2300 };
const check = (ok: boolean, message: string) => {
  if (captureOnly) {
    if (!ok) console.log(`(capture only) would fail: ${message}`);
  } else assert.ok(ok, message);
};
const SOURCE_TEXT =
  /<\/?(?:svg|rect|text|line|path|div|p|img)\b|viewBox=|xmlns=|letter-spacing=|stroke-width=|data:image\//i;
const PROVENANCE = /Authored reference|not a reconstruction|authored opening view/i;

async function seed(page: Page, appColors: boolean) {
  await page.goto(`${harness.baseUrl}/scenarios/`);
  await page.evaluate(
    ({ value, app }) => {
      localStorage.setItem(`cynario_scenario_${value.id}`, JSON.stringify(value));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([value.id]));
      localStorage.setItem('cynario_theme', 'dark');
      const settings = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
      settings.viewCascade = app ? { v: 1, slides: { slideColors: 'app' } } : { v: 1 };
      localStorage.setItem('cynario_settings', JSON.stringify(settings));
    },
    { value: scenario, app: appColors }
  );
}

/** One PNG per slide frame in the player, in order. */
async function playerSlides(page: Page): Promise<Buffer[]> {
  const shots: Buffer[] = [];
  for (let n = 1; n <= 3; n++) {
    const frame = page.locator('iframe.slides-frame:visible').first();
    await frame.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(900);
    shots.push(await frame.screenshot());
    if (n < 3) {
      await page.getByRole('button', { name: 'Next slide' }).first().click();
      await page.waitForTimeout(600);
    }
  }
  return shots;
}

async function playSolo(context: BrowserContext, appColors: boolean) {
  const page = await context.newPage();
  await seed(page, appColors);
  await page.goto(`${harness.baseUrl}/player?id=${id}`);
  await page.getByRole('button', { name: 'Open the briefing' }).click({ timeout: 60_000 });
  const shots = await playerSlides(page);
  await page.getByRole('button', { name: 'Finish the drill' }).click({ timeout: 30_000 });
  await page.locator('[data-solo-run-exports]').waitFor({ timeout: 30_000 });
  return { page, shots };
}

async function openPreview(page: Page, entry: 'solo' | 'presented', full: boolean) {
  await page.setViewportSize(REVIEW);
  await page.goto(`${harness.baseUrl}/scenarios/review?id=${id}`);
  await page.locator('[data-run-history-page]').waitFor({ timeout: 60_000 });
  await page.locator(`[data-run-history-entry="${entry}"] [data-run-history-review]`).click();
  await page.locator('[data-run-report]').first().waitFor({ timeout: 60_000 });
  if (full) {
    await page.locator('[data-run-audience-choice="full-facilitator"]').click();
    // Solo and presented reviews ask with their own confirmation dialogs.
    const ack = page.locator('[data-audit-acknowledge], [data-solo-acknowledge]').first();
    await ack.waitFor({ timeout: 30_000 });
    await ack.check();
    await page.locator('[data-audit-confirm], [data-solo-confirm-yes]').first().click();
    await page.locator('[data-run-report="full-facilitator"]').waitFor({ timeout: 60_000 });
  }
  await page.locator('.export-side [data-run-preview]').click();
  const preview = page.getByRole('dialog', { name: 'Print preview' });
  await preview.locator('[data-print]:enabled').waitFor({ timeout: 60_000 });
  return preview;
}

/** The slide frames printed by a layout, with what is drawn and printed inside each. */
async function frames(preview: Locator) {
  // The preview shows one scene or page at a time; printing lays out every sheet. Stub the
  // print sheet, read every frame, then end the print as the browser would.
  await preview.locator('iframe').evaluate((el) => {
    (el as HTMLIFrameElement).contentWindow!.print = () => {};
  });
  await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
  await preview.page().waitForTimeout(400);
  const result = await preview.locator('iframe').evaluate((el) => {
    const doc = (el as HTMLIFrameElement).contentDocument!;
    return [...doc.querySelectorAll<HTMLElement>('.stage')].map((stage) => {
      const svgs = [...stage.querySelectorAll('svg')].map((svg) => {
        const box = svg.getBoundingClientRect();
        return { w: box.width, h: box.height, shapes: svg.querySelectorAll('rect').length };
      });
      return {
        body: doc.body.innerText,
        text: stage.innerText,
        theme: stage.dataset.stageTheme ?? '',
        room: stage.dataset.room ?? '',
        background: getComputedStyle(stage).backgroundColor,
        color: getComputedStyle(stage.querySelector('.stage-surface') ?? stage).color,
        svgs,
      };
    });
  });
  await preview
    .locator('iframe')
    .evaluate((el) =>
      (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
    );
  await preview.locator('[data-print]:enabled').waitFor();
  return result;
}

async function stageShots(preview: Locator, count: number): Promise<Buffer[]> {
  const radio = preview.getByRole('radio', { name: 'One slide per page', exact: true });
  await radio.check();
  await preview.locator('[data-print]:enabled').waitFor();
  const frame = preview.frameLocator('iframe');
  const shots: Buffer[] = [];
  // Page 1 is the opening decision scene; slides follow.
  await preview.locator('[data-next]').click();
  for (let n = 0; n < count; n++) {
    const stage = frame.locator('.stage').first();
    await stage.waitFor();
    await stage.scrollIntoViewIfNeeded();
    shots.push(await stage.screenshot());
    if (n + 1 < count) await preview.locator('[data-next]').click();
  }
  return shots;
}

/** Player above, PDF below, one screen per image at a phone-readable width. */
async function stack(context: BrowserContext, name: string, top: Buffer, bottom: Buffer) {
  if (!out) return;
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

function assertFrames(
  label: string,
  list: Awaited<ReturnType<typeof frames>>,
  expectSvg: boolean,
  room: string
) {
  check(list.length >= 3, `${label}: expected slide frames, got ${list.length}`);
  for (const [i, f] of list.entries()) {
    check(!SOURCE_TEXT.test(f.text), `${label}: frame ${i + 1} prints source text: ${f.text}`);
    check(!PROVENANCE.test(f.text), `${label}: frame ${i + 1} has provenance inside: ${f.text}`);
  }
  const slides = list.filter((f) => f.theme === 'night');
  check(slides.length === 3, `${label}: three slides use the deck's night theme`);
  for (const f of slides) check(f.room === room, `${label}: app colors ${f.room} != ${room}`);
  if (expectSvg && slides.length >= 3) {
    const banner = slides[0].svgs[0];
    const diagram = slides[1].svgs[0];
    check(!!banner && banner.w > 200 && banner.h > 5, `${label}: banner SVG not drawn`);
    check(!!diagram && diagram.shapes === 3 && diagram.h > 40, `${label}: diagram not drawn`);
    check(slides[2].text.includes('Shift lead'), `${label}: table missing`);
  }
}

const errors: string[] = [];
await harness.start();
const browser = await chromium.launch();
try {
  // Each pass has its own browser profile, so its View settings and run history stand alone.
  const fresh = async () => {
    const context = await browser.newContext({ viewport: DESKTOP, acceptDownloads: true });
    context.setDefaultTimeout(30_000);
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === harness.baseUrl ? route.continue() : route.abort()
    );
    context.on('weberror', (error) => errors.push(error.error().message));
    return context;
  };
  let context = await fresh();

  // Solo, deck colors.
  const solo = await playSolo(context, false);
  let preview = await openPreview(solo.page, 'solo', true);
  const auditFrames = await frames(preview);
  assertFrames('solo slide colors (audit)', auditFrames, true, '');
  check(
    (auditFrames[0]?.body.match(/did not record which were seen/g) ?? []).length === 1,
    'solo: the scene line says once that these are authored views'
  );
  if (out) {
    await preview.locator('[data-next]').click();
    await preview.locator('[data-next]').click();
    const sheet = preview.frameLocator('iframe').locator('.sheet').first();
    writeFileSync(join(out, 'slide-audit-scene-note.png'), await sheet.screenshot());
  }
  const soloShots = await stageShots(preview, 3);
  assertFrames('solo slide colors (one per page)', await frames(preview), true, '');
  await stack(context, 'a-inline-svg-banner', solo.shots[0], soloShots[0]);
  await stack(context, 'a-inline-svg-diagram', solo.shots[1], soloShots[1]);
  await stack(context, 'c-dark-deck-style-option-off', solo.shots[2], soloShots[2]);
  await preview.getByRole('button', { name: 'Close preview' }).click();

  // Solo again with View "Use app colors" on, dark app Appearance.
  context = await fresh();
  const app = await playSolo(context, true);
  preview = await openPreview(app.page, 'solo', true);
  const appShots = await stageShots(preview, 3);
  const appFrames = await frames(preview);
  assertFrames('solo app colors', appFrames, true, 'dark');
  const night = auditFrames.find((f) => f.theme === 'night');
  const darkApp = appFrames.find((f) => f.theme === 'night');
  check(night?.background === 'rgb(17, 17, 17)', `night theme background ${night?.background}`);
  check(darkApp?.background === 'rgb(9, 9, 11)', `app canvas background ${darkApp?.background}`);
  check(darkApp?.color === 'rgb(250, 250, 250)', `app text color ${darkApp?.color}`);
  await stack(context, 'b-dark-deck-style-option-on', app.shots[0], appShots[0]);
  await stack(context, 'b-dark-deck-style-option-on-diagram', app.shots[1], appShots[1]);
  await preview.getByRole('button', { name: 'Close preview' }).click();

  // Presented run: recorded slides.
  context = await fresh();
  const presenter = await context.newPage();
  await seed(presenter, false);
  await presenter.goto(`${harness.baseUrl}/presenter?id=${id}`);
  await presenter
    .getByRole('button', { name: /Start presentation and open participant/ })
    .click({ timeout: 90_000 });
  await presenter.getByRole('button', { name: 'Open the briefing', exact: true }).first().click();
  await presenter.waitForTimeout(900);
  for (let i = 0; i < 2; i++) {
    await presenter.keyboard.press('ArrowRight');
    await presenter.waitForTimeout(700);
  }
  await presenter.getByRole('button', { name: 'Finish the drill', exact: true }).first().click();
  await presenter.getByRole('link', { name: 'Review this run' }).waitFor({ timeout: 30_000 });
  for (const full of [true, false]) {
    const review = await context.newPage();
    preview = await openPreview(review, 'presented', full);
    const list = await frames(preview);
    const label = full ? 'presented Full facilitator' : 'presented Observer-safe';
    // Observer-safe keeps the participant window's record: a slide it could not show is not drawn.
    assertFrames(label, list, full, '');
    const text = list[0]?.body ?? '';
    check(!SOURCE_TEXT.test(text), `${label}: page prints source text`);
    if (full) {
      check(
        /Some slides are drawn from the authored deck/.test(text),
        `${label}: the reference note is printed once per scene`
      );
      check(
        (text.match(/Some slides are drawn from the authored deck/g) ?? []).length === 1,
        `${label}: the reference note repeats`
      );
      if (out) {
        await preview.locator('[data-next]').click();
        await preview.locator('[data-next]').click();
        const sheet = preview.frameLocator('iframe').locator('.sheet').first();
        writeFileSync(
          join(out, 'slide-audit-presented-reference-note.png'),
          await sheet.screenshot()
        );
      }
    }
    await review.close();
  }
  check(errors.length === 0, `page errors: ${errors.join('; ')}`);
  console.log('slide render fidelity: solo and presented runs passed');
} finally {
  await browser.close();
  await harness.stop();
}
