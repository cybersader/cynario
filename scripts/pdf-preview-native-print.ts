// Optional Linux desktop proof: xvfb-run -a bun scripts/pdf-preview-native-print.ts
// Chromium's real print pipeline (not Page.pdf or a replacement window.print).
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const server = createDevServerHarness({ port: 4529 });
const tmp = mkdtempSync(join(tmpdir(), 'cynario-paper-'));
const profile = join(tmp, 'profile');
const out = join(tmp, 'output');
try {
  mkdirSync(join(profile, 'Default'), { recursive: true });
  mkdirSync(out);
  writeFileSync(
    join(profile, 'Default', 'Preferences'),
    JSON.stringify({
      savefile: { default_directory: out },
      printing: {
        print_preview_sticky_settings: {
          appState: JSON.stringify({
            version: 2,
            selectedDestinationId: 'Save as PDF',
            recentDestinations: [{ id: 'Save as PDF', origin: 'local', account: '' }],
            isHeaderFooterEnabled: false,
          }),
        },
      },
    })
  );
  await server.start();
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false,
    args: ['--kiosk-printing', '--no-first-run'],
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await ctx.newPage();
    await page.goto(server.baseUrl + '/robots.txt');
    await page.evaluate(async () => {
      const path = '/src/lib/runExport/pdfPreview.ts';
      const { openPdfPreview } = await import(path);
      const nodes = ['West lobby', 'East desk'].map((label) => {
        const h = document.createElement('h1');
        h.textContent = label;
        return h;
      });
      openPdfPreview({
        title: 'Transit briefing',
        scope: 'Authored scenario',
        fileStem: 'transit-preview',
        presentation: nodes,
        readable: nodes,
      });
    });
    await page.getByRole('button', { name: 'Print / Save PDF' }).click();
    for (let i = 0; i < 100 && !readdirSync(out).some((f) => f.endsWith('.pdf')); i++)
      await delay(200);
    const name = readdirSync(out).find((f) => f.endsWith('.pdf'));
    assert.ok(name, 'The native print sheet did not save the PDF.');
    const file = join(out, name);
    const info = execFileSync('pdfinfo', [file], { encoding: 'utf8' });
    assert.match(info, /Pages:\s+2\b/);
    assert.match(info, /Page size:\s+960 x 540 pts/);
    const text = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' });
    assert.match(text, /West lobby[\s\S]*\f[\s\S]*East desk/);
    assert.doesNotMatch(text, /Print preview|User-agent:/i);
    console.log(
      `Native Chromium saved ${name}: two 16:9 pages, both labels present, no surrounding app.`
    );
    await page.evaluate(async () => {
      const path = '/src/lib/runExport/pdfPreview.ts';
      const { openPdfPreview } = await import(path);
      const pages = ['Incoming requests', 'Next exercise'].map((label) => {
        const h = document.createElement('h2');
        h.textContent = label;
        return h;
      });
      openPdfPreview({
        title: 'Workshop',
        scope: 'Full facilitator, private',
        fileStem: 'workshop-handout',
        initialLayout: 'notes',
        presentation: pages,
        readable: pages,
        handoutNotes: [
          'Notes begin\n' +
            'Complete this check before proceeding.\n'.repeat(90) +
            'Continuation marker',
          'Second slide note',
        ],
      });
    });
    await page.getByRole('button', { name: 'Change' }).click();
    await page.getByLabel('Presenter notes').check();
    await page.locator('[data-setup] > summary').click();
    await page.getByLabel('Paper size').selectOption('legal');
    await page.getByLabel('Paper orientation').selectOption('landscape');
    await page.getByLabel('Margins', { exact: true }).selectOption('wide');
    await page.getByLabel('Colour').selectOption('gray');
    await page.locator('.pdf-stamps summary').click();
    await page.getByLabel('Header text').fill('Facilitation guide');
    await page.getByLabel('Footer text').fill('Retain locally');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Print / Save PDF' }).click();
    const handout = join(out, 'workshop-handout.pdf');
    for (let i = 0; i < 100 && !readdirSync(out).includes('workshop-handout.pdf'); i++)
      await delay(200);
    const handoutInfo = execFileSync('pdfinfo', [handout], { encoding: 'utf8' });
    assert.match(handoutInfo, /Page size:\s+1008 x 612 pts/);
    const sheets = execFileSync('pdftotext', ['-raw', handout, '-'], { encoding: 'utf8' })
      .trimEnd()
      .split('\f');
    assert.ok(sheets.length > 2);
    assert.match(sheets[0], /Incoming requests/);
    assert.match(sheets[0], /Notes begin/);
    assert.equal(
      sheets.flatMap((s) => s.match(/Complete this check before proceeding\./g) ?? []).length,
      90
    );
    assert.ok(sheets.slice(1, -1).some((s) => s.includes('Continuation marker')));
    assert.match(sheets.at(-1)!, /Second slide note/);
    assert.match(sheets.at(-1)!, /Retain locally/);
    console.log(
      `Native handout: ${sheets.length} landscape Legal sheets, all 90 note lines and final slide preserved.`
    );
  } finally {
    await ctx.close();
  }
} finally {
  server.stop();
  rmSync(tmp, { recursive: true, force: true });
}
