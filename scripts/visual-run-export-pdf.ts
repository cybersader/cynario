// Run: bun scripts/visual-run-export-pdf.ts (Chromium and Poppler). Set VISUAL_PDF_DIR to keep PDFs.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import { VISUAL_PDF_NOTE, type RecoveryFixture } from './presentation-audit-csp-fixtures';

const [fixture]: RecoveryFixture[] = JSON.parse(
  execFileSync('bun', ['scripts/presentation-audit-csp-fixtures.ts', '--visual-pdf-fixture'], {
    encoding: 'utf8',
    timeout: 30000,
  })
);
const externalUrl = process.env.VISUAL_PDF_URL;
if (externalUrl) assert.ok(['localhost', '127.0.0.1'].includes(new URL(externalUrl).hostname));
const server = createDevServerHarness({ port: 4499, externalUrl });
const out = process.env.VISUAL_PDF_DIR;
if (out) mkdirSync(out, { recursive: true });

function inspect(
  bytes: Buffer,
  name: string,
  format: 'A4' | 'Letter',
  matching: boolean,
  full: boolean
) {
  if (out) writeFileSync(join(out, `${name}.pdf`), bytes);
  const info = execFileSync('pdfinfo', ['-'], { input: bytes, encoding: 'utf8' });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
  assert.ok(pages > 0 && pages <= 9, `${name}: unexpected page count ${pages}`);
  const size = /^Page size:\s+([.\d]+) x ([.\d]+) pts/m.exec(info)!;
  const expected = format === 'A4' ? [595, 842] : [612, 792];
  assert.ok(
    expected.every((v, i) => Math.abs(v - Number(size[i + 1])) < 2),
    `${name}: ${size[0]}`
  );
  const text = execFileSync('pdftotext', ['-', '-'], { input: bytes, encoding: 'utf8' }).replace(
    /\s+/g,
    ' '
  );
  assert.doesNotMatch(
    text,
    /<\/?(?:svg|rect|path|text)\b|viewBox=|fill=|stroke-width=|M100 200 H1700|data:image\//i
  );
  assert.equal(text.includes(VISUAL_PDF_NOTE), matching && full, `${name}: private note scope`);
  if (!full)
    assert.ok(!text.includes('UNSHOWN-SLIDE-493'), 'unshown slide appeared in Observer-safe PDF');
  if (matching) {
    for (const s of ['Route intake west', 'Follow the marked route', 'WEST DESK'])
      assert.ok(text.includes(s), `${name} missing ${s}`);
  } else {
    assert.doesNotMatch(text, /WEST DESK|Follow the marked route|WRONG-REVISION-503/);
    assert.match(
      text,
      /scenario not matching|scenario mismatch|scenario revision cannot be matched/i
    );
    assert.match(text, /slide preview unavailable|historical visual unavailable/i);
  }

  // Rasterize actual PDF pages at 72dpi (one pixel per point). Look for the diagram's opposite
  // corner squares, independent of whether Chromium kept the SVG as vectors or rasterized it.
  const figures: string[] = [];
  for (let page = 1; page <= pages; page++) {
    const ppm = execFileSync(
      'pdftoppm',
      ['-f', String(page), '-l', String(page), '-r', '72', '-singlefile', '-'],
      { input: bytes, maxBuffer: 4 * 1024 * 1024 }
    );
    const header = /^P6\s+(\d+)\s+(\d+)\s+255\n/.exec(ppm.subarray(0, 128).toString('latin1'))!;
    const [width, height] = header.slice(1).map(Number);
    const raster = ppm.subarray(header[0].length);
    assert.equal(raster.length, width * height * 3);
    const boxes = [
      [width, height, -1, -1],
      [width, height, -1, -1],
    ];
    for (let i = 0; i < raster.length; i += 3) {
      const r = raster[i],
        g = raster[i + 1],
        b = raster[i + 2];
      const hit =
        Math.abs(r - 188) < 4 && Math.abs(g - 50) < 4 && Math.abs(b - 160) < 4
          ? 0
          : Math.abs(r - 22) < 4 && Math.abs(g - 172) < 4 && Math.abs(b - 114) < 4
            ? 1
            : -1;
      if (hit < 0) continue;
      const box = boxes[hit],
        x = (i / 3) % width,
        y = Math.floor(i / 3 / width);
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x);
      box[3] = Math.max(box[3], y);
    }
    if (boxes.every((box) => box[2] < 0)) continue;
    const [nw, se] = boxes;
    assert.ok(nw[2] >= 0 && se[2] >= 0, `${name} page ${page}: missing a corner`);
    const w = se[2] - nw[0] + 1,
      h = se[3] - nw[1] + 1;
    assert.ok(
      nw[0] > 12 && nw[1] > 12 && se[2] < width - 12 && se[3] < height - 12,
      `${name}: clipped figure`
    );
    assert.ok(
      w > 180 && h > 100 && Math.abs(w / h - 2400 / 1440) < 0.05,
      `${name}: figure ${w}x${h}, wrong scale or aspect ratio`
    );
    figures.push(`p${page}: ${w}x${h}pt at ${nw[0]},${nw[1]}`);
  }
  assert.equal(
    Boolean(figures.length),
    matching,
    `${name}: wrong number of pages containing a complete figure: ${figures.length}`
  );
  console.log(
    `${name}: ${pages} pages (${size[1]} x ${size[2]}pt), ${figures.join('; ') || 'no historical figure'}`
  );
}

try {
  await server.start();
  const browser = await chromium.launch();
  try {
    const failures: string[] = [];
    for (const variant of ['review', 'recovery', 'edited'] as const) {
      const full = variant === 'recovery';
      const ctx = await browser.newContext({ serviceWorkers: 'block' });
      try {
        const external: string[] = [];
        await ctx.route('**/*', (route) => {
          if (new URL(route.request().url()).origin === server.baseUrl) return route.continue();
          external.push(route.request().url());
          return route.abort();
        });
        const page = await ctx.newPage();
        // No app interaction creates a new run. Only pre-existing storage is provided.
        await page.goto(server.baseUrl + '/robots.txt');
        await page.evaluate(
          ({ records, edited, key }) => {
            for (const [k, v] of records) localStorage.setItem(k, v);
            if (edited) {
              const s = JSON.parse(localStorage.getItem(key)!);
              s.nodes[1].data.content = 'WRONG-REVISION-503';
              localStorage.setItem(key, JSON.stringify(s));
            }
          },
          {
            records: fixture.entries,
            edited: variant === 'edited',
            key: fixture.artifactKeys.scenario,
          }
        );
        const runStorage = () =>
          page.evaluate(
            (id) =>
              Object.fromEntries(
                Object.entries(localStorage).filter(([k]) => k.endsWith('::' + id))
              ),
            fixture.runId
          );
        const before = await runStorage();
        for (const format of (variant === 'edited' ? ['A4'] : ['A4', 'Letter']) as Array<
          'A4' | 'Letter'
        >) {
          const route = full ? 'recovery' : 'review';
          await page.goto(
            `${server.baseUrl}/scenarios/${route}/?id=${fixture.scenarioId}&expectedrun=${fixture.runId}`
          );
          // Intercept only the native OS dialog. Keep the actual document, consented print state,
          // app-provided styles and graphical elements intact for Chromium's printToPDF.
          await page.evaluate(() => {
            window.print = () => {
              Reflect.set(window, '__nativePrintCalled', true);
            };
          });
          if (full) {
            await page.locator('[data-audit-report-audience="full-facilitator"]').check();
            await page.locator('[data-audit-report-open]').click();
            await page.locator('[data-audit-acknowledge]').check();
            await page.locator('[data-audit-confirm]').click();
            await page.locator('[data-audit-report-print]').click();
          } else {
            await page.locator('[data-run-report="observer-safe"]').waitFor();
            await page.locator('.export-side [data-run-export-choice="report"]').click();
          }
          await page.waitForFunction(() => Reflect.get(window, '__nativePrintCalled'));
          await page.evaluate(() => document.fonts.ready);
          const pdf = await page.pdf({ format, printBackground: true });
          try {
            inspect(pdf, `${variant}-${format}`, format, variant !== 'edited', full);
          } catch (error) {
            failures.push(`${variant}-${format}: ${error}`);
          }
        }
        if (full) {
          // Recover / audit preview: opt-in additions reach the printable sheet, and the preview
          // survives its own source-handling recheck. A recapture clears both selections.
          await page.goto(
            `${server.baseUrl}/scenarios/recovery/?id=${fixture.scenarioId}&expectedrun=${fixture.runId}`
          );
          await page.locator('[data-audit-report-audience="full-facilitator"]').check();
          const mapOption = page.getByLabel('Include narrative map with all scene titles');
          await mapOption.check();
          await page.locator('[data-recovery-preview]').click();
          await page.locator('[data-audit-acknowledge]').check();
          await page.locator('[data-audit-confirm]').click();
          const preview = page.getByRole('dialog', { name: 'Print preview' });
          await preview.waitFor();
          // Slide audit stays the default; the chosen map prints at its end.
          assert.equal(
            await preview.getByRole('radio', { name: 'Slide audit', exact: true }).isChecked(),
            true
          );
          assert.equal(await preview.getByLabel('Narrative map').isChecked(), true);
          await preview.locator('[data-print]:enabled').waitFor();
          await preview.locator('iframe').evaluate((el) => {
            (el as HTMLIFrameElement).contentWindow!.print = () => {};
          });
          await preview.getByRole('button', { name: 'Print / Save PDF' }).click();
          assert.ok(await preview.isVisible(), 'Recover preview closed before printing');
          const frame = preview.frameLocator('iframe');
          assert.ok(
            (await frame.locator('.authorized-print [data-run-narrative-map] svg').count()) > 0
          );
          await preview
            .locator('iframe')
            .evaluate((el) =>
              (el as HTMLIFrameElement).contentWindow!.dispatchEvent(new Event('afterprint'))
            );
          assert.ok(await preview.isVisible(), 'preview closed after the print sheet');
          await preview.getByRole('button', { name: 'Close preview' }).click();
          await preview.waitFor({ state: 'detached' });
          assert.equal(await mapOption.isChecked(), true);
          await page.locator('[data-audit-recapture]').click();
          await page.locator('[data-audit-recapture]').waitFor();
          await page.waitForFunction(
            () => !document.querySelector('[data-audit-recapture]:disabled')
          );
          assert.ok(
            (await mapOption.count()) === 0 || !(await mapOption.isChecked()),
            'recapture kept a private selection'
          );
          console.log('recovery preview: map printed from Recover, cleared by recapture');
        }
        assert.deepEqual(await runStorage(), before, 'saved evidence changed during export');
        assert.deepEqual(external, [], 'external network request attempted');
      } finally {
        await ctx.close();
      }
    }
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
