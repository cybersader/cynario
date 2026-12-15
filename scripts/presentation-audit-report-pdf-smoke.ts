// Run: bun scripts/presentation-audit-report-pdf-smoke.ts (requires Chromium and pdftotext).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import {
  RECOVERY_FIXTURE_PIPE_MAX_BYTES,
  RECOVERY_NOTES,
  type RecoveryFixture,
} from './presentation-audit-csp-fixtures';

const fixtures: RecoveryFixture[] = JSON.parse(
  execFileSync('bun', ['scripts/presentation-audit-csp-fixtures.ts', '--synthetic-fixtures'], {
    encoding: 'utf8',
    maxBuffer: RECOVERY_FIXTURE_PIPE_MAX_BYTES,
    timeout: 30_000,
  })
);
const fixture = fixtures.find(({ variant }) => variant === 'matching-four')!;
// A release check may target a local preview of the final built assets instead of Vite dev.
const externalUrl = process.env.AUDIT_PDF_SMOKE_URL;
if (externalUrl) assert.ok(['127.0.0.1', 'localhost'].includes(new URL(externalUrl).hostname));
const server = createDevServerHarness({ port: 4497, externalUrl });
try {
  await server.start();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ colorScheme: 'dark' });
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === server.baseUrl ? route.continue() : route.abort()
    );
    await page.addInitScript((entries) => {
      for (const [key, value] of entries) localStorage.setItem(key, value);
    }, fixture.entries);
    await page.goto(
      `${server.baseUrl}/scenarios/recovery/?id=${fixture.scenarioId}&expectedrun=${fixture.runId}`
    );
    const open = page.locator('[data-audit-report-open]');
    const report = page.locator('[data-audit-report-view]');
    const print = page.locator('[data-audit-report-print]');
    const confirmation = page.locator('[data-audit-confirmation="report"]');
    const observer = page.locator('[data-audit-report-audience="observer-safe"]');
    const full = page.locator('[data-audit-report-audience="full-facilitator"]');
    async function checkPdf(audience: 'observer-safe' | 'full-facilitator') {
      await page.locator(`[data-audit-report-view="${audience}"]`).waitFor();
      const pdf = await page.pdf({ format: 'A4' });
      const text = execFileSync('pdftotext', ['-', '-'], {
        input: pdf,
        encoding: 'utf8',
        timeout: 10_000,
      }).replace(/\s+/g, ' ');
      assert.match(
        text,
        /Choice: Taken, later undone \/ not on the final saved route\s*\(Continue\)/
      );
      for (const expected of [
        'Synthetic existing-run recovery',
        'Visit 1: Opening',
        'Visit 2: Earlier ending',

        fixture.runId,
      ]) {
        assert.ok(text.includes(expected), `${audience} PDF missing: ${expected}`);
      }
      const evidenceName =
        'synthetic-existing-run-recovery-2026-09-09-presented-raw-evidence-111111.json';
      assert.ok((await report.innerText()).includes(evidenceName), 'exact evidence reference');
      // PDF extraction may join a hyphenated filename across visual line breaks.
      assert.ok(
        text.replace(/[-\s]/g, '').includes(evidenceName.replaceAll('-', '')),
        'printed evidence reference'
      );
      for (const chrome of [
        'Recover / audit',
        'Prepare audit bundle',
        'Open printable report',
        'Close report',
        'Print or save as PDF',
      ]) {
        assert.ok(
          !text.includes(chrome),
          `${audience} PDF includes recovery or print controls: ${chrome}`
        );
      }
      assert.equal(
        text.includes(RECOVERY_NOTES),
        audience === 'full-facilitator',
        'wrong private-note scope in PDF'
      );
    }
    async function noReport() {
      assert.equal(await report.count(), 0);
      assert.equal(await print.count(), 0);
    }
    await open.click();
    await checkPdf('observer-safe');
    await full.check();
    await noReport();
    await open.click();
    await confirmation.waitFor();
    await noReport();
    await page.locator('[data-audit-acknowledge]').check();
    await page.locator('[data-audit-confirm]').click();
    await checkPdf('full-facilitator');
    await observer.check();
    await noReport();
    await open.click();
    await checkPdf('observer-safe');
    await full.check();
    await open.click();
    await confirmation.waitFor();
    await noReport();
    assert.equal(await page.locator('[data-audit-acknowledge]').isChecked(), false);
    console.log(
      'PASS: Chromium PDFs contain scenario, both visits and recorded choice; no recovery controls; only a freshly confirmed facilitator PDF contains the private note.'
    );
  } finally {
    await browser.close();
  }
} finally {
  server.stop();
}
