import { readFileSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { inspectPortableResult } from '../src/lib/resultEvidence.ts';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import type { Scenario } from '../src/types/scenario.ts';

const PORT = 4394;
const TIMEOUT_MS = 120_000;
const SECRET_INPUT = 'NEVER_EXPORT_THIS_BROWSER_INPUT';
const PRIVATE_PROSE = 'PRIVATE BROWSER SCENARIO PROSE';
const PARTICIPANT = '=Result E2E participant';
const START = '11111111-1111-4111-8111-111111111111';
const END = '22222222-2222-4222-8222-222222222222';
const OUTPUT = '33333333-3333-4333-8333-333333333333';
const SCENARIO_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MODIFIED = '2026-07-23T12:00:00.000Z';
const EXTERNAL_URL = process.env.RESULT_E2E_URL?.replace(/\/+$/, '');
const RESOLVE_IP = process.env.RESULT_E2E_RESOLVE_IP;
const harness = createDevServerHarness({ port: PORT });
const BASE_URL = EXTERNAL_URL ?? harness.baseUrl;

type PersistenceSnapshot = {
  local: [string, string][];
  session: [string, string][];
  indexedDb: { name: string; stores: { name: string; values: unknown[] }[] }[];
  opfsNames: string[];
};

function log(message: string): void {
  console.log(message);
}

function fixture(): Scenario {
  return {
    id: SCENARIO_ID,
    version: '2.0',
    meta: {
      title: 'Portable result browser fixture',
      description: PRIVATE_PROSE,
      created: '2026-07-20T00:00:00.000Z',
      modified: MODIFIED,
    },
    startNodeId: START,
    variables: [
      { id: 'answer', label: 'Private answer', type: 'string', initial: '' },
      { id: 'score', label: 'Score', type: 'number', initial: 0 },
    ],
    outcomeRules: [
      {
        id: 'ready',
        when: { '>=': [{ var: 'score' }, 10] },
        ending: 'Ready to respond',
        scoreBand: 'Ready',
      },
    ],
    nodes: [
      {
        id: START,
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Private prompt',
          content: PRIVATE_PROSE,
          outputs: [
            {
              id: OUTPUT,
              type: 'text',
              label: 'Submit private response',
              input: { var: 'answer', required: true },
            },
          ],
          logic: {
            onExit: [
              { type: 'capture', var: 'answer', from: 'eventValue' },
              { type: 'inc', var: 'score', value: 10 },
            ],
          },
        },
      },
      {
        id: END,
        type: 'outcome',
        position: { x: 300, y: 0 },
        data: {
          title: 'Finished',
          content: 'PRIVATE TERMINAL PROSE',
          outputs: [],
          outcome: { type: 'success', score: 5 },
        },
      },
    ],
    edges: [{ id: 'edge', source: START, sourceHandle: OUTPUT, target: END }],
  };
}

async function persistenceSnapshot(page: Page): Promise<PersistenceSnapshot> {
  return page.evaluate(async () => {
    const local = Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index) ?? '';
      return [key, localStorage.getItem(key) ?? ''] as [string, string];
    }).sort(([left], [right]) => left.localeCompare(right));
    const session = Array.from({ length: sessionStorage.length }, (_, index) => {
      const key = sessionStorage.key(index) ?? '';
      return [key, sessionStorage.getItem(key) ?? ''] as [string, string];
    }).sort(([left], [right]) => left.localeCompare(right));
    const indexedDb: { name: string; stores: { name: string; values: unknown[] }[] }[] = [];

    if ('databases' in indexedDB && typeof indexedDB.databases === 'function') {
      const databases = (await indexedDB.databases())
        .filter((info) => !!info.name)
        .sort((left, right) => (left.name ?? '').localeCompare(right.name ?? ''));
      for (const info of databases) {
        const stores = await new Promise<{ name: string; values: unknown[] }[]>((resolve) => {
          const open = indexedDB.open(info.name!);
          open.onerror = () => resolve([]);
          open.onsuccess = () => {
            const db = open.result;
            const names = [...db.objectStoreNames].sort();
            if (names.length === 0) {
              db.close();
              resolve([]);
              return;
            }
            const values: { name: string; values: unknown[] }[] = [];
            let remaining = names.length;
            for (const name of names) {
              const request = db.transaction(name, 'readonly').objectStore(name).getAll();
              const finish = (records: unknown[]) => {
                values.push({ name, values: records });
                remaining -= 1;
                if (remaining === 0) {
                  db.close();
                  resolve(values.sort((left, right) => left.name.localeCompare(right.name)));
                }
              };
              request.onsuccess = () => finish(request.result);
              request.onerror = () => finish([]);
            }
          };
        });
        indexedDb.push({ name: info.name!, stores });
      }
    }

    const opfsNames: string[] = [];
    const manager = navigator.storage as StorageManager & {
      getDirectory?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (manager.getDirectory) {
      const root = await manager.getDirectory();
      const rootEntries = root as FileSystemDirectoryHandle & {
        entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
      };
      for await (const [name, handle] of rootEntries.entries()) {
        opfsNames.push(name);
        if (handle.kind === 'directory') {
          const nested = handle as FileSystemDirectoryHandle & {
            entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
          };
          for await (const [child] of nested.entries()) opfsNames.push(`${name}/${child}`);
        }
      }
    }

    return { local, session, indexedDb, opfsNames: opfsNames.sort() };
  });
}

async function assertLayout(
  page: Page,
  viewport: { width: number; height: number },
  critical: { kind: 'button' | 'textbox' | 'summary'; name: string }[]
): Promise<void> {
  await page.setViewportSize(viewport);
  const overflow = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }));
  if (overflow.scrollWidth > overflow.viewport + 2) {
    throw new Error(
      `result flow overflows at ${viewport.width}px (${overflow.scrollWidth} > ${overflow.viewport} + 2)`
    );
  }

  for (const target of critical) {
    const locator =
      target.kind === 'summary'
        ? page.locator('summary').filter({ hasText: target.name }).first()
        : page.getByRole(target.kind, { name: target.name, exact: false }).first();
    await locator.waitFor({ timeout: TIMEOUT_MS });
    const box = await locator.boundingBox();
    if (!box || box.width < 44 || box.height < 44) {
      throw new Error(
        `${target.name} is below 44px at ${viewport.width}px: ${JSON.stringify(box)}`
      );
    }
  }
}

async function main(): Promise<void> {
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  const consoleErrors: string[] = [];
  const networkPayloads: string[] = [];

  try {
    if (EXTERNAL_URL) {
      log(`→ using hosted result flow at ${EXTERNAL_URL}`);
    } else {
      await harness.start();
    }
    const resolverArgs =
      EXTERNAL_URL && RESOLVE_IP
        ? [`--host-resolver-rules=MAP ${new URL(EXTERNAL_URL).hostname} ${RESOLVE_IP}`]
        : [];
    browser = await chromium.launch({ args: resolverArgs });
    context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        !message
          .text()
          .includes('Failed to load resource: the server responded with a status of 404')
      ) {
        consoleErrors.push(message.text());
      }
    });
    page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
    page.on('request', (request) => {
      networkPayloads.push(`${request.url()}\n${request.postData() ?? ''}`);
    });

    const scenario = fixture();
    await page.goto(BASE_URL, { waitUntil: 'load' });
    await page.evaluate(
      ({ storedScenario }) => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem('cynario_scenario_index', JSON.stringify([storedScenario.id]));
        localStorage.setItem(
          `cynario_scenario_${storedScenario.id}`,
          JSON.stringify(storedScenario)
        );
      },
      { storedScenario: scenario }
    );

    log('→ completing a real captured-input playthrough…');
    await page.goto(`${BASE_URL}/player?id=${scenario.id}`, { waitUntil: 'load' });
    await page.getByLabel('Submit private response').waitFor({ timeout: TIMEOUT_MS });
    if ((await page.locator('[data-result-export]').count()) !== 0) {
      throw new Error('result sharing UI appeared before terminal completion');
    }
    if ((await page.evaluate(() => localStorage.getItem('cynario_identity'))) !== null) {
      throw new Error('device identity existed before terminal completion');
    }
    await page.getByLabel('Submit private response').fill(SECRET_INPUT);
    await page.getByRole('button', { name: 'Submit', exact: true }).click();
    const exportPanel = page.locator('[data-result-export]');
    const exportToggle = exportPanel.getByRole('button', { name: 'Save results', exact: true });
    await exportToggle.waitFor({
      timeout: TIMEOUT_MS,
    });
    if ((await exportPanel.locator('button').count()) !== 1) {
      throw new Error('collapsed result sharing UI was not a single action');
    }
    if (
      (await exportToggle.getAttribute('aria-expanded')) !== 'false' ||
      (await exportPanel.locator('[data-result-export-details]').count()) !== 0
    ) {
      throw new Error('result sharing details appeared before the Save results action');
    }
    if ((await page.evaluate(() => localStorage.getItem('cynario_identity'))) !== null) {
      throw new Error('device identity was created before result sharing was revealed');
    }
    const localPlayLog = await page.evaluate(
      (id) => localStorage.getItem(`cynario_playlog_${id}`),
      scenario.id
    );
    if (!localPlayLog?.includes(SECRET_INPUT)) {
      throw new Error(
        'browser fixture did not persist the captured-input sentinel in the local PlayLog'
      );
    }

    log('→ creating the same signed result twice and checking deterministic bytes…');
    await exportToggle.click();
    await exportPanel.locator('[data-result-export-details]').waitFor();
    if ((await exportToggle.getAttribute('aria-expanded')) !== 'true') {
      throw new Error('Save results did not report its expanded state');
    }
    if ((await page.evaluate(() => localStorage.getItem('cynario_identity'))) !== null) {
      throw new Error('device identity was created by revealing result sharing');
    }
    if (
      (await exportPanel
        .getByRole('button', { name: 'Send to facilitator', exact: false })
        .count()) !== 0
    ) {
      throw new Error('future Send to facilitator control appeared in result sharing');
    }

    const fileDetails = exportPanel.locator('details');
    await fileDetails.waitFor({ timeout: TIMEOUT_MS });
    if (await fileDetails.evaluate((details) => (details as HTMLDetailsElement).open)) {
      throw new Error('result file details were open by default');
    }
    const fileSummary = fileDetails.locator('summary');
    await fileSummary.focus();
    await page.keyboard.press('Enter');
    if (!(await fileDetails.evaluate((details) => (details as HTMLDetailsElement).open))) {
      throw new Error('result file details did not open from the keyboard');
    }
    await page.keyboard.press('Enter');
    if (await fileDetails.evaluate((details) => (details as HTMLDetailsElement).open)) {
      throw new Error('result file details did not return to the collapsed state');
    }

    await page.getByLabel('Name or participant code').fill(PARTICIPANT);
    await assertLayout(page, { width: 1280, height: 900 }, [
      { kind: 'textbox', name: 'Name or participant code' },
      { kind: 'summary', name: 'What’s in the result file?' },
      { kind: 'button', name: 'Download result file' },
    ]);
    await assertLayout(page, { width: 375, height: 812 }, [
      { kind: 'textbox', name: 'Name or participant code' },
      { kind: 'summary', name: 'What’s in the result file?' },
      { kind: 'button', name: 'Download result file' },
    ]);
    await page.setViewportSize({ width: 1280, height: 900 });
    if ((await page.evaluate(() => localStorage.getItem('cynario_identity'))) !== null) {
      throw new Error('device identity was created before explicit result download');
    }

    const firstDownloadPromise = page.waitForEvent('download', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Download result file', exact: true }).click();
    const firstDownload = await firstDownloadPromise;
    const firstPath = await firstDownload.path();
    if (!firstPath) throw new Error('signed result download has no local path');
    const firstBytes = readFileSync(firstPath);
    const firstText = firstBytes.toString('utf8');

    if ((await page.evaluate(() => localStorage.getItem('cynario_identity'))) === null) {
      throw new Error('explicit result download did not create a device identity');
    }

    const secondDownloadPromise = page.waitForEvent('download', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Download result file', exact: true }).click();
    const secondDownload = await secondDownloadPromise;
    const secondPath = await secondDownload.path();
    if (!secondPath) throw new Error('second signed result download has no local path');
    const secondBytes = readFileSync(secondPath);
    if (!firstBytes.equals(secondBytes)) {
      throw new Error('repeated signed result downloads were not byte-for-byte deterministic');
    }
    if (
      !firstDownload.suggestedFilename().endsWith('.cynario-result') ||
      secondDownload.suggestedFilename() !== firstDownload.suggestedFilename()
    ) {
      throw new Error('signed result filename is missing or non-deterministic');
    }

    const inspection = await inspectPortableResult(firstText);
    if (!inspection.ok)
      throw new Error(`downloaded result failed inspection: ${inspection.reason}`);
    const result = inspection.result;
    if (
      result.format !== 'cynario-result/1' ||
      result.body.privacy.capturedInput !== 'excluded' ||
      result.body.privacy.scenarioContent !== 'excluded' ||
      result.body.participantClaim?.basis !== 'self-asserted' ||
      result.body.participantClaim.label !== PARTICIPANT
    ) {
      throw new Error('downloaded result contract or participant claim is incorrect');
    }
    for (const forbidden of [SECRET_INPUT, PRIVATE_PROSE, 'PRIVATE TERMINAL PROSE', 'privateKey']) {
      if (firstText.includes(forbidden)) throw new Error(`downloaded result leaked ${forbidden}`);
    }

    const baseline = await persistenceSnapshot(page);
    if (baseline.indexedDb.length !== 0 || baseline.opfsNames.length !== 0) {
      throw new Error('no-media result fixture unexpectedly created IndexedDB or OPFS state');
    }

    log('→ importing valid, duplicate, and tampered files into local facilitator review…');
    const tamperedText = firstText.replace('Portable result browser fixture', 'Changed title');
    await page.goto(`${BASE_URL}/results`, { waitUntil: 'load' });
    await page.locator('[data-results-workspace][data-hydrated="true"]').waitFor({
      timeout: TIMEOUT_MS,
    });
    const chooserPromise = page.waitForEvent('filechooser', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Choose or drop result files', exact: false }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles([
      {
        name: firstDownload.suggestedFilename(),
        mimeType: 'application/json',
        buffer: firstBytes,
      },
      { name: 'duplicate.cynario-result', mimeType: 'application/json', buffer: firstBytes },
      {
        name: 'tampered.cynario-result',
        mimeType: 'application/json',
        buffer: Buffer.from(tamperedText, 'utf8'),
      },
    ]);
    await page
      .getByText('tampered.cynario-result', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    await page.getByText('1 accepted', { exact: false }).waitFor();
    await page.getByText('1 duplicate file was skipped', { exact: false }).waitFor();
    await page.getByText('Device signature valid', { exact: true }).waitFor();
    await page.getByText('Scenario matched', { exact: true }).waitFor();
    await page.getByText('Terminal route valid', { exact: true }).waitFor();
    await page
      .getByText('The result ID does not match its evidence body.', { exact: true })
      .waitFor();

    await assertLayout(page, { width: 1280, height: 900 }, [
      { kind: 'button', name: 'Choose or drop result files' },
      { kind: 'button', name: 'Download CSV' },
      { kind: 'button', name: 'Mark reviewed' },
    ]);
    await assertLayout(page, { width: 375, height: 812 }, [
      { kind: 'button', name: 'Choose or drop result files' },
      { kind: 'button', name: 'Download CSV' },
      { kind: 'button', name: 'Mark reviewed' },
    ]);

    await page.getByRole('button', { name: 'Mark reviewed', exact: true }).click();
    await page.getByRole('button', { name: 'Reviewed ✓', exact: true }).waitFor();
    const csvDownloadPromise = page.waitForEvent('download', { timeout: TIMEOUT_MS });
    await page.getByRole('button', { name: 'Download CSV', exact: true }).click();
    const csvDownload = await csvDownloadPromise;
    if (
      !/^[a-z0-9-]+-session-results-\d{4}-\d{2}-\d{2}\.csv$/.test(csvDownload.suggestedFilename())
    ) {
      throw new Error('facilitator CSV filename is incorrect');
    }
    const csvPath = await csvDownload.path();
    if (!csvPath) throw new Error('facilitator CSV download has no local path');
    const csv = readFileSync(csvPath, 'utf8');
    for (const expected of [
      'result_id',
      "'=Result E2E participant",
      'valid-device-signature',
      'matched',
      'valid',
      'yes',
    ]) {
      if (!csv.includes(expected)) throw new Error(`facilitator CSV is missing ${expected}`);
    }
    if (!csv.endsWith('\r\n')) throw new Error('facilitator CSV is not CRLF-terminated');

    const afterReview = await persistenceSnapshot(page);
    if (JSON.stringify(afterReview) !== JSON.stringify(baseline)) {
      throw new Error('result import, review, or CSV export persisted facilitator workspace data');
    }
    const storedText = JSON.stringify(afterReview);
    if (storedText.includes(PARTICIPANT) || storedText.includes(result.body.resultId)) {
      throw new Error('result participant claim or result ID entered browser persistence');
    }

    const networkText = networkPayloads.join('\n');
    for (const forbidden of [SECRET_INPUT, PARTICIPANT, result.body.resultId]) {
      if (networkText.includes(forbidden))
        throw new Error(`result data entered a network request: ${forbidden}`);
    }
    if (
      page.url().includes(result.body.resultId) ||
      page.url().includes(encodeURIComponent(PARTICIPANT))
    ) {
      throw new Error('result data entered the facilitator URL');
    }

    await page.reload({ waitUntil: 'load' });
    await page.getByText('No results opened yet', { exact: true }).waitFor({ timeout: TIMEOUT_MS });
    if (consoleErrors.length > 0) {
      throw new Error(`browser console errors: ${consoleErrors.join(' | ')}`);
    }

    log('');
    log('======================================================================');
    log('PORTABLE RESULT E2E — GREEN: captured-input play → deterministic signed');
    log('download → strict valid/duplicate/tampered import → exact Scenario/route');
    log('checks → local review → formula-safe CSV → reload-clears at desktop/375px,');
    log('with no result data added to network, URL, storage, IndexedDB, or OPFS.');
    log('======================================================================');
  } finally {
    await context?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    if (!EXTERNAL_URL) harness.stop();
  }
}

main().catch((error) => {
  console.error('✗ PORTABLE RESULT E2E FAILED:', error);
  process.exitCode = 1;
});
