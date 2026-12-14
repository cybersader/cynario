// Text size on designed slides: a slide with an inline SVG diagram, an unknown
// class and paragraphs (the kind that used to hide Text size) must grow its text
// at Large while the diagram keeps its size under Keep shape, and Fit all must
// still leave nothing to scroll. Default (no Text size) carries no attribute.
// Synthetic content only.
// Usage: bun scripts/slides-text-size-e2e.ts [out-dir]   (CYNARIO_BASE_URL reuses a server)
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const harness = createDevServerHarness({ port: 4434, externalUrl: process.env.CYNARIO_BASE_URL });
const ID = 'text-size-designed';
const now = '2026-11-30T00:00:00.000Z';

const diagram = [
  '<div class="custom-diagram">',
  '<svg viewBox="0 0 600 200" width="600" height="200" role="img" aria-label="Synthetic flow diagram">',
  '<rect x="10" y="40" width="160" height="120" rx="12" fill="#4a90d9" />',
  '<rect x="220" y="40" width="160" height="120" rx="12" fill="#d9a14a" />',
  '<rect x="430" y="40" width="160" height="120" rx="12" fill="#4ad98f" />',
  '<text x="40" y="108">Detect</text>',
  '<text x="250" y="108">Contain</text>',
  '<text x="460" y="108">Recover</text>',
  '</svg>',
  '</div>',
].join('');
const slide = (theme: string) =>
  [
    ...(theme === 'briefing-v1' ? ['---', 'theme: briefing-v1', '---', ''] : []),
    '## Response flow',
    '',
    diagram,
    '',
    'Each team owns one step.',
    '',
  ].join('\n');

function fixture(theme: string): Scenario {
  return {
    id: ID,
    version: '3',
    startNodeId: 'intro',
    meta: { title: 'Text size slides', created: now, modified: now },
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
          title: 'Designed slide',
          sceneMode: 'slides',
          content: slide(theme),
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
  return page
    .locator('iframe[data-runtime-slide-layout]')
    .first()
    .contentFrame()
    .locator('[data-slide-scroll]')
    .evaluate((el) => {
      const p = el.querySelector('p:not(:has(svg))') as HTMLElement | null;
      const svg = el.querySelector('svg')!;
      const label = svg.querySelector('text')!;
      const root = document.documentElement;
      return {
        viewText: root.getAttribute('data-view-text'),
        overflow: root.hasAttribute('data-slide-overflow'),
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        paragraphFont: p ? parseFloat(getComputedStyle(p).fontSize) : 0,
        // Layout size, independent of Reveal's whole-slide transform.
        svgHeight: Math.round(parseFloat(getComputedStyle(svg).height)),
        svgPainted: Math.round(svg.getBoundingClientRect().height),
        svgLabelFont: parseFloat(getComputedStyle(label).fontSize),
      };
    });
}

async function settle(page: Page) {
  let m = await metrics(page);
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(250);
    const next = await metrics(page);
    if (JSON.stringify(next) === JSON.stringify(m)) break;
    m = next;
  }
  return m;
}

await harness.start();
const browser = await chromium.launch();
const report: Record<string, unknown> = {};
const failures: string[] = [];
if (out) await mkdir(out, { recursive: true });
try {
  for (const theme of ['black', 'briefing-v1']) {
    const results: Record<string, Awaited<ReturnType<typeof metrics>>> = {};
    for (const [layout, textSize] of [
      ['fit', undefined],
      ['fit', 'large'],
      ['fit-all', undefined],
      ['fit-all', 'extra-large'],
    ] as const) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addInitScript(
        ({ scenario, slides }) => {
          try {
            localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
            localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
            localStorage.setItem(
              'cynario_settings',
              JSON.stringify({ participantComfort: { v: 1, enabled: true, slides } })
            );
          } catch {
            /* opaque document */
          }
        },
        { scenario: fixture(theme), slides: textSize ? { layout, textSize } : { layout } }
      );
      const page = await context.newPage();
      page.on('pageerror', (error) => failures.push(`${theme} ${layout}: ${error.message}`));
      await page.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
      await page.addStyleTag({ content: '#__pkbar{display:none!important}' });
      await page.getByRole('button', { name: 'Continue' }).first().click();
      const frame = page.locator('iframe[data-runtime-slide-layout]').first();
      await frame.waitFor({ state: 'visible' });
      await frame.contentFrame().locator('.reveal.ready').waitFor({ timeout: 30_000 });
      const name = `${theme}-${layout}-${textSize ?? 'default'}`;
      const m = await settle(page);
      results[name] = m;
      report[name] = m;
      assert.equal(m.viewText, textSize ?? null, `${name}: Text size attribute`);
      if (layout === 'fit-all') {
        assert.ok(!m.overflow, `${name}: no data-slide-overflow`);
        assert.ok(m.scrollHeight <= m.clientHeight + 1, `${name}: no inner scroll`);
      }
      if (out && textSize === 'large') {
        await page.screenshot({ path: join(out, `${name}.png`) });
        await page.getByRole('button', { name: 'View', exact: true }).click();
        const panel = page.locator('[data-runtime-display-panel]');
        await panel.getByRole('radio', { name: 'Slide scenes' }).waitFor();
        assert.equal(await panel.getByText('This slide uses its own text size.').count(), 0);
        await page.screenshot({ path: join(out, `${name}-view-menu.png`) });
      }
      await context.close();
    }
    const base = results[`${theme}-fit-default`];
    const large = results[`${theme}-fit-large`];
    assert.ok(
      large.paragraphFont > base.paragraphFont * 1.2,
      `${theme}: paragraph grows (${base.paragraphFont} -> ${large.paragraphFont})`
    );
    assert.equal(large.svgHeight, base.svgHeight, `${theme}: SVG layout height unchanged`);
    assert.ok(
      Math.abs(large.svgPainted - base.svgPainted) <= 1,
      `${theme}: SVG painted height unchanged (${base.svgPainted} -> ${large.svgPainted})`
    );
    assert.equal(large.svgLabelFont, base.svgLabelFont, `${theme}: diagram label size unchanged`);
  }
} finally {
  await browser.close();
  harness.stop();
}
console.log(JSON.stringify(report, null, 1));
assert.deepEqual(failures, []);
console.log('slides-text-size-e2e: ok');
