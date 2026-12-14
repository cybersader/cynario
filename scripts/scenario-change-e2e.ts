import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { scenarioChangeTargetFingerprint } from '../src/lib/scenarioChanges/targetFingerprint.ts';
import { parseScenarioChangeBatch } from '../src/lib/scenarioChanges/parse.ts';
import { preflightScenarioChanges } from '../src/lib/scenarioChanges/preflight.ts';
import { inspectImport } from '../src/lib/storage.ts';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';
import { revealScenarioHomeAiActions } from '../src/lib/testing/scenarioHomeActions.ts';
import type { Scenario } from '../src/types/scenario.ts';
import type { ScenarioChangeSetV1 } from '../src/types/scenarioChange.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}
const hasFlag = (name: string): boolean => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4407);
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const TIMEOUT_MS = 120_000;
const SCREENSHOT_DIR = process.env.SCENARIO_CHANGE_SCREENSHOT_DIR;
const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

const VIEWPORTS = [
  { width: 1280, height: 900 },
  { width: 900, height: 900 },
  { width: 390, height: 844 },
] as const;

function fixtureUuid(value: number): string {
  return `10000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
}

const EXTERNAL_SCENARIO_ID = fixtureUuid(1);
const START_SCENE_ID = fixtureUuid(2);
const END_SCENE_ID = fixtureUuid(3);
const DIRECT_OUTPUT_ID = fixtureUuid(4);
const BRANCH_OUTPUT_ID = fixtureUuid(5);
const BASELINE_PATH_ID = fixtureUuid(6);
const ADDED_SCENE_ID = fixtureUuid(7);
const ADDED_PRIMARY_OUTPUT_ID = fixtureUuid(8);
const ADDED_SECONDARY_OUTPUT_ID = fixtureUuid(9);
const APP_VALIDATION_ID = fixtureUuid(10);

const baselineArtifact = {
  cynario: '1.0',
  exported: '2026-08-25T08:00:00.000Z',
  scenario: {
    id: EXTERNAL_SCENARIO_ID,
    version: '3.0',
    startNodeId: START_SCENE_ID,
    meta: {
      title: 'Scenario change-set browser proof',
      description: 'A deterministic complete baseline for the permanent Scenario change-set gate.',
      author: 'Cynario browser gate',
      created: '2026-08-25T08:00:00.000Z',
      modified: '2026-08-25T08:00:00.000Z',
      tags: ['scenario change set', 'browser proof'],
    },
    nodes: [
      {
        id: START_SCENE_ID,
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Baseline start',
          presenterNotes: 'Ask the team to explain their first choice.',
          content: 'Choose whether to finish or investigate.',
          contentType: 'markdown',
          sceneMode: 'decision',
          outputs: [
            {
              id: DIRECT_OUTPUT_ID,
              type: 'button',
              label: 'Finish now',
              order: 0,
            },
            {
              id: BRANCH_OUTPUT_ID,
              type: 'button',
              label: 'Investigate',
              order: 1,
            },
          ],
        },
      },
      {
        id: END_SCENE_ID,
        type: 'outcome',
        position: { x: 620, y: 0 },
        data: {
          title: 'Baseline ending',
          content: 'The baseline is complete.',
          contentType: 'markdown',
          sceneMode: 'decision',
          outputs: [],
          outcome: { type: 'success' },
        },
      },
    ],
    edges: [
      {
        id: BASELINE_PATH_ID,
        source: START_SCENE_ID,
        target: END_SCENE_ID,
        sourceHandle: DIRECT_OUTPUT_ID,
      },
    ],
  } satisfies Scenario,
};

const BASELINE_TEXT = `${JSON.stringify(baselineArtifact, null, 2)}\n`;

interface BrowserHistoryProjection {
  undo: Array<{ type: string; label: string | null; operationCount: number | null }>;
  redo: Array<{ type: string; label: string | null; operationCount: number | null }>;
}

interface BrowserStateProjection {
  current: Scenario | null;
  stored: Scenario | null;
  history: BrowserHistoryProjection;
  graph: {
    nodes: string[];
    status: string;
  };
}

function oneFileChange(scenarioId: string, baseFingerprint: string): ScenarioChangeSetV1 {
  return {
    format: 'cynario-scenario-change/1',
    changeId: fixtureUuid(20),
    batchId: fixtureUuid(21),
    sequence: 1,
    dependsOn: [],
    created: '2026-08-25T09:00:00.000Z',
    summary: 'Clarify the baseline start Scene',
    target: {
      scenarioId,
      schemaVersion: '3.0',
      baseFingerprint,
    },
    operations: [
      {
        operationId: fixtureUuid(22),
        op: 'scene.update',
        sceneId: START_SCENE_ID,
        set: { title: 'Baseline start reviewed' },
      },
    ],
  };
}

function dependentBatch(
  scenarioId: string,
  baseFingerprint: string
): { first: ScenarioChangeSetV1; second: ScenarioChangeSetV1 } {
  const firstChangeId = fixtureUuid(30);
  return {
    first: {
      format: 'cynario-scenario-change/1',
      changeId: firstChangeId,
      batchId: fixtureUuid(31),
      sequence: 1,
      dependsOn: [],
      created: '2026-08-25T09:10:00.000Z',
      summary: 'Add and refine the investigation Scene',
      target: {
        scenarioId,
        schemaVersion: '3.0',
        baseFingerprint,
      },
      operations: [
        {
          operationId: fixtureUuid(32),
          op: 'scene.add',
          scene: {
            id: ADDED_SCENE_ID,
            type: 'decision',
            position: { x: 310, y: 190 },
            data: {
              title: 'Investigate the alert',
              content: 'Inspect the evidence before choosing a response.',
              contentType: 'markdown',
              sceneMode: 'decision',
              outputs: [
                {
                  id: ADDED_PRIMARY_OUTPUT_ID,
                  type: 'button',
                  label: 'Resolve',
                  order: 0,
                },
              ],
            },
          },
        },
        {
          operationId: fixtureUuid(33),
          op: 'scene.update',
          sceneId: ADDED_SCENE_ID,
          set: {
            title: 'Investigate and verify',
            content: 'Inspect the evidence, verify the request, and choose a response.',
          },
        },
      ],
    },
    second: {
      format: 'cynario-scenario-change/1',
      changeId: fixtureUuid(34),
      batchId: fixtureUuid(31),
      sequence: 2,
      dependsOn: [firstChangeId],
      created: '2026-08-25T09:11:00.000Z',
      summary: 'Complete the investigation outputs and paths',
      target: {
        scenarioId,
        schemaVersion: '3.0',
        baseFingerprint,
      },
      operations: [
        {
          operationId: fixtureUuid(35),
          op: 'output.add',
          sceneId: ADDED_SCENE_ID,
          output: {
            id: ADDED_SECONDARY_OUTPUT_ID,
            type: 'button',
            label: 'Escalate',
            order: 1,
          },
        },
        {
          operationId: fixtureUuid(36),
          op: 'path.connect',
          path: {
            id: fixtureUuid(37),
            fromSceneId: START_SCENE_ID,
            outputId: BRANCH_OUTPUT_ID,
            toSceneId: ADDED_SCENE_ID,
          },
        },
        {
          operationId: fixtureUuid(38),
          op: 'path.connect',
          path: {
            id: fixtureUuid(39),
            fromSceneId: ADDED_SCENE_ID,
            outputId: ADDED_PRIMARY_OUTPUT_ID,
            toSceneId: END_SCENE_ID,
          },
        },
        {
          operationId: fixtureUuid(40),
          op: 'path.connect',
          path: {
            id: fixtureUuid(41),
            fromSceneId: ADDED_SCENE_ID,
            outputId: ADDED_SECONDARY_OUTPUT_ID,
            toSceneId: END_SCENE_ID,
          },
        },
      ],
    },
  };
}

function asInputFile(name: string, change: ScenarioChangeSetV1) {
  return {
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(`${JSON.stringify(change, null, 2)}\n`),
  };
}

async function readBuilderState(page: Page): Promise<BrowserStateProjection> {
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
        value = JSON.parse(JSON.stringify(next)) as T;
      });
      unsubscribe();
      return value;
    };

    const current = readStore<Scenario | null>(scenarioModule.currentScenario);
    const history = readStore<{
      undoStack: Array<{ type: string; label?: string; operations?: unknown[] }>;
      redoStack: Array<{ type: string; label?: string; operations?: unknown[] }>;
    }>(historyModule.historyStore);
    const storedRaw = current ? localStorage.getItem(`cynario_scenario_${current.id}`) : null;
    const status = Array.from(document.querySelectorAll('footer'))
      .map((footer) => footer.textContent?.replace(/\s+/g, ' ').trim() ?? '')
      .find((text) => /nodes:|paths:|All changes saved locally|Saved/.test(text));

    return {
      current,
      stored: storedRaw ? (JSON.parse(storedRaw) as Scenario) : null,
      history: {
        undo: history.undoStack.map((operation) => ({
          type: operation.type,
          label: operation.label ?? null,
          operationCount: operation.operations?.length ?? null,
        })),
        redo: history.redoStack.map((operation) => ({
          type: operation.type,
          label: operation.label ?? null,
          operationCount: operation.operations?.length ?? null,
        })),
      },
      graph: {
        nodes: Array.from(document.querySelectorAll('.svelte-flow__node'))
          .map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
          .sort(),
        status: status ?? '',
      },
    };
  });
}

async function resetToBaseline(page: Page, baseline: Scenario): Promise<void> {
  await page.evaluate((scenario) => {
    localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
  }, baseline);
  await page.goto(`${BASE_URL}/builder?id=${encodeURIComponent(baseline.id)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  const reset = await readBuilderState(page);
  assert.deepEqual(reset.current, baseline, 'reset must restore the exact imported baseline');
  assert.deepEqual(reset.history, { undo: [], redo: [] }, 'reset must clear Builder history');
}

async function openAiChanges(page: Page, scenarioId: string): Promise<void> {
  await page.goto(
    `${BASE_URL}/builder?id=${encodeURIComponent(scenarioId)}&aiChanges=1&proof=scenario-change#gate`,
    { waitUntil: 'networkidle', timeout: TIMEOUT_MS }
  );
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const url = new URL(page.url());
  assert.equal(url.searchParams.get('id'), scenarioId);
  assert.equal(url.searchParams.get('proof'), 'scenario-change');
  assert.equal(url.searchParams.has('aiChanges'), false, 'one-shot query must be removed');
  assert.equal(url.hash, '#gate', 'unrelated hash must be preserved');
}

async function proveLazyReviewLoadFailureFocus(browser: Browser): Promise<void> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await installBrowserStubs(context);
  await context.addInitScript((scenario: Scenario) => {
    localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
    localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
  }, baselineArtifact.scenario);
  let blockedModuleRequest = false;
  await context.route(
    /\/src\/components\/scenario-changes\/AiChangesModal\.svelte(?:\?|$)/,
    (route) => {
      blockedModuleRequest = true;
      return route.abort('failed');
    }
  );
  const page = await context.newPage();

  try {
    await page.goto(`${BASE_URL}/builder?id=${encodeURIComponent(EXTERNAL_SCENARIO_ID)}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const trigger = page.locator('[data-builder-app-menu-trigger]');
    await trigger.click();
    await page.locator('[data-ai-changes-menu-action]').click();
    await page.waitForFunction(
      () => document.activeElement?.matches('[data-builder-app-menu-trigger]') === true,
      undefined,
      { timeout: TIMEOUT_MS }
    );

    assert.equal(blockedModuleRequest, true, 'the proof must abort the lazy AI review module');
    assert.equal(await page.locator('[data-ai-changes-modal]').count(), 0);
    assert.equal(
      await trigger.evaluate((element) => document.activeElement === element),
      true,
      'a failed lazy AI review import must restore the stable app-menu trigger'
    );
  } finally {
    await context.close();
  }
}

async function proveAppMenuFocus(page: Page, baseline: Scenario): Promise<void> {
  await resetToBaseline(page, baseline);
  const trigger = page.locator('[data-builder-app-menu-trigger]');
  if (!(await trigger.isVisible())) return;

  await trigger.click();
  await page.locator('[data-ai-changes-menu-action]').click();
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page
    .locator('[data-ai-changes-modal] > section')
    .getByRole('button', { name: 'Close AI changes review' })
    .click();
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached', timeout: TIMEOUT_MS });
  assert.equal(
    await trigger.evaluate((element) => document.activeElement === element),
    true,
    'closing AI changes must restore focus to the stable app-menu trigger'
  );

  await trigger.click();
  await page.locator('[data-ai-changes-menu-action]').click();
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.keyboard.press('Escape');
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached', timeout: TIMEOUT_MS });
  assert.equal(
    await trigger.evaluate((element) => document.activeElement === element),
    true,
    'Escape from AI changes must restore focus to the stable app-menu trigger'
  );

  await trigger.click();
  await page.locator('[data-ai-changes-menu-action]').click();
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.waitForFunction(() => history.state?.cynOverlay === true);
  await page.evaluate(() => history.back());
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached', timeout: TIMEOUT_MS });
  assert.equal(
    await trigger.evaluate((element) => document.activeElement === element),
    true,
    'browser Back from idle AI changes must restore focus to the stable app-menu trigger'
  );
}

async function assertNarrowSurface(page: Page, rootSelector: string, label: string): Promise<void> {
  if ((await page.viewportSize())?.width !== 390) return;
  const result = await page.evaluate((selector) => {
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const scrollWidth = Math.max(
      document.documentElement.scrollWidth,
      document.body?.scrollWidth ?? 0
    );
    const root = document.querySelector(selector);
    if (!root) return { missing: true, viewportWidth, scrollWidth, undersized: [] };
    const controls = Array.from(
      root.querySelectorAll<HTMLElement>(
        'button, a[href], [role="button"], summary, input:not([type="hidden"]):not([type="file"]), textarea, select'
      )
    );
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
          rect.top <= viewportHeight &&
          rect.right >= 0 &&
          rect.left <= viewportWidth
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
    return { missing: false, viewportWidth, scrollWidth, undersized };
  }, rootSelector);

  assert.equal(result.missing, false, `${label} root must exist`);
  assert.ok(
    result.scrollWidth <= result.viewportWidth + 2,
    `${label} must not scroll horizontally: ${JSON.stringify(result)}`
  );
  assert.deepEqual(result.undersized, [], `${label} has visible controls below 44px`);
}

async function assertNarrowNotice(page: Page, selector: string, label: string): Promise<void> {
  if ((await page.viewportSize())?.width !== 390) return;
  const result = await page.evaluate((rootSelector) => {
    const root = document.querySelector<HTMLElement>(rootSelector);
    if (!root) return { missing: true };
    const rect = root.getBoundingClientRect();
    return {
      missing: false,
      viewportWidth: window.innerWidth,
      left: rect.left,
      right: rect.right,
      clientWidth: root.clientWidth,
      scrollWidth: root.scrollWidth,
    };
  }, selector);
  assert.equal(result.missing, false, `${label} root must exist`);
  if (result.missing) return;
  assert.ok(result.left >= -1, `${label} must remain inside the left viewport edge`);
  assert.ok(
    result.right <= result.viewportWidth + 1,
    `${label} must remain inside the right viewport edge`
  );
  assert.ok(
    result.scrollWidth <= result.clientWidth + 1,
    `${label} content must wrap without horizontal clipping`
  );
}

async function assertValidFixture(
  scenario: Scenario,
  files: Array<{ name: string; change: ScenarioChangeSetV1 }>
): Promise<void> {
  const parsed = parseScenarioChangeBatch(
    files.map((file) => ({ name: file.name, text: JSON.stringify(file.change) }))
  );
  assert.equal(parsed.ok, true, parsed.ok ? undefined : parsed.message);
  if (!parsed.ok) return;
  const preflight = await preflightScenarioChanges(scenario, parsed.batch);
  assert.equal(preflight.ok, true, preflight.ok ? undefined : preflight.message);
}

async function importBaseline(page: Page): Promise<{
  scenarioId: string;
  baseline: Scenario;
  fingerprint: string;
}> {
  await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await page.getByRole('link', { name: 'Create with AI' }).first().click();
  await page.waitForURL('**/create/with-ai');
  await page.locator('[data-ai-context-workspace][data-hydrated="true"]').waitFor({
    timeout: TIMEOUT_MS,
  });

  await page.getByRole('button', { name: 'Import AI result' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import a scenario' });
  await dialog.locator('textarea[placeholder*="cynario"]').fill(BASELINE_TEXT);
  await dialog.getByRole('button', { name: 'Review', exact: true }).click();
  await dialog.getByText('passed the safety check', { exact: false }).waitFor({
    timeout: TIMEOUT_MS,
  });
  await dialog.getByRole('button', { name: 'Open scenario' }).click();
  await dialog.getByText('Added to your library', { exact: false }).waitFor({
    timeout: TIMEOUT_MS,
  });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();

  const continuation = page.locator('[data-continuation-workspace]');
  await continuation.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await continuation.locator('[data-continuation-scenario-id]').waitFor({
    state: 'visible',
    timeout: TIMEOUT_MS,
  });
  const scenarioId = (
    await continuation.locator('[data-continuation-scenario-id]').textContent()
  )?.trim();
  assert.ok(scenarioId, 'Create with AI must expose the app-assigned Scenario ID');
  assert.match(
    scenarioId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'app-assigned Scenario ID must be UUID v4'
  );
  assert.notEqual(
    scenarioId,
    EXTERNAL_SCENARIO_ID,
    'import must not reuse the external Scenario ID'
  );

  const stored = await page.evaluate((id) => {
    const raw = localStorage.getItem(`cynario_scenario_${id}`);
    return raw ? (JSON.parse(raw) as Scenario) : null;
  }, scenarioId);
  assert.ok(stored, 'imported baseline must be stored under the app-assigned ID');
  assert.equal(stored.id, scenarioId);
  assert.equal(stored.meta.title, baselineArtifact.scenario.meta.title);
  assert.equal(stored.nodes.length, 2);
  assert.equal(stored.edges.length, 1);

  const fingerprint = await scenarioChangeTargetFingerprint(stored);
  assert.equal(
    (await continuation.locator('[data-continuation-fingerprint]').textContent())?.trim(),
    fingerprint,
    'continuation target must use the real canonical Scenario fingerprint'
  );
  const targetText = await continuation
    .getByLabel('Scenario change set continuation target')
    .inputValue();
  const target = JSON.parse(targetText) as {
    scenarioId: string;
    schemaVersion: string;
    baseFingerprint: string;
    artifactFormat: string;
    supportedOperations: string[];
  };
  assert.deepEqual(target, {
    scenarioId,
    schemaVersion: '3.0',
    baseFingerprint: fingerprint,
    artifactFormat: 'cynario-scenario-change/1',
    supportedOperations: ['scene.add', 'scene.update', 'output.add', 'path.connect'],
  });
  assert.equal(
    await continuation.locator('[data-ai-changes-entry]').getAttribute('href'),
    `/builder?id=${scenarioId}&aiChanges=1`
  );
  await assertNarrowSurface(page, '[data-continuation-workspace]', 'Create with AI continuation');

  return { scenarioId, baseline: stored, fingerprint };
}

async function proveScenarioHomeEntry(page: Page, scenarioId: string): Promise<void> {
  await page.goto(`${BASE_URL}/scenarios/detail?id=${encodeURIComponent(scenarioId)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page
    .getByRole('heading', { level: 1, name: baselineArtifact.scenario.meta.title })
    .waitFor({ timeout: TIMEOUT_MS });
  await revealScenarioHomeAiActions(page);
  const entry = page.locator('[data-ai-changes-entry]');
  assert.equal(
    await entry.getAttribute('href'),
    `/builder?id=${scenarioId}&aiChanges=1`,
    'Scenario Home must target the matching saved Scenario'
  );
  await assertNarrowSurface(
    page,
    'section[aria-labelledby="scenario-actions-heading"]',
    'Scenario Home actions'
  );
  await entry.click();
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const url = new URL(page.url());
  assert.equal(url.searchParams.get('id'), scenarioId);
  assert.equal(url.searchParams.has('aiChanges'), false);
}

async function selectFiles(page: Page, files: ReturnType<typeof asInputFile>[]): Promise<void> {
  await page.locator('[data-ai-changes-file-input]').setInputFiles(files);
}

async function proveStaleRejection(
  page: Page,
  baseline: Scenario,
  baselineFingerprint: string
): Promise<void> {
  const before = await readBuilderState(page);
  assert.deepEqual(before.current, baseline);
  assert.deepEqual(before.stored, baseline);
  assert.deepEqual(before.history, { undo: [], redo: [] });

  const staleBase = structuredClone(baseline);
  staleBase.nodes[0].data.content = `${staleBase.nodes[0].data.content} stale`;
  const staleFingerprint = await scenarioChangeTargetFingerprint(staleBase);
  assert.notEqual(staleFingerprint, baselineFingerprint);
  const stale = oneFileChange(baseline.id, staleFingerprint);
  stale.summary = 'Update the introduction';
  stale.operations = [
    {
      op: 'scene.update',
      operationId: fixtureUuid(789),
      sceneId: START_SCENE_ID,
      set: { presenterNotes: null },
    },
  ];
  assert.equal(await page.locator('[data-ai-changes-file-input]').getAttribute('accept'), null);
  await page.getByRole('button', { name: 'Paste changes' }).click();
  const pasted = page.getByLabel('Change JSON');
  await pasted.fill(JSON.stringify(stale, null, 2));
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'paste changes');
  const viewport = page.viewportSize();
  if (SCREENSHOT_DIR && viewport && viewport.width !== 900) {
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `paste-${viewport.width}x${viewport.height}.png`),
    });
  }
  await page.getByRole('button', { name: 'Check changes' }).click();

  const rejection = page.locator('[data-ai-changes-rejection]');
  await rejection.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    (await rejection.innerText()).includes(
      `The Scenario content fingerprint changed from ${staleFingerprint} to ${baselineFingerprint}.`
    )
  );
  assert.equal(await page.locator('[data-apply-ai-changes]').count(), 0);
  assert.equal(
    await rejection.evaluate((element) => document.activeElement === element),
    true,
    'stale rejection must receive deterministic focus'
  );
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'stale rejection modal');

  const after = await readBuilderState(page);
  assert.deepEqual(
    after,
    before,
    'stale preflight must not change state, storage, graph, or history'
  );

  await page.getByRole('button', { name: 'Review against the current Scenario' }).click();
  const fields = page.locator('[data-reviewed-fields]');
  await fields.waitFor({ state: 'visible' });
  assert.ok((await fields.innerText()).includes('Delete value'));
  assert.equal(await fields.locator('code').first().getAttribute('title'), START_SCENE_ID);
  assert.ok((await fields.innerText()).includes('Ask the team to explain their first choice.'));
  assert.deepEqual(await readBuilderState(page), before);
  if (SCREENSHOT_DIR && viewport && viewport.width !== 900) {
    await page
      .locator('#ai-changes-preview-heading')
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `stale-review-${viewport.width}x${viewport.height}.png`),
    });
  }
  await selectFiles(page, [asInputFile('stale.txt', stale)]);
  await page.locator('[data-prepare-fresh-ai-edit-kit]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached' });
  assert.equal(
    (await page.locator('[data-ai-edit-kit-scenario-id]').textContent())?.trim(),
    baseline.id,
    'stale recovery must package the Scenario that is open now'
  );
  assert.equal(
    (await page.locator('[data-ai-edit-kit-fingerprint]').textContent())?.trim(),
    baselineFingerprint,
    'stale recovery must package the fresh current fingerprint'
  );
  assert.ok(
    (await page.locator('[data-ai-edit-kit-status]').innerText()).includes(
      'Nothing has been copied or downloaded.'
    )
  );
  assert.deepEqual(
    await readBuilderState(page),
    before,
    'fresh-kit handoff after stale rejection must leave state and history unchanged'
  );
  await page.locator('[data-ai-edit-kit-close]').click();
  await page.locator('[data-ai-edit-kit-modal]').waitFor({ state: 'detached' });
}

async function proveSkippedScene(
  page: Page,
  baseline: Scenario,
  baselineFingerprint: string
): Promise<void> {
  const endTitle = baseline.nodes.find((node) => node.id === END_SCENE_ID)!.data.title;
  const mixed = oneFileChange(baseline.id, baselineFingerprint);
  mixed.operations = [
    {
      operationId: fixtureUuid(40),
      op: 'scene.update',
      sceneId: END_SCENE_ID,
      set: { title: endTitle },
    },
    ...mixed.operations,
  ];
  await assertValidFixture(baseline, [{ name: 'mixed-skip.cynario-change', change: mixed }]);
  await resetToBaseline(page, baseline);
  await openAiChanges(page, baseline.id);
  const before = await readBuilderState(page);
  await selectFiles(page, [asInputFile('mixed-skip.cynario-change', mixed)]);

  const skipped = page.locator('[data-ai-changes-skipped]');
  await skipped.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    (await skipped.innerText()).includes(
      `No change needed for Scene “${endTitle}”: it already matches.`
    )
  );
  assert.equal(await page.locator('[data-ai-changes-rejection]').count(), 0);
  await skipped.scrollIntoViewIfNeeded();
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'skipped Scene review');
  const viewport = page.viewportSize();
  if (SCREENSHOT_DIR && viewport && viewport.width !== 900) {
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `skipped-${viewport.width}x${viewport.height}.png`),
    });
  }
  await page
    .locator('[data-ai-changes-modal]')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();

  const unchanged = oneFileChange(baseline.id, baselineFingerprint);
  unchanged.operations = [mixed.operations[0]];
  await openAiChanges(page, baseline.id);
  await selectFiles(page, [asInputFile('unchanged.cynario-change', unchanged)]);
  const nothing = page.locator('[data-ai-changes-nothing-to-change]');
  await nothing.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    (await nothing.innerText()).includes('Nothing to change. These changes may already be applied.')
  );
  assert.equal(await page.locator('[data-apply-ai-changes]').count(), 0);
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'nothing-to-change notice');
  if (SCREENSHOT_DIR && viewport && viewport.width !== 900) {
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `nothing-${viewport.width}x${viewport.height}.png`),
    });
  }
  assert.deepEqual(
    await readBuilderState(page),
    before,
    'skipped and nothing-to-change reviews must not change state, storage, graph, or history'
  );
  await page
    .locator('[data-ai-changes-modal]')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
}

async function proveOneFileApply(
  page: Page,
  baseline: Scenario,
  baselineFingerprint: string
): Promise<void> {
  await openAiChanges(page, baseline.id);
  const change = oneFileChange(baseline.id, baselineFingerprint);
  await assertValidFixture(baseline, [{ name: 'single-valid.txt', change }]);
  await selectFiles(page, [asInputFile('single-valid.txt', change)]);

  const preview = page.locator('[data-ai-changes-preview]');
  await preview.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const previewText = await preview.innerText();
  assert.ok(previewText.includes('single-valid.txt'));
  assert.ok(previewText.includes('Clarify the baseline start Scene'));
  assert.ok(previewText.includes('Scenes updated'));
  assert.ok(previewText.includes('1'));
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'single-file preview modal');

  const before = await readBuilderState(page);
  assert.deepEqual(before.current, baseline);
  assert.deepEqual(before.history, { undo: [], redo: [] });
  await page.waitForFunction(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-apply-ai-changes]');
    return button?.disabled === false && history.state?.cynOverlay === true;
  });
  const admission = await page.locator('[data-apply-ai-changes]').evaluate((button) => {
    const trackedWindow = window as Window & { __scenarioChangePopCount?: number };
    trackedWindow.__scenarioChangePopCount = 0;
    window.addEventListener(
      'popstate',
      () => {
        trackedWindow.__scenarioChangePopCount = (trackedWindow.__scenarioChangePopCount ?? 0) + 1;
      },
      { capture: true }
    );
    const enabled = !(button as HTMLButtonElement).disabled;
    const overlayArmed = history.state?.cynOverlay === true;
    (button as HTMLButtonElement).click();
    history.back();
    return { enabled, overlayArmed };
  });
  assert.deepEqual(admission, { enabled: true, overlayArmed: true });

  const resultNotice = page.locator('[data-ai-changes-result-notice="saved"]');
  await resultNotice.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const after = await readBuilderState(page);
  assert.equal(after.current?.nodes[0].data.title, 'Baseline start reviewed');
  assert.deepEqual(
    after.current,
    after.stored,
    'single-file apply must save before publishing state'
  );
  assert.deepEqual(
    after.history.undo.map((entry) => entry.type),
    ['transaction']
  );
  assert.deepEqual(after.history.redo, []);

  const resultFingerprint = await scenarioChangeTargetFingerprint(after.current!);
  assert.equal(await resultNotice.getAttribute('data-ai-changes-result-scenario-id'), baseline.id);
  assert.equal(
    await resultNotice.getAttribute('data-ai-changes-result-fingerprint'),
    resultFingerprint
  );
  assert.ok((await resultNotice.innerText()).includes('AI changes applied and saved.'));

  await page.waitForFunction(
    () =>
      !document.querySelector('[data-ai-changes-modal]') ||
      ((window as Window & { __scenarioChangePopCount?: number }).__scenarioChangePopCount ?? 0) >=
        1,
    undefined,
    { timeout: TIMEOUT_MS }
  );
  if ((await page.locator('[data-ai-changes-modal]').count()) === 1) {
    assert.equal(await page.locator('#ai-result-fingerprint').inputValue(), resultFingerprint);
    await page.locator('[data-copy-result-fingerprint]').click();
    await page
      .getByRole('button', { name: 'Copied', exact: true })
      .waitFor({ timeout: TIMEOUT_MS });
    assert.equal(
      await page.evaluate(
        () => (window as Window & { __scenarioChangeCopied?: string }).__scenarioChangeCopied
      ),
      resultFingerprint,
      'copy control must emit the visible result fingerprint without clipboard permission'
    );
    await assertNarrowSurface(page, '[data-ai-changes-modal]', 'single-file success modal');
    await page.evaluate(() => history.back());
  }
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached', timeout: TIMEOUT_MS });
  await resultNotice.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(page.url().includes('/builder'), 'finished Apply Back must remain in Builder');
  await assertNarrowSurface(
    page,
    '[data-ai-changes-result-notice="saved"]',
    'Scenario-change result notice'
  );
  await assertNarrowNotice(
    page,
    '[data-ai-changes-result-notice="saved"]',
    'Scenario-change result notice'
  );
  const viewport = page.viewportSize();
  if (SCREENSHOT_DIR && viewport && (viewport.width === 1280 || viewport.width === 390)) {
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(SCREENSHOT_DIR, `success-${viewport.width}x${viewport.height}.png`),
    });
  }
}

async function proveDependentBatch(
  page: Page,
  baseline: Scenario,
  baselineFingerprint: string
): Promise<void> {
  const { first, second } = dependentBatch(baseline.id, baselineFingerprint);
  await assertValidFixture(baseline, [
    { name: '01-add-scene.cynario-change', change: first },
    { name: '02-connect-scene.cynario-change', change: second },
  ]);

  await resetToBaseline(page, baseline);
  await openAiChanges(page, baseline.id);
  const failedBefore = await readBuilderState(page);
  await selectFiles(page, [asInputFile('02-connect-scene.cynario-change', second)]);
  const missingDependency = page.locator('[data-ai-changes-rejection]');
  await missingDependency.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.ok(
    (await missingDependency.innerText()).includes(
      `Dependency ${first.changeId} is not present in the selected batch.`
    )
  );
  assert.equal(await page.locator('[data-apply-ai-changes]').count(), 0);
  assert.equal(
    await missingDependency.evaluate((element) => document.activeElement === element),
    true,
    'dependency rejection must receive deterministic focus'
  );
  assert.deepEqual(
    await readBuilderState(page),
    failedBefore,
    'missing-dependency rejection must not change state, storage, graph, or history'
  );
  await page
    .locator('[data-ai-changes-modal]')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();

  await openAiChanges(page, baseline.id);
  const previewBefore = await readBuilderState(page);
  await selectFiles(page, [
    asInputFile('02-connect-scene.cynario-change', second),
    asInputFile('01-add-scene.cynario-change', first),
  ]);
  const preview = page.locator('[data-ai-changes-preview]');
  await preview.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const ordered = await preview.locator('ol > li').allInnerTexts();
  assert.equal(ordered.length, 2);
  assert.ok(ordered[0].includes('01-add-scene.cynario-change'));
  assert.ok(ordered[1].includes('02-connect-scene.cynario-change'));
  const semantic = await preview.innerText();
  for (const text of [
    'Scenes added',
    'Scenes updated',
    'Outputs added',
    'Paths connected',
    'Add Scene “Investigate the alert”',
    'Update Scene “Investigate the alert”',
    'Add Output “Escalate”',
    'Connect “Investigate”',
  ]) {
    assert.ok(semantic.includes(text), `dependent preview must include ${text}`);
  }
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'dependent preview modal');
  assert.deepEqual(
    await readBuilderState(page),
    previewBefore,
    'valid preview must not change state, storage, graph, or history'
  );
  await page
    .locator('[data-ai-changes-modal]')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  assert.deepEqual(
    await readBuilderState(page),
    previewBefore,
    'cancelling a valid preview must leave state and history unchanged'
  );

  await openAiChanges(page, baseline.id);
  await selectFiles(page, [
    asInputFile('02-connect-scene.cynario-change', second),
    asInputFile('01-add-scene.cynario-change', first),
  ]);
  await page
    .locator('[data-ai-changes-preview]')
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.locator('[data-apply-ai-changes]').click();
  await page
    .getByText('Changes applied and saved', { exact: true })
    .waitFor({ timeout: TIMEOUT_MS });

  const applied = await readBuilderState(page);
  assert.ok(applied.current);
  assert.deepEqual(applied.current, applied.stored, 'batch apply must save first');
  assert.equal(applied.current.settings?.markup?.engine, 'markdoc');
  assert.equal(applied.current.nodes.length, 3);
  assert.equal(applied.current.edges.length, 4);
  assert.equal(
    applied.current.nodes.find((node) => node.id === ADDED_SCENE_ID)?.data.title,
    'Investigate and verify'
  );
  assert.deepEqual(applied.history.redo, []);
  assert.equal(applied.history.undo.length, 1, 'batch apply must create one history entry');
  assert.equal(applied.history.undo[0].type, 'transaction');
  assert.equal(applied.history.undo[0].label, 'Apply AI changes (2 files)');

  const resultFingerprint = await scenarioChangeTargetFingerprint(applied.current);
  assert.equal(await page.locator('#ai-result-fingerprint').inputValue(), resultFingerprint);
  await page.locator('[data-copy-result-fingerprint]').click();
  await page.getByRole('button', { name: 'Copied', exact: true }).waitFor({ timeout: TIMEOUT_MS });
  assert.equal(
    await page.evaluate(
      () => (window as Window & { __scenarioChangeCopied?: string }).__scenarioChangeCopied
    ),
    resultFingerprint
  );
  await assertNarrowSurface(page, '[data-ai-changes-modal]', 'dependent success modal');

  await page.locator('[data-prepare-next-turn-context]').click();
  await page.locator('[data-ai-edit-kit-ready]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.locator('[data-ai-changes-modal]').waitFor({ state: 'detached' });
  assert.equal(
    (await page.locator('[data-ai-edit-kit-scenario-id]').textContent())?.trim(),
    applied.current.id,
    'next-turn handoff must retain the exact committed Scenario ID'
  );
  assert.equal(
    (await page.locator('[data-ai-edit-kit-fingerprint]').textContent())?.trim(),
    resultFingerprint,
    'next-turn handoff must retain the exact committed-result fingerprint'
  );
  assert.deepEqual(
    (await readBuilderState(page)).current,
    applied.current,
    'preparing next-turn context must not replace or mutate the committed result'
  );
  await page.locator('[data-ai-edit-kit-close]').click();
  await page.locator('[data-ai-edit-kit-modal]').waitFor({ state: 'detached' });
  await page.keyboard.press('ControlOrMeta+z');
  const canonicalBaseline: Scenario = {
    ...baseline,
    settings: { ...baseline.settings, markup: { v: 1, engine: 'markdoc' } },
  };
  const undone = await readBuilderState(page);
  assert.deepEqual(
    undone.current,
    canonicalBaseline,
    'one undo must restore the canonical pre-Apply Builder baseline'
  );
  assert.deepEqual(undone.history.undo, []);
  assert.equal(undone.history.redo.length, 1);
  assert.equal(undone.history.redo[0].type, 'transaction');

  await page.waitForFunction(
    ({ id, title }) => {
      const raw = localStorage.getItem(`cynario_scenario_${id}`);
      if (!raw) return false;
      const stored = JSON.parse(raw) as Scenario;
      return stored.nodes[0]?.data.title === title && stored.settings?.markup?.v === 1;
    },
    { id: baseline.id, title: baseline.nodes[0].data.title },
    { timeout: TIMEOUT_MS }
  );
  const autosavedUndo = await readBuilderState(page);
  assert.equal(autosavedUndo.stored?.settings?.markup?.engine, 'markdoc');
  assert.equal(
    await scenarioChangeTargetFingerprint(autosavedUndo.current!),
    await scenarioChangeTargetFingerprint(canonicalBaseline),
    'undo autosave must be content-idempotent against the canonical baseline'
  );

  await page.keyboard.press('ControlOrMeta+Shift+Z');
  const redone = await readBuilderState(page);
  assert.deepEqual(
    redone.current,
    applied.current,
    'one delayed redo must restore the exact applied result after undo autosave'
  );
  assert.equal(
    JSON.stringify(redone.current),
    JSON.stringify(applied.current),
    'delayed redo must restore byte-exact committed Scenario JSON before its next autosave'
  );
  assert.equal(redone.history.undo.length, 1);
  assert.deepEqual(redone.history.redo, []);
  assert.equal(await scenarioChangeTargetFingerprint(redone.current!), resultFingerprint);
}

async function installBrowserStubs(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as Window & { __scenarioChangeCopied?: string }).__scenarioChangeCopied = text;
        },
      },
    });

    const disableDevChromeHitTesting = () => {
      const style = document.createElement('style');
      style.textContent = '#__pkbar,[data-dev-chrome]{pointer-events:none!important}';
      document.documentElement.appendChild(style);
    };
    if (document.documentElement) disableDevChromeHitTesting();
    else document.addEventListener('DOMContentLoaded', disableDevChromeHitTesting, { once: true });
  });
}

function attachDiagnostics(page: Page, failures: string[]): void {
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // Failed-resource console lines do not include a URL. The response listener
    // below owns them so only the precise known-resource policy can suppress one.
    if (text.includes('Failed to load resource')) return;
    if (!isIgnoredConsole(text)) failures.push(`console: ${text}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });
}

async function warmup(browser: Browser): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const route of ['/scenarios', '/create/with-ai', '/builder']) {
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

async function verifyViewport(browser: Browser, width: number, height: number): Promise<void> {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  await installBrowserStubs(context);
  const page = await context.newPage();
  const failures: string[] = [];
  attachDiagnostics(page, failures);

  try {
    const imported = await importBaseline(page);
    assert.equal(
      imported.fingerprint,
      await scenarioChangeTargetFingerprint(imported.baseline),
      'continuation fingerprint must be reproducible from saved canonical content'
    );

    await proveAppMenuFocus(page, imported.baseline);
    await proveScenarioHomeEntry(page, imported.scenarioId);
    await proveStaleRejection(page, imported.baseline, imported.fingerprint);
    await proveSkippedScene(page, imported.baseline, imported.fingerprint);
    await proveOneFileApply(page, imported.baseline, imported.fingerprint);
    await proveDependentBatch(page, imported.baseline, imported.fingerprint);

    assert.deepEqual(failures, [], `${width}x${height} emitted browser diagnostics`);
    console.log(`[ok] Scenario change-set ${width}x${height}`);
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const baselineInspection = inspectImport(BASELINE_TEXT, 'Scenario change-set browser proof', {
    appOwnedScenarioId: APP_VALIDATION_ID,
  });
  assert.equal(
    baselineInspection.ok,
    true,
    baselineInspection.ok ? undefined : baselineInspection.detail
  );
  if (!baselineInspection.ok) return;
  assert.equal(
    await scenarioChangeTargetFingerprint(baselineInspection.scenario),
    await scenarioChangeTargetFingerprint(baselineArtifact.scenario),
    'the deterministic baseline must preserve canonical content through the real import contract'
  );

  await harness.start();
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  try {
    await warmup(browser);
    await proveLazyReviewLoadFailureFocus(browser);
    for (const viewport of VIEWPORTS) {
      await harness.ensureAlive(() => warmup(browser));
      await verifyViewport(browser, viewport.width, viewport.height);
    }
    console.log('[ok] Scenario change-set browser gate passed.');
  } finally {
    await browser.close();
    harness.stop();
  }
}

main().catch((error) => {
  console.error('[fail] Scenario change-set browser gate:', error);
  harness.stop();
  process.exitCode = 1;
});
