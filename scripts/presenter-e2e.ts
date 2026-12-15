import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type ConsoleMessage,
  type Locator,
  type Page,
} from 'playwright';
import {
  inspectSerializedPresentationCurrentRun,
  presentationCurrentRunStorageKey,
  samePresentationRunBinding,
} from '../src/lib/presentation/presentationCurrent.ts';
import {
  inspectSerializedPresentationRun,
  inspectSerializedPresentationRunIndex,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  type PresentationRunBinding,
} from '../src/lib/presentation/presentationEventLog.ts';
import {
  inspectSerializedPresentationModeState,
  presentationModeStateStorageKey,
} from '../src/lib/presentation/presenterModeState.ts';
import {
  facilitatedPlayStorageKey,
  inspectSerializedFacilitatedPlay,
  inspectSerializedPresentationTimer,
  presentationTimerStorageKey,
} from '../src/lib/presentation/presenterSession.ts';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';
import { revealScenarioHomeAiActions } from '../src/lib/testing/scenarioHomeActions.ts';
import { findReloadHandshake } from '../src/lib/presentation/reloadHandshakeTrace.ts';
import type { Scenario } from '../src/types/scenario.ts';
import { SCHEMA_VERSION } from '../src/types/schemaVersion.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const hasFlag = (name: string): boolean => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4413);
const EXTERNAL_URL = flag('url');
const PROFILE_FILTER = flag('profile');
const KEEP_SERVER = hasFlag('keep-server');
const HEADED = hasFlag('headed');
const TIMEOUT_MS = 120_000;
const MAX_RSS_BYTES = 1_500 * 1024 * 1024;
const PROTOCOL_TRACE_KEY = '__presenter_e2e_protocol_trace';
const POPUP_BLOCKER_KEY = '__presenter_e2e_popup_blocked';
const ARTIFACT_ROOT = path.join(
  process.cwd(),
  '.desktop-smoke',
  'presenter-e2e',
  HEADED ? 'headed' : 'headless'
);
const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;
const BASE_ORIGIN = new URL(BASE_URL).origin;

function matchesScenarioRoute(url: URL, pathname: string, scenarioId: string): boolean {
  return (
    url.origin === BASE_ORIGIN &&
    url.pathname.replace(/\/$/, '') === pathname &&
    url.searchParams.get('id') === scenarioId
  );
}

const SCENARIO_ID = 'presenter-two-window-browser-proof';
const CREATED = '2026-08-29T00:00:00.000Z';
const PRESENTER_NOTES = 'Presenter-only note: ask the fictional response lead for a timestamp.';
const PERSPECTIVE = 'Presenter-only perspective: operations has partial information.';
const AI_GUIDANCE = 'PRESENTER-E2E-AI-GUIDANCE-MUST-STAY-PRIVATE';
const START_TITLE = 'Assess the fictional outage';
const MIDDLE_TITLE = 'Review the fictional update';
const SLIDES_TITLE = 'Brief the fictional response';
const CONTINUE_TITLE = 'Confirm the fictional timeline';
const END_TITLE = 'Fictional exercise complete';
const CHOICE_LABEL = 'Investigate outage';
const INLINE_LABEL = 'Acknowledge inline update';
const SLIDE_EXIT_LABEL = 'Finish briefing';
const CURRENT_SLIDE_TEXT = 'Current response picture';
const NEXT_SLIDE_TEXT = 'Next response update';
const NEXT_FRAGMENT_TEXT = 'Later fragment detail remains visible';
const FINAL_SLIDE_TEXT = 'Final response direction';
const CURRENT_SLIDE_NOTE = 'Current subslide note: ask the room to compare timestamps.';
const MULTIPLE_EXIT_SCENARIO_ID = 'presenter-slides-multiple-exit-proof';
const MULTIPLE_EXIT_TITLE = 'Two-choice briefing';
const PREPARATION_SUPPORT = 'SYNTHETIC-PRESESSION-SUPPORT-ONLY';
const PREPARATION_PROBE = '__presenter_e2e_preparation_probe';

const fixture: Scenario = {
  id: SCENARIO_ID,
  version: '3',
  startNodeId: 'start',
  meta: {
    title: 'Harbor Signal fictional response exercise',
    description: 'An independently fictional local Scenario for the Presenter browser gate.',
    created: CREATED,
    modified: CREATED,
    tags: ['fictional', 'presenter browser gate'],
  },
  settings: {
    allowReplay: true,
    undoModel: 'linear',
    markup: { v: 1, engine: 'legacy' },
  },
  facilitation: {
    v: 1,
    supportDocuments: [
      {
        id: '11111111-2222-4333-8444-555555555555',
        title: 'Synthetic preparation reference',
        content: PREPARATION_SUPPORT,
      },
    ],
  },
  variables: [
    {
      id: 'slideStatus',
      label: 'Slide status',
      type: 'string',
      initial: CURRENT_SLIDE_TEXT,
    },
  ],
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: START_TITLE,
        content: 'A fictional service is unavailable. Choose how to investigate it.',
        sceneMode: 'decision',
        presenterNotes: PRESENTER_NOTES,
        perspectiveContext: PERSPECTIVE,
        aiGuidance: AI_GUIDANCE,
        outputs: [{ id: 'investigate', type: 'button', label: CHOICE_LABEL, order: 0 }],
      },
    },
    {
      id: 'middle',
      type: 'info',
      position: { x: 360, y: 0 },
      data: {
        title: MIDDLE_TITLE,
        content:
          'The fictional response team has a verified update. [Acknowledge it inline](choice:acknowledge).',
        sceneMode: 'decision',
        presenterNotes: 'Presenter-only note: pause for discussion before continuing.',
        perspectiveContext: 'Presenter-only perspective: the team can now compare two timelines.',
        outputs: [{ id: 'acknowledge', type: 'button', label: INLINE_LABEL, order: 0 }],
      },
    },
    {
      id: 'slides',
      type: 'info',
      position: { x: 720, y: 0 },
      data: {
        title: SLIDES_TITLE,
        content: `# {{ slideStatus }}\n\n![Fictional status diagram](data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==)\n\n<!-- notes: ${CURRENT_SLIDE_NOTE} -->\n\n--\n\n## ${NEXT_SLIDE_TEXT}\n\n<span class="fragment" data-fragment-index="2">${NEXT_FRAGMENT_TEXT}</span>\n\n---\n\n# ${FINAL_SLIDE_TEXT}`,
        sceneMode: 'slides',
        presenterNotes: 'Whole-Scene presenter note: keep the briefing concise.',
        outputs: [{ id: 'finish-slides', type: 'button', label: SLIDE_EXIT_LABEL }],
      },
    },
    {
      id: 'continue',
      type: 'info',
      position: { x: 1080, y: 0 },
      data: {
        title: CONTINUE_TITLE,
        content: 'The fictional timeline is ready for a facilitator-controlled Continue action.',
        sceneMode: 'decision',
        outputs: [],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 1440, y: 0 },
      data: {
        title: END_TITLE,
        content: 'The fictional response exercise reached its ending.',
        sceneMode: 'decision',
        outputs: [],
        outcome: { type: 'success', score: 0 },
      },
    },
  ],
  edges: [
    {
      id: 'edge-investigate',
      source: 'start',
      target: 'middle',
      sourceHandle: 'investigate',
    },
    {
      id: 'edge-acknowledge',
      source: 'middle',
      target: 'slides',
      sourceHandle: 'acknowledge',
    },
    {
      id: 'edge-finish-slides',
      source: 'slides',
      target: 'continue',
      sourceHandle: 'finish-slides',
    },
    { id: 'edge-continue', source: 'continue', target: 'end' },
  ],
};

const multipleExitFixture: Scenario = {
  id: MULTIPLE_EXIT_SCENARIO_ID,
  version: '3',
  startNodeId: 'multiple-exit-slides',
  meta: {
    title: MULTIPLE_EXIT_TITLE,
    description: 'A fictional browser fixture proving a Slides Scene that ends in two choices.',
    created: CREATED,
    modified: CREATED,
    tags: ['fictional', 'presenter browser gate'],
  },
  settings: { allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'multiple-exit-slides',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: MULTIPLE_EXIT_TITLE,
        content: '# First controlled surface\n\n---\n\n# Final controlled surface',
        sceneMode: 'slides',
        outputs: [
          { id: 'exit-a', type: 'button', label: 'Exit through A', order: 0 },
          { id: 'exit-b', type: 'button', label: 'Exit through B', order: 1 },
        ],
      },
    },
    {
      id: 'ending-a',
      type: 'outcome',
      position: { x: 360, y: -100 },
      data: {
        title: 'Ending A',
        content: 'Synthetic two-choice ending A.',
        sceneMode: 'decision',
        outputs: [],
      },
    },
    {
      id: 'ending-b',
      type: 'outcome',
      position: { x: 360, y: 100 },
      data: {
        title: 'Ending B',
        content: 'Synthetic two-choice ending B.',
        sceneMode: 'decision',
        outputs: [],
      },
    },
  ],
  edges: [
    {
      id: 'edge-exit-a',
      source: 'multiple-exit-slides',
      target: 'ending-a',
      sourceHandle: 'exit-a',
    },
    {
      id: 'edge-exit-b',
      source: 'multiple-exit-slides',
      target: 'ending-b',
      sourceHandle: 'exit-b',
    },
  ],
};

interface DiagnosticRecord {
  profile: string;
  window: string;
  kind: 'pageerror' | 'console-error' | 'console-warn' | 'requestfailed' | 'http';
  text: string;
}

interface ReloadProofEvidence {
  status: 'pending' | 'passed' | 'failed';
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  transitions: ProtocolTransition[];
  failure: string | null;
}

interface ProfileEvidence {
  profile: string;
  viewport: { width: number; height: number };
  popupBlocker: 'real browser popup' | 'mocked one-shot window.open blocker';
  screenshots: string[];
  assertions: string[];
  storage: Record<string, unknown>;
  diagnostics: DiagnosticRecord[];
  behaviorFailures: string[];
  unproven: string[];
  reloadProofs: {
    participant: ReloadProofEvidence;
    presenter: ReloadProofEvidence;
  };
  failure: string | null;
}

interface ProtocolTransition {
  at: number;
  order: number;
  documentId: string;
  receiver: 'presenter' | 'participant';
  sourceWindowName: string | null;
  sourceMatchesOpener: boolean | null;
  type: string;
  scenarioId: string | null;
  runId: string | null;
  sessionNonce: string | null;
  participantInstanceId: string | null;
  presenterInstanceId: string | null;
  commandId: number | null;
  confirmedCommandId: number | null;
  facilitatedRevision: number | null;
  modeStateRevision: number | null;
  pendingCommandId: number | null;
  runFailed: boolean | null;
}

interface StorageSnapshot {
  keys: string[];
  ordinaryPlayKeys: string[];
  currentPointers: Array<{ key: string; runId: string | null }>;
  facilitatedRuns: Array<{ key: string; runId: string | null; hasPlayLog: boolean }>;
  eventRuns: Array<{ key: string; runId: string | null; revision: number; count: number }>;
  modeRuns: Array<{
    key: string;
    runId: string | null;
    revision: number;
    sceneId: string | null;
    horizontal: number | null;
    vertical: number | null;
  }>;
  timerRuns: string[];
}

type ExactRunRecordName = 'facilitated' | 'event' | 'mode' | 'timer';
type ExactRunStorageName = ExactRunRecordName | 'current' | 'index';

interface ExactPresentationRunSnapshot {
  runId: string;
  keys: Record<ExactRunStorageName, string>;
  raw: Record<ExactRunStorageName, string | null>;
}

interface ProtocolBindingEvidence {
  scenarioId: string;
  runId: string;
  sessionNonce: string;
  lastHandledCommandId: number;
  lastConfirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  runFailed: boolean;
}

interface PresenterCheckpointEvidence {
  scenarioId: string;
  runId: string;
  sessionNonce: string;
  presenterInstanceId: string;
  lastIssuedCommandId: number;
  confirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  pendingCommandId: number | null;
}

interface PendingObservation {
  pending: boolean;
  title: string | null;
  surface: string | null;
}

const evidence: ProfileEvidence[] = [];
let abortReason: string | null = null;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    abortReason = signal;
  });
}

function profileSlug(name: string): string {
  return name
    .replaceAll(/[^a-z0-9]+/gi, '-')
    .replaceAll(/^-|-$/g, '')
    .toLowerCase();
}

function checkResources(context: BrowserContext, label: string): void {
  if (abortReason) throw new Error(`Presenter E2E aborted by ${abortReason} during ${label}.`);
  const rss = process.memoryUsage().rss;
  if (rss > MAX_RSS_BYTES) {
    throw new Error(`Presenter E2E resource guard exceeded during ${label}: RSS=${rss}.`);
  }
  const pages = context.pages().filter((page) => !page.isClosed());
  if (pages.length > 4) {
    throw new Error(
      `Presenter E2E opened ${pages.length} pages during ${label}; expected at most 4.`
    );
  }
}

function consoleIgnored(message: ConsoleMessage): boolean {
  const text = message.text();
  return text.includes('Failed to load resource') || isIgnoredConsole(text);
}

function attachDiagnostics(
  page: Page,
  profile: string,
  windowLabel: string,
  records: DiagnosticRecord[]
): void {
  page.on('pageerror', (error) => {
    records.push({
      profile,
      window: windowLabel,
      kind: 'pageerror',
      text: error.stack ?? error.message,
    });
  });
  page.on('console', (message) => {
    if (message.type() !== 'error' && message.type() !== 'warning') return;
    if (consoleIgnored(message)) return;
    records.push({
      profile,
      window: windowLabel,
      kind: message.type() === 'error' ? 'console-error' : 'console-warn',
      text: message.text(),
    });
  });
  page.on('requestfailed', (request) => {
    if (isIgnoredResource(request.url())) return;
    records.push({
      profile,
      window: windowLabel,
      kind: 'requestfailed',
      text: `${request.url()} ${request.failure()?.errorText ?? ''}`.trim(),
    });
  });
  page.on('response', (response) => {
    if (response.status() < 400 || isIgnoredResource(response.url())) return;
    records.push({
      profile,
      window: windowLabel,
      kind: 'http',
      text: `${response.status()} ${response.url()}`,
    });
  });
}

async function warmup(browser: Browser): Promise<void> {
  console.log('→ Warming Presenter routes (Vite dependency pre-bundling)…');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  for (const route of [
    '/scenarios',
    `/scenarios/detail?id=${SCENARIO_ID}`,
    `/presenter?id=${SCENARIO_ID}`,
  ]) {
    try {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle', timeout: 45_000 });
      await page.waitForTimeout(500);
    } catch {
      // A first dev-server request can race Vite optimization; the measured contexts start afterward.
    }
  }
  await context.close();
  console.log('✓ Presenter routes warmed.');
}

async function seedContext(
  context: BrowserContext,
  mockPopupBlocker: boolean,
  scenarios: Scenario[] = [fixture, multipleExitFixture]
): Promise<void> {
  await context.addInitScript(
    ({ scenarios, blockPopup, traceKey, popupKey }) => {
      try {
        const rawIndex = localStorage.getItem('cynario_scenario_index');
        const index = rawIndex ? (JSON.parse(rawIndex) as unknown) : [];
        const ids = Array.isArray(index)
          ? index.filter((item): item is string => typeof item === 'string')
          : [];
        for (const scenario of scenarios) {
          if (!ids.includes(scenario.id)) ids.push(scenario.id);
          if (!localStorage.getItem(`cynario_scenario_${scenario.id}`)) {
            localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
          }
        }
        localStorage.setItem('cynario_scenario_index', JSON.stringify(ids));
      } catch {
        // The init script can run once against an opaque initial document.
      }

      const documentId = crypto.randomUUID();
      window.addEventListener('message', (event) => {
        const data =
          event.data !== null && typeof event.data === 'object' && !Array.isArray(event.data)
            ? (event.data as Record<string, unknown>)
            : null;
        if (!data || data.protocol !== 'cynario-presenter/2' || typeof data.type !== 'string') {
          return;
        }
        const body =
          data.body !== null && typeof data.body === 'object' && !Array.isArray(data.body)
            ? (data.body as Record<string, unknown>)
            : {};
        const projection =
          body.projection !== null &&
          typeof body.projection === 'object' &&
          !Array.isArray(body.projection)
            ? (body.projection as Record<string, unknown>)
            : null;
        const persistence =
          projection?.persistence !== null &&
          typeof projection?.persistence === 'object' &&
          !Array.isArray(projection.persistence)
            ? (projection.persistence as Record<string, unknown>)
            : null;
        const presentationEvents =
          projection?.presentationEvents !== null &&
          typeof projection?.presentationEvents === 'object' &&
          !Array.isArray(projection.presentationEvents)
            ? (projection.presentationEvents as Record<string, unknown>)
            : null;
        try {
          const raw = sessionStorage.getItem(traceKey);
          const parsed = raw ? (JSON.parse(raw) as unknown) : [];
          const transitions = Array.isArray(parsed) ? parsed : [];
          let sourceWindowName: string | null = null;
          try {
            sourceWindowName =
              event.source && typeof (event.source as Window).name === 'string'
                ? (event.source as Window).name
                : null;
          } catch {
            sourceWindowName = null;
          }
          transitions.push({
            at: performance.timeOrigin + performance.now(),
            order: transitions.length,
            documentId,
            receiver: window.name === 'cynario-participant' ? 'participant' : 'presenter',
            sourceWindowName,
            sourceMatchesOpener: window.opener ? event.source === window.opener : null,
            type: data.type,
            scenarioId: typeof data.scenarioId === 'string' ? data.scenarioId : null,
            runId: typeof data.runId === 'string' ? data.runId : null,
            sessionNonce: typeof data.sessionNonce === 'string' ? data.sessionNonce : null,
            participantInstanceId:
              typeof body.participantInstanceId === 'string' ? body.participantInstanceId : null,
            presenterInstanceId:
              typeof body.presenterInstanceId === 'string' ? body.presenterInstanceId : null,
            commandId:
              typeof body.commandId === 'number'
                ? body.commandId
                : typeof projection?.confirmedCommandId === 'number'
                  ? projection.confirmedCommandId
                  : null,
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
            pendingCommandId: null,
            runFailed:
              projection === null
                ? null
                : persistence?.status === 'failed' || presentationEvents?.incomplete === true,
          });
          sessionStorage.setItem(traceKey, JSON.stringify(transitions.slice(-400)));
        } catch {
          // Instrumentation is evidence-only and must not affect the application flow.
        }
      });

      try {
        if (blockPopup && !sessionStorage.getItem(popupKey)) {
          const nativeOpen = window.open.bind(window);
          Object.defineProperty(window, 'open', {
            configurable: true,
            value: (...openArgs: Parameters<typeof window.open>) => {
              if (!sessionStorage.getItem(popupKey)) {
                sessionStorage.setItem(popupKey, '1');
                return null;
              }
              return nativeOpen(...openArgs);
            },
          });
        }
      } catch {
        // The opaque Slides iframe cannot access sessionStorage and needs no popup shim.
      }
    },
    {
      scenarios,
      blockPopup: mockPopupBlocker,
      traceKey: PROTOCOL_TRACE_KEY,
      popupKey: POPUP_BLOCKER_KEY,
    }
  );
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.ok(
    dimensions.document <= dimensions.client + 1 && dimensions.body <= dimensions.client + 1,
    `${label} has horizontal overflow: ${JSON.stringify(dimensions)}`
  );
}

async function capture(
  page: Page,
  profile: ProfileEvidence,
  windowLabel: string,
  name: string
): Promise<void> {
  if (page.isClosed()) return;
  const directory = path.join(ARTIFACT_ROOT, profileSlug(profile.profile));
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${windowLabel}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  profile.screenshots.push(path.relative(process.cwd(), file));
}

async function storageSnapshot(page: Page): Promise<StorageSnapshot> {
  return page.evaluate((scenarioId) => {
    const encoded = encodeURIComponent(scenarioId);
    const keys = Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)
    ).filter((key): key is string => !!key);
    const parse = (key: string): Record<string, unknown> | null => {
      try {
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    };
    const currentPrefix = `cynario_presentation_current_${encoded}`;
    const facilitatedPrefix = `cynario_facilitated_play_run_${encoded}::`;
    const eventPrefix = `cynario_presentation_events_run_${encoded}::`;
    const modePrefix = `cynario_presentation_mode_state_run_${encoded}::`;
    const timerPrefix = `cynario_presentation_timer_run_${encoded}::`;
    return {
      keys: keys.sort(),
      ordinaryPlayKeys: keys.filter((key) => key === `cynario_playlog_${scenarioId}`),
      currentPointers: keys
        .filter((key) => key === currentPrefix)
        .map((key) => ({
          key,
          runId: typeof parse(key)?.runId === 'string' ? String(parse(key)?.runId) : null,
        })),
      facilitatedRuns: keys
        .filter((key) => key.startsWith(facilitatedPrefix))
        .map((key) => {
          const value = parse(key);
          return {
            key,
            runId: typeof value?.runId === 'string' ? String(value.runId) : null,
            hasPlayLog: value?.playLog !== null && value?.playLog !== undefined,
          };
        }),
      eventRuns: keys
        .filter((key) => key.startsWith(eventPrefix))
        .map((key) => {
          const value = parse(key);
          const run =
            value?.run && typeof value.run === 'object'
              ? (value.run as Record<string, unknown>)
              : null;
          const events = Array.isArray(value?.events) ? value.events : [];
          return {
            key,
            runId: typeof run?.id === 'string' ? run.id : null,
            revision: typeof run?.revision === 'number' ? run.revision : -1,
            count: events.length,
          };
        }),
      modeRuns: keys
        .filter((key) => key.startsWith(modePrefix))
        .map((key) => {
          const value = parse(key);
          const state =
            value?.state && typeof value.state === 'object'
              ? (value.state as Record<string, unknown>)
              : null;
          const position =
            state?.position && typeof state.position === 'object'
              ? (state.position as Record<string, unknown>)
              : null;
          return {
            key,
            runId: typeof value?.runId === 'string' ? value.runId : null,
            revision: typeof value?.revision === 'number' ? value.revision : -1,
            sceneId: typeof state?.sceneId === 'string' ? state.sceneId : null,
            horizontal: typeof position?.horizontal === 'number' ? position.horizontal : null,
            vertical: typeof position?.vertical === 'number' ? position.vertical : null,
          };
        }),
      timerRuns: keys.filter((key) => key.startsWith(timerPrefix)),
    };
  }, SCENARIO_ID);
}

async function currentProjectionTitle(presenter: Page): Promise<string> {
  const heading = presenter
    .locator('section')
    .filter({ hasText: 'Confirmed participant view' })
    .getByRole('heading', { level: 2 })
    .first();
  await heading.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  return (await heading.textContent())?.trim() ?? '';
}

async function waitForProjection(presenter: Page, title: string): Promise<void> {
  await presenter.getByRole('heading', { level: 2, name: title, exact: true }).waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
}

async function waitForSlidesSlide(presenter: Page, ordinal: number, total = 3): Promise<void> {
  const slideProgress = presenter
    .getByRole('region', { name: 'Slides', exact: true })
    .locator('[data-slide-progress]');
  const expectedText = `Slide ${ordinal} of ${total}`;
  await slideProgress.filter({ hasText: new RegExp(`^\\s*${expectedText}\\s*$`) }).waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  assert.equal(await slideProgress.count(), 1, 'Slides collection must expose one progress label');
  assert.equal((await slideProgress.innerText()).trim(), expectedText);
}

async function installPendingObserver(presenter: Page): Promise<void> {
  await presenter.evaluate(() => {
    type PendingWindow = Window & {
      __presenterPendingEvidence?: PendingObservation[];
      __presenterPendingObserver?: MutationObserver;
    };
    const state = window as PendingWindow;
    state.__presenterPendingEvidence = [];
    state.__presenterPendingObserver?.disconnect();
    const collect = () => {
      const body = document.body.innerText;
      const projectionSection = [...document.querySelectorAll('section')].find((section) =>
        section.textContent?.includes('Confirmed participant view')
      );
      const title = projectionSection?.querySelector('h2')?.textContent?.trim() ?? null;
      state.__presenterPendingEvidence!.push({
        pending: body.includes('Command pending: showing the last confirmed participant view.'),
        title,
        surface: body.match(/Slide \d+ of \d+/)?.[0] ?? null,
      });
    };
    const observer = new MutationObserver(collect);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    state.__presenterPendingObserver = observer;
    collect();
  });
}

async function pendingEvidence(presenter: Page): Promise<PendingObservation[]> {
  return presenter.evaluate(() => {
    const state = window as Window & { __presenterPendingEvidence?: PendingObservation[] };
    return state.__presenterPendingEvidence ?? [];
  });
}

async function protocolBinding(participant: Page): Promise<ProtocolBindingEvidence> {
  return participant.evaluate(() => {
    const reloadRaw = sessionStorage.getItem('cynario_participant_reload_binding');
    const checkpointRaw = sessionStorage.getItem('cynario_participant_command_checkpoint');
    if (!reloadRaw || !checkpointRaw) throw new Error('Participant protocol sidecars are missing.');
    const reload = JSON.parse(reloadRaw) as {
      scenarioId: string;
      runId: string;
      sessionNonce: string;
    };
    const checkpoint = JSON.parse(checkpointRaw) as {
      lastHandledCommandId: number;
      lastConfirmedCommandId: number;
      facilitatedRevision: number;
      modeStateRevision: number;
      runFailed: boolean;
    };
    return { ...reload, ...checkpoint };
  });
}

async function presenterCheckpoint(presenter: Page): Promise<PresenterCheckpointEvidence> {
  return presenter.evaluate(() => {
    const reloadRaw = sessionStorage.getItem('cynario_presenter_reload_binding');
    const checkpointRaw = sessionStorage.getItem('cynario_presenter_window_checkpoint');
    if (!reloadRaw || !checkpointRaw) throw new Error('Presenter protocol sidecars are missing.');
    const reload = JSON.parse(reloadRaw) as {
      scenarioId: string;
      runId: string;
      sessionNonce: string;
    };
    const checkpoint = JSON.parse(checkpointRaw) as {
      presenterInstanceId: string;
      lastIssuedCommandId: number;
      confirmedCommandId: number;
      facilitatedRevision: number;
      modeStateRevision: number;
      pendingCommandId: number | null;
    };
    return { ...reload, ...checkpoint };
  });
}

async function protocolTransitions(page: Page): Promise<ProtocolTransition[]> {
  if (page.isClosed()) return [];
  try {
    return await page.evaluate((traceKey) => {
      try {
        const raw = sessionStorage.getItem(traceKey);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        return Array.isArray(parsed) ? (parsed as ProtocolTransition[]) : [];
      } catch {
        return [];
      }
    }, PROTOCOL_TRACE_KEY);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (page.isClosed() || message.includes('Execution context was destroyed')) return [];
    throw error;
  }
}

interface ProtocolTraceBaseline {
  presenterCount: number;
  participantCount: number;
  presenterDocumentId: string | null;
  participantDocumentId: string | null;
}

async function protocolTraceBaseline(
  presenter: Page,
  participant: Page
): Promise<ProtocolTraceBaseline> {
  const [presenterTrace, participantTrace] = await Promise.all([
    protocolTransitions(presenter),
    protocolTransitions(participant),
  ]);
  return {
    presenterCount: presenterTrace.length,
    participantCount: participantTrace.length,
    presenterDocumentId: presenterTrace.at(-1)?.documentId ?? null,
    participantDocumentId: participantTrace.at(-1)?.documentId ?? null,
  };
}

async function waitForReloadProtocolSequence(
  presenter: Page,
  participant: Page,
  baseline: ProtocolTraceBaseline,
  binding: Pick<ProtocolBindingEvidence, 'scenarioId' | 'runId' | 'sessionNonce'>,
  confirmedCommandId: number
): Promise<ProtocolTransition[]> {
  const deadline = Date.now() + 15_000;
  let observed: ProtocolTransition[] = [];
  while (Date.now() < deadline) {
    const [presenterTrace, participantTrace] = await Promise.all([
      protocolTransitions(presenter),
      protocolTransitions(participant),
    ]);
    const presenterNew = presenterTrace.slice(baseline.presenterCount);
    const participantNew = participantTrace.slice(baseline.participantCount);
    observed = [...presenterNew, ...participantNew].sort(
      (left, right) => left.at - right.at || left.order - right.order
    );
    // Same-window order by position; across windows only within clock tolerance.
    if (findReloadHandshake(presenterNew, participantNew, binding, confirmedCommandId))
      return observed;
    await presenter.waitForTimeout(100);
  }
  throw new Error(
    `post-reload READY→CLAIM→SNAPSHOT sequence was not observed: ${JSON.stringify(observed)}`
  );
}

async function cleanTestInstrumentation(...pages: Page[]): Promise<void> {
  await Promise.all(
    pages
      .filter((page) => !page.isClosed())
      .map((page) =>
        page.evaluate(
          ({ traceKey, popupKey }) => {
            sessionStorage.removeItem(traceKey);
            sessionStorage.removeItem(popupKey);
          },
          { traceKey: PROTOCOL_TRACE_KEY, popupKey: POPUP_BLOCKER_KEY }
        )
      )
  );
}

async function injectProtocolNoise(
  presenter: Page,
  participant: Page,
  expectedTitle: string,
  profile: ProfileEvidence
): Promise<void> {
  const beforeStorage = await storageSnapshot(participant);
  const beforeEvents = beforeStorage.eventRuns.reduce((sum, run) => sum + run.count, 0);
  const binding = await protocolBinding(participant);

  await presenter.evaluate(
    ({ origin, bindingValue }) => {
      const participantWindow = window.open('', 'cynario-participant');
      if (!participantWindow) throw new Error('Stable participant WindowProxy is unavailable.');
      const send = (commandId: number, baseRevision: number, baseModeStateRevision: number) => {
        participantWindow.postMessage(
          {
            protocol: 'cynario-presenter/2',
            type: 'COMMAND',
            scenarioId: bindingValue.scenarioId,
            runId: bindingValue.runId,
            sessionNonce: bindingValue.sessionNonce,
            body: {
              commandId,
              baseRevision,
              baseModeStateRevision,
              command: { kind: 'back' },
            },
          },
          origin
        );
      };
      send(
        bindingValue.lastHandledCommandId,
        bindingValue.facilitatedRevision,
        bindingValue.modeStateRevision
      );
      send(
        bindingValue.lastHandledCommandId + 2,
        bindingValue.facilitatedRevision,
        bindingValue.modeStateRevision
      );
      send(bindingValue.lastHandledCommandId + 1, 0, bindingValue.modeStateRevision);
      send(
        bindingValue.lastHandledCommandId + 1,
        bindingValue.facilitatedRevision,
        bindingValue.modeStateRevision + 1
      );

      window.postMessage(
        {
          protocol: 'cynario-presenter/2',
          type: 'READY',
          scenarioId: bindingValue.scenarioId,
          runId: bindingValue.runId,
          sessionNonce: bindingValue.sessionNonce,
          body: { participantInstanceId: '99999999-9999-4999-8999-999999999999' },
        },
        origin
      );
    },
    { origin: BASE_ORIGIN, bindingValue: binding }
  );

  await presenter.waitForTimeout(500);
  assert.equal(
    await currentProjectionTitle(presenter),
    expectedTitle,
    'protocol noise changed projection'
  );
  const afterStorage = await storageSnapshot(participant);
  const afterEvents = afterStorage.eventRuns.reduce((sum, run) => sum + run.count, 0);
  assert.equal(
    afterEvents,
    beforeEvents,
    'rejected protocol messages appended presentation events'
  );
  const afterBinding = await protocolBinding(participant);
  assert.equal(
    afterBinding.lastHandledCommandId,
    binding.lastHandledCommandId,
    'rejected protocol messages changed participant command ownership'
  );
  profile.assertions.push(
    'duplicate, out-of-order, stale Play/Mode base, and wrong-source messages rejected'
  );
}

async function participantIsLocked(participant: Page): Promise<void> {
  const choice = participant
    .locator('[data-choice-id="investigate"]')
    .or(participant.getByRole('button', { name: CHOICE_LABEL, exact: true }))
    .or(participant.getByText(CHOICE_LABEL, { exact: true }))
    .first();
  await choice.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(await choice.isDisabled(), true, 'participant Decision choice must be disabled');
  assert.equal(
    await participant.getByRole('button', { name: 'Play again', exact: true }).count(),
    0
  );
  const before = await participant.locator('body').innerText();
  await choice.click({ force: true }).catch(() => {});
  await participant.waitForTimeout(150);
  assert.equal(
    await participant.locator('body').innerText(),
    before,
    'forced participant click advanced UI'
  );
}

async function participantInlineIsLocked(participant: Page): Promise<void> {
  await participant.getByText('Acknowledge it inline', { exact: true }).waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  assert.equal(
    await participant.getByRole('link', { name: 'Acknowledge it inline', exact: true }).count(),
    0,
    'participant inline choice must be readable but non-interactive'
  );
  const before = await participant.locator('body').innerText();
  await participant.getByText('Acknowledge it inline', { exact: true }).click({ force: true });
  await participant.waitForTimeout(150);
  assert.equal(
    await participant.locator('body').innerText(),
    before,
    'participant inline interaction advanced the run'
  );
}

// Synthetic clipboard instrumentation stays in this document and never enters evidence.
async function installPreparationProbe(page: Page): Promise<void> {
  await page.evaluate(
    ({ key, scenarioId }) => {
      const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
      const probe = {
        denied: false,
        calls: 0,
        text: '',
        savedSourceRaw: localStorage.getItem(`cynario_scenario_${scenarioId}`),
        restore: () => {
          if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor);
          else Reflect.deleteProperty(navigator, 'clipboard');
        },
      };
      (window as unknown as Record<string, unknown>)[key] = probe;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            probe.calls += 1;
            probe.text = text;
            if (probe.denied)
              throw new DOMException('Synthetic clipboard denial', 'NotAllowedError');
          },
        },
      });
    },
    { key: PREPARATION_PROBE, scenarioId: SCENARIO_ID }
  );
}

async function preparationProbeMode(page: Page, denied: boolean): Promise<void> {
  await page.evaluate(
    ({ key, denied }) => {
      (window as unknown as Record<string, { denied: boolean }>)[key].denied = denied;
    },
    { key: PREPARATION_PROBE, denied }
  );
}

async function preparationEvidence(page: Page, fallback = false) {
  return page.evaluate(
    async ({ key, scenarioId, markers, fallback, canonicalSchemaVersion }) => {
      const probe = (
        window as unknown as Record<
          string,
          { calls: number; text: string; savedSourceRaw: string | null }
        >
      )[key];
      const savedSourceRaw = localStorage.getItem(`cynario_scenario_${scenarioId}`);
      const rawSourceUnchanged = savedSourceRaw !== null && savedSourceRaw === probe.savedSourceRaw;
      const digest = async (text: string) =>
        Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
        )
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
      if (!probe.text)
        return {
          calls: probe.calls,
          bytes: 0,
          digest: null,
          complete: false,
          exact: false,
          fallbackEqual: false,
          rawSourceUnchanged,
          schemaSpellingMatches: false,
          authoredContentUnchanged: false,
          markersPresent: false,
        };
      // Parser failures must not echo a payload fragment into hosted diagnostics.
      const parse = (text: string): unknown => {
        try {
          return JSON.parse(text);
        } catch {
          throw new Error('Synthetic preparation JSON is invalid; payload withheld');
        }
      };
      const pack = parse(probe.text) as {
        format: string;
        purpose: string;
        manifest: { members: Array<{ path: string; bytes: number; sha256: string }> };
        members: Array<{ path: string; bytes: number; sha256: string; text: string }>;
      };
      const members = pack.members;
      const scenario = members.find((member) => member.path === 'scenario.json');
      // Every authored field/array entry must survive; canonical migration may add defaults.
      const contains = (actual: unknown, expected: unknown): boolean => {
        if (Array.isArray(expected))
          return (
            Array.isArray(actual) &&
            actual.length === expected.length &&
            expected.every((item, index) => contains(actual[index], item))
          );
        if (expected && typeof expected === 'object')
          return (
            !!actual &&
            typeof actual === 'object' &&
            Object.entries(expected).every(([name, value]) =>
              contains((actual as Record<string, unknown>)[name], value)
            )
          );
        return actual === expected;
      };
      const saved = parse(savedSourceRaw!) as Record<string, unknown>;
      const emitted = scenario ? (parse(scenario.text) as Record<string, unknown>) : null;
      // Only this fixture's accepted root schema spelling changes at native emission.
      // Do not alter saved bytes, nested version fields, or any other authored scalar.
      const schemaSpellingMatches =
        saved.version === '3' &&
        canonicalSchemaVersion === '3.0' &&
        emitted?.version === canonicalSchemaVersion;
      const expectedCanonical = schemaSpellingMatches
        ? { ...saved, version: canonicalSchemaVersion }
        : saved;
      const authoredContentUnchanged = !!emitted && contains(emitted, expectedCanonical);
      const markersPresent =
        !!scenario && markers.every((marker) => scenario.text.includes(marker));
      const complete =
        rawSourceUnchanged && schemaSpellingMatches && authoredContentUnchanged && markersPresent;
      const transferDigest = `sha256-${await digest(probe.text)}`;
      const disclosure = document.querySelector('[data-scenario-context-disclosure]');
      const disclosed = [...(disclosure?.querySelectorAll('dt') ?? [])]
        .find((element) => element.textContent?.trim() === 'Exact transfer digest')
        ?.nextElementSibling?.textContent?.trim();
      const exact =
        pack.format === 'cynario-facilitator-scenario-context/1' &&
        pack.purpose === 'pre-session' &&
        members.length === 3 &&
        pack.manifest.members.length === 3 &&
        disclosed === transferDigest &&
        (
          await Promise.all(
            members.map(async (member) => {
              const descriptor = pack.manifest.members.find((item) => item.path === member.path);
              return (
                member.bytes === new TextEncoder().encode(member.text).byteLength &&
                member.sha256 === (await digest(member.text)) &&
                descriptor?.bytes === member.bytes &&
                descriptor?.sha256 === member.sha256
              );
            })
          )
        ).every(Boolean);
      const textarea = document.querySelector<HTMLTextAreaElement>(
        '[data-scenario-context-fallback] textarea'
      );
      return {
        calls: probe.calls,
        bytes: new TextEncoder().encode(probe.text).byteLength,
        digest: transferDigest,
        complete,
        exact,
        rawSourceUnchanged,
        schemaSpellingMatches,
        authoredContentUnchanged,
        markersPresent,
        fallbackEqual: !fallback || textarea?.value === probe.text,
      };
    },
    {
      key: PREPARATION_PROBE,
      scenarioId: SCENARIO_ID,
      markers: [FINAL_SLIDE_TEXT, PRESENTER_NOTES, PREPARATION_SUPPORT],
      fallback,
      canonicalSchemaVersion: SCHEMA_VERSION,
    }
  );
}

async function disposePreparationProbe(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const host = window as unknown as Record<string, { restore(): void }>;
    host[key]?.restore();
    delete host[key];
  }, PREPARATION_PROBE);
}

async function prepareAndConsent(page: Page): Promise<Locator> {
  const dialog = page.locator('[data-facilitator-scenario-context]');
  await dialog.locator('[data-prepare-scenario-context]').click();
  await dialog
    .locator('[data-scenario-context-disclosure]')
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(await dialog.locator('[data-copy-scenario-context]').isDisabled(), true);
  await dialog.locator('[data-scenario-context-consent]').check();
  return dialog;
}

async function assertPreparationFocus(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const panel = document.querySelector('[data-facilitator-scenario-context]');
      return (
        panel?.contains(document.activeElement) &&
        !(document.activeElement as HTMLElement)?.matches(':disabled')
      );
    },
    undefined,
    { timeout: TIMEOUT_MS }
  );
  assert.equal(await page.locator('[role="dialog"][aria-modal="true"]:visible').count(), 1);
}

async function provePreSessionPreparation(page: Page, profile: ProfileEvidence): Promise<void> {
  const before = await storageSnapshot(page);
  const requests: string[] = [];
  const collect = (request: { url(): string }) => requests.push(request.url());
  page.on('request', collect);
  await installPreparationProbe(page);
  const opener = page.locator('[data-scenario-facilitator-context-action]');
  const dialog = page.locator('[data-facilitator-scenario-context]');
  try {
    await opener.click();
    await dialog.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(
      await dialog.locator('[data-scenario-context-disclosure]').count(),
      0,
      'Opening prepared bytes automatically'
    );
    assert.equal((await preparationEvidence(page)).calls, 0, 'Opening copied automatically');
    assert.deepEqual(await storageSnapshot(page), before, 'Opening preparation created run state');
    const close = dialog.getByRole('button', { name: 'Close facilitator context', exact: true });
    const closeBox = await close.boundingBox();
    assert.ok(closeBox && closeBox.width >= 44 && closeBox.height >= 44);
    await close.click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await opener.evaluate((element) => document.activeElement === element), true);
    await opener.click();
    await prepareAndConsent(page);
    await dialog.locator('[data-copy-scenario-context]').click();
    await dialog.getByText(/Full facilitator context copied\./).waitFor();
    const success = await preparationEvidence(page);
    profile.storage.preSessionCopy = { stage: 'pre-session-success-check', ...success };
    assert.equal(success.calls, 1, 'Pre-session clipboard call count');
    assert.equal(success.rawSourceUnchanged, true, 'Preparation changed raw saved source bytes');
    assert.equal(
      success.schemaSpellingMatches,
      true,
      'Native emitted root schema must normalize fixture3 to current3.0 only'
    );
    assert.equal(
      success.authoredContentUnchanged,
      true,
      'Canonical comparison changed another authored scalar or array'
    );
    assert.equal(
      success.markersPresent,
      true,
      'Complete Scenario member lost a synthetic future/notes/support marker'
    );
    assert.equal(success.complete, true, 'Pre-session completeness check');
    assert.equal(success.exact, true, 'Pre-session exact member/transfer digest check');

    await preparationProbeMode(page, true);
    await dialog.locator('[data-copy-scenario-context]').click();
    const fallback = dialog.locator('[data-scenario-context-fallback]');
    await fallback.waitFor({ state: 'visible' });
    const denied = await preparationEvidence(page, true);
    profile.storage.preSessionFallback = {
      stage: 'pre-session-fallback-check',
      ...denied,
      matchesSuccessfulDigest: denied.digest === success.digest,
    };
    assert.equal(denied.complete, true, 'Fallback completeness check');
    assert.equal(denied.exact, true, 'Fallback exact member/transfer digest check');
    assert.equal(
      denied.fallbackEqual,
      true,
      'Fallback bytes differ from attempted clipboard bytes'
    );
    assert.equal(
      denied.digest,
      success.digest,
      'Fallback transfer digest differs from authorized successful copy'
    );
    await fallback.getByRole('button', { name: 'Select all', exact: true }).click();
    assert.equal(
      await fallback.locator('textarea').evaluate((element) => {
        const value = element as HTMLTextAreaElement;
        return (
          document.activeElement === value &&
          value.selectionStart === 0 &&
          value.selectionEnd === value.value.length
        );
      }),
      true
    );
    await fallback.getByRole('button', { name: 'I copied', exact: true }).click();
    await dialog.getByText(/Manual copy acknowledged in this dialog only/).waitFor();
    await dialog.locator('[data-copy-scenario-context]').click();
    await fallback.waitFor({ state: 'visible' });
    await fallback.getByRole('button', { name: 'Select all', exact: true }).click();
    const selectedPayload = await fallback.locator('textarea').elementHandle();
    assert.ok(selectedPayload);
    const revocationConsent = dialog.locator('[data-scenario-context-consent]');
    const consentInitiallyChecked = await revocationConsent.isChecked();
    profile.storage.preSessionRevocation = {
      stage: 'before-native-click',
      consentInitiallyChecked,
    };
    assert.equal(consentInitiallyChecked, true, 'Revocation must begin with authorized consent');
    await revocationConsent.click();
    await revocationConsent.waitFor({ state: 'detached', timeout: TIMEOUT_MS });
    await dialog
      .getByText(/^Consent withdrawn\./)
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    profile.storage.preSessionRevocation = {
      stage: 'consent-removed',
      consentInitiallyChecked,
      consentRemoved: true,
    };
    assert.equal(await dialog.locator('[data-scenario-context-disclosure]').count(), 0);
    assert.equal(await dialog.locator('textarea').count(), 0);
    assert.equal(
      await selectedPayload.evaluate((element) => {
        const textarea = element as HTMLTextAreaElement;
        return (
          !textarea.isConnected &&
          textarea.value === '' &&
          textarea.selectionStart === 0 &&
          textarea.selectionEnd === 0
        );
      }),
      true,
      'Revoked detached fallback retained selected bytes'
    );
    await selectedPayload.dispose();
    assert.equal((await preparationEvidence(page)).calls, 3, 'Revocation copied again');

    await prepareAndConsent(page);
    // Same-tab synthetic source race: normal Copy must revalidate even without a storage event.
    await page.evaluate((scenarioId) => {
      const key = `cynario_scenario_${scenarioId}`;
      const source = JSON.parse(localStorage.getItem(key)!);
      source.meta.modified = '2026-09-08T00:00:00.000Z';
      localStorage.setItem(key, JSON.stringify(source));
    }, SCENARIO_ID);
    await dialog.locator('[data-copy-scenario-context]').click();
    await dialog
      .getByText(/saved Scenario changed|saved source or its handling changed/i)
      .waitFor();
    assert.equal((await preparationEvidence(page)).calls, 3, 'Stale source reached clipboard');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await opener.evaluate((element) => document.activeElement === element), true);
    await page.evaluate(
      (source) => localStorage.setItem(`cynario_scenario_${source.id}`, JSON.stringify(source)),
      fixture
    );

    // Seed only a fictional protected receipt; never fetch its reference URL.
    await page.evaluate(
      ({ scenarioId, created }) =>
        localStorage.setItem(
          `cynario_scenario_provenance_${scenarioId}`,
          JSON.stringify({
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId,
            sourceUrl: 'https://protected.example.test/synthetic.json',
            sourceId: 'synthetic',
            revision: 'one',
            originalScenarioId: 'synthetic-original',
            importedAt: created,
            publisher: { status: 'unsigned' },
          })
        ),
      { scenarioId: SCENARIO_ID, created: CREATED }
    );
    await opener.click();
    await prepareAndConsent(page);
    await dialog.locator('[data-copy-scenario-context]').click();
    const confirmation = page.getByRole('dialog', {
      name: 'Copy this protected-source facilitator preparation context?',
      exact: true,
    });
    await confirmation.waitFor({ state: 'visible' });
    assert.equal(await dialog.getAttribute('inert'), '');
    assert.equal(await page.locator('[role="dialog"][aria-modal="true"]:visible').count(), 1);
    assert.equal(
      await confirmation.evaluate((element) => element.contains(document.activeElement)),
      true
    );
    await page.keyboard.press('Escape');
    await confirmation.waitFor({ state: 'hidden' });
    await assertPreparationFocus(page);
    assert.equal(
      (await preparationEvidence(page)).calls,
      3,
      'Cancelled protection reached clipboard'
    );
    await prepareAndConsent(page);
    await preparationProbeMode(page, false);
    await dialog.locator('[data-copy-scenario-context]').click();
    await confirmation
      .getByRole('button', { name: 'Copy full facilitator context', exact: true })
      .click();
    await dialog.getByText(/Full facilitator context copied\./).waitFor();
    await assertPreparationFocus(page);
    assert.equal((await preparationEvidence(page)).calls, 4);
    await dialog.getByRole('button', { name: 'Close facilitator context', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await page.evaluate(
      (scenarioId) => localStorage.removeItem(`cynario_scenario_provenance_${scenarioId}`),
      SCENARIO_ID
    );
    assert.deepEqual(
      await storageSnapshot(page),
      before,
      'Pre-session actions wrote gameplay or live lineage'
    );
    assert.equal(
      await page.evaluate(() =>
        Object.keys(localStorage).some((key) =>
          key.startsWith('cynario_facilitation_ai_lineage_run_')
        )
      ),
      false
    );
    assert.equal(
      requests.filter((url) => /^https?:/.test(url) && new URL(url).origin !== BASE_ORIGIN).length,
      0,
      'Preparation issued an outside request'
    );
    profile.assertions.push(
      'Pre-session opening is inert; explicit complete digest-verified copy, exact denial fallback, selection/ack, revocation, stale source, protected confirmation and ordinary dismissal do not seed live authority'
    );
  } finally {
    page.off('request', collect);
    // Ordinary dismissal removes any synthetic manual payload before legacy failure capture.
    const confirmation = page.getByRole('dialog', {
      name: 'Copy this protected-source facilitator preparation context?',
      exact: true,
    });
    if (await confirmation.isVisible())
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
    if (await dialog.isVisible()) {
      const close = dialog.getByRole('button', { name: 'Close facilitator context', exact: true });
      if (await close.isEnabled()) await close.click();
    }
    await page.evaluate((source) => {
      localStorage.setItem(`cynario_scenario_${source.id}`, JSON.stringify(source));
      localStorage.removeItem(`cynario_scenario_provenance_${source.id}`);
    }, fixture);
    await disposePreparationProbe(page);
  }
}

async function runOrdinaryPlay(page: Page, profile: ProfileEvidence): Promise<void> {
  await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  const card = page.locator('.scenario-card').filter({ hasText: fixture.meta.title });
  await card.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(
    await card.getByRole('link', { name: 'Present', exact: true }).count(),
    0,
    'Scenario cards must not gain Present'
  );
  await card.locator(`[data-scenario-detail-link="${SCENARIO_ID}"]`).click();
  await page.waitForURL((url) => matchesScenarioRoute(url, '/scenarios/detail', SCENARIO_ID));
  const actionModule = page.locator('section[aria-labelledby="scenario-actions-heading"]');
  const play = actionModule.getByRole('link', { name: 'Play', exact: true });
  const present = actionModule.getByRole('link', { name: 'Present', exact: true });
  const aiFacilitation = actionModule.getByRole('link', {
    name: 'Live AI facilitation',
    exact: true,
  });
  assert.match((await play.getAttribute('href')) ?? '', /^\/player\?/);
  assert.equal(await present.getAttribute('href'), `/presenter?id=${SCENARIO_ID}`);
  await revealScenarioHomeAiActions(page);
  assert.equal(await aiFacilitation.getAttribute('href'), `/presenter?id=${SCENARIO_ID}&ai=1`);

  await provePreSessionPreparation(page, profile);
  await play.click();
  await page.waitForURL((url) => matchesScenarioRoute(url, '/player', SCENARIO_ID));
  await page
    .getByRole('heading', { level: 1, name: fixture.meta.title })
    .waitFor({ timeout: TIMEOUT_MS });
  await capture(page, profile, 'ordinary-player', 'before-choice');
  const ordinaryBody = await page.locator('body').innerText();
  assert.ok(
    ordinaryBody.includes(CHOICE_LABEL),
    `ordinary Player did not render ${CHOICE_LABEL}: ${ordinaryBody.slice(0, 1200)}`
  );
  await page
    .locator('[data-choice-id="investigate"]')
    .or(page.getByRole('button', { name: CHOICE_LABEL, exact: true }))
    .or(page.getByText(CHOICE_LABEL, { exact: true }))
    .first()
    .click();
  await page.getByText(MIDDLE_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  const ordinaryStorage = await storageSnapshot(page);
  assert.equal(
    ordinaryStorage.ordinaryPlayKeys.length,
    1,
    'ordinary Player must keep ordinary play log'
  );
  assert.deepEqual(
    ordinaryStorage.currentPointers,
    [],
    'ordinary Player wrote presentation current pointer'
  );
  assert.deepEqual(
    ordinaryStorage.facilitatedRuns,
    [],
    'ordinary Player wrote facilitated gameplay'
  );
  assert.deepEqual(ordinaryStorage.eventRuns, [], 'ordinary Player wrote presentation events');
  assert.deepEqual(ordinaryStorage.modeRuns, [], 'ordinary Player wrote presentation Mode state');
  assert.deepEqual(ordinaryStorage.timerRuns, [], 'ordinary Player wrote presentation timer');
  profile.storage.ordinary = ordinaryStorage;
  profile.assertions.push('Scenario Home separates Play and Present; cards have no Present');
  profile.assertions.push('ordinary Player behavior unchanged and presentation sidecars absent');

  await page
    .getByRole('link', { name: /Back to Scenario Home/ })
    .first()
    .click();
  await page.waitForURL((url) => matchesScenarioRoute(url, '/scenarios/detail', SCENARIO_ID));
}

async function provePreparedLiveRoundTrip(
  presenter: Page,
  profile: ProfileEvidence
): Promise<void> {
  const key = '__presenter_e2e_live_preparation';
  await presenter.evaluate((key) => {
    const authority = () =>
      JSON.stringify(
        Object.keys(localStorage)
          .filter((name) => /cynario_(?:facilitation_|presentation_|facilitated_)/.test(name))
          .sort()
          .map((name) => [name, localStorage.getItem(name)])
      );
    const panel = document.querySelector('[data-ai-facilitation-panel]');
    const disclosure = panel?.querySelector('[data-transfer-disclosure]');
    (window as unknown as Record<string, unknown>)[key] = {
      panel,
      disclosure,
      text: disclosure?.textContent,
      before: authority(),
      authority,
    };
  }, key);
  await installPreparationProbe(presenter);
  try {
    await presenter.locator('[data-prepare-without-participant]').click();
    const dialog = presenter.locator('[data-facilitator-scenario-context]');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await presenter.locator('[role="dialog"][aria-modal="true"]:visible').count(), 1);
    assert.equal(await presenter.locator('[data-ai-facilitation-panel]').isVisible(), false);
    await prepareAndConsent(presenter);
    await dialog.locator('[data-copy-scenario-context]').click();
    await dialog.getByText(/Full facilitator context copied\./).waitFor();
    const summary = await preparationEvidence(presenter);
    profile.storage.preparedLiveRoundTrip = { stage: 'prepared-live-copy-check', ...summary };
    assert.equal(summary.calls, 1, 'Prepared-live pre-session clipboard call count');
    assert.equal(summary.complete, true, 'Prepared-live pre-session completeness check');
    assert.equal(
      summary.exact,
      true,
      'Prepared-live pre-session exact member/transfer digest check'
    );
    await presenter.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await presenter.locator('[role="dialog"][aria-modal="true"]:visible').count(), 1);
    const intact = await presenter.evaluate((key) => {
      const state = (
        window as unknown as Record<
          string,
          { panel: Element; disclosure: Element; text: string; before: string; authority(): string }
        >
      )[key];
      return (
        state.panel === document.querySelector('[data-ai-facilitation-panel]') &&
        state.disclosure === document.querySelector('[data-transfer-disclosure]') &&
        state.disclosure.textContent === state.text &&
        state.before === state.authority()
      );
    }, key);
    assert.equal(
      intact,
      true,
      'Preparation remounted prepared live DOM or changed run/lineage authority'
    );
    assert.equal(
      await presenter
        .locator('[data-prepare-without-participant]')
        .evaluate((element) => document.activeElement === element),
      true
    );
    profile.storage.preparedLiveRoundTrip = {
      stage: 'prepared-live-round-trip-passed',
      ...summary,
    };
    profile.assertions.push(
      'Prepared Base survives preparation round trip in the same DOM with one active modal and unchanged live authority; pre-session copy does not seed Update'
    );
  } finally {
    await disposePreparationProbe(presenter);
    await presenter.evaluate((key) => Reflect.deleteProperty(window, key), key);
  }
}

async function proveAiFacilitationTransfer(
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence
): Promise<void> {
  await presenter.getByRole('button', { name: 'AI facilitation', exact: true }).click();
  const panel = presenter.locator('[data-ai-facilitation-panel]');
  await panel.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const prepareAndCopy = panel.getByRole('button', { name: 'Prepare & copy', exact: true });
  await assertActionButtonAppearance(prepareAndCopy, 'Prepare & copy');
  await panel
    .getByLabel('Ask (optional)')
    .fill('What should the facilitator ask the fictional response team next?');

  const transferRequests: string[] = [];
  const collectRequest = (request: { url(): string }) => transferRequests.push(request.url());
  presenter.on('request', collectRequest);
  await presenter.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          throw new DOMException('Denied by the Presenter E2E gate.', 'NotAllowedError');
        },
      },
    });
  });

  // What gets shared is visible before the single Prepare & copy action.
  const disclosure = await panel.locator('[data-facilitation-disclosure]').innerText();
  assert.ok(disclosure.includes('Includes exactly'));
  assert.ok(disclosure.includes('Excludes exactly'));
  assert.ok(disclosure.includes('Provider access'));
  assert.ok(disclosure.includes('none'));
  assert.ok(disclosure.includes('Network'));
  assert.ok(disclosure.includes('asset-binary-bytes'));
  for (const category of [
    'resolved-authored-variables-and-setup',
    'complete-current-retained-play-log-with-selected-choices-and-submitted-inputs',
    'recorded-capture-random-and-timer-values',
    'computed-values-and-bounded-availability-status',
    'full-durable-recorded-scene-decision-display-and-slide-history',
    'frozen-capture-time-and-exact-run-revisions',
  ]) {
    assert.ok(disclosure.includes(category), `Missing run-context disclosure: ${category}`);
  }

  assert.equal(
    await prepareAndCopy.isDisabled(),
    true,
    'Prepare & copy must require the What gets shared acknowledgement'
  );
  await panel.locator('[data-run-context-consent]').check();
  await prepareAndCopy.click();
  const fallback = panel.locator('[data-copy-fallback]');
  await fallback.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await panel.locator('[data-transfer-disclosure]').waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  await provePreparedLiveRoundTrip(presenter, profile);
  const payload = fallback.getByLabel('Exact facilitation transfer payload');
  const payloadText = await payload.inputValue();
  assert.ok(payloadText.startsWith('CYNARIO FACILITATION TRANSFER'));
  assert.match(payloadText, /^Format: cynario-facilitation-pack\/2$/m);
  assert.ok(payloadText.includes('=== BEGIN run/context.json (sha256-'));
  assert.ok(payloadText.includes(fixture.meta.title));
  assert.ok(payloadText.includes('A fictional service is unavailable'));
  await fallback.getByRole('button', { name: 'Select all', exact: true }).click();
  const selection = await payload.evaluate((element) => {
    const textarea = element as HTMLTextAreaElement;
    return {
      start: textarea.selectionStart,
      end: textarea.selectionEnd,
      length: textarea.value.length,
    };
  });
  assert.deepEqual(selection, { start: 0, end: payloadText.length, length: payloadText.length });
  await fallback.getByRole('button', { name: 'I copied', exact: true }).click();
  await panel.getByText(/Base context marked transferred/).waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  await panel
    .getByRole('heading', { name: 'Current-state update' })
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });

  const lineage = await presenter.evaluate((scenarioId) => {
    const keyPrefix = `cynario_facilitation_ai_lineage_run_${scenarioId}::`;
    const key = Object.keys(localStorage).find((candidate) => candidate.startsWith(keyPrefix));
    if (!key) return null;
    return JSON.parse(localStorage.getItem(key) ?? 'null') as {
      packId: string;
      baseDigest: string;
      lastUpdateSequence: number;
      lastUpdateDigest: string | null;
      status: string;
    } | null;
  }, SCENARIO_ID);
  assert.equal(lineage?.status, 'transferred');
  assert.ok(lineage);

  const advice = '**Ask for evidence first** <b>not markup</b>';
  const draft = 'Share only the fictional, participant-safe summary after facilitator review.';
  await panel.locator('[data-optional-advice-return] > summary').click();
  await panel.getByLabel('Facilitation response JSON').fill(
    JSON.stringify({
      format: 'cynario-facilitation-response/1',
      v: 1,
      accepted: {
        packId: lineage.packId,
        baseDigest: lineage.baseDigest,
        updateSequence: lineage.lastUpdateSequence,
        updateDigest: lineage.lastUpdateDigest,
      },
      facilitatorAdvice: advice,
      participantSafeDraft: draft,
      assumptions: [],
      uncertainties: [],
      sourceReferences: [{ member: 'scenario/complete.json' }],
      safetyFlags: [],
    })
  );
  await panel.getByRole('button', { name: 'Review pasted response', exact: true }).click();
  await panel
    .locator('[data-facilitator-advice]')
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok((await panel.locator('[data-facilitator-advice]').innerText()).includes(advice));
  assert.equal(await panel.locator('[data-facilitator-advice] b').count(), 0);
  assert.equal(await panel.getByLabel('Editable participant-safe draft').inputValue(), draft);
  const participantText = await participant.locator('body').innerText();
  assert.ok(!participantText.includes(advice));
  assert.ok(!participantText.includes(draft));
  assert.equal(await participant.locator('[data-ai-facilitation-panel]').count(), 0);

  presenter.off('request', collectRequest);
  const providerRequests = transferRequests.filter((url) => {
    if (!/^https?:/i.test(url)) return false;
    return new URL(url).origin !== new URL(BASE_URL).origin;
  });
  assert.deepEqual(providerRequests, [], 'AI facilitation initiated provider/network requests');
  await panel.getByRole('button', { name: 'Close AI facilitation', exact: true }).click();
  await panel.waitFor({ state: 'hidden', timeout: TIMEOUT_MS });
  assert.equal(
    await presenter
      .getByRole('button', { name: 'AI facilitation', exact: true })
      .evaluate((element) => document.activeElement === element),
    true,
    'AI facilitation close did not restore the opener focus'
  );
  profile.assertions.push(
    'AI facilitation requires deliberate Base transfer, exact disclosure, clipboard-denial acknowledgment, strict latest-coordinate response, Presenter-only plain text, and zero provider network'
  );
}

async function proveAiFacilitationStale(
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence
): Promise<void> {
  await presenter.getByRole('button', { name: 'AI facilitation', exact: true }).click();
  const panel = presenter.locator('[data-ai-facilitation-panel]');
  await panel.locator('[data-response-stale]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok((await panel.locator('[data-response-stale]').innerText()).includes('same run'));
  const advice = await panel.locator('[data-facilitator-advice]').innerText();
  const draft = await panel.getByLabel('Editable participant-safe draft').inputValue();
  const participantText = await participant.locator('body').innerText();
  assert.ok(!participantText.includes(advice));
  assert.ok(!participantText.includes(draft));
  await assertNoOverflow(presenter, `${profile.profile} AI facilitation panel`);
  await panel.getByRole('button', { name: 'Close AI facilitation', exact: true }).click();
  profile.assertions.push(
    'same-run AI advice is labeled stale after confirmed coordinates advance'
  );
}

async function assertActionButtonAppearance(control: Locator, label: string): Promise<void> {
  const appearance = await control.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    let ancestor = element.parentElement;
    let ancestorBackgroundColor = 'rgba(0, 0, 0, 0)';
    while (ancestor) {
      ancestorBackgroundColor = getComputedStyle(ancestor).backgroundColor;
      if (ancestorBackgroundColor !== 'rgba(0, 0, 0, 0)') break;
      ancestor = ancestor.parentElement;
    }
    return {
      ancestorBackgroundColor,
      backgroundColor: style.backgroundColor,
      borderColor: style.borderColor,
      borderStyle: style.borderStyle,
      borderWidth: style.borderWidth,
      cursor: style.cursor,
      disabled: element instanceof HTMLButtonElement ? element.disabled : false,
      display: style.display,
      height: rect.height,
    };
  });
  assert.ok(appearance.height >= 44, `${label} is shorter than the 44px action floor`);
  assert.notEqual(appearance.display, 'inline', `${label} still renders like plain text`);
  const transparent = (color: string): boolean =>
    color === 'rgba(0, 0, 0, 0)' || color === 'transparent';
  const distinctSurface =
    !transparent(appearance.backgroundColor) &&
    appearance.backgroundColor !== appearance.ancestorBackgroundColor;
  const distinctBorder =
    appearance.borderStyle !== 'none' &&
    appearance.borderWidth !== '0px' &&
    !transparent(appearance.borderColor) &&
    appearance.borderColor !== appearance.backgroundColor;
  assert.ok(
    distinctSurface || distinctBorder,
    `${label} has neither a distinct surface nor a visible boundary`
  );
  assert.equal(
    appearance.cursor,
    appearance.disabled ? 'not-allowed' : 'pointer',
    `${label} does not signal its action state`
  );
}

async function openParticipant(
  context: BrowserContext,
  presenter: Page,
  profile: ProfileEvidence,
  mockPopupBlocker: boolean
): Promise<Page> {
  const start = presenter.getByRole('button', {
    name: /Start presentation and open participant|Reopen presentation and open participant/,
  });
  await assertActionButtonAppearance(start, 'Start or reopen presentation');
  profile.assertions.push('primary launch action is visibly button-like and at least 44px tall');
  if (mockPopupBlocker) {
    await start.click();
    await presenter
      .getByText('The participant window could not be opened.', { exact: true })
      .waitFor({
        state: 'visible',
        timeout: TIMEOUT_MS,
      });
    const manual = presenter.getByRole('link', { name: 'Open participant manually', exact: true });
    assert.equal(await manual.getAttribute('target'), 'cynario-participant');
    await capture(presenter, profile, 'presenter', 'mocked-popup-blocked');
    profile.assertions.push(
      'mocked one-shot popup blocker exposed Retry and named manual fallback'
    );

    const popupPromise = context.waitForEvent('page', { timeout: TIMEOUT_MS });
    await presenter.getByRole('button', { name: 'Retry', exact: true }).click();
    return popupPromise;
  }

  const popupPromise = context.waitForEvent('page', { timeout: TIMEOUT_MS });
  await start.click();
  return popupPromise;
}

async function exerciseCorePresenterFlow(
  context: BrowserContext,
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence,
  diagnosticLabel = 'participant'
): Promise<void> {
  attachDiagnostics(participant, profile.profile, diagnosticLabel, profile.diagnostics);
  await participant.waitForLoadState('domcontentloaded');
  await presenter
    .getByText('Participant: connected', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  await waitForProjection(presenter, START_TITLE);
  await participant.getByText(START_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  await participantIsLocked(participant);

  const presenterText = await presenter.locator('body').innerText();
  const participantText = await participant.locator('body').innerText();
  assert.ok(presenterText.includes(PRESENTER_NOTES), 'Presenter Notes must remain visible');
  const worldReference = presenter.getByRole('region', { name: 'World reference', exact: true });
  await worldReference.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const currentSceneGuidance = worldReference.locator('details[data-current-scene-guidance]');
  assert.equal(await currentSceneGuidance.count(), 1, 'Current Scene guidance must be unique');
  assert.equal(
    await currentSceneGuidance.getAttribute('open'),
    null,
    'Current Scene guidance must start closed'
  );
  assert.ok(!presenterText.includes(PERSPECTIVE), 'Closed disclosure must hide Perspective');
  assert.ok(!presenterText.includes(AI_GUIDANCE), 'Closed disclosure must hide guidance');
  assert.ok(
    !participantText.includes(PRESENTER_NOTES),
    'Participant exposed Notes before disclosure'
  );
  assert.ok(
    !participantText.includes(PERSPECTIVE),
    'Participant exposed Perspective before disclosure'
  );
  assert.ok(
    !participantText.includes(AI_GUIDANCE),
    'Participant exposed guidance before disclosure'
  );

  const guidanceSummary = currentSceneGuidance.locator(':scope > summary');
  await guidanceSummary.click();
  assert.notEqual(
    await currentSceneGuidance.getAttribute('open'),
    null,
    'Native summary must open Current Scene guidance'
  );
  for (const [label, value] of [
    ['Perspective', PERSPECTIVE],
    ['guidance', AI_GUIDANCE],
  ] as const) {
    const content = currentSceneGuidance.getByText(value, { exact: true });
    assert.equal(await content.count(), 1, `Disclosed ${label} must be unique`);
    await content.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(
      await content.innerText(),
      value,
      `Disclosed ${label} must retain exact plain text`
    );
    assert.equal(
      await content.locator('*').count(),
      0,
      `Disclosed ${label} must not render markup`
    );
  }
  const participantAfterDisclosure = await participant.locator('body').innerText();
  assert.ok(
    !participantAfterDisclosure.includes(PRESENTER_NOTES),
    'Participant exposed Notes after disclosure'
  );
  assert.ok(
    !participantAfterDisclosure.includes(PERSPECTIVE),
    'Participant exposed Perspective after disclosure'
  );
  assert.ok(
    !participantAfterDisclosure.includes(AI_GUIDANCE),
    'Participant exposed guidance after disclosure'
  );
  await guidanceSummary.click();
  assert.equal(
    await currentSceneGuidance.getAttribute('open'),
    null,
    'Native summary must restore closed Current Scene guidance'
  );
  profile.assertions.push(
    'Notes remain Presenter-only; Perspective and AI guidance use opt-in Presenter-only plain-text disclosure'
  );

  assert.ok(presenterText.includes('Paused'), 'timer must start paused');
  const timerStart = presenter.getByRole('button', { name: 'Start', exact: true });
  await assertActionButtonAppearance(timerStart, 'Timer Start');
  await assertActionButtonAppearance(
    presenter.getByRole('button', { name: 'Pause', exact: true }),
    'Timer Pause'
  );
  await assertActionButtonAppearance(
    presenter.getByRole('button', { name: 'Reset', exact: true }),
    'Timer Reset'
  );
  await timerStart.click();
  await presenter.getByText('Running', { exact: true }).waitFor();
  await presenter.getByRole('button', { name: 'Pause', exact: true }).click();
  await presenter.getByText('Paused', { exact: true }).waitFor();
  await presenter.getByRole('button', { name: 'Reset', exact: true }).click();
  assert.ok((await presenter.locator('body').innerText()).includes('00:00:00'));
  profile.assertions.push('timer starts paused and Start/Pause/Reset work');

  await capture(presenter, profile, 'presenter', 'initial-confirmed');
  await capture(participant, profile, diagnosticLabel, 'initial-locked');
  await installPendingObserver(presenter);
  await presenter.getByRole('button', { name: CHOICE_LABEL, exact: true }).click();
  await waitForProjection(presenter, MIDDLE_TITLE);
  await participant.getByText(MIDDLE_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  await participantInlineIsLocked(participant);
  const observations = await pendingEvidence(presenter);
  assert.ok(
    observations.some((item) => item.pending && item.title === START_TITLE),
    `pending state did not retain ${START_TITLE}: ${JSON.stringify(observations)}`
  );
  profile.assertions.push('pending command retained the previous confirmed projection');

  const eventHistory = presenter.locator('details[data-presenter-event-history]');
  assert.equal(await eventHistory.count(), 1, 'Presenter must expose one event-history disclosure');
  assert.equal(await eventHistory.getAttribute('open'), null, 'Event history must start closed');
  const eventHistorySummary = eventHistory.locator(':scope > summary');
  await eventHistorySummary.click();
  assert.notEqual(
    await eventHistory.getAttribute('open'),
    null,
    'Native summary must open event history'
  );
  const eventList = eventHistory.locator(':scope > ol');
  assert.equal(
    await eventList.count(),
    1,
    'Open event history must expose one confirmed event list'
  );
  await eventList.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const trailAfterChoice = await eventList.innerText();
  assert.ok(
    trailAfterChoice.includes(`Scene shown: ${START_TITLE}`),
    'Visible event history lost the initial Scene shown label'
  );
  assert.ok(
    trailAfterChoice.includes(`Decision shown: ${START_TITLE}`),
    'Visible event history lost the initial Decision shown label'
  );
  assert.ok(
    trailAfterChoice.includes(`Scene shown: ${MIDDLE_TITLE}`),
    'Visible event history lost the confirmed next Scene shown label'
  );

  await injectProtocolNoise(presenter, participant, MIDDLE_TITLE, profile);
  const pageCountBeforeFocus = context.pages().filter((page) => !page.isClosed()).length;
  await presenter.getByRole('button', { name: 'Focus participant', exact: true }).click();
  assert.equal(
    context.pages().filter((page) => !page.isClosed()).length,
    pageCountBeforeFocus,
    'Focus participant created a second page/writer'
  );
  profile.assertions.push('stable named-window focus creates no second participant writer');

  await presenter.getByRole('button', { name: 'Back', exact: true }).click();
  await waitForProjection(presenter, START_TITLE);
  await presenter.getByRole('button', { name: CHOICE_LABEL, exact: true }).click();
  await waitForProjection(presenter, MIDDLE_TITLE);
  await presenter.getByRole('button', { name: INLINE_LABEL, exact: true }).click();
  await waitForProjection(presenter, SLIDES_TITLE);
  await waitForSlidesSlide(presenter, 1);
  await participant.getByText(SLIDES_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  const participantFrame = participant.locator('iframe[title="Slide deck"]');
  await participantFrame.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(await participantFrame.getAttribute('sandbox'), 'allow-scripts');
  const participantImage = participantFrame
    .contentFrame()
    .getByRole('img', { name: 'Fictional status diagram', exact: true });
  await participantImage.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.match(
    (await participantImage.getAttribute('src')) ?? '',
    /^data:image\/gif;base64,/,
    'Participant Player must retain authored safe inline media'
  );
  assert.equal(
    await presenter.locator('iframe[sandbox~="allow-scripts"]').count(),
    0,
    'Presenter must not duplicate participant-style Reveal frames'
  );
  const slidesCollection = presenter.getByRole('region', { name: 'Slides', exact: true });
  await slidesCollection.locator('[data-view="list"]').waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  const slideList = slidesCollection.getByRole('button', { name: 'Slide list', exact: true });
  const slideGrid = slidesCollection.getByRole('button', { name: 'Slide grid', exact: true });
  assert.equal(await slideList.getAttribute('aria-pressed'), 'true');
  assert.equal(await slideGrid.getAttribute('aria-pressed'), 'false');
  assert.equal(
    await presenter.locator('iframe[data-slide-thumbnail]').count(),
    0,
    'Default Presenter List must not mount thumbnail iframes'
  );
  await slideGrid.click();
  await slidesCollection.locator('[data-view="grid"]').waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  assert.equal(await slideGrid.getAttribute('aria-pressed'), 'true');
  assert.equal(await slideList.getAttribute('aria-pressed'), 'false');
  await presenter.waitForFunction(
    () => document.querySelectorAll('iframe[data-slide-thumbnail]').length === 3,
    undefined,
    { timeout: TIMEOUT_MS }
  );
  const thumbnailFrames = presenter.locator('iframe[data-slide-thumbnail]');
  assert.equal(await thumbnailFrames.count(), 3, 'Presenter must render three static thumbnails');
  const thumbnailTexts: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    const thumbnail = thumbnailFrames.nth(index);
    assert.equal(await thumbnail.getAttribute('sandbox'), '');
    thumbnailTexts.push(await thumbnail.contentFrame().locator('body').innerText());
  }
  const initialSlidesText = await presenter.locator('body').innerText();
  const confirmedPreviews = presenter.locator('[data-confirmed-slides-previews]');
  const currentPreview = presenter
    .getByRole('heading', { name: 'Current slide', exact: true })
    .locator('..')
    .locator('..');
  const nextDisclosure = confirmedPreviews.locator('details[data-next-slide-preview]');
  assert.equal(
    await nextDisclosure.count(),
    1,
    'Confirmed previews must expose one Next disclosure'
  );
  assert.equal(await nextDisclosure.getAttribute('open'), null, 'Next preview must start closed');
  await nextDisclosure.locator(':scope > summary').click();
  assert.notEqual(
    await nextDisclosure.getAttribute('open'),
    null,
    'Native summary must open Next preview'
  );
  const nextPreview = nextDisclosure.locator('[data-presenter-display-surface="next-slide"]');
  assert.equal(
    await nextPreview.count(),
    1,
    'Open Next disclosure must expose one preview surface'
  );
  await nextPreview.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    (await currentPreview.innerText()).includes(CURRENT_SLIDE_TEXT),
    'Current preview did not render the resolved runtime status'
  );
  assert.ok(
    !(await currentPreview.innerText()).includes('{{ slideStatus }}'),
    'Current preview exposed the unresolved authored binding'
  );
  assert.ok(
    (await nextPreview.innerText()).includes(NEXT_SLIDE_TEXT),
    'Next preview did not render the participant-confirmed next surface'
  );
  assert.ok(
    !(await nextPreview.innerText()).includes(NEXT_FRAGMENT_TEXT),
    'Next slide preview exposed a future step'
  );
  assert.equal(await nextPreview.locator('.fragment, [data-fragment-index]').count(), 0);
  assert.ok(
    (await currentPreview.innerText()).includes('[Image omitted]'),
    'Current preview did not honestly mark omitted media'
  );
  assert.equal(
    await currentPreview
      .locator('img, picture, video, audio, iframe, embed, object, canvas, svg, source, track')
      .count(),
    0
  );
  assert.ok(!(await currentPreview.innerHTML()).includes('data:image'));
  assert.ok(initialSlidesText.includes(CURRENT_SLIDE_NOTE), 'Current slide note was missing');
  assert.ok(
    thumbnailTexts.some((text) => text.toLowerCase().includes('{{ slidestatus }}')),
    'Static collection did not retain the authored unresolved binding'
  );
  assert.ok(
    thumbnailTexts.some((text) => text.includes('[Image omitted]')),
    'Static collection did not replace authored media'
  );
  assert.ok(
    !thumbnailTexts.some((text) => text.includes('data:image')),
    'Static collection exposed inline media bytes'
  );
  assert.ok(
    !thumbnailTexts.some((text) => text.includes('media.invalid')),
    'Static collection exposed a remote media host'
  );
  assert.ok(!initialSlidesText.includes('media.invalid'), 'Presenter exposed a remote media host');
  assert.equal(await confirmedPreviews.count(), 1);
  assert.equal(await presenter.locator('progress, [aria-label="Scenario completion"]').count(), 0);
  assert.ok(!initialSlidesText.includes('%'), 'Presenter exposed a completion percentage');
  const previousAtFirstSlide = presenter
    .getByRole('region', { name: 'Presenter controls', exact: true })
    .getByRole('navigation', { name: 'Slide navigation', exact: true })
    .getByRole('button', { name: 'Previous slide', exact: true });
  assert.equal(
    await previousAtFirstSlide.count(),
    1,
    'First slide must retain one Previous control'
  );
  await previousAtFirstSlide.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(
    await previousAtFirstSlide.isDisabled(),
    true,
    'First slide Previous must be disabled'
  );
  assert.equal(await presenter.getByRole('button', { name: 'Back', exact: true }).count(), 1);
  profile.assertions.push(
    'participant-confirmed media-free Current/Next semantic previews, static authored media placeholders, notes, and opaque participant iframe rendered'
  );

  await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
  await waitForSlidesSlide(presenter, 2);
  const slidesPending = await pendingEvidence(presenter);
  assert.ok(
    slidesPending.some((item) => item.pending && item.surface === 'Slide 1 of 3'),
    `Slides pending state did not retain Slide 1: ${JSON.stringify(slidesPending)}`
  );
  assert.equal(
    await presenter.getByRole('button', { name: 'Previous slide', exact: true }).count(),
    1
  );
  assert.equal(await presenter.getByRole('button', { name: 'Back', exact: true }).count(), 0);
  const opaqueSlidesFrames = participant
    .frames()
    .filter((frame) => frame !== participant.mainFrame());
  assert.equal(opaqueSlidesFrames.length, 1, 'Participant must retain one opaque Slides frame');
  const participantSecondSlide = opaqueSlidesFrames[0];
  assert.ok(participantSecondSlide, 'Participant second-slide frame is missing');
  await participantSecondSlide
    .getByRole('heading', { name: NEXT_SLIDE_TEXT, exact: true })
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    !(await participantSecondSlide.locator('body').innerText()).includes(NEXT_FRAGMENT_TEXT)
  );
  assert.equal(
    await participantSecondSlide.locator('.fragment, [data-fragment-index]').count(),
    0,
    'Participant surface must neutralize unsupported fragment state'
  );
  const confirmedSecondPreview = presenter.locator('[data-current-slide-preview]');
  assert.ok(!(await confirmedSecondPreview.innerText()).includes(NEXT_FRAGMENT_TEXT));
  assert.equal(await confirmedSecondPreview.locator('.fragment, [data-fragment-index]').count(), 0);
  await participantSecondSlide.evaluate(() => {
    window.parent.postMessage(
      { type: 'reveal-slidechanged', horizontal: 99, vertical: 99, forged: true },
      '*'
    );
  });
  await participant.waitForTimeout(150);
  await waitForSlidesSlide(presenter, 2);
  profile.assertions.push(
    'pending retains the prior surface and forged authored-frame messages are inert'
  );

  await presenter.getByRole('button', { name: 'Previous slide', exact: true }).click();
  await waitForSlidesSlide(presenter, 1);
  await presenter.getByRole('button', { name: 'Back', exact: true }).click();
  await waitForProjection(presenter, MIDDLE_TITLE);
  await presenter.getByRole('button', { name: INLINE_LABEL, exact: true }).click();
  await waitForProjection(presenter, SLIDES_TITLE);
  await waitForSlidesSlide(presenter, 1);
  profile.assertions.push('gameplay Back re-entry creates a fresh Slides occurrence at H1 / V1');

  await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
  await waitForSlidesSlide(presenter, 2);
  await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
  await presenter.getByText('Step 2 of 2', { exact: true }).waitFor();
  assert.ok((await confirmedSecondPreview.innerText()).includes(NEXT_FRAGMENT_TEXT));
  await participant.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
  await waitForSlidesSlide(presenter, 2);
  await participant
    .frameLocator('iframe[title="Slide deck"][data-interaction-locked]')
    .getByText(NEXT_FRAGMENT_TEXT, { exact: true })
    .waitFor();
  await presenter
    .getByText('Participant: connected', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
  await waitForSlidesSlide(presenter, 3);
  const beforeSlidesReload = await storageSnapshot(participant);
  const beforeMode = beforeSlidesReload.modeRuns.at(-1);
  const beforeEventCount = beforeSlidesReload.eventRuns.reduce((sum, run) => sum + run.count, 0);
  assert.deepEqual(
    beforeMode && {
      sceneId: beforeMode.sceneId,
      horizontal: beforeMode.horizontal,
      vertical: beforeMode.vertical,
    },
    { sceneId: 'slides', horizontal: 1, vertical: 0 }
  );
  await participant.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
  await presenter
    .getByText('Participant: connected', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  await waitForProjection(presenter, SLIDES_TITLE);
  await waitForSlidesSlide(presenter, 3);
  const afterSlidesReload = await storageSnapshot(participant);
  assert.equal(
    afterSlidesReload.eventRuns.reduce((sum, run) => sum + run.count, 0),
    beforeEventCount,
    'exact Slides reload appended a duplicate slide event'
  );
  const afterMode = afterSlidesReload.modeRuns.at(-1);
  assert.deepEqual(
    afterMode && {
      revision: afterMode.revision,
      sceneId: afterMode.sceneId,
      horizontal: afterMode.horizontal,
      vertical: afterMode.vertical,
    },
    beforeMode && {
      revision: beforeMode.revision,
      sceneId: beforeMode.sceneId,
      horizontal: beforeMode.horizontal,
      vertical: beforeMode.vertical,
    }
  );
  profile.assertions.push('exact participant reload restores final H/V and dedupes slide.shown');

  const finalSlidesText = await presenter.locator('body').innerText();
  assert.ok(finalSlidesText.includes(FINAL_SLIDE_TEXT));
  assert.equal(
    await presenter.getByRole('heading', { name: 'Current subslide notes', exact: true }).count(),
    0,
    'Final slide without a subslide note must omit its notes heading'
  );
  assert.ok(
    !finalSlidesText.includes(CURRENT_SLIDE_NOTE),
    'Final slide retained a stale subslide note'
  );
  assert.ok(
    !finalSlidesText.includes('No notes for the current subslide.'),
    'Final slide must not restore the removed empty-note placeholder'
  );
  const wholeSceneNote = presenter
    .getByRole('region', { name: 'Presenter notes', exact: true })
    .getByText('Whole-Scene presenter note: keep the briefing concise.', { exact: true });
  assert.equal(
    await wholeSceneNote.count(),
    1,
    'Final slide must retain the Whole-Scene presenter note'
  );
  await wholeSceneNote.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const nextAtFinalSlide = presenter
    .getByRole('region', { name: 'Presenter controls', exact: true })
    .getByRole('navigation', { name: 'Slide navigation', exact: true })
    .getByRole('button', { name: 'Next slide', exact: true });
  assert.equal(await nextAtFinalSlide.count(), 1, 'Final slide must retain one Next control');
  await nextAtFinalSlide.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(await nextAtFinalSlide.isDisabled(), true, 'Final slide Next must be disabled');
  await presenter.getByRole('button', { name: SLIDE_EXIT_LABEL, exact: true }).click();
  await waitForProjection(presenter, CONTINUE_TITLE);
  await presenter.getByRole('button', { name: 'Continue', exact: true }).click();
  await waitForProjection(presenter, END_TITLE);
  await participant.getByText(END_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  const completedPresenterText = await presenter.locator('body').innerText();
  assert.ok(completedPresenterText.includes('Complete'));
  assert.equal(
    await eventHistory.count(),
    1,
    'Completion must retain one event-history disclosure'
  );
  if ((await eventHistory.getAttribute('open')) === null) await eventHistorySummary.click();
  assert.notEqual(
    await eventHistory.getAttribute('open'),
    null,
    'Completion event history must be open'
  );
  assert.equal(await eventList.count(), 1, 'Completion must expose one confirmed event list');
  await eventList.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const completedTrail = await eventList.innerText();
  assert.ok(
    completedTrail.includes(`Slide shown: ${SLIDES_TITLE} (H1 / V2)`),
    'Visible completion history lost the H1 / V2 slide event'
  );
  assert.ok(
    completedTrail.includes(`Slide shown: ${SLIDES_TITLE} (H2 / V1)`),
    'Visible completion history lost the H2 / V1 slide event'
  );
  profile.assertions.push(
    'Decision, Slides Next/Previous/Back/reload/final exit, Continue, completion, and confirmed trail exercised'
  );
  await capture(presenter, profile, 'presenter', 'completed');
  await capture(participant, profile, diagnosticLabel, 'completed');
}

async function proveParticipantReload(
  context: BrowserContext,
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence
): Promise<boolean> {
  const proof = profile.reloadProofs.participant;
  const beforePageCount = context.pages().filter((page) => !page.isClosed()).length;
  const [beforeParticipant, beforePresenter, baseline, presenterTrace] = await Promise.all([
    protocolBinding(participant),
    presenterCheckpoint(presenter),
    protocolTraceBaseline(presenter, participant),
    protocolTransitions(presenter),
  ]);
  const previousReady = [...presenterTrace]
    .reverse()
    .find(
      (transition) =>
        transition.type === 'READY' &&
        transition.sourceWindowName === 'cynario-participant' &&
        transition.runId === beforeParticipant.runId &&
        transition.sessionNonce === beforeParticipant.sessionNonce
    );
  proof.before = {
    participant: beforeParticipant,
    presenter: beforePresenter,
    participantInstanceId: previousReady?.participantInstanceId ?? null,
    title: END_TITLE,
  };

  try {
    assert.equal(
      beforeParticipant.runFailed,
      false,
      'participant reload prerequisite checkpoint was already failed'
    );
    await participant.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
    const transitions = await waitForReloadProtocolSequence(
      presenter,
      participant,
      baseline,
      beforeParticipant,
      beforeParticipant.lastConfirmedCommandId
    );
    await participant.getByText(END_TITLE, { exact: true }).waitFor({ timeout: 15_000 });
    await waitForProjection(presenter, END_TITLE);

    const [afterParticipant, afterPresenter] = await Promise.all([
      protocolBinding(participant),
      presenterCheckpoint(presenter),
    ]);
    assert.deepEqual(
      {
        scenarioId: afterParticipant.scenarioId,
        runId: afterParticipant.runId,
        sessionNonce: afterParticipant.sessionNonce,
      },
      {
        scenarioId: beforeParticipant.scenarioId,
        runId: beforeParticipant.runId,
        sessionNonce: beforeParticipant.sessionNonce,
      }
    );
    assert.equal(afterParticipant.lastHandledCommandId, beforeParticipant.lastHandledCommandId);
    assert.equal(afterParticipant.lastConfirmedCommandId, beforeParticipant.lastConfirmedCommandId);
    assert.equal(afterParticipant.runFailed, beforeParticipant.runFailed);
    assert.ok(
      afterParticipant.facilitatedRevision >= beforeParticipant.facilitatedRevision,
      'participant reload regressed the facilitated revision'
    );
    assert.equal(afterParticipant.modeStateRevision, beforeParticipant.modeStateRevision);
    assert.equal(afterPresenter.runId, beforePresenter.runId);
    assert.equal(afterPresenter.sessionNonce, beforePresenter.sessionNonce);
    assert.equal(afterPresenter.lastIssuedCommandId, beforePresenter.lastIssuedCommandId);
    assert.equal(afterPresenter.confirmedCommandId, beforePresenter.confirmedCommandId);
    assert.equal(afterPresenter.modeStateRevision, beforePresenter.modeStateRevision);
    assert.equal(afterPresenter.pendingCommandId, beforePresenter.pendingCommandId);
    assert.equal(
      transitions.some((transition) => transition.type === 'COMMAND'),
      false,
      'participant reload resent a command'
    );
    const ready = transitions.find((transition) => transition.type === 'READY')!;
    const claim = transitions.find((transition) => transition.type === 'CLAIM')!;
    const snapshot = transitions.find(
      (transition) =>
        transition.type === 'SNAPSHOT' &&
        transition.confirmedCommandId === beforeParticipant.lastConfirmedCommandId
    )!;
    assert.equal(ready.sourceWindowName, 'cynario-participant');
    assert.equal(claim.sourceMatchesOpener, true);
    assert.notEqual(
      claim.documentId,
      baseline.participantDocumentId,
      'participant reload proof used the outgoing participant document'
    );
    assert.equal(snapshot.runId, beforeParticipant.runId);
    assert.equal(snapshot.sessionNonce, beforeParticipant.sessionNonce);
    assert.equal(
      context.pages().filter((page) => !page.isClosed()).length,
      beforePageCount,
      'participant reload created a second page/writer'
    );

    proof.status = 'passed';
    proof.transitions = transitions;
    proof.after = {
      participant: afterParticipant,
      presenter: afterPresenter,
      participantInstanceId: ready.participantInstanceId,
      presenterInstanceId: claim.presenterInstanceId,
      title: await currentProjectionTitle(presenter),
    };
    profile.assertions.push(
      'participant reload proves new READY→CLAIM→SNAPSHOT, exact binding/counters, and no command resend'
    );
    await capture(presenter, profile, 'presenter', 'participant-reload-restored');
    await capture(participant, profile, 'participant', 'reload-restored');
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    proof.status = 'failed';
    proof.failure = message;
    proof.transitions = [
      ...(await protocolTransitions(presenter)).slice(baseline.presenterCount),
      ...(await protocolTransitions(participant)).slice(baseline.participantCount),
    ];
    proof.after = {
      presenterBody: (await presenter.locator('body').innerText()).slice(0, 800),
      participantBody: (await participant.locator('body').innerText()).slice(0, 800),
    };
    await capture(presenter, profile, 'presenter', 'participant-reload-proof-failure');
    await capture(participant, profile, 'participant', 'participant-reload-proof-failure');
    profile.behaviorFailures.push(`participant reload proof failed: ${message}`);
    return false;
  }
}

async function establishPresenterReloadState(
  context: BrowserContext,
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence
): Promise<void> {
  attachDiagnostics(
    participant,
    profile.profile,
    'participant-presenter-proof',
    profile.diagnostics
  );
  await participant.waitForLoadState('domcontentloaded');
  await presenter
    .getByText('Participant: connected', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });
  await waitForProjection(presenter, START_TITLE);
  await participant.getByText(START_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  await participantIsLocked(participant);
  await presenter.getByRole('button', { name: CHOICE_LABEL, exact: true }).click();
  await waitForProjection(presenter, MIDDLE_TITLE);
  await participant.getByText(MIDDLE_TITLE, { exact: true }).waitFor({ timeout: TIMEOUT_MS });
  assert.equal(context.pages().filter((page) => !page.isClosed()).length, 2);
  profile.assertions.push('independent presenter-reload run established healthy before reload');
  await capture(presenter, profile, 'presenter-proof', 'healthy-before-reload');
  await capture(participant, profile, 'participant-presenter-proof', 'healthy-before-reload');
}

function stripUrlFragment(page: Page): string {
  return page.url().replace(/#.*$/, '');
}

/**
 * Bounded, synthetic-only DOM readout used solely for diagnosing a close/reopen/Start-new
 * tail failure. Reads only known public UI text/roles already exercised elsewhere in this
 * file (no localStorage/sessionStorage, no broad page dumps).
 */
async function closeReopenDomSignals(presenter: Page): Promise<{
  fatalVisible: boolean;
  invalidatedVisible: boolean;
  runIssueText: string | null;
  confirmNewVisible: boolean;
  startNewButtonVisible: boolean;
  reopenParticipantButtonVisible: boolean;
  participantConnectedVisible: boolean;
}> {
  const empty = {
    fatalVisible: false,
    invalidatedVisible: false,
    runIssueText: null,
    confirmNewVisible: false,
    startNewButtonVisible: false,
    reopenParticipantButtonVisible: false,
    participantConnectedVisible: false,
  };
  if (presenter.isClosed()) return empty;
  const [
    fatalVisible,
    invalidatedVisible,
    confirmNewVisible,
    startNewButtonVisible,
    reopenParticipantButtonVisible,
    participantConnectedVisible,
  ] = await Promise.all([
    presenter
      .getByRole('alert')
      .filter({ hasText: 'Presenter unavailable' })
      .isVisible()
      .catch(() => false),
    presenter
      .locator('[data-presenter-invalidated]')
      .isVisible()
      .catch(() => false),
    presenter
      .getByLabel('Start new presentation confirmation')
      .isVisible()
      .catch(() => false),
    presenter
      .getByRole('button', { name: 'Start new', exact: true })
      .isVisible()
      .catch(() => false),
    presenter
      .getByRole('button', { name: 'Reopen participant', exact: true })
      .isVisible()
      .catch(() => false),
    presenter
      .getByText('Participant: connected', { exact: true })
      .isVisible()
      .catch(() => false),
  ]);
  const runIssueText = await presenter
    .locator('[data-presenter-invalidated] p, section[role="alert"] p')
    .first()
    .textContent()
    .catch(() => null);
  return {
    fatalVisible,
    invalidatedVisible,
    runIssueText: runIssueText?.trim().slice(0, 800) || null,
    confirmNewVisible,
    startNewButtonVisible,
    reopenParticipantButtonVisible,
    participantConnectedVisible,
  };
}

type LifecycleAdmissionCheckpoint =
  | 'removal-first-before-confirmations'
  | 'removal-first-before-remove-admission'
  | 'removal-first-after-old-run-removed'
  | 'removal-first-before-fresh-start'
  | 'removal-first-after-fresh-start'
  | 'removal-first-after-stale-window-resume'
  | 'start-first-before-confirmations'
  | 'start-first-before-start-admission'
  | 'start-first-after-new-run-selected'
  | 'start-first-before-stale-remove'
  | 'start-first-after-stale-remove';

async function waitForDifferentCurrentPresentationRun(
  page: Page,
  previousRunId: string
): Promise<string> {
  const handle = await page.waitForFunction(
    ({ scenarioId, previousRunId: previous }) => {
      try {
        const raw = localStorage.getItem(
          `cynario_presentation_current_${encodeURIComponent(scenarioId)}`
        );
        const parsed = raw ? (JSON.parse(raw) as { runId?: unknown }) : null;
        return typeof parsed?.runId === 'string' && parsed.runId !== previous
          ? parsed.runId
          : false;
      } catch {
        return false;
      }
    },
    { scenarioId: SCENARIO_ID, previousRunId },
    { timeout: TIMEOUT_MS }
  );
  const runId = await handle.jsonValue();
  await handle.dispose();
  assert.equal(typeof runId, 'string', 'a different current presentation run was not selected');
  return runId as string;
}

async function waitForPresenterSessionRun(presenter: Page, runId: string): Promise<void> {
  await presenter.waitForFunction(
    (expectedRunId) => {
      try {
        const reloadRaw = sessionStorage.getItem('cynario_presenter_reload_binding');
        const checkpointRaw = sessionStorage.getItem('cynario_presenter_window_checkpoint');
        const reload = reloadRaw ? (JSON.parse(reloadRaw) as { runId?: unknown }) : null;
        const checkpoint = checkpointRaw
          ? (JSON.parse(checkpointRaw) as { runId?: unknown })
          : null;
        return reload?.runId === expectedRunId && checkpoint?.runId === expectedRunId;
      } catch {
        return false;
      }
    },
    runId,
    { timeout: TIMEOUT_MS }
  );
}

function exactRunStorageKeys(runId: string): ExactPresentationRunSnapshot['keys'] {
  return {
    current: presentationCurrentRunStorageKey(SCENARIO_ID),
    index: presentationRunIndexStorageKey(SCENARIO_ID),
    facilitated: facilitatedPlayStorageKey(SCENARIO_ID, runId),
    event: presentationRunStorageKey(SCENARIO_ID, runId),
    mode: presentationModeStateStorageKey(SCENARIO_ID, runId),
    timer: presentationTimerStorageKey(SCENARIO_ID, runId),
  };
}

async function exactPresentationRunSnapshot(
  page: Page,
  runId: string
): Promise<ExactPresentationRunSnapshot> {
  const keys = exactRunStorageKeys(runId);
  const raw = await page.evaluate((storageKeys) => {
    const entries = Object.entries(storageKeys).map(([name, key]) => [
      name,
      localStorage.getItem(key),
    ]);
    return Object.fromEntries(entries) as Record<ExactRunStorageName, string | null>;
  }, keys);
  return { runId, keys, raw };
}

function requiredExactRaw(
  snapshot: ExactPresentationRunSnapshot,
  name: ExactRunStorageName,
  label: string
): string {
  const raw = snapshot.raw[name];
  assert.notEqual(raw, null, `${label}: exact ${name} record is absent`);
  return raw!;
}

function assertExactRunSnapshot(
  snapshot: ExactPresentationRunSnapshot,
  expectedCurrentRunId: string,
  label: string
): PresentationRunBinding {
  assert.deepEqual(snapshot.keys, exactRunStorageKeys(snapshot.runId), `${label}: exact key drift`);

  const event = inspectSerializedPresentationRun(requiredExactRaw(snapshot, 'event', label));
  assert.equal(event.status, 'ok', `${label}: exact event record is invalid`);
  if (event.status !== 'ok') throw new Error(`${label}: unreachable invalid event record`);
  assert.equal(event.log.binding.scenarioId, SCENARIO_ID, `${label}: event Scenario mismatch`);
  assert.equal(event.log.run.id, snapshot.runId, `${label}: event run mismatch`);
  const binding = event.log.binding;

  const facilitated = inspectSerializedFacilitatedPlay(
    requiredExactRaw(snapshot, 'facilitated', label)
  );
  assert.equal(facilitated.status, 'ok', `${label}: exact facilitated record is invalid`);
  if (facilitated.status !== 'ok') {
    throw new Error(`${label}: unreachable invalid facilitated record`);
  }
  assert.equal(facilitated.value.runId, snapshot.runId, `${label}: facilitated run mismatch`);
  assert.notEqual(
    facilitated.value.playLog,
    null,
    `${label}: exercised fixture has no durable facilitated play history`
  );
  assert.ok(
    samePresentationRunBinding(facilitated.value.binding, binding),
    `${label}: facilitated binding mismatch`
  );

  const mode = inspectSerializedPresentationModeState(requiredExactRaw(snapshot, 'mode', label));
  assert.equal(mode.status, 'ok', `${label}: exact Mode record is invalid`);
  if (mode.status !== 'ok') throw new Error(`${label}: unreachable invalid Mode record`);
  assert.equal(mode.value.runId, snapshot.runId, `${label}: Mode run mismatch`);
  assert.ok(
    samePresentationRunBinding(mode.value.binding, binding),
    `${label}: Mode binding mismatch`
  );

  const timer = inspectSerializedPresentationTimer(requiredExactRaw(snapshot, 'timer', label));
  assert.equal(timer.status, 'ok', `${label}: exact timer record is invalid`);
  if (timer.status !== 'ok') throw new Error(`${label}: unreachable invalid timer record`);
  assert.equal(timer.value.scenarioId, SCENARIO_ID, `${label}: timer Scenario mismatch`);
  assert.equal(timer.value.runId, snapshot.runId, `${label}: timer run mismatch`);
  assert.equal(timer.value.runningSince, null, `${label}: timer was not semantically paused`);

  const index = inspectSerializedPresentationRunIndex(requiredExactRaw(snapshot, 'index', label));
  assert.equal(index.status, 'ok', `${label}: presentation index is invalid`);
  if (index.status !== 'ok') throw new Error(`${label}: unreachable invalid index`);
  assert.equal(index.index.scenarioId, SCENARIO_ID, `${label}: index Scenario mismatch`);
  assert.ok(index.index.runIds.includes(snapshot.runId), `${label}: run is orphaned from index`);

  const current = inspectSerializedPresentationCurrentRun(
    requiredExactRaw(snapshot, 'current', label)
  );
  assert.equal(current.status, 'ok', `${label}: current pointer is invalid`);
  if (current.status !== 'ok') throw new Error(`${label}: unreachable invalid current pointer`);
  assert.equal(current.value.runId, expectedCurrentRunId, `${label}: unexpected current run`);
  assert.equal(
    current.value.binding.scenarioId,
    SCENARIO_ID,
    `${label}: pointer Scenario mismatch`
  );
  assert.ok(
    samePresentationRunBinding(current.value.binding, binding),
    `${label}: pointer binding mismatch`
  );
  return binding;
}

function assertExactRunAbsent(
  snapshot: ExactPresentationRunSnapshot,
  expectedCurrentRunId: string | null,
  label: string
): void {
  assert.deepEqual(snapshot.keys, exactRunStorageKeys(snapshot.runId), `${label}: exact key drift`);
  for (const name of ['facilitated', 'event', 'mode', 'timer'] as const) {
    assert.equal(snapshot.raw[name], null, `${label}: exact ${name} key survived removal`);
  }
  const index = inspectSerializedPresentationRunIndex(requiredExactRaw(snapshot, 'index', label));
  assert.equal(index.status, 'ok', `${label}: presentation index is invalid`);
  if (index.status !== 'ok') throw new Error(`${label}: unreachable invalid index`);
  assert.equal(index.index.scenarioId, SCENARIO_ID, `${label}: index Scenario mismatch`);
  assert.equal(
    index.index.runIds.includes(snapshot.runId),
    false,
    `${label}: removed run remains indexed`
  );
  if (expectedCurrentRunId === null) {
    assert.equal(snapshot.raw.current, null, `${label}: current pointer survived exact removal`);
    return;
  }
  const current = inspectSerializedPresentationCurrentRun(
    requiredExactRaw(snapshot, 'current', label)
  );
  assert.equal(current.status, 'ok', `${label}: replacement pointer is invalid`);
  if (current.status !== 'ok') throw new Error(`${label}: unreachable invalid replacement pointer`);
  assert.equal(current.value.runId, expectedCurrentRunId, `${label}: replacement pointer changed`);
}

function assertExactRunRecordsUnchanged(
  before: ExactPresentationRunSnapshot,
  after: ExactPresentationRunSnapshot,
  label: string
): void {
  assert.equal(after.runId, before.runId, `${label}: compared different run IDs`);
  for (const name of ['facilitated', 'event', 'mode', 'timer'] as const) {
    assert.equal(after.raw[name], before.raw[name], `${label}: exact ${name} bytes changed`);
  }
}

function cloneExactSnapshot(snapshot: ExactPresentationRunSnapshot): ExactPresentationRunSnapshot {
  return {
    runId: snapshot.runId,
    keys: { ...snapshot.keys },
    raw: { ...snapshot.raw },
  };
}

function proveExactSnapshotFaultGuards(
  baseline: ExactPresentationRunSnapshot,
  expectedCurrentRunId: string
): void {
  const missingIndexEntry = cloneExactSnapshot(baseline);
  const parsedIndex = JSON.parse(requiredExactRaw(missingIndexEntry, 'index', 'fault probe')) as {
    runIds: string[];
  };
  parsedIndex.runIds = parsedIndex.runIds.filter((runId) => runId !== baseline.runId);
  missingIndexEntry.raw.index = JSON.stringify(parsedIndex);
  assert.throws(
    () => assertExactRunSnapshot(missingIndexEntry, expectedCurrentRunId, 'missing-index probe'),
    /orphaned from index/
  );

  const malformedBaseline = cloneExactSnapshot(baseline);
  malformedBaseline.raw.facilitated = '{"format":';
  assert.throws(
    () => assertExactRunSnapshot(malformedBaseline, expectedCurrentRunId, 'malformed probe'),
    /facilitated record is invalid/
  );

  const truncatedRecord = cloneExactSnapshot(baseline);
  truncatedRecord.raw.event = requiredExactRaw(truncatedRecord, 'event', 'fault probe').slice(
    0,
    -1
  );
  assert.throws(
    () => assertExactRunSnapshot(truncatedRecord, expectedCurrentRunId, 'truncated probe'),
    /event record is invalid/
  );

  const changedRecord = cloneExactSnapshot(baseline);
  changedRecord.raw.timer = `${requiredExactRaw(changedRecord, 'timer', 'fault probe')} `;
  assertExactRunSnapshot(changedRecord, expectedCurrentRunId, 'changed-bytes probe');
  assert.throws(
    () => assertExactRunRecordsUnchanged(baseline, changedRecord, 'changed-bytes probe'),
    /exact timer bytes changed/
  );
}

async function waitForSettledPresentationRun(
  presenter: Page,
  participant: Page,
  runId: string
): Promise<void> {
  const keys = exactRunStorageKeys(runId);
  await presenter.waitForFunction(
    ({ expectedRunId, storageKeys }) => {
      try {
        const parse = (target: Storage, key: string) => {
          const raw = target.getItem(key);
          return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
        };
        const event = parse(localStorage, storageKeys.event);
        const eventRun = event?.run as Record<string, unknown> | undefined;
        const events = event?.events;
        const facilitated = parse(localStorage, storageKeys.facilitated);
        const mode = parse(localStorage, storageKeys.mode);
        const timer = parse(localStorage, storageKeys.timer);
        const checkpoint = parse(sessionStorage, 'cynario_presenter_window_checkpoint');
        return (
          eventRun?.id === expectedRunId &&
          typeof eventRun.revision === 'number' &&
          eventRun.revision >= 1 &&
          Array.isArray(events) &&
          events.length >= 2 &&
          facilitated?.runId === expectedRunId &&
          facilitated.playLog !== null &&
          typeof facilitated.playLog === 'object' &&
          typeof facilitated.revision === 'number' &&
          facilitated.revision >= 1 &&
          mode?.runId === expectedRunId &&
          timer?.runId === expectedRunId &&
          timer.runningSince === null &&
          checkpoint?.runId === expectedRunId &&
          checkpoint.pendingCommandId === null
        );
      } catch {
        return false;
      }
    },
    { expectedRunId: runId, storageKeys: keys },
    { timeout: TIMEOUT_MS }
  );
  await participant.waitForFunction(
    (expectedRunId) => {
      try {
        const reloadRaw = sessionStorage.getItem('cynario_participant_reload_binding');
        const checkpointRaw = sessionStorage.getItem('cynario_participant_command_checkpoint');
        const reload = reloadRaw ? (JSON.parse(reloadRaw) as { runId?: unknown }) : null;
        const checkpoint = checkpointRaw
          ? (JSON.parse(checkpointRaw) as { runId?: unknown; pendingCommandId?: unknown })
          : null;
        return reload?.runId === expectedRunId && checkpoint?.runId === expectedRunId;
      } catch {
        return false;
      }
    },
    runId,
    { timeout: TIMEOUT_MS }
  );
}

async function captureLifecycleAdmissionFailure(
  profile: ProfileEvidence,
  checkpoint: LifecycleAdmissionCheckpoint,
  error: unknown,
  pages: { home: Page | null; presenter: Page | null; participant: Page | null }
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const source = pages.home ?? pages.presenter ?? pages.participant;
  const safePageMetadata = async (page: Page | null) => {
    if (!page || page.isClosed()) return null;
    return page
      .evaluate(() => {
        const current = document.querySelector<HTMLElement>('[data-current-presentation]');
        const runUuid = document.querySelector<HTMLElement>(
          '[aria-label="Current presentation run UUID"]'
        );
        const status = document.querySelector<HTMLElement>('[data-current-presentation-status]');
        const invalidated = document.querySelector<HTMLElement>(
          '[data-presenter-invalidated], [data-participant-invalidated]'
        );
        return {
          currentPresentation: current?.dataset.currentPresentation ?? null,
          runUuid: runUuid?.textContent?.trim() ?? null,
          statusText: status?.textContent?.trim().slice(0, 800) ?? null,
          invalidated: invalidated !== null,
          bodyText: document.body.innerText.slice(0, 800),
        };
      })
      .catch(() => null);
  };

  try {
    profile.storage.presentationLifecycleAdmissionFailure = {
      checkpoint,
      message,
      urls: {
        home: pages.home && !pages.home.isClosed() ? stripUrlFragment(pages.home) : null,
        presenter:
          pages.presenter && !pages.presenter.isClosed() ? stripUrlFragment(pages.presenter) : null,
        participant:
          pages.participant && !pages.participant.isClosed()
            ? stripUrlFragment(pages.participant)
            : null,
      },
      dom: {
        home: await safePageMetadata(pages.home),
        presenter: await safePageMetadata(pages.presenter),
        participant: await safePageMetadata(pages.participant),
        presenterSignals:
          pages.presenter && !pages.presenter.isClosed()
            ? await closeReopenDomSignals(pages.presenter)
            : null,
      },
      storage:
        source && !source.isClosed() ? await storageSnapshot(source).catch(() => null) : null,
      presenterIdentity:
        pages.presenter && !pages.presenter.isClosed()
          ? await presenterCheckpoint(pages.presenter).catch(() => null)
          : null,
      participantIdentity:
        pages.participant && !pages.participant.isClosed()
          ? await protocolBinding(pages.participant).catch(() => null)
          : null,
      transitions: [
        ...(pages.presenter ? await protocolTransitions(pages.presenter).catch(() => []) : []),
        ...(pages.participant ? await protocolTransitions(pages.participant).catch(() => []) : []),
      ],
    };
    for (const [label, page] of Object.entries(pages)) {
      if (!page) continue;
      await capture(page, profile, `lifecycle-${label}`, `admission-failure-${checkpoint}`).catch(
        () => {}
      );
    }
  } catch {
    // Diagnostic collection is best-effort and must never replace the original failure.
  }
}

async function provePresenterReload(
  context: BrowserContext,
  presenter: Page,
  participant: Page,
  profile: ProfileEvidence
): Promise<Page> {
  const proof = profile.reloadProofs.presenter;
  const beforePageCount = context.pages().filter((page) => !page.isClosed()).length;
  const [beforeParticipant, beforePresenter, baseline, presenterTrace] = await Promise.all([
    protocolBinding(participant),
    presenterCheckpoint(presenter),
    protocolTraceBaseline(presenter, participant),
    protocolTransitions(presenter),
  ]);
  const previousReady = [...presenterTrace]
    .reverse()
    .find(
      (transition) =>
        transition.type === 'READY' &&
        transition.sourceWindowName === 'cynario-participant' &&
        transition.runId === beforeParticipant.runId &&
        transition.sessionNonce === beforeParticipant.sessionNonce
    );
  proof.before = {
    participant: beforeParticipant,
    presenter: beforePresenter,
    participantInstanceId: previousReady?.participantInstanceId ?? null,
    title: MIDDLE_TITLE,
  };

  try {
    await presenter.reload({ waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
    const reopen = presenter.getByRole('button', {
      name: 'Reopen presentation and open participant',
      exact: true,
    });
    await reopen.waitFor({ timeout: TIMEOUT_MS });
    await reopen.click();
    const transitions = await waitForReloadProtocolSequence(
      presenter,
      participant,
      baseline,
      beforeParticipant,
      beforeParticipant.lastConfirmedCommandId
    );
    await waitForProjection(presenter, MIDDLE_TITLE);
    await participant.getByText(MIDDLE_TITLE, { exact: true }).waitFor({ timeout: 15_000 });

    const [afterParticipant, afterPresenter] = await Promise.all([
      protocolBinding(participant),
      presenterCheckpoint(presenter),
    ]);
    assert.equal(afterParticipant.runId, beforeParticipant.runId);
    assert.equal(afterParticipant.sessionNonce, beforeParticipant.sessionNonce);
    assert.equal(afterParticipant.lastHandledCommandId, beforeParticipant.lastHandledCommandId);
    assert.equal(afterParticipant.lastConfirmedCommandId, beforeParticipant.lastConfirmedCommandId);
    assert.equal(afterParticipant.modeStateRevision, beforeParticipant.modeStateRevision);
    assert.equal(afterParticipant.runFailed, beforeParticipant.runFailed);
    assert.equal(afterPresenter.runId, beforePresenter.runId);
    assert.equal(afterPresenter.sessionNonce, beforePresenter.sessionNonce);
    assert.equal(afterPresenter.presenterInstanceId, beforePresenter.presenterInstanceId);
    assert.equal(afterPresenter.lastIssuedCommandId, beforePresenter.lastIssuedCommandId);
    assert.equal(afterPresenter.confirmedCommandId, beforePresenter.confirmedCommandId);
    assert.equal(afterPresenter.modeStateRevision, beforePresenter.modeStateRevision);
    assert.equal(afterPresenter.pendingCommandId, beforePresenter.pendingCommandId);
    assert.equal(
      transitions.some((transition) => transition.type === 'COMMAND'),
      false,
      'presenter reload resent a command'
    );
    const ready = transitions.find((transition) => transition.type === 'READY')!;
    const claim = transitions.find((transition) => transition.type === 'CLAIM')!;
    const snapshot = transitions.find(
      (transition) =>
        transition.type === 'SNAPSHOT' &&
        transition.confirmedCommandId === beforeParticipant.lastConfirmedCommandId
    )!;
    assert.equal(ready.sourceWindowName, 'cynario-participant');
    assert.equal(claim.sourceMatchesOpener, true);
    assert.notEqual(
      ready.documentId,
      baseline.presenterDocumentId,
      'presenter reload proof used the outgoing presenter document'
    );
    assert.equal(snapshot.runId, beforePresenter.runId);
    assert.equal(snapshot.sessionNonce, beforePresenter.sessionNonce);
    assert.equal(
      context.pages().filter((page) => !page.isClosed()).length,
      beforePageCount,
      'presenter reload created a second participant page'
    );

    proof.status = 'passed';
    proof.transitions = transitions;
    proof.after = {
      participant: afterParticipant,
      presenter: afterPresenter,
      participantInstanceId: ready.participantInstanceId,
      presenterInstanceId: claim.presenterInstanceId,
      title: await currentProjectionTitle(presenter),
    };
    profile.assertions.push(
      'presenter reload independently proves stable source, exact nonce/checkpoint, projection restore, and no resend'
    );
    await capture(presenter, profile, 'presenter-proof', 'reload-restored');
    await capture(participant, profile, 'participant-presenter-proof', 'presenter-reload-restored');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    proof.status = 'failed';
    proof.failure = message;
    proof.transitions = [
      ...(await protocolTransitions(presenter)).slice(baseline.presenterCount),
      ...(await protocolTransitions(participant)).slice(baseline.participantCount),
    ];
    proof.after = {
      presenterBody: (await presenter.locator('body').innerText()).slice(0, 800),
      participantBody: (await participant.locator('body').innerText()).slice(0, 800),
    };
    await capture(presenter, profile, 'presenter-proof', 'reload-proof-failure');
    await capture(participant, profile, 'participant-presenter-proof', 'reload-proof-failure');
    profile.behaviorFailures.push(`presenter reload proof failed: ${message}`);
    profile.unproven.push(
      'Exact-run close/reopen and Start New history preservation were not run because the independent presenter reload proof failed.'
    );
    return participant;
  }

  const beforeCloseStorage = await storageSnapshot(presenter);
  // Named checkpoints below exist only so a failure capture (catch, right below) can report
  // exactly which step of the close/reopen/Start-new tail was in flight. This tail previously
  // sat outside the reload-proof try/catch above, so its failures reached the outer handler
  // with no screenshot/protocolTransitions/DOM evidence. This is instrumentation only, not a
  // behavior or timing change: no new waits, selectors, or retries are introduced.
  let tailCheckpoint:
    | 'before-close'
    | 'after-participant-closed'
    | 'before-start-new'
    | 'after-start-new-click' = 'before-close';
  let reopened: Page | null = null;
  try {
    await participant.close();
    await presenter
      .getByText('Participant: closed', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    profile.assertions.push('real participant close is surfaced fail-closed');
    tailCheckpoint = 'after-participant-closed';

    const reopenedPromise = context.waitForEvent('page', { timeout: TIMEOUT_MS });
    await presenter.getByRole('button', { name: 'Reopen participant', exact: true }).click();
    reopened = await reopenedPromise;
    attachDiagnostics(reopened, profile.profile, 'participant-reopened', profile.diagnostics);
    await reopened.waitForLoadState('domcontentloaded');
    await presenter
      .getByText('Participant: connected', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    await waitForProjection(presenter, MIDDLE_TITLE);
    profile.assertions.push('closed participant can reopen the exact run');
    tailCheckpoint = 'before-start-new';

    await presenter.getByRole('button', { name: 'Start new presentation', exact: true }).click();
    await presenter.getByRole('button', { name: 'Start new', exact: true }).click();
    tailCheckpoint = 'after-start-new-click';
    await waitForProjection(presenter, START_TITLE);
    const afterNewStorage = await storageSnapshot(presenter);
    assert.ok(
      afterNewStorage.eventRuns.length > beforeCloseStorage.eventRuns.length,
      'Start new did not preserve the old event run while creating another'
    );
    for (const oldRun of beforeCloseStorage.eventRuns) {
      assert.ok(afterNewStorage.eventRuns.some((candidate) => candidate.key === oldRun.key));
    }
    profile.storage.facilitated = afterNewStorage;
    profile.assertions.push('Start new preserves prior run history');
    await capture(presenter, profile, 'presenter-proof', 'new-run');
    await capture(reopened, profile, 'participant-reopened', 'new-run');
    return reopened;
  } catch (error) {
    try {
      const message = error instanceof Error ? error.message : String(error);
      let identity: {
        runId: string | null;
        sessionNonce: string | null;
        matchesBaselinePresenter: boolean;
      } | null = null;
      try {
        const current = presenter.isClosed() ? null : await presenterCheckpoint(presenter);
        identity = current
          ? {
              runId: current.runId,
              sessionNonce: current.sessionNonce,
              matchesBaselinePresenter:
                current.runId === beforePresenter.runId &&
                current.sessionNonce === beforePresenter.sessionNonce,
            }
          : null;
      } catch {
        identity = null;
      }
      profile.storage.presenterCloseReopenFailure = {
        checkpoint: tailCheckpoint,
        message,
        presenterUrl: stripUrlFragment(presenter),
        reopenedUrl: reopened && !reopened.isClosed() ? stripUrlFragment(reopened) : null,
        dom: await closeReopenDomSignals(presenter),
        identity,
        transitions: [
          ...(await protocolTransitions(presenter)).slice(baseline.presenterCount),
          ...(reopened
            ? (await protocolTransitions(reopened)).filter(
                (transition) => transition.receiver === 'participant'
              )
            : (await protocolTransitions(participant)).slice(baseline.participantCount)),
        ],
      };
      await capture(
        presenter,
        profile,
        'presenter-proof',
        `close-reopen-failure-${tailCheckpoint}`
      ).catch(() => {});
      if (reopened) {
        await capture(
          reopened,
          profile,
          'participant-reopened',
          `close-reopen-failure-${tailCheckpoint}`
        ).catch(() => {});
      }
    } catch {
      // Diagnostic collection is best-effort and must never replace the original failure.
    }
    // Preserve the original failure: rethrow unchanged so message/exit status are unaffected.
    throw error;
  }
}

async function proveSlidesEndChoices(
  browser: Browser,
  profileName: string,
  viewport: { width: number; height: number },
  profile: ProfileEvidence
): Promise<void> {
  const context = await browser.newContext({
    viewport,
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  let presenter: Page | null = null;
  let participant: Page | null = null;
  try {
    await seedContext(context, false);
    presenter = await context.newPage();
    attachDiagnostics(presenter, profileName, 'presenter-multiple-exit-proof', profile.diagnostics);
    await presenter.goto(`${BASE_URL}/presenter?id=${MULTIPLE_EXIT_SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    await presenter
      .getByRole('heading', { level: 1, name: MULTIPLE_EXIT_TITLE, exact: true })
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    participant = await openParticipant(context, presenter, profile, false);
    attachDiagnostics(
      participant,
      profileName,
      'participant-multiple-exit-proof',
      profile.diagnostics
    );
    await participant.waitForLoadState('domcontentloaded');
    await presenter
      .getByText('Participant: connected', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    await waitForProjection(presenter, MULTIPLE_EXIT_TITLE);
    await waitForSlidesSlide(presenter, 1, 2);
    const choiceA = presenter.getByRole('button', { name: 'Exit through A', exact: true });
    const choiceB = presenter.getByRole('button', { name: 'Exit through B', exact: true });
    assert.equal(
      await presenter.getByText('Slide navigation is unavailable', { exact: false }).count(),
      0,
      'A two-choice Slides Scene must keep slide navigation available'
    );
    assert.equal(
      (await choiceA.count()) + (await choiceB.count()),
      0,
      'Choices must wait for the final slide'
    );
    await participant.locator('iframe[title="Slide deck"]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
    await waitForSlidesSlide(presenter, 2, 2);
    await choiceA.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await choiceB.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(await choiceB.isDisabled(), false, 'Final-slide choices must be enabled');
    await assertNoOverflow(presenter, `${profileName} two-choice slides presenter`);
    await assertNoOverflow(participant, `${profileName} two-choice slides participant`);
    await capture(presenter, profile, 'presenter-two-choice-slides', 'final-slide-choices');
    await choiceB.click();
    await waitForProjection(presenter, 'Ending B');
    await participant.getByText('Ending B', { exact: true }).waitFor({ timeout: TIMEOUT_MS });
    await participant
      .getByText('Synthetic two-choice ending B.', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    assert.equal(
      await participant.getByText('Ending A', { exact: true }).count(),
      0,
      'Participant must follow the second choice, not the first'
    );
    await capture(presenter, profile, 'presenter-two-choice-slides', 'after-choice-b');
    profile.assertions.push(
      'a Slides Scene with two choices offers them after the final slide and choice 2 moves Presenter and participant to its target'
    );
  } finally {
    await cleanTestInstrumentation(...context.pages()).catch(() => {});
    await context.close();
  }
}

async function proveScenarioHomeRemovalLifecycle(
  browser: Browser,
  profileName: string,
  viewport: { width: number; height: number },
  profile: ProfileEvidence
): Promise<void> {
  const context = await browser.newContext({
    viewport,
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  let home: Page | null = null;
  let presenter: Page | null = null;
  let participant: Page | null = null;
  try {
    await seedContext(context, false);
    presenter = await context.newPage();
    attachDiagnostics(presenter, profileName, 'lifecycle-presenter', profile.diagnostics);
    await presenter.goto(`${BASE_URL}/presenter?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    participant = await openParticipant(context, presenter, profile, false);
    attachDiagnostics(participant, profileName, 'lifecycle-participant', profile.diagnostics);
    await participant.waitForLoadState('domcontentloaded');
    await presenter.getByText('Participant: connected', { exact: true }).waitFor({
      timeout: TIMEOUT_MS,
    });

    home = await context.newPage();
    attachDiagnostics(home, profileName, 'lifecycle-scenario-home', profile.diagnostics);
    await home.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const current = home.locator('[data-current-presentation="ready"]');
    await current.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const runUuid = (
      await current.getByLabel('Current presentation run UUID').textContent()
    )?.trim();
    assert.match(
      runUuid ?? '',
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    assert.ok((await current.innerText()).includes('Stored only in this browser'));
    assert.ok((await home.locator('body').innerText()).includes('Current Player run') === false);

    const remove = home.getByRole('button', { name: 'End and remove', exact: true });
    const geometry = await remove.boundingBox();
    assert.ok(geometry && geometry.height >= 44, 'End and remove is shorter than 44px');
    await remove.click();
    const dialog = home.getByRole('dialog', { name: 'End and remove current presentation?' });
    await dialog.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const disclosure = await dialog.innerText();
    assert.ok(disclosure.includes('Keeps:'));
    assert.ok(disclosure.includes('Removes:'));
    assert.ok(disclosure.includes('This cannot be undone'));
    assert.ok(disclosure.includes('windows stay open'));
    const confirm = dialog.getByRole('button', { name: 'End and remove', exact: true });
    await confirm.focus();
    await home.keyboard.press('Enter');
    await dialog.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await home.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: TIMEOUT_MS });
    await current.waitFor({ state: 'visible', timeout: TIMEOUT_MS });

    await remove.click();
    await home
      .getByRole('dialog', { name: 'End and remove current presentation?' })
      .getByRole('button', { name: 'End and remove', exact: true })
      .click();
    await home.locator('[data-current-presentation="none"]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    const success = home.locator('[data-current-presentation-status]');
    await success.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(await success.evaluate((element) => document.activeElement === element), true);
    await presenter.locator('[data-presenter-invalidated]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    const blank = participant.locator('[data-participant-invalidated]');
    await blank.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal((await blank.innerText()).trim(), '');
    assert.equal(presenter.isClosed(), false);
    assert.equal(participant.isClosed(), false);
    assert.equal(context.pages().length, 3);
    await assertNoOverflow(home, `${profileName} lifecycle Scenario Home`);
    await assertNoOverflow(presenter, `${profileName} invalidated Presenter`);
    await assertNoOverflow(participant, `${profileName} invalidated participant`);
    profile.assertions.push(
      'three-window Scenario Home removal keeps windows open, locks Presenter, blanks participant, preserves Enter/Cancel purity, and exposes 44px destructive control'
    );
  } finally {
    await cleanTestInstrumentation(...context.pages()).catch(() => {});
    await context.close();
  }

  const removalFirstContext = await browser.newContext({
    viewport,
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  let removalFirstCheckpoint: LifecycleAdmissionCheckpoint = 'removal-first-before-confirmations';
  let removalFirstHome: Page | null = null;
  let removalFirstPresenter: Page | null = null;
  let removalFirstParticipant: Page | null = null;
  let removalFirstDiagnosticPresenter: Page | null = null;
  let removalFirstDiagnosticParticipant: Page | null = null;
  try {
    await seedContext(removalFirstContext, false);
    removalFirstPresenter = await removalFirstContext.newPage();
    removalFirstDiagnosticPresenter = removalFirstPresenter;
    attachDiagnostics(
      removalFirstPresenter,
      profileName,
      'removal-first-presenter',
      profile.diagnostics
    );
    await removalFirstPresenter.goto(`${BASE_URL}/presenter?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    removalFirstParticipant = await openParticipant(
      removalFirstContext,
      removalFirstPresenter,
      profile,
      false
    );
    removalFirstDiagnosticParticipant = removalFirstParticipant;
    attachDiagnostics(
      removalFirstParticipant,
      profileName,
      'removal-first-participant',
      profile.diagnostics
    );
    await removalFirstPresenter
      .getByText('Participant: connected', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });

    removalFirstHome = await removalFirstContext.newPage();
    attachDiagnostics(
      removalFirstHome,
      profileName,
      'removal-first-scenario-home',
      profile.diagnostics
    );
    await removalFirstHome.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const removedRunId = (
      await removalFirstHome.getByLabel('Current presentation run UUID').textContent()
    )?.trim();
    assert.match(
      removedRunId ?? '',
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    await waitForSettledPresentationRun(
      removalFirstPresenter,
      removalFirstParticipant,
      removedRunId!
    );
    const removalBaseline = await exactPresentationRunSnapshot(removalFirstHome, removedRunId!);
    assertExactRunSnapshot(removalBaseline, removedRunId!, 'removal-first valid baseline');
    proveExactSnapshotFaultGuards(removalBaseline, removedRunId!);
    profile.assertions.push(
      'exact-storage fault probes reject missing index membership, malformed or truncated records, and byte-changed records'
    );

    await removalFirstPresenter
      .getByRole('button', { name: 'Start new presentation', exact: true })
      .click();
    const unadmittedStart = removalFirstPresenter.getByRole('button', {
      name: 'Start new',
      exact: true,
    });
    await unadmittedStart.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await removalFirstHome.getByRole('button', { name: 'End and remove', exact: true }).click();
    const admittedRemoval = removalFirstHome
      .getByRole('dialog', { name: 'End and remove current presentation?' })
      .getByRole('button', { name: 'End and remove', exact: true });
    removalFirstCheckpoint = 'removal-first-before-remove-admission';
    await admittedRemoval.click();

    await removalFirstHome.locator('[data-current-presentation="none"]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    await removalFirstPresenter.locator('[data-presenter-invalidated]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    const removedParticipantBlank = removalFirstParticipant.locator(
      '[data-participant-invalidated]'
    );
    await removedParticipantBlank.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal((await removedParticipantBlank.innerText()).trim(), '');
    await unadmittedStart.waitFor({ state: 'hidden', timeout: TIMEOUT_MS });
    assert.equal(
      await removalFirstPresenter.getByLabel('Start new presentation confirmation').count(),
      0,
      'removal-first invalidation left the unadmitted Start confirmation mounted'
    );
    assert.equal(
      await removalFirstPresenter.getByRole('button', { name: 'Start new', exact: true }).count(),
      0,
      'removal-first invalidation still admitted Start from the old Presenter'
    );
    const afterRemoval = await exactPresentationRunSnapshot(removalFirstHome, removedRunId!);
    assertExactRunAbsent(afterRemoval, null, 'removal-first exact removal');
    removalFirstCheckpoint = 'removal-first-after-old-run-removed';

    await removalFirstParticipant.evaluate(() => {
      window.name = 'cynario-invalidated-participant-proof';
    });
    const presentHref = await removalFirstHome
      .getByRole('link', { name: 'Present', exact: true })
      .getAttribute('href');
    assert.ok(presentHref, 'Scenario Home did not expose its supported Present route');
    const freshPresenter = await removalFirstContext.newPage();
    removalFirstDiagnosticPresenter = freshPresenter;
    attachDiagnostics(
      freshPresenter,
      profileName,
      'removal-first-fresh-presenter',
      profile.diagnostics
    );
    await freshPresenter.goto(new URL(presentHref, BASE_URL).toString(), {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    removalFirstCheckpoint = 'removal-first-before-fresh-start';
    const freshParticipant = await openParticipant(
      removalFirstContext,
      freshPresenter,
      profile,
      false
    );
    removalFirstDiagnosticParticipant = freshParticipant;
    attachDiagnostics(
      freshParticipant,
      profileName,
      'removal-first-fresh-participant',
      profile.diagnostics
    );
    const freshRunId = await waitForDifferentCurrentPresentationRun(freshPresenter, removedRunId!);
    await waitForPresenterSessionRun(freshPresenter, freshRunId);
    await freshPresenter
      .getByText('Participant: connected', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    await waitForSettledPresentationRun(freshPresenter, freshParticipant, freshRunId);
    const afterFreshStart = await exactPresentationRunSnapshot(freshPresenter, freshRunId);
    assertExactRunSnapshot(afterFreshStart, freshRunId, 'removal-first supported fresh Start');
    const removedAfterFreshStart = await exactPresentationRunSnapshot(
      freshPresenter,
      removedRunId!
    );
    assertExactRunAbsent(
      removedAfterFreshStart,
      freshRunId,
      'removal-first removed run after fresh Start'
    );
    removalFirstCheckpoint = 'removal-first-after-fresh-start';

    await removalFirstHome.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
    await removalFirstHome.locator('[data-current-presentation="ready"]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    assert.equal(
      (await removalFirstHome.getByLabel('Current presentation run UUID').textContent())?.trim(),
      freshRunId
    );
    await removalFirstPresenter.bringToFront();
    await removalFirstParticipant.bringToFront();
    await removalFirstHome.bringToFront();
    await removalFirstHome.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
    assert.equal(
      (await removalFirstHome.getByLabel('Current presentation run UUID').textContent())?.trim(),
      freshRunId,
      'removal-first stale-window resume changed the deliberately started replacement run'
    );
    await removalFirstPresenter.locator('[data-presenter-invalidated]').waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    await removedParticipantBlank.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal((await removedParticipantBlank.innerText()).trim(), '');
    const freshAfterStaleResume = await exactPresentationRunSnapshot(removalFirstHome, freshRunId);
    assertExactRunSnapshot(
      freshAfterStaleResume,
      freshRunId,
      'removal-first fresh run after stale-window resume'
    );
    assertExactRunRecordsUnchanged(
      afterFreshStart,
      freshAfterStaleResume,
      'removal-first fresh run after stale-window resume'
    );
    assert.equal(
      freshAfterStaleResume.raw.current,
      afterFreshStart.raw.current,
      'removal-first replacement pointer bytes changed after stale-window resume'
    );
    const removedAfterStaleResume = await exactPresentationRunSnapshot(
      removalFirstHome,
      removedRunId!
    );
    assertExactRunAbsent(
      removedAfterStaleResume,
      freshRunId,
      'removal-first removed run after stale-window resume'
    );
    removalFirstCheckpoint = 'removal-first-after-stale-window-resume';
    profile.assertions.push(
      'removal-first admission removes the exact old run, unmounts unadmitted Start, locks and blanks old windows, then supported fresh Start survives stale-window resume'
    );
  } catch (error) {
    await captureLifecycleAdmissionFailure(profile, removalFirstCheckpoint, error, {
      home: removalFirstHome,
      presenter: removalFirstDiagnosticPresenter,
      participant: removalFirstDiagnosticParticipant,
    });
    throw error;
  } finally {
    await cleanTestInstrumentation(...removalFirstContext.pages()).catch(() => {});
    await removalFirstContext.close();
  }

  const startFirstContext = await browser.newContext({
    viewport,
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  let startFirstCheckpoint: LifecycleAdmissionCheckpoint = 'start-first-before-confirmations';
  let startFirstHome: Page | null = null;
  let startFirstPresenter: Page | null = null;
  let startFirstParticipant: Page | null = null;
  try {
    await seedContext(startFirstContext, false);
    startFirstPresenter = await startFirstContext.newPage();
    attachDiagnostics(
      startFirstPresenter,
      profileName,
      'start-first-presenter',
      profile.diagnostics
    );
    await startFirstPresenter.goto(`${BASE_URL}/presenter?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    startFirstParticipant = await openParticipant(
      startFirstContext,
      startFirstPresenter,
      profile,
      false
    );
    attachDiagnostics(
      startFirstParticipant,
      profileName,
      'start-first-participant',
      profile.diagnostics
    );
    await startFirstPresenter
      .getByText('Participant: connected', { exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    startFirstHome = await startFirstContext.newPage();
    attachDiagnostics(
      startFirstHome,
      profileName,
      'start-first-scenario-home',
      profile.diagnostics
    );
    await startFirstHome.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const oldRunId = (
      await startFirstHome.getByLabel('Current presentation run UUID').textContent()
    )?.trim();
    assert.match(
      oldRunId ?? '',
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    await waitForSettledPresentationRun(startFirstPresenter, startFirstParticipant, oldRunId!);
    const oldRunBeforeStart = await exactPresentationRunSnapshot(startFirstHome, oldRunId!);
    assertExactRunSnapshot(
      oldRunBeforeStart,
      oldRunId!,
      'start-first complete old run before confirmations'
    );

    await startFirstHome.getByRole('button', { name: 'End and remove', exact: true }).click();
    const staleRemoval = startFirstHome
      .getByRole('dialog', { name: 'End and remove current presentation?' })
      .getByRole('button', { name: 'End and remove', exact: true });
    await staleRemoval.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await startFirstPresenter
      .getByRole('button', { name: 'Start new presentation', exact: true })
      .click();
    const admittedStart = startFirstPresenter.getByRole('button', {
      name: 'Start new',
      exact: true,
    });
    await admittedStart.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    startFirstCheckpoint = 'start-first-before-start-admission';
    await admittedStart.click();
    const replacementRunId = await waitForDifferentCurrentPresentationRun(
      startFirstPresenter,
      oldRunId!
    );
    await waitForPresenterSessionRun(startFirstPresenter, replacementRunId);
    await waitForSettledPresentationRun(
      startFirstPresenter,
      startFirstParticipant,
      replacementRunId
    );
    const oldRunBaseline = await exactPresentationRunSnapshot(startFirstHome, oldRunId!);
    assertExactRunSnapshot(
      oldRunBaseline,
      replacementRunId,
      'start-first settled old-run baseline'
    );
    const replacementBaseline = await exactPresentationRunSnapshot(
      startFirstHome,
      replacementRunId
    );
    assertExactRunSnapshot(
      replacementBaseline,
      replacementRunId,
      'start-first settled replacement baseline'
    );
    startFirstCheckpoint = 'start-first-after-new-run-selected';

    startFirstCheckpoint = 'start-first-before-stale-remove';
    await staleRemoval.click();
    await startFirstHome
      .getByText(
        'A different presentation became current. Review its full run UUID before choosing End and remove again.',
        { exact: true }
      )
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const retainedCurrent = startFirstHome.locator('[data-current-presentation="ready"]');
    await retainedCurrent.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(
      (await startFirstHome.getByLabel('Current presentation run UUID').textContent())?.trim(),
      replacementRunId,
      'stale exact removal changed the already-selected replacement run'
    );
    const oldRunAfterStaleRemoval = await exactPresentationRunSnapshot(startFirstHome, oldRunId!);
    assertExactRunSnapshot(
      oldRunAfterStaleRemoval,
      replacementRunId,
      'start-first old run after stale removal'
    );
    assertExactRunRecordsUnchanged(
      oldRunBaseline,
      oldRunAfterStaleRemoval,
      'start-first immutable old-run history'
    );
    const replacementAfterStaleRemoval = await exactPresentationRunSnapshot(
      startFirstHome,
      replacementRunId
    );
    assertExactRunSnapshot(
      replacementAfterStaleRemoval,
      replacementRunId,
      'start-first replacement after stale removal'
    );
    assertExactRunRecordsUnchanged(
      replacementBaseline,
      replacementAfterStaleRemoval,
      'start-first immutable replacement run'
    );
    assert.equal(
      replacementAfterStaleRemoval.raw.current,
      replacementBaseline.raw.current,
      'start-first replacement pointer bytes changed during stale removal'
    );
    startFirstCheckpoint = 'start-first-after-stale-remove';
    profile.assertions.push(
      'Start-first admission selects a complete replacement before stale exact removal, which reports changed and preserves both old history and the replacement run'
    );
  } catch (error) {
    await captureLifecycleAdmissionFailure(profile, startFirstCheckpoint, error, {
      home: startFirstHome,
      presenter: startFirstPresenter,
      participant: startFirstParticipant,
    });
    throw error;
  } finally {
    await cleanTestInstrumentation(...startFirstContext.pages()).catch(() => {});
    await startFirstContext.close();
  }
}

const FIT_VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1366, height: 768 },
  { width: 1024, height: 600 },
  { width: 390, height: 844 },
  { width: 844, height: 390 },
] as const;
const FIT_NORMAL = 'Synthetic readable briefing';
const FIT_DENSE = 'Synthetic dense briefing';
const FIT_LAST = 'SYNTHETIC DENSE LAST LINE';

async function runtimeDisplay(
  page: Page,
  value: 'Readable' | 'Fit slide' | 'Fill page',
  name: 'Display' | 'View' = 'Display'
): Promise<void> {
  const trigger = page.getByRole('button', { name, exact: true });
  assert.equal(
    await trigger.count(),
    1,
    `${name} must have exactly one visible responsive trigger`
  );
  await trigger.click();
  const panel = page.locator('[data-runtime-display-panel]');
  await panel.getByRole('button', { name: value, exact: true }).click();
  const close = panel.getByRole('button', { name: `Close ${name}`, exact: true });
  const rect = await close.boundingBox();
  assert.ok(rect && rect.width >= 44 && rect.height >= 44);
  await close.click();
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await trigger.evaluate((element) => document.activeElement === element), true);
}

async function stableFitFrame(page: Page, label: string) {
  const frame = page.locator(
    'iframe[data-runtime-slide-layout="fit"]:not([data-slide-frame-pending])'
  );
  await frame.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  // Use real loaded font metrics. This observes layout, never sets zoom or scroll offsets.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await frame
    .contentFrame()
    .locator('body')
    .evaluate(() => document.fonts.ready.then(() => undefined));
  const settled = await frame.evaluate(async (element) => {
    let previous = '';
    let equal = 0;
    for (let sample = 0; sample < 120; sample += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const rect = element.getBoundingClientRect();
      const current = `${rect.width.toFixed(2)},${rect.height.toFixed(2)}`;
      equal = current === previous ? equal + 1 : 0;
      if (equal >= 3) return true;
      previous = current;
    }
    return false;
  });
  assert.equal(settled, true, `${label} dimensions did not settle`);
  const measurement = await frame.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      width: rect.width,
      height: rect.height,
      right: rect.right,
      top: rect.top,
      parentWidth: element.parentElement!.clientWidth,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: innerHeight,
      documentHeight: document.scrollingElement!.scrollHeight,
      clientHeight: document.scrollingElement!.clientHeight,
      dpr: devicePixelRatio,
      navigationHeight:
        document.querySelector('[data-slides-navigation]')?.getBoundingClientRect().height ?? 0,
      exitHeight: [
        ...document.querySelectorAll('[data-decision-choice-band], [data-standard-affordance]'),
      ].reduce((sum, control) => sum + control.getBoundingClientRect().height, 0),
      transform: style.transform,
      sandbox: element.getAttribute('sandbox'),
    };
  });
  assert.ok(measurement.width > 0 && measurement.height > 0, `${label} disappeared`);
  assert.ok(Math.abs(measurement.width / measurement.height - 16 / 9) < 0.01, `${label} lost16:9`);
  assert.ok(
    // No fixed pixel ceiling (removed for room displays, owner 2026-11-30): the frame
    // must fit the visible viewport below its own top, except at the 240px floor that
    // keeps very short windows readable (those scroll, asserted separately).
    measurement.height <= Math.max(241, measurement.viewportHeight - measurement.top + 1) &&
      measurement.width <= measurement.parentWidth + 1,
    `${label} exceeds frame bounds`
  );
  assert.ok(measurement.right <= measurement.viewportWidth + 1, `${label} exceeds viewport width`);
  assert.equal(measurement.transform, 'none', `${label} applied a runtime inspection transform`);
  assert.equal(measurement.sandbox, 'allow-scripts');
  assert.ok(
    measurement.height >= Math.min(240, (measurement.parentWidth * 9) / 16) - 1,
    `${label} collapsed below readable/narrow bound`
  );
  await assertNoOverflow(page, label);
  return measurement;
}

async function proveDenseReading(page: Page, locked: boolean): Promise<void> {
  const frame = page.locator(
    'iframe[data-runtime-slide-layout="fit"]:not([data-slide-frame-pending])'
  );
  const surface = frame.contentFrame();
  const scroll = surface.locator('[data-slide-scroll]');
  await surface.getByText(FIT_LAST, { exact: true }).waitFor({ state: 'attached' });
  assert.ok(
    await surface
      .getByText(FIT_LAST, { exact: true })
      .evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize) >= 18),
    'Fit reduced briefing body below1.125rem floor at default16px root'
  );
  assert.equal(await scroll.getAttribute('tabindex'), '0');
  assert.ok(await scroll.getAttribute('aria-label'));
  assert.equal(
    await surface
      .locator('[data-slide-content]')
      .evaluate((element) => element.hasAttribute('inert')),
    locked
  );
  await surface.locator('[data-slide-overflow-cue]').waitFor({ state: 'visible' });
  await scroll.focus();
  // The focused region uses Chromium's native scroll-to-end command.
  await scroll.press(process.platform === 'darwin' ? 'End' : 'Control+End');
  const reading = await scroll.evaluate(async (element) => {
    for (let sample = 0; sample < 120; sample += 1) {
      if (element.scrollTop + element.clientHeight >= element.scrollHeight - 2) return true;
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    return false;
  });
  assert.equal(reading, true, 'Trusted keyboard scroll did not reach dense last line');
  const reachable = await surface.getByText(FIT_LAST, { exact: true }).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const scroll = element.closest('[data-slide-scroll]')!.getBoundingClientRect();
    return rect.top >= scroll.top - 1 && rect.bottom <= scroll.bottom + 1;
  });
  assert.equal(reachable, true, 'Dense last line is clipped behind its scroll boundary/cue');
  assert.equal(
    await scroll.evaluate((element) => getComputedStyle(element).outlineStyle !== 'none'),
    true,
    'Trusted keyboard scroll lacks focus outline'
  );
}

async function proveFitAcceptance(browser: Browser, profile: ProfileEvidence): Promise<void> {
  const synthetic = structuredClone(fixture);
  const slides = synthetic.nodes.find((node) => node.id === 'slides')!;
  slides.data.content = `---\ntheme: briefing-v1\n---\n# ${FIT_NORMAL}\n\nA short fictional response summary remains readable.\n\n--\n\n# ${FIT_DENSE}\n\n${Array.from({ length: 45 }, (_, index) => `Fictional supporting observation ${index + 1}: compare the documented response timeline before deciding what to report.`).join('\n\n')}\n\n${FIT_LAST}\n\n---\n\n# ${FINAL_SLIDE_TEXT}\n\nA final fictional direction.`;
  const context = await browser.newContext({ viewport: FIT_VIEWPORTS[0] });
  const rows: Array<Record<string, unknown>> = [];
  profile.storage.fitAcceptance = rows;
  try {
    await seedContext(context, false, [synthetic]);
    const ordinary = await context.newPage();
    const presenter = await context.newPage();
    attachDiagnostics(ordinary, profile.profile, 'fit-ordinary', profile.diagnostics);
    attachDiagnostics(presenter, profile.profile, 'fit-presenter', profile.diagnostics);
    await ordinary.goto(`${BASE_URL}/player?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    await ordinary.getByRole('button', { name: CHOICE_LABEL, exact: true }).click();
    profile.storage.fitStage = { stage: 'ordinary-entry-acknowledge' };
    await ordinary.getByRole('button', { name: INLINE_LABEL, exact: true }).click();
    await ordinary
      .locator('iframe:not([data-slide-frame-pending])')
      .contentFrame()
      .getByRole('heading', { name: FIT_NORMAL, exact: true })
      .waitFor();
    profile.storage.fitStage = { stage: 'ordinary-entry-settled' };
    await presenter.goto(`${BASE_URL}/presenter?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const participant = await openParticipant(context, presenter, profile, false);
    attachDiagnostics(participant, profile.profile, 'fit-controlled', profile.diagnostics);
    await waitForProjection(presenter, START_TITLE);
    await presenter.getByRole('button', { name: CHOICE_LABEL, exact: true }).click();
    await waitForProjection(presenter, MIDDLE_TITLE);
    await presenter.getByRole('button', { name: INLINE_LABEL, exact: true }).click();
    await waitForProjection(presenter, SLIDES_TITLE);
    await waitForSlidesSlide(presenter, 1);
    await participant
      .locator('iframe:not([data-slide-frame-pending])')
      .contentFrame()
      .getByRole('heading', { name: FIT_NORMAL, exact: true })
      .waitFor();
    // Fit slide is the default for viewers who never chose.
    for (const page of [ordinary, participant])
      assert.equal(
        await page
          .locator('iframe:not([data-slide-frame-pending])')
          .getAttribute('data-runtime-slide-layout'),
        'fit'
      );
    await runtimeDisplay(participant, 'Readable');
    assert.equal(
      await ordinary
        .locator('iframe:not([data-slide-frame-pending])')
        .getAttribute('data-runtime-slide-layout'),
      'fit',
      'One viewer changed the other mounted window'
    );
    await runtimeDisplay(participant, 'Fit slide');
    for (const view of ['Slide grid', 'Slide list']) {
      await presenter.getByRole('button', { name: view, exact: true }).click();
      const second = presenter.locator('[data-slide-select]').nth(1);
      await second.scrollIntoViewIfNeeded();
      await presenter.getByRole('button', { name: 'Display', exact: true }).click();
      const panel = presenter.locator('[data-runtime-display-panel]');
      await panel.waitFor();
      assert.equal(await panel.getByRole('button', { name: 'Fit slide', exact: true }).count(), 0);
      const box = (await second.boundingBox())!;
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      assert.ok(
        await second.evaluate(
          (el, { x, y }) =>
            document.elementFromPoint(x, y)?.closest('[data-slide-key]') ===
            el.closest('[data-slide-key]'),
          point
        )
      );
      await presenter.mouse.click(point.x, point.y);
      await panel.waitFor({ state: 'hidden' });
      await waitForSlidesSlide(presenter, 1);
      await participant
        .locator('iframe:not([data-slide-frame-pending])')
        .contentFrame()
        .getByRole('heading', { name: FIT_NORMAL, exact: true })
        .waitFor();
    }
    assert.equal(await presenter.locator('iframe[sandbox~="allow-scripts"]').count(), 0);

    for (const viewport of FIT_VIEWPORTS) {
      await ordinary.setViewportSize(viewport);
      await presenter.setViewportSize(viewport);
      await participant.setViewportSize(viewport);
      for (const [mode, page] of [
        ['ordinary', ordinary],
        ['controlled', participant],
      ] as const) {
        const label = `${mode} ${viewport.width}x${viewport.height}`;
        const normal = await stableFitFrame(page, `${label} normal`);
        rows.push({ mode, surface: 'normal', ...normal });
        if (viewport.width >= 1920 && viewport.height >= 1080)
          assert.ok(normal.height > 721, `${label} did not grow past the old 720px cap`);
        if (viewport.height === 390)
          assert.ok(
            normal.documentHeight > normal.clientHeight,
            `${label} lacks reachable short-window outer scrolling`
          );
      }
      const beforeReading = await protocolBinding(participant);
      await ordinary.locator('[data-slides-stage]').focus();
      await ordinary.locator('[data-slides-stage]').press('ArrowDown');
      await ordinary
        .locator('iframe:not([data-slide-frame-pending])')
        .contentFrame()
        .getByRole('heading', { name: FIT_DENSE, exact: true })
        .waitFor();
      await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
      await waitForSlidesSlide(presenter, 2);
      for (const [mode, page] of [
        ['ordinary', ordinary],
        ['controlled', participant],
      ] as const) {
        rows.push({ mode, surface: 'dense', ...(await stableFitFrame(page, `${mode} dense`)) });
        const binding = mode === 'controlled' ? await protocolBinding(participant) : null;
        await proveDenseReading(page, mode === 'controlled');
        if (binding)
          assert.deepEqual(
            await protocolBinding(participant),
            binding,
            'Content scrolling issued a controlled cursor command'
          );
      }
      assert.ok(
        (await protocolBinding(participant)).lastConfirmedCommandId >
          beforeReading.lastConfirmedCommandId
      );
      // Normal H/V commands expose the real final exit controls, then Back/re-entry
      // restores the same Scene for the next viewport without replaying the lifecycle.
      await ordinary.locator('[data-slides-stage]').focus();
      await ordinary.locator('[data-slides-stage]').press('ArrowRight');
      await ordinary.getByRole('button', { name: SLIDE_EXIT_LABEL, exact: true }).waitFor();
      await ordinary
        .getByRole('button', { name: SLIDE_EXIT_LABEL, exact: true })
        .click({ trial: true });
      await presenter.getByRole('button', { name: 'Next slide', exact: true }).click();
      await waitForSlidesSlide(presenter, 3);
      await presenter
        .getByRole('button', { name: SLIDE_EXIT_LABEL, exact: true })
        .click({ trial: true });
      rows.push({
        mode: 'ordinary',
        surface: 'exit-controls',
        ...(await stableFitFrame(ordinary, 'ordinary final exits')),
      });
      await ordinary.getByRole('button', { name: /^Back( to |$)/ }).click();
      profile.storage.fitStage = {
        stage: 'ordinary-reentry-acknowledge',
        width: viewport.width,
        height: viewport.height,
      };
      await ordinary.getByRole('button', { name: INLINE_LABEL, exact: true }).click();
      await ordinary
        .locator('iframe:not([data-slide-frame-pending])')
        .contentFrame()
        .getByRole('heading', { name: FIT_NORMAL, exact: true })
        .waitFor();
      profile.storage.fitStage = {
        stage: 'ordinary-reentry-settled',
        width: viewport.width,
        height: viewport.height,
      };
      await presenter.getByRole('button', { name: 'Previous slide', exact: true }).click();
      await waitForSlidesSlide(presenter, 2);
      await presenter.getByRole('button', { name: 'Previous slide', exact: true }).click();
      await waitForSlidesSlide(presenter, 1);
      checkResources(context, 'bounded fit acceptance');
    }
    await runtimeDisplay(ordinary, 'Fill page', 'View');
    assert.equal(
      await ordinary
        .locator('iframe:not([data-slide-frame-pending])')
        .getAttribute('data-runtime-slide-layout'),
      'readable'
    );
    assert.equal(
      await participant.locator('iframe').getAttribute('data-runtime-slide-layout'),
      'fit'
    );
    profile.storage.fitAcceptance = rows;
    profile.storage.browserZoom = {
      status: 'unproven',
      reason:
        'Existing Chromium page/context APIs do not provide verified browser page zoom; no DPR, pinch or CSS substitute used',
      observed: await ordinary.evaluate(() => ({
        cssWidth: innerWidth,
        cssHeight: innerHeight,
        dpr: devicePixelRatio,
        visualScale: visualViewport?.scale ?? null,
      })),
    };
    profile.unproven.push(
      'Genuine200%browser page zoom requires the separately authorized public playtest; the five viewport checks do not prove zoom.'
    );
    profile.assertions.push(
      'One bounded fit matrix covers five CSS viewports, ordinary/controlled normal+dense briefing frames, real16:9/720px/width bounds, wrapped controls, native last-line scrolling, resize/font settlement and independent viewer preferences'
    );
  } finally {
    await cleanTestInstrumentation(...context.pages()).catch(() => {});
    await context.close();
  }
}

async function verifyProfile(
  browser: Browser,
  profileName: string,
  viewport: { width: number; height: number },
  mockPopupBlocker: boolean
): Promise<void> {
  const emptyProof = (): ReloadProofEvidence => ({
    status: 'pending',
    before: null,
    after: null,
    transitions: [],
    failure: null,
  });
  const profile: ProfileEvidence = {
    profile: profileName,
    viewport,
    popupBlocker: mockPopupBlocker ? 'mocked one-shot window.open blocker' : 'real browser popup',
    screenshots: [],
    assertions: [],
    storage: {},
    diagnostics: [],
    behaviorFailures: [],
    unproven: [],
    reloadProofs: {
      participant: emptyProof(),
      presenter: emptyProof(),
    },
    failure: null,
  };
  evidence.push(profile);
  const contextOptions = {
    viewport,
    ...(viewport.width < 640 ? { isMobile: true, hasTouch: true } : {}),
  };

  const participantContext = await browser.newContext(contextOptions);
  let participantPresenter: Page | null = null;
  let participantPage: Page | null = null;
  let participantStage = 'setup';
  try {
    await seedContext(participantContext, mockPopupBlocker);
    participantPresenter = await participantContext.newPage();
    attachDiagnostics(
      participantPresenter,
      profileName,
      'presenter-participant-proof',
      profile.diagnostics
    );
    checkResources(participantContext, `${profileName} participant-proof startup`);
    await runOrdinaryPlay(participantPresenter, profile);
    await revealScenarioHomeAiActions(participantPresenter);
    await participantPresenter
      .getByRole('link', { name: 'Live AI facilitation', exact: true })
      .click();
    await participantPresenter.waitForURL(
      (url) =>
        matchesScenarioRoute(url, '/presenter', SCENARIO_ID) && url.searchParams.get('ai') === '1'
    );
    await participantPresenter
      .getByRole('heading', { level: 1, name: fixture.meta.title })
      .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const hintedPanel = participantPresenter.locator('[data-ai-facilitation-panel]');
    await hintedPanel.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    assert.equal(
      await hintedPanel.getByRole('button', { name: 'Prepare & copy', exact: true }).isDisabled(),
      true,
      'ai=1 prepared context before a connected and claimed run'
    );
    const hintedStorage = await storageSnapshot(participantPresenter);
    assert.deepEqual(hintedStorage.currentPointers, [], 'ai=1 started a presentation run');
    assert.equal(
      hintedStorage.keys.some((key) => key.startsWith('cynario_facilitation_ai_lineage_run_')),
      false,
      'ai=1 wrote facilitation lineage'
    );
    await hintedPanel.getByRole('button', { name: 'Close AI facilitation', exact: true }).click();
    profile.assertions.push('Scenario Home ai=1 handoff opens only an inert Presenter panel');
    participantStage = 'openParticipant';
    participantPage = await openParticipant(
      participantContext,
      participantPresenter,
      profile,
      mockPopupBlocker
    );
    participantStage = 'proveAiFacilitationTransfer';
    await proveAiFacilitationTransfer(participantPresenter, participantPage, profile);
    participantStage = 'exerciseCorePresenterFlow';
    await exerciseCorePresenterFlow(
      participantContext,
      participantPresenter,
      participantPage,
      profile
    );
    participantStage = 'proveAiFacilitationStale';
    await proveAiFacilitationStale(participantPresenter, participantPage, profile);
    participantStage = 'proveParticipantReload';
    await proveParticipantReload(
      participantContext,
      participantPresenter,
      participantPage,
      profile
    );
    participantStage = 'completion';
    await assertNoOverflow(participantPresenter, `${profileName} participant-proof presenter`);
    await assertNoOverflow(participantPage, `${profileName} participant-proof participant`);
    checkResources(participantContext, `${profileName} participant-proof completion`);
  } catch (error) {
    const sourceLocation =
      error instanceof Error
        ? error.stack?.match(/\n\s+at [^\n]*?\b(scripts\/presenter-e2e\.ts:\d+:\d+)/)?.[1]
        : undefined;
    const message = `[stage=${participantStage}${sourceLocation ? ` source=${sourceLocation}` : ''}] ${error instanceof Error ? error.message : String(error)}`;
    if (profile.reloadProofs.participant.status === 'pending') {
      profile.reloadProofs.participant.status = 'failed';
      profile.reloadProofs.participant.failure = message;
      profile.behaviorFailures.push(`participant reload setup/proof failed: ${message}`);
    }
    profile.storage.participantFailureProtocol = {
      presenter: participantPresenter ? await protocolTransitions(participantPresenter) : [],
      participant: participantPage ? await protocolTransitions(participantPage) : [],
    };
    if (participantPresenter) {
      await capture(
        participantPresenter,
        profile,
        'presenter',
        'participant-proof-setup-failure'
      ).catch(() => {});
    }
    if (participantPage) {
      await capture(
        participantPage,
        profile,
        'participant',
        'participant-proof-setup-failure'
      ).catch(() => {});
    }
  } finally {
    await cleanTestInstrumentation(...participantContext.pages()).catch(() => {});
    await participantContext.close();
  }

  const presenterContext = await browser.newContext(contextOptions);
  let presenterPage: Page | null = null;
  let presenterParticipant: Page | null = null;
  try {
    await seedContext(presenterContext, false);
    presenterPage = await presenterContext.newPage();
    attachDiagnostics(
      presenterPage,
      profileName,
      'presenter-independent-proof',
      profile.diagnostics
    );
    checkResources(presenterContext, `${profileName} presenter-proof startup`);
    await presenterPage.goto(`${BASE_URL}/presenter?id=${SCENARIO_ID}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    await presenterPage.getByRole('heading', { level: 1, name: fixture.meta.title }).waitFor({
      state: 'visible',
      timeout: TIMEOUT_MS,
    });
    presenterParticipant = await openParticipant(presenterContext, presenterPage, profile, false);
    await establishPresenterReloadState(
      presenterContext,
      presenterPage,
      presenterParticipant,
      profile
    );
    const activeParticipant = await provePresenterReload(
      presenterContext,
      presenterPage,
      presenterParticipant,
      profile
    );
    await assertNoOverflow(presenterPage, `${profileName} presenter-proof presenter`);
    await assertNoOverflow(activeParticipant, `${profileName} presenter-proof participant`);
    checkResources(presenterContext, `${profileName} presenter-proof completion`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (profile.reloadProofs.presenter.status === 'pending') {
      profile.reloadProofs.presenter.status = 'failed';
      profile.reloadProofs.presenter.failure = message;
      profile.behaviorFailures.push(`presenter reload setup/proof failed: ${message}`);
      profile.unproven.push(
        'Exact-run close/reopen and Start New history preservation were not run because the independent presenter proof setup failed.'
      );
    } else if (profile.reloadProofs.presenter.status === 'passed') {
      profile.behaviorFailures.push(`post-presenter-reload checks failed: ${message}`);
    }
    if (presenterPage) {
      await capture(presenterPage, profile, 'presenter-proof', 'post-proof-failure').catch(
        () => {}
      );
    }
    if (presenterParticipant) {
      await capture(
        presenterParticipant,
        profile,
        'participant-presenter-proof',
        'post-proof-failure'
      ).catch(() => {});
    }
  } finally {
    await cleanTestInstrumentation(...presenterContext.pages()).catch(() => {});
    await presenterContext.close();
  }

  await proveScenarioHomeRemovalLifecycle(browser, profileName, viewport, profile);
  await proveSlidesEndChoices(browser, profileName, viewport, profile);
  // One focused matrix, not five copies of both long lifecycle profiles.
  if (profileName === 'desktop' || PROFILE_FILTER === 'mobile') {
    await proveFitAcceptance(browser, profile);
  }
  profile.assertions.push('presenter and participant have no horizontal overflow');
  profile.unproven.push(
    'Cross-origin navigated-away WindowProxy behavior is not induced; real close is proven instead.'
  );
  profile.unproven.push(
    'No deterministic supported media playback fixture is included; media remains participant-only while semantic placeholders are browser-proven.'
  );
  assert.deepEqual(profile.diagnostics, [], `${profileName} emitted unignored diagnostics`);
  assert.deepEqual(profile.behaviorFailures, [], `${profileName} emitted behavior failures`);
  console.log(`✓ Presenter E2E ${profileName} ${viewport.width}×${viewport.height}`);
}

fs.rmSync(ARTIFACT_ROOT, { recursive: true, force: true });
fs.mkdirSync(ARTIFACT_ROOT, { recursive: true });

let browser: Browser | null = null;
let exitFailure: unknown = null;
try {
  await harness.start();
  browser = await chromium.launch({
    headless: !HEADED,
    args: ['--no-sandbox', '--disable-gpu'],
    ...(HEADED ? { slowMo: 60 } : {}),
  });
  console.log(`→ Chromium launched in ${HEADED ? 'headed/manual-visible' : 'headless'} mode.`);
  await warmup(browser);
  const profileFailures: string[] = [];
  const profileConfigs = [
    { name: 'desktop', viewport: { width: 1280, height: 900 }, mockPopupBlocker: false },
    { name: 'mobile', viewport: { width: 390, height: 844 }, mockPopupBlocker: true },
  ].filter((profileConfig) => !PROFILE_FILTER || profileConfig.name === PROFILE_FILTER);
  if (profileConfigs.length === 0) {
    throw new Error(`Unknown Presenter profile: ${PROFILE_FILTER}`);
  }
  for (const profileConfig of profileConfigs) {
    try {
      await verifyProfile(
        browser,
        profileConfig.name,
        profileConfig.viewport,
        profileConfig.mockPopupBlocker
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const current = evidence.find((item) => item.profile === profileConfig.name);
      if (current) current.failure = message;
      profileFailures.push(`${profileConfig.name}: ${message}`);
      console.error(`✗ Presenter E2E ${profileConfig.name}: ${message}`);
    }
  }
  if (profileFailures.length > 0) {
    throw new Error(`Presenter profile failures:\n${profileFailures.join('\n')}`);
  }
  console.log('✓ Presenter two-window browser checkpoint passed.');
} catch (error) {
  exitFailure = error;
  process.exitCode = 1;
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  const reportPath = path.join(ARTIFACT_ROOT, 'evidence.json');
  fs.writeFileSync(
    reportPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        baseUrl: BASE_URL,
        headed: HEADED,
        serverRestarts: harness.restarts,
        passed: exitFailure === null,
        failure:
          exitFailure instanceof Error
            ? exitFailure.message
            : exitFailure === null
              ? null
              : String(exitFailure),
        profiles: evidence,
      },
      null,
      2
    )
  );
  console.log(`→ Presenter evidence: ${path.relative(process.cwd(), reportPath)}`);
  await browser?.close();
  harness.stop();
}
