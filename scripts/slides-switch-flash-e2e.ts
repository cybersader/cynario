// Spawns its own dev server: bun scripts/slides-switch-flash-e2e.ts
// Or against a running local server: bun scripts/slides-switch-flash-e2e.ts http://127.0.0.1:4321
// Guards the ordinary Player slide switch: every screencast frame painted between a
// Next press and the settled next slide must look like either the previous slide or
// the next one. A blank or background-coloured frame in between is the reported flash.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import tabletop from '../src/lib/publicTabletopScenario.json';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const PORT = 4425;
const harness = createDevServerHarness({ port: PORT, externalUrl: process.argv[2] });
const origin = new URL(harness.baseUrl).origin;
assert.ok(['localhost', '127.0.0.1'].includes(new URL(origin).hostname));
const SWITCHES = 4;
/** Share of slide pixels allowed to match neither neighbour (antialiasing and JPEG noise). */
const MAX_FOREIGN_SHARE = 0.03;
await harness.start();
const browser = await chromium.launch();
const errors: string[] = [];
const analyzer = await (await browser.newContext()).newPage();

const deck = (theme: string) =>
  `---\ntheme: ${theme}\n---\n\n` +
  Array.from(
    { length: SWITCHES + 1 },
    (_, i) => `# Slide ${i + 1}\n\nPoint ${i + 1} for the team.\n\n- First item\n- Second item`
  ).join('\n\n---\n\n');

async function open(appTheme: 'light' | 'dark', content: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const scenario = structuredClone(tabletop);
  scenario.nodes.find((n) => n.id === 'normal_operations')!.data.content = content;
  await context.addInitScript(
    ({ scenario, origin, appTheme }) => {
      if (window !== window.top || location.origin !== origin) return;
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
      localStorage.setItem('cynario_theme', appTheme);
    },
    { scenario, origin, appTheme }
  );
  const p = await context.newPage();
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
  await p.frameLocator('iframe[data-host-controlled]').locator('.reveal.ready').waitFor();
  await p.waitForTimeout(600);
  return p;
}

/** Per frame: share of clipped pixels far from both the before and after frames. */
function foreignShares(before: string, frames: string[], after: string, clip: number[]) {
  return analyzer.evaluate(
    async ({ before, frames, after, clip }) => {
      const [x, y, w, h] = clip;
      const pixels = async (data: string) => {
        const image = new Image();
        await new Promise((resolve) => {
          image.onload = resolve;
          image.src = `data:image/jpeg;base64,${data}`;
        });
        const canvas = new OffscreenCanvas(w, h);
        const g = canvas.getContext('2d')!;
        g.drawImage(image, x, y, w, h, 0, 0, w, h);
        return g.getImageData(0, 0, w, h).data;
      };
      const a = await pixels(before);
      const b = await pixels(after);
      const shares: number[] = [];
      for (const frame of frames) {
        const d = await pixels(frame);
        let foreign = 0;
        for (let i = 0; i < d.length; i += 4) {
          const da =
            Math.abs(d[i] - a[i]) + Math.abs(d[i + 1] - a[i + 1]) + Math.abs(d[i + 2] - a[i + 2]);
          const db =
            Math.abs(d[i] - b[i]) + Math.abs(d[i + 1] - b[i + 1]) + Math.abs(d[i + 2] - b[i + 2]);
          if (Math.min(da, db) > 90) foreign++;
        }
        shares.push(foreign / (d.length / 4));
      }
      return shares;
    },
    { before, frames, after, clip }
  );
}

async function check(label: string, p: Page) {
  const cdp = await p.context().newCDPSession(p);
  const box = (await p.locator('iframe[data-host-controlled]').boundingBox())!;
  const clip = [box.x, box.y, box.width, box.height].map(Math.round);
  const shots: string[] = [];
  cdp.on('Page.screencastFrame', (f) => {
    shots.push(f.data);
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, everyNthFrame: 1 });
  await p.waitForTimeout(300);
  const next = p.getByRole('button', { name: 'Next slide', exact: true });
  for (let i = 0; i < SWITCHES; i++) {
    const start = shots.length;
    const before = shots[start - 1];
    assert.ok(before, `${label}: no frame before switch ${i + 1}`);
    await next.click();
    await p
      .frameLocator('iframe[data-host-controlled]')
      .getByRole('heading', { name: `Slide ${i + 2}`, exact: true })
      .waitFor();
    await p.waitForTimeout(700);
    const frames = shots.slice(start);
    const shares = await foreignShares(before, frames, shots[shots.length - 1], clip);
    const worst = Math.max(0, ...shares);
    console.log(
      `${label} switch ${i + 1}: ${frames.length} frames, worst foreign ${worst.toFixed(3)}`
    );
    assert.ok(
      worst <= MAX_FOREIGN_SHARE,
      `${label} switch ${i + 1}: a frame matched neither slide (${shares.map((s) => s.toFixed(3)).join(' ')})`
    );
    // The outgoing frame is gone once settled; only one visible slide document remains.
    assert.equal(await p.locator('iframe[data-host-controlled]').count(), 1);
    assert.equal(await p.locator('iframe[data-slide-frame-pending]').count(), 0);
  }
  await cdp.send('Page.stopScreencast');
}

try {
  for (const [label, appTheme, theme] of [
    ['briefing / light app', 'light', 'briefing-v1'],
    ['stock black / dark app', 'dark', 'black'],
    ['stock white / light app', 'light', 'white'],
  ] as const) {
    const p = await open(appTheme, deck(theme));
    await check(label, p);
    await p.context().close();
  }
  assert.deepEqual(errors, []);
  console.log('slides switch flash: ok');
} finally {
  await browser.close();
  harness.stop();
}
