import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { unzipSync } from 'fflate';
import { createAiContextExample } from '../src/lib/aiContextPack.ts';
import { buildAiEditKit } from '../src/lib/aiEditKit.ts';
import {
  aiEditKitCopySize,
  buildAiEditKitFollowUp,
  createAiEditKitCopySnapshot,
} from '../src/lib/aiEditKitFollowUp.ts';
import publicTabletopScenario from '../src/lib/publicTabletopScenario.json';
import {
  CURRENT_SCENARIO_SCHEMA_TEXT,
  STANDALONE_SCENARIO_CHANGE_SCHEMA_TEXT,
  createAiContextChangeSetExample,
} from '../src/lib/scenarioChanges/authoringContext.ts';
import { scenarioChangeTargetFingerprint } from '../src/lib/scenarioChanges/targetFingerprint.ts';
import { prepareScenarioForEmission } from '../src/lib/storage.ts';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';
import { revealScenarioHomeAiActions } from '../src/lib/testing/scenarioHomeActions.ts';
import type { Scenario } from '../src/types/scenario.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const hasFlag = (name: string): boolean => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4411);
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const SCREENSHOT_DIR = flag('screenshot-dir');
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;
const BASE_ORIGIN = new URL(BASE_URL).origin;
const decoder = new TextDecoder();

const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 900, height: 900 },
  { width: 390, height: 844 },
] as const;

const SCENARIO_ID = '90000000-0000-4000-8000-000000000101';
const PLAY_MARKER = 'PLAY_LOG_PRIVATE_MARKER';
const PROVENANCE_MARKER = 'PROVENANCE_INTERNAL_MARKER';
const PROVIDER_MARKER = 'PROVIDER_PRIVATE_MARKER';
const BROWSER_MARKER = 'BROWSER_PRIVATE_MARKER';
const ASSET_BYTES_MARKER = 'ASSET_BINARY_BYTES_PRIVATE_MARKER';
const ASSET_HASH = createHash('sha256').update(ASSET_BYTES_MARKER).digest('hex');
const ASSET_REF = `asset:${ASSET_HASH}`;

function scenarioFixture(): Scenario {
  const scenario = structuredClone(createAiContextExample().scenario);
  scenario.id = SCENARIO_ID;
  scenario.meta.title = 'Owned AI edit-kit browser proof';
  scenario.meta.description = 'A complete deterministic local Scenario used by the browser gate.';
  scenario.meta.created = '2026-08-26T08:00:00.000Z';
  scenario.meta.modified = '2026-08-26T08:05:00.000Z';
  scenario.meta.tags = ['ai edit kit', 'browser proof'];
  scenario.nodes[0].data.video = { src: ASSET_REF };
  return scenario;
}

const SOURCE_SCENARIO = scenarioFixture();
const CANONICAL_SCENARIO = prepareScenarioForEmission(SOURCE_SCENARIO);
const EXPECTED_PATHS = [
  'COPY-PASTE.txt',
  'README.md',
  'contract/cynario-scenario-change-v1.schema.json',
  'contract/cynario-v3.schema.json',
  'examples/minimal-follow-up.cynario-change',
  'instructions.md',
  'manifest.json',
  'scenario/current-scenario.json',
  'scenario/entity-index.json',
  'target.json',
].sort();

interface BrowserSnapshot {
  href: string;
  historyLength: number;
  historyState: unknown;
  storage: Record<string, string>;
}

interface DownloadCapture {
  filename: string;
  href: string;
  connectedAtClick: boolean;
  bytes: number[];
  revoked: boolean;
  connectedAfter: boolean;
}

type E2EWindow = Window & {
  __aiEditKitClipboard?: { mode: 'ok' | 'fail'; writes: string[] };
  __aiEditKitDownloads?: Array<{
    filename: string;
    href: string;
    connectedAtClick: boolean;
    blob: Blob;
    anchor: HTMLAnchorElement;
  }>;
  __aiEditKitRevoked?: string[];
  __aiEditKitAssetReads?: number;
};

function protectedProvenance(): Record<string, unknown> {
  return {
    format: 'scenario-provenance/1',
    classification: 'protected-source',
    scenarioId: SCENARIO_ID,
    sourceUrl: `https://protected.example/source?proof=${PROVENANCE_MARKER}`,
    sourceId: PROVENANCE_MARKER,
    revision: 'revision-1',
    originalScenarioId: '90000000-0000-4000-8000-000000000102',
    importedAt: '2026-08-26T08:06:00.000Z',
    publisher: { status: 'unsigned' },
  };
}

async function installBrowserStubs(
  context: BrowserContext,
  scenario = SOURCE_SCENARIO
): Promise<void> {
  await context.addInitScript(
    ({ scenario, id, playMarker, providerMarker, browserMarker }) => {
      try {
        if (!localStorage.getItem('__cynario_ai_edit_kit_e2e_seeded')) {
          localStorage.setItem('__cynario_ai_edit_kit_e2e_seeded', '1');
          localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
          localStorage.setItem(`cynario_scenario_${id}`, JSON.stringify(scenario));
          localStorage.setItem(`cynario_playlog_${id}`, JSON.stringify({ proof: playMarker }));
          localStorage.setItem('cynario_provider_settings_private', providerMarker);
          localStorage.setItem('cynario_browser_private_data', browserMarker);
        }
      } catch {
        // The init script may run against an opaque initial document.
      }

      const state = window as E2EWindow;
      state.__aiEditKitClipboard = { mode: 'ok', writes: [] };
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            const clipboard = state.__aiEditKitClipboard!;
            if (clipboard.mode === 'fail') {
              throw new DOMException('Deterministic clipboard denial', 'NotAllowedError');
            }
            clipboard.writes.push(text);
          },
        },
      });

      const blobs = new Map<string, Blob>();
      let objectUrlSequence = 0;
      state.__aiEditKitDownloads = [];
      state.__aiEditKitRevoked = [];
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: (blob: Blob) => {
          const url = `blob:ai-edit-kit-e2e-${++objectUrlSequence}`;
          blobs.set(url, blob);
          return url;
        },
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: (url: string) => {
          state.__aiEditKitRevoked!.push(url);
        },
      });
      Object.defineProperty(HTMLAnchorElement.prototype, 'click', {
        configurable: true,
        value: function (this: HTMLAnchorElement) {
          const blob = blobs.get(this.href);
          if (!blob) throw new Error(`No deterministic Blob exists for ${this.href}`);
          state.__aiEditKitDownloads!.push({
            filename: this.download,
            href: this.href,
            connectedAtClick: this.isConnected,
            blob,
            anchor: this,
          });
        },
      });

      state.__aiEditKitAssetReads = 0;
      const nativeGet = IDBObjectStore.prototype.get;
      Object.defineProperty(IDBObjectStore.prototype, 'get', {
        configurable: true,
        value: function (this: IDBObjectStore, query: IDBValidKey | IDBKeyRange) {
          if (this.name === 'assets') state.__aiEditKitAssetReads! += 1;
          return nativeGet.call(this, query);
        },
      });

      const disableDevChromeHitTesting = () => {
        const style = document.createElement('style');
        style.textContent = '#__pkbar,[data-dev-chrome]{pointer-events:none!important}';
        document.documentElement.appendChild(style);
      };
      if (document.documentElement) disableDevChromeHitTesting();
      else
        document.addEventListener('DOMContentLoaded', disableDevChromeHitTesting, { once: true });
    },
    {
      scenario,
      id: scenario.id,
      playMarker: PLAY_MARKER,
      providerMarker: PROVIDER_MARKER,
      browserMarker: BROWSER_MARKER,
    }
  );
}

async function seedAssetBytes(page: Page): Promise<void> {
  await page.evaluate(
    ({ hash, marker }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('cynario-assets', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains('assets')) {
            request.result.createObjectStore('assets', { keyPath: 'hash' });
          }
        };
        request.onerror = () => reject(request.error ?? new Error('asset database open failed'));
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('assets', 'readwrite');
          transaction.objectStore('assets').put({
            hash,
            blob: new Blob([marker], { type: 'video/mp4' }),
            type: 'video/mp4',
            size: marker.length,
            createdAt: '2026-08-26T08:07:00.000Z',
          });
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error ?? new Error('asset seed failed'));
          transaction.onabort = () => reject(transaction.error ?? new Error('asset seed aborted'));
        };
      }),
    { hash: ASSET_HASH, marker: ASSET_BYTES_MARKER }
  );
}

function attachDiagnostics(page: Page, failures: string[], requests: string[]): void {
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (text.includes('Failed to load resource')) return;
    if (!isIgnoredConsole(text)) failures.push(`console: ${text}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
  page.on('request', (request) => requests.push(request.url()));
}

async function warmup(browser: Browser): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const route of ['/scenarios/detail?id=' + SCENARIO_ID, '/builder?id=' + SCENARIO_ID]) {
    try {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle', timeout: 45_000 });
      await page.waitForTimeout(500);
    } catch {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'load', timeout: 45_000 });
      await page.waitForTimeout(1000);
    }
  }
  await context.close();
}

async function dismissOnboarding(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // The tour only appears in a fresh Builder profile.
  }
}

async function browserSnapshot(page: Page): Promise<BrowserSnapshot> {
  return page.evaluate(() => {
    const storage = Object.fromEntries(
      Array.from({ length: localStorage.length }, (_, index) => {
        const key = localStorage.key(index) ?? '';
        return [key, localStorage.getItem(key) ?? ''];
      }).sort(([left], [right]) => left.localeCompare(right))
    );
    return {
      href: location.href,
      historyLength: history.length,
      historyState: history.state === undefined ? null : structuredClone(history.state),
      storage,
    };
  });
}

async function builderProjection(page: Page): Promise<unknown> {
  return page.evaluate(async () => {
    const runtimeImport = (specifier: string) => import(/* @vite-ignore */ specifier);
    const scenarioModule = (await runtimeImport('/src/stores/scenarioStore.ts')) as {
      currentScenario: { subscribe(run: (value: unknown) => void): () => void };
    };
    const historyModule = (await runtimeImport('/src/stores/historyStore.ts')) as {
      historyStore: { subscribe(run: (value: unknown) => void): () => void };
    };
    const readStore = <T>(store: { subscribe(run: (value: T) => void): () => void }): T => {
      let value!: T;
      const unsubscribe = store.subscribe((next) => {
        value = structuredClone(next);
      });
      unsubscribe();
      return value;
    };
    const current = readStore<Scenario | null>(scenarioModule.currentScenario);
    const storedRaw = current ? localStorage.getItem(`cynario_scenario_${current.id}`) : null;
    return {
      current,
      stored: storedRaw ? JSON.parse(storedRaw) : null,
      history: readStore(historyModule.historyStore),
    };
  });
}

async function assertSurface(page: Page, selector: string, label: string): Promise<void> {
  const result = await page.evaluate((rootSelector) => {
    const root = document.querySelector<HTMLElement>(rootSelector);
    const viewportWidth = document.documentElement.clientWidth;
    const scrollWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body?.scrollWidth ?? 0,
      root?.scrollWidth ?? 0
    );
    const controls = root
      ? Array.from(
          root.querySelectorAll<HTMLElement>(
            'button, a[href], [role="button"], summary, input:not([type="hidden"]):not([type="file"]), textarea, select'
          )
        )
      : [];
    const undersized = controls
      .filter((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          style.opacity !== '0' &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom >= 0 &&
          rect.top <= innerHeight &&
          rect.right >= 0 &&
          rect.left <= innerWidth
        );
      })
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          label: (
            element.getAttribute('aria-label') ||
            element.getAttribute('title') ||
            element.textContent ||
            element.tagName
          )
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80),
          width: rect.width,
          height: rect.height,
        };
      })
      .filter((control) => control.width < 43.5 || control.height < 43.5);
    return { missing: !root, viewportWidth, scrollWidth, undersized };
  }, selector);

  assert.equal(result.missing, false, `${label} root must exist`);
  assert.ok(
    result.scrollWidth <= result.viewportWidth + 2,
    `${label} must not scroll horizontally: ${JSON.stringify(result)}`
  );
  if ((await page.viewportSize())?.width === 390) {
    assert.deepEqual(result.undersized, [], `${label} has visible controls below 44px`);
  }
}

async function assertIdentity(page: Page, expectedFingerprint: string): Promise<void> {
  assert.equal(
    (await page.locator('[data-ai-edit-kit-scenario-id]').textContent())?.trim(),
    SCENARIO_ID,
    'the modal must expose the exact saved app-owned Scenario ID'
  );
  assert.equal(
    (await page.locator('[data-ai-edit-kit-fingerprint]').textContent())?.trim(),
    expectedFingerprint,
    'the modal must expose the current canonical content fingerprint'
  );
  const modalText = await page.locator('[data-ai-edit-kit-ready]').innerText();
  assert.ok(modalText.includes('Schema'));
  assert.ok(modalText.includes('3.0'));
}

async function readDownload(page: Page, index = 0): Promise<DownloadCapture> {
  return page.evaluate(async (captureIndex) => {
    const state = window as E2EWindow;
    const capture = state.__aiEditKitDownloads?.[captureIndex];
    if (!capture) throw new Error(`missing deterministic download ${captureIndex}`);
    return {
      filename: capture.filename,
      href: capture.href,
      connectedAtClick: capture.connectedAtClick,
      bytes: Array.from(new Uint8Array(await capture.blob.arrayBuffer())),
      revoked: state.__aiEditKitRevoked?.includes(capture.href) ?? false,
      connectedAfter: capture.anchor.isConnected,
    };
  }, index);
}

function memberText(files: Record<string, Uint8Array>, path: string): string {
  const bytes = files[path];
  if (!bytes) throw new Error(`AI edit-kit ZIP is missing ${path}`);
  return decoder.decode(bytes);
}

async function proveTransferAndPackage(page: Page, expectedFingerprint: string): Promise<void> {
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page
    .locator('[data-ai-edit-kit-status]')
    .getByText('Edit context copied', { exact: false })
    .waitFor({ timeout: TIMEOUT_MS });
  const copied = await page.evaluate(
    () => (window as E2EWindow).__aiEditKitClipboard?.writes.at(-1) ?? ''
  );
  assert.ok(copied, 'the explicit copy gesture must emit the complete payload to the stub');

  await page.locator('[data-ai-edit-kit-download]').click();
  await page
    .locator('[data-ai-edit-kit-status]')
    .getByText('Downloaded', { exact: false })
    .waitFor({ timeout: TIMEOUT_MS });
  const download = await readDownload(page);
  assert.equal(download.filename, 'owned-ai-edit-kit-browser-proof-ai-edit-kit.zip');
  assert.equal(download.connectedAtClick, true, 'the temporary anchor must be connected at click');
  assert.equal(download.connectedAfter, false, 'the temporary anchor must be removed after click');
  assert.equal(download.revoked, true, 'the temporary object URL must be revoked after click');

  const members = unzipSync(new Uint8Array(download.bytes));
  assert.deepEqual(Object.keys(members).sort(), EXPECTED_PATHS, 'the ZIP tree must be exact');
  assert.equal(memberText(members, 'COPY-PASTE.txt'), copied, 'copy and ZIP payloads must match');
  assert.equal(
    memberText(members, 'contract/cynario-v3.schema.json'),
    CURRENT_SCENARIO_SCHEMA_TEXT,
    'the ZIP must contain the authoritative current Scenario schema'
  );
  assert.equal(
    memberText(members, 'contract/cynario-scenario-change-v1.schema.json'),
    STANDALONE_SCENARIO_CHANGE_SCHEMA_TEXT,
    'the ZIP must contain the authoritative standalone change-set schema'
  );
  assert.deepEqual(
    JSON.parse(memberText(members, 'examples/minimal-follow-up.cynario-change')),
    createAiContextChangeSetExample(),
    'the ZIP must contain the authoritative schema-valid follow-up example'
  );

  const currentScenario = JSON.parse(memberText(members, 'scenario/current-scenario.json'));
  assert.deepEqual(
    currentScenario,
    CANONICAL_SCENARIO,
    'the ZIP must contain the complete canonical Scenario'
  );
  assert.equal(currentScenario.id, SCENARIO_ID);
  assert.equal(
    currentScenario.nodes[0].data.video.src,
    ASSET_REF,
    'authored asset refs must remain'
  );
  assert.deepEqual(
    currentScenario.nodes.map((node: Scenario['nodes'][number]) => node.position),
    CANONICAL_SCENARIO.nodes.map((node) => node.position)
  );

  const target = JSON.parse(memberText(members, 'target.json'));
  assert.deepEqual(target, {
    scenarioId: SCENARIO_ID,
    schemaVersion: '3.0',
    baseFingerprint: expectedFingerprint,
    artifactFormat: 'cynario-scenario-change/1',
    supportedOperations: ['scene.add', 'scene.update', 'output.add', 'path.connect'],
  });
  const entityIndex = JSON.parse(memberText(members, 'scenario/entity-index.json'));
  assert.deepEqual(entityIndex.target, {
    scenarioId: SCENARIO_ID,
    schemaVersion: '3.0',
    baseFingerprint: expectedFingerprint,
  });
  assert.deepEqual(
    entityIndex.scenes.map((scene: { id: string; position: { x: number; y: number } }) => ({
      id: scene.id,
      position: scene.position,
    })),
    CANONICAL_SCENARIO.nodes.map((scene) => ({ id: scene.id, position: scene.position })),
    'entity coordinates must preserve every Scene position'
  );
  assert.deepEqual(
    entityIndex.outputs.map((output: { id: string }) => output.id),
    CANONICAL_SCENARIO.nodes.flatMap((scene) =>
      (scene.data.outputs ?? []).map((output) => output.id)
    )
  );
  assert.deepEqual(
    entityIndex.paths.map((path: { id: string }) => path.id),
    CANONICAL_SCENARIO.edges.map((path) => path.id)
  );

  const instructions = memberText(members, 'instructions.md');
  for (const operation of ['scene.add', 'scene.update', 'output.add', 'path.connect']) {
    assert.ok(instructions.includes(operation), `instructions must include ${operation}`);
  }
  assert.ok(instructions.includes('Do not return or request a `.cynario-changes.zip`'));
  for (const text of [
    instructions,
    memberText(members, 'target.json'),
    memberText(members, 'scenario/entity-index.json'),
    memberText(members, 'scenario/current-scenario.json'),
    memberText(members, 'contract/cynario-v3.schema.json'),
    memberText(members, 'contract/cynario-scenario-change-v1.schema.json'),
    memberText(members, 'examples/minimal-follow-up.cynario-change'),
  ]) {
    assert.ok(copied.includes(text), 'the clipboard payload must contain every logical kit member');
  }

  const manifest = JSON.parse(memberText(members, 'manifest.json'));
  assert.equal(manifest.format, 'cynario-ai-edit-kit/1');
  assert.equal(manifest.profile, 'edit-scenario/1');
  assert.deepEqual(manifest.target, target);
  assert.equal(
    manifest.payloadFingerprint.match(/^sha256-[a-f0-9]{64}$/)?.[0],
    manifest.payloadFingerprint
  );
  assert.equal(manifest.privacy.assetBinaryBytes, 'excluded-not-read');
  assert.equal(manifest.privacy.provenance, 'decision-input-only-never-serialized');
  assert.deepEqual(manifest.privacy.generatorAccess, {
    input: 'scenario-value-only',
    reads: [],
    network: 'none',
  });

  const allText = Object.values(members)
    .map((bytes) => decoder.decode(bytes))
    .join('\n');
  for (const marker of [
    PLAY_MARKER,
    PROVENANCE_MARKER,
    PROVIDER_MARKER,
    BROWSER_MARKER,
    ASSET_BYTES_MARKER,
  ]) {
    assert.equal(allText.includes(marker), false, `the kit must exclude ${marker}`);
  }
  assert.equal(allText.includes('scenario-provenance/1'), false);
  assert.equal(allText.includes('cynario_playlog_'), false);
  assert.equal(allText.includes('ChatGPT'), false);
  assert.equal(allText.includes('Claude'), false);
  assert.equal(allText.includes('Gemini'), false);

  await page.evaluate(() => {
    const state = window as E2EWindow;
    state.__aiEditKitClipboard!.mode = 'fail';
  });
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-copy-fallback]').waitFor({ timeout: TIMEOUT_MS });
  assert.equal(await page.locator('[data-ai-edit-kit-fallback]').inputValue(), copied);
  const selection = await page.locator('[data-ai-edit-kit-fallback]').evaluate((element) => {
    const area = element as HTMLTextAreaElement;
    return {
      active: document.activeElement === area,
      start: area.selectionStart,
      end: area.selectionEnd,
      length: area.value.length,
    };
  });
  assert.deepEqual(selection, {
    active: true,
    start: 0,
    end: selection.length,
    length: selection.length,
  });
  await page.locator('[data-ai-edit-kit-select-all]').click();
  const selectedAgain = await page.locator('[data-ai-edit-kit-fallback]').evaluate((element) => {
    const area = element as HTMLTextAreaElement;
    return [area.selectionStart, area.selectionEnd, area.value.length];
  });
  assert.deepEqual(selectedAgain, [0, selectedAgain[2], selectedAgain[2]]);
}

async function currentClipboardText(page: Page): Promise<string> {
  return page.evaluate(() => (window as E2EWindow).__aiEditKitClipboard?.writes.at(-1) ?? '');
}

function copyOption(page: Page, choice: 'full' | 'follow-up') {
  return page.locator(`[data-ai-edit-kit-option="${choice}"]`);
}

async function chooseCopyOption(page: Page, choice: 'full' | 'follow-up'): Promise<void> {
  await page
    .locator('label')
    .filter({ has: copyOption(page, choice) })
    .click();
  assert.equal(await copyOption(page, choice).isChecked(), true);
}

async function proveFollowUp(page: Page, oldFingerprint: string): Promise<void> {
  await page.locator('[data-ai-edit-kit-close]').click();
  const revised = structuredClone(SOURCE_SCENARIO);
  revised.nodes[0].data.content = 'PRIVATE_REVISED_FIXTURE_PROSE';
  const revisedFingerprint = await scenarioChangeTargetFingerprint(
    prepareScenarioForEmission(revised)
  );
  await page.evaluate((next) => {
    localStorage.setItem(`cynario_scenario_${next.id}`, JSON.stringify(next));
  }, revised);
  await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await revealScenarioHomeAiActions(page);
  await page.locator('[data-ai-edit-kit-entry]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
  assert.equal(await copyOption(page, 'follow-up').isChecked(), true);
  assert.ok(await page.locator('[data-ai-edit-kit-copy-history] time').getAttribute('datetime'));
  await assertIdentity(page, revisedFingerprint);
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.getByText('Edit context copied.', { exact: true }).waitFor();
  const text = await currentClipboardText(page);
  assert.ok(text.startsWith('CYNARIO AI EDIT KIT FOLLOW-UP'));
  assert.ok(text.includes(`"baseFingerprint":"${revisedFingerprint}"`));
  assert.ok(text.includes(`"sinceFingerprint":"${oldFingerprint}"`));
  assert.ok(text.includes(`"changed":["${revised.nodes[0].id}"]`));
  assert.ok(text.includes('ask the person for the full kit instead of guessing'));
  for (const omitted of [
    'PRIVATE_REVISED_FIXTURE_PROSE',
    'COMPLETE CANONICAL SCENARIO',
    '"$schema"',
    PLAY_MARKER,
    PROVENANCE_MARKER,
    PROVIDER_MARKER,
    BROWSER_MARKER,
    ASSET_BYTES_MARKER,
  ])
    assert.ok(!text.includes(omitted), `follow-up must exclude ${omitted}`);

  await page.locator('[data-ai-edit-kit-download]').click();
  await page
    .locator('[data-ai-edit-kit-status]')
    .getByText('Downloaded', { exact: false })
    .waitFor();
  const download = await readDownload(page);
  const members = unzipSync(new Uint8Array(download.bytes));
  assert.deepEqual(
    Object.keys(members).sort(),
    EXPECTED_PATHS,
    'ZIP stays full when follow-up is selected'
  );
  assert.ok(memberText(members, 'COPY-PASTE.txt').includes('PRIVATE_REVISED_FIXTURE_PROSE'));

  await page.evaluate((source) => {
    localStorage.setItem(`cynario_scenario_${source.id}`, JSON.stringify(source));
  }, SOURCE_SCENARIO);
}

async function proveScenarioHome(
  page: Page,
  requests: string[],
  expectedFingerprint: string,
  transferProof: boolean
): Promise<void> {
  await page.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page.getByRole('heading', { level: 1, name: SOURCE_SCENARIO.meta.title }).waitFor();
  await seedAssetBytes(page);
  await page.evaluate(() => {
    (window as E2EWindow).__aiEditKitAssetReads = 0;
  });

  await revealScenarioHomeAiActions(page);
  const entry = page.locator('[data-ai-edit-kit-entry]');
  await entry.waitFor({ state: 'visible' });
  assert.equal(
    await page.locator('[data-ai-edit-kit-modal]').count(),
    0,
    'opening must be explicit'
  );
  const entryBox = await entry.boundingBox();
  if ((await page.viewportSize())?.width === 390) {
    assert.ok(
      entryBox && entryBox.height >= 43.5,
      'Scenario Home edit-kit entry must be 44px tall'
    );
  }

  const before = await browserSnapshot(page);
  const requestStart = requests.length;
  await entry.click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
  await assertIdentity(page, expectedFingerprint);
  assert.deepEqual(
    await browserSnapshot(page),
    before,
    'Scenario Home preparation must not mutate local state or browser history'
  );
  assert.equal(
    await page.evaluate(() => (window as E2EWindow).__aiEditKitAssetReads ?? -1),
    0,
    'preparation must not read stored asset bytes'
  );
  const actionExternal = requests
    .slice(requestStart)
    .filter((url) => !url.startsWith(BASE_ORIGIN) && !url.startsWith('blob:'));
  assert.deepEqual(actionExternal, [], 'preparation must not make an external provider request');
  assert.equal(
    await page.locator('[data-ai-edit-kit-status]').innerText(),
    'AI edit kit is ready. Nothing has been copied or downloaded.'
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.hasAttribute('data-ai-edit-kit-copy')),
    true,
    'ready state must focus the first transfer action'
  );
  await assertSurface(page, '[data-ai-edit-kit-modal]', 'Scenario Home AI edit kit');
  assert.equal(await copyOption(page, 'full').isChecked(), true);
  assert.ok(
    (await page.locator('[data-ai-edit-kit-copy-history]').innerText()).includes('No previous copy')
  );
  for (const choice of ['full', 'follow-up']) {
    const size = page.locator(`[data-ai-edit-kit-size="${choice}"]`);
    assert.match(await size.innerText(), /\d characters,? about [\d,.]+ tokens/);
    const bounds = await size.boundingBox();
    assert.ok(
      bounds && bounds.y >= 0 && bounds.y + bounds.height <= (page.viewportSize()?.height ?? 0)
    );
  }

  if (transferProof) {
    await proveTransferAndPackage(page, expectedFingerprint);
    await proveFollowUp(page, expectedFingerprint);
  }

  await page.locator('[data-ai-edit-kit-close]').click();
  await page.locator('[data-ai-edit-kit-modal]').waitFor({ state: 'detached' });
  assert.equal(
    await entry.evaluate((element) => document.activeElement === element),
    true,
    'closing must restore focus to the Scenario Home entry'
  );
}

async function proveBuilder(
  page: Page,
  requests: string[],
  expectedFingerprint: string
): Promise<void> {
  await page.goto(`${BASE_URL}/builder?id=${SCENARIO_ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  if ((await page.viewportSize())?.width === 390) {
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('button', { name: 'Full editor', exact: true }).click();
  }
  await page.locator(`[data-scenario-builder][data-scenario-id="${SCENARIO_ID}"]`).waitFor({
    state: 'attached',
    timeout: TIMEOUT_MS,
  });
  await dismissOnboarding(page);
  await page.waitForTimeout(750);

  await page.getByRole('button', { name: /App menu/ }).click();
  const menuAction = page.locator('[data-ai-edit-kit-menu-action]');
  await menuAction.waitFor({ state: 'visible' });
  if ((await page.viewportSize())?.width === 390) {
    const entrance = await menuAction.evaluate(async (element) => {
      const menu = element.closest<HTMLElement>('[role="menu"]');
      if (!menu) throw new Error('Builder edit-kit action must belong to its menu');
      // Flush layout before collecting the real containing-menu entrance animation.
      menu.getBoundingClientRect();
      const animations = menu.getAnimations();
      const snapshot = () => ({
        connected: element.isConnected && menu.isConnected,
        rectangle: element.getBoundingClientRect().toJSON(),
        viewport: { width: innerWidth, height: innerHeight },
        transform: getComputedStyle(menu).transform,
        animations: animations.map((animation) => ({
          name: animation instanceof CSSAnimation ? animation.animationName : 'animation',
          playState: animation.playState,
          currentTime: animation.currentTime === null ? null : String(animation.currentTime),
          progress: animation.effect?.getComputedTiming().progress ?? null,
        })),
      });
      const before = snapshot();
      let timer: number | undefined;
      try {
        await Promise.race([
          Promise.all(animations.map((animation) => animation.finished)),
          new Promise<never>((_, reject) => {
            timer = window.setTimeout(
              () =>
                reject(
                  new Error(
                    `Builder menu entrance did not settle within 5000ms: ${JSON.stringify(snapshot())}`
                  )
                ),
              5000
            );
          }),
        ]);
      } catch (error) {
        throw new Error(
          `Builder menu entrance failed: ${String(error)}; ${JSON.stringify({ before, current: snapshot() })}`
        );
      } finally {
        window.clearTimeout(timer);
      }
      return { before, settled: snapshot() };
    });
    const box = await menuAction.boundingBox();
    const geometry = { box, viewport: await page.viewportSize(), entrance };
    assert.ok(
      box && box.height >= 43.5,
      `Builder edit-kit menu action must be 44px tall: ${JSON.stringify(geometry)}`
    );
    console.log('[ok] Builder edit-kit menu settled geometry:', JSON.stringify(geometry));
  }

  const beforeBrowser = await browserSnapshot(page);
  const beforeBuilder = await builderProjection(page);
  const requestStart = requests.length;
  await menuAction.click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
  await assertIdentity(page, expectedFingerprint);
  assert.deepEqual(
    await builderProjection(page),
    beforeBuilder,
    'Builder preparation must not mutate Scenario state or undo/redo history'
  );
  assert.deepEqual(
    await browserSnapshot(page),
    beforeBrowser,
    'Builder preparation must not mutate local storage or browser history'
  );
  const actionExternal = requests
    .slice(requestStart)
    .filter((url) => !url.startsWith(BASE_ORIGIN) && !url.startsWith('blob:'));
  assert.deepEqual(
    actionExternal,
    [],
    'Builder preparation must not make an external provider request'
  );
  await assertSurface(page, '[data-ai-edit-kit-modal]', 'Builder AI edit kit');
  await page.locator('[data-ai-edit-kit-close]').click();
  await page.locator('[data-ai-edit-kit-modal]').waitFor({ state: 'detached' });
  assert.equal(
    await page
      .locator('[data-builder-app-menu-trigger]')
      .evaluate((element) => document.activeElement === element),
    true,
    'closing must restore focus to the stable Builder app-menu trigger'
  );
}

async function setProvenance(page: Page, value: unknown | null): Promise<void> {
  await page.evaluate(
    ({ key, next }) => {
      if (next === null) localStorage.removeItem(key);
      else localStorage.setItem(key, typeof next === 'string' ? next : JSON.stringify(next));
    },
    { key: `cynario_scenario_provenance_${SCENARIO_ID}`, next: value }
  );
}

async function clipboardWriteCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as E2EWindow).__aiEditKitClipboard?.writes.length ?? 0);
}

async function downloadCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as E2EWindow).__aiEditKitDownloads?.length ?? 0);
}

async function proveProtectedHandling(page: Page): Promise<void> {
  await page.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await setProvenance(page, protectedProvenance());
  await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await revealScenarioHomeAiActions(page);
  const entry = page.locator('[data-ai-edit-kit-entry]');
  await entry.click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
  await page.locator('[data-ai-edit-kit-protected]').waitFor();
  assert.equal(
    await page.locator('[data-ai-edit-kit-disclosure]').count(),
    0,
    'preparation must not ask for transfer authorization'
  );

  const copyBefore = await clipboardWriteCount(page);
  const historyBefore = (await browserSnapshot(page)).storage;
  await chooseCopyOption(page, 'full');
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-disclosure]').waitFor();
  assert.equal(
    await page.evaluate(() =>
      document.activeElement?.hasAttribute('data-ai-edit-kit-disclosure-confirm')
    ),
    true,
    'protected disclosure must focus its confirm action'
  );
  await page.locator('[data-ai-edit-kit-disclosure-cancel]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor();
  assert.equal(await clipboardWriteCount(page), copyBefore, 'cancelled copy must transfer nothing');
  assert.deepEqual(
    (await browserSnapshot(page)).storage,
    historyBefore,
    'cancelled copy must not write a baseline'
  );
  assert.ok(
    (await page.locator('[data-ai-edit-kit-status]').innerText()).includes('Copy cancelled')
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.hasAttribute('data-ai-edit-kit-copy')),
    true,
    'cancelled copy must restore focus to Copy'
  );

  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-disclosure-confirm]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor();
  assert.equal(
    await clipboardWriteCount(page),
    copyBefore + 1,
    'confirmed copy must transfer once'
  );

  await chooseCopyOption(page, 'follow-up');
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-disclosure]').waitFor();
  assert.ok(
    (await page.locator('[data-ai-edit-kit-disclosure]').innerText()).includes(
      'It does not include the complete Scenario.'
    ),
    'the follow-up confirmation must disclose the contents of this copy'
  );
  assert.equal(
    await clipboardWriteCount(page),
    copyBefore + 1,
    'follow-up also requires confirmation'
  );
  await page.locator('[data-ai-edit-kit-disclosure-confirm]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor();
  assert.equal(await clipboardWriteCount(page), copyBefore + 2);
  assert.ok((await currentClipboardText(page)).startsWith('CYNARIO AI EDIT KIT FOLLOW-UP'));

  const downloadsBefore = await downloadCount(page);
  await page.locator('[data-ai-edit-kit-download]').click();
  await page.locator('[data-ai-edit-kit-disclosure]').waitFor();
  await page.locator('[data-ai-edit-kit-disclosure-cancel]').click();
  assert.equal(
    await downloadCount(page),
    downloadsBefore,
    'cancelled download must transfer nothing'
  );
  assert.ok(
    (await page.locator('[data-ai-edit-kit-status]').innerText()).includes('Download cancelled')
  );

  await page.locator('[data-ai-edit-kit-download]').click();
  await page.locator('[data-ai-edit-kit-disclosure-confirm]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor();
  assert.equal(
    await downloadCount(page),
    downloadsBefore + 1,
    'confirmed download must transfer once'
  );

  await setProvenance(page, null);
  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-disclosure]').waitFor();
  assert.ok(
    (await page.locator('[data-ai-edit-kit-disclosure]').innerText()).includes(
      'A later transfer requires a new decision.'
    ),
    'a prepared protected kit must stay protected if its provenance record later disappears'
  );
  await page.locator('[data-ai-edit-kit-disclosure-cancel]').click();

  await page.locator('[data-ai-edit-kit-copy]').click();
  await page.locator('[data-ai-edit-kit-disclosure]').waitFor();
  assert.ok(
    (await page.locator('[data-ai-edit-kit-disclosure]').innerText()).includes(
      'A later transfer requires a new decision.'
    ),
    'every later transfer must require a fresh protected-source decision'
  );
  await page.locator('[data-ai-edit-kit-disclosure-cancel]').click();
  await page.locator('[data-ai-edit-kit-close]').click();

  await setProvenance(page, '{corrupt provenance');
  await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await revealScenarioHomeAiActions(page);
  await page.locator('[data-ai-edit-kit-entry]').click();
  await page.locator('[data-ai-edit-kit-unavailable]').waitFor({ timeout: TIMEOUT_MS });
  assert.equal(await page.locator('[data-ai-edit-kit-copy]').count(), 0);
  assert.equal(await page.locator('[data-ai-edit-kit-download]').count(), 0);
  await page.locator('[data-ai-edit-kit-close]').click();

  await setProvenance(page, null);
  await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await page.evaluate((protectedKey) => {
    const nativeGet = Storage.prototype.getItem;
    Object.defineProperty(Storage.prototype, 'getItem', {
      configurable: true,
      value: function (this: Storage, key: string) {
        if (key === protectedKey) throw new DOMException('Storage unavailable', 'SecurityError');
        return nativeGet.call(this, key);
      },
    });
  }, `cynario_scenario_provenance_${SCENARIO_ID}`);
  await revealScenarioHomeAiActions(page);
  await page.locator('[data-ai-edit-kit-entry]').click();
  await page.locator('[data-ai-edit-kit-unavailable]').waitFor({ timeout: TIMEOUT_MS });
  assert.equal(await page.locator('[data-ai-edit-kit-copy]').count(), 0);
  assert.equal(await page.locator('[data-ai-edit-kit-download]').count(), 0);
}

async function verifyViewport(browser: Browser, width: number, height: number): Promise<void> {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  await installBrowserStubs(context);
  const page = await context.newPage();
  const failures: string[] = [];
  const requests: string[] = [];
  attachDiagnostics(page, failures, requests);

  try {
    const expectedFingerprint = await scenarioChangeTargetFingerprint(CANONICAL_SCENARIO);
    await proveScenarioHome(page, requests, expectedFingerprint, width === 1280);
    await proveBuilder(page, requests, expectedFingerprint);
    if (width === 1280) await proveProtectedHandling(page);
    assert.deepEqual(failures, [], `${width}x${height} emitted browser diagnostics`);
    console.log(`[ok] AI edit kit ${width}x${height}`);
  } finally {
    await context.close();
  }
}

async function captureTabletopScreenshots(browser: Browser, directory: string): Promise<void> {
  const scenario = publicTabletopScenario as Scenario;
  const kit = await buildAiEditKit(scenario);
  const snapshot = await createAiEditKitCopySnapshot(kit);
  console.log(
    '[ok] Technical IR Tabletop clipboard sizes:',
    JSON.stringify({
      full: aiEditKitCopySize(kit.copyText),
      followUp: aiEditKitCopySize(buildAiEditKitFollowUp(kit, snapshot)),
      followUpAfterCopy: aiEditKitCopySize(buildAiEditKitFollowUp(kit, snapshot, snapshot)),
    })
  );
  await mkdir(directory, { recursive: true });
  for (const { width, height } of VIEWPORTS.filter((viewport) => viewport.width !== 900)) {
    const context = await browser.newContext({
      viewport: { width, height },
      ...(width === 390 ? { isMobile: true, hasTouch: true } : {}),
    });
    try {
      await installBrowserStubs(context, scenario);
      const page = await context.newPage();
      await page.goto(`${BASE_URL}/scenarios/detail?id=${scenario.id}`, {
        waitUntil: 'networkidle',
        timeout: TIMEOUT_MS,
      });
      await revealScenarioHomeAiActions(page);
      const entry = page.locator('[data-ai-edit-kit-entry]');
      await entry.click();
      await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
      if (width === 390) {
        await page.locator('[data-ai-edit-kit-copy]').click();
        await page.getByText('Edit context copied.', { exact: true }).waitFor();
        await page.locator('[data-ai-edit-kit-close]').click();
        await entry.click();
        await page.locator('[data-ai-edit-kit-ready]').waitFor({ timeout: TIMEOUT_MS });
        assert.equal(await copyOption(page, 'follow-up').isChecked(), true);
      }
      await page.screenshot({
        path: join(directory, `edit-kit-follow-up-${width}.png`),
        animations: 'disabled',
      });
    } finally {
      await context.close();
    }
  }
}

async function main(): Promise<void> {
  assert.equal(CANONICAL_SCENARIO.id, SCENARIO_ID);
  assert.equal(CANONICAL_SCENARIO.version, '3.0');
  assert.equal(CANONICAL_SCENARIO.nodes[0].data.video?.src, ASSET_REF);

  await harness.start();
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    await warmup(browser);
    if (SCREENSHOT_DIR) await captureTabletopScreenshots(browser, SCREENSHOT_DIR);
    for (const viewport of VIEWPORTS) {
      await harness.ensureAlive(() => warmup(browser));
      await verifyViewport(browser, viewport.width, viewport.height);
    }
    console.log('[ok] AI edit-kit browser gate passed.');
  } finally {
    await browser.close();
    harness.stop();
  }
}

main().catch((error) => {
  console.error('[fail] AI edit-kit browser gate:', error);
  harness.stop();
  process.exitCode = 1;
});
