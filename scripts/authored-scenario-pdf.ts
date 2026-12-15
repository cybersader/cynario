// Synthetic paper proof: bun scripts/authored-scenario-pdf.ts (Chromium and Poppler).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const server = createDevServerHarness({ port: 4498 });
const id = 'synthetic-authored-pdf';
const scenario = {
  id,
  version: '3.0',
  meta: {
    title: 'Transit desk briefing',
    created: '2026-12-01T00:00:00Z',
    modified: '2026-12-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'brief',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        sceneMode: 'slides',
        title: 'Routes',
        content:
          '# Operations briefing\n---\n<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="800" viewBox="0 0 2400 800"><rect x="4" y="4" width="2392" height="792" fill="#d6ebed"/><text x="100" y="230" font-size="112">West lobby</text><text x="1650" y="665" font-size="112">East desk</text></svg>\n<!-- notes: PRIVATE-SPEAKER-NOTE -->',
        outputs: [{ id: 'next', label: 'Review staffing' }],
      },
    },
    {
      id: 'alt',
      type: 'outcome',
      position: { x: 100, y: 50 },
      data: {
        title: 'Alternate branch',
        content: 'Check the backup roster.',
        presenterNotes: 'PRIVATE-FACILITATOR-NOTE',
      },
    },
  ],
  edges: [],
};

try {
  await server.start();
  const browser = await chromium.launch();
  try {
    for (const [width, height, format] of [
      [390, 844, 'A4'],
      [1280, 900, 'Letter'],
    ] as const) {
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile: width < 600,
        hasTouch: width < 600,
        serviceWorkers: 'block',
      });
      try {
        const external: string[] = [];
        await context.route('**/*', (route) => {
          if (new URL(route.request().url()).origin === server.baseUrl) return route.continue();
          external.push(route.request().url());
          return route.abort();
        });
        const page = await context.newPage();
        await page.goto(`${server.baseUrl}/robots.txt`);
        await page.evaluate(
          ({ id, scenario }) => {
            localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
            localStorage.setItem(`cynario_scenario_${id}`, JSON.stringify(scenario));
          },
          { id, scenario }
        );
        await page.goto(`${server.baseUrl}/scenarios/detail/?id=${id}`);
        if (width < 1024) await page.getByRole('button', { name: 'More ways to work' }).click();
        await page.locator('summary[aria-label="Share and export"]').click();
        await page.locator('[data-authored-preview]').click();
        const dialog = page.getByRole('dialog', { name: 'Print preview' });
        const frame = dialog.frameLocator('iframe');
        await frame.getByText('Operations briefing', { exact: true }).waitFor();
        assert.equal(await frame.locator('body').evaluate((el) => el.offsetWidth), 1280);
        await dialog.getByLabel(/^Next (page|section)$/).click();
        await frame.locator('svg text').first().waitFor();
        assert.ok((await frame.locator('body').innerText()).includes('East desk'));
        const rect = await dialog.locator('iframe').boundingBox();
        assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= width);
        if (process.env.VISUAL_PDF_DIR) {
          mkdirSync(process.env.VISUAL_PDF_DIR, { recursive: true });
          await page.screenshot({ path: join(process.env.VISUAL_PDF_DIR, `preview-${width}.png`) });
        }
        await dialog.getByRole('button', { name: 'Zoom in' }).click();
        assert.equal(Math.round((await dialog.locator('iframe').boundingBox())!.width), 1280);
        await dialog.getByRole('button', { name: 'Fit page' }).click();
        // Authored scenarios have no run, so there is no Slide audit.
        const layoutInput = (value: string) =>
          dialog.locator(`input[name="pdf-layout"][value="${value}"]`);
        assert.equal(await layoutInput('audit').count(), 0);
        assert.equal(await layoutInput('slides').isChecked(), true);
        // Phones keep the options in a sheet opened by Change; wide screens show them beside the page.
        const change = dialog.getByRole('button', { name: 'Change' });
        const options = async () => {
          if (await change.isVisible()) await change.click();
        };
        const done = async () => {
          if (await dialog.getByRole('button', { name: 'Done' }).isVisible())
            await dialog.getByRole('button', { name: 'Done' }).click();
        };
        await options();
        await dialog.locator('[data-setup] > summary').click();
        await dialog.getByLabel('Slide shape').selectOption('classic');
        assert.equal(await frame.locator('body').evaluate((el) => el.offsetWidth), 1024);
        await dialog.getByRole('radio', { name: 'Slides and notes', exact: true }).check();
        await done();
        await dialog.getByLabel(/^Next (page|section)$/).click();
        assert.doesNotMatch(await frame.locator('body').innerText(), /PRIVATE-/);
        await options();
        const include = dialog.getByLabel('Presenter notes');
        assert.equal(await include.isChecked(), false);
        page.once('dialog', (d) => d.dismiss());
        await include.click();
        assert.equal(await include.isChecked(), false);
        page.once('dialog', (d) => d.accept());
        await include.click();
        await frame.getByText('PRIVATE-SPEAKER-NOTE', { exact: false }).first().waitFor();
        await done();
        assert.doesNotMatch(await frame.locator('body').innerText(), /PRIVATE-FACILITATOR-NOTE/);
        if (width === 390) {
          const original = page.viewportSize()!;
          try {
            for (const viewport of [
              { width: 320, height: 480 },
              { width: 667, height: 375 },
            ]) {
              await page.setViewportSize(viewport);
              const bounds = await dialog.evaluate((el) => {
                const action = el.querySelector('[data-print]')!.getBoundingClientRect();
                return {
                  bottom: action.bottom,
                  width: el.clientWidth,
                  scrollWidth: el.scrollWidth,
                };
              });
              assert.ok(
                bounds.bottom <= viewport.height && bounds.scrollWidth <= bounds.width + 1,
                `Print action or controls clipped at ${JSON.stringify(viewport)}: ${JSON.stringify(bounds)}`
              );
              await options();
              const stamps = dialog.locator('.pdf-stamps');
              if (!(await stamps.evaluate((d) => (d as HTMLDetailsElement).open)))
                await stamps.locator('summary').click();
              await dialog.getByLabel('Footer text').fill('Short-window proof');
              await done();
            }
          } finally {
            await page.setViewportSize(original);
          }
        }
        await options();
        await dialog.getByLabel('Paper size').selectOption('legal');
        await dialog.getByLabel('Paper orientation').selectOption('landscape');
        assert.equal(await frame.locator('body').evaluate((el) => el.offsetWidth), 1344);
        await dialog.getByLabel('Margins', { exact: true }).selectOption('narrow');
        const stamps = dialog.locator('.pdf-stamps');
        if (!(await stamps.evaluate((d) => (d as HTMLDetailsElement).open)))
          await stamps.locator('summary').click();
        await dialog.getByLabel('Header text').fill('Exercise copy');
        await dialog.getByLabel('Footer text').fill('<local only>');
        await dialog.getByLabel('Colour').selectOption('gray');
        await frame.locator('body.monochrome').waitFor();
        await frame.getByText('Exercise copy', { exact: false }).first().waitFor();
        assert.match(await frame.locator('.sheet > header').first().innerText(), /Exercise copy/);
        assert.match(await frame.locator('.sheet > footer').first().innerText(), /<local only>/);
        await dialog.getByLabel('Paper orientation').selectOption('portrait');
        await dialog.getByRole('radio', { name: 'Full report', exact: true }).check();
        await dialog.getByLabel('Paper size').selectOption('letter');
        assert.equal(await frame.locator('body').evaluate((el) => el.offsetWidth), 816);
        await done();
        await page.emulateMedia({ media: 'print' });
        assert.equal(await frame.locator('body').isVisible(), false);
        await page.emulateMedia({ media: null });
        await dialog.locator('iframe').evaluate((el) => {
          (el as HTMLIFrameElement).contentWindow!.print = () => {};
        });
        await dialog.getByRole('button', { name: 'Print / Save PDF' }).click();
        assert.equal(await frame.locator('.authorized-print .sheet').count(), 3);
        assert.doesNotMatch(await frame.locator('body').innerText(), /PRIVATE-/);
        await dialog
          .locator('iframe')
          .evaluate((el) =>
            (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
          );
        // The sheet closed: printing is revoked, the preview and its choices stay.
        assert.equal(await dialog.isVisible(), true);
        assert.equal(await frame.locator('.authorized-print').count(), 0);
        assert.equal(await dialog.getByLabel('Paper size').inputValue(), 'letter');
        // Another tab's unrelated write leaves the preview open; only a revoked report ends it.
        await page.evaluate(() => window.dispatchEvent(new StorageEvent('storage')));
        assert.equal(await dialog.isVisible(), true);
        await dialog.getByRole('button', { name: 'Close preview' }).click();
        await dialog.waitFor({ state: 'detached' });
        const action = page.locator('[data-authored-scenario-pdf]');
        const bounds = await action.boundingBox();
        assert.ok(
          bounds && bounds.height >= 44 && bounds.x >= 0 && bounds.x + bounds.width <= width + 1
        );
        await page.evaluate(() => {
          window.print = () => {
            Reflect.set(window, '__authoredPrint', true);
          };
        });
        await action.click();
        await page.waitForFunction(() => Reflect.get(window, '__authoredPrint'));
        const pdf = await page.pdf({ format, printBackground: true });
        const out = process.env.VISUAL_PDF_DIR;
        if (out) {
          mkdirSync(out, { recursive: true });
          writeFileSync(join(out, `authored-${format}.pdf`), pdf);
        }
        const pages = execFileSync('pdftotext', ['-', '-'], { input: pdf, encoding: 'utf8' })
          .trim()
          .split('\f');
        assert.equal(
          pages.length,
          3,
          `${format} should have one page per slide and a separate alternate branch`
        );
        for (const [i, expected] of [
          'Operations briefing',
          'East desk',
          'Check the backup roster.',
        ].entries())
          assert.ok(pages[i].includes(expected), `${format}: missing ${expected}`);
        assert.ok(pages[1].includes('West lobby') && pages[1].includes('Review staffing'));
        const bbox = execFileSync('pdftotext', ['-bbox', '-', '-'], {
          input: pdf,
          encoding: 'utf8',
        });
        const pageBounds = /<page width="([\d.]+)" height="([\d.]+)"/.exec(bbox)!;
        const [paperW, paperH] = pageBounds.slice(1).map(Number);
        assert.ok(Math.abs(paperW - (format === 'A4' ? 595 : 612)) < 2);
        for (const match of bbox.matchAll(
          /<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)"/g
        )) {
          const [left, top, right, bottom] = match.slice(1).map(Number);
          assert.ok(
            left >= 25 && top >= 25 && right <= paperW - 25 && bottom <= paperH - 25,
            `${format}: text outside printable margins`
          );
        }
        assert.doesNotMatch(
          pages.join(' '),
          /PRIVATE-|Run history on this device|More ways to work|<svg/
        );
        await page.waitForFunction(() => !document.querySelector('.authored-pdf-job'));
        assert.deepEqual(external, []);
        console.log(
          `${format}, ${width}px: three authored pages, SVG labels, print cleanup and no external requests.`
        );
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
