// Run from the project root: bun scripts/slides-app-colors-e2e.ts [label]
// Plays a fictional Slides deck in every slide theme under every Appearance with
// "Use app colors" and records what the slide frame actually paints.
// Screenshots go to /tmp/cynario-rich-content/app-colors/<label>/.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const label = process.argv[2] ?? 'after';
const strict = label !== 'before';
const dir = join('/tmp/cynario-rich-content/app-colors', label);
await mkdir(dir, { recursive: true });

const THEMES = ['briefing-v1', 'black', 'white', 'simple', 'night', 'league'] as const;
const APPEARANCES = ['Soft light', 'Light', 'Dusk', 'Dark', 'High contrast'] as const;
const SVG_FILL = 'rgb(214, 69, 65)';

const deck = (theme: string) => `---
theme: ${theme}
---
## Harbor Lane drill: first hour

<p>The <mark>night shift</mark> at the fictional Harbor Lane depot sees a <em>locked</em> share and an <strong>unknown</strong> login. <a href="https://example.org/runbook">Open the runbook</a></p>

<table><thead><tr><th>Time</th><th>Signal</th></tr></thead><tbody><tr><td>02:10</td><td>Share renamed</td></tr><tr><td>02:14</td><td>Backup job paused</td></tr></tbody></table>

\`\`\`text
isolate host DEPOT-07
notify duty lead
\`\`\`

---

### Map and next moves

<svg viewBox="0 0 220 80" width="220" height="80" role="img" aria-label="Two linked systems"><rect x="4" y="10" width="80" height="50" fill="#d64541" stroke="#1d3557" stroke-width="3"/><line x1="84" y1="35" x2="136" y2="35" stroke="#2a9d8f" stroke-width="4"/><circle cx="170" cy="35" r="28" fill="#f4a261" stroke="#264653" stroke-width="3"/></svg>

<ul data-build><li>Call the duty lead</li><li>Pull the depot offline</li></ul>

Inline \`DEPOT-07\` stays in the log.
`;

const choice = (id: string, text: string) => ({ id, type: 'button', label: text, order: 0 });
const fixtures = THEMES.map((theme) => ({
  id: `app-colors-${theme}`,
  version: '3',
  startNodeId: 'deck',
  meta: {
    title: `Harbor Lane drill (${theme})`,
    created: '2026-11-30T00:00:00Z',
    modified: '2026-11-30T00:00:00Z',
  },
  nodes: [
    {
      id: 'deck',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Briefing',
        sceneMode: 'slides',
        content: deck(theme),
        outputs: [choice('done', 'Finish')],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 200, y: 0 },
      data: { title: 'Done', content: 'Drill complete.', outputs: [] },
    },
  ],
  edges: [{ id: 'e', source: 'deck', sourceHandle: 'done', target: 'end' }],
}));

const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const address = probe.address();
assert.ok(address && typeof address !== 'string');
const port = address.port;
await new Promise<void>((r) => probe.close(() => r()));
const origin = process.env.PLAYER_SMOKE_URL ?? `http://127.0.0.1:${port}`;
const harness = createDevServerHarness({ port, externalUrl: origin });
const server = process.env.PLAYER_SMOKE_URL
  ? undefined
  : spawn(
      'node',
      ['node_modules/astro/astro.js', 'dev', '--host', '127.0.0.1', '--port', String(port)],
      { env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, stdio: 'ignore' }
    );
const closed = server && once(server, 'exit');
const failures: string[] = [];
const errors: string[] = [];
const results: Record<string, unknown>[] = [];
let browser: Browser | undefined;

async function view(p: Page) {
  await p.getByRole('button', { name: 'View', exact: true }).click();
  const panel = p.getByRole('dialog', { name: 'View', exact: true });
  await panel.waitFor();
  return panel;
}
async function pick(p: Page, group: string, option: string) {
  const panel = await view(p);
  const swatch = group === 'Appearance';
  await panel
    .getByRole(swatch ? 'radiogroup' : 'group', { name: group, exact: true })
    .getByRole(swatch ? 'radio' : 'button', { name: option, exact: true })
    .click();
  await p.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
}
async function step(p: Page, name: string) {
  await p.getByRole('button', { name, exact: true }).click();
}
async function settle(p: Page) {
  await p.evaluate(async () => {
    document.getElementById('__pkbar')?.style.setProperty('display', 'none');
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
  });
  await p.waitForTimeout(250);
}
async function measure(p: Page, slide: FrameLocator) {
  const host = await p.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const rgb = (name: string) =>
      `rgb(${root.getPropertyValue(name).trim().split(/\s+/).join(', ')})`;
    const frames = [...document.querySelectorAll('iframe[data-host-controlled]')];
    const shown = frames.find((f) => getComputedStyle(f).opacity !== '0') ?? frames.at(-1);
    let paint = 'none';
    for (let el: Element | null = shown ?? null; el; el = el.parentElement) {
      const bg = getComputedStyle(el).backgroundColor;
      if (bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
        paint = bg;
        break;
      }
    }
    return {
      canvas: rgb('--canvas'),
      fg: rgb('--fg'),
      theme: document.documentElement.dataset.appTheme,
      behindSlide: paint,
    };
  });
  const frame = await slide.locator('html').evaluate((html) => {
    const css = (sel: string, prop: string) => {
      const el = html.querySelector(sel);
      return el ? getComputedStyle(el).getPropertyValue(prop) : null;
    };
    return {
      room: html.dataset.cynarioRoom ?? null,
      background: css('.reveal', 'background-color'),
      text: css('[data-slide-content] p, [data-slide-content] li', 'color'),
      heading: css('[data-slide-content] :is(h2,h3)', 'color'),
      link: css('[data-slide-content] a', 'color'),
      cell: css('[data-slide-content] td', 'color'),
      code: css('[data-slide-content] pre code', 'color'),
      svgFill: css('[data-slide-content] svg rect', 'fill'),
    };
  });
  return { host, frame };
}

try {
  await harness.start();
  browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: 'block',
  });
  await ctx.route('**/*', (r) => {
    const u = new URL(r.request().url());
    return u.origin === origin || !['http:', 'https:'].includes(u.protocol)
      ? r.continue()
      : r.abort();
  });
  ctx.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)));
  await ctx.addInitScript(
    ({ fixtures, origin }) => {
      if (location.origin !== origin || window !== top) return;
      if (localStorage.getItem('app-colors-seeded')) return;
      localStorage.setItem('app-colors-seeded', '1');
      for (const f of fixtures) localStorage.setItem(`cynario_scenario_${f.id}`, JSON.stringify(f));
      localStorage.setItem('cynario_scenario_index', JSON.stringify(fixtures.map((f) => f.id)));
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({
          seenTours: { 'builder-first-run': 999 },
          participantComfort: { v: 1, enabled: true, slideColors: 'app' },
        })
      );
    },
    { fixtures, origin }
  );
  const p = await ctx.newPage();
  for (const fixture of fixtures) {
    const theme = fixture.id.replace('app-colors-', '');
    await p.goto(`${origin}/player?id=${fixture.id}`, { waitUntil: 'networkidle' });
    const slide = p.locator('iframe[data-host-controlled]').last().contentFrame();
    await slide.getByRole('heading', { name: 'Harbor Lane drill: first hour' }).waitFor();
    const panel = await view(p);
    const offered = await panel.getByRole('group', { name: 'Slide colors', exact: true }).count();
    await p.keyboard.press('Escape');
    if (strict && !offered) failures.push(`${theme}: Slide colors is not offered`);
    for (const appearance of APPEARANCES) {
      await pick(p, 'Appearance', appearance);
      for (const [index, heading] of [
        'Harbor Lane drill: first hour',
        'Map and next moves',
      ].entries()) {
        if (index === 1) await step(p, 'Next slide');
        const live = p.locator('iframe[data-host-controlled]').last().contentFrame();
        await live.getByRole('heading', { name: heading }).waitFor();
        await settle(p);
        const m = await measure(p, live);
        const name = `${theme}--${appearance.toLowerCase().replace(/\s+/g, '-')}--${index + 1}.png`;
        await p.screenshot({ path: join(dir, name), animations: 'disabled' });
        results.push({ theme, appearance, slide: index + 1, ...m, screenshot: name });
        if (!strict) continue;
        const tag = `${theme} ${appearance} slide ${index + 1}`;
        if (m.frame.room !== m.host.theme) failures.push(`${tag}: frame room ${m.frame.room}`);
        if (m.frame.background !== 'rgba(0, 0, 0, 0)')
          failures.push(`${tag}: slide paints its own background ${m.frame.background}`);
        if (m.host.behindSlide !== m.host.canvas)
          failures.push(`${tag}: page behind slide ${m.host.behindSlide} != app ${m.host.canvas}`);
        for (const key of ['text', 'heading', 'cell'] as const)
          if (m.frame[key] && m.frame[key] !== m.host.fg)
            failures.push(`${tag}: ${key} ${m.frame[key]} != app ${m.host.fg}`);
        if (m.frame.svgFill && m.frame.svgFill !== SVG_FILL)
          failures.push(`${tag}: SVG fill changed to ${m.frame.svgFill}`);
      }
      await step(p, 'Previous slide');
    }
  }
  await writeFile(join(dir, 'measurements.json'), JSON.stringify(results, null, 2));
  console.log(`${results.length} shots in ${dir}`);
} finally {
  await browser?.close();
  server?.kill('SIGTERM');
  await closed;
}
if (errors.length) console.log('page errors', errors);
if (failures.length) {
  console.log(failures.join('\n'));
  process.exitCode = 1;
} else console.log(strict ? 'PASS app colors' : 'recorded baseline');
