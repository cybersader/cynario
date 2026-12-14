import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser, BrowserContext, Frame, Page, Route } from 'playwright';
import { CONTROLLED_REVEAL_SCRIPT } from '../src/lib/slides/revealAssets';
import { createAudienceAuthority } from '../src/lib/presentation/audience/crypto';
import {
  AudienceNativeExceptionDiagnostic,
  hostedAudienceNativeExceptionEnabled,
} from '../src/lib/testing/audienceNativeExceptionDiagnostics';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE_PREFIX = '/__audience-fixture/';
const CASE_MS = 30_000;
export const ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC = false;
const CONTROLLED_REVEAL_SCRIPT_HASH = createHash('sha256')
  .update(CONTROLLED_REVEAL_SCRIPT)
  .digest('hex');
const NATIVE_EXCEPTION_DIAGNOSTIC_PREFIX = 'audience-native-exception-diagnostic ';
const INLINE_PROBE_SCRIPT = 'document.documentElement.dataset.fixtureUnexpectedExecution = "yes"';
const INLINE_PROBE_HASH = createHash('sha256').update(INLINE_PROBE_SCRIPT).digest('base64');
const VIEWPORTS = [
  { width: 1280, height: 900, label: 'desktop' },
  { width: 390, height: 844, label: 'mobile' },
] as const;
export const AUDIENCE_CSP_WORKFLOWS = [
  'built-missing',
  'built-malformed',
  'built-oversized',
  'built-valid-held',
  'fixture-slides',
  'fixture-decision',
  'fixture-share-blanking',
] as const;
type Workflow = (typeof AUDIENCE_CSP_WORKFLOWS)[number];
interface Asset {
  body: Buffer;
  contentType: string;
}
interface SuiteOptions {
  browser: Browser;
  origin: string;
  productionHeaders: Record<string, string>;
  readProductionAsset(pathname: string): Asset | null;
}
interface CompiledFixture {
  readAsset(pathname: string): Promise<Asset | null>;
  isSourcePath(pathname: string): boolean;
  dispose(): Promise<void>;
}
interface Guard {
  closing: boolean;
  holdModules: boolean;
  held: Route[];
  outbound: number;
  errors: number;
  expectedInlineRefusal: boolean;
  inlineRefusals: number;
}

type GuardCauseBit = 1 | 2 | 4 | 8 | 16 | 32 | 64 | 128 | 256;
type UiGuardMask = number | 'not-read' | 'unavailable';
type AudiencePageErrorName =
  | 'ERROR'
  | 'TYPE_ERROR'
  | 'REFERENCE_ERROR'
  | 'RANGE_ERROR'
  | 'SYNTAX_ERROR'
  | 'URI_ERROR'
  | 'EVAL_ERROR'
  | 'AGGREGATE_ERROR'
  | 'DOM_EXCEPTION'
  | 'ABORT_ERROR'
  | 'INVALID_STATE_ERROR'
  | 'NOT_ALLOWED_ERROR'
  | 'NOT_FOUND_ERROR'
  | 'NOT_SUPPORTED_ERROR'
  | 'OPERATION_ERROR'
  | 'QUOTA_EXCEEDED_ERROR'
  | 'SECURITY_ERROR'
  | 'TIMEOUT_ERROR'
  | 'UNKNOWN_ERROR'
  | 'OTHER'
  | 'MISSING'
  | 'UNAVAILABLE';
type AudiencePageErrorMessage =
  | 'FIXTURE_VIEW_INVALID'
  | 'INVALID_VIEW'
  | 'TRANSPORT_DISABLED'
  | 'SECURITY_LOCAL_STORAGE'
  | 'SECURITY_SESSION_STORAGE'
  | 'SECURITY_CROSS_ORIGIN'
  | 'SECURITY_CSS_RULES'
  | 'SECURITY_HISTORY'
  | 'SECURITY_WEBSOCKET'
  | 'SECURITY_SANDBOX'
  | 'OTHER'
  | 'MISSING'
  | 'UNAVAILABLE';
type AudiencePageErrorSource =
  | 'SLIDE_SRCDOC'
  | 'FIXTURE_SOURCE'
  | 'OTHER'
  | 'MISSING'
  | 'UNAVAILABLE';
export interface AudiencePageErrorTuple {
  phase: UiPhase | 'UNMAPPED_PAGE';
  name: AudiencePageErrorName;
  message: AudiencePageErrorMessage;
  stackSource: AudiencePageErrorSource;
  callsiteBits: 0 | 1 | 2 | 3;
  line: number | null;
  column: number | null;
}
export interface AudiencePageErrorCapture {
  count: 0 | 1 | 2 | 3;
  overflow: boolean;
  events: AudiencePageErrorTuple[];
}
type AudiencePageErrorSnapshot = Readonly<{
  count: 0 | 1 | 2 | 3;
  overflow: boolean;
  events: readonly Readonly<AudiencePageErrorTuple>[];
}>;
type AudienceInitBoundarySample = string;
type AudienceInitBoundaryCapture = Record<'initial' | 'replacement', AudienceInitBoundarySample>;
export function finiteInitBoundarySample(value: unknown): AudienceInitBoundarySample {
  return typeof value === 'string' &&
    /^(?:NOT_SAMPLED|MISSING|UNAVAILABLE|COMPLETE|FAILED\((?:WEBSOCKET|RTC_PEER_CONNECTION|WEBKIT_RTC_PEER_CONNECTION|WEB_TRANSPORT|STORAGE_PROTOTYPE|CLIPBOARD|SHARE)\))$/.test(
      value
    )
    ? value
    : 'UNAVAILABLE';
}
export function captureAudienceInitBoundary(
  capture: AudienceInitBoundaryCapture | undefined,
  slot: keyof AudienceInitBoundaryCapture,
  value: unknown
): void {
  if (!capture || capture[slot] !== 'NOT_SAMPLED') return;
  capture[slot] = finiteInitBoundarySample(value);
}
export async function captureAudienceInitBoundaryRead(
  capture: AudienceInitBoundaryCapture | undefined,
  slot: keyof AudienceInitBoundaryCapture,
  read: () => Promise<unknown>
): Promise<void> {
  if (!capture || capture[slot] !== 'NOT_SAMPLED') return;
  let value: unknown = 'UNAVAILABLE';
  try {
    value = await read();
  } catch {
    // Diagnostic extraction must not change a successfully completed readiness probe.
  }
  captureAudienceInitBoundary(capture, slot, value);
}
interface GuardDiagnostics {
  categoryMask: number;
  consoleMask: UiGuardMask;
  pageErrors: AudiencePageErrorCapture;
  initBoundary: AudienceInitBoundaryCapture;
}
// Only original14 guards are registered; shared case15 guard behavior is unchanged.
const guardDiagnostics = new WeakMap<Guard, GuardDiagnostics>();
function recordGuardCause(guard: Guard, bit: GuardCauseBit): void {
  const diagnostic = guardDiagnostics.get(guard);
  if (diagnostic) diagnostic.categoryMask |= bit;
}
type OwnDiagnosticString = { state: 'VALUE'; value: string } | { state: 'MISSING' | 'UNAVAILABLE' };
function ownDiagnosticString(value: unknown, key: 'name' | 'message' | 'stack', cap: number) {
  try {
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null)
      return { state: 'UNAVAILABLE' } as const;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor) return { state: 'MISSING' } as const;
    if (
      !('value' in descriptor) ||
      typeof descriptor.value !== 'string' ||
      descriptor.value.length > cap
    )
      return { state: 'UNAVAILABLE' } as const;
    return { state: 'VALUE', value: descriptor.value } as const;
  } catch {
    return { state: 'UNAVAILABLE' } as const;
  }
}
function pageErrorName(field: OwnDiagnosticString): AudiencePageErrorName {
  if (field.state !== 'VALUE') return field.state;
  const names: Record<string, AudiencePageErrorName> = {
    Error: 'ERROR',
    TypeError: 'TYPE_ERROR',
    ReferenceError: 'REFERENCE_ERROR',
    RangeError: 'RANGE_ERROR',
    SyntaxError: 'SYNTAX_ERROR',
    URIError: 'URI_ERROR',
    EvalError: 'EVAL_ERROR',
    AggregateError: 'AGGREGATE_ERROR',
    DOMException: 'DOM_EXCEPTION',
    AbortError: 'ABORT_ERROR',
    InvalidStateError: 'INVALID_STATE_ERROR',
    NotAllowedError: 'NOT_ALLOWED_ERROR',
    NotFoundError: 'NOT_FOUND_ERROR',
    NotSupportedError: 'NOT_SUPPORTED_ERROR',
    OperationError: 'OPERATION_ERROR',
    QuotaExceededError: 'QUOTA_EXCEEDED_ERROR',
    SecurityError: 'SECURITY_ERROR',
    TimeoutError: 'TIMEOUT_ERROR',
    UnknownError: 'UNKNOWN_ERROR',
  };
  return Object.prototype.hasOwnProperty.call(names, field.value) ? names[field.value] : 'OTHER';
}
function pageErrorMessage(
  field: OwnDiagnosticString,
  name: AudiencePageErrorName
): AudiencePageErrorMessage {
  if (field.state !== 'VALUE') return field.state;
  if (field.value === 'fixture-view-invalid') return 'FIXTURE_VIEW_INVALID';
  if (field.value === 'invalid-view') return 'INVALID_VIEW';
  if (field.value === 'Synthetic transport is disabled') return 'TRANSPORT_DISABLED';
  if (name !== 'SECURITY_ERROR') return 'OTHER';
  if (field.value.startsWith("Failed to read the 'localStorage' property from 'Window':"))
    return 'SECURITY_LOCAL_STORAGE';
  if (field.value.startsWith("Failed to read the 'sessionStorage' property from 'Window':"))
    return 'SECURITY_SESSION_STORAGE';
  if (
    /^Blocked a frame with origin "[^"\r\n]+" from accessing a cross-origin frame\.$/.test(
      field.value
    )
  )
    return 'SECURITY_CROSS_ORIGIN';
  if (field.value.startsWith("Failed to read the 'cssRules' property from 'CSSStyleSheet':"))
    return 'SECURITY_CSS_RULES';
  if (/^Failed to execute '(?:pushState|replaceState)' on 'History':/.test(field.value))
    return 'SECURITY_HISTORY';
  if (field.value.startsWith("Failed to construct 'WebSocket':")) return 'SECURITY_WEBSOCKET';
  if (field.value === "The document is sandboxed and lacks the 'allow-same-origin' flag.")
    return 'SECURITY_SANDBOX';
  return 'OTHER';
}
function stackFrameCandidate(line: string): boolean {
  return /^\s*(?:at\b|[^@\r\n]+@|(?:about|blob|data|file|https?|node|webpack):)/i.test(line);
}
function stackFrame(line: string): [string | null, string, string, string] | null {
  const patterns = [
    /^\s*at\s+([A-Za-z_$][\w$]*)\s+\((about:srcdoc|https?:\/\/[^\s()]+):(\d+):(\d+)\)\s*$/,
    /^\s*at\s+([A-Za-z_$][\w$]*)\s+(about:srcdoc|https?:\/\/[^\s()]+):(\d+):(\d+)\s*$/,
    /^\s*at\s+(about:srcdoc|https?:\/\/[^\s()]+):(\d+):(\d+)\s*$/,
    /^\s*([A-Za-z_$][\w$]*)@(about:srcdoc|https?:\/\/[^\s()]+):(\d+):(\d+)\s*$/,
    /^\s*(about:srcdoc|https?:\/\/[^\s()]+):(\d+):(\d+)\s*$/,
  ] as const;
  for (let index = 0; index < patterns.length; index += 1) {
    const match = patterns[index].exec(line);
    if (!match) continue;
    return index === 2 || index === 4
      ? [null, match[1], match[2], match[3]]
      : [match[1], match[2], match[3], match[4]];
  }
  return null;
}
export function classifyAudiencePageError(
  error: unknown,
  phase: UiPhase | 'UNMAPPED_PAGE',
  fixtureOrigin: string,
  isFixtureSourcePath: (pathname: string) => boolean
): AudiencePageErrorTuple {
  const name = pageErrorName(ownDiagnosticString(error, 'name', 64));
  const message = pageErrorMessage(ownDiagnosticString(error, 'message', 256), name);
  const stack = ownDiagnosticString(error, 'stack', 8192);
  if (stack.state !== 'VALUE')
    return {
      phase,
      name,
      message,
      stackSource: stack.state,
      callsiteBits: 0,
      line: null,
      column: null,
    };
  let source: AudiencePageErrorSource = 'OTHER';
  let callsiteBits = 0;
  let position: [number, number] | null = null;
  let frames = 0;
  for (const line of stack.value.split(/\r?\n/)) {
    if (!stackFrameCandidate(line)) continue;
    frames += 1;
    if (frames > 8) break;
    const frame = stackFrame(line);
    if (!frame) continue;
    let family: AudiencePageErrorSource = 'OTHER';
    if (frame[1] === 'about:srcdoc') family = 'SLIDE_SRCDOC';
    else {
      try {
        const url = new URL(frame[1]);
        if (
          url.origin === fixtureOrigin &&
          !url.search &&
          !url.hash &&
          isFixtureSourcePath(url.pathname)
        )
          family = 'FIXTURE_SOURCE';
      } catch {
        // A malformed frame remains OTHER.
      }
    }
    if (family === 'SLIDE_SRCDOC')
      callsiteBits |= frame[0] === 'layout' ? 1 : frame[0] === 'updateCue' ? 2 : 0;
    if (source === 'OTHER' && family !== 'OTHER') {
      source = family;
      const row = Number(frame[2]);
      const column = Number(frame[3]);
      if (
        Number.isSafeInteger(row) &&
        row > 0 &&
        row <= 1_000_000 &&
        Number.isSafeInteger(column) &&
        column > 0 &&
        column <= 1_000_000
      )
        position = [row, column];
    }
  }
  return {
    phase,
    name,
    message,
    stackSource: source,
    callsiteBits: (callsiteBits & 3) as 0 | 1 | 2 | 3,
    line: position?.[0] ?? null,
    column: position?.[1] ?? null,
  };
}
export function captureAudiencePageError(
  capture: AudiencePageErrorCapture | undefined,
  phase: UiPhase | 'UNMAPPED_PAGE',
  error: unknown,
  fixtureOrigin: string,
  isFixtureSourcePath: (pathname: string) => boolean
): void {
  if (!capture) return;
  capture.count = Math.min(3, capture.count + 1) as 0 | 1 | 2 | 3;
  if (capture.events.length >= 2) {
    capture.overflow = true;
    return;
  }
  capture.events.push(
    Object.freeze(classifyAudiencePageError(error, phase, fixtureOrigin, isFixtureSourcePath))
  );
}
export function freezeAudiencePageErrors(
  capture: AudiencePageErrorCapture
): AudiencePageErrorSnapshot {
  return Object.freeze({
    count: capture.count,
    overflow: capture.overflow,
    events: Object.freeze([...capture.events]),
  });
}
function boundedDiagnosticMask(value: unknown, maximum: 7 | 63 | 511): UiGuardMask {
  if (value === 'not-read' || value === 'unavailable') return value;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum
    ? value
    : 'unavailable';
}
function captureGuardDiagnostics(guard: Guard, diagnostic: UiCaseDiagnostics): void {
  if (diagnostic.guardCauseMask !== 'not-read') return;
  const source = guardDiagnostics.get(guard);
  diagnostic.guardCauseMask = boundedDiagnosticMask(source?.categoryMask, 511);
  diagnostic.consoleProbe = boundedDiagnosticMask(source?.consoleMask, 7);
  diagnostic.pageErrors = source ? freezeAudiencePageErrors(source.pageErrors) : 'unavailable';
  diagnostic.initInitial = finiteInitBoundarySample(source?.initBoundary.initial);
  diagnostic.initReplacement = finiteInitBoundarySample(source?.initBoundary.replacement);
}

// Only host literals and identity-tagged assertions enter original-case diagnostics.
type UiPhase =
  | 'CASE_CONTEXT'
  | 'CASE_GUARDS'
  | 'CASE_PAGE'
  | 'BUILT_AUTHORITY'
  | 'BUILT_NAVIGATION'
  | 'BUILT_HEADERS'
  | 'BUILT_SCRUB'
  | 'BUILT_HANDOFF'
  | 'BUILT_HYDRATION'
  | 'BUILT_MISSING'
  | 'BUILT_PERSISTENCE'
  | 'FIXTURE_NAVIGATION'
  | 'FIXTURE_HEADERS'
  | 'FIXTURE_READY'
  | 'FIXTURE_METRICS'
  | 'FIXTURE_JOIN'
  | 'FIXTURE_WARNING'
  | 'FRAME_VISIBLE'
  | 'FRAME_POLICY'
  | 'FRAME_HANDLE'
  | 'FRAME_REVEAL'
  | 'FIT_SLIDE'
  | 'FIT_WIDTH'
  | 'SLIDE_CSSOM'
  | 'SLIDE_FOCUS'
  | 'SLIDE_TAB'
  | 'SLIDE_SCROLL'
  | 'SLIDE_SCROLL_ARM'
  | 'SLIDE_SCROLL_WAIT'
  | 'SLIDE_SCROLL_OFFSET'
  | 'SLIDE_SCROLL_CLEANUP'
  | 'SLIDE_REPEAT'
  | 'SLIDE_FONT'
  | 'DISPLAY_OPEN'
  | 'DISPLAY_WIDTH'
  | 'DISPLAY_ZOOM'
  | 'DISPLAY_RESET'
  | 'DISPLAY_ESCAPE'
  | 'SLIDE_STOCK'
  | 'SLIDE_STOCK_PROOF'
  | 'INLINE_PROBE'
  | 'INLINE_PROBE_ASSERT'
  | 'PAGE_OVERFLOW'
  | 'DECISION_SUPPLY'
  | 'DECISION_LABELS'
  | 'DECISION_DISPLAY'
  | 'DECISION_SIZE'
  | 'DECISION_RESIZE'
  | 'DECISION_VIEWPORT'
  | 'DECISION_RESET'
  | 'SHARE_OPEN'
  | 'SHARE_GESTURES'
  | 'SHARE_DEVICE_DENIAL'
  | 'SHARE_COPY_DENIAL'
  | 'SHARE_FOCUS'
  | 'HOST_START'
  | 'HOST_REOPEN'
  | 'HOST_REPLACE'
  | 'HOST_REPLACE_PENDING'
  | 'HOST_REPLACE_RELEASE'
  | 'HOST_STOP'
  | 'BLANK_STALE'
  | 'BLANK_UNAVAILABLE'
  | 'BLANK_PENDING'
  | 'BLANK_LATE'
  | 'BLANK_ENDED'
  | 'BLANK_ERROR'
  | 'BLANK_UNMOUNT'
  | 'CASE_CAPABILITIES'
  | 'CASE_DIAGNOSTICS'
  | 'CLEANUP_CONTEXT';
const UI_PROOF_CODES = [
  'document-status',
  'exact-production-headers',
  'pilot-warning-visible',
  'pilot-warning-copy',
  'fixture-initialized',
  'fixture-one-join',
  'opaque-tokens',
  'iframe-referrer',
  'slide-frame',
  'page-overflow',
  'rendered-qr-bitmap',
  'classic-bootstrap-before-hydration',
  'hydration-held',
  'no-live-route',
  'handoff-consumed',
  'invalid-invite-no-frame',
  'no-persisted-invite',
  'iframe-parent-isolation',
  'iframe-storage-isolation',
  'iframe-controlled-runtime',
  'iframe-system-fonts',
  'iframe-zero-resources',
  'iframe-scrollable',
  'keyboard-scrollend-endpoint',
  'keyboard-scrollend-supported',
  'keyboard-scrollend-complete',
  'keyboard-scrollend-cleanup',
  'identical-proof-frame-identity',
  'identical-proof-no-rebuild',
  'identical-proof-scroll',
  'identical-proof-focus',
  'no-inner-font-shrink',
  'manual-logical-dimensions',
  'display-focus-return',
  'stock-fallback-and-no-requests',
  'unhashed-script-refused',
  'complete-read-only-labels',
  'decision-controls',
  'minimum-reading-size',
  'maximum-reading-size',
  'actual-reading-enlargement',
  'reachable-control-targets',
  'native-viewport',
  'native-zoom-unrestricted',
  'reading-reset',
  'display-local-only',
  'opening-is-not-copy-or-share',
  'gesture-and-same-capability',
  'manual-copy-selection',
  'modal-tab-trap',
  'share-focus-return',
  'host-open-inert',
  'close-does-not-stop',
  'replacement-needs-confirmation',
  'old-invite-hidden-during-replacement',
  'replacement-capability-changed',
  'stop-hides-qr',
  'ended-no-reshare',
  'error-no-reshare',
  'dispose-once',
  'no-network-or-persistence-attempt',
  'clean-redacted-diagnostics',
] as const;
type UiProofCode = (typeof UI_PROOF_CODES)[number];
type UiFailureCode = UiProofCode | 'EXCEPTION' | 'DEADLINE' | 'CLEANUP_FAILED';
type UiScrollError = 'not-read' | 'timeout-name' | 'other';
type UiScrollPoll = number | 'not-read' | 'unavailable';
type UiScrollProbe =
  | 'not-read'
  | 'unavailable'
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23
  | 24
  | 25
  | 26
  | 27
  | 28
  | 29
  | 30
  | 31;
interface UiCaseDiagnostics {
  workflow: Workflow;
  viewport: (typeof VIEWPORTS)[number]['label'];
  phase: UiPhase;
  primary: Readonly<{ phase: UiPhase; code: UiFailureCode }> | null;
  contextCleanup: 'not-acquired' | 'pending' | 'ok' | 'failed';
  fixtureCleanup: 'pending' | 'ok' | 'failed';
  scrollProbe: UiScrollProbe;
  guardCauseMask: UiGuardMask;
  consoleProbe: UiGuardMask;
  pageErrors: AudiencePageErrorSnapshot | 'not-read' | 'unavailable';
  initInitial: AudienceInitBoundarySample;
  initReplacement: AudienceInitBoundarySample;
  scrollError: UiScrollError;
  scrollPoll: UiScrollPoll;
}
const uiPages = new WeakMap<Page, UiCaseDiagnostics>();
const uiProofErrors = new WeakMap<object, UiProofCode>();
function uiPhase(page: Page, phase: UiPhase): void {
  const diagnostic = uiPages.get(page);
  // Case15 pages have no entry. Late work cannot change a frozen primary failure.
  if (diagnostic && !diagnostic.primary) diagnostic.phase = phase;
}
function uiFailureCode(error: unknown): UiFailureCode {
  return error !== null && (typeof error === 'object' || typeof error === 'function')
    ? (uiProofErrors.get(error) ?? 'EXCEPTION')
    : 'EXCEPTION';
}
function freezeUiFailure(
  diagnostic: UiCaseDiagnostics,
  code: UiFailureCode,
  phase: UiPhase = diagnostic.phase
): void {
  diagnostic.primary ??= Object.freeze({ phase, code });
}
function classifyScrollError(error: unknown): Exclude<UiScrollError, 'not-read'> {
  if (error !== null && (typeof error === 'object' || typeof error === 'function')) {
    try {
      const ownName = Object.getOwnPropertyDescriptor(error, 'name');
      if (ownName && 'value' in ownName && ownName.value === 'TimeoutError') return 'timeout-name';
    } catch {
      // Classification is diagnostic only; never replace or inspect the original failure further.
    }
  }
  return 'other';
}
function pageErrorFailureText(
  value: AudiencePageErrorSnapshot | 'not-read' | 'unavailable'
): string {
  if (typeof value === 'string')
    return `pageErrorCount=${value} pageErrorOverflow=${value} pageError1=ABSENT pageError2=ABSENT`;
  const event = (index: number): string => {
    const item = value.events[index];
    return item
      ? [
          item.phase,
          item.name,
          item.message,
          item.stackSource,
          item.callsiteBits,
          item.line ?? 'ABSENT',
          item.column ?? 'ABSENT',
        ].join(',')
      : 'ABSENT';
  };
  return (
    `pageErrorCount=${value.count} pageErrorOverflow=${value.overflow ? 1 : 0} ` +
    `pageError1=${event(0)} pageError2=${event(1)}`
  );
}
export function uiFailureText(diagnostic: UiCaseDiagnostics): string {
  const primary = diagnostic.primary ?? { phase: diagnostic.phase, code: 'EXCEPTION' };
  return (
    `audience-ui-failure case=${diagnostic.workflow} viewport=${diagnostic.viewport} ` +
    `phase=${primary.phase} code=${primary.code} ` +
    `contextCleanup=${diagnostic.contextCleanup} fixtureCleanup=${diagnostic.fixtureCleanup} ` +
    `scrollProbe=${diagnostic.scrollProbe} ` +
    `guardCauseMask=${boundedDiagnosticMask(diagnostic.guardCauseMask, 511)} ` +
    `consoleProbe=${boundedDiagnosticMask(diagnostic.consoleProbe, 7)} ` +
    `${pageErrorFailureText(diagnostic.pageErrors)} ` +
    `initInitial=${finiteInitBoundarySample(diagnostic.initInitial)} initReplacement=${finiteInitBoundarySample(diagnostic.initReplacement)} ` +
    `scrollError=${diagnostic.scrollError} ` +
    `scrollPoll=${boundedDiagnosticMask(diagnostic.scrollPoll, 63)}`
  );
}

function requireProof(value: unknown, code: string): asserts value {
  // Never append actual values, browser errors, URLs or payloads to failure text.
  if (!value) {
    const error = new Error(`audience-proof-${code}`);
    if ((UI_PROOF_CODES as readonly string[]).includes(code))
      uiProofErrors.set(error, code as UiProofCode);
    throw error;
  }
}

/** Isolated production-mode compilation, not an app build or a production route. */
export async function compileAudienceFixture(): Promise<CompiledFixture> {
  const root = await mkdtemp(resolve(tmpdir(), 'cynario-audience-csp-'));
  try {
    requireProof(root !== REPO_ROOT && !root.startsWith(REPO_ROOT + sep), 'temporary-root');
    const pages = resolve(root, 'src/pages');
    const output = resolve(root, 'output');
    await mkdir(pages, { recursive: true });
    await mkdir(resolve(root, 'empty-public'));
    await symlink(
      resolve(REPO_ROOT, 'node_modules'),
      resolve(root, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    const fixture = resolve(REPO_ROOT, 'scripts/fixtures/AudienceCspFixture.svelte');
    await writeFile(
      resolve(pages, 'index.astro'),
      [
        '---',
        `import Fixture from ${JSON.stringify(fixture)};`,
        '---',
        '<!doctype html><html lang="en"><head><meta charset="utf-8" />',
        '<meta name="viewport" content="width=device-width, initial-scale=1" />',
        '<title>Synthetic audience browser fixture</title>',
        `<link rel="stylesheet" href="${FIXTURE_PREFIX}production.css" />`,
        '</head><body><Fixture client:only="svelte" /></body></html>',
      ].join('\n')
    );
    // Public installed Astro/Svelte APIs; no compiler substitution or package installation.
    const [{ build }, { default: svelte }] = await Promise.all([
      import('astro'),
      import('@astrojs/svelte'),
    ]);
    await build({
      root,
      configFile: false,
      base: FIXTURE_PREFIX.slice(0, -1),
      outDir: output,
      publicDir: resolve(root, 'empty-public'),
      cacheDir: resolve(root, 'cache'),
      logLevel: 'silent',
      integrations: [svelte()],
      vite: {
        cacheDir: resolve(root, 'vite-cache'),
        resolve: { alias: { '@': resolve(REPO_ROOT, 'src') } },
        build: { sourcemap: false },
      },
    });
    const sourcePaths = new Set<string>();
    return {
      async readAsset(pathname) {
        if (!pathname.startsWith(FIXTURE_PREFIX)) return null;
        const relative = decodeURIComponent(pathname.slice(FIXTURE_PREFIX.length));
        if (relative.includes('\0')) return null;
        const path = resolve(output, relative || 'index.html');
        if (!path.startsWith(output + sep)) return null;
        try {
          const body = await readFile(path);
          const extension = extname(path);
          if (extension === '.js') sourcePaths.add(pathname);
          return {
            body,
            contentType:
              extension === '.html'
                ? 'text/html; charset=utf-8'
                : extension === '.css'
                  ? 'text/css; charset=utf-8'
                  : extension === '.js'
                    ? 'text/javascript; charset=utf-8'
                    : 'application/octet-stream',
          };
        } catch {
          return null;
        }
      },
      isSourcePath: (pathname) => sourcePaths.has(pathname),
      dispose: () => rm(root, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

function productionCss(options: SuiteOptions): Buffer {
  const asset = options.readProductionAsset('/audience');
  requireProof(asset, 'audience-built-output');
  const html = asset.body.toString('utf8');
  const css: string[] = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel=["']stylesheet["']/i.test(match[0])) continue;
    const href = /\bhref=["']([^"']+)["']/i.exec(match[0])?.[1];
    requireProof(href, 'stylesheet-reference');
    const url = new URL(href, options.origin + '/audience');
    requireProof(url.origin === options.origin && !url.search && !url.hash, 'stylesheet-origin');
    const sheet = options.readProductionAsset(url.pathname);
    requireProof(sheet, 'stylesheet-output');
    // Preserve each real stylesheet URL so its relative asset URLs retain their base.
    css.push(`@import url(${JSON.stringify(url.pathname)});`);
  }
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) css.push(match[1]);
  requireProof(css.length > 0, 'production-styles');
  return Buffer.from(css.join('\n'));
}

async function installGuards(
  context: BrowserContext,
  options: SuiteOptions,
  fixture: CompiledFixture,
  css: Buffer,
  guard: Guard
) {
  // All URLs and browser messages remain transient. Counters, not raw diagnostics, leave a case.
  context.on('page', (page) => {
    page.on('pageerror', (error) => {
      if (!guard.closing) {
        guard.errors += 1;
        recordGuardCause(guard, 8);
        captureAudiencePageError(
          guardDiagnostics.get(guard)?.pageErrors,
          uiPages.get(page)?.phase ?? 'UNMAPPED_PAGE',
          error,
          options.origin,
          fixture.isSourcePath
        );
      }
    });
    page.on('console', (message) => {
      if (guard.closing || message.type() !== 'error') return;
      const exemptionActive = guard.expectedInlineRefusal;
      let acceptedPrefix: boolean | undefined;
      let exactProbeHash: boolean | undefined;
      if (
        exemptionActive &&
        (acceptedPrefix =
          /^(?:Refused to execute inline script|Executing inline script violates)/i.test(
            message.text()
          )) &&
        (exactProbeHash = message.text().includes('sha256-' + INLINE_PROBE_HASH))
      )
        guard.inlineRefusals += 1;
      else {
        guard.errors += 1;
        recordGuardCause(guard, 16);
        const diagnostic = guardDiagnostics.get(guard);
        if (diagnostic && diagnostic.consoleMask === 'not-read') {
          // Freeze one rejected event; extra reads cannot change the exemption decision.
          diagnostic.consoleMask = 'unavailable';
          try {
            acceptedPrefix ??=
              /^(?:Refused to execute inline script|Executing inline script violates)/i.test(
                message.text()
              );
            exactProbeHash ??= message.text().includes('sha256-' + INLINE_PROBE_HASH);
            diagnostic.consoleMask = boundedDiagnosticMask(
              (exemptionActive ? 1 : 0) | (acceptedPrefix ? 2 : 0) | (exactProbeHash ? 4 : 0),
              7
            );
          } catch {
            // No raw message or diagnostic-read exception is retained.
          }
        }
      }
    });
    page.on('response', (response) => {
      if (!guard.closing && response.status() >= 400) {
        guard.errors += 1;
        recordGuardCause(guard, 32);
      }
    });
    page.on('requestfailed', () => {
      if (guard.closing) return;
      guard.errors += 1;
      recordGuardCause(guard, 64);
    });
    page.on('download', (download) => {
      guard.errors += 1;
      recordGuardCause(guard, 128);
      void download.cancel().catch(() => {});
    });
  });
  await context.routeWebSocket('**/*', (socket) => {
    guard.outbound += 1;
    recordGuardCause(guard, 1);
    socket.close();
  });
  await context.route('**/*', async (route) => {
    if (guard.closing) {
      await route.abort().catch(() => {});
      return;
    }
    try {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== options.origin || request.method() !== 'GET') {
        guard.outbound += 1;
        recordGuardCause(guard, 2);
        await route.abort();
        return;
      }
      if (guard.holdModules && request.resourceType() === 'script') {
        guard.held.push(route);
        return; // Closed/aborted in finally; never released to a real viewer transport.
      }
      const asset =
        url.pathname === '/config.json'
          ? { body: Buffer.from('{}'), contentType: 'application/json; charset=utf-8' }
          : url.pathname === FIXTURE_PREFIX + 'production.css'
            ? { body: css, contentType: 'text/css; charset=utf-8' }
            : url.pathname.startsWith(FIXTURE_PREFIX)
              ? await fixture.readAsset(url.pathname)
              : options.readProductionAsset(url.pathname);
      if (!asset) {
        guard.outbound += 1;
        recordGuardCause(guard, 4);
        await route.abort();
        return;
      }
      await route.fulfill({
        status: 200,
        headers: { ...options.productionHeaders, 'cache-control': 'no-store' },
        contentType: asset.contentType,
        body: asset.body,
      });
    } catch {
      if (!guard.closing) {
        guard.errors += 1;
        recordGuardCause(guard, 256);
      }
      await route.abort().catch(() => {});
    }
  });
  await context.addInitScript(() => {
    const initBoundary = {
      started: true,
      currentOperation: 'STARTED',
      result: 'STARTED',
      complete: false,
      failed: false,
    };
    let installed = false;
    try {
      installed = Reflect.defineProperty(window, '__cynarioInit', { value: initBoundary });
    } catch {
      // Marker installation is diagnostic only; original guard setup must continue.
    }
    const writeInitBoundary = (write: () => void) => {
      if (!installed) return;
      try {
        write();
      } catch {
        installed = false;
      }
    };
    const attempt = <T>(operation: string, setup: () => T): T => {
      writeInitBoundary(() => (initBoundary.currentOperation = operation));
      try {
        return setup();
      } catch (error) {
        writeInitBoundary(() => {
          initBoundary.failed = true;
          initBoundary.result = `FAILED(${initBoundary.currentOperation})`;
        });
        throw error;
      }
    };
    const define = (operation: string, ...args: Parameters<typeof Object.defineProperty>) =>
      attempt(operation, () => Object.defineProperty(...args));
    const bump = (key: string) => {
      const root = document.documentElement;
      if (root) root.setAttribute(key, String(Number(root.getAttribute(key) ?? 0) + 1));
    };
    const blocked = function () {
      bump('data-audience-network-attempts');
      console.error('audience-fixture-transport-blocked');
      throw new DOMException('Synthetic transport is disabled', 'NotAllowedError');
    };
    for (const [name, operation] of [
      ['WebSocket', 'WEBSOCKET'],
      ['RTCPeerConnection', 'RTC_PEER_CONNECTION'],
      ['webkitRTCPeerConnection', 'WEBKIT_RTC_PEER_CONNECTION'],
      ['WebTransport', 'WEB_TRANSPORT'],
    ] as const) {
      if (name in globalThis)
        define(operation, globalThis, name, { configurable: true, value: blocked });
    }
    const originalSet = attempt('STORAGE_PROTOTYPE', () => Storage.prototype.setItem);
    const patchedSetItem: typeof Storage.prototype.setItem = function setItem(
      this: Storage,
      key,
      value
    ) {
      if (/a1\.[A-Za-z0-9_-]{22}\./.test(String(value))) {
        bump('data-audience-persistence-attempts');
        console.error('audience-fixture-capability-persistence');
      }
      return originalSet.call(this, key, value);
    };
    attempt('STORAGE_PROTOTYPE', () => (Storage.prototype.setItem = patchedSetItem));
    // Browser API mocks only. No bootstrap, Reveal, CSP or application state is substituted.
    let lastCopied: string | null = null;
    define('CLIPBOARD', navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(value: string) {
          bump('data-fixture-copy-calls');
          const root = document.documentElement;
          root.dataset.fixtureCopyGesture = String(navigator.userActivation.isActive);
          const url = new URL(value);
          root.dataset.fixtureCopyCanonical = String(
            url.origin === location.origin &&
              url.pathname === '/audience' &&
              !url.search &&
              url.hash.startsWith('#a1.')
          );
          if (root.dataset.fixtureCopyDeny === 'true')
            throw new DOMException('Synthetic denial', 'NotAllowedError');
          root.dataset.fixtureCopyChanged = String(lastCopied !== null && lastCopied !== value);
          lastCopied = value;
        },
      },
    });
    define('SHARE', navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => {
        bump('data-fixture-share-calls');
        const root = document.documentElement;
        root.dataset.fixtureShareGesture = String(navigator.userActivation.isActive);
        root.dataset.fixtureShareSame = String(lastCopied !== null && data.url === lastCopied);
        if (root.dataset.fixtureShareDeny === 'true')
          throw new DOMException('Synthetic denial', 'AbortError');
      },
    });
    writeInitBoundary(() => {
      initBoundary.complete = true;
      initBoundary.result = 'COMPLETE';
    });
  });
}

async function assertHeaders(
  response: Awaited<ReturnType<Page['goto']>>,
  headers: Record<string, string>
) {
  requireProof(response?.status() === 200, 'document-status');
  const received = response.headers();
  requireProof(
    Object.entries(headers).every(([key, value]) => received[key.toLowerCase()] === value),
    'exact-production-headers'
  );
}
async function operator(page: Page, action: string) {
  // Test-only fixture controls; not a production hook and not a sharing user gesture.
  await page
    .locator(`[data-fixture="${action}"]`)
    .evaluate((element) => (element as HTMLButtonElement).click());
}
async function metric(page: Page, name: string) {
  return page.locator('[data-fixture-metrics]').getAttribute(`data-${name}`);
}
async function pilotVisible(page: Page, scope: string) {
  const warning = page.locator(scope + ' [data-audience-pilot]');
  await warning.scrollIntoViewIfNeeded();
  requireProof(await warning.isVisible(), 'pilot-warning-visible');
  requireProof(
    (await warning.innerText()).replace(/\s+/g, ' ').trim() ===
      'Trusted-group pilot. Share only with people you trust; recipients can reshare the link. Anyone holding it could deliberately overwhelm browsers and interrupt the session.',
    'pilot-warning-copy'
  );
}
async function fixtureReady(page: Page, options: SuiteOptions) {
  uiPhase(page, 'FIXTURE_NAVIGATION');
  const response = await page.goto(options.origin + FIXTURE_PREFIX, { waitUntil: 'load' });
  uiPhase(page, 'FIXTURE_HEADERS');
  await assertHeaders(response, options.productionHeaders);
  uiPhase(page, 'FIXTURE_READY');
  await page.locator('[data-fixture-metrics][data-ready="true"]').waitFor();
  uiPhase(page, 'FIXTURE_METRICS');
  requireProof((await metric(page, 'failed')) === 'false', 'fixture-initialized');
  uiPhase(page, 'FIXTURE_JOIN');
  requireProof((await metric(page, 'joins')) === '1', 'fixture-one-join');
  uiPhase(page, 'FIXTURE_WARNING');
  await pilotVisible(page, '.audience-viewer');
}
async function frameReady(
  page: Page,
  initBoundary?: AudienceInitBoundaryCapture,
  initSlot?: keyof AudienceInitBoundaryCapture
): Promise<Frame> {
  const locator = page.locator('.audience-viewer iframe');
  uiPhase(page, 'FRAME_VISIBLE');
  await locator.waitFor({ state: 'visible' });
  uiPhase(page, 'FRAME_POLICY');
  requireProof((await locator.getAttribute('sandbox')) === 'allow-scripts', 'opaque-tokens');
  requireProof((await locator.getAttribute('referrerpolicy')) === 'no-referrer', 'iframe-referrer');
  uiPhase(page, 'FRAME_HANDLE');
  const handle = await locator.elementHandle();
  const frame = await handle?.contentFrame();
  await handle?.dispose();
  requireProof(frame, 'slide-frame');
  uiPhase(page, 'FRAME_REVEAL');
  const readiness = await frame.waitForFunction(
    (sampleInitBoundary) => {
      const reveal = (window as Window & { Reveal?: { isReady(): boolean } }).Reveal;
      const ready =
        reveal?.isReady() === true &&
        document.querySelectorAll('.slides > section.present').length === 1;
      if (!ready || !sampleInitBoundary) return ready;
      try {
        const marker = Object.getOwnPropertyDescriptor(window, '__cynarioInit');
        if (!marker) return 'MISSING';
        const result =
          'value' in marker && typeof marker.value === 'object' && marker.value !== null
            ? Object.getOwnPropertyDescriptor(marker.value, 'result')
            : undefined;
        return result &&
          'value' in result &&
          typeof result.value === 'string' &&
          /^(?:COMPLETE|FAILED\((?:WEBSOCKET|RTC_PEER_CONNECTION|WEBKIT_RTC_PEER_CONNECTION|WEB_TRANSPORT|STORAGE_PROTOTYPE|CLIPBOARD|SHARE)\))$/.test(
            result.value
          )
          ? result.value
          : 'UNAVAILABLE';
      } catch {
        return 'UNAVAILABLE';
      }
    },
    Boolean(initBoundary && initSlot)
  );
  if (initBoundary && initSlot)
    await captureAudienceInitBoundaryRead(initBoundary, initSlot, () => readiness.jsonValue());
  return frame;
}
async function noOverflow(page: Page) {
  uiPhase(page, 'PAGE_OVERFLOW');
  requireProof(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 &&
        document.body.scrollWidth <= document.documentElement.clientWidth + 1
    ),
    'page-overflow'
  );
}
async function blank(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector('.audience-viewer main');
    return (
      !root ||
      (!root.querySelector('iframe, .decision-view') &&
        !/Current-only synthetic surface|Read this complete current Decision/.test(
          root.textContent ?? ''
        ))
    );
  });
}
async function qrReady(page: Page) {
  const qr = page.getByAltText('Scan to open this participant link', { exact: true });
  await qr.waitFor({ state: 'visible' });
  requireProof(
    await qr.evaluate(
      (element) =>
        element instanceof HTMLImageElement &&
        element.complete &&
        element.naturalWidth > 0 &&
        element.naturalHeight > 0 &&
        element.src.startsWith('data:image/png;base64,')
    ),
    'rendered-qr-bitmap'
  );
}
async function pauseFrames(page: Page) {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
}
async function fitProof(page: Page, mode: 'slide' | 'width') {
  uiPhase(page, mode === 'slide' ? 'FIT_SLIDE' : 'FIT_WIDTH');
  await page.waitForFunction((kind) => {
    const iframe = document.querySelector<HTMLIFrameElement>('.audience-viewer iframe');
    const viewport = document.querySelector<HTMLElement>('[data-audience-scroll]');
    if (!iframe || !viewport || !viewport.clientWidth || !viewport.clientHeight) return false;
    const expected =
      kind === 'width'
        ? viewport.clientWidth / 960
        : Math.min(viewport.clientWidth / 960, viewport.clientHeight / 600, 1);
    const scale = new DOMMatrixReadOnly(getComputedStyle(iframe).transform).a;
    return (
      iframe.clientWidth === 960 &&
      iframe.clientHeight === 600 &&
      Math.abs(scale - expected) < 0.005
    );
  }, mode);
}

async function bootstrapCase(page: Page, options: SuiteOptions, guard: Guard, workflow: Workflow) {
  uiPhase(page, 'BUILT_AUTHORITY');
  let fragment = '';
  if (workflow === 'built-malformed') fragment = '#malformed-synthetic-invite';
  if (workflow === 'built-oversized') fragment = '#' + 'x'.repeat(513);
  if (workflow === 'built-valid-held') {
    guard.holdModules = true;
    fragment = '#' + (await createAudienceAuthority(webcrypto as unknown as Crypto)).invite;
  }
  uiPhase(page, 'BUILT_NAVIGATION');
  const response = await page.goto(options.origin + '/audience?fixture=discard' + fragment, {
    waitUntil: workflow === 'built-valid-held' ? 'commit' : 'load',
  });
  uiPhase(page, 'BUILT_HEADERS');
  await assertHeaders(response, options.productionHeaders);
  uiPhase(page, 'BUILT_SCRUB');
  await page.waitForFunction(
    () => location.pathname === '/audience' && !location.search && !location.hash
  );
  if (workflow === 'built-valid-held') {
    uiPhase(page, 'BUILT_HANDOFF');
    await page.waitForFunction(
      () =>
        typeof (window as Window & { __cynarioAudienceFragment?: unknown })
          .__cynarioAudienceFragment === 'string'
    );
    requireProof(
      await page.evaluate(
        (expected) =>
          (window as Window & { __cynarioAudienceFragment?: unknown }).__cynarioAudienceFragment ===
          expected,
        fragment
      ),
      'classic-bootstrap-before-hydration'
    );
    uiPhase(page, 'BUILT_HYDRATION');
    requireProof(guard.held.length > 0, 'hydration-held');
    requireProof((await page.locator('.audience-viewer iframe').count()) === 0, 'no-live-route');
  } else {
    uiPhase(page, 'BUILT_MISSING');
    await page
      .getByRole('heading', { name: 'Open your participant link again', exact: true })
      .waitFor();
    requireProof(
      await page.evaluate(() => !Object.hasOwn(window, '__cynarioAudienceFragment')),
      'handoff-consumed'
    );
    requireProof((await page.locator('iframe').count()) === 0, 'invalid-invite-no-frame');
    await noOverflow(page);
  }
  uiPhase(page, 'BUILT_PERSISTENCE');
  requireProof(
    await page.evaluate(() => {
      const hasInvite = (store: Storage) =>
        Array.from({ length: store.length }, (_, index) => store.getItem(store.key(index)!)).some(
          (value) => /a1\.[A-Za-z0-9_-]{22}\./.test(value ?? '')
        );
      return (
        !hasInvite(localStorage) &&
        !hasInvite(sessionStorage) &&
        !/a1\.[A-Za-z0-9_-]{22}\./.test(JSON.stringify(history.state))
      );
    }),
    'no-persisted-invite'
  );
}

async function keyboardScrollBaseline(page: Page, frame: Frame): Promise<number> {
  uiPhase(page, 'SLIDE_SCROLL_ARM');
  // Synchronous setup returns a handle, never a browser promise waiting on an event.
  const observer = await frame.evaluateHandle(() => {
    const owner = document;
    const element = owner.querySelector<HTMLElement>('[data-slide-scroll]');
    const supported = element !== null && 'onscrollend' in element;
    let disposed = false;
    let keyboardStarted = false;
    let startOffset = 0;
    let progressed = false;
    let endOffset: number | null = null;
    let sawKey = false;
    let sawPositiveScroll = false;
    let sawScrollEnd = false;
    let invalidatedAfterEnd = false;
    // One fixed-size entry sample for the last actual wait predicate poll; null means unavailable.
    let lastPollMask: number | null = 0;
    const sameEndpoint = () =>
      !disposed &&
      element !== null &&
      element.isConnected &&
      element.ownerDocument === owner &&
      owner === document &&
      owner.querySelectorAll('[data-slide-scroll]').length === 1 &&
      owner.querySelector('[data-slide-scroll]') === element;
    const keydown = (event: KeyboardEvent) => {
      if (
        !element ||
        !sameEndpoint() ||
        !event.isTrusted ||
        event.target !== element ||
        event.key !== 'PageDown'
      )
        return;
      sawKey = true;
      keyboardStarted = true;
      startOffset = element.scrollTop;
      progressed = false;
      if (endOffset !== null) invalidatedAfterEnd = true;
      endOffset = null;
    };
    const scroll = (event: Event) => {
      if (!element || !sameEndpoint() || !event.isTrusted || event.target !== element) return;
      if (element.scrollTop > 0) sawPositiveScroll = true;
      if (endOffset !== null && element.scrollTop !== endOffset) {
        invalidatedAfterEnd = true;
        endOffset = null;
      }
      if (keyboardStarted && element.scrollTop > startOffset && element.scrollTop > 0)
        progressed = true;
    };
    const scrollend = (event: Event) => {
      if (element && sameEndpoint() && event.isTrusted && event.target === element)
        sawScrollEnd = true;
      if (
        element &&
        sameEndpoint() &&
        event.isTrusted &&
        event.target === element &&
        keyboardStarted &&
        progressed &&
        element.scrollTop > startOffset &&
        element.scrollTop > 0
      )
        endOffset = element.scrollTop;
    };
    const completionPredicate = () =>
      element !== null &&
      sameEndpoint() &&
      keyboardStarted &&
      progressed &&
      endOffset !== null &&
      endOffset > startOffset &&
      endOffset > 0 &&
      element.scrollTop === endOffset;
    const sampleLastPoll = () => {
      let mask = 1;
      try {
        if (keyboardStarted && progressed) mask |= 2;
        if (endOffset !== null && endOffset > startOffset && endOffset > 0) mask |= 4;
        if (invalidatedAfterEnd) mask |= 8;
        if (sameEndpoint()) mask |= 16;
        if (element !== null && endOffset !== null && element.scrollTop === endOffset) mask |= 32;
        lastPollMask = mask;
      } catch {
        lastPollMask = null;
      }
    };
    const complete = () => {
      // Sampling cannot throw or alter the byte-equivalent predicate evaluated once below.
      sampleLastPoll();
      return completionPredicate();
    };
    const dispose = () => {
      disposed = true;
      element?.removeEventListener('keydown', keydown);
      element?.removeEventListener('scroll', scroll);
      element?.removeEventListener('scrollend', scrollend);
    };
    try {
      if (supported && element) {
        element.addEventListener('keydown', keydown);
        element.addEventListener('scroll', scroll);
        element.addEventListener('scrollend', scrollend);
      }
    } catch (error: unknown) {
      try {
        dispose();
      } catch {
        // Preserve setup failure; the owning context still performs final teardown.
      }
      throw error;
    }
    return {
      supported,
      sameEndpoint,
      complete,
      // Offset and postfailure reads use the predicate without overwriting the last wait poll.
      offset: () => (completionPredicate() ? element!.scrollTop : null),
      // Bits 0..4 preserve the existing postfailure snapshot; the final slot is lastPollMask.
      snapshot: () =>
        [
          sawKey,
          sawPositiveScroll,
          sawScrollEnd,
          sameEndpoint(),
          completionPredicate(),
          lastPollMask,
        ] as const,
      dispose,
    };
  });
  let completion: { dispose(): Promise<void> } | null = null;
  let failure: { error: unknown } | null = null;
  let cleanupFailed = false;
  let baseline = 0;
  try {
    requireProof(
      await observer.evaluate((probe) => probe.sameEndpoint()),
      'keyboard-scrollend-endpoint'
    );
    requireProof(
      await observer.evaluate((probe) => probe.supported),
      'keyboard-scrollend-supported'
    );
    uiPhase(page, 'SLIDE_SCROLL');
    await page.keyboard.press('PageDown');
    uiPhase(page, 'SLIDE_SCROLL_WAIT');
    // The context default wait bound and outer case deadline remain authoritative.
    completion = await frame.waitForFunction((probe) => probe.complete(), observer);
    uiPhase(page, 'SLIDE_SCROLL_OFFSET');
    const offset = await observer.evaluate((probe) => probe.offset());
    requireProof(offset !== null, 'keyboard-scrollend-complete');
    baseline = offset;
  } catch (error: unknown) {
    const diagnostic = uiPages.get(page);
    const failurePhase = diagnostic?.phase;
    const firstFailure = diagnostic !== undefined && diagnostic.primary === null;
    if (diagnostic) freezeUiFailure(diagnostic, uiFailureCode(error));
    failure = { error };
    if (
      firstFailure &&
      diagnostic &&
      (failurePhase === 'SLIDE_SCROLL_WAIT' || failurePhase === 'SLIDE_SCROLL_OFFSET')
    ) {
      if (diagnostic.scrollError === 'not-read')
        diagnostic.scrollError = classifyScrollError(error);
      if (diagnostic.scrollProbe === 'not-read' && diagnostic.scrollPoll === 'not-read') {
        // One synchronous snapshot evaluation, still inside the existing outer case deadline.
        diagnostic.scrollProbe = 'unavailable';
        diagnostic.scrollPoll = 'unavailable';
        try {
          const snapshot: unknown = await observer.evaluate((probe) => probe.snapshot());
          if (
            Array.isArray(snapshot) &&
            snapshot.length === 6 &&
            [0, 1, 2, 3, 4].every((index) => typeof snapshot[index] === 'boolean') &&
            (snapshot[5] === null ||
              (typeof snapshot[5] === 'number' &&
                Number.isInteger(snapshot[5]) &&
                snapshot[5] >= 0 &&
                snapshot[5] <= 63))
          ) {
            const mask =
              (snapshot[0] ? 1 : 0) |
              (snapshot[1] ? 2 : 0) |
              (snapshot[2] ? 4 : 0) |
              (snapshot[3] ? 8 : 0) |
              (snapshot[4] ? 16 : 0);
            if (Number.isInteger(mask) && mask >= 0 && mask <= 31)
              diagnostic.scrollProbe = mask as UiScrollProbe;
            diagnostic.scrollPoll = snapshot[5] === null ? 'unavailable' : snapshot[5];
          }
        } catch {
          // Availability is diagnostic only; never replace or inspect the original failure.
        }
      }
    }
  } finally {
    uiPhase(page, 'SLIDE_SCROLL_CLEANUP');
    try {
      await observer.evaluate((probe) => probe.dispose());
    } catch {
      cleanupFailed = true;
    }
    try {
      await completion?.dispose();
    } catch {
      cleanupFailed = true;
    }
    try {
      await observer.dispose();
    } catch {
      cleanupFailed = true;
    }
  }
  if (failure) throw failure.error;
  requireProof(!cleanupFailed, 'keyboard-scrollend-cleanup');
  uiPhase(page, 'SLIDE_SCROLL');
  return baseline;
}

async function slidesCase(page: Page, options: SuiteOptions, guard: Guard) {
  await fixtureReady(page, options);
  const initBoundary = guardDiagnostics.get(guard)?.initBoundary;
  let frame = await frameReady(page, initBoundary, 'initial');
  await fitProof(page, 'slide');
  uiPhase(page, 'SLIDE_CSSOM');
  const proof = await frame.evaluate(() => {
    const reveal = (window as Window & { Reveal?: { getConfig(): Record<string, unknown> } })
      .Reveal;
    const config = reveal?.getConfig();
    const blocked = (read: () => unknown) => {
      try {
        read();
        return false;
      } catch {
        return true;
      }
    };
    const scroll = document.querySelector<HTMLElement>('[data-slide-scroll]');
    return {
      parent: blocked(() => parent.document.body),
      storage: blocked(() => parent.localStorage.length),
      controlled:
        !!config &&
        config.transition === 'none' &&
        ['controls', 'keyboard', 'touch', 'fragments', 'postMessage', 'postMessageEvents'].every(
          (key) => config[key] === false
        ) &&
        !document.querySelector('[data-slide-content]')?.hasAttribute('inert'),
      fonts: /system-ui/.test(getComputedStyle(document.querySelector('.reveal')!).fontFamily),
      resources: performance.getEntriesByType('resource').length,
      scrollable:
        !!scroll &&
        scroll.clientHeight > 0 &&
        scroll.scrollHeight > scroll.clientHeight &&
        /auto|scroll/.test(getComputedStyle(scroll).overflowY),
    };
  });
  requireProof(proof.parent, 'iframe-parent-isolation');
  requireProof(proof.storage, 'iframe-storage-isolation');
  requireProof(proof.controlled, 'iframe-controlled-runtime');
  requireProof(proof.fonts, 'iframe-system-fonts');
  requireProof(proof.resources === 0, 'iframe-zero-resources');
  requireProof(proof.scrollable, 'iframe-scrollable');
  uiPhase(page, 'SLIDE_FOCUS');
  await page
    .getByRole('region', { name: 'Current slide, independently scrollable', exact: true })
    .focus();
  uiPhase(page, 'SLIDE_TAB');
  await page.keyboard.press('Tab');
  await frame.waitForFunction(() => document.activeElement?.matches('[data-slide-scroll]'));
  const scrollTop = await keyboardScrollBaseline(page, frame);
  const originalIframe = await page.locator('.audience-viewer iframe').elementHandle();
  const documents = await metric(page, 'documents');
  uiPhase(page, 'SLIDE_REPEAT');
  await operator(page, 'repeat');
  await pauseFrames(page);
  requireProof(
    await originalIframe?.evaluate((element) => element.isConnected),
    'identical-proof-frame-identity'
  );
  requireProof((await metric(page, 'documents')) === documents, 'identical-proof-no-rebuild');
  requireProof(
    (await frame.locator('[data-slide-scroll]').evaluate((element) => element.scrollTop)) ===
      scrollTop,
    'identical-proof-scroll'
  );
  requireProof(
    await frame.evaluate(() => document.activeElement?.matches('[data-slide-scroll]')),
    'identical-proof-focus'
  );
  await originalIframe?.dispose();
  uiPhase(page, 'SLIDE_FONT');
  const fontSize = await frame
    .locator('p')
    .first()
    .evaluate((element) => getComputedStyle(element).fontSize);
  uiPhase(page, 'DISPLAY_OPEN');
  await page.getByRole('button', { name: 'Display', exact: true }).click();
  uiPhase(page, 'DISPLAY_WIDTH');
  await page.getByRole('button', { name: 'Fit width', exact: true }).click();
  await fitProof(page, 'width');
  uiPhase(page, 'DISPLAY_ZOOM');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await pauseFrames(page);
  requireProof(
    (await frame
      .locator('p')
      .first()
      .evaluate((element) => getComputedStyle(element).fontSize)) === fontSize,
    'no-inner-font-shrink'
  );
  requireProof(
    await page
      .locator('.audience-viewer iframe')
      .evaluate((element) => element.clientWidth === 960 && element.clientHeight === 600),
    'manual-logical-dimensions'
  );
  uiPhase(page, 'DISPLAY_RESET');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await fitProof(page, 'slide');
  uiPhase(page, 'DISPLAY_ESCAPE');
  await page.keyboard.press('Escape');
  requireProof(
    await page
      .getByRole('button', { name: 'Display', exact: true })
      .evaluate((element) => document.activeElement === element),
    'display-focus-return'
  );
  uiPhase(page, 'SLIDE_STOCK');
  await operator(page, 'stock');
  frame = await frameReady(page, initBoundary, 'replacement');
  uiPhase(page, 'SLIDE_STOCK_PROOF');
  requireProof(
    await frame.evaluate(
      () =>
        /system-ui/.test(getComputedStyle(document.querySelector('.reveal')!).fontFamily) &&
        performance.getEntriesByType('resource').length === 0
    ),
    'stock-fallback-and-no-requests'
  );
  uiPhase(page, 'INLINE_PROBE');
  guard.expectedInlineRefusal = true;
  let negative = false;
  try {
    negative = await frame.evaluate(
      (source) =>
        new Promise<boolean>((resolveResult) => {
          let violation = false;
          const listener = (event: SecurityPolicyViolationEvent) => {
            if (
              event.disposition === 'enforce' &&
              event.blockedURI === 'inline' &&
              ['script-src', 'script-src-elem'].includes(event.effectiveDirective)
            )
              violation = true;
          };
          document.addEventListener('securitypolicyviolation', listener);
          const script = document.createElement('script');
          script.textContent = source;
          document.body.append(script);
          setTimeout(() => {
            document.removeEventListener('securitypolicyviolation', listener);
            script.remove();
            resolveResult(
              violation && !document.documentElement.dataset.fixtureUnexpectedExecution
            );
          }, 100);
        }),
      INLINE_PROBE_SCRIPT
    );
    await pauseFrames(page);
  } finally {
    guard.expectedInlineRefusal = false;
  }
  uiPhase(page, 'INLINE_PROBE_ASSERT');
  requireProof(negative, 'unhashed-script-refused');
  await noOverflow(page);
}

async function decisionCase(page: Page, options: SuiteOptions) {
  await fixtureReady(page, options);
  uiPhase(page, 'DECISION_SUPPLY');
  await operator(page, 'decision');
  await page.locator('.decision-view').waitFor();
  const expectedChoices = [
    {
      label: 'First complete choice: ' + 'bounded readable evidence '.repeat(24) + 'END-FIRST',
      availability: 'available',
    },
    {
      label: 'Second complete choice: ' + 'another accountable review '.repeat(24) + 'END-SECOND',
      availability: 'unavailable',
    },
  ] as const;
  uiPhase(page, 'DECISION_LABELS');
  const choiceProof = await page.locator('.decision-choices').evaluate((element, expected) => {
    const items = [...element.querySelectorAll('li')];
    return {
      count: items.length,
      full:
        element.textContent?.includes('END-FIRST') && element.textContent?.includes('END-SECOND'),
      exact:
        items.length === expected.length &&
        items.every(
          (item, index) =>
            item.querySelector<HTMLElement>(':scope > span:first-child')?.innerText ===
              expected[index].label &&
            item.querySelector<HTMLElement>(':scope > .choice-availability')?.innerText ===
              (expected[index].availability === 'available'
                ? 'Available in Scenario'
                : 'Unavailable in Scenario')
        ),
      controls: element.querySelectorAll('button, a, input, [role="button"], [tabindex]').length,
    };
  }, expectedChoices);
  requireProof(
    choiceProof.count === 2 && choiceProof.full && choiceProof.exact && choiceProof.controls === 0,
    'complete-read-only-labels'
  );
  uiPhase(page, 'DECISION_DISPLAY');
  await page.getByRole('button', { name: 'Display', exact: true }).click();
  requireProof(
    (await page.getByRole('button', { name: 'Fit slide', exact: true }).count()) === 0,
    'decision-controls'
  );
  requireProof(
    await page.getByRole('button', { name: 'Reduce text size', exact: true }).isDisabled(),
    'minimum-reading-size'
  );
  uiPhase(page, 'DECISION_SIZE');
  const originalSize = await page
    .locator('.decision-view')
    .evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
  for (let step = 0; step < 10; step += 1)
    await page.getByRole('button', { name: 'Enlarge text', exact: true }).click();
  await pauseFrames(page);
  requireProof(
    await page.getByRole('button', { name: 'Enlarge text', exact: true }).isDisabled(),
    'maximum-reading-size'
  );
  requireProof(
    (await page
      .locator('.decision-view')
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))) ===
      originalSize * 2,
    'actual-reading-enlargement'
  );
  uiPhase(page, 'DECISION_RESIZE');
  await page.setViewportSize({ width: 844, height: 390 });
  await noOverflow(page);
  uiPhase(page, 'DECISION_VIEWPORT');
  requireProof(
    await page.locator('.audience-viewer button').evaluateAll((buttons) =>
      buttons.every((element) => {
        const box = element.getBoundingClientRect();
        return box.width >= 44 && box.height >= 44;
      })
    ),
    'reachable-control-targets'
  );
  requireProof(
    (await page.locator('meta[name="viewport"]').getAttribute('content')) !== null,
    'native-viewport'
  );
  requireProof(
    await page
      .locator('meta[name="viewport"]')
      .evaluate(
        (element) =>
          !/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\D|$)/i.test(
            element.getAttribute('content') ?? ''
          )
      ),
    'native-zoom-unrestricted'
  );
  uiPhase(page, 'DECISION_RESET');
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await pauseFrames(page);
  requireProof(
    (await page
      .locator('.decision-view')
      .evaluate((element) => parseFloat(getComputedStyle(element).fontSize))) === originalSize,
    'reading-reset'
  );
  requireProof((await metric(page, 'joins')) === '1', 'display-local-only');
}

async function shareBlankingCase(page: Page, options: SuiteOptions) {
  await fixtureReady(page, options);
  await frameReady(page);
  uiPhase(page, 'SHARE_OPEN');
  const open = page.getByRole('button', { name: 'Share participant link', exact: true });
  await open.click();
  await pilotVisible(page, '[role="dialog"]');
  await qrReady(page);
  requireProof(
    await page.evaluate(
      () =>
        !document.documentElement.hasAttribute('data-fixture-copy-calls') &&
        !document.documentElement.hasAttribute('data-fixture-share-calls')
    ),
    'opening-is-not-copy-or-share'
  );
  uiPhase(page, 'SHARE_GESTURES');
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  await page.getByRole('button', { name: 'Share on device', exact: true }).click();
  requireProof(
    await page.evaluate(() => {
      const d = document.documentElement.dataset;
      return (
        d.fixtureCopyCanonical === 'true' &&
        d.fixtureCopyGesture === 'true' &&
        d.fixtureShareSame === 'true' &&
        d.fixtureShareGesture === 'true'
      );
    }),
    'gesture-and-same-capability'
  );
  uiPhase(page, 'SHARE_DEVICE_DENIAL');
  await page.evaluate(() => {
    document.documentElement.dataset.fixtureShareDeny = 'true';
  });
  await page.getByRole('button', { name: 'Share on device', exact: true }).click();
  await page
    .getByText('Device sharing did not complete. Use the QR code or Copy link instead.', {
      exact: true,
    })
    .waitFor();
  uiPhase(page, 'SHARE_COPY_DENIAL');
  await page.evaluate(() => {
    document.documentElement.dataset.fixtureCopyDeny = 'true';
  });
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  const manual = page.getByRole('textbox', {
    name: 'Participant link for manual copy',
    exact: true,
  });
  await manual.waitFor();
  requireProof(
    await manual.evaluate(
      (element) =>
        element instanceof HTMLTextAreaElement &&
        element.readOnly &&
        document.activeElement === element &&
        element.selectionStart === 0 &&
        element.selectionEnd === element.value.length
    ),
    'manual-copy-selection'
  );
  uiPhase(page, 'SHARE_FOCUS');
  const close = page.getByRole('button', { name: 'Close participant link panel', exact: true });
  await close.focus();
  await page.keyboard.press('Shift+Tab');
  requireProof(
    await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')),
    'modal-tab-trap'
  );
  await page.keyboard.press('Escape');
  requireProof(
    await open.evaluate((element) => document.activeElement === element),
    'share-focus-return'
  );
  uiPhase(page, 'HOST_START');
  await operator(page, 'host');
  await page.getByRole('button', { name: 'Start sharing', exact: true }).waitFor();
  requireProof((await metric(page, 'starts')) === '0', 'host-open-inert');
  await pilotVisible(page, '[role="dialog"]');
  await page.getByRole('button', { name: 'Start sharing', exact: true }).click();
  await qrReady(page);
  uiPhase(page, 'HOST_REOPEN');
  await close.click();
  await operator(page, 'host');
  await qrReady(page);
  requireProof(
    (await metric(page, 'starts')) === '1' && (await metric(page, 'stops')) === '0',
    'close-does-not-stop'
  );
  uiPhase(page, 'HOST_REPLACE');
  await page.getByRole('button', { name: 'Replace link', exact: true }).click();
  requireProof((await metric(page, 'replacements')) === '0', 'replacement-needs-confirmation');
  uiPhase(page, 'HOST_REPLACE_PENDING');
  await page.getByRole('button', { name: 'Replace and require rejoin', exact: true }).click();
  await page.locator('[data-fixture-metrics][data-host-pending="true"]').waitFor();
  requireProof(
    (await page.getByAltText('Scan to open this participant link', { exact: true }).count()) ===
      0 && (await page.getByRole('button', { name: 'Copy link', exact: true }).count()) === 0,
    'old-invite-hidden-during-replacement'
  );
  uiPhase(page, 'HOST_REPLACE_RELEASE');
  await operator(page, 'release-host');
  await qrReady(page);
  await page.evaluate(() => {
    document.documentElement.dataset.fixtureCopyDeny = 'false';
  });
  await page.getByRole('button', { name: 'Copy link', exact: true }).click();
  requireProof(
    await page.evaluate(() => document.documentElement.dataset.fixtureCopyChanged === 'true'),
    'replacement-capability-changed'
  );
  uiPhase(page, 'HOST_STOP');
  await page.getByRole('button', { name: 'Stop sharing', exact: true }).click();
  requireProof(
    (await page.getByAltText('Scan to open this participant link', { exact: true }).count()) === 0,
    'stop-hides-qr'
  );
  uiPhase(page, 'BLANK_STALE');
  await close.click();
  await operator(page, 'stale');
  await blank(page);
  await operator(page, 'decision');
  await page.locator('.decision-view').waitFor();
  uiPhase(page, 'BLANK_UNAVAILABLE');
  await operator(page, 'unavailable');
  await blank(page);
  uiPhase(page, 'BLANK_PENDING');
  await operator(page, 'hold-document');
  await page.locator('[data-fixture-metrics][data-document-pending="true"]').waitFor();
  await operator(page, 'stale');
  await blank(page);
  uiPhase(page, 'BLANK_LATE');
  await operator(page, 'release-document');
  await pauseFrames(page);
  await blank(page);
  await operator(page, 'slide');
  await frameReady(page);
  uiPhase(page, 'BLANK_ENDED');
  await operator(page, 'ended');
  await blank(page);
  requireProof(await open.isDisabled(), 'ended-no-reshare');
  // New fixture documents, rather than impossible post-terminal session revival.
  await fixtureReady(page, options);
  await frameReady(page);
  uiPhase(page, 'BLANK_ERROR');
  await operator(page, 'error');
  await blank(page);
  requireProof(await open.isDisabled(), 'error-no-reshare');
  await fixtureReady(page, options);
  uiPhase(page, 'BLANK_UNMOUNT');
  await operator(page, 'hold-document');
  await page.locator('[data-fixture-metrics][data-document-pending="true"]').waitFor();
  await operator(page, 'unmount');
  await page.locator('[data-fixture-metrics][data-disposals="1"]').waitFor();
  await operator(page, 'release-document');
  await pauseFrames(page);
  await blank(page);
  requireProof((await metric(page, 'disposals')) === '1', 'dispose-once');
  await noOverflow(page);
}

// BEGIN required protocol case. This transport is not the deployed SDK transport.
import type { ConsoleMessage, Request, Response } from 'playwright';
import { AUDIENCE_LIMITS as L, type AudienceView } from '../src/lib/presentation/audience/types';
import { decodeHeader } from '../src/lib/presentation/audience/codec';
import { decodeAudienceTransportPacket } from '../src/lib/presentation/audience/transport';

const PROTOCOL_MS = 180_000;
const PROTOCOL_CLEANUP_MS = 15_000;
const PROTOCOL_JOIN_MS = L.challengeEveryMs + L.challengeTimeoutMs + 5_000;
const PROTOCOL_BLANK_MS = L.leaseMs + 250 + 2_000;
const PROTOCOL_DOM_MS = 2_500;
const PROTOCOL_SOURCE_MS = 250 + 2_000;
const PROTOCOL_END_MS = 5_000;
const PROTOCOL_FORBIDDEN = ['PROTO_FUTURE', 'PROTO_METADATA', 'PROTO_NOTES'];
// Independent test expectations: never constructed from producer envelopes or viewer output.
const PROTOCOL_EXPECTED = {
  PROTO_A: {
    version: 1,
    kind: 'slides',
    sceneTitle: 'Protocol current slide',
    bodyHtml: '<h1>PROTO_A current slide</h1>',
    theme: 'briefing-v1',
    logicalWidthPx: 960,
    logicalHeightPx: 600,
  },
  PROTO_B: {
    version: 1,
    kind: 'slides',
    sceneTitle: 'Protocol current slide',
    bodyHtml: '<h1>PROTO_B current slide</h1>',
    theme: 'briefing-v1',
    logicalWidthPx: 960,
    logicalHeightPx: 600,
  },
  PROTO_C: {
    version: 1,
    kind: 'decision',
    sceneTitle: 'Protocol current Decision',
    bodyHtml: '<p>PROTO_C current Decision</p>',
    choices: [
      { label: 'PROTO_C_CHOICE available', availability: 'available' },
      { label: 'PROTO_C_CHOICE unavailable', availability: 'unavailable' },
    ],
  },
} satisfies Readonly<Record<'PROTO_A' | 'PROTO_B' | 'PROTO_C', AudienceView>>;
const PROTOCOL_EXPECTED_VIEWS: readonly AudienceView[] = [
  PROTOCOL_EXPECTED.PROTO_A,
  PROTOCOL_EXPECTED.PROTO_B,
  PROTOCOL_EXPECTED.PROTO_C,
  { version: 1, kind: 'unavailable', reason: 'pending' },
];
interface ProtocolSnapshot {
  ready: boolean;
  failed: boolean;
  status: string;
  marker: string;
  pending: boolean;
  invite: boolean;
  accepted: number;
  sessions: number;
  violation: boolean;
  continuityLost: boolean;
  viewMismatch: boolean;
  registrations: number;
}
interface ProtocolClient {
  receive(id: string, event: ProtocolDelivery): boolean;
  load(invite: string, excluded: string[], expectations: readonly AudienceView[]): Promise<void>;
  matchesView(expected: AudienceView): boolean;
  unload(): Promise<void>;
  arm(excluded: string[]): void;
  watchLive(marker: string | null): void;
  invite(): string | null;
  channel(): string | null;
  message(kind: 'a' | 'b' | 'c' | 'invalidated'): unknown;
  mutateSource(): void;
  snapshot(): ProtocolSnapshot;
  dispose(): Promise<boolean>;
}
type ProtocolBrowserWindow = Window & { __audienceProtocol?: ProtocolClient };
interface ProtocolDelivery {
  kind: 'joined' | 'left' | 'muted' | 'message';
  peer: string;
  version: number;
  wrapper?: string;
}
interface ProtocolSlot {
  role: 'host' | 'viewer';
  context: BrowserContext;
  page: Page;
  guard: Guard;
  expected: 'new' | string | null;
  endpoint: ProtocolEndpoint | null;
  silent: boolean;
}
interface ProtocolEndpoint {
  id: string;
  channel: string;
  slot: ProtocolSlot;
  active: boolean;
  ready: boolean;
  attempts: number;
  tickets: number;
  packets: number;
  bytes: number;
}
interface ProtocolLink {
  a: ProtocolEndpoint;
  b: ProtocolEndpoint;
  version: number;
}
interface ProtocolPacket {
  from: ProtocolEndpoint;
  to: ProtocolEndpoint;
  link: ProtocolLink;
  version: number;
  ticket: number;
  wrapper: string;
  bytes: number;
  cancellation: 'NONE' | 'RECIPIENT_RETIRED' | 'HARD';
  settled: boolean;
  resolve(): void;
  reject(reason: Error): void;
}

interface ProtocolDiagnostics {
  beginRouteShutdown(): void;
  expectOwnedAbort(request: Request): void;
  beginOwnedClose(): void;
  errorCount(): number;
  expectedAbortCount(): number;
  closedAndEmpty(): boolean;
  detach(): void;
}
function installProtocolDiagnostics(context: BrowserContext, origin: string): ProtocolDiagnostics {
  // This collector is case15-only. Route shutdown NEVER disables diagnostic collection.
  let routeShutdown = false;
  let contextClosed = false;
  const pending = new Set<Request>();
  const expectedAborts = new Set<Request>();
  const pages = new Map<Page, () => void>();
  const counts = {
    pageErrors: 0,
    consoleErrors: 0,
    badResponses: 0,
    requestFailures: 0,
    unexpectedRequests: 0,
    unexpectedPages: 0,
    downloads: 0,
    trackingOverflow: 0,
    expectedAborts: 0,
  };
  const ownedRequest = (request: Request): boolean => {
    try {
      return request.method() === 'GET' && new URL(request.url()).origin === origin;
    } catch {
      return false;
    }
  };
  const started = (request: Request) => {
    if (routeShutdown || !ownedRequest(request)) counts.unexpectedRequests += 1;
    if (pending.size >= 256) counts.trackingOverflow += 1;
    else pending.add(request);
  };
  const finished = (request: Request) => {
    pending.delete(request);
    expectedAborts.delete(request);
  };
  const failed = (request: Request) => {
    // Exact Request identity must have been marked immediately before an owned abort/close.
    // No URL-pattern exception, arbitrary abort, console error or page error is exempted.
    const expected =
      expectedAborts.delete(request) && request.failure()?.errorText === 'net::ERR_ABORTED';
    if (expected) counts.expectedAborts += 1;
    else counts.requestFailures += 1;
    pending.delete(request);
  };
  const response = (value: Response) => {
    if (value.status() >= 400) counts.badResponses += 1;
  };
  const closed = () => {
    contextClosed = true;
  };
  const pageAdded = (page: Page) => {
    if (pages.size !== 0 || routeShutdown) counts.unexpectedPages += 1;
    const pageError = () => {
      counts.pageErrors += 1;
    };
    const consoleMessage = (message: ConsoleMessage) => {
      if (message.type() === 'error') counts.consoleErrors += 1;
    };
    const download = () => {
      counts.downloads += 1;
    };
    page.on('pageerror', pageError);
    page.on('console', consoleMessage);
    page.on('download', download);
    pages.set(page, () => {
      page.off('pageerror', pageError);
      page.off('console', consoleMessage);
      page.off('download', download);
    });
  };
  context.on('request', started);
  context.on('requestfinished', finished);
  context.on('requestfailed', failed);
  context.on('response', response);
  context.on('close', closed);
  context.on('page', pageAdded);
  for (const page of context.pages()) pageAdded(page);
  const expectOwnedAbort = (request: Request) => {
    try {
      if (pending.has(request) && ownedRequest(request) && request.failure() === null)
        expectedAborts.add(request);
    } catch {
      counts.requestFailures += 1;
    }
  };
  return {
    beginRouteShutdown() {
      routeShutdown = true;
    },
    expectOwnedAbort,
    beginOwnedClose() {
      for (const request of pending) expectOwnedAbort(request);
    },
    errorCount: () =>
      counts.pageErrors +
      counts.consoleErrors +
      counts.badResponses +
      counts.requestFailures +
      counts.unexpectedRequests +
      counts.unexpectedPages +
      counts.downloads +
      counts.trackingOverflow,
    expectedAbortCount: () => counts.expectedAborts,
    closedAndEmpty: () => contextClosed && pending.size === 0 && expectedAborts.size === 0,
    detach() {
      context.off('request', started);
      context.off('requestfinished', finished);
      context.off('requestfailed', failed);
      context.off('response', response);
      context.off('close', closed);
      context.off('page', pageAdded);
      for (const detach of pages.values()) detach();
      pages.clear();
      pending.clear();
      expectedAborts.clear();
    },
  };
}

async function protocolCase(
  options: SuiteOptions,
  fixture: CompiledFixture,
  css: Buffer
): Promise<void> {
  requireProof(
    !process.env.PWDEBUG && !process.env.DEBUG && !process.env.PW_TEST_TRACE_DIR,
    'capture-disabled'
  );
  const deadline = performance.now() + PROTOCOL_MS;
  let closing = false;
  let failure: string | null = null;
  let milestone = 0;
  let cleaned = false;
  const slots: ProtocolSlot[] = [];
  const contexts = new Set<BrowserContext>();
  const diagnostics = new Map<BrowserContext, ProtocolDiagnostics>();
  const operations = new Set<Promise<unknown>>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const sleepers = new Set<() => void>();
  const endpoints = new Map<string, ProtocolEndpoint>();
  const channels = new Set<string>();
  const links: ProtocolLink[] = [];
  const queue: ProtocolPacket[] = [];
  const heldLeft: Array<{ to: ProtocolEndpoint; event: ProtocolDelivery }> = [];
  let holdLeft = false;
  let pumping: Promise<void> | null = null;
  let inFlight: ProtocolPacket | null = null;
  let registrations = 0;
  let attempts = 0;
  let packets = 0;
  let bytes = 0;
  let peakPackets = 0;
  let peakBytes = 0;
  let leftDeliveries = 0;
  let handoff: { invite: string; channel: string } | null = null;
  let retired: { invite: string; channel: string } | null = null;
  function refuse(code: string): never {
    failure ??= code;
    throw new Error('audience-protocol-refused');
  }
  function registrationCount(): number {
    return registrations;
  }
  const check = () => {
    if (closing) throw new Error('audience-protocol-closed');
    if (performance.now() >= deadline) refuse('deadline');
    if (failure) throw new Error('audience-protocol-refused');
  };
  function tracked<T>(promise: Promise<T>): Promise<T> {
    operations.add(promise);
    void promise.then(
      () => operations.delete(promise),
      () => operations.delete(promise)
    );
    return promise;
  }
  async function step<T>(operation: () => Promise<T>, cap = PROTOCOL_DOM_MS): Promise<T> {
    check();
    if (!Number.isFinite(cap) || cap <= 0) refuse('operation-budget');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        tracked(
          Promise.resolve().then(() => {
            check();
            return operation();
          })
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('audience-protocol-operation-deadline')),
            Math.min(cap, deadline - performance.now())
          );
          timers.add(timer);
        }),
      ]);
      check();
      return result;
    } finally {
      if (timer) {
        clearTimeout(timer);
        timers.delete(timer);
      }
    }
  }
  async function pause(ms: number) {
    await step(
      () =>
        new Promise<void>((resolveWait) => {
          const finish = () => {
            clearTimeout(timer);
            timers.delete(timer);
            sleepers.delete(finish);
            resolveWait();
          };
          const timer = setTimeout(finish, ms);
          timers.add(timer);
          sleepers.add(finish);
        }),
      ms + 500
    );
  }
  function validEndpoint(entry: ProtocolEndpoint) {
    return (
      !closing && entry.active && entry.slot.endpoint === entry && endpoints.get(entry.id) === entry
    );
  }
  async function deliver(to: ProtocolEndpoint, event: ProtocolDelivery): Promise<boolean> {
    if (!validEndpoint(to)) return false;
    check();
    const delivered = await tracked(
      to.slot.page.evaluate(
        ({ id, event }) =>
          (window as ProtocolBrowserWindow).__audienceProtocol?.receive(id, event) ?? false,
        { id: to.id, event }
      )
    );
    check();
    return delivered === true;
  }
  function settle(packet: ProtocolPacket, rejected = false) {
    if (packet.settled) return;
    packet.settled = true;
    packets -= 1;
    bytes -= packet.bytes;
    for (const entry of [packet.from, packet.to]) {
      entry.packets -= 1;
      entry.bytes -= packet.bytes;
    }
    packet.wrapper = '';
    if (rejected) packet.reject(new Error('audience-protocol-delivery-cancelled'));
    else packet.resolve();
  }
  function markCancellation(
    packet: ProtocolPacket,
    cancellation: Exclude<ProtocolPacket['cancellation'], 'NONE'>
  ) {
    if (packet.cancellation !== 'HARD') packet.cancellation = cancellation;
  }
  function cancelPackets(
    matches: (packet: ProtocolPacket) => boolean,
    cancellation: Exclude<ProtocolPacket['cancellation'], 'NONE'> = 'HARD'
  ) {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      if (!matches(queue[index])) continue;
      const [packet] = queue.splice(index, 1);
      markCancellation(packet, cancellation);
      settle(packet, true);
    }
    if (inFlight && matches(inFlight)) markCancellation(inFlight, cancellation);
  }
  function pump() {
    if (pumping || closing) return;
    pumping = tracked(
      (async () => {
        while (queue.length && !closing) {
          const packet = queue.shift()!;
          inFlight = packet;
          try {
            let delivered = false;
            if (
              packet.cancellation === 'NONE' &&
              validEndpoint(packet.from) &&
              validEndpoint(packet.to) &&
              !packet.from.slot.silent &&
              !packet.to.slot.silent &&
              packet.link.version === packet.version
            ) {
              delivered = await deliver(packet.to, {
                kind: 'message',
                peer: packet.from.id,
                version: packet.version,
                wrapper: packet.wrapper,
              });
            }
            const deliveredBeforeRecipientRetired =
              delivered && packet.cancellation === 'RECIPIENT_RETIRED';
            settle(
              packet,
              !delivered ||
                packet.cancellation === 'HARD' ||
                !validEndpoint(packet.from) ||
                (!validEndpoint(packet.to) && !deliveredBeforeRecipientRetired)
            );
          } catch {
            if (!closing) failure ??= 'relay-delivery';
            settle(packet, true);
          } finally {
            inFlight = null;
          }
        }
      })()
    ).finally(() => {
      pumping = null;
      if (queue.length && !closing) pump();
    });
  }
  async function retire(entry: ProtocolEndpoint) {
    if (!entry.active) return;
    entry.active = false;
    endpoints.delete(entry.id);
    if (entry.slot.endpoint === entry) entry.slot.endpoint = null;
    cancelPackets((packet) => packet.from === entry);
    cancelPackets((packet) => packet.to === entry, 'RECIPIENT_RETIRED');
    for (const link of links.filter((item) => item.a === entry || item.b === entry)) {
      const other = link.a === entry ? link.b : link.a;
      if (!validEndpoint(other) || entry.slot.silent || other.slot.silent) continue;
      const event: ProtocolDelivery = { kind: 'left', peer: entry.id, version: ++link.version };
      if (holdLeft) {
        if (heldLeft.length >= 16) refuse('left-capacity');
        heldLeft.push({ to: other, event });
      } else {
        leftDeliveries += 1;
        await deliver(other, event);
      }
    }
  }
  async function releaseLeft() {
    holdLeft = false;
    for (const item of heldLeft.splice(0)) {
      if (!validEndpoint(item.to)) continue;
      leftDeliveries += 1;
      await deliver(item.to, item.event);
    }
  }
  async function cut(slot: ProtocolSlot) {
    slot.silent = true;
    cancelPackets((packet) => packet.from.slot === slot || packet.to.slot === slot);
    for (const link of links.filter(
      (item) =>
        validEndpoint(item.a) &&
        validEndpoint(item.b) &&
        (item.a.slot === slot || item.b.slot === slot)
    )) {
      link.version += 1;
      await deliver(link.a, { kind: 'muted', peer: link.b.id, version: link.version });
      await deliver(link.b, { kind: 'muted', peer: link.a.id, version: link.version });
    }
    return performance.now();
  }
  async function reconnect(slot: ProtocolSlot) {
    for (const link of links.filter(
      (item) =>
        validEndpoint(item.a) &&
        validEndpoint(item.b) &&
        (item.a.slot === slot || item.b.slot === slot)
    )) {
      link.version += 1;
      leftDeliveries += 2;
      await deliver(link.a, { kind: 'left', peer: link.b.id, version: link.version });
      await deliver(link.b, { kind: 'left', peer: link.a.id, version: link.version });
      link.version += 1;
      await deliver(link.a, { kind: 'joined', peer: link.b.id, version: link.version });
      await deliver(link.b, { kind: 'joined', peer: link.a.id, version: link.version });
    }
    slot.silent = false;
  }
  async function makeSlot(index: number): Promise<ProtocolSlot> {
    const context = await step(async () => {
      const created = await options.browser.newContext({
        viewport: index === 2 ? { width: 390, height: 844 } : { width: 1280, height: 900 },
        ...(index === 2 ? { isMobile: true, hasTouch: true } : {}),
        serviceWorkers: 'block',
        acceptDownloads: false,
      });
      contexts.add(created);
      if (closing) {
        await created.close();
        contexts.delete(created);
        throw new Error('audience-protocol-closed');
      }
      return created;
    }, 10_000);
    diagnostics.set(context, installProtocolDiagnostics(context, options.origin));
    const guard: Guard = {
      closing: false,
      holdModules: false,
      held: [],
      outbound: 0,
      errors: 0,
      expectedInlineRefusal: false,
      inlineRefusals: 0,
    };
    context.setDefaultTimeout(PROTOCOL_DOM_MS);
    context.setDefaultNavigationTimeout(10_000);
    await step(() => installGuards(context, options, fixture, css, guard));
    await step(() =>
      context.addInitScript<'host' | 'viewer'>(
        (role) => {
          (
            window as Window & { __audienceProtocolRole?: 'host' | 'viewer' }
          ).__audienceProtocolRole = role;
        },
        index === 0 ? 'host' : 'viewer'
      )
    );
    const page = await step(() => context.newPage());
    const slot: ProtocolSlot = {
      role: index === 0 ? 'host' : 'viewer',
      context,
      page,
      guard,
      expected: null,
      endpoint: null,
      silent: false,
    };
    slots.push(slot);
    context.on('page', () => {
      if (!closing) failure ??= 'unexpected-page';
    });
    const authenticate = (caller: { context: BrowserContext; page: Page; frame: Frame }) => {
      if (caller.context !== context || caller.page !== page || caller.frame !== page.mainFrame())
        refuse('binding-source');
    };
    await step(() =>
      context.exposeBinding('__audienceRegister', async (caller, channel: unknown) => {
        try {
          check();
          authenticate(caller);
          if (
            typeof channel !== 'string' ||
            !/^[A-Za-z0-9_-]{43}$/.test(channel) ||
            !slot.expected ||
            slot.endpoint
          )
            refuse('enrollment');
          if (registrations >= 10 || endpoints.size >= 3) refuse('registration-capacity');
          if (slot.role === 'host') {
            if (slot.expected !== 'new' || channels.has(channel) || channels.size >= 3)
              refuse('host-epoch');
            channels.add(channel);
          } else if (slot.expected !== channel || !channels.has(channel)) refuse('viewer-epoch');
          slot.expected = null;
          const entry: ProtocolEndpoint = {
            id: `audience-peer-${++registrations}`,
            channel,
            slot,
            active: true,
            ready: false,
            attempts: 0,
            tickets: 0,
            packets: 0,
            bytes: 0,
          };
          endpoints.set(entry.id, entry);
          slot.endpoint = entry;
          const binding = `__audiencePeer${registrations}`;
          await context.exposeBinding(binding, async (source, raw: unknown) => {
            try {
              authenticate(source);
              if (!raw || typeof raw !== 'object' || Array.isArray(raw)) refuse('relay-request');
              const request = raw as Record<string, unknown>;
              const keys = Object.keys(request).sort().join(',');
              if (request.op === 'leave' && keys === 'op') {
                await retire(entry);
                return;
              }
              if (!validEndpoint(entry)) throw new Error('audience-protocol-retired');
              check();
              if (request.op === 'cancel' && keys === 'op,ticket') {
                if (
                  !Number.isSafeInteger(request.ticket) ||
                  Number(request.ticket) < 1 ||
                  Number(request.ticket) > entry.tickets
                )
                  refuse('cancel-ticket');
                cancelPackets(
                  (packet) => packet.from === entry && packet.ticket === request.ticket
                );
                return;
              }
              if (request.op === 'ready' && keys === 'op' && !entry.ready) {
                entry.ready = true;
                for (const other of endpoints.values()) {
                  if (other === entry || !other.ready || other.channel !== entry.channel) continue;
                  const link = { a: entry, b: other, version: 1 };
                  links.push(link);
                  await deliver(entry, { kind: 'joined', peer: other.id, version: link.version });
                  await deliver(other, { kind: 'joined', peer: entry.id, version: link.version });
                }
                return;
              }
              if (request.op !== 'send' || keys !== 'op,target,ticket,wrapper')
                refuse('relay-request');
              attempts += 1;
              entry.attempts += 1;
              if (attempts > 2048 || entry.attempts > 512) refuse('send-capacity');
              if (
                !entry.ready ||
                request.ticket !== ++entry.tickets ||
                typeof request.target !== 'string' ||
                typeof request.wrapper !== 'string'
              )
                refuse('send-shape');
              const targetId = request.target;
              const wrapper = request.wrapper;
              const target = endpoints.get(targetId);
              if (!target) {
                const previouslyEnrolled = links.some(
                  (item) =>
                    (item.a === entry && item.b.id === targetId) ||
                    (item.b === entry && item.a.id === targetId)
                );
                if (!previouslyEnrolled) refuse('target-not-enrolled');
                throw new Error('audience-protocol-target-retired');
              }
              if (target === entry || target.channel !== entry.channel || !target.ready)
                refuse('target-not-enrolled');
              const link = links.find(
                (item) =>
                  (item.a === entry && item.b === target) || (item.b === entry && item.a === target)
              );
              if (!link) refuse('target-not-enrolled');
              const size = Buffer.byteLength(wrapper, 'utf8');
              const packet = decodeAudienceTransportPacket(wrapper);
              if (
                size > (slot.role === 'host' ? 351087 : 1471) ||
                !packet ||
                decodeHeader(packet)?.role !== (slot.role === 'host' ? 1 : 0)
              )
                refuse('wire-wrapper');
              // Intentional silence is applied only after admission/attempt accounting.
              if (entry.slot.silent || target.slot.silent) return;
              if (
                packets >= 16 ||
                bytes + size > 5617392 ||
                [entry, target].some((peer) => peer.packets >= 4 || peer.bytes + size > 1404348)
              )
                refuse('queue-capacity');
              packets += 1;
              bytes += size;
              peakPackets = Math.max(peakPackets, packets);
              peakBytes = Math.max(peakBytes, bytes);
              for (const peer of [entry, target]) {
                peer.packets += 1;
                peer.bytes += size;
              }
              await new Promise<void>((resolveSend, rejectSend) => {
                queue.push({
                  from: entry,
                  to: target,
                  link,
                  version: link.version,
                  ticket: entry.tickets,
                  wrapper,
                  bytes: size,
                  cancellation: 'NONE',
                  settled: false,
                  resolve: resolveSend,
                  reject: rejectSend,
                });
                pump();
              });
              if (!validEndpoint(entry)) throw new Error('audience-protocol-retired');
            } catch {
              throw new Error('audience-protocol-relay-refused');
            }
          });
          check();
          if (!validEndpoint(entry)) throw new Error('audience-protocol-retired');
          return { id: entry.id, binding };
        } catch {
          throw new Error('audience-protocol-enrollment-refused');
        }
      })
    );
    const response = await step(
      () => page.goto(options.origin + FIXTURE_PREFIX, { waitUntil: 'load' }),
      10_000
    );
    await step(() => assertHeaders(response, options.productionHeaders));
    await wait(slot, (state) => state.ready, 10_000);
    return slot;
  }
  async function snapshot(slot: ProtocolSlot, cap = PROTOCOL_DOM_MS): Promise<ProtocolSnapshot> {
    const state: ProtocolSnapshot = await step(
      () =>
        slot.page.evaluate(
          () =>
            (window as ProtocolBrowserWindow).__audienceProtocol?.snapshot() ?? {
              ready: false,
              failed: false,
              status: 'idle',
              marker: '',
              pending: false,
              invite: false,
              accepted: 0,
              sessions: 0,
              violation: false,
              continuityLost: false,
              viewMismatch: false,
              registrations: 0,
            }
        ),
      cap
    );
    requireProof(
      !state.failed && !state.violation && !state.continuityLost && !state.viewMismatch,
      'protocol-state'
    );
    requireProof(
      slot.guard.outbound === 0 &&
        slot.guard.errors === 0 &&
        diagnostics.get(slot.context)?.errorCount() === 0,
      'protocol-guards'
    );
    return state;
  }
  async function waitUntil(
    slot: ProtocolSlot,
    matches: (state: ProtocolSnapshot) => boolean,
    until: number
  ) {
    if (!Number.isFinite(until) || until > deadline || until <= performance.now())
      refuse('observation-budget');
    while (performance.now() < until) {
      const state = await snapshot(slot, Math.min(PROTOCOL_DOM_MS, until - performance.now()));
      if (performance.now() >= until) refuse('observation-deadline');
      if (matches(state)) return;
      const remaining = until - performance.now();
      if (remaining <= 0) break;
      await pause(Math.min(25, remaining));
    }
    refuse('observation-deadline');
  }
  async function wait(
    slot: ProtocolSlot,
    matches: (state: ProtocolSnapshot) => boolean,
    ms: number
  ) {
    await waitUntil(slot, matches, Math.min(deadline, performance.now() + ms));
  }
  async function empty(slot: ProtocolSlot, cap = PROTOCOL_DOM_MS) {
    return step(
      () =>
        slot.page.evaluate(() => {
          const root = document.querySelector('.audience-viewer main');
          return (
            !root ||
            (!root.querySelector('iframe, .decision-view') &&
              !/PROTO_[ABC]/.test(root.textContent ?? ''))
          );
        }),
      cap
    );
  }
  async function waitEmpty(slot: ProtocolSlot, until: number) {
    if (until > deadline) refuse('observation-budget');
    while (performance.now() < until) {
      const isEmpty = await empty(slot, Math.min(PROTOCOL_DOM_MS, until - performance.now()));
      if (performance.now() >= until) refuse('observation-deadline');
      if (isEmpty) return;
      await pause(Math.max(1, Math.min(25, until - performance.now())));
    }
    refuse('observation-deadline');
  }
  async function view(
    slot: ProtocolSlot,
    expected: 'PROTO_A' | 'PROTO_B' | 'PROTO_C',
    ms = PROTOCOL_JOIN_MS
  ) {
    const expectedView = PROTOCOL_EXPECTED[expected];
    await wait(slot, (state) => state.status === 'live' && state.marker === expected, ms);
    requireProof(
      await step(() =>
        slot.page.evaluate(
          (value) =>
            (window as ProtocolBrowserWindow).__audienceProtocol?.matchesView(value) === true,
          expectedView
        )
      ),
      'protocol-complete-session-view'
    );
    if (expectedView.kind === 'decision') {
      const decisionExpected = expectedView;
      await step(() => slot.page.locator('.decision-view').waitFor());
      requireProof(
        await step(() =>
          slot.page.locator('.decision-view').evaluate((element, value) => {
            const visible = (node: HTMLElement | null): boolean =>
              !!node &&
              node.getClientRects().length > 0 &&
              node.getBoundingClientRect().width > 0 &&
              node.getBoundingClientRect().height > 0 &&
              getComputedStyle(node).visibility === 'visible';
            const title = element.querySelector<HTMLElement>(':scope > h2');
            const body = element.querySelector<HTMLElement>(':scope > .decision-body');
            const paragraph = body?.firstElementChild;
            const expectedBody = document.createElement('template');
            expectedBody.innerHTML = value.bodyHtml;
            const expectedParagraph = expectedBody.content.firstElementChild;
            const rows = [...element.querySelectorAll(':scope > .decision-choices > li')];
            return Boolean(
              element.querySelectorAll(':scope > h2').length === 1 &&
              visible(title) &&
              title?.innerText === value.sceneTitle &&
              expectedBody.content.childElementCount === 1 &&
              expectedParagraph?.tagName === 'P' &&
              body?.children.length === 1 &&
              paragraph instanceof HTMLElement &&
              paragraph.tagName === 'P' &&
              paragraph.childElementCount === 0 &&
              visible(paragraph) &&
              paragraph.innerHTML === expectedParagraph.innerHTML &&
              body.textContent?.trim() === expectedBody.content.textContent?.trim() &&
              rows.length === value.choices.length &&
              rows.every((row, index) => {
                const label = row.querySelector<HTMLElement>(':scope > span:first-child');
                const availability = row.querySelector<HTMLElement>(
                  ':scope > .choice-availability'
                );
                const choice = value.choices[index];
                return (
                  row.children.length === 2 &&
                  label?.tagName === 'SPAN' &&
                  availability?.tagName === 'SPAN' &&
                  visible(label) &&
                  visible(availability) &&
                  label.childElementCount === 0 &&
                  label.innerText === choice.label &&
                  availability.innerText ===
                    (choice.availability === 'available'
                      ? 'Available in Scenario'
                      : 'Unavailable in Scenario')
                );
              }) &&
              !element.querySelector(
                '.decision-choices button, .decision-choices a, .decision-choices input, .decision-choices select, .decision-choices textarea, .decision-choices [role="button"], .decision-choices [tabindex]'
              )
            );
          }, decisionExpected)
        ),
        'protocol-complete-decision-dom'
      );
    } else {
      const slideExpected = expectedView;
      const frame = await step(() => frameReady(slot.page));
      requireProof(
        await step(() =>
          slot.page.locator('.audience-viewer main').evaluate((root, value) => {
            const title = root.querySelector<HTMLElement>('h2.scene-title');
            const frames = root.querySelectorAll('iframe');
            const iframe = frames.item(0);
            return (
              title?.innerText === value.sceneTitle &&
              title.getClientRects().length > 0 &&
              frames.length === 1 &&
              iframe.title === `Current slide: ${value.sceneTitle}` &&
              iframe.getAttribute('width') === String(value.logicalWidthPx) &&
              iframe.getAttribute('height') === String(value.logicalHeightPx) &&
              iframe.clientWidth === value.logicalWidthPx &&
              iframe.clientHeight === value.logicalHeightPx &&
              !root.querySelector('.decision-view')
            );
          }, slideExpected)
        ),
        'protocol-slide-title-and-dimensions'
      );
      requireProof(
        await step(() =>
          frame.evaluate((value) => {
            const sections = document.querySelectorAll<HTMLElement>('.slides > section');
            const present = document.querySelector<HTMLElement>('.slides > section.present');
            const heading = present?.querySelector<HTMLElement>('h1');
            const expectedBody = document.createElement('template');
            expectedBody.innerHTML = value.bodyHtml;
            const expectedHeading = expectedBody.content.firstElementChild;
            return Boolean(
              sections.length === 1 &&
              present === sections.item(0) &&
              present &&
              !present.querySelector('section') &&
              expectedBody.content.childElementCount === 1 &&
              expectedHeading?.tagName === 'H1' &&
              present.querySelectorAll('h1').length === 1 &&
              heading &&
              heading.childElementCount === 0 &&
              heading.innerHTML === expectedHeading.innerHTML &&
              present.textContent?.trim() === expectedBody.content.textContent?.trim() &&
              heading.getClientRects().length > 0 &&
              heading.getBoundingClientRect().height > 0 &&
              getComputedStyle(heading).visibility === 'visible' &&
              !present.querySelector(
                'aside.notes, script, style, img, svg, video, audio, canvas, form, input, button, a'
              )
            );
          }, slideExpected)
        ),
        'protocol-complete-current-slide-dom'
      );
    }
  }
  async function negative(
    slot: ProtocolSlot,
    until: number,
    state: 'stale' | 'no-live',
    companion?: ProtocolSlot
  ) {
    // This absolute window is never restarted or shortened by later observations.
    if (until > deadline) refuse('negative-window-budget');
    for (;;) {
      const current = await snapshot(slot);
      requireProof(
        state === 'stale' ? current.status === 'stale' : current.status !== 'live',
        'protocol-negative-state'
      );
      requireProof(await empty(slot), 'protocol-negative-dom');
      if (companion)
        requireProof((await snapshot(companion)).status === 'live', 'protocol-companion-live');
      if (performance.now() >= until) return;
      await pause(Math.max(1, Math.min(50, until - performance.now())));
    }
  }
  async function capture(slot: ProtocolSlot) {
    const value = await step(() =>
      slot.page.evaluate(() => {
        const api = (window as ProtocolBrowserWindow).__audienceProtocol;
        return { invite: api?.invite() ?? null, channel: api?.channel() ?? null };
      })
    );
    requireProof(value.invite && value.channel, 'protocol-invite');
    return { invite: value.invite, channel: value.channel };
  }
  async function load(
    slot: ProtocolSlot,
    value: { invite: string; channel: string },
    excluded: string[]
  ) {
    slot.expected = value.channel;
    await step(
      () =>
        slot.page.evaluate(
          ({ invite, excluded, expectations }) => {
            const api = (window as ProtocolBrowserWindow).__audienceProtocol;
            if (!api) throw new Error('audience-protocol-client-unavailable');
            return api.load(invite, excluded, expectations);
          },
          { invite: value.invite, excluded, expectations: PROTOCOL_EXPECTED_VIEWS }
        ),
      PROTOCOL_JOIN_MS
    );
  }
  async function arm(slot: ProtocolSlot, excluded: string[]) {
    await step(() =>
      slot.page.evaluate(
        (value) => (window as ProtocolBrowserWindow).__audienceProtocol?.arm(value),
        excluded
      )
    );
  }
  async function produce(
    host: ProtocolSlot,
    kind: 'a' | 'b' | 'c' | 'invalidated',
    expectAccepted = true
  ) {
    const before = (await snapshot(host)).accepted;
    const message = await step(() =>
      host.page.evaluate(
        (value) => (window as ProtocolBrowserWindow).__audienceProtocol?.message(value),
        kind
      )
    );
    const handle = await step(() => host.page.locator('[data-protocol-producer]').elementHandle());
    const frame = await step(async () => (await handle?.contentFrame()) ?? null);
    await step(async () => {
      await handle?.dispose();
    });
    requireProof(frame, 'protocol-producer-frame');
    await step(() =>
      frame.evaluate(({ message, origin }) => parent.postMessage(message, origin), {
        message,
        origin: options.origin,
      })
    );
    if (expectAccepted) await wait(host, (state) => state.accepted === before + 1, PROTOCOL_DOM_MS);
  }
  async function click(slot: ProtocolSlot, name: string) {
    await step(() => slot.page.getByRole('button', { name, exact: true }).click());
  }
  const execute = async () => {
    const host = await makeSlot(0),
      a = await makeSlot(1),
      b = await makeSlot(2);
    milestone = 1;
    await step(() => host.page.locator('[data-protocol-open]').click());
    requireProof(
      (await snapshot(host)).status === 'idle' &&
        !(await snapshot(host)).invite &&
        registrationCount() === 0,
      'protocol-open-inert'
    );
    host.expected = 'new';
    await click(host, 'Start sharing');
    await wait(host, (state) => state.status === 'sharing' && state.invite, PROTOCOL_JOIN_MS);
    await step(() => qrReady(host.page));
    await produce(host, 'a');
    handoff = await capture(host);
    await load(a, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_B', 'PROTO_C']);
    handoff = null;
    await view(a, 'PROTO_A');

    milestone = 2;
    await produce(host, 'invalidated');
    await wait(a, (state) => state.pending, PROTOCOL_DOM_MS);
    await waitEmpty(a, Math.min(deadline, performance.now() + PROTOCOL_DOM_MS));
    await arm(a, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_C']);
    await produce(host, 'b');
    await view(a, 'PROTO_B', PROTOCOL_DOM_MS);

    milestone = 3;
    await click(a, 'Share participant link');
    await step(() => qrReady(a.page));
    handoff = await capture(a);
    await load(b, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_C']);
    handoff = null;
    await view(b, 'PROTO_B');
    await click(a, 'Close participant link panel');

    milestone = 4;
    await step(() =>
      b.page.evaluate(() =>
        (window as ProtocolBrowserWindow).__audienceProtocol?.watchLive('PROTO_B')
      )
    );
    const cutoff = await step(() => cut(a));
    const leftBeforeSilence = leftDeliveries;
    const silenceEnd = cutoff + PROTOCOL_BLANK_MS;
    if (silenceEnd > deadline) refuse('negative-window-budget');
    await waitUntil(a, (state) => state.status === 'stale', silenceEnd);
    await waitEmpty(a, silenceEnd);
    await negative(a, silenceEnd, 'stale', b);
    requireProof(leftDeliveries === leftBeforeSilence, 'protocol-silence-no-left');
    await view(b, 'PROTO_B', PROTOCOL_DOM_MS);

    milestone = 5;
    await step(() =>
      b.page.evaluate(() => (window as ProtocolBrowserWindow).__audienceProtocol?.watchLive(null))
    );
    await arm(a, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    await arm(b, [...PROTOCOL_FORBIDDEN, 'PROTO_A']);
    await produce(host, 'c');
    await view(b, 'PROTO_C', PROTOCOL_DOM_MS);
    await arm(b, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    requireProof(
      (await snapshot(a)).status === 'stale' && (await empty(a)),
      'protocol-disconnected-still-blank'
    );
    const recoveryUntil = Math.min(deadline, performance.now() + PROTOCOL_JOIN_MS);
    await step(() => reconnect(a));
    await waitUntil(
      a,
      (state) => state.status === 'live' && state.marker === 'PROTO_C',
      recoveryUntil
    );
    await view(a, 'PROTO_C', PROTOCOL_DOM_MS);
    requireProof((await snapshot(a)).sessions === 1, 'protocol-recovery-same-session');

    // Look-back: b has seen PROTO_B then PROTO_C. Only an explicit Earlier click
    // renders the delivered PROTO_B again; live stays live and nothing is sent.
    await arm(b, [...PROTOCOL_FORBIDDEN, 'PROTO_A']);
    const lookBackState = (slot: ProtocolSlot) =>
      step(() =>
        slot.page.evaluate(() => {
          const main = document.querySelector('.audience-viewer main');
          const frame = main?.querySelector('iframe');
          return {
            caption:
              document
                .querySelector('[data-audience-look-back] [role="status"]')
                ?.textContent?.trim() ?? '',
            title: frame?.title ?? '',
            doc: frame?.srcdoc ?? '',
            text: document.querySelector('[data-audience-look-back]')?.textContent ?? '',
          };
        })
      );
    const waitLookBack = async (
      slot: ProtocolSlot,
      ok: (state: Awaited<ReturnType<typeof lookBackState>>) => boolean,
      label: string
    ) => {
      const until = Math.min(deadline, performance.now() + PROTOCOL_DOM_MS);
      for (;;) {
        if (ok(await lookBackState(slot))) return;
        if (performance.now() >= until) refuse(label);
        await pause(25);
      }
    };
    requireProof((await lookBackState(b)).caption === 'Live, 2 seen', 'look-back-live-caption');
    await click(b, 'Earlier slide');
    await waitLookBack(
      b,
      (s) =>
        s.caption === 'Looking back, slide 1 of 2 seen' &&
        s.title === 'Earlier slide: Protocol current slide' &&
        s.doc.includes('PROTO_B'),
      'look-back-earlier'
    );
    // PROTO_A becomes live on both viewers; b must keep showing PROTO_B until it returns.
    await arm(a, [...PROTOCOL_FORBIDDEN, 'PROTO_B']);
    await arm(b, [...PROTOCOL_FORBIDDEN, 'PROTO_C']);
    await produce(host, 'a');
    await view(a, 'PROTO_A', PROTOCOL_DOM_MS);
    await wait(
      b,
      (state) => state.status === 'live' && state.marker === 'PROTO_A',
      PROTOCOL_DOM_MS
    );
    await waitLookBack(
      b,
      (s) =>
        s.doc.includes('PROTO_B') &&
        !s.doc.includes('PROTO_A') &&
        s.text.includes('Live moved on') &&
        s.caption === 'Looking back, slide 1 of 3 seen',
      'look-back-live-moved'
    );
    await click(b, 'Back to live');
    await view(b, 'PROTO_A', PROTOCOL_DOM_MS);
    await arm(b, [...PROTOCOL_FORBIDDEN, 'PROTO_B', 'PROTO_C']);
    requireProof(!(await lookBackState(b)).text.includes('Live moved on'), 'look-back-cue-cleared');

    milestone = 6;
    holdLeft = true;
    const beforeEndLeft = leftDeliveries;
    const endUntil = Math.min(deadline, performance.now() + PROTOCOL_END_MS);
    await click(host, 'Stop sharing');
    await waitUntil(host, (state) => state.status === 'ended' && !state.invite, endUntil);
    await waitUntil(a, (state) => state.status === 'ended', endUntil);
    await waitUntil(b, (state) => state.status === 'ended', endUntil);
    await waitEmpty(a, endUntil);
    await waitEmpty(b, endUntil);
    requireProof(leftDeliveries === beforeEndLeft, 'protocol-signed-end-before-left');
    await step(releaseLeft);

    milestone = 7;
    host.expected = 'new';
    await click(host, 'Start sharing');
    await wait(host, (state) => state.status === 'sharing' && state.invite, PROTOCOL_JOIN_MS);
    await produce(host, 'c');
    handoff = await capture(host);
    await load(a, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    await load(b, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    handoff = null;
    await view(a, 'PROTO_C');
    await view(b, 'PROTO_C');
    requireProof(
      (await snapshot(a)).sessions === 2 && (await snapshot(b)).sessions === 2,
      'protocol-fresh-restart-sessions'
    );

    milestone = 8;
    retired = await capture(host);
    host.expected = 'new';
    await click(host, 'Replace link');
    const replacementUntil = Math.min(deadline, performance.now() + PROTOCOL_JOIN_MS);
    const replacementEnd = Math.min(deadline, performance.now() + PROTOCOL_END_MS);
    await click(host, 'Replace and require rejoin');
    await waitUntil(
      a,
      (state) => state.status === 'ended' || state.status === 'stale',
      replacementEnd
    );
    await waitUntil(
      b,
      (state) => state.status === 'ended' || state.status === 'stale',
      replacementEnd
    );
    await waitEmpty(a, replacementEnd);
    await waitEmpty(b, replacementEnd);
    await waitUntil(host, (state) => state.status === 'sharing' && state.invite, replacementUntil);
    await step(() =>
      a.page.evaluate(() => (window as ProtocolBrowserWindow).__audienceProtocol?.unload())
    );
    await step(() =>
      b.page.evaluate(() => (window as ProtocolBrowserWindow).__audienceProtocol?.unload())
    );
    await produce(host, 'c');
    handoff = await capture(host);
    requireProof(
      handoff.channel !== retired.channel && handoff.invite !== retired.invite,
      'protocol-new-epoch'
    );
    await load(a, retired, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B', 'PROTO_C']);
    retired = null;
    await wait(
      a,
      (state) => state.sessions === 3 && state.registrations === 1 && a.endpoint?.ready === true,
      PROTOCOL_JOIN_MS
    );
    await negative(a, performance.now() + PROTOCOL_JOIN_MS, 'no-live');
    await load(a, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    await load(b, handoff, [...PROTOCOL_FORBIDDEN, 'PROTO_A', 'PROTO_B']);
    handoff = null;
    await view(a, 'PROTO_C');
    await view(b, 'PROTO_C');

    milestone = 9;
    holdLeft = true;
    const sourceCutoff = await step(() => cut(b));
    const sourceLeft = leftDeliveries;
    const sourceMutation = performance.now();
    await step(() =>
      host.page.evaluate(() => (window as ProtocolBrowserWindow).__audienceProtocol?.mutateSource())
    );
    await waitUntil(
      host,
      (state) => state.status === 'blocked' && !state.invite,
      sourceMutation + PROTOCOL_SOURCE_MS
    );
    const acceptedBeforeBlockedAttempt = (await snapshot(host)).accepted;
    await produce(host, 'c', false);
    const sourceEnd = Math.min(deadline, performance.now() + PROTOCOL_END_MS);
    await waitUntil(a, (state) => state.status === 'ended', sourceEnd);
    await waitEmpty(a, sourceEnd);
    const sourceBlank = sourceCutoff + PROTOCOL_BLANK_MS;
    if (sourceBlank > deadline) refuse('negative-window-budget');
    await waitUntil(b, (state) => state.status === 'stale', sourceBlank);
    await waitEmpty(b, sourceBlank);
    await negative(b, sourceBlank, 'stale');
    requireProof(leftDeliveries === sourceLeft, 'protocol-source-no-left');
    const blocked = await snapshot(host);
    requireProof(
      !blocked.invite &&
        blocked.status === 'blocked' &&
        blocked.accepted === acceptedBeforeBlockedAttempt,
      'protocol-source-stays-blocked'
    );
    requireProof(
      (await snapshot(a)).sessions + (await snapshot(b)).sessions === 7 &&
        registrationCount() === 10 &&
        channels.size === 3,
      'protocol-lifecycle-counts'
    );
    await step(releaseLeft);
    for (const slot of slots) {
      requireProof(slot.context.pages().length === 1, 'protocol-page-count');
      await snapshot(slot);
      requireProof(
        await step(() =>
          slot.page.evaluate(
            () =>
              !document.documentElement.hasAttribute('data-audience-network-attempts') &&
              !document.documentElement.hasAttribute('data-audience-persistence-attempts') &&
              !document.documentElement.hasAttribute('data-fixture-copy-calls') &&
              !document.documentElement.hasAttribute('data-fixture-share-calls')
          )
        ),
        'protocol-no-capture-or-network'
      );
    }
  };
  let caseTimer: ReturnType<typeof setTimeout> | undefined;
  let execution: Promise<void> | null = null;
  try {
    execution = execute();
    await Promise.race([
      execution,
      new Promise<never>((_, reject) => {
        caseTimer = setTimeout(
          () => {
            closing = true;
            failure ??= 'deadline';
            reject(new Error('audience-protocol-deadline'));
          },
          Math.max(0, deadline - performance.now())
        );
      }),
    ]);
  } catch {
    failure ??= 'assertion';
  } finally {
    const cleanupDeadline = performance.now() + PROTOCOL_CLEANUP_MS;
    closing = true;
    if (caseTimer) clearTimeout(caseTimer);
    for (const finish of [...sleepers]) finish();
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    handoff = retired = null;
    for (const collector of diagnostics.values()) collector.beginRouteShutdown();
    // Legacy guard.closing stops routes here; the independent collector remains armed.
    for (const slot of slots) {
      slot.expected = null;
      slot.guard.closing = true;
    }
    for (const entry of endpoints.values()) {
      entry.active = false;
      entry.slot.endpoint = null;
    }
    endpoints.clear();
    cancelPackets(() => true);
    heldLeft.length = 0;
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
    let cleanupFailure = false;
    const cleanup = async () => {
      // A single shared disposal grace is INSIDE the one 15s cleanup deadline.
      // Even a hung session disposal cannot prevent attempting every context close.
      const disposal = Promise.allSettled(
        slots.map(async (slot) => {
          try {
            const disposed = await slot.page.evaluate(
              () => (window as ProtocolBrowserWindow).__audienceProtocol?.dispose() ?? true
            );
            if (!disposed) cleanupFailure = true;
          } catch {
            cleanupFailure = true;
          }
        })
      );
      let graceTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          disposal,
          new Promise<void>((resolveGrace) => {
            graceTimer = setTimeout(
              () => {
                cleanupFailure = true;
                resolveGrace();
              },
              Math.max(0, Math.min(PROTOCOL_DOM_MS, cleanupDeadline - performance.now()))
            );
          }),
        ]);
      } finally {
        if (graceTimer) clearTimeout(graceTimer);
      }
      const routes = slots.flatMap((slot) =>
        slot.guard.held.splice(0).map((route) => ({ context: slot.context, route }))
      );
      await Promise.allSettled([
        ...routes.map(async ({ context, route }) => {
          diagnostics.get(context)?.expectOwnedAbort(route.request());
          await route.abort('aborted').catch(() => {
            cleanupFailure = true;
          });
        }),
        ...[...contexts].map(async (context) => {
          diagnostics.get(context)?.beginOwnedClose();
          await context.close().then(
            () => contexts.delete(context),
            () => {
              cleanupFailure = true;
            }
          );
        }),
      ]);
      await disposal;
      if (execution) await execution.catch(() => {});
      if (pumping)
        await pumping.catch(() => {
          cleanupFailure = true;
        });
      await Promise.allSettled([...operations]);
      const emptyPeers = links.every((link) =>
        [link.a, link.b].every((entry) => entry.packets === 0 && entry.bytes === 0)
      );
      const diagnosticGate =
        slots.every((slot) => slot.guard.errors === 0 && slot.guard.outbound === 0) &&
        [...diagnostics.values()].every(
          (collector) => collector.errorCount() === 0 && collector.closedAndEmpty()
        );
      if (!diagnosticGate) {
        cleanupFailure = true;
        failure ??= 'cleanup-diagnostics';
      }
      links.length = 0;
      channels.clear();
      cleaned =
        !cleanupFailure &&
        diagnosticGate &&
        emptyPeers &&
        contexts.size === 0 &&
        endpoints.size === 0 &&
        queue.length === 0 &&
        !inFlight &&
        packets === 0 &&
        bytes === 0 &&
        heldLeft.length === 0 &&
        operations.size === 0 &&
        timers.size === 0 &&
        sleepers.size === 0;
      // Detach only AFTER owned closure/settlement and the final diagnostic gate.
      for (const collector of diagnostics.values()) collector.detach();
    };
    try {
      await Promise.race([
        cleanup(),
        new Promise<never>((_, reject) => {
          cleanupTimer = setTimeout(
            () => reject(new Error('audience-protocol-cleanup-deadline')),
            Math.max(0, cleanupDeadline - performance.now())
          );
        }),
      ]);
    } catch {
      cleanupFailure = true;
    } finally {
      if (cleanupTimer) clearTimeout(cleanupTimer);
    }
    if (cleanupFailure) cleaned = false;
  }
  const diagnosticErrors = [...diagnostics.values()].reduce(
    (total, collector) => total + collector.errorCount(),
    0
  );
  const expectedAborts = [...diagnostics.values()].reduce(
    (total, collector) => total + collector.expectedAbortCount(),
    0
  );
  if (failure || !cleaned)
    throw new Error(
      `audience protocol case failed at milestone ${milestone} (${failure ?? 'cleanup'}; cleanup=${cleaned ? 'complete' : 'failed'}; diagnosticErrors=${diagnosticErrors})`
    );
  console.log(
    `[ok] audience protocol-session case15 (real browser sessions/crypto; simulated transport; milestones=9 registrations=${registrations} attempts=${attempts} peakPackets=${peakPackets} peakBytes=${peakBytes}; diagnosticErrors=${diagnosticErrors} expectedAborts=${expectedAborts}; cleanup=complete)`
  );
}
// END required protocol case.

export async function runAudienceCspSuite(options: SuiteOptions): Promise<void> {
  // Debug protocol/API output can serialize URL arguments before an exception is redacted.
  requireProof(
    !process.env.PWDEBUG && !process.env.DEBUG && !process.env.PW_TEST_TRACE_DIR,
    'capture-disabled'
  );
  const fixture = await compileAudienceFixture();
  let uiFailure: UiCaseDiagnostics | null = null;
  let outcome: { failed: false } | { failed: true; error: unknown } = { failed: false };
  try {
    const css = productionCss(options);
    let completed = 0;
    for (const viewport of VIEWPORTS) {
      for (const workflow of AUDIENCE_CSP_WORKFLOWS) {
        let context: BrowserContext | null = null;
        const nativeLifecycle: { current: AudienceNativeExceptionDiagnostic | null } = {
          current: null,
        };
        const currentNativeDiagnostic = (): AudienceNativeExceptionDiagnostic | null =>
          nativeLifecycle.current;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const caseDeadline = performance.now() + CASE_MS;
        const nativeDiagnosticEnabled = hostedAudienceNativeExceptionEnabled(
          ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC,
          process.env,
          workflow,
          viewport.label
        );
        const diagnostic: UiCaseDiagnostics = {
          workflow,
          viewport: viewport.label,
          phase: 'CASE_CONTEXT',
          primary: null,
          contextCleanup: 'not-acquired',
          fixtureCleanup: 'pending',
          scrollProbe: 'not-read',
          guardCauseMask: 'not-read',
          consoleProbe: 'not-read',
          pageErrors: 'not-read',
          initInitial: 'NOT_SAMPLED',
          initReplacement: 'NOT_SAMPLED',
          scrollError: 'not-read',
          scrollPoll: 'not-read',
        };
        const guard: Guard = {
          closing: false,
          holdModules: false,
          held: [],
          outbound: 0,
          errors: 0,
          expectedInlineRefusal: false,
          inlineRefusals: 0,
        };
        guardDiagnostics.set(guard, {
          categoryMask: 0,
          consoleMask: 'not-read',
          pageErrors: { count: 0, overflow: false, events: [] },
          initBoundary: { initial: 'NOT_SAMPLED', replacement: 'NOT_SAMPLED' },
        });
        try {
          const execute = async () => {
            context = await options.browser.newContext({
              viewport: { width: viewport.width, height: viewport.height },
              ...(viewport.label === 'mobile' ? { isMobile: true, hasTouch: true } : {}),
              serviceWorkers: 'block',
              acceptDownloads: false,
            });
            diagnostic.contextCleanup = 'pending';
            context.setDefaultTimeout(5_000);
            context.setDefaultNavigationTimeout(10_000);
            // No trace, HAR, screenshot, video, saved state or console payload collection.
            diagnostic.phase = 'CASE_GUARDS';
            await installGuards(context, options, fixture, css, guard);
            diagnostic.phase = 'CASE_PAGE';
            const page = await context.newPage();
            uiPages.set(page, diagnostic);
            if (nativeDiagnosticEnabled) {
              const collector = new AudienceNativeExceptionDiagnostic(
                {
                  fixtureUrl: options.origin + FIXTURE_PREFIX,
                  controlledHash: CONTROLLED_REVEAL_SCRIPT_HASH,
                  deadline: caseDeadline,
                },
                () => (context as BrowserContext).close()
              );
              nativeLifecycle.current = collector;
              await collector.start(() => context!.newCDPSession(page));
            }
            if (workflow.startsWith('built-')) await bootstrapCase(page, options, guard, workflow);
            else if (workflow === 'fixture-slides') await slidesCase(page, options, guard);
            else if (workflow === 'fixture-decision') await decisionCase(page, options);
            else await shareBlankingCase(page, options);
            uiPhase(page, 'CASE_CAPABILITIES');
            for (const child of page.frames()) {
              requireProof(
                await child.evaluate(
                  () =>
                    !document.documentElement.hasAttribute('data-audience-network-attempts') &&
                    !document.documentElement.hasAttribute('data-audience-persistence-attempts')
                ),
                'no-network-or-persistence-attempt'
              );
            }
            uiPhase(page, 'CASE_DIAGNOSTICS');
            requireProof(guard.outbound === 0 && guard.errors === 0, 'clean-redacted-diagnostics');
          };
          await Promise.race([
            execute(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                const collector = currentNativeDiagnostic();
                collector?.freeze();
                freezeUiFailure(diagnostic, 'DEADLINE');
                if (collector) uiFailure = diagnostic;
                reject(new Error('audience-case-deadline'));
              }, CASE_MS);
            }),
          ]);
          completed += 1;
          console.log(
            `[ok] audience ${workflow} ${viewport.label} (${workflow.startsWith('built-') ? 'unmodified built route; no transport' : 'test-only injected state; real components/CSP'})`
          );
        } catch (error: unknown) {
          // Never inspect exception text, causes, stacks, locators or browser values.
          currentNativeDiagnostic()?.freeze();
          freezeUiFailure(diagnostic, uiFailureCode(error));
          if (
            diagnostic.primary?.phase === 'CASE_DIAGNOSTICS' &&
            diagnostic.primary.code === 'clean-redacted-diagnostics'
          ) {
            try {
              captureGuardDiagnostics(guard, diagnostic);
            } catch {
              diagnostic.guardCauseMask = 'unavailable';
              diagnostic.consoleProbe = 'unavailable';
              diagnostic.pageErrors = 'unavailable';
              diagnostic.initInitial = 'UNAVAILABLE';
              diagnostic.initReplacement = 'UNAVAILABLE';
            }
          }
          uiFailure = diagnostic;
        } finally {
          const collector = currentNativeDiagnostic();
          if (timer && !collector) clearTimeout(timer);
          guard.closing = true;
          for (const route of guard.held) await route.abort().catch(() => {});
          if (context && collector) {
            try {
              const cleanup = await collector.cleanup();
              const nativeReport = collector.report();
              diagnostic.contextCleanup =
                nativeReport.contextClose === 'CONFIRMED' ? 'ok' : 'failed';
              if (cleanup.unsafePause || nativeReport.cleanup !== 'SAFE') {
                freezeUiFailure(diagnostic, 'CLEANUP_FAILED', 'CLEANUP_CONTEXT');
                uiFailure = diagnostic;
              }
            } catch {
              diagnostic.contextCleanup = 'failed';
              freezeUiFailure(diagnostic, 'CLEANUP_FAILED', 'CLEANUP_CONTEXT');
              uiFailure = diagnostic;
            } finally {
              console.log(NATIVE_EXCEPTION_DIAGNOSTIC_PREFIX + collector.serialize());
            }
          } else if (context) {
            try {
              await (context as BrowserContext).close();
              diagnostic.contextCleanup = 'ok';
            } catch {
              diagnostic.contextCleanup = 'failed';
              freezeUiFailure(diagnostic, 'CLEANUP_FAILED', 'CLEANUP_CONTEXT');
              uiFailure = diagnostic;
            }
          }
          if (timer) clearTimeout(timer);
        }
        // Stop at the same first failing case; outer cleanup supplies the final fixture status.
        if (uiFailure) throw uiFailureText(uiFailure);
      }
    }
    assert.equal(completed, 14, 'all fourteen audience cases must complete');
    // BEGIN required separately counted protocol case.
    await protocolCase(options, fixture, css);
    completed += 1;
    assert.equal(completed, 15, 'all fifteen audience cases must complete');
    // END required separately counted protocol case.
    console.log(
      '[scope] audience proof uses fourteen UI cases plus real browser sessions/leases over a simulated transport; not SDK/signaling, hosted deployment, native Player production, camera QR decoding or system clipboard/share proof'
    );
  } catch (error: unknown) {
    outcome = { failed: true, error };
  } finally {
    try {
      await fixture.dispose();
      if (uiFailure) uiFailure.fixtureCleanup = 'ok';
    } catch (error: unknown) {
      if (uiFailure) uiFailure.fixtureCleanup = 'failed';
      else outcome = { failed: true, error }; // Preserve non-UI cleanup-error precedence.
    }
  }
  // A finite primitive prevents the caller from printing an Error stack or raw cause.
  if (uiFailure) throw uiFailureText(uiFailure);
  if (outcome.failed) throw outcome.error;
}

if (import.meta.main) {
  if (process.argv.slice(2).join(' ') !== '--compile-fixture-only') {
    console.error('Usage: bun scripts/audience-csp-browser-suite.ts --compile-fixture-only');
    process.exitCode = 1;
  } else {
    void compileAudienceFixture()
      .then(async (fixture) => {
        await fixture.dispose();
        console.log('[ok] audience fixture COMPILE ONLY; no browser or production build');
      })
      .catch((error: unknown) => {
        console.error('[fail] audience fixture COMPILE ONLY');
        // No browser runs or runtime capabilities exist in this compile-only diagnostic lane.
        if (error instanceof Error)
          console.error(error.message.replace(/https?:\/\/\S+|data:\S+/g, '[redacted]'));
        process.exitCode = 1;
      });
  }
}
