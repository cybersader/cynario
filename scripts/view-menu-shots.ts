// Screenshots of the Player View menu for design review. Opens View on a Decision
// scene and on a slide that ends in choices, at 1366x768 and on iPhone 15, and
// saves the whole menu (unrolled so every section shows) plus the screen as seen.
// With --full it adds dark mode and each "Set for" level with an override marker.
// Works on builds before and after the View settings cascade. Synthetic content only.
// Usage: CYNARIO_BASE_URL=http://localhost:4321 bun scripts/view-menu-shots.ts <out-dir> [--full]
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, devices, type BrowserContextOptions, type Locator, type Page } from 'playwright';
import type { Scenario } from '../src/types/scenario.ts';

const out = process.argv[2];
const full = process.argv.includes('--full');
const base = process.env.CYNARIO_BASE_URL ?? 'http://localhost:4321';
if (!out) throw new Error('usage: bun scripts/view-menu-shots.ts <out-dir> [--full]');
const ID = 'view-menu-shots';
const now = '2026-12-01T00:00:00.000Z';

const scenario = {
  id: ID,
  version: '3',
  startNodeId: 'brief',
  meta: { title: 'View menu', created: now, modified: now },
  settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'brief',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Briefing',
        sceneMode: 'decision',
        content: 'The help desk reports locked files on the shared drive.',
        outputs: [{ id: 'go', label: 'Open the slide' }],
      },
    },
    {
      id: 'slide',
      type: 'node',
      position: { x: 0, y: 0 },
      data: {
        title: 'Status slide',
        sceneMode: 'slides',
        content: '## Status at 09:00\n\n- Backups finished at 02:00.\n- Legal wants an update.',
        outputs: [
          { id: 'c1', label: 'Isolate the server' },
          { id: 'c2', label: 'Call the lead' },
        ],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 0, y: 0 },
      data: { title: 'Debrief', sceneMode: 'decision', content: 'Done.' },
    },
  ],
  edges: [
    { id: 'e0', source: 'brief', target: 'slide', sourceHandle: 'go' },
    { id: 'e1', source: 'slide', target: 'end', sourceHandle: 'c1' },
    { id: 'e2', source: 'slide', target: 'end', sourceHandle: 'c2' },
  ],
} as unknown as Scenario;

const profiles: [string, BrowserContextOptions][] = [
  ['desktop', { viewport: { width: 1366, height: 768 } }],
  ['iphone', devices['iPhone 15']],
];

async function openView(p: Page) {
  await p.getByRole('button', { name: 'View', exact: true }).click();
  const panel = p.getByRole('dialog', { name: 'View', exact: true });
  await panel.waitFor();
  await p.waitForTimeout(250);
  return panel;
}

/** Screen as seen, then the whole menu with its scroll limit lifted. */
async function capture(p: Page, panel: Locator, name: string) {
  await p.screenshot({ path: join(out, `${name}-screen.png`) });
  await p.evaluate(() => ((window as unknown as { __shot?: boolean }).__shot = true));
  await panel.evaluate((el: HTMLElement) => {
    el.dataset.shotStyle = el.getAttribute('style') ?? '';
    el.style.maxHeight = 'none';
    el.style.top = '8px';
    el.style.bottom = 'auto';
  });
  await p.waitForTimeout(100);
  const box = (await panel.boundingBox())!;
  const vp = p.viewportSize()!;
  if (box.y + box.height > vp.height)
    await p.setViewportSize({ width: vp.width, height: Math.ceil(box.y + box.height + 16) });
  await panel.screenshot({ path: join(out, `${name}-menu.png`) });
  await p.setViewportSize(vp);
  await panel.evaluate((el: HTMLElement) => el.setAttribute('style', el.dataset.shotStyle ?? ''));
  await p.waitForTimeout(150);
  await p.evaluate(() => ((window as unknown as { __shot?: boolean }).__shot = false));
}

async function levelRadio(panel: Locator, name: string) {
  const radio = panel.getByRole('radio', { name, exact: true });
  if (await radio.count()) await radio.click();
  else await panel.getByRole('button', { name, exact: true }).first().click();
  await panel.page().waitForTimeout(150);
}

const browser = await chromium.launch();
await mkdir(out, { recursive: true });
const schemes: ('light' | 'dark')[] = full ? ['light', 'dark'] : ['light'];
try {
  for (const [profile, options] of profiles) {
    for (const scheme of schemes) {
      const tag = `${profile}${full ? `-${scheme}` : ''}`;
      const context = await browser.newContext({ ...options, colorScheme: scheme });
      const p = await context.newPage();
      await p.addInitScript(
        ({ scenario, scheme }) => {
          // Growing the viewport for a full-menu shot must not dismiss View.
          for (const type of ['resize', 'scroll'])
            window.addEventListener(
              type,
              (e) =>
                (window as unknown as { __shot?: boolean }).__shot && e.stopImmediatePropagation(),
              true
            );
          localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
          localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
          if (!sessionStorage.getItem('shots-seeded')) {
            localStorage.setItem('cynario_theme', scheme);
            sessionStorage.setItem('shots-seeded', '1');
          }
        },
        { scenario, scheme }
      );
      await p.goto(`${base}/player?id=${ID}`, { waitUntil: 'networkidle' });
      await p.getByRole('heading', { name: 'Briefing' }).waitFor({ timeout: 30_000 });

      let panel = await openView(p);
      await capture(p, panel, `${tag}-decision`);
      await panel.getByRole('button', { name: 'Close View', exact: true }).click();

      await p.getByRole('button', { name: 'Open the slide' }).click();
      await p.locator('iframe[data-runtime-slide-layout]').first().waitFor({ state: 'visible' });
      await p.waitForTimeout(1200);
      panel = await openView(p);
      await capture(p, panel, `${tag}-slide`);

      if (full) {
        // Override Text size on This Scene, then view each level and its marker.
        const hasLevels = (await panel.getByRole('radio', { name: 'This Scene' }).count()) > 0;
        if (hasLevels) {
          await levelRadio(panel, 'This Scene');
          await panel
            .getByRole('group', { name: /^Text size/ })
            .first()
            .getByRole('button', { name: 'Large', exact: true })
            .click();
          await p.waitForTimeout(300);
          await capture(p, panel, `${tag}-slide-level-scene`);
          await levelRadio(panel, 'Slide scenes');
          await capture(p, panel, `${tag}-slide-level-type`);
          await levelRadio(panel, 'All scenes');
          await capture(p, panel, `${tag}-slide-level-all`);
        }
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
}
console.log('view-menu-shots: saved to', out);
