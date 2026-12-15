import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, mkdtempSync, openSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL as NodeURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import type { Browser, BrowserContext, Download, Page } from 'playwright';
import type { Readable } from 'node:stream';
import {
  RECOVERY_CORRUPT_BODY,
  RECOVERY_FIXTURE_ID,
  RECOVERY_FIXTURE_PIPE_MAX_BYTES,
  RECOVERY_FIXTURE_RUN,
  RECOVERY_FORMAT,
  RECOVERY_MAX_BYTES,
  RECOVERY_NOTES,
  RECOVERY_VARIANTS,
  type RecoveryArtifact,
  type RecoveryFixture,
} from './presentation-audit-csp-fixtures';

const EXECUTION_MS = 60_000;
const CLEANUP_MS = 15_000;
const ROUTE = '/scenarios/recovery';
const DISPOSAL_ROUTE = '/__recovery_disposal_blank';
/** Descriptive raw evidence name: path-safe words, `raw-evidence`, then the run id's last 6 digits. */
const rawEvidenceName = (runId: string) =>
  new RegExp(`^[a-z0-9-]+-presented-raw-evidence-${runId.slice(-6)}\\.json$`);
const DISPOSAL_HTML = '<!doctype html><meta charset="utf-8"><title></title>';
const PROBE = '__cynarioRecoveryBoundary';
const ARTIFACTS: readonly RecoveryArtifact[] = [
  'selection',
  'events',
  'play',
  'mode',
  'timer',
  'lineage',
  'scenario',
];
const ARTIFACT_LABELS: Record<RecoveryArtifact, string> = {
  selection: 'Selected presentation reference',
  events: 'Recorded presentation events',
  play: 'Facilitated saved PlayLog',
  mode: 'Saved Mode checkpoint',
  timer: 'Saved timer checkpoint',
  lineage: 'Latest saved preparation/transfer metadata',
  scenario: 'Matching saved Scenario content',
};
const VIEWPORTS = [
  { width: 1280, height: 900, label: 'desktop' },
  { width: 390, height: 844, label: 'mobile' },
] as const;

type Stage =
  | 'SETUP'
  | 'FIXTURES'
  | 'CONTEXT'
  | 'ENTRY'
  | 'HISTORY'
  | 'DISCLOSURE'
  | 'CANCEL'
  | 'REPORT'
  | 'CONSENT'
  | 'DOWNLOAD'
  | 'CONTENTS'
  | 'PRESERVATION'
  | 'DISPOSE'
  | 'CLEANUP';
type FailureCode =
  | 'BUDGET'
  | 'FIXTURE'
  | 'GUARD'
  | 'ASSERTION'
  | 'DOWNLOAD'
  | 'CLEANUP'
  | 'OPERATION';
interface Counters {
  outbound: number;
  websocket: number;
  pageerror: number;
  console: number;
  http: number;
  requestfailed: number;
  route: number;
  popup: number;
  unexpectedDownload: number;
}
type EntrySubstage = 'NOT_ENTERED' | 'NAVIGATION' | 'CAPTURE_READY' | 'HEADING' | 'BOUNDARY';
type DisposeSubstage = 'NOT_ENTERED' | 'NAVIGATE_BLANK' | 'BOUNDARY_REPORT' | 'CONTEXT_CLOSE';
type DiagnosticMs = number | 'NOT_ENTERED' | 'OUT_OF_RANGE';
interface EntryDiagnostic {
  readonly entrySubstage: EntrySubstage;
  readonly entryStartedMs: DiagnosticMs;
  readonly entrySubstageStartedMs: DiagnosticMs;
  readonly guardMask: number;
  readonly disposeSubstage: DisposeSubstage;
  readonly disposeStartedMs: DiagnosticMs;
  readonly disposeSubstageStartedMs: DiagnosticMs;
  readonly disposeReportSeen: 0 | 1;
}
interface Failure {
  code: FailureCode;
  stage: Stage;
  caseId: string;
  diagnostic: EntryDiagnostic;
}
// Stable diagnostic bits, ORed across all existing guards; never serialize counter contents.
const GUARD_DIAGNOSTIC_BITS = [
  ['outbound', 1],
  ['websocket', 2],
  ['pageerror', 4],
  ['console', 8],
  ['http', 16],
  ['requestfailed', 32],
  ['route', 64],
  ['popup', 128],
  ['unexpectedDownload', 256],
] as const;
interface Boundary {
  installed: boolean;
  beforeScripts: boolean;
  setItem: number;
  removeItem: number;
  clear: number;
  hooksIntact: boolean;
  storageUnchanged: boolean;
  anchorCount: number;
  anchorHref: string | null;
  anchorFilename: string | null;
  confirmed: number;
  violations: number;
}
type BoundaryProof = Pick<
  Boundary,
  | 'installed'
  | 'beforeScripts'
  | 'setItem'
  | 'removeItem'
  | 'clear'
  | 'hooksIntact'
  | 'storageUnchanged'
  | 'violations'
>;
const DISPOSAL_REPORT_PREFIX = 'RECOVERY_DISPOSAL_BOUNDARY ';
interface Probe {
  snapshot(): Boundary;
  armDisposal(): boolean;
  arm(filename: string): boolean;
}

// Only finite comparison results cross the unloading document boundary; never source strings.
function parseDisposalBoundary(text: string, generation: number): BoundaryProof | null {
  if (text.length > 1024 || !text.startsWith(DISPOSAL_REPORT_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(text.slice(DISPOSAL_REPORT_PREFIX.length));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const value = parsed as Record<string, unknown>;
    const booleans = ['installed', 'beforeScripts', 'hooksIntact', 'storageUnchanged'] as const;
    const counters = ['setItem', 'removeItem', 'clear', 'violations'] as const;
    const keys = [...booleans, ...counters, 'generation', 'ownedDocument', 'trustedPagehide'];
    if (
      Object.keys(value).sort().join(',') !== keys.sort().join(',') ||
      !Number.isInteger(generation) ||
      generation < 1 ||
      generation > 10 ||
      value.generation !== generation ||
      value.ownedDocument !== true ||
      value.trustedPagehide !== true ||
      !booleans.every((key) => typeof value[key] === 'boolean') ||
      !counters.every((key) => value[key] === 0 || value[key] === 1)
    )
      return null;
    return Object.freeze(value) as unknown as BoundaryProof;
  } catch {
    return null;
  }
}
interface Disclosed {
  fields: Record<string, string>;
  coverage: string[][];
  flags: string[];
}
export interface RecoveryCaseReceipt {
  readonly caseId: string;
  readonly status: 'passed';
  readonly events: 4 | 6;
  readonly occurrences: 2 | 3;
  readonly downloadedBytes: number;
  readonly captureSha256: string;
}
export interface RecoverySuiteReceipt {
  readonly status: 'passed';
  readonly cases: readonly RecoveryCaseReceipt[];
  readonly elapsedMs: number;
  readonly evidence: 'built-dist-synthetic-origin';
  readonly disclosedDigestCompared: false;
}
export interface RecoverySuiteOptions {
  browser: Browser;
  origin: string;
  productionHeaders: Readonly<Record<string, string>>;
  readProductionAsset(pathname: string): { body: Buffer; contentType: string } | null;
}

function sha256(bytes: string | Buffer): string {
  return `sha256-${createHash('sha256').update(bytes).digest('hex')}`;
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('RECOVERY_SHAPE');
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return isDeepStrictEqual(Object.keys(value).sort(), [...keys].sort());
}

/** Native storage and anchor observation only: no application modules, consent or sink replacement. */
function installBoundary(input: {
  origin: string;
  path: string;
  entries: Array<[string, string]>;
  probe: string;
  generation: number;
  reportPrefix: string;
}): void {
  if (location.origin !== input.origin || location.pathname !== input.path || window !== window.top)
    return;
  const sourceDocument = document;
  const report = console.debug.bind(console);
  const serialize = JSON.stringify;
  let disposalArmed = false;
  const native = {
    setItem: Storage.prototype.setItem,
    removeItem: Storage.prototype.removeItem,
    clear: Storage.prototype.clear,
    getItem: Storage.prototype.getItem,
    key: Storage.prototype.key,
  };
  const counters = { setItem: 0, removeItem: 0, clear: 0 };
  let installed = false;
  const beforeScripts = document.readyState === 'loading';
  let violations = 0;
  let filename: string | null = null;
  let armed = false;
  let confirmed = 0;
  let anchorCount = 0;
  let anchorHref: string | null = null;
  let anchorFilename: string | null = null;
  function stored(storage: Storage): Array<[string, string | null]> {
    const rows: Array<[string, string | null]> = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = native.key.call(storage, index);
      if (key === null) throw new Error('RECOVERY_STORAGE_ENUMERATION');
      rows.push([key, native.getItem.call(storage, key)]);
    }
    return rows.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }
  // Fresh contexts must be empty. Do not clear or silently absorb unexpected preexisting storage.
  if (localStorage.length !== 0 || sessionStorage.length !== 0)
    throw new Error('RECOVERY_NONEMPTY_CONTEXT');
  for (const [key, value] of input.entries) native.setItem.call(localStorage, key, value);
  const localBefore = JSON.stringify(stored(localStorage));
  const sessionBefore = JSON.stringify(stored(sessionStorage));
  const expected = [...input.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (localBefore !== JSON.stringify(expected) || sessionBefore !== '[]')
    throw new Error('RECOVERY_SEED_PRESERVATION');
  const wrappers = {
    setItem(this: Storage, key: string, value: string) {
      counters.setItem += 1;
      return native.setItem.call(this, key, value);
    },
    removeItem(this: Storage, key: string) {
      counters.removeItem += 1;
      return native.removeItem.call(this, key);
    },
    clear(this: Storage) {
      counters.clear += 1;
      return native.clear.call(this);
    },
  };
  for (const method of ['setItem', 'removeItem', 'clear'] as const) {
    Object.defineProperty(Storage.prototype, method, {
      ...Object.getOwnPropertyDescriptor(Storage.prototype, method),
      value: wrappers[method],
    });
  }
  installed = true;
  const snapshot = (): Boundary => {
    let storageUnchanged = false;
    try {
      storageUnchanged =
        JSON.stringify(stored(localStorage)) === localBefore &&
        JSON.stringify(stored(sessionStorage)) === sessionBefore;
    } catch {
      /* Observation failure remains false. */
    }
    return {
      installed,
      beforeScripts,
      ...counters,
      hooksIntact:
        Storage.prototype.setItem === wrappers.setItem &&
        Storage.prototype.removeItem === wrappers.removeItem &&
        Storage.prototype.clear === wrappers.clear,
      storageUnchanged,
      anchorCount,
      anchorHref,
      anchorFilename,
      confirmed,
      violations,
    };
  };
  Object.defineProperty(window, input.probe, {
    configurable: false,
    writable: false,
    value: Object.freeze({
      snapshot,
      armDisposal(): boolean {
        if (disposalArmed) return false;
        disposalArmed = true;
        // Armed by the final live preservation RPC, after the application's synchronous
        // pagehide disposal listener has been registered. No microtask-order assumption.
        window.addEventListener(
          'pagehide',
          (event) => {
            const value = snapshot();
            report(
              input.reportPrefix +
                serialize({
                  generation: input.generation,
                  ownedDocument:
                    window === window.top &&
                    event.target === sourceDocument &&
                    event.currentTarget === window &&
                    location.origin === input.origin &&
                    location.pathname === input.path,
                  trustedPagehide: event.isTrusted,
                  installed: value.installed,
                  beforeScripts: value.beforeScripts,
                  hooksIntact: value.hooksIntact,
                  storageUnchanged: value.storageUnchanged,
                  // Preserve precisely the zero/nonzero predicates, not unbounded operation counts.
                  setItem: value.setItem === 0 ? 0 : 1,
                  removeItem: value.removeItem === 0 ? 0 : 1,
                  clear: value.clear === 0 ? 0 : 1,
                  violations: value.violations === 0 ? 0 : 1,
                })
            );
          },
          { once: true }
        );
        return true;
      },
      arm(value: string): boolean {
        if (armed || filename !== null || anchorCount !== 0 || confirmed !== 0) return false;
        filename = value;
        armed = true;
        return true;
      },
    }),
  });
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const confirm = target?.closest<HTMLButtonElement>('[data-audit-confirm]');
      if (confirm && !confirm.disabled) {
        const scope = document.querySelector('[data-audit-confirmation="scope"]');
        const checkbox = scope?.querySelector<HTMLInputElement>('[data-audit-acknowledge]');
        if (!event.isTrusted || !armed || !scope || !checkbox?.checked) violations += 1;
        else confirmed += 1;
      }
      const anchor = target?.closest<HTMLAnchorElement>('a[download]');
      if (!anchor) return;
      anchorCount += 1;
      if (anchorCount === 1) {
        anchorHref = anchor.href;
        anchorFilename = anchor.download;
      }
      if (
        !armed ||
        confirmed !== 1 ||
        anchorCount !== 1 ||
        anchor.download !== filename ||
        !anchor.href.startsWith(`blob:${input.origin}/`)
      )
        violations += 1;
      armed = false;
    },
    { capture: true, passive: true }
  );
}

export { installBoundary, parseDisposalBoundary };

export async function runPresentationAuditCspSuite(
  options: RecoverySuiteOptions
): Promise<RecoverySuiteReceipt> {
  // This clock belongs ONLY to recovery. The caller's 480-second BUILD timeout is unrelated.
  const started = performance.now();
  const executionDeadline = started + EXECUTION_MS;
  const cleanupDeadline = executionDeadline + CLEANUP_MS;
  let stage: Stage = 'SETUP';
  let caseId = 'setup';
  let entrySubstage: EntrySubstage = 'NOT_ENTERED';
  let entryStartedMs: DiagnosticMs = 'NOT_ENTERED';
  let entrySubstageStartedMs: DiagnosticMs = 'NOT_ENTERED';
  let disposeSubstage: DisposeSubstage = 'NOT_ENTERED';
  let disposeStartedMs: DiagnosticMs = 'NOT_ENTERED';
  let disposeSubstageStartedMs: DiagnosticMs = 'NOT_ENTERED';
  let disposeReportSeen: 0 | 1 = 0;
  let disposeDiagnosticGeneration = 0;
  let cleanupDiagnostic: EntryDiagnostic | null = null;
  let stopped = false;
  let cleanupFailed = false;
  let first: Failure | null = null;
  let scratch: string | null = null;
  let rawPath: string | null = null;
  let rawFd: number | null = null;
  let stream: Readable | null = null;
  let child: ChildProcess | null = null;
  let childClosed: Promise<void> | null = null;
  const contexts = new Set<BrowserContext>();
  const creatingContexts = new Set<Promise<BrowserContext>>();
  const downloads = new Set<Download>();
  const pendingCancellations = new Set<Promise<unknown>>();
  const guards: Counters[] = [];
  const receipts: RecoveryCaseReceipt[] = [];

  function diagnosticElapsedMs(): DiagnosticMs {
    const elapsed = performance.now() - started;
    // Validate before flooring: out-of-range values remain explicit, never clamped.
    return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= EXECUTION_MS + CLEANUP_MS
      ? Math.floor(elapsed)
      : 'OUT_OF_RANGE';
  }
  function enterSubstage(value: Exclude<EntrySubstage, 'NOT_ENTERED'>): void {
    entrySubstage = value;
    entrySubstageStartedMs = diagnosticElapsedMs();
  }
  function enterDisposeSubstage(value: Exclude<DisposeSubstage, 'NOT_ENTERED'>): void {
    const elapsed = diagnosticElapsedMs();
    if (disposeStartedMs === 'NOT_ENTERED') disposeStartedMs = elapsed;
    disposeSubstage = value;
    disposeSubstageStartedMs = elapsed;
  }
  function snapshotDiagnostic(): EntryDiagnostic {
    let guardMask = 0;
    for (const guard of guards) {
      for (const [counter, bit] of GUARD_DIAGNOSTIC_BITS) {
        if (guard[counter] !== 0) guardMask |= bit;
      }
    }
    // OR of these nine fixed bits is always an integer in 0..511.
    return Object.freeze({
      entrySubstage,
      entryStartedMs,
      entrySubstageStartedMs,
      guardMask,
      disposeSubstage,
      disposeStartedMs,
      disposeSubstageStartedMs,
      disposeReportSeen,
    });
  }
  function failure(code: FailureCode): Failure {
    return { code, stage, caseId, diagnostic: cleanupDiagnostic ?? snapshotDiagnostic() };
  }
  function fail(code: FailureCode): never {
    first ??= failure(code);
    throw new Error(`RECOVERY_${code}`);
  }
  function require(condition: unknown, code: FailureCode = 'ASSERTION'): asserts condition {
    if (!condition) fail(code);
  }
  function remaining(): number {
    const left = Math.floor(executionDeadline - performance.now());
    if (stopped || left <= 0) fail('BUDGET');
    return left;
  }
  async function step<T>(operation: () => Promise<T>): Promise<T> {
    const timeout = remaining();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            stopped = true;
            first ??= failure('BUDGET');
            reject(new Error('RECOVERY_BUDGET'));
          }, timeout);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  function cleanGuard(guard: Counters): void {
    require(Object.values(guard).every((value) => value === 0), 'GUARD');
  }
  function cleanBoundary(value: BoundaryProof): void {
    if (
      !(
        value.installed &&
        value.beforeScripts &&
        value.hooksIntact &&
        value.storageUnchanged &&
        value.setItem === 0 &&
        value.removeItem === 0 &&
        value.clear === 0 &&
        value.violations === 0
      )
    ) {
      console.error(
        `RECOVERY_BOUNDARY_DIAGNOSTIC ${JSON.stringify({
          probePresent: true,
          installed: !!value.installed,
          beforeScripts: !!value.beforeScripts,
          hooksIntact: !!value.hooksIntact,
          storageUnchanged: !!value.storageUnchanged,
          setItemNonzero: value.setItem !== 0,
          removeItemNonzero: value.removeItem !== 0,
          clearNonzero: value.clear !== 0,
          violationsNonzero: value.violations !== 0,
        })}`
      );
    }
    require(value.installed &&
      value.beforeScripts &&
      value.hooksIntact &&
      value.storageUnchanged &&
      value.setItem === 0 &&
      value.removeItem === 0 &&
      value.clear === 0 &&
      value.violations === 0, 'GUARD');
  }
  async function boundary(page: Page, armDisposal = false): Promise<Boundary> {
    const value = await step(() =>
      page.evaluate(
        ({ key, armDisposal }) => {
          const probe = (window as unknown as Record<string, Probe>)[key];
          if (!probe || (armDisposal && !probe.armDisposal())) return null;
          return probe.snapshot();
        },
        { key: PROBE, armDisposal }
      )
    );
    if (!value) {
      console.error('RECOVERY_BOUNDARY_DIAGNOSTIC {"probePresent":false}');
    }
    require(value, 'GUARD');
    cleanBoundary(value);
    return value;
  }
  function removeRaw(): void {
    if (rawFd !== null) {
      closeSync(rawFd);
      rawFd = null;
    }
    if (rawPath !== null) {
      rmSync(rawPath, { force: true });
      rawPath = null;
    }
  }
  function cancelUnexpected(download: Download): void {
    const pending = download
      .cancel()
      .catch(() => {})
      .then(() => download.delete().catch(() => {}));
    pendingCancellations.add(pending);
    void pending.finally(() => pendingCancellations.delete(pending));
  }

  async function fixtures(): Promise<RecoveryFixture[]> {
    stage = 'FIXTURES';
    const filename = fileURLToPath(
      new NodeURL('./presentation-audit-csp-fixtures.ts', import.meta.url)
    );
    const output: Buffer[] = [];
    let outputBytes = 0;
    let diagnosticBytes = 0;
    let failed = false;
    const generated = new Promise<RecoveryFixture[]>((resolve, reject) => {
      child = spawn(process.execPath, [filename, '--synthetic-fixtures'], {
        cwd: dirname(dirname(filename)),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: process.env,
      });
      childClosed = new Promise<void>((done) => {
        child!.once('close', () => done());
      });
      child.stdout!.on('data', (chunk: Buffer) => {
        outputBytes += chunk.length;
        if (outputBytes > RECOVERY_FIXTURE_PIPE_MAX_BYTES) {
          failed = true;
          child?.kill('SIGKILL');
        } else if (!failed) output.push(Buffer.from(chunk));
      });
      // Consume but never echo raw synthetic module/serializer diagnostics.
      child.stderr!.on('data', (chunk: Buffer) => {
        diagnosticBytes += chunk.length;
        if (diagnosticBytes > 64 * 1024) {
          failed = true;
          child?.kill('SIGKILL');
        }
      });
      child.once('error', () => {
        failed = true;
        reject(new Error('RECOVERY_FIXTURE'));
      });
      child.once('close', (code) => {
        if (failed || code !== 0 || outputBytes === 0) return reject(new Error('RECOVERY_FIXTURE'));
        try {
          resolve(JSON.parse(Buffer.concat(output).toString('utf8')) as RecoveryFixture[]);
        } catch {
          reject(new Error('RECOVERY_FIXTURE'));
        } finally {
          for (const buffer of output) buffer.fill(0);
          output.length = 0;
        }
      });
    });
    const result = await step(() => generated);
    require(Array.isArray(result) && result.length === 5, 'FIXTURE');
    for (const [index, fixture] of result.entries()) {
      require(fixture.variant === RECOVERY_VARIANTS[index] &&
        fixture.scenarioId === RECOVERY_FIXTURE_ID &&
        fixture.runId === RECOVERY_FIXTURE_RUN &&
        Array.isArray(fixture.entries), 'FIXTURE');
      require(fixture.eventCount === (index === 0 ? 4 : 6) &&
        fixture.occurrenceCount === (index === 0 ? 2 : 3), 'FIXTURE');
      require(fixture.entries.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 2 &&
          typeof row[0] === 'string' &&
          typeof row[1] === 'string'
      ), 'FIXTURE');
      require(new Set(fixture.entries.map(([key]) => key)).size ===
        fixture.entries.length, 'FIXTURE');
      require(exactKeys(object(fixture.artifactKeys), ARTIFACTS), 'FIXTURE');
      require(ARTIFACTS.every((kind) => typeof fixture.artifactKeys[kind] === 'string'), 'FIXTURE');
      require(Object.keys(object(fixture.binding)).length > 0, 'FIXTURE');
    }
    return result;
  }

  async function disclosed(page: Page, fixture: RecoveryFixture): Promise<Disclosed> {
    const scope = page.locator('[data-audit-confirmation="scope"]');
    await step(() => scope.waitFor({ state: 'visible', timeout: remaining() }));
    const result = await step(() =>
      scope.evaluate((element) => {
        const fields: Record<string, string> = {};
        for (const dt of element.querySelectorAll('dl dt')) {
          fields[dt.textContent!.trim()] = dt.nextElementSibling?.textContent?.trim() ?? '';
        }
        return {
          fields,
          coverage: Array.from(element.querySelectorAll('tbody tr'), (row) =>
            Array.from(row.children, (cell) => cell.textContent?.trim() ?? '')
          ),
          flags: Array.from(
            element.querySelectorAll(':scope > ul:first-of-type > li'),
            (li) => li.textContent?.trim() ?? ''
          ),
          layout: {
            client: document.documentElement.clientWidth,
            root: document.documentElement.scrollWidth,
            body: document.body.scrollWidth,
            controls: Array.from(element.querySelectorAll('button'), (button) => {
              const box = button.getBoundingClientRect();
              return box.width >= 44 && box.height >= 44;
            }),
          },
        };
      })
    );
    require(
      result.layout.root <= result.layout.client + 1 &&
        result.layout.body <= result.layout.client + 1 &&
        result.layout.controls.length === 2 &&
        result.layout.controls.every(Boolean)
    );
    require(
      exactKeys(result.fields, [
        'Scenario',
        'Run',
        'Captured',
        'Local filename',
        'Format',
        'Prepared bytes',
      ])
    );
    require(
      result.fields.Scenario === fixture.scenarioId &&
        result.fields.Run === fixture.runId &&
        result.fields.Format === RECOVERY_FORMAT &&
        rawEvidenceName(fixture.runId).test(result.fields['Local filename'] ?? '')
    );
    require(Number.isFinite(Date.parse(result.fields.Captured)));
    require(
      /^[1-9]\d*$/.test(result.fields['Prepared bytes']) &&
        Number(result.fields['Prepared bytes']) <= RECOVERY_MAX_BYTES
    );
    const matching = fixture.variant.startsWith('matching-');
    require(
      isDeepStrictEqual(result.flags, [
        'Saved answers and values: included; may be sensitive.',
        `Matching saved Scenario: ${matching ? 'included as authored context, not historical rendering' : 'not included'}.`,
        `Notes and unshown branches: ${matching ? 'included; may reveal content participants never saw' : 'not included'}.`,
      ])
    );
    require(await step(() => scope.locator('[data-audit-confirm]').isDisabled()));
    require(!(await step(() => scope.locator('[data-audit-acknowledge]').isChecked())));
    return result;
  }

  function verifyBundle(bytes: Buffer, fixture: RecoveryFixture, disclosure: Disclosed): void {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const bundle = object(JSON.parse(text));
    require(
      exactKeys(bundle, [
        'format',
        'v',
        'capturedAt',
        'selection',
        'provenance',
        'coverage',
        'interpretation',
        'artifacts',
      ])
    );
    require(
      bundle.format === RECOVERY_FORMAT &&
        bundle.v === 1 &&
        bundle.capturedAt === disclosure.fields.Captured
    );
    require(bytes.length === Number(disclosure.fields['Prepared bytes']));
    const selection = object(bundle.selection);
    require(
      selection.scenarioId === fixture.scenarioId &&
        selection.runId === fixture.runId &&
        isDeepStrictEqual(selection.binding, fixture.binding)
    );
    const view = object(bundle.interpretation);
    require(
      view.scenarioId === fixture.scenarioId &&
        view.runId === fixture.runId &&
        view.capturedAt === bundle.capturedAt
    );
    require(Array.isArray(view.occurrences) && view.occurrences.length === fixture.occurrenceCount);
    const occurrences = view.occurrences.map(object);
    require(
      isDeepStrictEqual(
        occurrences.map((item) => item.sceneId),
        fixture.eventCount === 4 ? ['opening', 'ending'] : ['opening', 'ending', 'opening']
      )
    );
    require(
      isDeepStrictEqual(
        occurrences.map((item) => [item.firstSequence, item.lastSequence]),
        fixture.eventCount === 4
          ? [
              [1, 2],
              [3, 4],
            ]
          : [
              [1, 2],
              [3, 4],
              [5, 6],
            ]
      )
    );
    require(occurrences.every((item) => Array.isArray(item.events) && item.events.length === 2));
    const latest = object(view.latestActivity);
    require(
      latest.sequence === fixture.eventCount &&
        latest.sceneId === (fixture.eventCount === 4 ? 'ending' : 'opening')
    );
    const matching = fixture.variant === 'matching-four' || fixture.variant === 'matching-six';
    const checkpoint = object(view.checkpoint);
    require(
      checkpoint.status === (matching ? 'validated' : 'unvalidated') &&
        checkpoint.sceneId === 'opening' &&
        checkpoint.playRevision === 1 &&
        view.exportBlockReason === null
    );
    if (!matching) require(checkpoint.reason === 'scenario-mismatch');
    const scenarioStatus = matching
      ? 'matching'
      : fixture.variant === 'corrupt-six'
        ? 'invalid'
        : 'missing';
    require(object(view.scenario).status === scenarioStatus);
    require(
      object(bundle.provenance).scenarioMatch === scenarioStatus &&
        object(bundle.provenance).sourceHandling === 'ordinary'
    );
    require(Array.isArray(bundle.artifacts) && bundle.artifacts.length === ARTIFACTS.length);
    require(Array.isArray(bundle.coverage) && bundle.coverage.length === ARTIFACTS.length);
    require(isDeepStrictEqual(bundle.coverage, view.coverage));
    const rows = new Map(fixture.entries);
    const expectedCoverageRows: string[][] = [];
    for (const [index, kind] of ARTIFACTS.entries()) {
      const artifact = object(bundle.artifacts[index]);
      const coverage = object(bundle.coverage[index]);
      const original = rows.get(fixture.artifactKeys[kind]) ?? null;
      require(
        artifact.artifact === kind &&
          coverage.artifact === kind &&
          isDeepStrictEqual(artifact.coverage, coverage)
      );
      require(exactKeys(coverage, ['artifact', 'inclusion', 'issue', 'observedUtf8Bytes']));
      require(
        coverage.observedUtf8Bytes ===
          (original === null ? null : Buffer.byteLength(original, 'utf8'))
      );
      // Derive expected inclusion from the fixture, not from the bundle under test.
      const expectedDigest =
        original === null || (kind === 'scenario' && !matching) ? null : sha256(original);
      require(artifact.sourceDigest === expectedDigest);
      if (kind === 'scenario' && !matching) {
        require(
          coverage.inclusion === 'omitted' &&
            coverage.issue === (fixture.variant === 'corrupt-six' ? 'unparseable' : 'missing')
        );
        require(exactKeys(artifact, ['artifact', 'coverage', 'sourceDigest']));
        if (fixture.variant === 'corrupt-six') {
          const corruptHash = '9d0d3cb620c6369589e6817c3eb3f018fae2bcfb6a8ee05a6df93d112f5f6267';
          require(
            original === RECOVERY_CORRUPT_BODY &&
              sha256(original) === `sha256-${corruptHash}` &&
              coverage.observedUtf8Bytes === 23 &&
              artifact.sourceDigest === null &&
              !text.includes(corruptHash)
          );
        } else require(artifact.sourceDigest === null);
      } else if (original === null) {
        require(coverage.inclusion === 'omitted' && coverage.issue === 'missing');
        require(exactKeys(artifact, ['artifact', 'coverage', 'sourceDigest']));
      } else {
        require(coverage.inclusion === 'validated-raw' && coverage.issue === null);
        require(
          exactKeys(artifact, ['artifact', 'coverage', 'sourceDigest', 'representation', 'raw'])
        );
        require(artifact.representation === 'original-stored-string' && artifact.raw === original);
      }
      expectedCoverageRows.push([
        ARTIFACT_LABELS[kind],
        coverage.inclusion === 'validated-raw'
          ? 'Included: validated evidence'
          : `Omitted: ${String(coverage.issue).replaceAll('-', ' ')}`,
        original === null ? 'Unavailable' : String(Buffer.byteLength(original, 'utf8')),
      ]);
    }
    require(isDeepStrictEqual(disclosure.coverage, expectedCoverageRows));
    require(text.includes(RECOVERY_NOTES) === matching);
    require(!text.includes('UNRELATED-PLAYER-CANARY') && !text.includes('UNRELATED-LEGACY-CANARY'));
    // No shared legacy array, index, ordinary Player log or unidentified extra artifact is accepted.
    require(!text.includes(RECOVERY_CORRUPT_BODY));
  }

  async function readDownload(download: Download, expectedBytes: number): Promise<Buffer> {
    require(downloads.size === 1 && rawPath === null && scratch !== null, 'DOWNLOAD');
    stream = await step(() => download.createReadStream());
    require(stream, 'DOWNLOAD');
    rawPath = join(scratch, 'current-download.json');
    rawFd = openSync(rawPath, 'wx', 0o600);
    const chunks: Buffer[] = [];
    let total = 0;
    const iterator = stream[Symbol.asyncIterator]();
    try {
      while (true) {
        const item = await step(() => iterator.next());
        if (item.done) break;
        const chunk = Buffer.isBuffer(item.value) ? item.value : Buffer.from(item.value);
        if (total + chunk.length > RECOVERY_MAX_BYTES || total + chunk.length > expectedBytes)
          fail('DOWNLOAD');
        total += chunk.length;
        // Check the cap BEFORE retaining any bytes from this chunk.
        for (let offset = 0; offset < chunk.length; ) {
          const written = writeSync(rawFd, chunk, offset, chunk.length - offset);
          require(written > 0, 'DOWNLOAD');
          offset += written;
        }
        chunks.push(Buffer.from(chunk));
      }
      require(total === expectedBytes && total > 0, 'DOWNLOAD');
      return Buffer.concat(chunks, total);
    } finally {
      stream.destroy();
      stream = null;
      for (const chunk of chunks) chunk.fill(0);
      removeRaw();
    }
  }

  async function runCase(
    fixture: RecoveryFixture,
    viewport: (typeof VIEWPORTS)[number]
  ): Promise<void> {
    caseId = `${viewport.label}-${fixture.variant}`;
    stage = 'CONTEXT';
    entrySubstage = 'NOT_ENTERED';
    entryStartedMs = 'NOT_ENTERED';
    entrySubstageStartedMs = 'NOT_ENTERED';
    disposeSubstage = 'NOT_ENTERED';
    disposeStartedMs = 'NOT_ENTERED';
    disposeSubstageStartedMs = 'NOT_ENTERED';
    disposeReportSeen = 0;
    const disposeDiagnosticOwner = ++disposeDiagnosticGeneration;
    const guard: Counters = {
      outbound: 0,
      websocket: 0,
      pageerror: 0,
      console: 0,
      http: 0,
      requestfailed: 0,
      route: 0,
      popup: 0,
      unexpectedDownload: 0,
    };
    guards.push(guard);
    let ownedPage: Page | null = null;
    let downloadArmed = false;
    let downloadSeen = 0;
    let expectedFilename: string | null = null;
    let disposalReport: BoundaryProof | null = null;
    let disposalReportReceived = false;
    let resolveDisposal!: () => void;
    const disposal = new Promise<void>((resolve) => {
      resolveDisposal = resolve;
    });
    const creation = options.browser
      .newContext({
        viewport: { width: viewport.width, height: viewport.height },
        ...(viewport.label === 'mobile' ? { isMobile: true, hasTouch: true } : {}),
        acceptDownloads: true,
        serviceWorkers: 'block',
      })
      .then((context) => {
        contexts.add(context);
        return context;
      });
    creatingContexts.add(creation);
    const context = await step(() => creation);
    creatingContexts.delete(creation);
    context.setDefaultTimeout(Math.min(10_000, remaining()));
    await step(() =>
      context.routeWebSocket('**/*', (socket) => {
        guard.websocket += 1;
        socket.close();
      })
    );
    await step(() =>
      context.route('**/*', async (route) => {
        try {
          const request = route.request();
          const url = new NodeURL(request.url());
          const documentRequest = request.resourceType() === 'document';
          const topLevelDocument = documentRequest && request.frame().parentFrame() === null;
          const disposalDocument =
            topLevelDocument &&
            request.frame().page() === ownedPage &&
            stage === 'DISPOSE' &&
            url.pathname === DISPOSAL_ROUTE &&
            url.search === '';
          const allowed =
            !stopped &&
            request.method() === 'GET' &&
            url.origin === options.origin &&
            (documentRequest
              ? (topLevelDocument && url.pathname === ROUTE) || disposalDocument
              : /^\/assets\/.+\.(?:js|mjs|css|woff2?|wasm|png|svg|webp)$/.test(url.pathname) ||
                (request.resourceType() === 'image' && url.pathname === '/favicon.ico'));
          if (!allowed) {
            guard.outbound += 1;
            await route.abort();
            return;
          }
          if (disposalDocument) {
            await route.fulfill({
              status: 200,
              headers: { ...options.productionHeaders },
              contentType: 'text/html; charset=utf-8',
              body: DISPOSAL_HTML,
            });
            return;
          }
          const asset = options.readProductionAsset(url.pathname);
          if (!asset) {
            guard.route += 1;
            await route.abort();
            return;
          }
          await route.fulfill({
            status: 200,
            headers: { ...options.productionHeaders },
            contentType: asset.contentType,
            body: asset.body,
          });
        } catch {
          guard.route += 1;
          try {
            await route.abort();
          } catch {
            /* Finite route counter retains the failure. */
          }
        }
      })
    );
    context.on('page', (page) => {
      if (ownedPage !== null) guard.popup += 1;
      else ownedPage = page;
      page.on('pageerror', () => {
        guard.pageerror += 1;
      });
      page.on('console', (message) => {
        if (message.type() === 'error') guard.console += 1;
        if (message.type() !== 'debug') return;
        // text() is the event's serialized string, not an RPC to unloading argument handles.
        const text = message.text();
        if (!text.startsWith(DISPOSAL_REPORT_PREFIX)) return;
        if (
          stopped ||
          page !== ownedPage ||
          message.page() !== ownedPage ||
          stage !== 'DISPOSE' ||
          disposeDiagnosticOwner !== disposeDiagnosticGeneration
        ) {
          guard.popup += 1;
          return;
        }
        if (disposalReportReceived) {
          guard.console += 1;
          return;
        }
        disposalReportReceived = true;
        disposalReport = parseDisposalBoundary(text, disposeDiagnosticOwner);
        // Seen means a schema-valid report from this owned document/generation arrived;
        // every cleanBoundary predicate is still required separately after real navigation.
        if (disposalReport) disposeReportSeen = 1;
        else guard.console += 1;
        resolveDisposal();
      });
      page.on('response', (response) => {
        if (response.status() >= 400) guard.http += 1;
      });
      page.on('requestfailed', () => {
        guard.requestfailed += 1;
      });
      page.on('download', (download) => {
        downloadSeen += 1;
        if (
          stopped ||
          page !== ownedPage ||
          !downloadArmed ||
          downloadSeen !== 1 ||
          download.suggestedFilename() !== expectedFilename ||
          !download.url().startsWith(`blob:${options.origin}/`)
        ) {
          guard.unexpectedDownload += 1;
          cancelUnexpected(download);
          return;
        }
        downloadArmed = false;
        downloads.add(download);
      });
    });
    await step(() =>
      context.addInitScript(installBoundary, {
        origin: options.origin,
        path: ROUTE,
        entries: fixture.entries,
        probe: PROBE,
        generation: disposeDiagnosticOwner,
        reportPrefix: DISPOSAL_REPORT_PREFIX,
      })
    );
    const page = await step(() => context.newPage());
    require(Object.is(page, ownedPage), 'GUARD');
    stage = 'ENTRY';
    entryStartedMs = diagnosticElapsedMs();
    const address = new NodeURL(ROUTE, options.origin);
    address.searchParams.set('id', fixture.scenarioId);
    address.searchParams.set('expectedrun', fixture.runId);
    enterSubstage('NAVIGATION');
    const response = await step(() =>
      page.goto(address.href, { waitUntil: 'load', timeout: remaining() })
    );
    require(response && response.status() === 200);
    for (const [key, value] of Object.entries(options.productionHeaders))
      require(response.headers()[key.toLowerCase()] === value);
    enterSubstage('CAPTURE_READY');
    await step(() =>
      page
        .locator('[data-audit-status]')
        .filter({ hasText: 'Captured surviving evidence' })
        .waitFor({ state: 'visible', timeout: remaining() })
    );
    enterSubstage('HEADING');
    require(
      await step(() =>
        page.getByRole('heading', { level: 1, name: 'Recover / audit', exact: true }).isVisible()
      )
    );
    enterSubstage('BOUNDARY');
    await boundary(page);
    cleanGuard(guard);
    stage = 'HISTORY';
    require(
      (await step(() => page.locator('#audit-occurrence option').count())) ===
        fixture.occurrenceCount
    );
    await step(() =>
      page.locator('#audit-occurrence').selectOption({ index: 1 }, { timeout: remaining() })
    );
    require((await step(() => page.locator('[data-audit-history] code').innerText())) === 'ending');
    require(
      (await step(() => page.locator('[data-audit-latest]').innerText())).includes(
        `Sequence ${fixture.eventCount}`
      )
    );
    require(
      (await step(() => page.locator('[data-audit-latest] code').innerText())) ===
        (fixture.eventCount === 4 ? 'ending' : 'opening')
    );
    // Collapse HTML whitespace in displayed copy only; stored evidence stays byte-exact.
    const checkpointParagraphs = (
      await step(() => page.locator('[data-audit-checkpoint] > p').allTextContents())
    ).map((text) => text.replace(/[ \t\r\n\f]+/g, ' '));
    const matchingCheckpoint =
      fixture.variant === 'matching-four' || fixture.variant === 'matching-six';
    const expectedCheckpointOpening = matchingCheckpoint
      ? ['Saved PlayLog validated against matching Scenario content.', 'Scene opening, revision 1']
      : ['Saved checkpoint not validated: scenario mismatch.', 'Recorded Scene opening'];
    require(
      isDeepStrictEqual(
        checkpointParagraphs.slice(0, 2).map((text) => text.trim()),
        expectedCheckpointOpening
      )
    );
    require(
      checkpointParagraphs.some(
        (text) =>
          text.trim() ===
          'Checkpoint validation does not prove whole-run resumability or successful Mode/event settlement. This page never resumes or creates a run.'
      )
    );
    if (fixture.variant === 'corrupt-six') {
      // Only the Scenario body is unparseable. The exact-run history is still recoverable.
      const scenarioRow = page
        .locator('[data-audit-bundle] tbody tr')
        .filter({ hasText: ARTIFACT_LABELS.scenario });
      require(
        isDeepStrictEqual(await step(() => scenarioRow.locator('th, td').allInnerTexts()), [
          ARTIFACT_LABELS.scenario,
          'Omitted: unparseable',
          '23',
        ])
      );
      require(
        await step(() =>
          page.evaluate(
            (forbidden) => {
              const surfaces = [
                document.body.textContent ?? '',
                ...Array.from(document.querySelectorAll('*')).flatMap((el) =>
                  Array.from(el.attributes, (attr) => attr.value)
                ),
              ];
              return surfaces.every((value) => forbidden.every((token) => !value.includes(token)));
            },
            [
              'Synthetic existing-run recovery',
              'Earlier ending',
              'Opening',
              RECOVERY_NOTES,
              RECOVERY_CORRUPT_BODY,
            ]
          )
        )
      );
    }
    // The unvalidated UI branch does not display revision; every downloaded bundle must still contain revision 1.
    require(!(await step(() => page.locator('body').innerText())).includes(RECOVERY_NOTES));
    const geometry = await step(() =>
      page.evaluate(() => ({
        client: document.documentElement.clientWidth,
        root: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        visible: document.body.getBoundingClientRect().height > 0,
      }))
    );
    require(
      geometry.visible &&
        geometry.root <= geometry.client + 1 &&
        geometry.body <= geometry.client + 1
    );
    await boundary(page);
    async function prepare(): Promise<Disclosed> {
      stage = 'DISCLOSURE';
      await step(() => page.locator('[data-audit-prepare]').click({ timeout: remaining() }));
      await step(() => page.locator('[data-audit-download]').click({ timeout: remaining() }));
      const value = await disclosed(page, fixture);
      const proof = await boundary(page);
      require(downloadSeen === 0 && proof.anchorCount === 0 && proof.confirmed === 0, 'GUARD');
      cleanGuard(guard);
      return value;
    }
    let disclosure = await prepare();
    let reportDigest: string | null = null;
    if (fixture.variant === 'matching-six') {
      stage = 'CANCEL';
      await step(() =>
        page
          .locator('[data-audit-confirmation="scope"] [data-audit-cancel]')
          .click({ timeout: remaining() })
      );
      await step(() =>
        page
          .locator('[data-audit-status]')
          .filter({ hasText: 'Operation cancelled' })
          .waitFor({ state: 'visible', timeout: remaining() })
      );
      require(downloadSeen === 0 && (await boundary(page)).anchorCount === 0, 'GUARD');
      await step(() => page.locator('[data-audit-recapture]').click({ timeout: remaining() }));
      await step(() =>
        page
          .locator('[data-audit-status]')
          .filter({ hasText: 'Captured surviving evidence' })
          .waitFor({ state: 'visible', timeout: remaining() })
      );
      await step(() =>
        page.locator('#audit-occurrence').selectOption({ index: 1 }, { timeout: remaining() })
      );
      // Observer-safe printable report: rendered in-app under the production CSP, text only,
      // no download anchor, no network, and no facilitator notes.
      stage = 'REPORT';
      await step(() => page.locator('[data-audit-report-open]').click({ timeout: remaining() }));
      const reportView = page.locator('[data-audit-report-view="observer-safe"]');
      await step(() => reportView.waitFor({ state: 'visible', timeout: remaining() }));
      reportDigest = (
        await step(() => reportView.locator('[data-audit-report-digest]').innerText())
      ).trim();
      require(/^sha256-[0-9a-f]{64}$/.test(reportDigest));
      const reportText = await step(() => reportView.innerText());
      require(
        reportText.includes(fixture.runId) &&
          reportText.includes('What this record cannot establish') &&
          [...reportText.matchAll(/\S+-raw-evidence-[0-9a-f]{6}\.json/g)].some(([name]) =>
            rawEvidenceName(fixture.runId).test(name)
          ) &&
          !reportText.includes(RECOVERY_NOTES)
      );
      require(
        (await step(() =>
          reportView.locator('img, iframe, video, audio, object, embed, script, link').count()
        )) === 0
      );
      require(downloadSeen === 0 && (await boundary(page)).anchorCount === 0, 'GUARD');
      cleanGuard(guard);
      await step(() => page.locator('[data-audit-report-close]').click({ timeout: remaining() }));
      await step(() => reportView.waitFor({ state: 'detached', timeout: remaining() }));
      disclosure = await prepare();
    }
    stage = 'CONSENT';
    expectedFilename = disclosure.fields['Local filename'];
    await step(() => page.locator('[data-audit-acknowledge]').check({ timeout: remaining() }));
    require(await step(() =>
      page.evaluate(
        ({ key, filename }) => {
          return (window as unknown as Record<string, Probe>)[key].arm(filename);
        },
        { key: PROBE, filename: expectedFilename! }
      )
    ), 'GUARD');
    downloadArmed = true;
    const downloadPromise = page.waitForEvent('download', { timeout: remaining() });
    // Handle rejection immediately even if the following click fails or the suite deadline wins.
    void downloadPromise.catch(() => {});
    await step(() =>
      page
        .locator('[data-audit-confirmation="scope"] [data-audit-confirm]')
        .click({ timeout: remaining() })
    );
    stage = 'DOWNLOAD';
    const download = await step(() => downloadPromise);
    require(downloads.has(download) && downloadSeen === 1, 'DOWNLOAD');
    const after = await boundary(page);
    require(after.anchorCount === 1 &&
      after.confirmed === 1 &&
      after.anchorHref === download.url() &&
      after.anchorFilename === expectedFilename, 'DOWNLOAD');
    await step(() =>
      page
        .locator('[data-audit-status]')
        .filter({ hasText: 'Download initiated.' })
        .waitFor({ state: 'visible', timeout: remaining() })
    );
    const bytes = await readDownload(download, Number(disclosure.fields['Prepared bytes']));
    let captureSha256 = '';
    try {
      stage = 'CONTENTS';
      remaining();
      verifyBundle(bytes, fixture, disclosure);
      captureSha256 = sha256(bytes);
      // The readable report names the exact bytes the bundle download produced.
      require(reportDigest === null || reportDigest === captureSha256);
      remaining();
    } finally {
      bytes.fill(0);
    }
    const downloadedBytes = Number(disclosure.fields['Prepared bytes']);
    await step(() => download.delete());
    downloads.delete(download);
    stage = 'PRESERVATION';
    await boundary(page, true);
    cleanGuard(guard);
    require(downloadSeen === 1 && !downloadArmed && rawPath === null, 'DOWNLOAD');
    stage = 'DISPOSE';
    enterDisposeSubstage('NAVIGATE_BLANK');
    await step(() =>
      page.goto(`${options.origin}${DISPOSAL_ROUTE}`, {
        waitUntil: 'load',
        timeout: remaining(),
      })
    );
    enterDisposeSubstage('BOUNDARY_REPORT');
    await step(() => disposal);
    require(disposalReport, 'GUARD');
    cleanBoundary(disposalReport);
    enterDisposeSubstage('CONTEXT_CLOSE');
    await step(() => context.close());
    contexts.delete(context);
    cleanGuard(guard);
    receipts.push(
      Object.freeze({
        caseId,
        status: 'passed',
        events: fixture.eventCount,
        occurrences: fixture.occurrenceCount,
        downloadedBytes,
        captureSha256,
      })
    );
  }

  try {
    require(new NodeURL(options.origin).origin === options.origin &&
      new NodeURL(options.origin).protocol === 'https:', 'GUARD');
    require(cleanupDeadline - performance.now() > CLEANUP_MS, 'BUDGET');
    scratch = mkdtempSync(join(tmpdir(), 'cynario-recovery-'));
    chmodSync(scratch, 0o700);
    const values = await fixtures();
    for (const viewport of VIEWPORTS) {
      for (const fixture of values) {
        remaining();
        await runCase(fixture, viewport);
      }
    }
    require(receipts.length === 10);
    for (const guard of guards) cleanGuard(guard);
    remaining();
  } catch {
    first ??= failure('OPERATION');
  } finally {
    // Cleanup-only failures use this pre-cleanup snapshot, never counters changed by cleanup.
    cleanupDiagnostic = first?.diagnostic ?? snapshotDiagnostic();
    stopped = true;
    stage = 'CLEANUP';
    // ONE cleanup deadline shared by every remaining resource; never 15 seconds per resource/case.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = async (): Promise<void> => {
      stream?.destroy();
      stream = null;
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      try {
        removeRaw();
      } catch {
        cleanupFailed = true;
      }
      const results = await Promise.allSettled([
        ...Array.from(downloads, async (download) => {
          try {
            await download.cancel();
          } finally {
            await download.delete();
          }
        }),
        ...pendingCancellations,
        ...Array.from(contexts, (context) => context.close()),
        ...Array.from(creatingContexts, async (creation) => {
          await (await creation).close();
        }),
        ...(childClosed ? [childClosed] : []),
      ]);
      if (results.some((result) => result.status === 'rejected') || cleanupFailed)
        throw new Error('RECOVERY_CLEANUP');
      downloads.clear();
      contexts.clear();
      creatingContexts.clear();
    };
    try {
      const cleanupStarted = performance.now();
      const left = Math.floor(
        Math.min(cleanupDeadline, cleanupStarted + CLEANUP_MS) - cleanupStarted
      );
      if (left <= 0) {
        cleanupFailed = true;
        first ??= failure('CLEANUP');
      } else {
        await Promise.race([
          cleanup(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('RECOVERY_CLEANUP')), left);
          }),
        ]);
      }
    } catch {
      cleanupFailed = true;
      first ??= failure('CLEANUP');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      try {
        removeRaw();
      } catch {
        cleanupFailed = true;
      }
      try {
        if (scratch !== null) rmSync(scratch, { recursive: true, force: true });
      } catch {
        cleanupFailed = true;
      }
      if (cleanupFailed) first ??= failure('CLEANUP');
    }
    for (const guard of guards) {
      if (Object.values(guard).some((value) => value !== 0)) first ??= failure('GUARD');
    }
  }
  const elapsedMs = Math.ceil(performance.now() - started);
  if (first) {
    // Never attach an original exception, browser message, URL, record, or download path.
    throw new Error(
      `RECOVERY_CSP_FAILED case=${first.caseId} stage=${first.stage} code=${first.code} completed=${receipts.length} cleanupFailed=${Number(cleanupFailed)} elapsedMs=${elapsedMs} entrySubstage=${first.diagnostic.entrySubstage} entryStartedMs=${first.diagnostic.entryStartedMs} entrySubstageStartedMs=${first.diagnostic.entrySubstageStartedMs} guardMask=${first.diagnostic.guardMask} disposeSubstage=${first.diagnostic.disposeSubstage} disposeStartedMs=${first.diagnostic.disposeStartedMs} disposeSubstageStartedMs=${first.diagnostic.disposeSubstageStartedMs} disposeReportSeen=${first.diagnostic.disposeReportSeen}`
    );
  }
  const receipt: RecoverySuiteReceipt = Object.freeze({
    status: 'passed',
    cases: Object.freeze(receipts),
    elapsedMs,
    evidence: 'built-dist-synthetic-origin',
    disclosedDigestCompared: false,
  });
  console.log(`[recovery] ${JSON.stringify(receipt)}`);
  return receipt;
}
