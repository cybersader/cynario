// Synthetic authored PDF stress gate. No real accounts, content or remote assets.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import { authoredPdfStress } from './fixtures/authoredPdfStress';

const out = process.env.APDF_OUT;
const captureOnly = process.env.APDF_CAPTURE_ONLY === '1';
if (out) mkdirSync(out, { recursive: true });
const server = createDevServerHarness({ port: 4549 });
const failures: string[] = [];
try {
  await server.start();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
      serviceWorkers: 'block',
    });
    await page.goto(`${server.baseUrl}/robots.txt`);
    await page.evaluate((scenario) => {
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
    }, authoredPdfStress);
    await page.goto(`${server.baseUrl}/scenarios/detail/?id=${authoredPdfStress.id}`);
    await page.evaluate(async ({ scenario, baseline }) => {
      const path = `${baseline ? '/.claude/tmp/authored-pdf-baseline' : ''}/src/components/scenario-detail/printAuthoredScenario.ts`;
      const { printAuthoredScenario } = await import(/* @vite-ignore */ path);
      printAuthoredScenario(scenario, undefined, () => true);
    }, { scenario: authoredPdfStress, baseline: process.env.APDF_BASELINE === '1' });
    const fonts = await page.evaluate(async () => {
      const path = '/src/lib/runExport/printFonts.ts';
      const { PRINT_FONT_FACES } = await import(/* @vite-ignore */ path);
      return Promise.all(PRINT_FONT_FACES.map(async (face: { family: string; url: string; weight: string; style: string; unicodeRange?: string }) => {
        const response = await fetch(face.url);
        if (!response.ok) throw new Error(`Print font unavailable: ${face.url}`);
        return { ...face, bytes: Array.from(new Uint8Array(await response.arrayBuffer())) };
      }));
    });
    const dialog = page.getByRole('dialog', { name: 'Print preview' });
    await dialog.locator('[data-print]:enabled').waitFor();
    await dialog.locator('[data-setup] > summary').click();
    const layouts = await dialog
      .locator('input[name="pdf-layout"]')
      .evaluateAll((xs) => xs.map((x) => (x as HTMLInputElement).value));
    for (const layout of layouts.filter(
      (x) => !process.env.APDF_LAYOUT || x === process.env.APDF_LAYOUT
    )) {
      const variants =
        layout === 'slides'
          ? ['wide', 'classic'].map((shape) => ({ paper: shape, shape }))
          : ['a4', 'letter'].flatMap((paper) =>
              (layout === 'readable' ? ['wide'] : ['wide', 'classic']).map((shape) => ({
                paper,
                shape,
              }))
            );
      for (const { paper, shape } of variants.filter(
        (x) =>
          (!process.env.APDF_PAPER || x.paper === process.env.APDF_PAPER) &&
          (!process.env.APDF_SHAPE || x.shape === process.env.APDF_SHAPE)
      )) {
        const stem = `${layout}-${paper}${layout !== 'slides' && shape === 'classic' ? '-classic' : ''}`;
        await dialog.locator(`input[name="pdf-layout"][value="${layout}"]`).check();
        if (layout === 'notes' || layout === 'paper')
          await dialog.locator('[data-shape]').selectOption(shape);
        await dialog
          .locator(layout === 'slides' ? '[data-shape]' : '[data-size]')
          .selectOption(paper);
        await dialog.locator('iframe').evaluate((el) => {
          (el as HTMLIFrameElement).contentWindow!.print = () => {};
        });
        await dialog.locator('[data-print]').click();
        const frame = dialog.frameLocator('iframe');
        await frame.locator('body.authorized-print').waitFor();
        const report = await frame.locator('body').evaluate((body) => {
          const sheets = Array.from(body.querySelectorAll<HTMLElement>('.sheet'));
          const issues: string[] = [];
          sheets.forEach((sheet, i) => {
            const main = sheet.querySelector<HTMLElement>('.run-main, .slide-body');
            if (main && main.scrollHeight > main.clientHeight + 2)
              issues.push(
                `page ${i + 1}: body overflow ${main.scrollHeight - main.clientHeight}px`
              );
            if (sheet.scrollWidth > sheet.clientWidth + 2)
              issues.push(`page ${i + 1}: horizontal overflow`);
            for (const stage of sheet.querySelectorAll<HTMLElement>('.stage')) {
              const b = stage.getBoundingClientRect();
              for (const child of stage.querySelectorAll<HTMLElement>(
                'p, h1, h2, h3, pre, table'
              )) {
                const r = child.getBoundingClientRect();
                if (r.right > b.right + 2 || r.bottom > b.bottom + 2)
                  issues.push(`page ${i + 1}: stage clips ${child.tagName}`);
              }
            }
          });
          const destinations = Array.from(
            body.querySelectorAll<HTMLElement>('[data-paper-target]')
          ).map((row) => ({
            target: row.dataset.paperTarget,
            text: row.textContent,
            page: row.dataset.targetPage,
          }));
          const starts = Object.fromEntries(
            sheets.flatMap((s, i) =>
              Array.from(s.querySelectorAll<HTMLElement>('[data-paper-scene]')).map((x) => [
                x.dataset.paperScene!,
                i + 1,
              ])
            )
          );
          return {
            pages: sheets.length,
            issues,
            text: body.textContent ?? '',
            destinations,
            starts,
          };
        });
        failures.push(...report.issues.map((s) => `${stem}: ${s}`));
        assert.doesNotMatch(
          report.text,
          /PRIVATE-/,
          'private notes escaped their consent boundary'
        );
        assert.equal(
          (report.text.match(/The final build is visible/g) ?? []).length,
          8,
          'Finished slide builds are missing'
        );
        if (layout === 'paper') {
          assert.equal(report.starts.start, 1);
          assert.ok(report.text.includes('The end'));
          assert.ok(report.text.includes('If you called the vendor'));
          for (const row of report.destinations)
            assert.equal(
              Number(row.page),
              report.starts[row.target!],
              `${row.text}: wrong destination`
            );
        }
        const html = await frame.locator('html').evaluate((x) => x.outerHTML);
        const print = await browser.newPage({ viewport: { width: 1440, height: 1200 } });
        await print.setContent(html);
        // Binary FontFace objects are not serialized by outerHTML. Copy the same local faces,
        // otherwise the PDF proof silently uses fallback metrics and can clip differently.
        await print.evaluate(async faces => {
          for (const { family, weight, style, unicodeRange, bytes } of faces) {
            const face = new FontFace(family, new Uint8Array(bytes), { weight, style, ...(unicodeRange ? { unicodeRange } : {}) });
            await face.load();
            document.fonts.add(face);
          }
          await document.fonts.ready;
        }, fonts);
        const pdf = await print.pdf({ preferCSSPageSize: true, printBackground: true });
        const info = execFileSync('pdfinfo', ['-'], { input: pdf, encoding: 'utf8' });
        const physicalPages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
        if (!captureOnly)
          assert.equal(physicalPages, report.pages, 'Printed page count differs from preview');
        const printed = execFileSync('pdftotext', ['-layout', '-', '-'], {
          input: pdf,
          encoding: 'utf8',
        }).split('\f');
        if (layout === 'paper')
          for (const row of report.destinations) {
            const title = authoredPdfStress.nodes.find((n) => n.id === row.target)!.data.title;
            assert.ok(
              printed[Number(row.page) - 1]?.replace(/\s+/g, ' ').includes(title),
              `PDF destination page ${row.page} is not ${title}`
            );
          }
        if (out) {
          writeFileSync(
            join(out, `${stem}.json`),
            JSON.stringify({ ...report, physicalPages }, null, 2)
          );
          writeFileSync(join(out, `${stem}.pdf`), pdf);
          const sheets = print.locator('.sheet');
          for (let i = 0; i < (await sheets.count()); i++)
            await sheets.nth(i).screenshot({
              path: join(out, `${stem}-${String(i + 1).padStart(2, '0')}.png`),
            });
        }
        await print.close();
        console.log(`${stem}: ${report.pages} sheets, ${report.issues.length} overflow findings`);
        await dialog
          .locator('iframe')
          .evaluate((el) =>
            (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
          );
      }
    }
    if (out && layouts.includes('paper') && (!process.env.APDF_LAYOUT || process.env.APDF_LAYOUT === 'paper')) {
      await dialog.locator('input[value="paper"]').check();
      await page.screenshot({ path: join(out, 'paper-desktop.png') });
      await dialog.locator('[data-page-of]').click();
      await dialog.locator('[data-grid-search]').fill('Before making the next call');
      await dialog.locator('[data-grid-page]').first().click();
      await page.screenshot({ path: join(out, 'conditional-desktop.png') });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: join(out, 'conditional-phone.png') });
      await dialog.locator('[data-page-of]').click();
      await dialog.locator('[data-grid-search]').fill('');
      await dialog.locator('[data-grid-page="0"]').click();
      await page.screenshot({ path: join(out, 'paper-phone.png') });
      await dialog.locator('[data-change]').click();
      await page.screenshot({ path: join(out, 'picker-phone.png') });
      await dialog.locator('[data-done]').click();
    }
    await dialog.locator('[data-close]').click();
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
console.log(JSON.stringify(failures, null, 2));
if (!captureOnly) assert.deepEqual(failures, []);
