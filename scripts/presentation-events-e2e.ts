import assert from 'node:assert/strict';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';
import type { Scenario } from '../src/types/scenario.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const hasFlag = (name: string): boolean => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4412);
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const CREATED = '2026-08-28T10:00:00.000Z';
const HARNESS_MODULE = '/src/lib/testing/presentationEventsHarness.ts';

const fixture: Scenario = {
  id: 'presentation-events-browser-proof',
  version: '3.0',
  startNodeId: 'decision',
  meta: {
    title: 'PRESENTATION-SENSITIVE-SCENARIO',
    created: CREATED,
    modified: CREATED,
  },
  settings: { allowReplay: true, undoModel: 'linear' },
  variables: [{ id: 'privateAnswer', label: 'Private answer', type: 'string', initial: '' }],
  nodes: [
    {
      id: 'decision',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'PRESENTATION-SENSITIVE-DECISION',
        content: 'PRESENTATION-SENSITIVE-PROSE [Continue inline](choice:go)',
        sceneMode: 'decision',
        presenterNotes: 'PRESENTATION-SENSITIVE-NOTES',
        outputs: [
          { id: 'go', type: 'button', label: 'Continue inline', order: 0 },
          {
            id: 'answer',
            type: 'text',
            label: 'PRESENTATION-SENSITIVE-INPUT',
            order: 1,
            input: { var: 'privateAnswer' },
          },
        ],
      },
    },
    {
      id: 'quiz',
      type: 'node',
      position: { x: 400, y: 0 },
      data: {
        title: 'PRESENTATION-SENSITIVE-QUIZ',
        content: 'Quiz content',
        sceneMode: 'quiz',
        outputs: [{ id: 'finish', type: 'button', label: 'Finish', order: 0 }],
      },
    },
    {
      id: 'terminal',
      type: 'outcome',
      position: { x: 800, y: 0 },
      data: {
        title: 'PRESENTATION-SENSITIVE-TERMINAL',
        content: 'Terminal content',
        outputs: [],
      },
    },
  ],
  edges: [
    { id: 'edge-go', source: 'decision', target: 'quiz', sourceHandle: 'go' },
    { id: 'edge-answer', source: 'decision', target: 'quiz', sourceHandle: 'answer' },
    { id: 'edge-finish', source: 'quiz', target: 'terminal', sourceHandle: 'finish' },
  ],
};

interface BrowserPresentationEvent {
  seq: number;
  eventId: string;
  occurrence: number;
  occurrenceId: string;
  occurrenceKey: string;
  type: 'scene.entered' | 'decision.shown';
  data: Record<string, unknown>;
}

interface BrowserSnapshot {
  read: {
    status: string;
    log?: { events: BrowserPresentationEvent[]; incomplete: unknown };
  };
  raw: string | null;
}

async function mountRecorderPlayer(page: Page): Promise<void> {
  const result = await page.evaluate(
    async ({ modulePath, scenario, runId }) => {
      const runtimeImport = (specifier: string) => import(/* @vite-ignore */ specifier);
      const module = (await runtimeImport(modulePath)) as {
        mountPresentationEventsHarness(value: Scenario, id: string): Promise<unknown>;
      };
      return module.mountPresentationEventsHarness(scenario, runId);
    },
    { modulePath: HARNESS_MODULE, scenario: fixture, runId: RUN_ID }
  );
  assert.deepEqual(result, { status: 'mounted', runId: RUN_ID });
  await page.locator('[data-presentation-events-harness]').waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
}

async function snapshot(page: Page): Promise<BrowserSnapshot> {
  return page.evaluate(async (modulePath) => {
    const runtimeImport = (specifier: string) => import(/* @vite-ignore */ specifier);
    const module = (await runtimeImport(modulePath)) as {
      presentationEventsHarnessSnapshot(): BrowserSnapshot;
    };
    return module.presentationEventsHarnessSnapshot();
  }, HARNESS_MODULE);
}

async function waitForEvents(page: Page, count: number): Promise<BrowserSnapshot> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const current = await snapshot(page);
    if (current.read.status === 'ok' && current.read.log?.events.length === count) return current;
    await page.waitForTimeout(50);
  }
  throw new Error(`Timed out waiting for ${count} presentation events.`);
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const size = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-presentation-events-harness]');
    return {
      client: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      root: root?.scrollWidth ?? 0,
    };
  });
  assert.ok(
    size.document <= size.client + 1 &&
      size.body <= size.client + 1 &&
      size.root <= size.client + 1,
    `${label} must not scroll horizontally: ${JSON.stringify(size)}`
  );
}

async function proveRecordedFlow(page: Page, width: number): Promise<void> {
  await page.goto(`${BASE_URL}/about`, { waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await mountRecorderPlayer(page);

  const initial = await waitForEvents(page, 2);
  assert.deepEqual(
    initial.read.log?.events.map((event) => event.type),
    ['scene.entered', 'decision.shown']
  );
  assert.deepEqual(initial.read.log?.events[1]?.data, {
    sceneId: 'decision',
    sceneMode: 'decision',
    outputs: [
      {
        outputId: 'go',
        control: 'choice',
        enabled: true,
        surface: 'scene-content',
        placement: 'inline',
      },
      {
        outputId: 'answer',
        control: 'input',
        enabled: true,
        surface: 'standard-affordances',
        placement: 'after-content',
      },
    ],
  });
  await assertNoOverflow(page, `${width}px recorded Decision`);

  await page.locator('[data-choice-id="go"]').click();
  const quiz = await waitForEvents(page, 3);
  assert.equal(quiz.read.log?.events.at(-1)?.type, 'scene.entered');
  assert.deepEqual(quiz.read.log?.events.at(-1)?.data, {
    sceneId: 'quiz',
    sceneMode: 'quiz',
  });
  assert.equal(
    quiz.read.log?.events.filter((event) => event.type === 'decision.shown').length,
    1,
    'Quiz must not be mislabeled as Decision'
  );

  await page.getByRole('button', { name: /^Back( to |$)/ }).click();
  const backed = await waitForEvents(page, 5);
  assert.deepEqual(
    backed.read.log?.events.slice(-2).map((event) => event.type),
    ['scene.entered', 'decision.shown']
  );
  assert.equal(
    backed.read.log?.events[3]?.occurrenceKey,
    backed.read.log?.events[0]?.occurrenceKey,
    'Back must append the re-presented route even when its route hash repeats'
  );

  await page.locator('[data-choice-id="go"]').click();
  const replayed = await waitForEvents(page, 6);
  assert.equal(
    replayed.read.log?.events[5]?.occurrenceKey,
    replayed.read.log?.events[2]?.occurrenceKey
  );

  await page.reload({ waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await mountRecorderPlayer(page);
  const remounted = await waitForEvents(page, 6);
  assert.equal(remounted.read.log?.events.length, 6, 'same-position remount must adjacent-dedupe');

  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  await waitForEvents(page, 7);
  await page.getByRole('button', { name: 'Play again', exact: true }).click();
  const restarted = await waitForEvents(page, 9);
  assert.deepEqual(
    restarted.read.log?.events.map((event) => event.seq),
    [1, 2, 3, 4, 5, 6, 7, 8, 9]
  );
  assert.deepEqual(
    restarted.read.log?.events.map((event) => event.occurrence),
    [1, 1, 2, 3, 3, 4, 5, 6, 6]
  );
  assert.equal(restarted.read.log?.incomplete, null);

  const raw = restarted.raw ?? '';
  for (const forbidden of [
    'PRESENTATION-SENSITIVE',
    'privateAnswer',
    'presenterNotes',
    'payload',
    '"label"',
    '"content"',
    '"route"',
  ]) {
    assert.ok(!raw.includes(forbidden), `presentation bytes leaked ${forbidden}`);
  }
  await assertNoOverflow(page, `${width}px restarted Decision`);
}

async function proveOrdinaryPlayerIsInert(page: Page, width: number): Promise<void> {
  const ordinary: Scenario = {
    ...structuredClone(fixture),
    id: `ordinary-player-${width}`,
    meta: { ...fixture.meta, title: `Ordinary Player ${width}` },
  };
  await page.evaluate((scenario) => {
    localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
  }, ordinary);
  await page.goto(`${BASE_URL}/player?id=${encodeURIComponent(ordinary.id)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page.getByRole('heading', { level: 1, name: ordinary.meta.title }).waitFor();
  const presentationKeys = await page.evaluate((scenarioId) => {
    const runPrefix = `cynario_presentation_events_run_${encodeURIComponent(scenarioId)}::`;
    const indexKey = `cynario_presentation_events_index_${encodeURIComponent(scenarioId)}`;
    return Array.from({ length: localStorage.length }, (_, index) =>
      localStorage.key(index)
    ).filter((key): key is string => !!key && (key.startsWith(runPrefix) || key === indexKey));
  }, ordinary.id);
  assert.deepEqual(
    presentationKeys,
    [],
    'ordinary /player must not activate presentation recording'
  );
  await assertNoOverflow(page, `${width}px ordinary Player`);
}

async function verifyViewport(browser: Browser, width: number, height: number): Promise<void> {
  const context: BrowserContext = await browser.newContext({
    viewport: { width, height },
    ...(width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  const page = await context.newPage();
  const failures: string[] = [];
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
  page.on('requestfailed', (request) => {
    if (!isIgnoredResource(request.url())) {
      failures.push(`request failed: ${request.url()} ${request.failure()?.errorText ?? ''}`);
    }
  });

  await proveRecordedFlow(page, width);
  await proveOrdinaryPlayerIsInert(page, width);
  assert.deepEqual(failures, [], `${width}px browser run emitted errors`);
  await context.close();
  console.log(`✓ Presentation events ${width}×${height}`);
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await verifyViewport(browser, viewport.width, viewport.height);
  }
  console.log('✓ Presentation events browser gate passed.');
} finally {
  await browser?.close();
  await harness.stop();
}
