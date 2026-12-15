// Run against a local dev server: build-contained -- bun scripts/slides-touch-fit-e2e.ts http://127.0.0.1:4693
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import tabletop from '../src/lib/publicTabletopScenario.json';

const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:4693').origin;
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const browser = await chromium.launch();
const errors: string[] = [];
const metrics = async (page: Page) =>
  page
    .frameLocator('iframe[data-host-controlled]')
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const css = getComputedStyle(el);
      const content = el.firstElementChild!;
      return {
        frame: innerHeight,
        width: innerWidth,
        intrinsic: Math.ceil(
          content.getBoundingClientRect().height +
            parseFloat(css.paddingTop) +
            parseFloat(css.paddingBottom)
        ),
        read: el.clientHeight,
        full: el.scrollHeight,
        type: parseFloat(getComputedStyle(content).fontSize),
        fit: document.documentElement.hasAttribute('data-cynario-auto-fit'),
        cue: document.documentElement.hasAttribute('data-slide-overflow'),
        sandboxed: window.origin === 'null',
      };
    });
type Box = Awaited<ReturnType<typeof metrics>>;
// A replaced slide document detaches mid-read during a swap; read again next round.
const settledMetrics = (page: Page) => metrics(page).catch(() => undefined);
async function check(page: Page, label: string, ok: (value: Box) => boolean) {
  let last: Box | undefined;
  for (let i = 0; i < 80; i++) {
    last = await settledMetrics(page);
    if (last && ok(last)) {
      await page.waitForTimeout(150);
      const settled = await settledMetrics(page);
      if (JSON.stringify(settled) === JSON.stringify(last)) {
        console.log(`${label}: ${JSON.stringify(last)}`);
        return last;
      }
    }
    await page.waitForTimeout(50);
  }
  throw new Error(`${label}: ${JSON.stringify(last)}`);
}
const sparse = '# Handoff\n\nOne item for the next team.';
const dense =
  '# Long checklist\n\n' +
  Array.from({ length: 110 }, (_, i) => `- Confirm step ${i + 1} with the receiving team.`).join(
    '\n'
  );
const fixture = `---\ntheme: briefing-v1\n---\n\n${sparse}\n\n---\n\n${dense}\n\n---\n\n${sparse}`;
async function open(content?: string, hasTouch = true, waitForFitAsset?: Promise<void>) {
  const context = await browser.newContext({ hasTouch, viewport: { width: 768, height: 1024 } });
  const scenario = structuredClone(tabletop);
  if (content) scenario.nodes.find((n) => n.id === 'normal_operations')!.data.content = content;
  await context.addInitScript(
    ({ scenario, origin }) => {
      if (window !== window.top || location.origin !== origin) return;
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    },
    { scenario, origin }
  );
  const p = await context.newPage();
  if (waitForFitAsset)
    await p.route('**/slides-frame-fit-*.js', async (route) => {
      await waitForFitAsset;
      await route.continue();
    });
  p.on('pageerror', (error) => errors.push(error.message));
  await p.goto(`${origin}/player?launch=1&id=${scenario.id}&origin=marketplace&added=1`);
  for (const name of [
    /^Technical: investigation/,
    /^Mid-sized: blended/,
    /^Core: complete/,
    /^Facilitated group:/,
    /^Begin this exercise$/,
  ])
    await p.getByRole('button', { name }).click();
  if (!waitForFitAsset)
    await p.frameLocator('iframe[data-host-controlled]').locator('.reveal.ready').waitFor();
  return p;
}
const frame = (p: Page) => p.frameLocator('iframe[data-host-controlled]');
const next = (p: Page) => p.getByRole('button', { name: 'Next slide', exact: true }).click();
const short = (b: Box) => b.fit && b.sandboxed && !b.cue && b.frame === Math.max(120, b.intrinsic);
const long = (b: Box) => b.fit && b.sandboxed && b.cue && b.full > b.read && b.frame < b.intrinsic;
try {
  const real = await open();
  // The Marketplace "Saved to My scenarios" notice is a row under the title bar on touch
  // screens: it must never cover the slide (it auto-dismisses, so check it first).
  const overlap = await real.evaluate(() => {
    const notice = document.querySelector('[data-marketplace-add-complete]');
    const frame = document.querySelector('iframe[data-host-controlled]');
    if (!notice || !frame) return 'missing';
    return notice.getBoundingClientRect().bottom <= frame.getBoundingClientRect().top
      ? 'clear'
      : 'overlaps';
  });
  assert.equal(overlap, 'clear', 'Saved notice must not cover the slide on touch screens');
  await check(real, 'First-party tabletop: Friday handoff / tablet', short);
  await real.setViewportSize({ width: 390, height: 844 });
  await check(
    real,
    'First-party tabletop: Friday handoff / phone',
    (b) => b.width < 390 && short(b)
  );
  await next(real);
  await real.setViewportSize({ width: 375, height: 667 });
  await check(real, 'First-party tabletop: technology / compact phone', (b) => long(b));
  await real.context().close();

  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const p = await open(fixture, true, blocked);
  await check(
    p,
    'Supplemental delayed geometry runtime / provisional',
    (b) => b.fit && b.frame === Math.ceil((b.width * 9) / 16)
  );
  release();
  const initial = await check(p, 'Supplemental short / tablet', short);
  const originalToken = await frame(p)
    .locator('script[data-slide-fit]')
    .getAttribute('data-slide-fit');
  await next(p);
  const denseBox = await check(p, 'Supplemental long / tablet', long);
  assert.ok(denseBox.frame > initial.frame + 100);
  assert.equal(initial.type, denseBox.type);
  await frame(p)
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
  assert.ok(
    await frame(p)
      .locator('[data-slide-scroll]')
      .evaluate((el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1)
  );
  await p.setViewportSize({ width: 844, height: 390 });
  const rotated = await check(
    p,
    'Supplemental long / landscape',
    (b) => long(b) && b.frame < denseBox.frame && b.width > denseBox.width
  );
  assert.ok(rotated.type >= denseBox.type);
  await p.setViewportSize({ width: 768, height: 1024 });
  await check(p, 'Supplemental long / rotated back', (b) => long(b) && b.frame === denseBox.frame);
  await next(p);
  const final = await check(p, 'Supplemental sparse last slide / exits', short);
  assert.equal(final.frame, initial.frame);
  assert.ok(
    await p
      .getByRole('button', { name: 'Read the first detection and customer reports' })
      .isVisible()
  );
  // Negative reports from the actual source: previous document token, extra
  // fields, invalid dimensions. None may inflate the sparse final slide.
  await frame(p)
    .locator('script[data-slide-fit]')
    .evaluate((script, stale) => {
      const token = (script as HTMLScriptElement).dataset.slideFit;
      if (stale === token) throw new Error('document capability reused');
      const valid = { type: 'cynario:slide-height', height: 500, token };
      for (const bad of [
        { ...valid, token: stale },
        { ...valid, other: true },
        ...[0, -1, 2.5, Infinity, NaN, 32769].map((height) => ({ ...valid, height })),
      ])
        parent.postMessage(bad, '*');
    }, originalToken);
  await p.waitForTimeout(150);
  assert.equal((await metrics(p)).frame, final.frame);
  for (const [size, scale] of [
    ['Large', 1.3],
    ['Extra large', 1.6],
  ] as const) {
    await p.getByRole('button', { name: 'View', exact: true }).click();
    const dialog = p.getByRole('dialog', { name: 'View', exact: true });
    await dialog.getByRole('button', { name: size, exact: true }).first().click();
    await p.keyboard.press('Escape');
    await check(
      p,
      `Supplemental sparse last / ${size}`,
      (b) => short(b) && Math.abs(b.type - initial.type * scale) < 0.05
    );
  }
  // Simulate late font/layout availability in an otherwise fully local
  // briefing. Restricted media is not a compatible measurement fixture.
  const beforeHidden = await metrics(p);
  await frame(p)
    .locator('[data-slide-content]')
    .evaluate((el) => {
      (el as HTMLElement).style.display = 'none';
    });
  await p.waitForTimeout(100);
  assert.equal(
    (await metrics(p)).frame,
    beforeHidden.frame,
    'zero-sized content must not collapse a previously measured frame'
  );
  await frame(p)
    .locator('[data-slide-content]')
    .evaluate(
      async (el, bytes) => {
        const font = new FontFace('test-late-font', new Uint8Array(bytes));
        await font.load();
        document.fonts.add(font);
        (el as HTMLElement).style.fontFamily = 'test-late-font';
        (el as HTMLElement).style.display = 'flow-root';
        (el as HTMLElement).style.paddingBottom = '92px';
      },
      Array.from(readFileSync('public/fonts/jetbrains-mono-latin.woff2'))
    );
  const changed = await check(
    p,
    'Supplemental late font / content resize',
    (b) => short(b) && b.frame > final.frame + 80
  );
  const writes = await p.locator('iframe[data-host-controlled]').evaluate(async (el) => {
    let writes = 0,
      reports = 0;
    const count = (event: MessageEvent) => {
      if (event.data?.type === 'cynario:slide-height') reports++;
    };
    window.addEventListener('message', count);
    const observer = new MutationObserver((records) => {
      writes += records.length;
    });
    observer.observe(el, { attributes: true, attributeFilter: ['style'] });
    for (let i = 0; i < 12; i++) {
      window.dispatchEvent(new Event('resize'));
      await new Promise(requestAnimationFrame);
    }
    observer.disconnect();
    window.removeEventListener('message', count);
    return { writes, reports };
  });
  assert.deepEqual(writes, { writes: 0, reports: 0 });
  assert.equal((await metrics(p)).frame, changed.frame);
  // A new document may share the old WindowProxy and opaque origin. Even
  // handing it the prior capability from the test harness must not revive it.
  const lastToken = await frame(p).locator('script[data-slide-fit]').getAttribute('data-slide-fit');
  const hostFrame = p.locator('iframe[data-host-controlled]');
  await hostFrame.evaluate(
    (el: HTMLIFrameElement) =>
      new Promise<void>((resolve) => {
        el.addEventListener('load', () => resolve(), { once: true });
        el.srcdoc = '<!doctype html><title>Replacement document fixture</title>';
      })
  );
  await p.waitForTimeout(100);
  const afterNavigation = (await hostFrame.boundingBox())!.height;
  await frame(p)
    .locator('html')
    .evaluate(
      (_, token) => parent.postMessage({ type: 'cynario:slide-height', token, height: 320 }, '*'),
      lastToken
    );
  await p.waitForTimeout(150);
  assert.notEqual(afterNavigation, 320);
  assert.equal((await hostFrame.boundingBox())!.height, afterNavigation);
  await p.context().close();
  for (const [title, source, touch] of [
    ['fine pointer', fixture, false],
    ['stock', fixture.replace('briefing-v1', 'white'), true],
    [
      'media',
      fixture.replace(
        sparse,
        '![Map](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)'
      ),
      true,
    ],
  ] as const) {
    const page = await open(source, touch);
    await check(
      page,
      `Supplemental protected geometry / ${title}`,
      (b) => !b.fit && Math.abs(b.width / b.frame - 16 / 9) < 0.02
    );
    assert.equal(await frame(page).locator('script[data-slide-fit]').count(), 0);
    await page.context().close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
