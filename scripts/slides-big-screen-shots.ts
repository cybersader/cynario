// Captures Slides at big-screen sizes in Keep shape and Fill page, and reports the
// frame geometry. Usage: bun scripts/slides-big-screen-shots.ts <out-dir> [label]
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2] ?? '/tmp/cynario-rich-content/big-screen';
const label = process.argv[3] ?? 'shot';
const harness = createDevServerHarness({
  port: 4431,
  externalUrl: process.env.CYNARIO_BASE_URL,
});
const ID = 'big-screen-slides';
const now = '2026-11-30T00:00:00.000Z';
const fixture: Scenario = {
  id: ID,
  version: '3',
  startNodeId: 'intro',
  meta: { title: 'Big screen slides', created: now, modified: now },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'intro',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Intro',
        content: 'Press continue to open the briefing slides.',
        outputs: [{ id: 'go', label: 'Continue' }],
      },
    },
    {
      id: 'deck',
      type: 'node',
      position: { x: 0, y: 200 },
      data: {
        title: 'Incident briefing',
        sceneMode: 'slides',
        content: [
          '# Ransomware drill',
          '',
          'Tabletop briefing for the response team',
          '',
          '- Detection at 02:14',
          '- File server encrypted',
          '- Backups last verified Friday',
          '',
          '---',
          '',
          '# Second slide',
        ].join('\n'),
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

await mkdir(out, { recursive: true });
await harness.start();
const browser = await chromium.launch();
const report: Record<string, unknown> = {};
try {
  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
    ...(process.env.SHOTS_4K ? [{ width: 3840, height: 2160 }] : []),
  ]) {
    for (const layout of ['fit', 'readable'] as const) {
      for (const room of [undefined, 'reading'] as const) {
        const context = await browser.newContext({ viewport });
        await context.addInitScript(
          ({ scenario, layout, room }) => {
            try {
              localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
              localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
              localStorage.setItem(
                'cynario_settings',
                JSON.stringify({
                  participantComfort: {
                    v: 1,
                    enabled: true,
                    slides: { layout },
                    ...(room ? { room } : {}),
                  },
                })
              );
            } catch {
              /* opaque document */
            }
          },
          { scenario: fixture, layout, room }
        );
        const page = await context.newPage();
        await page.goto(`${harness.baseUrl}/player?id=${ID}`, { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: '#__pkbar{display:none!important}' });
        await page.getByRole('button', { name: 'Continue' }).first().click();
        const frame = page.locator('iframe[data-runtime-slide-layout]').first();
        await frame.waitFor({ state: 'visible' });
        await frame.contentFrame().locator('.reveal.ready').waitFor({ timeout: 30_000 });
        await page.waitForTimeout(600);
        const box = await frame.boundingBox();
        const nav = await page.locator('[data-slides-navigation]').first().boundingBox();
        const name = `${label}-${viewport.width}x${viewport.height}-${layout === 'fit' ? 'keep-shape' : 'fill-page'}${room ? '-standard' : ''}`;
        report[name] = { frame: box, nav };
        await page.screenshot({ path: join(out, `${name}.png`) });
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  harness.stop();
}
console.log(JSON.stringify(report, null, 1));
