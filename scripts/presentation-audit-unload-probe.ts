import type { Browser, BrowserContext, Page } from 'playwright';
import { installBoundary, parseDisposalBoundary } from './presentation-audit-csp-browser-suite.ts';

const OUTPUT_PREFIX = 'RECOVERY_NATIVE_UNLOAD_PROBE ';
const BOUNDARY_PREFIX = 'RECOVERY_DISPOSAL_BOUNDARY ';
const SOURCE_PATH = '/__recovery_native_unload_probe/source';
const SAME_ORIGIN_BLANK_PATH = '/__recovery_native_unload_probe/blank';
const PRE_NAV_MARKER = 'RECOVERY_NATIVE_UNLOAD_PRE_NAV';
const PAGEHIDE_MARKER = 'RECOVERY_NATIVE_UNLOAD_PAGEHIDE';
const LIVE_CONSOLE_MARKER = 'RECOVERY_NATIVE_UNLOAD_LIVE_CONSOLE';
const LIVE_EVENT_MARKER = 'RECOVERY_NATIVE_UNLOAD_LIVE_EVENT';
const TOTAL_MS = 15_000;
const CLEANUP_MS = 3_000;
const EXECUTION_MS = TOTAL_MS - CLEANUP_MS;
const STEP_MS = 3_000;
const EMPTY_HTML = '<!doctype html><meta charset="utf-8"><title></title>';

export type NativeUnloadProbeCase = 'ABOUT_BLANK' | 'SAME_ORIGIN_BLANK';
export type NativeUnloadProbeMarker = 'PRE_NAV' | 'PAGEHIDE' | 'CLEARED' | 'OTHER';
export type NativeUnloadProbeBoundary = 'NONE' | 'VALID' | 'INVALID';
export type NativeUnloadProbeError = 'NONE' | 'REFERENCE_ERROR' | 'OTHER';
export type NativeUnloadProbeOutcome = 'NOT_RUN' | 'SUCCESS' | 'TIMEOUT' | 'ERROR';
export type NativeUnloadProbeCleanup = 'NOT_RUN' | 'SUCCESS' | 'TIMEOUT' | 'ERROR';
export type NativeUnloadProbeRequestPolicy = 'CLEAN' | 'VIOLATION';

export interface NativeUnloadProbeCaseResult {
  readonly fixedCase: NativeUnloadProbeCase;
  readonly setup: NativeUnloadProbeOutcome;
  readonly sourceNavigation: NativeUnloadProbeOutcome;
  readonly arming: NativeUnloadProbeOutcome;
  readonly destinationNavigation: NativeUnloadProbeOutcome;
  readonly nameRead: NativeUnloadProbeOutcome;
  readonly marker: NativeUnloadProbeMarker;
  readonly boundary: NativeUnloadProbeBoundary;
  readonly liveEventSeen: boolean;
  readonly liveConsoleSeen: boolean;
  readonly pageError: NativeUnloadProbeError;
  readonly requestPolicy: NativeUnloadProbeRequestPolicy;
  readonly singlePage: boolean;
  readonly cleanup: NativeUnloadProbeCleanup;
}

export interface NativeUnloadProbeRecord {
  readonly fixedProbe: 'RECOVERY_NATIVE_UNLOAD';
  readonly operationalComplete: boolean;
  readonly cases: readonly [NativeUnloadProbeCaseResult, NativeUnloadProbeCaseResult];
}

export interface NativeUnloadProbeOptions {
  readonly browser: Browser;
  readonly origin: string;
  readonly productionHeaders: Readonly<Record<string, string>>;
}

interface MutableCaseResult {
  fixedCase: NativeUnloadProbeCase;
  setup: NativeUnloadProbeOutcome;
  sourceNavigation: NativeUnloadProbeOutcome;
  arming: NativeUnloadProbeOutcome;
  destinationNavigation: NativeUnloadProbeOutcome;
  nameRead: NativeUnloadProbeOutcome;
  marker: NativeUnloadProbeMarker;
  boundary: NativeUnloadProbeBoundary;
  liveEventSeen: boolean;
  liveConsoleSeen: boolean;
  pageError: NativeUnloadProbeError;
  requestPolicy: NativeUnloadProbeRequestPolicy;
  singlePage: boolean;
  cleanup: NativeUnloadProbeCleanup;
}

interface CaseResource {
  readonly result: MutableCaseResult;
  context: BrowserContext | null;
  creation: Promise<BrowserContext> | null;
  pageCount: number;
}

class NativeUnloadProbeTimeout extends Error {}

function classifyThrown(error: unknown): 'TIMEOUT' | 'ERROR' {
  if (
    error instanceof NativeUnloadProbeTimeout ||
    (error && typeof error === 'object' && 'name' in error && error.name === 'TimeoutError')
  )
    return 'TIMEOUT';
  return 'ERROR';
}

async function within<T>(
  deadline: number,
  maximumMs: number,
  operation: (timeoutMs: number) => Promise<T>
): Promise<T> {
  const timeoutMs = Math.min(maximumMs, Math.floor(deadline - performance.now()));
  if (timeoutMs <= 0) throw new NativeUnloadProbeTimeout();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(timeoutMs),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new NativeUnloadProbeTimeout()), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function newResult(fixedCase: NativeUnloadProbeCase): MutableCaseResult {
  return {
    fixedCase,
    setup: 'NOT_RUN',
    sourceNavigation: 'NOT_RUN',
    arming: 'NOT_RUN',
    destinationNavigation: 'NOT_RUN',
    nameRead: 'NOT_RUN',
    marker: 'OTHER',
    boundary: 'NONE',
    liveEventSeen: false,
    liveConsoleSeen: false,
    pageError: 'NONE',
    requestPolicy: 'CLEAN',
    singlePage: false,
    cleanup: 'NOT_RUN',
  };
}

function classifyName(value: string): NativeUnloadProbeMarker {
  if (value === PRE_NAV_MARKER) return 'PRE_NAV';
  if (value === PAGEHIDE_MARKER) return 'PAGEHIDE';
  if (value === '') return 'CLEARED';
  return 'OTHER';
}

function observePageError(result: MutableCaseResult, error: Error): void {
  const observed: NativeUnloadProbeError =
    error.name === 'ReferenceError' ? 'REFERENCE_ERROR' : 'OTHER';
  if (result.pageError === 'NONE') result.pageError = observed;
  else if (result.pageError !== observed) result.pageError = 'OTHER';
}

function headersMatch(
  responseHeaders: Record<string, string>,
  productionHeaders: Readonly<Record<string, string>>
): boolean {
  return Object.entries(productionHeaders).every(
    ([name, value]) => responseHeaders[name.toLowerCase()] === value
  );
}

async function executeCase(
  options: NativeUnloadProbeOptions,
  fixedCase: NativeUnloadProbeCase,
  generation: number,
  executionDeadline: number,
  cleanupFinalized: () => boolean
): Promise<CaseResource> {
  const result = newResult(fixedCase);
  const resource: CaseResource = { result, context: null, creation: null, pageCount: 0 };
  const allowedPaths = new Set([
    SOURCE_PATH,
    ...(fixedCase === 'SAME_ORIGIN_BLANK' ? [SAME_ORIGIN_BLANK_PATH] : []),
  ]);

  try {
    const context = await within(executionDeadline, STEP_MS, () => {
      resource.creation = options.browser
        .newContext({ serviceWorkers: 'block' })
        .then((created) => {
          resource.context = created;
          if (cleanupFinalized()) void created.close().catch(() => {});
          return created;
        });
      return resource.creation;
    });
    await within(executionDeadline, STEP_MS, () =>
      context.route('**/*', async (route) => {
        try {
          const request = route.request();
          const url = new URL(request.url());
          if (
            request.method() !== 'GET' ||
            request.resourceType() !== 'document' ||
            url.origin !== options.origin ||
            url.search !== '' ||
            !allowedPaths.has(url.pathname)
          ) {
            result.requestPolicy = 'VIOLATION';
            await route.abort();
            return;
          }
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            headers: { ...options.productionHeaders, 'cache-control': 'no-store' },
            body: EMPTY_HTML,
          });
        } catch {
          result.requestPolicy = 'VIOLATION';
          try {
            await route.abort();
          } catch {
            // The finite route outcome already retains the failure.
          }
        }
      })
    );
    await within(executionDeadline, STEP_MS, () =>
      context.addInitScript(installBoundary, {
        origin: options.origin,
        path: SOURCE_PATH,
        entries: [],
        probe: '__cynarioRecoveryBoundary',
        generation,
        reportPrefix: BOUNDARY_PREFIX,
      })
    );
    context.on('page', () => {
      resource.pageCount += 1;
    });
    const page = await within(executionDeadline, STEP_MS, () => context.newPage());
    result.setup = 'SUCCESS';
    installPageObservers(page, result, generation);

    const sourceResponse = await within(executionDeadline, STEP_MS, (timeout) =>
      page.goto(`${options.origin}${SOURCE_PATH}`, { waitUntil: 'load', timeout })
    );
    result.sourceNavigation =
      sourceResponse?.status() === 200 &&
      headersMatch(sourceResponse.headers(), options.productionHeaders)
        ? 'SUCCESS'
        : 'ERROR';
    if (result.sourceNavigation !== 'SUCCESS') return resource;

    try {
      const armed = await within(executionDeadline, STEP_MS, () =>
        page.evaluate(
          ({ key, preNav, pagehide, liveConsole, liveEvent }) => {
            window.name = preNav;
            let liveEventSeen = false;
            window.addEventListener(
              liveEvent,
              () => {
                liveEventSeen = true;
              },
              { once: true }
            );
            window.dispatchEvent(new Event(liveEvent));
            window.addEventListener(
              'pagehide',
              () => {
                window.name = pagehide;
              },
              { once: true }
            );
            console.debug(liveConsole);
            const probe = (
              window as unknown as Record<
                string,
                { armDisposal(): boolean; snapshot(): Record<string, unknown> }
              >
            )[key];
            if (!probe || !probe.armDisposal()) return null;
            return { liveEventSeen, snapshot: probe.snapshot() };
          },
          {
            key: '__cynarioRecoveryBoundary',
            preNav: PRE_NAV_MARKER,
            pagehide: PAGEHIDE_MARKER,
            liveConsole: LIVE_CONSOLE_MARKER,
            liveEvent: LIVE_EVENT_MARKER,
          }
        )
      );
      result.liveEventSeen = armed?.liveEventSeen === true;
      result.arming = armed && typeof armed.snapshot === 'object' ? 'SUCCESS' : 'ERROR';
    } catch (error) {
      result.arming = classifyThrown(error);
    }
    if (result.arming !== 'SUCCESS') return resource;

    try {
      const destination =
        fixedCase === 'ABOUT_BLANK' ? 'about:blank' : `${options.origin}${SAME_ORIGIN_BLANK_PATH}`;
      const response = await within(executionDeadline, STEP_MS, (timeout) =>
        page.goto(destination, { waitUntil: 'load', timeout })
      );
      result.destinationNavigation =
        fixedCase === 'ABOUT_BLANK'
          ? response === null
            ? 'SUCCESS'
            : 'ERROR'
          : response?.status() === 200 &&
              headersMatch(response.headers(), options.productionHeaders)
            ? 'SUCCESS'
            : 'ERROR';
    } catch (error) {
      result.destinationNavigation = classifyThrown(error);
    }
    if (result.destinationNavigation !== 'SUCCESS') return resource;

    try {
      const value = await within(executionDeadline, STEP_MS, () =>
        page.evaluate(() => window.name)
      );
      result.marker = classifyName(value);
      result.nameRead = 'SUCCESS';
    } catch (error) {
      result.nameRead = classifyThrown(error);
    }
    return resource;
  } catch (error) {
    result.setup = classifyThrown(error);
    return resource;
  }
}

function installPageObservers(page: Page, result: MutableCaseResult, generation: number): void {
  page.on('console', (message) => {
    if (message.page() !== page || message.type() !== 'debug') return;
    const text = message.text();
    if (text === LIVE_CONSOLE_MARKER) {
      result.liveConsoleSeen = true;
      return;
    }
    if (!text.startsWith(BOUNDARY_PREFIX)) return;
    if (result.boundary !== 'NONE') {
      result.boundary = 'INVALID';
      return;
    }
    result.boundary = parseDisposalBoundary(text, generation) ? 'VALID' : 'INVALID';
  });
  page.on('pageerror', (error) => observePageError(result, error));
}

function operationallyComplete(result: MutableCaseResult): boolean {
  return (
    result.setup === 'SUCCESS' &&
    result.sourceNavigation === 'SUCCESS' &&
    result.arming === 'SUCCESS' &&
    result.destinationNavigation === 'SUCCESS' &&
    result.nameRead === 'SUCCESS' &&
    result.liveEventSeen &&
    result.liveConsoleSeen &&
    result.pageError === 'NONE' &&
    result.requestPolicy === 'CLEAN' &&
    result.singlePage &&
    result.marker !== 'OTHER' &&
    result.cleanup === 'SUCCESS'
  );
}

export async function runPresentationAuditNativeUnloadProbe(
  options: NativeUnloadProbeOptions
): Promise<NativeUnloadProbeRecord> {
  const origin = new URL(options.origin);
  if (origin.origin !== options.origin || origin.protocol !== 'https:')
    throw new Error('RECOVERY_NATIVE_UNLOAD_PROBE_ORIGIN');

  const started = performance.now();
  const executionDeadline = started + EXECUTION_MS;
  let cleanupFinalized = false;
  const isCleanupFinalized = () => cleanupFinalized;
  const resources: [CaseResource, CaseResource] = [
    await executeCase(options, 'ABOUT_BLANK', 1, executionDeadline, isCleanupFinalized),
    await executeCase(options, 'SAME_ORIGIN_BLANK', 2, executionDeadline, isCleanupFinalized),
  ];

  const cleanupStarted = performance.now();
  const cleanupDeadline = Math.min(started + TOTAL_MS, cleanupStarted + CLEANUP_MS);
  try {
    await within(cleanupDeadline, CLEANUP_MS, async () => {
      await Promise.all(
        resources.map(async (resource) => {
          try {
            const context = resource.context ?? (await resource.creation);
            if (context) await context.close();
            resource.result.cleanup = 'SUCCESS';
          } catch {
            resource.result.cleanup = resource.context ? 'ERROR' : 'SUCCESS';
          }
        })
      );
    });
  } catch {
    for (const resource of resources)
      if (resource.result.cleanup === 'NOT_RUN') resource.result.cleanup = 'TIMEOUT';
  } finally {
    cleanupFinalized = true;
  }
  for (const resource of resources) resource.result.singlePage = resource.pageCount === 1;

  const cases = resources.map((resource) => Object.freeze({ ...resource.result })) as [
    NativeUnloadProbeCaseResult,
    NativeUnloadProbeCaseResult,
  ];
  const operationalComplete = resources.every((resource) => operationallyComplete(resource.result));
  const record: NativeUnloadProbeRecord = Object.freeze({
    fixedProbe: 'RECOVERY_NATIVE_UNLOAD',
    operationalComplete,
    cases: Object.freeze(cases),
  });
  console.log(OUTPUT_PREFIX + JSON.stringify(record));
  if (!operationalComplete) throw new Error('RECOVERY_NATIVE_UNLOAD_PROBE_FAILED');
  return record;
}
