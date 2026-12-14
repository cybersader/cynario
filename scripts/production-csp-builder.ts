#!/usr/bin/env bun
import assert from 'node:assert/strict';
import {
  installResponseProofs,
  requireOnlineFreshness,
  type ResponseProofs,
} from './csp-response-proof.ts';
import { unzipSync } from 'fflate';
import { parseParticipantLaunch } from '../src/lib/presentation/presenterLaunch.ts';
import { RAW_DEPLOY_CONFIG } from './csp-config-fixture.ts';
import {
  ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC,
  runAudienceCspSuite,
} from './audience-csp-browser-suite.ts';
import { runPresentationAuditCspSuite } from './presentation-audit-csp-browser-suite.ts';
import { runPresentationAuditNativeUnloadProbe } from './presentation-audit-unload-probe.ts';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, type Stats } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type Frame,
  type Page,
  type Request,
  type Response,
} from 'playwright';
import { createSampleScenario } from '../src/lib/sampleScenario.ts';
import {
  PLAYGROUND_FIXTURE_REVISION,
  PLAYGROUND_INSTALL_STATE_KEY,
  PLAYGROUND_SCENARIO_ID,
} from '../src/lib/playgroundScenario.ts';
import type { Scenario } from '../src/types/scenario.ts';
import {
  CRITICAL_STARTUP_ISOLATION_CHECKS,
  PRODUCTION_CSP_SOURCE_CHECKS,
  findJavaScriptSourceViolations,
  type JavaScriptAssetSource,
} from '../src/lib/testing/productionCspPolicy.ts';
import {
  MARKETPLACE_RESPONSE_BODY_LIMIT,
  MarketplaceRequestLifecycleTracker,
  observeMarketplaceResponseBody,
  observeMarketplaceResponseFinished,
  observeMarketplaceRouteFulfill,
  type MarketplaceDocumentClass,
  type MarketplaceLifecycleViewport,
  type MarketplaceResponseFrameOwnership,
  type MarketplaceResponseHeaderMatch,
} from '../src/lib/testing/marketplaceRequestLifecycle.ts';
import { hostedAudienceNativeExceptionEnabled } from '../src/lib/testing/audienceNativeExceptionDiagnostics.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_ROOT = join(REPO_ROOT, 'dist');
const HEADERS_PATH = join(REPO_ROOT, 'public', '_headers');
const APP_ORIGIN = 'https://cynario.test';
const MARKETPLACE_ORIGIN = 'https://marketplace.test';
const SOURCE_ID = 'source/exact';
const ENTRY_ID = 'fresh-fork';
const PRESENTER_TRACE_KEY = '__production_csp_presenter_trace';
const PARTICIPANT_WINDOW_NAME = 'cynario-participant';
const BUILD_TIMEOUT_MS = 8 * 60_000;
const NAVIGATION_TIMEOUT_MS = 60_000;
const VIEWPORTS = [
  { width: 1280, height: 900, label: 'desktop' },
  { width: 390, height: 844, label: 'mobile' },
] as const;

interface BrowserDiagnostic {
  kind: 'pageerror' | 'console' | 'http' | 'requestfailed';
  pageUrl: string;
  resourceUrl?: string;
  detail: string;
}

const MARKETPLACE_INDEX_LIFECYCLE_PREFIX = 'MARKETPLACE_INDEX_LIFECYCLE ';

interface MarketplaceIndexLifecycleOwner {
  page: Page;
  tracker: MarketplaceRequestLifecycleTracker<Request>;
  onRequest: (request: Request) => void;
  onResponse: (response: Response) => void;
  onRequestFinished: (request: Request) => void;
  onRequestFailed: (request: Request) => void;
}

const marketplaceIndexLifecycleOwners = new WeakMap<
  BrowserContext,
  MarketplaceIndexLifecycleOwner
>();

function marketplaceDocumentClass(page: Page): MarketplaceDocumentClass {
  try {
    const current = new URL(page.url());
    if (current.origin === APP_ORIGIN && current.pathname === '/marketplace')
      return 'MARKETPLACE_DOCUMENT';
    if (current.origin === APP_ORIGIN && current.pathname === '/builder') return 'BUILDER_DOCUMENT';
  } catch {
    // Event-time classification is diagnostic only.
  }
  return 'OTHER_DOCUMENT';
}

function marketplaceResponseFrameOwnership(
  page: Page,
  response: Response
): Exclude<MarketplaceResponseFrameOwnership, 'NOT_OBSERVED'> {
  try {
    return response.frame() === page.mainFrame() ? 'MAIN_FRAME' : 'OTHER_FRAME';
  } catch {
    return 'UNKNOWN';
  }
}

function marketplaceResponseHeaderMatch(
  headers: Readonly<Record<string, string>>,
  name: string,
  expected: string
): Exclude<MarketplaceResponseHeaderMatch, 'NOT_OBSERVED'> {
  const received = headers[name];
  if (received === undefined) return 'MISSING';
  return received === expected ? 'MATCH' : 'MISMATCH';
}

function installMarketplaceIndexLifecycle(
  page: Page,
  context: BrowserContext,
  viewport: MarketplaceLifecycleViewport
): MarketplaceRequestLifecycleTracker<Request> {
  const tracker = new MarketplaceRequestLifecycleTracker<Request>('MARKETPLACE_FORK', viewport);
  const onRequest = (request: Request): void => {
    if (request.method() === 'GET' && request.url() === `${MARKETPLACE_ORIGIN}/index.json`)
      tracker.recordRequest(request, marketplaceDocumentClass(page));
  };
  const onResponse = (response: Response): void => {
    const request = response.request();
    const documentClass = marketplaceDocumentClass(page);
    if (
      !tracker.recordResponse(
        request,
        documentClass,
        response.status() < 400 ? 'SUCCESS' : 'HTTP_ERROR'
      )
    )
      return;
    let headers: Record<string, string> = {};
    try {
      headers = response.headers();
    } catch {
      // Missing metadata remains explicit finite evidence.
    }
    tracker.recordResponseMetadata(request, documentClass, {
      frameOwnership: marketplaceResponseFrameOwnership(page, response),
      jsonContentType: marketplaceResponseHeaderMatch(
        headers,
        'content-type',
        'application/json; charset=utf-8'
      ),
      fixtureContentLength: marketplaceResponseHeaderMatch(
        headers,
        'content-length',
        String(marketplaceIndexBodyBytes.byteLength)
      ),
      corsOrigin: marketplaceResponseHeaderMatch(
        headers,
        'access-control-allow-origin',
        APP_ORIGIN
      ),
    });
    observeMarketplaceResponseFinished(
      tracker,
      request,
      () => marketplaceDocumentClass(page),
      () => response.finished()
    );
    observeMarketplaceResponseBody(
      tracker,
      request,
      () => marketplaceDocumentClass(page),
      marketplaceIndexBodyBytes,
      () => response.body()
    );
  };
  const onRequestFinished = (request: Request): void => {
    tracker.recordTransportFinished(request, marketplaceDocumentClass(page));
  };
  const onRequestFailed = (request: Request): void => {
    tracker.recordFailure(
      request,
      marketplaceDocumentClass(page),
      request.failure()?.errorText === 'net::ERR_ABORTED' ? 'ABORTED' : 'OTHER'
    );
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfinished', onRequestFinished);
  page.on('requestfailed', onRequestFailed);
  marketplaceIndexLifecycleOwners.set(context, {
    page,
    tracker,
    onRequest,
    onResponse,
    onRequestFinished,
    onRequestFailed,
  });
  return tracker;
}

function freezeMarketplaceIndexLifecycle(context: BrowserContext, atCheck: boolean): void {
  const owner = marketplaceIndexLifecycleOwners.get(context);
  if (!owner) return;
  marketplaceIndexLifecycleOwners.delete(context);
  if (atCheck) owner.tracker.markStage('CHECK');
  const snapshot = owner.tracker.freeze();
  try {
    owner.page.off('request', owner.onRequest);
  } catch {
    // Passive listener cleanup must not replace the original case result.
  }
  try {
    owner.page.off('response', owner.onResponse);
  } catch {
    // Passive listener cleanup must not replace the original case result.
  }
  try {
    owner.page.off('requestfinished', owner.onRequestFinished);
  } catch {
    // Passive listener cleanup must not replace the original case result.
  }
  try {
    owner.page.off('requestfailed', owner.onRequestFailed);
  } catch {
    // Passive listener cleanup must not replace the original case result.
  }
  owner.tracker.releaseReferences();
  console.log(MARKETPLACE_INDEX_LIFECYCLE_PREFIX + JSON.stringify(snapshot));
}

type CopyPhase =
  | 'UNSET'
  | 'ENTER'
  | 'NAV_PREVIOUS_CLICK'
  | 'NAV_PREVIOUS_PROGRESS'
  | 'NAV_PREVIOUS_PARTICIPANT'
  | 'NAV_PREVIOUS_READY'
  | 'NAV_NEXT_CLICK'
  | 'NAV_NEXT_PROGRESS'
  | 'NAV_NEXT_PARTICIPANT'
  | 'NAV_NEXT_READY'
  | 'HISTORY'
  | 'REFERENCES'
  | 'GUIDANCE'
  | 'CLIPBOARD_STUB'
  | 'BASELINE'
  | 'OPEN'
  | 'TITLE'
  | 'UNPREPARED'
  | 'PREPARE'
  | 'DISCLOSURE'
  | 'CONSENT_REQUIRED'
  | 'CANCEL'
  | 'CANCEL_FOCUS'
  | 'REOPEN'
  | 'CONSENT'
  | 'COPY'
  | 'FALLBACK'
  | 'COMPARE'
  | 'COUNT'
  | 'SELECT'
  | 'ACK'
  | 'NO_FALSE_SUCCESS'
  | 'CLOSE'
  | 'CLOSE_FOCUS'
  | 'PERSISTENCE'
  | 'PARTICIPANT'
  | 'RESTORE'
  | 'DISPOSE_CLIPBOARD'
  | 'DISPOSE_BASELINE'
  | 'POST_OUTBOUND'
  | 'POST_PRESENTER_OVERFLOW'
  | 'POST_PARTICIPANT_OVERFLOW'
  | 'CASE_NONBLANK'
  | 'CASE_DIAGNOSTICS'
  | 'CONTEXT_CLOSE'
  | 'CASE_LATE_DIAGNOSTICS'
  | 'BROWSER_CLOSE'
  | 'ROUTE';
type CopyCompareSubstage =
  | 'NONE'
  | 'UNKNOWN'
  | 'FALLBACK_DOM'
  | 'ENVELOPE_PARSE'
  | 'ENVELOPE_SHAPE'
  | 'MEMBER_PARSE'
  | 'POINTER_READ'
  | 'POINTER_PARSE'
  | 'EVENTS_READ'
  | 'EVENTS_PARSE'
  | 'COMMON_CHECKS'
  | 'WORLD_COMPARE'
  | 'EVENTS_PROJECT'
  | 'EVENTS_COMPARE';
type CopyViewport = 'DESKTOP_1280_900' | 'MOBILE_390_844' | 'UNSET';
type CopyErrorCode =
  | 'COPY_PRESENTER_CASE_FAILED'
  | 'COPY_SECTION_PROOF_FAILED'
  | 'COPY_SECTION_CLEANUP_FAILED'
  | 'COPY_CONTEXT_CLEANUP_FAILED'
  | 'COPY_BROWSER_CLEANUP_FAILED'
  | 'COPY_ROUTE_FAILED';
interface CopyFailureSite {
  section: 'NONE' | 'WORLD' | 'EVENTS';
  phase: CopyPhase;
  substage: CopyCompareSubstage;
}
interface CopyDiagnosticState extends CopyFailureSite {
  viewport: CopyViewport;
  firstFailure: Readonly<CopyFailureSite> | null;
  firstDiagnostic: Readonly<CopyFailureSite> | null;
  browserMask: number;
}

interface PresenterSectionProofResult {
  valid: unknown;
  count: number;
  substage: unknown;
}

interface PresenterSectionProofInput {
  kind: 'world-reference' | 'confirmed-events';
  scenarioId: string;
  documents: Array<{ title: string; content: string }>;
  guidance: {
    sceneId: string;
    titleFromCurrentAuthoredScenario: Scenario['nodes'][number]['data']['title'];
    perspective: Scenario['nodes'][number]['data']['perspectiveContext'];
    guidance: Scenario['nodes'][number]['data']['aiGuidance'];
  };
}

interface PresenterProtocolTrace {
  at: number;
  order: number;
  receiver: 'presenter' | 'participant';
  receiverPath: string;
  type: 'READY' | 'CLAIM' | 'SNAPSHOT';
  origin: string;
  scenarioId: string | null;
  runId: string | null;
  sessionNonce: string | null;
  sourceIsOpener: boolean | null;
  sourceWindowName: string | null;
  confirmedCommandId: number | null;
  facilitatedRevision: number | null;
  modeStateRevision: number | null;
}

function readCloudflareHeaders(): Record<string, string> {
  // Only the site-wide `/*` block applies to documents. Path-specific blocks (for example
  // the plain-text licence files) must not leak their headers into document expectations.
  const headers: Record<string, string> = {};
  let siteWide = false;
  for (const line of readFileSync(HEADERS_PATH, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      siteWide = trimmed === '/*';
      continue;
    }
    if (!siteWide) continue;
    const match = /^([A-Za-z0-9-]+):\s*(.+)$/.exec(trimmed);
    if (match) headers[match[1].toLowerCase()] = match[2].trim();
  }
  assert.ok(Object.keys(headers).length > 0, `No production headers were found in ${HEADERS_PATH}`);
  return headers;
}

function readCloudflareCsp(headers: Record<string, string>): string {
  const csp = headers['content-security-policy'];
  if (!csp) throw new Error(`Content-Security-Policy was not found in ${HEADERS_PATH}`);
  return csp;
}

function directiveTokens(csp: string, directive: string): string[] {
  const value = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === directive || part.startsWith(`${directive} `));
  if (!value) throw new Error(`CSP is missing required ${directive} directive`);
  return value.split(/\s+/).slice(1);
}

function skipBuildRequested(): boolean {
  const args = process.argv.slice(2);
  if (args.length === 0) return false;
  if (args.length === 1 && args[0] === '--skip-build') return true;
  throw new Error('Usage: bun scripts/production-csp-builder.ts [--skip-build]');
}

async function buildCurrentSource(): Promise<void> {
  console.log('[build] bun run build (NODE_OPTIONS=--max-old-space-size=4096)');
  await new Promise<void>((resolveBuild, rejectBuild) => {
    const child = spawn('bun', ['run', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      env: {
        ...process.env,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, '--max-old-space-size=4096']
          .filter(Boolean)
          .join(' '),
      },
    });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      rejectBuild(new Error(`production build exceeded ${BUILD_TIMEOUT_MS}ms`));
    }, BUILD_TIMEOUT_MS);
    child.once('error', (error) => {
      clearTimeout(timer);
      rejectBuild(error);
    });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolveBuild();
      else
        rejectBuild(
          new Error(`production build failed (code=${code}, signal=${signal ?? 'none'})`)
        );
    });
  });
}

function contentType(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case '.html':
      return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs':
      return 'text/javascript; charset=utf-8';
    case '.css':
      return 'text/css; charset=utf-8';
    case '.json':
    case '.webmanifest':
      return 'application/json; charset=utf-8';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.ico':
      return 'image/x-icon';
    case '.woff2':
      return 'font/woff2';
    case '.woff':
      return 'font/woff';
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    default:
      return 'application/octet-stream';
  }
}

function safeStats(filePath: string): Stats | null {
  try {
    return statSync(filePath);
  } catch {
    return null;
  }
}

function distPath(pathname: string): string | null {
  const decoded = decodeURIComponent(pathname);
  if (decoded.includes('\0')) return null;
  const candidate = resolve(DIST_ROOT, `.${decoded}`);
  if (candidate !== DIST_ROOT && !candidate.startsWith(`${DIST_ROOT}/`)) return null;

  const direct = safeStats(candidate);
  if (direct?.isFile()) return candidate;
  if (direct?.isDirectory()) {
    const indexPath = join(candidate, 'index.html');
    if (safeStats(indexPath)?.isFile()) return indexPath;
  }
  if (!extname(candidate)) {
    const routeIndex = join(candidate, 'index.html');
    if (safeStats(routeIndex)?.isFile()) return routeIndex;
  }
  return null;
}

function collectCriticalStartupAssets(): string[] {
  const routeHtml = [
    'index.html',
    'builder/index.html',
    'scenarios/index.html',
    'scenarios/recovery/index.html',
    'marketplace/index.html',
    'presenter/index.html',
    'presenter/participant/index.html',
    'audience/index.html',
  ];
  const pending: string[] = [];
  const visited = new Set<string>();
  const assetReference = /["'`]((?:\.?\.?\/|\/)?[^"'`\s]+\.js(?:\?[^"'`]*)?)["'`]/g;
  const staticImport = /(?:\bfrom\s*|\bimport\s*)["']([^"']+\.js)["']/g;

  const enqueueReference = (specifier: string, fromFile: string): void => {
    const clean = specifier.split('?')[0];
    let target: string;
    if (clean.startsWith('/')) target = resolve(DIST_ROOT, `.${clean}`);
    else target = resolve(fromFile, '..', clean);
    if (target.startsWith(`${DIST_ROOT}/`) && safeStats(target)?.isFile()) pending.push(target);
  };

  for (const rel of routeHtml) {
    const htmlPath = join(DIST_ROOT, rel);
    if (!existsSync(htmlPath)) throw new Error(`production route is missing: ${htmlPath}`);
    const html = readFileSync(htmlPath, 'utf8');
    for (const match of html.matchAll(assetReference)) enqueueReference(match[1], htmlPath);
  }
  console.log(`[routes] required static outputs present: ${routeHtml.join(', ')}`);

  while (pending.length > 0) {
    const filePath = pending.pop()!;
    if (visited.has(filePath)) continue;
    visited.add(filePath);
    const source = readFileSync(filePath, 'utf8');
    for (const match of source.matchAll(staticImport)) enqueueReference(match[1], filePath);
  }
  return [...visited].sort();
}

function assetSources(paths: readonly string[]): JavaScriptAssetSource[] {
  return paths.map((filePath) => ({
    path: relative(DIST_ROOT, filePath),
    source: readFileSync(filePath, 'utf8'),
  }));
}

function collectProductionJavaScriptAssets(directory = DIST_ROOT): string[] {
  const assets: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) assets.push(...collectProductionJavaScriptAssets(filePath));
    else if (entry.isFile() && (extname(entry.name) === '.js' || extname(entry.name) === '.mjs')) {
      assets.push(filePath);
    }
  }
  return assets.sort();
}

function assertProductionChunksCspSafe(): void {
  const allAssets = collectProductionJavaScriptAssets();
  assert.ok(allAssets.length > 0, 'production build must contain JavaScript assets');
  const allFailures = findJavaScriptSourceViolations(
    assetSources(allAssets),
    PRODUCTION_CSP_SOURCE_CHECKS
  );
  assert.deepEqual(
    allFailures,
    [],
    `production JavaScript contains CSP-unsafe compiler dependencies:\n${allFailures.join('\n')}`
  );

  const criticalAssets = collectCriticalStartupAssets();
  assert.ok(
    criticalAssets.length > 0,
    'critical production routes must reference JavaScript assets'
  );
  const criticalFailures = findJavaScriptSourceViolations(
    assetSources(criticalAssets),
    CRITICAL_STARTUP_ISOLATION_CHECKS
  );
  assert.deepEqual(
    criticalFailures,
    [],
    `ordinary critical startup chunks contain optional Scenario-change or CSP-unsafe dependencies:\n${criticalFailures.join('\n')}`
  );
  console.log(
    `[bundle] ${allAssets.length} production JavaScript asset(s) exclude AJV compiler/eval dependencies`
  );
  console.log(
    `[bundle] ${criticalAssets.length} ordinary critical startup chunk(s) exclude optional Scenario-change machinery`
  );
}

function assertSlidesOpaqueSandbox(): void {
  const source = readFileSync(join(REPO_ROOT, 'src', 'components', 'SlidesView.svelte'), 'utf8');
  assert.match(
    source,
    /sandbox="allow-scripts"/,
    'SlidesView must retain its opaque allow-scripts sandbox'
  );
  assert.doesNotMatch(
    source,
    /sandbox="[^"]*allow-same-origin[^"]*"/,
    'SlidesView sandbox must never grant allow-same-origin'
  );
  console.log('[security] SlidesView retains an opaque allow-scripts sandbox');
}

const marketplaceScenario = (() => {
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'published-fresh-fork';
  scenario.meta = {
    ...scenario.meta,
    title: 'Marketplace fresh fork',
    description: 'Deterministic production-CSP Marketplace fork fixture.',
    created: '2026-08-26T00:00:00.000Z',
    modified: '2026-08-26T00:00:00.000Z',
    tags: ['production csp', 'marketplace fork'],
  };
  return scenario;
})();

const scenarioChangeReviewScenario = (() => {
  const scenario = structuredClone(createSampleScenario());
  scenario.id = 'production-csp-change-review';
  scenario.meta = {
    ...scenario.meta,
    title: 'Production CSP change review',
    created: '2026-08-26T00:00:00.000Z',
    modified: '2026-08-26T00:00:00.000Z',
  };
  return scenario;
})();

const PRESENTER_INLINE_RASTER =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';

const PRESENTER_READING_PARAGRAPHS = Array.from(
  { length: 12 },
  (_, index) =>
    'Fictional reading checkpoint ' +
    (index + 1) +
    ': the beacon team compares the observation time with its ordinary continuity notes.'
).join('\n\n');

const presenterScenario: Scenario = {
  id: 'production-csp-fictional-presenter',
  version: '3',
  startNodeId: 'start',
  meta: {
    title: 'Northwind Beacon fictional continuity exercise',
    description: 'An independently fictional local Scenario for the production CSP checkpoint.',
    created: '2026-08-29T00:00:00.000Z',
    modified: '2026-08-29T00:00:00.000Z',
    tags: ['fictional', 'production csp', 'presenter'],
  },
  settings: { allowReplay: true, undoModel: 'linear' },
  facilitation: {
    v: 1,
    supportDocuments: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        title: 'Fictional beacon reference',
        content:
          'The fictional reference includes a later maintenance window. This is authored reference, not participant knowledge.',
      },
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        title: 'Empty fictional reference',
        content: '',
      },
    ],
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Assess the fictional beacon interruption',
        content: `---
theme: black
transition: zoom
---
# Current beacon picture

![Fictional beacon](${PRESENTER_INLINE_RASTER})

<!-- notes: Compare the fictional timestamps. -->

--

## Next beacon update

${PRESENTER_READING_PARAGRAPHS}`,
        sceneMode: 'slides',
        presenterNotes: 'Fictional presenter note: ask for a timestamp before advancing.',
        perspectiveContext: 'The fictional beacon coordinator has only the current observation.',
        aiGuidance:
          'Compare the fictional records without treating future reference as an observed event.',
        outputs: [{ id: 'verify', type: 'button', label: 'Verify the signal', order: 0 }],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 360, y: 0 },
      data: {
        title: 'Fictional signal verified',
        content: 'The fictional continuity beacon has been verified.',
        sceneMode: 'decision',
        outputs: [],
        outcome: { type: 'success', score: 0 },
      },
    },
  ],
  edges: [
    {
      id: 'edge-verify',
      source: 'start',
      target: 'end',
      sourceHandle: 'verify',
    },
  ],
};

const marketplaceIndex = {
  cynario: 'marketplace/1',
  source: { name: 'Exact Source', trust: 'org' },
  entries: [
    {
      id: ENTRY_ID,
      title: marketplaceScenario.meta.title,
      description: marketplaceScenario.meta.description,
      tags: marketplaceScenario.meta.tags,
      published: '2026-02-12',
      updated: '2026-02-30', // Date.parse alone rolls this forward; the index validator drops it.
      contentUrl: '/fresh-fork.cynario.json',
    },
  ],
};
const marketplaceIndexBody = JSON.stringify(marketplaceIndex);
const marketplaceIndexBodyBytes = Buffer.from(marketplaceIndexBody, 'utf8');
assert.ok(
  marketplaceIndexBodyBytes.byteLength <= MARKETPLACE_RESPONSE_BODY_LIMIT,
  'Marketplace index fixture must remain within the fixed response-body diagnostic limit'
);

function appHeaders(productionHeaders: Record<string, string>): Record<string, string> {
  return {
    ...productionHeaders,
    'cache-control': 'no-store',
  };
}

const responseProofs = new WeakMap<BrowserContext, ResponseProofs>();

export async function installCspCaseOracle(
  context: BrowserContext,
  diagnostics: BrowserDiagnostic[] = []
) {
  // Count creations, not currently open tabs: closing a stray popup cannot erase it.
  assert.equal(context.pages().length, 0, 'install case oracle before any pages');
  const created: Page[] = [];
  context.on('page', (p) => created.push(p));
  let participant: Page | undefined;
  attachDiagnostics(context, diagnostics);
  const proofs = await installResponseProofs(context);
  responseProofs.set(context, proofs);
  return {
    proofs,
    async openParticipant(presenter: Page, click: () => Promise<void>) {
      assert.ok(
        !participant && created.length === 1 && created[0] === presenter,
        'unexpected page creation before Presenter launch'
      );
      const [popup, response] = await Promise.all([
        presenter.waitForEvent('popup', { timeout: NAVIGATION_TIMEOUT_MS }),
        context.waitForEvent('response', {
          // Inspect the first new top-level document; don't skip a wrong destination
          // just because the same tab later navigates to the participant route.
          predicate: (r) =>
            r.request().isNavigationRequest() &&
            r.frame().parentFrame() === null &&
            r.frame() !== presenter.mainFrame(),
          timeout: NAVIGATION_TIMEOUT_MS,
        }),
        click(),
      ]);
      const target = new URL(response.url());
      assert.ok(
        target.origin === APP_ORIGIN &&
          target.pathname === '/presenter/participant' &&
          parseParticipantLaunch(target.search).ticketId !== null &&
          !target.hash &&
          (await popup.opener()) === presenter &&
          response.frame() === popup.mainFrame() &&
          created[1] === popup,
        'Presenter must open its own participant launch document'
      );
      participant = popup;
      return { participant, participantResponse: response };
    },
    async assertClean(label: string) {
      await assertCleanDiagnostics(diagnostics, label);
      assert.equal(created.length, participant ? 2 : 1, `${label}: unexpected page creation`);
      await proofs.assertComplete();
    },
  };
}

async function installRoutes(
  context: BrowserContext,
  productionHeaders: Record<string, string>,
  proofs?: ResponseProofs,
  configBody = '{}'
): Promise<void> {
  await context.route(`${APP_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/config.json') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        headers: {
          ...appHeaders(productionHeaders),
          ...proofs?.headers(route.request(), 'deploy-config', configBody),
        },
        body: configBody,
      });
      return;
    }
    if (url.pathname === '/__csp_frame_probe') {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        headers: appHeaders(productionHeaders),
        body:
          '<!doctype html><title>Frame probe</title>' +
          '<iframe title="Presenter frame probe" src="/presenter?id=production-csp-fictional-presenter"></iframe>' +
          '<iframe title="Participant frame probe" src="/presenter/participant"></iframe>',
      });
      return;
    }
    const filePath = distPath(url.pathname);
    if (!filePath) {
      await route.fulfill({
        status: 404,
        contentType: 'text/plain; charset=utf-8',
        headers: appHeaders(productionHeaders),
        body: `dist route not found: ${url.pathname}`,
      });
      return;
    }
    const body = readFileSync(filePath);
    await route.fulfill({
      status: 200,
      contentType: contentType(filePath),
      headers: {
        ...appHeaders(productionHeaders),
        ...(url.pathname === '/build-info.json'
          ? proofs?.headers(route.request(), 'build-identity', body)
          : {}),
      },
      body,
    });
  });

  await context.route(`${MARKETPLACE_ORIGIN}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const cors = {
      'access-control-allow-origin': APP_ORIGIN,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    };
    if (url.pathname === '/index.json') {
      const fulfill = () =>
        route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          headers: { ...cors, ...proofs?.headers(request, 'source-index', marketplaceIndexBody) },
          body: marketplaceIndexBody,
        });
      const owner = marketplaceIndexLifecycleOwners.get(context);
      if (owner)
        await observeMarketplaceRouteFulfill(
          owner.tracker,
          request,
          () => marketplaceDocumentClass(owner.page),
          fulfill
        );
      else await fulfill();
      return;
    }
    if (url.pathname === '/fresh-fork.cynario.json') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        headers: cors,
        body: JSON.stringify({ scenario: marketplaceScenario }),
      });
      return;
    }
    await route.fulfill({
      status: 404,
      contentType: 'text/plain; charset=utf-8',
      headers: cors,
      body: `marketplace fixture not found: ${url.pathname}`,
    });
  });
}

// Keep copy-phase redaction active through late events and owned context/browser cleanup.
const sectionCopyProofContexts = new WeakSet<BrowserContext>();
const sectionCopyProofBrowsers = new WeakSet<Browser>();

const copyViewports = new WeakMap<BrowserContext, CopyViewport>();
const copyStates = new WeakMap<BrowserContext, CopyDiagnosticState>();
const copyBrowserStates = new WeakMap<Browser, CopyDiagnosticState>();
const copyDiagnosticErrors = new WeakSet<Error>();

function copySite(state: CopyDiagnosticState): Readonly<CopyFailureSite> {
  return Object.freeze({ section: state.section, phase: state.phase, substage: state.substage });
}
function freezeCopyFailure(state: CopyDiagnosticState | undefined): void {
  if (state && !state.firstFailure) state.firstFailure = copySite(state);
}
function copyPhase(context: BrowserContext, phase: CopyPhase): void {
  const state = copyStates.get(context);
  if (state) {
    state.phase = phase;
    state.substage = 'NONE';
  }
}
function copySection(context: BrowserContext, kind: 'world-reference' | 'confirmed-events'): void {
  const state = copyStates.get(context);
  if (state) state.section = kind === 'world-reference' ? 'WORLD' : 'EVENTS';
}
function copyLocation(
  state: CopyDiagnosticState | undefined,
  site: Readonly<CopyFailureSite> | null | undefined
): string {
  return (
    'case=PRESENTER_COPY viewport=' +
    (state?.viewport ?? 'UNSET') +
    ' section=' +
    (site?.section ?? 'NONE') +
    ' phase=' +
    (site?.phase ?? 'UNSET') +
    ' substage=' +
    (site?.substage ?? 'NONE')
  );
}
function copyDiagnosticBit(kind: BrowserDiagnostic['kind']): number {
  switch (kind) {
    case 'pageerror':
      return 1;
    case 'console':
      return 2;
    case 'http':
      return 4;
    case 'requestfailed':
      return 8;
  }
}
function copyError(
  state: CopyDiagnosticState | undefined,
  code: CopyErrorCode,
  diagnostics: readonly BrowserDiagnostic[] = []
): Error {
  freezeCopyFailure(state);
  let mask = state?.browserMask ?? 0;
  for (const item of diagnostics) mask |= copyDiagnosticBit(item.kind);
  const error = new Error(
    code +
      ' ' +
      copyLocation(state, state?.firstFailure) +
      ' browserMask=' +
      mask +
      ' firstBrowser=' +
      (state?.firstDiagnostic ? copyLocation(state, state.firstDiagnostic) : 'NONE')
  );
  copyDiagnosticErrors.add(error);
  return error;
}
function checkedCopySubstage(value: unknown): CopyCompareSubstage {
  switch (value) {
    case 'NONE':
    case 'FALLBACK_DOM':
    case 'ENVELOPE_PARSE':
    case 'ENVELOPE_SHAPE':
    case 'MEMBER_PARSE':
    case 'POINTER_READ':
    case 'POINTER_PARSE':
    case 'EVENTS_READ':
    case 'EVENTS_PARSE':
    case 'COMMON_CHECKS':
    case 'WORLD_COMPARE':
    case 'EVENTS_PROJECT':
    case 'EVENTS_COMPARE':
      return value;
    default:
      return 'UNKNOWN';
  }
}
function copyComparison(context: BrowserContext, value: unknown): void {
  copyPhase(context, 'COMPARE');
  const state = copyStates.get(context);
  if (state) state.substage = checkedCopySubstage(value);
}

function recordSectionCopyDiagnostic(
  context: BrowserContext,
  diagnostics: BrowserDiagnostic[],
  kind: BrowserDiagnostic['kind']
): boolean {
  if (!sectionCopyProofContexts.has(context)) return false;
  const state = copyStates.get(context);
  if (state) {
    state.browserMask |= copyDiagnosticBit(kind);
    if (!state.firstDiagnostic) state.firstDiagnostic = copySite(state);
  }
  diagnostics.push({
    kind,
    pageUrl: '<section-copy-proof>',
    detail:
      {
        pageerror: 'COPY_BROWSER_PAGE_ERROR',
        console: 'COPY_BROWSER_CONSOLE_ERROR',
        http: 'COPY_BROWSER_HTTP_ERROR',
        requestfailed: 'COPY_BROWSER_REQUEST_FAILED',
      }[kind] +
      ' ' +
      copyLocation(state, state ? copySite(state) : null),
  });
  return true;
}

/**
 * Failure-only request/navigation lifecycle trace. Diagnostic EVIDENCE, never an
 * oracle: it records nothing the gate asserts on, and a passing case prints
 * nothing, so green output stays byte-identical.
 *
 * Event listeners are observational: they never fulfil, delay, retry, cancel or
 * read a request or body, touch application source or patch a browser global.
 * The explicit freshness precondition below only awaits their recorded evidence;
 * it does not change request semantics or the app deadline. Recorded facts are
 * deliberately low-cardinality: fixed local fixture
 * pathnames, small integers, HTTP status numbers and Chromium error codes. No
 * headers, bodies, tokens, scenario content or whole-page state is captured.
 *
 * NOT observed (stated as a limit, not worked around): in-page AbortController
 * call stacks and the app's internal freshness deadline/generation state. Those
 * would need production-source or global-prototype instrumentation, which is out
 * of scope here, so an abort's cause is only ever *classified* from externally
 * visible ordering — see `hint`, which is a lead, not a verdict.
 */
const LIFECYCLE_TRACE_CAP = 200;
const LIFECYCLE_PROBE_PATHS = new Set(['/build-info.json', '/config.json']);
const LIFECYCLE_NAVIGATION_WINDOW_MS = 250;
const LIFECYCLE_DEADLINE_HINT_MS = 4_800;
const lifecycleTraces = new WeakMap<BrowserContext, LifecycleTrace>();

type FreshnessDocumentPath = '/builder' | '/scenarios' | '/marketplace';

interface LifecycleTrace {
  phase(name: string): void;
  waitForFreshness(expectedPath: FreshnessDocumentPath): Promise<void>;
  detach(): void;
  report(): string;
}

/** Cases record phases through the shared trace runCase owns; a no-op if absent. */
function tracePhase(context: BrowserContext, name: string): void {
  lifecycleTraces.get(context)?.phase(name);
}

function attachLifecycleTrace(page: Page, label: string): LifecycleTrace {
  const startedAt = Date.now();
  const at = (): number => Date.now() - startedAt;
  const lines: string[] = [];
  const failures: {
    path: string;
    error: string;
    openMs: number;
    phase: string;
    sinceNavigationMs: number;
  }[] = [];
  const open = new Map<Request, { path: string | null; id: number; startedMs: number }>();
  let phase = 'start';
  let dropped = 0;
  let issued = 0;
  let navigations = 0;
  let lastNavigationMs = -1;
  let lastNavigationRequestMs = -1;
  let lastNavigationRequestPath: string | null = null;
  let navigationRequestOpen = false;
  // Consume an actual navigation response at its commit, not every frame URL event.
  // Keep it through requestfinished (which may precede commit), but discard failed,
  // redirect-only and non-document responses so later History API events cannot reuse it.
  let pendingNavigation: { request: Request; hasDocumentResponse: boolean } | null = null;
  // Each committed main-frame document owns its own request evidence. A previous
  // document's completed probe (including a seed page's) cannot satisfy this one.
  let freshnessDocument = { generation: 0, path: null as string | null, started: 0, terminated: 0 };
  const freshnessRequests = new Map<Request, typeof freshnessDocument>();
  const freshnessObservers = new Set<() => void>();
  let detached = false;
  const notifyFreshness = (): void => {
    for (const observe of freshnessObservers) observe();
  };
  const terminateFreshness = (request: Request): void => {
    const document = freshnessRequests.get(request);
    if (!document) return;
    freshnessRequests.delete(request);
    document.terminated++;
    notifyFreshness();
  };

  const push = (kind: string, detail: string): void => {
    if (lines.length >= LIFECYCLE_TRACE_CAP) {
      dropped++;
      return;
    }
    lines.push(`${String(at()).padStart(6)}ms phase=${phase} ${kind} ${detail}`);
  };
  /** Fixed local fixture pathname, or a constant placeholder — never a full URL. */
  const fixturePath = (url: string): string | null => {
    try {
      const parsed = new URL(url);
      return parsed.origin === APP_ORIGIN ? parsed.pathname : null;
    } catch {
      return null;
    }
  };
  const isProbe = (path: string | null): boolean =>
    path !== null && LIFECYCLE_PROBE_PATHS.has(path);
  const openProbes = (): string => {
    const pending = [...open.values()]
      .filter((entry) => isProbe(entry.path))
      .map((entry) => `${entry.path}#${entry.id}@${at() - entry.startedMs}ms`);
    return pending.length ? pending.join(',') : 'none';
  };

  const onRequest = (request: Request): void => {
    const path = fixturePath(request.url());
    const id = ++issued;
    open.set(request, { path, id, startedMs: at() });
    if (
      request.method() === 'GET' &&
      request.url() === `${APP_ORIGIN}/build-info.json` &&
      request.frame() === page.mainFrame()
    ) {
      freshnessRequests.set(request, freshnessDocument);
      freshnessDocument.started++;
      notifyFreshness();
    }
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      lastNavigationRequestMs = at();
      lastNavigationRequestPath = path;
      navigationRequestOpen = true;
      pendingNavigation = { request, hasDocumentResponse: false };
      push(
        'nav-request-start',
        `${path ?? '<non-fixture-origin>'} #${id} openProbes=${openProbes()}`
      );
    }
    if (isProbe(path)) push('probe-request', `${path} #${id} type=${request.resourceType()}`);
  };
  const onResponse = (response: Response): void => {
    if (pendingNavigation?.request === response.request()) {
      const status = response.status();
      const isDocumentResponse =
        status >= 200 &&
        (status < 300 || status >= 400) &&
        status !== 204 &&
        status !== 205 &&
        !/^attachment(?:;|$)/i.test(response.headers()['content-disposition'] ?? '');
      if (isDocumentResponse) pendingNavigation.hasDocumentResponse = true;
      else pendingNavigation = null;
    }
    const entry = open.get(response.request());
    if (entry && isProbe(entry.path))
      push('probe-response', `${entry.path} #${entry.id} status=${response.status()}`);
  };
  const onRequestFinished = (request: Request): void => {
    const entry = open.get(request);
    open.delete(request);
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      if (!pendingNavigation || pendingNavigation.request === request)
        navigationRequestOpen = false;
      push('nav-request-finished', `${entry?.path ?? '<unrecorded>'} #${entry?.id ?? -1}`);
    }
    if (entry && isProbe(entry.path))
      push('probe-finished', `${entry.path} #${entry.id} openMs=${at() - entry.startedMs}`);
    terminateFreshness(request);
  };
  const onRequestFailed = (request: Request): void => {
    if (pendingNavigation?.request === request) {
      pendingNavigation = null;
      navigationRequestOpen = false;
    }
    const entry = open.get(request);
    open.delete(request);
    const path = entry?.path ?? fixturePath(request.url());
    const openMs = entry ? at() - entry.startedMs : -1;
    const error = request.failure()?.errorText ?? 'no-error-text';
    const sinceNavigationMs = lastNavigationMs < 0 ? -1 : at() - lastNavigationMs;
    const sinceNavRequestMs = lastNavigationRequestMs < 0 ? -1 : at() - lastNavigationRequestMs;
    failures.push({
      path: path ?? '<non-fixture-origin>',
      error,
      openMs,
      phase,
      sinceNavigationMs,
    });
    push(
      'request-failed',
      `${path ?? '<non-fixture-origin>'} #${entry?.id ?? -1} error=${error} ` +
        `openMs=${openMs} type=${request.resourceType()} nav=${request.isNavigationRequest()} ` +
        `pageUrlPath=${fixturePath(page.url()) ?? '<none>'} ` +
        `sinceNavCommitMs=${sinceNavigationMs} sinceNavRequestMs=${sinceNavRequestMs} ` +
        `navRequestOpen=${navigationRequestOpen} ` +
        `navRequestPath=${lastNavigationRequestPath ?? '<none>'} openProbes=${openProbes()}`
    );
    // Termination is not success: attachDiagnostics retains every probe failure.
    terminateFreshness(request);
  };
  const onFrameNavigated = (frame: Frame): void => {
    if (frame !== page.mainFrame()) return;
    const isDocumentCommit =
      pendingNavigation?.hasDocumentResponse === true &&
      pendingNavigation.request.url() === frame.url();
    if (isDocumentCommit) {
      pendingNavigation = null;
      navigations++;
      freshnessDocument = {
        generation: navigations,
        path: fixturePath(frame.url()),
        started: 0,
        terminated: 0,
      };
      notifyFreshness();
      lastNavigationMs = at();
      navigationRequestOpen = false;
    }
    push(
      isDocumentCommit ? 'main-frame-navigated' : 'main-frame-same-document',
      `${fixturePath(frame.url()) ?? '<non-fixture-origin>'} #${navigations}`
    );
  };

  page.on('request', onRequest);
  page.on('response', onResponse);
  page.on('requestfinished', onRequestFinished);
  page.on('requestfailed', onRequestFailed);
  page.on('framenavigated', onFrameNavigated);

  /**
   * Externally visible ordering only. A LEAD for the next CI observation, never a
   * verdict: the raw trace above it is the evidence.
   */
  const hint = (): string => {
    const first = failures[0];
    if (!first) return 'no-request-failure-recorded (failure is elsewhere in the case)';
    if (first.openMs >= LIFECYCLE_DEADLINE_HINT_MS)
      return `DEADLINE_OR_APP_CANCELLATION? probe stayed open ${first.openMs}ms (app aborts its optional probe at 5000ms)`;
    if (first.phase.startsWith('offline'))
      return 'OFFLINE_CANCELLATION? failed while the case held the context offline';
    if (first.sinceNavigationMs >= 0 && first.sinceNavigationMs <= LIFECYCLE_NAVIGATION_WINDOW_MS)
      return `NAVIGATION_OR_UNLOAD? failed ${first.sinceNavigationMs}ms after a main-frame navigation`;
    return 'UNCLASSIFIED: none of navigation, offline or the 5s deadline matches this ordering';
  };

  return {
    phase(name: string): void {
      phase = name;
      push('phase-enter', `inflight=${open.size} openProbes=${openProbes()}`);
    },
    async waitForFreshness(expectedPath: FreshnessDocumentPath): Promise<void> {
      const document = freshnessDocument;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let observe: () => void = () => {};
      const describe = (): string =>
        `path=${expectedPath} generation=${document.generation} started=${document.started} ` +
        `terminated=${document.terminated} pending=${document.started - document.terminated}`;
      push('freshness-wait-start', describe());
      try {
        await new Promise<void>((resolveWait, rejectWait) => {
          observe = () => {
            if (detached || freshnessDocument !== document || document.path !== expectedPath) {
              rejectWait(new Error(`Freshness document changed or unavailable: ${describe()}`));
            } else if (document.started > 0 && document.started === document.terminated) {
              resolveWait();
            }
          };
          // Subscribe before observing: neither a late start nor a terminal event
          // can fall between the initial snapshot and installation of the waiter.
          freshnessObservers.add(observe);
          timer = setTimeout(
            () => rejectWait(new Error(`Freshness probe did not settle: ${describe()}`)),
            NAVIGATION_TIMEOUT_MS
          );
          observe();
        });
        push('freshness-wait-complete', describe());
      } finally {
        clearTimeout(timer);
        freshnessObservers.delete(observe);
      }
    },
    detach(): void {
      detached = true;
      notifyFreshness();
      freshnessObservers.clear();
      freshnessRequests.clear();
      page.off('request', onRequest);
      page.off('response', onResponse);
      page.off('requestfinished', onRequestFinished);
      page.off('requestfailed', onRequestFailed);
      page.off('framenavigated', onFrameNavigated);
      open.clear();
    },
    report(): string {
      const header = [
        `[diagnostic] lifecycle trace for ${label} — failure-only observational evidence, not an assertion`,
        `[diagnostic] tracedProbes=${[...LIFECYCLE_PROBE_PATHS].join(',')} navigations=${navigations} ` +
          `events=${lines.length} droppedByCap=${dropped} requestFailures=${failures.length}`,
        `[diagnostic] hint (lead only, not a verdict): ${hint()}`,
        '[diagnostic] unobserved: in-page AbortController stacks and app-internal freshness deadline state',
      ];
      return [...header, ...lines.map((line, index) => `[diagnostic] ${index + 1}. ${line}`)].join(
        '\n'
      );
    },
  };
}

// Context events include the participant and any other popup, even its first request
// when a Page may not yet exist. Redaction still belongs to the case, not the tab.
function diagnosticPageUrl(request: Request): string {
  try {
    return request.frame().page().url();
  } catch {
    return '<initial>';
  }
}
function attachDiagnostics(context: BrowserContext, diagnostics: BrowserDiagnostic[]): void {
  context.on('weberror', (event) => {
    if (recordSectionCopyDiagnostic(context, diagnostics, 'pageerror')) return;
    const error = event.error();
    diagnostics.push({
      kind: 'pageerror',
      pageUrl: event.page()?.url() ?? '<initial>',
      detail: error.stack ?? error.message,
    });
  });
  context.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (recordSectionCopyDiagnostic(context, diagnostics, 'console')) return;
    const location = message.location();
    diagnostics.push({
      kind: 'console',
      pageUrl: message.page()?.url() ?? '<initial>',
      ...(location.url ? { resourceUrl: location.url } : {}),
      detail: `${message.text()}${location.lineNumber ? ` @${location.lineNumber}:${location.columnNumber}` : ''}`,
    });
  });
  context.on('response', (response) => {
    if (response.status() < 400) return;
    if (recordSectionCopyDiagnostic(context, diagnostics, 'http')) return;
    diagnostics.push({
      kind: 'http',
      pageUrl: diagnosticPageUrl(response.request()),
      resourceUrl: response.url(),
      detail: `HTTP ${response.status()} ${response.statusText()}`,
    });
  });
  context.on('requestfailed', (request) => {
    const errorText = request.failure()?.errorText ?? 'request failed without an error message';
    // The independent fixture oracle must prove *every* issued response at both
    // checkpoints. All other requests, including another GET to the same URL, fail here.
    if (responseProofs.get(context)?.ownsAbort(request)) return;
    if (recordSectionCopyDiagnostic(context, diagnostics, 'requestfailed')) return;
    diagnostics.push({
      kind: 'requestfailed',
      pageUrl: diagnosticPageUrl(request),
      resourceUrl: request.url(),
      detail: errorText,
    });
  });
}

function formatDiagnostics(diagnostics: BrowserDiagnostic[]): string {
  return diagnostics
    .map(
      (item, index) =>
        `${index + 1}. ${item.kind} page=${item.pageUrl || '<initial>'}` +
        `${item.resourceUrl ? ` resource=${item.resourceUrl}` : ''} detail=${item.detail}`
    )
    .join('\n');
}

async function assertCleanDiagnostics(
  diagnostics: BrowserDiagnostic[],
  label: string
): Promise<void> {
  assert.deepEqual(
    diagnostics,
    [],
    `${label} emitted browser diagnostics:\n${formatDiagnostics(diagnostics)}`
  );
}

async function assertDocumentSecurityHeaders(
  response: Response | null,
  productionHeaders: Record<string, string>,
  label: string
): Promise<void> {
  assert.ok(response, `${label} must return a main-document response`);
  assert.equal(response.status(), 200, `${label} main document must return HTTP 200`);
  const received = response.headers();
  for (const [name, value] of Object.entries(productionHeaders)) {
    assert.equal(received[name], value, `${label} must receive the exact public/_headers ${name}`);
  }
}

async function assertNonBlankBody(page: Page, label: string): Promise<void> {
  const body = await page.evaluate(() => {
    const text = document.body?.innerText.replace(/\s+/g, ' ').trim() ?? '';
    const rect = document.body?.getBoundingClientRect();
    return {
      textLength: text.length,
      text: text.slice(0, 240),
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
    };
  });
  assert.ok(
    body.textLength >= 20 && body.width > 0 && body.height > 0,
    `${label} rendered a blank body: ${JSON.stringify(body)}`
  );
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));
  assert.ok(
    dimensions.documentWidth <= dimensions.clientWidth + 1 &&
      dimensions.bodyWidth <= dimensions.clientWidth + 1,
    `${label} has horizontal overflow: ${JSON.stringify(dimensions)}`
  );
}

async function dismissOnboarding(page: Page): Promise<void> {
  const skip = page.getByRole('button', { name: 'Skip and explore' });
  if (await skip.isVisible().catch(() => false)) await skip.click();
}

async function exposeFullBuilderOnMobile(page: Page): Promise<void> {
  if ((await page.viewportSize())!.width >= 640) return;
  const fullRoot = page.locator('[data-scenario-builder]');
  if (await fullRoot.isVisible().catch(() => false)) return;
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Full editor', exact: true }).click();
  await fullRoot.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
}

async function assertUsableBuilder(
  page: Page,
  label: string,
  expectedId?: string,
  expectedTitle?: string
): Promise<string> {
  await exposeFullBuilderOnMobile(page);
  await dismissOnboarding(page);
  const root = page.locator('[data-scenario-builder]');
  await root.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  const scenarioId = (await root.getAttribute('data-scenario-id')) ?? '';
  assert.ok(scenarioId, `${label} must expose a loaded Scenario ID`);
  if (expectedId) assert.equal(scenarioId, expectedId, `${label} loaded the wrong Scenario`);

  const title = page.getByPlaceholder('Scenario title...');
  await title.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  const titleValue = await title.inputValue();
  assert.ok(titleValue.trim(), `${label} must expose non-empty Scenario content`);
  if (expectedTitle)
    assert.equal(titleValue, expectedTitle, `${label} loaded the wrong Scenario title`);

  const control =
    (await page.viewportSize())!.width < 640
      ? page.getByRole('button', { name: 'Canvas', exact: true }).last()
      : page.getByRole('button', { name: 'Fit to view', exact: true });
  await control.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.equal(await control.isEnabled(), true, `${label} canvas control must be usable`);
  return scenarioId;
}

async function proveNonDestructiveBuilderInteraction(page: Page, label: string): Promise<void> {
  const beforeUrl = page.url();
  const beforeScenario = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    await page.locator('[data-scenario-builder]').getAttribute('data-scenario-id')
  );
  if ((await page.viewportSize())!.width < 640) {
    await page.getByRole('button', { name: 'Explorer', exact: true }).last().click();
    await page
      .getByText(marketplaceScenario.nodes[0].data.title, { exact: true })
      .first()
      .waitFor({ state: 'visible', timeout: 10_000 });
  } else {
    const minimap = page.locator('.svelte-flow__minimap');
    const beforeCount = await minimap.count();
    await page.getByRole('button', { name: 'Toggle minimap', exact: true }).click();
    await page.waitForFunction(
      (count) => document.querySelectorAll('.svelte-flow__minimap').length !== count,
      beforeCount,
      { timeout: 10_000 }
    );
  }
  assert.equal(page.url(), beforeUrl, `${label} non-destructive interaction must not navigate`);
  const scenarioId = await page.locator('[data-scenario-builder]').getAttribute('data-scenario-id');
  const afterScenario = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    scenarioId
  );
  assert.equal(
    afterScenario,
    beforeScenario,
    `${label} minimap interaction must not edit Scenario content`
  );
}

async function seedPersistedScenario(
  context: BrowserContext,
  scenario: typeof marketplaceScenario
) {
  await context.addInitScript<{ id: string }>((value) => {
    try {
      localStorage.setItem('cynario_scenario_index', JSON.stringify([value.id]));
      localStorage.setItem(`cynario_scenario_${value.id}`, JSON.stringify(value));
    } catch {
      // The init script can run against an opaque initial document before navigation.
    }
  }, scenario);
}

async function seedMarketplaceSource(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ({ sourceId, sourceUrl }) => {
      try {
        localStorage.setItem(
          'cynario_marketplace_sources',
          JSON.stringify([
            {
              id: sourceId,
              name: 'Exact Source',
              sourceKind: 'marketplace',
              url: sourceUrl,
              trust: 'org',
              trusted: true,
            },
          ])
        );
      } catch {
        // The init script can run against an opaque initial document before navigation.
      }
    },
    { sourceId: SOURCE_ID, sourceUrl: `${MARKETPLACE_ORIGIN}/index.json` }
  );
}

async function seedPresenterScenarioAndTrace(context: BrowserContext): Promise<void> {
  await context.addInitScript<{
    scenario: { id: string };
    traceKey: string;
    participantWindowName: string;
  }>(
    ({ scenario, traceKey, participantWindowName }) => {
      try {
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      } catch {
        // The init script can run against an opaque initial document before navigation.
      }

      window.addEventListener('message', (event) => {
        const message =
          event.data !== null && typeof event.data === 'object' && !Array.isArray(event.data)
            ? (event.data as Record<string, unknown>)
            : null;
        if (
          message?.protocol !== 'cynario-presenter/2' ||
          (message.type !== 'READY' && message.type !== 'CLAIM' && message.type !== 'SNAPSHOT')
        ) {
          return;
        }
        const body =
          message.body !== null && typeof message.body === 'object' && !Array.isArray(message.body)
            ? (message.body as Record<string, unknown>)
            : null;
        const projection =
          body?.projection !== null &&
          typeof body?.projection === 'object' &&
          !Array.isArray(body.projection)
            ? (body.projection as Record<string, unknown>)
            : null;
        try {
          const raw = sessionStorage.getItem(traceKey);
          const parsed = raw ? (JSON.parse(raw) as unknown) : [];
          const trace = Array.isArray(parsed) ? parsed : [];
          let sourceWindowName: string | null = null;
          try {
            sourceWindowName =
              event.source && typeof (event.source as Window).name === 'string'
                ? (event.source as Window).name
                : null;
          } catch {
            // Source identity remains null when the browser denies observation.
          }
          // Both same-origin receivers stamp deliveries on the presenter's timeline.
          // Independently rounded window clocks can put a fast CLAIM before its READY.
          const presenter: Window = window.name === participantWindowName ? window.opener : window;
          const orderKey = `${traceKey}:order`;
          const order = Number(presenter.sessionStorage.getItem(orderKey)) + 1;
          presenter.sessionStorage.setItem(orderKey, String(order));
          trace.push({
            at: performance.timeOrigin + performance.now(),
            order,
            receiver: window.name === participantWindowName ? 'participant' : 'presenter',
            receiverPath: window.location.pathname,
            type: message.type,
            origin: event.origin,
            scenarioId: typeof message.scenarioId === 'string' ? message.scenarioId : null,
            runId: typeof message.runId === 'string' ? message.runId : null,
            sessionNonce: typeof message.sessionNonce === 'string' ? message.sessionNonce : null,
            sourceIsOpener: window.opener ? event.source === window.opener : null,
            sourceWindowName,
            confirmedCommandId:
              typeof projection?.confirmedCommandId === 'number'
                ? projection.confirmedCommandId
                : null,
            facilitatedRevision:
              typeof projection?.facilitatedRevision === 'number'
                ? projection.facilitatedRevision
                : null,
            modeStateRevision:
              typeof projection?.modeStateRevision === 'number'
                ? projection.modeStateRevision
                : null,
          });
          sessionStorage.setItem(traceKey, JSON.stringify(trace.slice(-20)));
        } catch {
          // Instrumentation is bounded evidence-only and cannot affect the application flow.
        }
      });
    },
    {
      scenario: presenterScenario,
      traceKey: PRESENTER_TRACE_KEY,
      participantWindowName: PARTICIPANT_WINDOW_NAME,
    }
  );
}

async function presenterTrace(page: Page): Promise<PresenterProtocolTrace[]> {
  return page.evaluate((traceKey) => {
    const raw = sessionStorage.getItem(traceKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as PresenterProtocolTrace[]) : [];
  }, PRESENTER_TRACE_KEY);
}

async function runCase(
  browser: Browser,
  viewport: (typeof VIEWPORTS)[number],
  productionHeaders: Record<string, string>,
  label: string,
  execute: (
    page: Page,
    context: BrowserContext,
    oracle: Awaited<ReturnType<typeof installCspCaseOracle>>
  ) => Promise<void>,
  configBody = '{}'
): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  copyViewports.set(context, viewport.width === 1280 ? 'DESKTOP_1280_900' : 'MOBILE_390_844');
  const diagnostics: BrowserDiagnostic[] = [];
  let oracle: Awaited<ReturnType<typeof installCspCaseOracle>> | undefined;
  const executeCase = async (): Promise<void> => {
    oracle = await installCspCaseOracle(context, diagnostics);
    await installRoutes(context, productionHeaders, oracle.proofs, configBody);
    const page = await context.newPage();
    // Shared observational lifecycle trace. Attached here, before the case's first
    // navigation, and detached below after this case's final assertions, so every
    // case — not only the freshness case — carries request/navigation/teardown
    // ordering if it fails. A passing case still prints nothing.
    lifecycleTraces.set(
      context,
      attachLifecycleTrace(page, `${label} ${viewport.width}x${viewport.height}`)
    );
    tracePhase(context, 'case-body');
    await execute(page, context, oracle);
    tracePhase(context, 'case-nonblank');
    copyPhase(context, 'CASE_NONBLANK');
    await assertNonBlankBody(page, `${label} ${viewport.width}x${viewport.height}`);
    tracePhase(context, 'case-diagnostics');
    copyPhase(context, 'CASE_DIAGNOSTICS');
    freezeMarketplaceIndexLifecycle(context, true);
    await oracle?.assertClean(`${label} ${viewport.width}x${viewport.height}`);
  };
  let primaryFailure: Error | null = null;
  try {
    await executeCase();
  } catch (error) {
    freezeMarketplaceIndexLifecycle(context, false);
    const suffix = diagnostics.length
      ? `\nBrowser diagnostics:\n${formatDiagnostics(diagnostics)}`
      : '';
    primaryFailure = sectionCopyProofContexts.has(context)
      ? copyError(copyStates.get(context), 'COPY_PRESENTER_CASE_FAILED', diagnostics)
      : new Error(`${label} ${viewport.width}x${viewport.height} failed${suffix}`, {
          cause: error,
        });
  }
  let cleanupFailure: { error: unknown } | null = null;
  tracePhase(context, 'context-close');
  copyPhase(context, 'CONTEXT_CLOSE');
  try {
    await context.close();
  } catch (error) {
    cleanupFailure = {
      error: sectionCopyProofContexts.has(context)
        ? copyError(copyStates.get(context), 'COPY_CONTEXT_CLEANUP_FAILED', diagnostics)
        : error,
    };
  }
  let lateDiagnosticFailure: Error | null = null;
  tracePhase(context, 'case-late-diagnostics');
  copyPhase(context, 'CASE_LATE_DIAGNOSTICS');
  try {
    await oracle?.assertClean(`${label} ${viewport.width}x${viewport.height}`);
  } catch (error) {
    const suffix = diagnostics.length
      ? `\nBrowser diagnostics:\n${formatDiagnostics(diagnostics)}`
      : '';
    lateDiagnosticFailure = sectionCopyProofContexts.has(context)
      ? copyError(copyStates.get(context), 'COPY_PRESENTER_CASE_FAILED', diagnostics)
      : new Error(`${label} ${viewport.width}x${viewport.height} failed${suffix}`, {
          cause: error,
        });
  }
  // Failure-only diagnostic evidence. Listeners are always detached and the trace
  // always unregistered (success or failure) so nothing leaks into a later case.
  // The report prints only when this case failed, and it never alters, replaces or
  // suppresses the error thrown below.
  const lifecycle = lifecycleTraces.get(context);
  lifecycleTraces.delete(context);
  lifecycle?.detach();
  if (lifecycle && (primaryFailure || cleanupFailure || lateDiagnosticFailure))
    console.error(lifecycle.report());
  if (primaryFailure) {
    if (cleanupFailure)
      console.error(
        sectionCopyProofContexts.has(context)
          ? 'COPY_CONTEXT_CLEANUP_FAILED_PRIMARY_RETAINED'
          : 'CONTEXT_CLEANUP_FAILED_PRIMARY_RETAINED'
      );
    throw primaryFailure;
  }
  if (cleanupFailure) throw cleanupFailure.error;
  if (lateDiagnosticFailure) throw lateDiagnosticFailure;
  console.log(`[ok] ${label} ${viewport.width}x${viewport.height}`);
}

async function directBuilderCase(
  page: Page,
  context: BrowserContext,
  productionHeaders: Record<string, string>
): Promise<void> {
  const response = await page.goto(`${APP_ORIGIN}/builder`, {
    waitUntil: 'networkidle',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  await assertDocumentSecurityHeaders(response, productionHeaders, 'direct Builder');
  await assertUsableBuilder(page, 'direct Builder');
  await settleAppFreshness(page, '/builder');
  tracePhase(context, 'builder-freshness-settled-before-teardown');
}

async function scenarioChangeReviewCase(
  page: Page,
  context: BrowserContext,
  productionHeaders: Record<string, string>
): Promise<void> {
  await seedPersistedScenario(context, scenarioChangeReviewScenario);
  const requestedUrl =
    `${APP_ORIGIN}/builder?id=${encodeURIComponent(scenarioChangeReviewScenario.id)}` +
    '&aiChanges=1';
  const response = await page.goto(requestedUrl, {
    waitUntil: 'networkidle',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  await assertDocumentSecurityHeaders(response, productionHeaders, 'Scenario-change review');
  await page
    .locator('[data-ai-changes-modal]')
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  await page
    .getByRole('heading', { name: 'Apply AI changes', exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.equal(
    page.url(),
    `${APP_ORIGIN}/builder?id=${encodeURIComponent(scenarioChangeReviewScenario.id)}`,
    'Scenario-change one-shot query must open the lazy review module and then remove aiChanges'
  );
}

/**
 * Prove this expected document started and terminated its freshness probe before
 * navigating away or tearing it down. Empty in-flight state alone is not proof:
 * hydration may not have started the check yet. Terminated does not mean valid or
 * successful; failures remain in the unchanged browser diagnostics oracle.
 *
 * Builder subscribes on mount even with its app menu closed, so it normally has
 * no freshness marker. The two library pages must additionally publish a terminal
 * marker. `unable` is terminal too; existing behavior assertions decide correctness.
 */
async function settleAppFreshness(page: Page, expectedPath: FreshnessDocumentPath): Promise<void> {
  const lifecycle = lifecycleTraces.get(page.context());
  assert.ok(lifecycle, 'Freshness settlement requires the pre-navigation lifecycle trace');
  await lifecycle.waitForFreshness(expectedPath);
  if (expectedPath === '/builder') return;
  await page.waitForFunction(
    (path) => {
      if (window.location.pathname !== path) return false;
      const status = document
        .querySelector('[data-app-freshness]')
        ?.getAttribute('data-app-freshness');
      return status === 'current' || status === 'different' || status === 'unable';
    },
    expectedPath,
    { timeout: NAVIGATION_TIMEOUT_MS }
  );
}

async function playgroundCase(
  page: Page,
  context: BrowserContext,
  productionHeaders: Record<string, string>
): Promise<void> {
  tracePhase(context, 'goto-scenarios');
  const response = await page.goto(`${APP_ORIGIN}/scenarios`, {
    waitUntil: 'networkidle',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  tracePhase(context, 'scenarios-networkidle');
  await assertDocumentSecurityHeaders(response, productionHeaders, 'Your scenarios');
  const open = page.locator('[data-open-playground="empty"]');
  await open.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  tracePhase(context, 'playground-button-visible');
  // Do not race the optional freshness probe with this case's own navigation.
  await settleAppFreshness(page, '/scenarios');
  tracePhase(context, 'freshness-settled-before-click');
  await open.click();
  await page.waitForURL(`${APP_ORIGIN}/builder?id=${PLAYGROUND_SCENARIO_ID}`, {
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  tracePhase(context, 'builder-url-reached');
  assert.equal(
    page.url(),
    `${APP_ORIGIN}/builder?id=${PLAYGROUND_SCENARIO_ID}`,
    'Playground must navigate to the exact canonical Builder URL'
  );
  const persisted = await page.evaluate((id) => {
    const raw = localStorage.getItem(`cynario_scenario_${id}`);
    return raw ? JSON.parse(raw) : null;
  }, PLAYGROUND_SCENARIO_ID);
  assert.ok(persisted, 'Open playground must persist the stable Playground Scenario');
  assert.equal(persisted.id, PLAYGROUND_SCENARIO_ID);
  assert.equal(persisted.meta?.title, 'Cynario Playground');
  assert.ok(
    persisted.nodes?.length >= 1,
    'persisted Playground must include its full Scenario content'
  );
  assert.ok(
    persisted.edges?.length >= 1,
    'persisted Playground must include its full Scenario paths'
  );
  assert.deepEqual(
    persisted.settings?.presentation?.decision,
    { v: 1, width: 'comfortable', density: 'relaxed', placement: 'after-content' },
    'persisted Playground must carry the RC C Scenario presentation defaults'
  );
  assert.ok(
    persisted.nodes?.some(
      (node: { data?: { sceneMode?: string } }) => node.data?.sceneMode === 'image'
    ),
    'persisted Playground must include Image Mode'
  );
  const receipt = await page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, PLAYGROUND_INSTALL_STATE_KEY);
  assert.equal(
    receipt?.installedRevision,
    PLAYGROUND_FIXTURE_REVISION,
    'Open playground must record the current fixture revision'
  );
  assert.match(
    receipt?.installedFingerprint ?? '',
    /^sha256-[0-9a-f]{64}$/,
    'Open playground must record the installed content fingerprint'
  );
  tracePhase(context, 'assert-usable-builder');
  await assertUsableBuilder(
    page,
    'Playground Builder',
    PLAYGROUND_SCENARIO_ID,
    'Cynario Playground'
  );
  await settleAppFreshness(page, '/builder');
  tracePhase(context, 'freshness-settled-before-teardown');
}

async function marketplaceForkCase(
  page: Page,
  context: BrowserContext,
  productionHeaders: Record<string, string>,
  viewport: MarketplaceLifecycleViewport
): Promise<void> {
  const indexLifecycle = installMarketplaceIndexLifecycle(page, context, viewport);
  await seedMarketplaceSource(context);
  indexLifecycle.markStage('NAVIGATE');
  const response = await page.goto(`${APP_ORIGIN}/marketplace`, {
    waitUntil: 'networkidle',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  await assertDocumentSecurityHeaders(response, productionHeaders, 'Marketplace');
  const card = page.locator('[data-shelf="browse"] article').filter({
    has: page.locator(`[data-mp-play="${ENTRY_ID}"][data-mp-source="${SOURCE_ID}"]`),
  });
  await card.getByRole('button', { name: 'Details', exact: true }).click();
  const fork = card.locator(`[data-mp-fork="${ENTRY_ID}"][data-mp-source="${SOURCE_ID}"]`);
  await fork.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.ok(
    await card.getByText('12 Feb 2026', { exact: true }).isVisible(),
    'card must use the valid publication date, not the invalid update'
  );
  const beforeIds = await page.evaluate(() =>
    JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]')
  );
  await settleAppFreshness(page, '/marketplace');
  tracePhase(context, 'marketplace-freshness-settled-before-click');
  indexLifecycle.snapshotAtFork();
  await fork.click();
  await page.waitForURL(
    (url) =>
      url.origin === APP_ORIGIN && url.pathname === '/builder' && !!url.searchParams.get('id'),
    {
      timeout: NAVIGATION_TIMEOUT_MS,
    }
  );
  indexLifecycle.markStage('BUILDER');
  const forkId = new URL(page.url()).searchParams.get('id');
  assert.ok(forkId, 'Marketplace Fork must navigate with a persisted Builder ID');
  assert.match(forkId, /^[0-9a-f-]{36}$/i, 'Marketplace Fork must create a fresh app-owned UUID');
  assert.notEqual(
    forkId,
    marketplaceScenario.id,
    'Marketplace Fork must not reuse the published Scenario ID'
  );
  assert.equal(
    page.url(),
    `${APP_ORIGIN}/builder?id=${forkId}`,
    'Marketplace Fork must use the exact Builder URL'
  );

  const persisted = await page.evaluate(
    ({ id, sourceId, entryId }) => {
      const scenarioRaw = localStorage.getItem(`cynario_scenario_${id}`);
      const originRaw = localStorage.getItem(`cynario_scenario_origin_${id}`);
      const index = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
      return {
        scenario: scenarioRaw ? JSON.parse(scenarioRaw) : null,
        origin: originRaw ? JSON.parse(originRaw) : null,
        index,
        expectedOrigin: { sourceId, entryId },
      };
    },
    { id: forkId, sourceId: SOURCE_ID, entryId: ENTRY_ID }
  );
  assert.ok(persisted.scenario, 'Marketplace Fork must persist the fresh Scenario');
  assert.equal(persisted.scenario.id, forkId);
  assert.equal(persisted.scenario.meta?.title, marketplaceScenario.meta.title);
  assert.deepEqual(
    persisted.origin && {
      sourceId: persisted.origin.sourceId,
      entryId: persisted.origin.entryId,
      relationship: persisted.origin.relationship,
    },
    { sourceId: SOURCE_ID, entryId: ENTRY_ID, relationship: 'fork' }
  );
  assert.equal(
    persisted.index.includes(forkId),
    true,
    'Marketplace Fork must add the fresh ID to the library'
  );
  assert.equal(
    beforeIds.includes(forkId),
    false,
    'Marketplace Fork ID must be fresh for this action'
  );

  await assertUsableBuilder(
    page,
    'Marketplace Fork Builder',
    forkId,
    marketplaceScenario.meta.title
  );
  await proveNonDestructiveBuilderInteraction(page, 'Marketplace Fork Builder');
  await settleAppFreshness(page, '/builder');
  tracePhase(context, 'marketplace-builder-freshness-settled-before-teardown');
}

async function presenterWorkspaceGeometry(page: Page) {
  return page.evaluate(() => {
    const controls = document.querySelector<HTMLElement>(
      'section[aria-label="Presenter controls"]'
    );
    const preview = document.querySelector<HTMLElement>('[data-presenter-preview-region]');
    const stack = controls?.parentElement;
    const aside = document.querySelector<HTMLElement>('.workspace-columns > aside');
    const main = document.querySelector<HTMLElement>('.workspace-main');
    const prose = preview?.querySelector<HTMLElement>(
      '[data-presenter-display-surface="current-slide"] p'
    );
    if (!controls || !preview || !stack || !aside || !main || !prose)
      throw new Error('DENSITY_REQUIRED_SURFACE_MISSING');
    const controlBox = controls.getBoundingClientRect();
    const previewBox = preview.getBoundingClientRect();
    const style = getComputedStyle(preview);
    const buttons = [...controls.querySelectorAll('button')];
    return {
      followsControls: !!(
        controls.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
      controlsTop: controlBox.top,
      controlsBottom: controlBox.bottom,
      previewTop: previewBox.top,
      previewBottom: previewBox.bottom,
      previewHeight: previewBox.height,
      gap: previewBox.top - controlBox.bottom,
      padding: parseFloat(getComputedStyle(controls).paddingTop),
      bodyFont: parseFloat(getComputedStyle(prose).fontSize),
      rootFont: parseFloat(getComputedStyle(document.documentElement).fontSize),
      buttonTargets:
        buttons.length > 0 &&
        buttons.every((button) => {
          const box = button.getBoundingClientRect();
          return box.width >= 44 && box.height >= 44;
        }),
      scrollHeight: preview.scrollHeight,
      clientHeight: preview.clientHeight,
      scrollTop: preview.scrollTop,
      mainScrollTop: main.scrollTop,
      pageScrollTop: window.scrollY,
      maxHeight: style.maxHeight,
      overflowY: style.overflowY,
      focused: document.activeElement === preview,
      focusOutline: parseFloat(style.outlineWidth),
      asideBelow: aside.getBoundingClientRect().top >= stack.getBoundingClientRect().bottom - 2,
      documentOverflow: (document.scrollingElement?.scrollHeight ?? 0) > window.innerHeight,
      viewportHeight: window.innerHeight,
    };
  });
}

async function tabIntoPresenterPreview(page: Page): Promise<void> {
  const controls = page.getByRole('region', { name: 'Presenter controls', exact: true });
  await controls.locator('button:not([disabled])').last().focus();
  await page.keyboard.press('Tab');
  assert.ok((await presenterWorkspaceGeometry(page)).focused, 'DENSITY_TAB_MUST_ENTER_PREVIEW');
}

async function provePresenterNormalFlow(page: Page): Promise<void> {
  await tabIntoPresenterPreview(page);
  const before = await presenterWorkspaceGeometry(page);
  assert.ok(before.followsControls && before.gap >= 0, 'DENSITY_NORMAL_ORDER');
  assert.ok(before.asideBelow, 'DENSITY_NORMAL_SINGLE_COLUMN');
  assert.ok(before.buttonTargets, 'DENSITY_NORMAL_BUTTON_TARGETS_44_BY_44');
  assert.equal(before.maxHeight, 'none', 'DENSITY_NORMAL_CAP_RELEASED');
  assert.ok(
    before.scrollHeight <= before.clientHeight + 2,
    'DENSITY_NORMAL_NO_PREVIEW_SCROLL_TRAP'
  );
  assert.ok(before.documentOverflow, 'DENSITY_NORMAL_DOCUMENT_MUST_GROW');
  await page.keyboard.press('PageDown');
  await page.waitForFunction((previous) => window.scrollY > previous + 1, before.pageScrollTop, {
    timeout: 5000,
  });
  const after = await presenterWorkspaceGeometry(page);
  assert.ok(
    after.focused && after.scrollTop === before.scrollTop,
    'DENSITY_NORMAL_KEYBOARD_DOCUMENT_SCROLL'
  );
  await assertNoHorizontalOverflow(page, 'Presenter normal flow');
}

async function provePresenterWorkspaceDensity(page: Page): Promise<void> {
  const viewport = page.viewportSize();
  assert.ok(viewport, 'DENSITY_VIEWPORT_REQUIRED');
  const toggle = page.getByRole('button', { name: 'Compact workspace', exact: true });
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'DENSITY_COMPACT_DEFAULT');
  if (viewport.width === 1280) {
    assert.equal(viewport.height, 900, 'DENSITY_EXISTING_DESKTOP_CONTEXT');
    await tabIntoPresenterPreview(page);
    const compact = await presenterWorkspaceGeometry(page);
    assert.ok(
      compact.followsControls && Math.abs(compact.gap - 8) <= 1,
      'DENSITY_COMPACT_MEASURED_GAP'
    );
    assert.ok(Math.abs(compact.padding - 12) <= 1, 'DENSITY_COMPACT_MEASURED_PADDING');
    assert.ok(compact.buttonTargets && compact.bodyFont >= 14, 'DENSITY_READABLE_TARGETS');
    assert.ok(
      compact.controlsTop >= 0 && compact.controlsBottom <= compact.viewportHeight,
      'DENSITY_CONTROLS_REACHABLE'
    );
    assert.ok(
      compact.scrollHeight > compact.clientHeight + 2,
      'DENSITY_AUTHORED_PROSE_MUST_OVERFLOW'
    );
    assert.ok(
      compact.previewHeight <= Math.max(12 * compact.rootFont, compact.viewportHeight * 0.42) + 2,
      'DENSITY_COMPACT_PREVIEW_CAP'
    );
    assert.ok(
      compact.previewTop >= 0 &&
        compact.previewBottom <= compact.viewportHeight + 2 &&
        compact.focusOutline > 0,
      'DENSITY_FOCUS_VISIBLE'
    );
    await page.keyboard.press('PageDown');
    await page.waitForFunction(
      (previous) =>
        (document.querySelector<HTMLElement>('[data-presenter-preview-region]')?.scrollTop ?? 0) >
        previous + 1,
      compact.scrollTop,
      { timeout: 5000 }
    );
    const scrolled = await presenterWorkspaceGeometry(page);
    assert.ok(scrolled.focused, 'DENSITY_PAGEDOWN_RETAINS_FOCUS');
    assert.ok(
      Math.abs(scrolled.mainScrollTop - compact.mainScrollTop) <= 1 &&
        Math.abs(scrolled.pageScrollTop - compact.pageScrollTop) <= 1,
      'DENSITY_PAGEDOWN_SCROLLS_PREVIEW_ONLY'
    );
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
    const comfortable = await presenterWorkspaceGeometry(page);
    assert.ok(
      Math.abs(comfortable.padding - 20) <= 1 && Math.abs(comfortable.gap - 16) <= 1,
      'DENSITY_COMFORTABLE_MEASURED_SPACING'
    );
    assert.ok(
      comfortable.buttonTargets && comfortable.bodyFont === compact.bodyFont,
      'DENSITY_NO_TYPE_OR_TARGET_SHRINK'
    );
    assert.ok(
      comfortable.scrollHeight > comfortable.clientHeight + 2,
      'DENSITY_COMFORTABLE_AUTHORED_OVERFLOW'
    );
    assert.ok(
      comfortable.previewHeight > compact.previewHeight &&
        comfortable.previewHeight <=
          Math.max(12 * comfortable.rootFont, comfortable.viewportHeight * 0.52) + 2,
      'DENSITY_COMFORTABLE_PREVIEW_CAP'
    );
    await toggle.click();
    try {
      await page.setViewportSize({ width: 1280, height: 600 });
      await provePresenterNormalFlow(page);
    } finally {
      await page.setViewportSize(viewport);
    }
  } else {
    assert.ok(viewport.width === 390 && viewport.height === 844, 'DENSITY_EXISTING_NARROW_CONTEXT');
    await provePresenterNormalFlow(page);
  }
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'DENSITY_COMPACT_RESTORED');
  console.log('[ok] Presenter authored-overflow density and keyboard checks');
}

async function provePresenterSectionCopies(page: Page, participant: Page): Promise<void> {
  const context = page.context();
  sectionCopyProofContexts.add(context);
  const browser = context.browser();
  if (browser) sectionCopyProofBrowsers.add(browser);
  const diagnostic: CopyDiagnosticState = {
    viewport: copyViewports.get(context) ?? 'UNSET',
    section: 'NONE',
    phase: 'ENTER',
    substage: 'NONE',
    firstFailure: null,
    firstDiagnostic: null,
    browserMask: 0,
  };
  copyStates.set(context, diagnostic);
  if (browser) copyBrowserStates.set(browser, diagnostic);
  try {
    const supportDocuments = presenterScenario.facilitation?.supportDocuments;
    if (!Array.isArray(supportDocuments)) throw new Error('COPY_SUPPORT_DOCUMENTS_REQUIRED');
    const progress = page.locator('[data-slide-progress]');
    // Exactly ten additional native navigation commands; each waits for both confirmed surfaces.
    for (let round = 0; round < 5; round++) {
      for (const step of [
        {
          control: 'Previous slide',
          progress: /^\s*Slide 1 of 2\s*$/,
          heading: 'Current beacon picture',
          ready: 'Next slide',
        },
        {
          control: 'Next slide',
          progress: /^\s*Slide 2 of 2\s*$/,
          heading: 'Next beacon update',
          ready: 'Previous slide',
        },
      ]) {
        copyPhase(
          context,
          step.control === 'Previous slide' ? 'NAV_PREVIOUS_CLICK' : 'NAV_NEXT_CLICK'
        );
        await page.getByRole('button', { name: step.control, exact: true }).click();
        copyPhase(
          context,
          step.control === 'Previous slide' ? 'NAV_PREVIOUS_PROGRESS' : 'NAV_NEXT_PROGRESS'
        );
        await progress
          .filter({ hasText: step.progress })
          .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(
          context,
          step.control === 'Previous slide' ? 'NAV_PREVIOUS_PARTICIPANT' : 'NAV_NEXT_PARTICIPANT'
        );
        await participant
          .frameLocator('iframe[title="Slide deck"]')
          .getByRole('heading', { name: step.heading, exact: true })
          .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(
          context,
          step.control === 'Previous slide' ? 'NAV_PREVIOUS_READY' : 'NAV_NEXT_READY'
        );
        await page.waitForFunction(
          (label) =>
            [...document.querySelectorAll<HTMLButtonElement>('button')].some(
              (button) => button.textContent?.trim() === label && !button.disabled
            ),
          step.ready,
          { timeout: NAVIGATION_TIMEOUT_MS }
        );
      }
    }
    copyPhase(context, 'HISTORY');
    assert.equal(
      await page.locator('[data-presenter-event-history] li').count(),
      10,
      'COPY_WORKSPACE_REMAINS_LATEST_TEN'
    );
    copyPhase(context, 'REFERENCES');
    assert.equal(
      await page.locator('[data-world-documents]').getAttribute('open'),
      null,
      'COPY_REFERENCES_REMAIN_COLLAPSED'
    );
    copyPhase(context, 'GUIDANCE');
    assert.equal(
      await page.locator('[data-current-scene-guidance]').getAttribute('open'),
      null,
      'COPY_GUIDANCE_REMAINS_COLLAPSED'
    );

    // Only this synthetic Presenter page gets a denial stub. It never captures clipboard text.
    copyPhase(context, 'CLIPBOARD_STUB');
    const restoreClipboard = await page.evaluateHandle(() => {
      const clipboard = navigator.clipboard;
      if (!clipboard) throw new Error('COPY_CLIPBOARD_API_REQUIRED');
      const original = Object.getOwnPropertyDescriptor(clipboard, 'writeText');
      Object.defineProperty(clipboard, 'writeText', {
        configurable: true,
        value: () =>
          Promise.reject(new DOMException('Synthetic clipboard denial', 'NotAllowedError')),
      });
      return () => {
        if (original) Object.defineProperty(clipboard, 'writeText', original);
        else if (!Reflect.deleteProperty(clipboard, 'writeText'))
          throw new Error('COPY_CLIPBOARD_RESTORE_FAILED');
      };
    });
    const handles: { unchanged: Awaited<ReturnType<Page['evaluateHandle']>> | null } = {
      unchanged: null,
    };
    const executeSectionCopies = async (): Promise<void> => {
      // Keep synthetic persisted values inside the browser closure; return only equality booleans.
      copyPhase(context, 'BASELINE');
      const unchanged = await page.evaluateHandle(() => {
        const keys = Array.from({ length: localStorage.length }, (_, index) =>
          localStorage.key(index)
        )
          .filter((key): key is string => key !== null)
          .sort();
        const values = keys.map((key) => localStorage.getItem(key));
        return () =>
          localStorage.length === keys.length &&
          keys.every((key, index) => localStorage.getItem(key) === values[index]);
      });
      handles.unchanged = unchanged;
      for (const kind of ['world-reference', 'confirmed-events'] as const) {
        copySection(context, kind);
        copyPhase(context, 'OPEN');
        const label = kind === 'world-reference' ? 'Copy World Reference' : 'Copy Confirmed Events';
        const trigger = page.getByRole('button', { name: label, exact: true });
        await trigger.click();
        let dialog = page.locator('[data-presenter-section-copy]');
        await dialog.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'TITLE');
        assert.equal(
          await dialog.getByRole('heading', { level: 2, name: label, exact: true }).count(),
          1,
          'COPY_EXACT_SECTION_TITLE'
        );
        copyPhase(context, 'UNPREPARED');
        assert.equal(
          await dialog.locator('[data-section-copy-disclosure]').count(),
          0,
          'COPY_OPEN_DOES_NOT_PREPARE'
        );
        copyPhase(context, 'PREPARE');
        await dialog.getByRole('button', { name: 'Prepare locally', exact: true }).click();
        copyPhase(context, 'DISCLOSURE');
        await dialog
          .locator('[data-section-copy-disclosure]')
          .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'CONSENT_REQUIRED');
        assert.ok(
          await dialog.getByRole('button', { name: label, exact: true }).isDisabled(),
          'COPY_REQUIRES_EXPLICIT_CONSENT'
        );
        assert.ok(
          !(await dialog.locator('[data-section-copy-consent]').isChecked()),
          'COPY_CONSENT_NOT_PRESELECTED'
        );
        // Escape cancels prepared authority without invoking the clipboard.
        copyPhase(context, 'CANCEL');
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'CANCEL_FOCUS');
        assert.ok(
          await trigger.evaluate((element) => document.activeElement === element),
          'COPY_CANCEL_RESTORES_TRIGGER'
        );
        copyPhase(context, 'REOPEN');
        await trigger.click();
        dialog = page.locator('[data-presenter-section-copy]');
        await dialog.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'UNPREPARED');
        assert.equal(
          await dialog.locator('[data-section-copy-disclosure]').count(),
          0,
          'COPY_CANCEL_DISCARDS_PREPARED_AUTHORITY'
        );
        copyPhase(context, 'PREPARE');
        await dialog.getByRole('button', { name: 'Prepare locally', exact: true }).click();
        copyPhase(context, 'DISCLOSURE');
        await dialog
          .locator('[data-section-copy-disclosure]')
          .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'CONSENT');
        await dialog.locator('[data-section-copy-consent]').check();
        copyPhase(context, 'COPY');
        await dialog.getByRole('button', { name: label, exact: true }).click();
        copyPhase(context, 'FALLBACK');
        const fallback = dialog.locator('[data-section-copy-fallback]');
        await fallback.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'COMPARE');
        const proof: PresenterSectionProofResult = await page.evaluate<
          PresenterSectionProofResult,
          PresenterSectionProofInput
        >(
          ({ kind, scenarioId, documents, guidance }) => {
            let substage: CopyCompareSubstage = 'FALLBACK_DOM';
            try {
              const panel = document.querySelector<HTMLElement>('[data-presenter-section-copy]');
              const textarea = panel?.querySelector<HTMLTextAreaElement>(
                'textarea[aria-label="Exact authorized section payload"]'
              );
              if (!panel || !textarea) throw new Error('COPY_FALLBACK_REQUIRED');
              substage = 'ENVELOPE_PARSE';
              const envelope = JSON.parse(textarea.value);
              substage = 'ENVELOPE_SHAPE';
              if (
                envelope.format !== 'cynario-presenter-section/1' ||
                envelope.purpose !== kind ||
                !Array.isArray(envelope.members) ||
                envelope.members.length !== 1 ||
                envelope.members[0]?.path !== 'section.json'
              )
                throw new Error('COPY_SECTION_ENVELOPE_INVALID');
              substage = 'MEMBER_PARSE';
              const section = JSON.parse(envelope.members[0].text);
              substage = 'POINTER_READ';
              const pointerRaw = localStorage.getItem(
                'cynario_presentation_current_' + encodeURIComponent(scenarioId)
              );
              if (!pointerRaw) throw new Error('COPY_SYNTHETIC_POINTER_MISSING');
              substage = 'POINTER_PARSE';
              const pointer = JSON.parse(pointerRaw);
              substage = 'EVENTS_READ';
              const raw = localStorage.getItem(
                'cynario_presentation_events_run_' +
                  encodeURIComponent(scenarioId) +
                  '::' +
                  encodeURIComponent(pointer.runId)
              );
              if (!raw) throw new Error('COPY_SYNTHETIC_EVENTS_MISSING');
              substage = 'EVENTS_PARSE';
              const log = JSON.parse(raw) as {
                events: Array<{
                  seq: number;
                  type: string;
                  occurredAt: string;
                  data: {
                    sceneId: string;
                    outputs?: unknown[];
                    position?: { horizontal: number; vertical: number };
                  };
                }>;
                incomplete: unknown;
              };
              substage = 'COMMON_CHECKS';
              const countsText =
                panel
                  .querySelector('[data-section-copy-counts]')
                  ?.textContent?.replace(/\s+/g, ' ')
                  .trim() ?? '';
              const valuesEqual = (actual: unknown, expected: unknown): boolean => {
                if (actual === expected) return true;
                if (
                  !actual ||
                  !expected ||
                  typeof actual !== 'object' ||
                  typeof expected !== 'object'
                )
                  return false;
                if (Array.isArray(actual) || Array.isArray(expected)) {
                  if (
                    !Array.isArray(actual) ||
                    !Array.isArray(expected) ||
                    actual.length !== expected.length
                  )
                    return false;
                  for (let index = 0; index < actual.length; index++) {
                    if (!valuesEqual(actual[index], expected[index])) return false;
                  }
                  return true;
                }
                const a = actual as Record<string, unknown>;
                const b = expected as Record<string, unknown>;
                const keys = Object.keys(a).sort();
                return (
                  JSON.stringify(keys) === JSON.stringify(Object.keys(b).sort()) &&
                  keys.every((key) => valuesEqual(a[key], b[key]))
                );
              };
              const entries = [...panel.querySelectorAll('dt')];
              const bytesValue = entries
                .find((item) => item.textContent?.trim() === 'Transfer bytes')
                ?.nextElementSibling?.textContent?.trim();
              const common =
                textarea.readOnly &&
                section.format === 'cynario-presenter-section/1' &&
                section.purpose === kind &&
                section.source?.scenarioId === scenarioId &&
                section.runId === pointer.runId &&
                Number(bytesValue) === new TextEncoder().encode(textarea.value).byteLength &&
                !textarea.value.includes(
                  'Fictional presenter note: ask for a timestamp before advancing.'
                ) &&
                !textarea.value.includes('The fictional continuity beacon has been verified.') &&
                !('scenario' in section) &&
                !('nodes' in section) &&
                !('edges' in section);
              if (kind === 'world-reference') {
                substage = 'WORLD_COMPARE';
                return {
                  valid:
                    common &&
                    valuesEqual(section.documents, documents) &&
                    valuesEqual(section.currentSceneGuidance, guidance) &&
                    valuesEqual(section.counts, {
                      documents: documents.length,
                      events: 0,
                      sceneGuidance: true,
                    }) &&
                    countsText ===
                      `${documents.length} documents, 0 recorded events, Current Scene guidance: included` &&
                    section.boundary?.includes('may contain future events') &&
                    section.boundary?.includes('Not evidence of participant knowledge'),
                  count: documents.length,
                  substage: common === true ? substage : 'COMMON_CHECKS',
                };
              }
              substage = 'EVENTS_PROJECT';
              const expectedEvents = log.events.map((event) => ({
                sequence: event.seq,
                type: event.type,
                occurredAt: event.occurredAt,
                sceneId: event.data.sceneId,
                titleFromCurrentAuthoredScenario: guidance.titleFromCurrentAuthoredScenario,
                ...(event.type === 'decision.shown'
                  ? { displayedOptionCount: event.data.outputs?.length }
                  : {}),
                ...(event.type === 'slide.shown'
                  ? {
                      position: {
                        horizontal: event.data.position!.horizontal + 1,
                        vertical: event.data.position!.vertical + 1,
                      },
                      positionBasis: 'one-based',
                    }
                  : {}),
              }));
              substage = 'EVENTS_COMPARE';
              return {
                valid:
                  common &&
                  log.events.length > 10 &&
                  valuesEqual(section.events, expectedEvents) &&
                  valuesEqual(section.counts, {
                    documents: 0,
                    events: log.events.length,
                    sceneGuidance: false,
                  }) &&
                  countsText ===
                    `0 documents, ${log.events.length} recorded events, Current Scene guidance: absent` &&
                  section.historyIncomplete === false &&
                  section.durableIncompleteMarker === log.incomplete &&
                  section.presenterIncompleteWarning === false &&
                  section.boundary?.includes(
                    'not a complete session transcript or historical prose'
                  ) &&
                  section.boundary?.includes('Titles resolve from the current authored Scenario') &&
                  !('documents' in section) &&
                  !('currentSceneGuidance' in section),
                count: log.events.length,
                substage: common === true ? substage : 'COMMON_CHECKS',
              };
            } catch {
              // Never send parse errors or enclosed values across the browser boundary.
              return { valid: false, count: 0, substage };
            }
          },
          {
            kind,
            scenarioId: presenterScenario.id,
            documents: supportDocuments.map(({ title, content }) => ({
              title,
              content,
            })),
            guidance: {
              sceneId: presenterScenario.nodes[0].id,
              titleFromCurrentAuthoredScenario: presenterScenario.nodes[0].data.title,
              perspective: presenterScenario.nodes[0].data.perspectiveContext,
              guidance: presenterScenario.nodes[0].data.aiGuidance,
            },
          }
        );
        copyComparison(context, proof.substage);
        assert.equal(proof.valid, true, 'COPY_FULL_SYNTHETIC_SECTION_MISMATCH');
        copyPhase(context, 'COUNT');
        assert.ok(
          Number.isInteger(proof.count) && proof.count >= 0 && proof.count <= 2000,
          'COPY_BOUNDED_COUNT'
        );
        copyPhase(context, 'SELECT');
        await fallback.getByRole('button', { name: 'Select all', exact: true }).click();
        assert.ok(
          await fallback.locator('textarea').evaluate((element) => {
            const area = element as HTMLTextAreaElement;
            return (
              document.activeElement === area &&
              area.selectionStart === 0 &&
              area.selectionEnd === area.value.length
            );
          }),
          'COPY_MANUAL_SELECT_ALL_FOCUS'
        );
        copyPhase(context, 'ACK');
        await fallback.getByRole('button', { name: 'I copied', exact: true }).click();
        await fallback.waitFor({ state: 'hidden', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'NO_FALSE_SUCCESS');
        assert.equal(
          await dialog.getByText(/^Section copied\./).count(),
          0,
          'COPY_DENIAL_IS_NOT_SYSTEM_CLIPBOARD_SUCCESS'
        );
        copyPhase(context, 'CLOSE');
        await dialog.getByRole('button', { name: 'Close section copy', exact: true }).click();
        await dialog.waitFor({ state: 'hidden', timeout: NAVIGATION_TIMEOUT_MS });
        copyPhase(context, 'CLOSE_FOCUS');
        assert.ok(
          await trigger.evaluate((element) => document.activeElement === element),
          'COPY_CLOSE_RESTORES_TRIGGER'
        );
        copyPhase(context, 'PERSISTENCE');
        assert.ok(
          await unchanged.evaluate((check) => (check as () => boolean)()),
          'COPY_MUST_NOT_MUTATE_RUN_OR_LINEAGE'
        );
        copyPhase(context, 'PARTICIPANT');
        assert.equal(
          await participant.locator('iframe[title="Slide deck"]').count(),
          1,
          'COPY_SINGLE_PARTICIPANT_FRAME'
        );
        const participantDeck = participant.frameLocator('iframe[title="Slide deck"]');
        const currentSurfaces = participantDeck.locator('.reveal .slides section.present');
        const expectedHeading = currentSurfaces.getByRole('heading', {
          name: 'Next beacon update',
          exact: true,
        });
        await expectedHeading.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
        assert.equal(await currentSurfaces.count(), 1, 'COPY_SINGLE_CURRENT_PARTICIPANT_SURFACE');
        assert.equal(
          await participantDeck.locator('.reveal .slides section:visible').count(),
          1,
          'COPY_SINGLE_VISIBLE_PARTICIPANT_SURFACE'
        );
        assert.ok(await expectedHeading.isVisible(), 'COPY_MUST_NOT_MOVE_PARTICIPANT');
        console.log('[ok] Presenter section manual fallback: ' + kind + ' count=' + proof.count);
      }
    };
    let primaryFailure: Error | null = null;
    try {
      await executeSectionCopies();
    } catch {
      primaryFailure = copyError(diagnostic, 'COPY_SECTION_PROOF_FAILED');
    }
    let cleanupFailed = false;
    copyPhase(context, 'RESTORE');
    try {
      await restoreClipboard.evaluate((restore) => restore());
    } catch {
      freezeCopyFailure(diagnostic);
      cleanupFailed = true;
    }
    copyPhase(context, 'DISPOSE_CLIPBOARD');
    try {
      await restoreClipboard.dispose();
    } catch {
      freezeCopyFailure(diagnostic);
      cleanupFailed = true;
    }
    copyPhase(context, 'DISPOSE_BASELINE');
    try {
      await handles.unchanged?.dispose();
    } catch {
      freezeCopyFailure(diagnostic);
      cleanupFailed = true;
    }
    if (primaryFailure) {
      if (cleanupFailed) console.error('COPY_SECTION_CLEANUP_FAILED_PRIMARY_RETAINED');
      throw primaryFailure;
    }
    if (cleanupFailed) throw copyError(diagnostic, 'COPY_SECTION_CLEANUP_FAILED');
  } catch {
    // Includes locator/evaluate failures and clipboard restoration/disposal failures.
    throw copyError(diagnostic, 'COPY_SECTION_PROOF_FAILED');
  }
}

async function presenterParticipantCase(
  page: Page,
  context: BrowserContext,
  productionHeaders: Record<string, string>,
  oracle: Awaited<ReturnType<typeof installCspCaseOracle>>
): Promise<void> {
  let unrelatedOutboundAttempts = 0;
  await context.route('**/*', async (route) => {
    try {
      const url = new URL(route.request().url());
      if ((url.protocol === 'https:' || url.protocol === 'http:') && url.origin !== APP_ORIGIN) {
        unrelatedOutboundAttempts += 1;
        await route.abort('blockedbyclient');
        return;
      }
      await route.fallback();
    } catch (error) {
      if (sectionCopyProofContexts.has(context)) {
        copyPhase(context, 'ROUTE');
        throw copyError(copyStates.get(context), 'COPY_ROUTE_FAILED');
      }
      throw error;
    }
  });
  await seedPresenterScenarioAndTrace(context);
  const response = await page.goto(
    `${APP_ORIGIN}/presenter?id=${encodeURIComponent(presenterScenario.id)}`,
    {
      waitUntil: 'networkidle',
      timeout: NAVIGATION_TIMEOUT_MS,
    }
  );
  await assertDocumentSecurityHeaders(response, productionHeaders, 'Presenter');
  await page
    .getByRole('heading', { level: 1, name: presenterScenario.meta.title, exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  await assertNoHorizontalOverflow(page, 'Presenter');
  await page.evaluate((traceKey) => sessionStorage.removeItem(traceKey), PRESENTER_TRACE_KEY);

  const { participant, participantResponse } = await oracle.openParticipant(page, () =>
    page
      .getByRole('button', { name: 'Start presentation and open participant', exact: true })
      .click()
  );
  await participant.waitForLoadState('networkidle', { timeout: NAVIGATION_TIMEOUT_MS });
  await assertDocumentSecurityHeaders(participantResponse, productionHeaders, 'Participant');

  await page
    .getByText('Participant: connected', { exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  await page
    .getByRole('heading', {
      level: 2,
      name: presenterScenario.nodes[0].data.title,
      exact: true,
    })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  await participant
    .getByText(presenterScenario.nodes[0].data.title, { exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });

  await Promise.all([
    page.waitForFunction(
      (traceKey) => {
        const raw = sessionStorage.getItem(traceKey);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return (
          Array.isArray(parsed) &&
          parsed.some(
            (entry) =>
              entry && typeof entry === 'object' && (entry as { type?: unknown }).type === 'READY'
          ) &&
          parsed.some(
            (entry) =>
              entry &&
              typeof entry === 'object' &&
              (entry as { type?: unknown }).type === 'SNAPSHOT'
          )
        );
      },
      PRESENTER_TRACE_KEY,
      { timeout: NAVIGATION_TIMEOUT_MS }
    ),
    participant.waitForFunction(
      (traceKey) => {
        const raw = sessionStorage.getItem(traceKey);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return (
          Array.isArray(parsed) &&
          parsed.some(
            (entry) =>
              entry && typeof entry === 'object' && (entry as { type?: unknown }).type === 'CLAIM'
          )
        );
      },
      PRESENTER_TRACE_KEY,
      { timeout: NAVIGATION_TIMEOUT_MS }
    ),
  ]);
  const [presenterProtocolTrace, participantProtocolTrace] = await Promise.all([
    presenterTrace(page),
    presenterTrace(participant),
  ]);
  const handshake = [...presenterProtocolTrace, ...participantProtocolTrace].sort(
    (left, right) => left.order - right.order
  );
  assert.deepEqual(
    handshake.map((entry) => entry.type),
    ['READY', 'CLAIM', 'SNAPSHOT'],
    `Presenter handshake must be the minimal READY→CLAIM→SNAPSHOT delivery sequence: ${JSON.stringify(handshake)}`
  );

  const [presenterBinding, participantBinding] = await Promise.all([
    page.evaluate(() => {
      const raw = sessionStorage.getItem('cynario_presenter_reload_binding');
      if (!raw) return null;
      const value = JSON.parse(raw) as Record<string, unknown>;
      return {
        scenarioId: typeof value.scenarioId === 'string' ? value.scenarioId : null,
        runId: typeof value.runId === 'string' ? value.runId : null,
        sessionNonce: typeof value.sessionNonce === 'string' ? value.sessionNonce : null,
      };
    }),
    participant.evaluate(() => {
      const raw = sessionStorage.getItem('cynario_participant_reload_binding');
      if (!raw) return null;
      const value = JSON.parse(raw) as Record<string, unknown>;
      return {
        scenarioId: typeof value.scenarioId === 'string' ? value.scenarioId : null,
        runId: typeof value.runId === 'string' ? value.runId : null,
        sessionNonce: typeof value.sessionNonce === 'string' ? value.sessionNonce : null,
      };
    }),
  ]);
  assert.ok(presenterBinding, 'Presenter reload binding must exist after launch');
  assert.deepEqual(
    participantBinding,
    presenterBinding,
    'Presenter and participant must retain the exact same Scenario, run, and nonce binding'
  );
  assert.equal(presenterBinding.scenarioId, presenterScenario.id);
  assert.match(presenterBinding.runId ?? '', /^[0-9a-f-]{36}$/i);
  assert.match(presenterBinding.sessionNonce ?? '', /^[0-9a-f-]{36}$/i);
  for (const entry of handshake) {
    assert.deepEqual(
      {
        scenarioId: entry.scenarioId,
        runId: entry.runId,
        sessionNonce: entry.sessionNonce,
      },
      presenterBinding,
      `${entry.type} must carry the exact production Presenter binding`
    );
    assert.equal(entry.origin, APP_ORIGIN, `${entry.type} must be delivered from the same origin`);
  }
  assert.deepEqual(
    handshake.map((entry) => ({ receiver: entry.receiver, path: entry.receiverPath })),
    [
      { receiver: 'presenter', path: '/presenter' },
      { receiver: 'participant', path: '/presenter/participant' },
      { receiver: 'presenter', path: '/presenter' },
    ],
    'READY, CLAIM, and SNAPSHOT must reach the expected production documents'
  );
  assert.deepEqual(
    handshake.map((entry) => entry.sourceWindowName),
    [PARTICIPANT_WINDOW_NAME, '', PARTICIPANT_WINDOW_NAME],
    'Runtime delivery must retain the stable named participant and presenter source identities'
  );
  assert.deepEqual(
    handshake.map((entry) => entry.sourceIsOpener),
    [null, true, null],
    'Participant must receive CLAIM from its actual opener'
  );
  const snapshotTrace = handshake[2];
  assert.equal(snapshotTrace.confirmedCommandId, 0, 'Initial SNAPSHOT must confirm command zero');
  assert.ok(
    Number.isSafeInteger(snapshotTrace.facilitatedRevision) &&
      (snapshotTrace.facilitatedRevision ?? -1) >= 0,
    `Initial SNAPSHOT must expose a non-negative facilitated revision: ${JSON.stringify(snapshotTrace)}`
  );
  console.log(
    '[protocol] production runtime proved same-origin READY→CLAIM→SNAPSHOT delivery and source/opener identity; exact targetOrigin arguments are proven by focused controller tests'
  );

  const participantWindowProof = await participant.evaluate(() => ({
    name: window.name,
    hasOpener: window.opener !== null,
    openerOrigin: window.opener?.location.origin ?? null,
  }));
  assert.deepEqual(participantWindowProof, {
    name: PARTICIPANT_WINDOW_NAME,
    hasOpener: true,
    openerOrigin: APP_ORIGIN,
  });
  const stableProxyProof = await page.evaluate((windowName) => {
    const first = window.open('', windowName);
    const second = window.open('', windowName);
    return {
      available: first !== null && second !== null,
      sameProxy: first === second,
      closed: first?.closed ?? true,
    };
  }, PARTICIPANT_WINDOW_NAME);
  assert.deepEqual(stableProxyProof, { available: true, sameProxy: true, closed: false });
  assert.equal(
    context.pages().filter((candidate) => !candidate.isClosed()).length,
    2,
    'Stable named participant WindowProxy must not create a second participant writer'
  );

  const slideFrameLocator = participant.locator('iframe[title="Slide deck"]');
  await slideFrameLocator.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  const sandboxTokens = ((await slideFrameLocator.getAttribute('sandbox')) ?? '')
    .split(/\s+/)
    .filter(Boolean);
  assert.deepEqual(sandboxTokens, ['allow-scripts']);
  assert.equal(
    await page.locator('iframe[sandbox~="allow-scripts"]').count(),
    0,
    'Presenter must not duplicate a participant-style Reveal frame'
  );
  const slidesCollection = page.getByRole('region', { name: 'Slides', exact: true });
  await slidesCollection.locator('[data-view="list"]').waitFor({
    state: 'visible',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  const slideList = slidesCollection.getByRole('button', { name: 'Slide list', exact: true });
  const slideGrid = slidesCollection.getByRole('button', { name: 'Slide grid', exact: true });
  assert.equal(await slideList.getAttribute('aria-pressed'), 'true');
  assert.equal(await slideGrid.getAttribute('aria-pressed'), 'false');
  assert.equal(
    await page.locator('iframe[data-slide-thumbnail]').count(),
    0,
    'Default Presenter List must not mount thumbnail iframes'
  );
  await slideGrid.click();
  await slidesCollection.locator('[data-view="grid"]').waitFor({
    state: 'visible',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  assert.equal(await slideGrid.getAttribute('aria-pressed'), 'true');
  assert.equal(await slideList.getAttribute('aria-pressed'), 'false');
  await page.waitForFunction(
    () => document.querySelectorAll('iframe[data-slide-thumbnail]').length === 2,
    undefined,
    { timeout: NAVIGATION_TIMEOUT_MS }
  );
  const thumbnailFrames = page.locator('iframe[data-slide-thumbnail]');
  assert.equal(await thumbnailFrames.count(), 2, 'Presenter must render two static thumbnails');
  const thumbnailTexts: string[] = [];
  for (let index = 0; index < 2; index += 1) {
    const thumbnail = thumbnailFrames.nth(index);
    assert.equal(await thumbnail.getAttribute('sandbox'), '');
    const thumbnailDocument = thumbnail.contentFrame();
    thumbnailTexts.push(await thumbnailDocument.locator('body').innerText());
    assert.equal(
      await thumbnailDocument
        .locator('img, picture, video, audio, iframe, object, embed, svg')
        .count(),
      0,
      'Static Presenter thumbnails must remain media-free'
    );
  }
  const presenterSlidesText = await page.locator('body').innerText();
  assert.ok(presenterSlidesText.includes('Slide 1 of 2'));
  assert.ok(presenterSlidesText.includes('Current beacon picture'));
  assert.ok(presenterSlidesText.includes('Next beacon update'));
  assert.ok(presenterSlidesText.includes('Compare the fictional timestamps.'));
  assert.ok(thumbnailTexts.some((text) => text.includes('[Image omitted]')));
  assert.ok(!thumbnailTexts.some((text) => text.includes('data:image')));
  const currentPreview = page.locator('[data-current-slide-preview]');
  assert.ok(
    (await currentPreview.innerText()).includes('[Image omitted]'),
    'Confirmed Current preview must honestly mark omitted participant media'
  );
  assert.equal(
    await page
      .locator(
        // The slide navigation bar's own icons are app chrome and never carry scenario content.
        'img, picture, video, audio, iframe:not([data-slide-thumbnail]), object, embed, canvas, svg:not([data-slides-navigation] svg), source, track'
      )
      .count(),
    0,
    'Presenter semantic previews must omit every media payload'
  );
  assert.ok(
    !(await currentPreview.innerHTML()).includes(PRESENTER_INLINE_RASTER),
    'Presenter Current preview must not retain inline raster bytes'
  );

  const opaqueFrames = participant.frames().filter((frame) => frame !== participant.mainFrame());
  assert.equal(
    opaqueFrames.length,
    1,
    'Participant must mount exactly one controlled Slides frame'
  );
  const opaqueFrame = opaqueFrames[0];
  assert.ok(opaqueFrame, 'Participant must mount one controlled Slides frame');
  await opaqueFrame
    .getByRole('heading', { name: 'Current beacon picture', exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  const participantImage = opaqueFrame.getByRole('img', { name: 'Fictional beacon', exact: true });
  await participantImage.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.equal(
    await participantImage.getAttribute('src'),
    PRESENTER_INLINE_RASTER,
    'Participant Player must retain authored safe inline media'
  );
  const opaqueBoundary = await opaqueFrame.evaluate(() => {
    const probe = (read: () => unknown): boolean => {
      try {
        read();
        return false;
      } catch {
        return true;
      }
    };
    return {
      parentDocumentBlocked: probe(() => window.parent.document.body),
      parentStorageBlocked: probe(() => window.parent.localStorage.length),
    };
  });
  assert.deepEqual(opaqueBoundary, {
    parentDocumentBlocked: true,
    parentStorageBlocked: true,
  });
  const revealRuntime = await opaqueFrame.evaluate(() => {
    const reveal = (
      window as typeof window & {
        Reveal?: {
          isReady(): boolean;
          getIndices(): { h?: number; v?: number; f?: number };
          getConfig(): Record<string, unknown>;
        };
      }
    ).Reveal;
    const root = document.querySelector<HTMLElement>('.reveal');
    const indices = reveal?.getIndices() ?? {};
    const config = reveal?.getConfig() ?? {};
    const resources = performance.getEntriesByType('resource').map((entry) => entry.name);
    return {
      defined: !!reveal,
      ready: reveal?.isReady() ?? false,
      readyClass: root?.classList.contains('ready') ?? false,
      presentSlides: document.querySelectorAll('.slides > section.present').length,
      indices,
      config: {
        controls: config.controls,
        keyboard: config.keyboard,
        touch: config.touch,
        fragments: config.fragments,
        postMessage: config.postMessage,
        postMessageEvents: config.postMessageEvents,
        transition: config.transition,
      },
      fontFamily: root ? getComputedStyle(root).fontFamily : '',
      fontResources: resources.filter((name) => /(?:data:font|\.woff2?(?:$|[?#]))/i.test(name)),
      networkResources: resources.filter((name) => /^https?:/i.test(name)),
    };
  });
  assert.equal(revealRuntime.defined, true);
  assert.equal(revealRuntime.ready, true);
  assert.equal(revealRuntime.readyClass, true);
  assert.equal(revealRuntime.presentSlides, 1);
  assert.equal(revealRuntime.indices.h, 0);
  assert.equal(revealRuntime.indices.v, 0);
  assert.ok(revealRuntime.indices.f === undefined || revealRuntime.indices.f === 0);
  assert.deepEqual(revealRuntime.config, {
    controls: false,
    keyboard: false,
    touch: false,
    fragments: false,
    postMessage: false,
    postMessageEvents: false,
    transition: 'zoom',
  });
  assert.match(revealRuntime.fontFamily, /system-ui/i);
  assert.deepEqual(revealRuntime.fontResources, []);
  assert.deepEqual(revealRuntime.networkResources, []);
  await opaqueFrame.evaluate(() => {
    window.parent.postMessage(
      { type: 'reveal-slidechanged', horizontal: 99, vertical: 99, forged: true },
      '*'
    );
  });
  await participant.waitForTimeout(150);
  const slideProgress = slidesCollection.locator('[data-slide-progress]');
  assert.equal(await slideProgress.count(), 1, 'Slides collection must expose one progress label');
  await slideProgress.filter({ hasText: /^\s*Slide 1 of 2\s*$/ }).waitFor({
    state: 'visible',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  assert.equal((await slideProgress.innerText()).trim(), 'Slide 1 of 2');

  await page.getByRole('button', { name: 'Next slide', exact: true }).click();
  assert.equal(await slideProgress.count(), 1, 'Slides collection must retain one progress label');
  await slideProgress.filter({ hasText: /^\s*Slide 2 of 2\s*$/ }).waitFor({
    state: 'visible',
    timeout: NAVIGATION_TIMEOUT_MS,
  });
  assert.equal((await slideProgress.innerText()).trim(), 'Slide 2 of 2');
  const nextOpaqueFrame = participant.frames().find((frame) => frame !== participant.mainFrame());
  assert.ok(nextOpaqueFrame, 'Participant must retain one controlled Slides frame');
  await nextOpaqueFrame
    .getByRole('heading', { name: 'Next beacon update', exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.equal(
    participant.frames().filter((frame) => frame !== participant.mainFrame()).length,
    1,
    'Controlled navigation must retain exactly one opaque participant frame'
  );
  console.log(
    '[security] production Slides proved exact opaque sandbox tokens, blocked parent DOM/storage, inert forged messages, semantic no-request previews, and target-only navigation'
  );

  const runProof = await page.evaluate((scenarioId) => {
    const pointerRaw = localStorage.getItem(
      `cynario_presentation_current_${encodeURIComponent(scenarioId)}`
    );
    const pointer = pointerRaw ? (JSON.parse(pointerRaw) as { runId?: unknown }) : null;
    const runId = typeof pointer?.runId === 'string' ? pointer.runId : null;
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)
    ).filter((key): key is string => key !== null);
    const encodedScenario = encodeURIComponent(scenarioId);
    return {
      runId,
      hasEventRun:
        runId !== null &&
        keys.includes(
          `cynario_presentation_events_run_${encodedScenario}::${encodeURIComponent(runId)}`
        ),
      hasFacilitatedRun:
        runId !== null &&
        keys.includes(
          `cynario_facilitated_play_run_${encodedScenario}::${encodeURIComponent(runId)}`
        ),
      hasTimer:
        runId !== null &&
        keys.includes(
          `cynario_presentation_timer_run_${encodedScenario}::${encodeURIComponent(runId)}`
        ),
      hasModeState:
        runId !== null &&
        keys.includes(
          `cynario_presentation_mode_state_run_${encodedScenario}::${encodeURIComponent(runId)}`
        ),
    };
  }, presenterScenario.id);
  assert.match(runProof.runId ?? '', /^[0-9a-f-]{36}$/i, 'Presenter must create a fresh local run');
  assert.equal(
    runProof.runId,
    presenterBinding.runId,
    'Persisted facilitated run must match the exact protocol binding'
  );
  assert.deepEqual(
    {
      hasRunId: runProof.runId !== null,
      hasEventRun: runProof.hasEventRun,
      hasFacilitatedRun: runProof.hasFacilitatedRun,
      hasTimer: runProof.hasTimer,
      hasModeState: runProof.hasModeState,
    },
    {
      hasRunId: true,
      hasEventRun: true,
      hasFacilitatedRun: true,
      hasTimer: true,
      hasModeState: true,
    },
    'Presenter must persist the fictional facilitated run and all required sidecars'
  );

  await provePresenterWorkspaceDensity(page);
  await provePresenterSectionCopies(page, participant);
  copyPhase(context, 'POST_OUTBOUND');
  assert.equal(unrelatedOutboundAttempts, 0, 'PRESENTER_UNRELATED_OUTBOUND_ATTEMPT');
  copyPhase(context, 'POST_PRESENTER_OVERFLOW');
  await assertNoHorizontalOverflow(page, 'Presenter');
  copyPhase(context, 'POST_PARTICIPANT_OVERFLOW');
  await assertNoHorizontalOverflow(participant, 'Participant');
}

async function directParticipantFailsClosedCase(
  page: Page,
  _context: BrowserContext,
  productionHeaders: Record<string, string>
): Promise<void> {
  const response = await page.goto(
    `${APP_ORIGIN}/presenter/participant?launch=1&ticket=11111111-1111-4111-8111-111111111111`,
    {
      waitUntil: 'networkidle',
      timeout: NAVIGATION_TIMEOUT_MS,
    }
  );
  await assertDocumentSecurityHeaders(response, productionHeaders, 'Direct participant');
  await page
    .getByRole('heading', { level: 1, name: 'Participant session unavailable', exact: true })
    .waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  const unavailableMessage =
    'This participant link is unavailable or expired. Ask the presenter to start again.';
  const unavailableAlert = page.getByRole('alert');
  await unavailableAlert.waitFor({ state: 'visible', timeout: NAVIGATION_TIMEOUT_MS });
  assert.equal((await unavailableAlert.innerText()).trim(), unavailableMessage);
  assert.equal(await page.evaluate(() => window.opener === null), true);
  await assertNoHorizontalOverflow(page, 'Direct participant fail-closed page');
}

async function provePresenterRoutesCannotBeFramed(
  browser: Browser,
  productionHeaders: Record<string, string>
): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const frameDiagnostics: string[] = [];
  const childResponses: Response[] = [];
  try {
    await installRoutes(context, productionHeaders);
    const page = await context.newPage();
    page.on('console', (message) => {
      if (
        message.type() === 'error' &&
        (message.text().includes('frame-ancestors') || message.text().includes('X-Frame-Options'))
      ) {
        frameDiagnostics.push(message.text());
      }
    });
    page.on('response', (response) => {
      const pathname = new URL(response.url()).pathname;
      if (
        response.request().resourceType() === 'document' &&
        (pathname === '/presenter' || pathname === '/presenter/participant')
      ) {
        childResponses.push(response);
      }
    });

    const response = await page.goto(`${APP_ORIGIN}/__csp_frame_probe`, {
      waitUntil: 'networkidle',
      timeout: NAVIGATION_TIMEOUT_MS,
    });
    await assertDocumentSecurityHeaders(response, productionHeaders, 'Frame probe');
    assert.equal(
      childResponses.length,
      2,
      'Both Presenter document frame requests must be observed'
    );
    for (const childResponse of childResponses) {
      await assertDocumentSecurityHeaders(
        childResponse,
        productionHeaders,
        `Framed ${new URL(childResponse.url()).pathname}`
      );
    }

    const committedChildUrls = page
      .frames()
      .slice(1)
      .map((frame) => frame.url());
    assert.equal(
      committedChildUrls.some((url) => {
        try {
          const pathname = new URL(url).pathname;
          return pathname === '/presenter' || pathname === '/presenter/participant';
        } catch {
          return false;
        }
      }),
      false,
      `Presenter routes must not commit inside frames: ${JSON.stringify(committedChildUrls)}`
    );
    const framedDocuments = await page.locator('iframe').evaluateAll((frames) =>
      frames.map((frame) => {
        const iframe = frame as HTMLIFrameElement;
        try {
          return {
            title: iframe.contentDocument?.title ?? null,
            body: iframe.contentDocument?.body?.innerText.slice(0, 120) ?? null,
          };
        } catch {
          return { title: null, body: null };
        }
      })
    );
    assert.equal(
      framedDocuments.some(
        (document) => document.title === 'Presenter' || document.title === 'Facilitated Participant'
      ),
      false,
      `Presenter content must remain unavailable to frame ancestors: ${JSON.stringify(framedDocuments)}`
    );
    assert.ok(
      frameDiagnostics.length >= 2,
      `Expected browser frame-ancestors refusals for both Presenter routes: ${JSON.stringify(frameDiagnostics)}`
    );
    console.log('[ok] Presenter and participant routes refuse framing under production headers');
  } finally {
    await context.close();
  }
}

async function freshnessAndExportCase(page: Page, context: BrowserContext): Promise<void> {
  await requireOnlineFreshness(page);
  const sample = createSampleScenario();
  sample.id = 'synthetic-freshness-export';
  sample.meta.title = 'Synthetic incomplete backup';
  const missingHash = 'a'.repeat(64);
  sample.meta.cover = { image: `asset:sha256-${missingHash}` };
  await context.addInitScript(() => {
    Object.defineProperty(window, '__freshnessDocumentId', { value: crypto.randomUUID() });
  });
  let mainFrameNavigations = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) mainFrameNavigations++;
  });
  // Phase markers on the shared trace runCase owns and prints only on failure.
  const lifecycle = { phase: (name: string) => tracePhase(context, name) };
  lifecycle.phase('seed-origin');
  // Seed from this same origin once, outside initialization that repeats on reload.
  await page.goto(`${APP_ORIGIN}/404.html`, { waitUntil: 'networkidle' });
  await page.evaluate((scenario) => {
    localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
    localStorage.setItem('synthetic-freshness-preservation', 'seeded-once');
  }, sample);
  let downloads = 0;
  page.on('download', () => downloads++);
  lifecycle.phase('goto-library');
  await page.goto(`${APP_ORIGIN}/scenarios`, { waitUntil: 'networkidle' });
  lifecycle.phase('library-loaded');
  const documentIdentity = () =>
    page.evaluate(
      () => (window as typeof window & { __freshnessDocumentId: string }).__freshnessDocumentId
    );
  const initialDocument = await documentIdentity();
  assert.ok(initialDocument);
  const initialNavigations = mainFrameNavigations;
  const assertDocumentContinuity = async (reason: string) => {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    assert.equal(mainFrameNavigations, initialNavigations, reason);
    assert.equal(await documentIdentity(), initialDocument, reason);
  };
  await requireOnlineFreshness(page);
  await page.locator('[data-app-freshness="current"]').waitFor();
  lifecycle.phase('observed-current');
  assert.equal(
    await page.title(),
    'My scenarios | Gate Brand',
    'Layout must apply the validated brand'
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent')),
    '',
    'Layout must not apply the rejected accent'
  );
  const before = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    sample.id
  );
  const deployed = JSON.parse(readFileSync(join(DIST_ROOT, 'build-info.json'), 'utf8'));
  const changedBuild = JSON.stringify({
    ...deployed,
    buildId: '00000000-0000-4000-8000-000000000000',
  });
  await context.route(`${APP_ORIGIN}/build-info.json`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      headers: {
        'cache-control': 'no-store',
        ...responseProofs.get(context)!.headers(route.request(), 'build-identity', changedBuild),
      },
      body: changedBuild,
    })
  );
  lifecycle.phase('advance-clock-and-focus');
  // Advance only the freshness clock; do not wait an actual minute in a browser gate.
  await page.evaluate(() => {
    const now = Date.now.bind(Date);
    Date.now = () => now() + 61_000;
    window.dispatchEvent(new Event('focus'));
  });
  await page.locator('[data-app-freshness="different"]').waitFor();
  lifecycle.phase('observed-different-before-reload');
  await page.getByRole('button', { name: 'Refresh app', exact: true }).click();
  const refresh = page.getByRole('dialog', { name: 'Refresh the app?' });
  await refresh.waitFor();
  assert.equal(
    await refresh
      .getByRole('button', { name: 'Cancel', exact: true })
      .evaluate((button) => button === document.activeElement),
    true
  );
  await refresh.getByRole('button', { name: 'Cancel', exact: true }).click();
  await refresh.waitFor({ state: 'hidden' });
  await assertDocumentContinuity('Refresh Cancel must not reload this document');

  await page.getByRole('button', { name: 'Refresh app', exact: true }).click();
  await refresh.waitFor();
  await page
    .locator('[data-app-refresh-idle]')
    .evaluate((library) => library.setAttribute('data-app-refresh-idle', 'false'));
  await refresh.getByRole('button', { name: 'Refresh app', exact: true }).click();
  await refresh.waitFor({ state: 'hidden' });
  await assertDocumentContinuity('Readiness changing during confirmation must prevent reload');
  await page.waitForFunction(
    () => document.querySelector<HTMLButtonElement>('[data-app-freshness] button')?.disabled
  );
  await page
    .locator('[data-app-refresh-idle]')
    .evaluate((library) => library.setAttribute('data-app-refresh-idle', 'true'));

  lifecycle.phase('export-consent');
  await page.getByRole('button', { name: 'Export scenario', exact: true }).click();
  const warning = page.getByRole('dialog', { name: 'Some media is unavailable on this device' });
  await warning.waitFor();
  assert.ok((await warning.innerText()).includes('Scenario cover: meta.cover.image'));
  await page.evaluate(() => {
    document.body.tabIndex = -1;
    document.body.focus();
  });
  await page.keyboard.press('Enter');
  assert.equal(await warning.count(), 1, 'Generic Enter must leave rescue unapproved');
  assert.equal(downloads, 0);
  await warning.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByText('Export cancelled.', { exact: true }).waitFor();
  assert.equal(downloads, 0, 'Cancel must not start a download');
  await page.getByRole('button', { name: 'Export scenario', exact: true }).click();
  await warning.waitFor();
  const rescue = warning.getByRole('button', { name: 'Export without these files', exact: true });
  await rescue.focus();
  const received = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const download = await received;
  assert.ok(download.suggestedFilename().endsWith('.cynario.zip'));
  const downloadedPath = await download.path();
  assert.ok(downloadedPath);
  const entries = unzipSync(readFileSync(downloadedPath));
  assert.equal(
    Object.keys(entries).some((name) => name.startsWith('assets/')),
    false
  );
  assert.equal(
    JSON.parse(new TextDecoder().decode(entries['scenario.json'])).scenario.meta.cover.image,
    `asset:sha256-${missingHash}`
  );
  assert.equal(downloads, 1, 'Explicit rescue must initiate exactly one download');
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`cynario_scenario_${id}`), sample.id),
    before
  );
  await assertDocumentContinuity('Export consent must not reload this document');
  lifecycle.phase('explicit-reload');
  await page.getByRole('button', { name: 'Refresh app', exact: true }).click();
  await refresh.waitFor();
  const reloaded = page.waitForEvent('framenavigated', {
    predicate: (frame) => frame === page.mainFrame(),
  });
  await refresh.getByRole('button', { name: 'Refresh app', exact: true }).click();
  await reloaded;
  lifecycle.phase('reload-committed');
  await page.waitForLoadState('networkidle');
  lifecycle.phase('reload-networkidle');
  await page.locator('[data-app-freshness="different"]').waitFor();
  lifecycle.phase('observed-different-after-reload');
  assert.equal(mainFrameNavigations, initialNavigations + 1, 'Explicit idle refresh reloads once');
  assert.notEqual(
    await documentIdentity(),
    initialDocument,
    'Explicit refresh creates a new document'
  );
  assert.equal(page.url(), `${APP_ORIGIN}/scenarios`);
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`cynario_scenario_${id}`), sample.id),
    before,
    'Explicit refresh preserves the original Scenario without reseeding'
  );
  assert.equal(
    await page.evaluate(() => localStorage.getItem('synthetic-freshness-preservation')),
    'seeded-once',
    'Explicit refresh must not clear unrelated local storage'
  );
  lifecycle.phase('offline-engaged');
  await context.setOffline(true);
  await page.locator('[data-app-freshness="unable"]').waitFor();
  lifecycle.phase('offline-observed-unable');
  await context.setOffline(false);
  lifecycle.phase('offline-released');
}

async function main(): Promise<void> {
  const skipBuild = skipBuildRequested();
  const productionHeaders = readCloudflareHeaders();
  const csp = readCloudflareCsp(productionHeaders);
  const scriptTokens = directiveTokens(csp, 'script-src');
  assert.equal(
    scriptTokens.includes("'unsafe-eval'"),
    false,
    `public/_headers CSP must exclude 'unsafe-eval': ${csp}`
  );
  assert.equal(
    scriptTokens.includes("'unsafe-inline'"),
    false,
    `public/_headers CSP must exclude script 'unsafe-inline': ${csp}`
  );
  assert.deepEqual(
    directiveTokens(csp, 'frame-ancestors'),
    ["'none'"],
    `public/_headers CSP must deny every frame ancestor: ${csp}`
  );
  assert.equal(
    productionHeaders['cross-origin-opener-policy'],
    'same-origin',
    'public/_headers must retain Cross-Origin-Opener-Policy: same-origin'
  );
  assert.equal(
    productionHeaders['x-frame-options'],
    'DENY',
    'public/_headers must retain X-Frame-Options: DENY'
  );
  assert.ok(
    scriptTokens.filter((token) => token.startsWith("'sha256-")).length > 0,
    'public/_headers script-src must retain its production script hashes'
  );
  console.log(
    `[csp] exact public/_headers policy loaded; script-src excludes unsafe-inline/eval and frame-ancestors is 'none'`
  );

  if (skipBuild) {
    console.log(
      '[mode] BUILD-ONLY RUNTIME PROOF: --skip-build intentionally reuses prebuilt dist; this invocation does not claim a full release check'
    );
  } else {
    await buildCurrentSource();
  }
  assertProductionChunksCspSafe();
  assertSlidesOpaqueSandbox();

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const executeBrowserProofs = async (): Promise<void> => {
    const audienceFirst = hostedAudienceNativeExceptionEnabled(
      ENABLE_HOSTED_AUDIENCE_EXCEPTION_DIAGNOSTIC,
      process.env,
      'fixture-slides',
      'desktop'
    );
    const runAudienceProof = async (): Promise<void> => {
      await runAudienceCspSuite({
        browser,
        origin: APP_ORIGIN,
        productionHeaders,
        readProductionAsset(pathname) {
          const path = distPath(pathname);
          return path ? { body: readFileSync(path), contentType: contentType(path) } : null;
        },
      });
    };
    if (audienceFirst) await runAudienceProof();
    for (const viewport of VIEWPORTS) {
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'App freshness and explicit incomplete export',
        freshnessAndExportCase,
        RAW_DEPLOY_CONFIG
      );
      await runCase(browser, viewport, productionHeaders, 'direct Builder', (page, context) =>
        directBuilderCase(page, context, productionHeaders)
      );
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'Scenario-change lazy review',
        (page, context) => scenarioChangeReviewCase(page, context, productionHeaders)
      );
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'Your scenarios → Playground',
        (page, context) => playgroundCase(page, context, productionHeaders)
      );
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'Marketplace → Fork fresh copy',
        (page, context) =>
          marketplaceForkCase(
            page,
            context,
            productionHeaders,
            viewport.width === 1280 ? 'DESKTOP_1280_900' : 'MOBILE_390_844'
          )
      );
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'Presenter → stable participant handshake',
        (page, context, oracle) =>
          presenterParticipantCase(page, context, productionHeaders, oracle)
      );
      await runCase(
        browser,
        viewport,
        productionHeaders,
        'direct participant fails closed',
        (page, context) => directParticipantFailsClosedCase(page, context, productionHeaders)
      );
    }
    await provePresenterRoutesCannotBeFramed(browser, productionHeaders);
    await runPresentationAuditNativeUnloadProbe({
      browser,
      origin: APP_ORIGIN,
      productionHeaders,
    });
    await runPresentationAuditCspSuite({
      browser,
      origin: APP_ORIGIN,
      productionHeaders,
      readProductionAsset(pathname) {
        const path = distPath(pathname);
        return path ? { body: readFileSync(path), contentType: contentType(path) } : null;
      },
    });
    if (!audienceFirst) await runAudienceProof();
  };
  let primaryFailure: { error: unknown } | null = null;
  try {
    await executeBrowserProofs();
  } catch (error) {
    primaryFailure = { error };
  }
  let cleanupFailure: { error: unknown } | null = null;
  const copyDiagnostic = copyBrowserStates.get(browser);
  if (copyDiagnostic) {
    copyDiagnostic.phase = 'BROWSER_CLOSE';
    copyDiagnostic.substage = 'NONE';
  }
  try {
    await browser.close();
  } catch (error) {
    cleanupFailure = {
      error: sectionCopyProofBrowsers.has(browser)
        ? copyError(copyDiagnostic, 'COPY_BROWSER_CLEANUP_FAILED')
        : error,
    };
  }
  if (primaryFailure) {
    if (cleanupFailure)
      console.error(
        sectionCopyProofBrowsers.has(browser)
          ? 'COPY_BROWSER_CLEANUP_FAILED_PRIMARY_RETAINED'
          : 'BROWSER_CLEANUP_FAILED_PRIMARY_RETAINED'
      );
    throw primaryFailure.error;
  }
  if (cleanupFailure) throw cleanupFailure.error;
  console.log(
    skipBuild
      ? '[ok] BUILD-ONLY RUNTIME PROOF passed: prebuilt dist satisfied every production CSP/COOP browser assertion; full release check not claimed'
      : '[ok] production CSP critical-entry gate passed'
  );
}

if (import.meta.main)
  main().catch((error) => {
    console.error(
      process.argv.slice(2).includes('--skip-build')
        ? '[fail] BUILD-ONLY RUNTIME PROOF'
        : '[fail] production CSP critical-entry gate'
    );
    console.error(
      error instanceof Error && copyDiagnosticErrors.has(error) ? error.message : error
    );
    process.exitCode = 1;
  });
