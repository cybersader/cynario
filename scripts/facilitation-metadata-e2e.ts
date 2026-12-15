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

const PORT = Number(flag('port') ?? 4411);
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const TIMEOUT_MS = 120_000;
const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;
const SCENARIO_ID = 'facilitation-metadata-browser-proof';
const START_ID = '10000000-0000-4000-8000-000000000001';
const END_ID = '10000000-0000-4000-8000-000000000002';
const OUTPUT_ID = '10000000-0000-4000-8000-000000000003';
const EDGE_ID = '10000000-0000-4000-8000-000000000004';

const PERSPECTIVE = 'FACILITATION-PERSPECTIVE-BROWSER-MARKER';
const PRESENTER_NOTES = 'FACILITATION-PRESENTER-NOTES-BROWSER-MARKER';
const AI_GUIDANCE = 'FACILITATION-AI-GUIDANCE-BROWSER-MARKER';
const DOCUMENT_TITLE = 'FACILITATION-SUPPORT-TITLE-BROWSER-MARKER';
const DOCUMENT_CONTENT = 'FACILITATION-SUPPORT-CONTENT-BROWSER-MARKER';
const ALL_MARKERS = [PERSPECTIVE, PRESENTER_NOTES, AI_GUIDANCE, DOCUMENT_TITLE, DOCUMENT_CONTENT];

const fixture: Scenario = {
  id: SCENARIO_ID,
  version: '3.0',
  startNodeId: START_ID,
  meta: {
    title: 'Facilitation metadata browser proof',
    description: 'A deterministic Scenario for the permanent facilitation metadata gate.',
    created: '2026-08-27T00:00:00.000Z',
    modified: '2026-08-27T00:00:00.000Z',
  },
  nodes: [
    {
      id: START_ID,
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'Participant-visible opening content.',
        contentType: 'markdown',
        sceneMode: 'decision',
        outputs: [{ id: OUTPUT_ID, type: 'button', label: 'Finish', order: 0 }],
      },
    },
    {
      id: END_ID,
      type: 'outcome',
      position: { x: 420, y: 0 },
      data: {
        title: 'Finish',
        content: 'Participant-visible ending content.',
        contentType: 'markdown',
        sceneMode: 'decision',
        outputs: [],
      },
    },
  ],
  edges: [{ id: EDGE_ID, source: START_ID, target: END_ID, sourceHandle: OUTPUT_ID }],
};

async function seed(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ({ id, value }) => {
      try {
        if (!localStorage.getItem(`cynario_scenario_${id}`)) {
          localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
          localStorage.setItem(`cynario_scenario_${id}`, JSON.stringify(value));
        }
      } catch {
        // The script may run once against an opaque initial document before navigation.
      }
    },
    { id: SCENARIO_ID, value: fixture }
  );
}

async function dismissOnboarding(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // The tour only appears in a fresh Builder profile.
  }
}

async function enableFullEditorOnPhone(page: Page, width: number): Promise<void> {
  if (width >= 640) return;
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Full editor', exact: true }).click();
}

async function storedScenario(page: Page): Promise<Scenario> {
  return page.evaluate((id) => {
    const raw = localStorage.getItem(`cynario_scenario_${id}`);
    if (!raw) throw new Error(`Stored Scenario ${id} is missing.`);
    return JSON.parse(raw) as Scenario;
  }, SCENARIO_ID);
}

async function waitForStored(
  page: Page,
  predicate: (scenario: Scenario) => boolean
): Promise<Scenario> {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const scenario = await storedScenario(page);
    if (predicate(scenario)) return scenario;
    await page.waitForTimeout(100);
  }
  throw new Error('Timed out waiting for the authored Scenario to persist.');
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const size = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert.ok(
    size.document <= size.client + 1 && size.body <= size.client + 1,
    `${label} must not scroll horizontally: ${JSON.stringify(size)}`
  );
}

async function openSceneEditor(page: Page): Promise<void> {
  if (
    await page
      .getByLabel('Scene name')
      .isVisible()
      .catch(() => false)
  )
    return;
  const strategies = [
    async () => {
      const node = page.locator('.svelte-flow__node').getByText('Start', { exact: true });
      await node.waitFor({ state: 'visible', timeout: 8000 });
      await node.dblclick();
    },
    async () => {
      await page.getByRole('button', { name: 'Start', exact: true }).first().click();
    },
  ];
  for (const strategy of strategies) {
    try {
      await strategy();
      await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 8000 });
      return;
    } catch {
      // Try the next normal authoring path.
    }
  }
  throw new Error('Could not open the Start Scene editor.');
}

async function openSettings(page: Page, width: number): Promise<void> {
  await page.goto(`${BASE_URL}/builder?id=${SCENARIO_ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await dismissOnboarding(page);
  await enableFullEditorOnPhone(page, width);
  await page.goto(`${BASE_URL}/builder?id=${SCENARIO_ID}&settings=facilitation`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page
    .locator('[data-facilitation-settings]')
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
}

async function authorScenarioFacilitation(page: Page, width: number): Promise<void> {
  await openSettings(page, width);
  assert.equal(
    await page
      .getByRole('button', { name: 'Participant-visible', exact: true })
      .getAttribute('aria-pressed'),
    'true',
    'an absent runtime default must resolve to participant-visible'
  );
  assert.equal((await storedScenario(page)).facilitation, undefined);

  await page.getByRole('button', { name: 'Full runtime', exact: true }).click();
  await page.getByRole('button', { name: 'Add document', exact: true }).click();
  const documentButton = page.locator('[data-facilitation-document]').first();
  const editor = page.locator('[data-facilitation-document-editor]');
  const documentId = await editor.getAttribute('data-facilitation-document-editor');
  assert.match(
    documentId ?? '',
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

  await editor.getByLabel('Document title').fill(DOCUMENT_TITLE);
  await editor.getByLabel('Support document content').click();
  await page.keyboard.insertText(DOCUMENT_CONTENT);
  await editor.getByRole('button', { name: 'Return to support documents' }).click();

  await waitForStored(
    page,
    (scenario) =>
      scenario.facilitation?.runtimeSharingDefault === 'full' &&
      scenario.facilitation.supportDocuments?.[0]?.title ===
        'FACILITATION-SUPPORT-TITLE-BROWSER-MARKER' &&
      scenario.facilitation.supportDocuments[0].content ===
        'FACILITATION-SUPPORT-CONTENT-BROWSER-MARKER'
  );

  await documentButton.click();
  await editor.getByRole('button', { name: 'Find in document' }).click();
  const find = editor.locator('.cm-search input[name="search"]');
  await find.fill(DOCUMENT_CONTENT);
  await find.press('Escape');
  await find.waitFor({ state: 'detached' });
  assert(await editor.isVisible(), 'Escape closes document search without closing Settings');
  await editor.getByRole('button', { name: 'Delete document' }).click();
  const confirmation = page.locator('[role="dialog"][aria-label^="Delete"]');
  await confirmation.waitFor({ state: 'visible' });
  await confirmation.getByRole('button', { name: 'Delete document', exact: true }).click();
  await confirmation.waitFor({ state: 'detached' });
  await page.locator('[data-facilitation-document]').waitFor({ state: 'detached' });
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(page, (scenario) => !scenario.facilitation?.supportDocuments?.length);

  await page.keyboard.press('ControlOrMeta+z');
  await page.locator(`[data-facilitation-document="${documentId}"]`).waitFor({ state: 'visible' });
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(
    page,
    (scenario) => scenario.facilitation?.supportDocuments?.[0]?.id === documentId
  );

  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await page.locator('[data-facilitation-document]').waitFor({ state: 'detached' });
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(page, (scenario) => !scenario.facilitation?.supportDocuments?.length);

  await page.keyboard.press('ControlOrMeta+z');
  await page.locator(`[data-facilitation-document="${documentId}"]`).waitFor({ state: 'visible' });
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(
    page,
    (scenario) => scenario.facilitation?.supportDocuments?.[0]?.id === documentId
  );

  await page.goto(`${BASE_URL}/builder?id=${SCENARIO_ID}&settings=facilitation`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page
    .locator('[data-facilitation-settings]')
    .waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  assert.equal(
    await page
      .getByRole('button', { name: 'Full runtime', exact: true })
      .getAttribute('aria-pressed'),
    'true'
  );
  await documentButton.click();
  assert.equal(
    await editor.getByRole('heading', { name: DOCUMENT_TITLE }).textContent(),
    DOCUMENT_TITLE
  );
  assert.equal(
    await editor.getByLabel('Support document content').locator('p').textContent(),
    DOCUMENT_CONTENT
  );
  await editor.getByRole('button', { name: 'Return to support documents' }).click();
  await assertNoOverflow(page, `${width}px facilitation settings`);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
}

async function openFacilitationLens(page: Page): Promise<void> {
  const inspectorButtons = page.getByRole('button', { name: 'Inspector', exact: true });
  for (let index = 0; index < (await inspectorButtons.count()); index += 1) {
    const button = inspectorButtons.nth(index);
    if (await button.isVisible()) {
      await button.click();
      break;
    }
  }
  await page.getByRole('button', { name: /Facilitation/ }).click();
}

async function authorSceneFacilitation(page: Page, width: number): Promise<void> {
  await openSceneEditor(page);
  await openFacilitationLens(page);
  const lens = page.locator('[data-lens="facilitation"]');
  await lens.waitFor({ state: 'visible' });
  await lens.locator('[data-facilitation-field="perspectiveContext"] textarea').fill(PERSPECTIVE);
  await lens.locator('[data-facilitation-field="presenterNotes"] textarea').fill(PRESENTER_NOTES);
  await lens.locator('[data-facilitation-field="aiGuidance"] textarea').fill(AI_GUIDANCE);
  await lens.locator('[data-facilitation-done]').click();

  await waitForStored(
    page,
    (scenario) =>
      scenario.nodes[0]?.data.perspectiveContext === 'FACILITATION-PERSPECTIVE-BROWSER-MARKER' &&
      scenario.nodes[0].data.presenterNotes === 'FACILITATION-PRESENTER-NOTES-BROWSER-MARKER' &&
      scenario.nodes[0].data.aiGuidance === 'FACILITATION-AI-GUIDANCE-BROWSER-MARKER'
  );

  await page.reload({ waitUntil: 'networkidle' });
  await dismissOnboarding(page);
  await openSceneEditor(page);
  await openFacilitationLens(page);
  const restored = page.locator('[data-lens="facilitation"]');
  assert.equal(
    await restored.locator('[data-facilitation-field="perspectiveContext"] textarea').inputValue(),
    PERSPECTIVE
  );
  assert.equal(
    await restored.locator('[data-facilitation-field="presenterNotes"] textarea').inputValue(),
    PRESENTER_NOTES
  );
  assert.equal(
    await restored.locator('[data-facilitation-field="aiGuidance"] textarea').inputValue(),
    AI_GUIDANCE
  );

  await restored.locator('[data-facilitation-field="perspectiveContext"] textarea').fill('   ');
  await restored.locator('[data-facilitation-done]').click();
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(page, (scenario) => scenario.nodes[0].data.perspectiveContext === undefined);

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(
    page,
    (scenario) => scenario.nodes[0].data.perspectiveContext === PERSPECTIVE
  );

  await page.keyboard.press('ControlOrMeta+Shift+Z');
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(page, (scenario) => scenario.nodes[0].data.perspectiveContext === undefined);

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+s');
  await waitForStored(
    page,
    (scenario) => scenario.nodes[0].data.perspectiveContext === PERSPECTIVE
  );
  await assertNoOverflow(page, `${width}px Facilitation lens`);
}

async function proveReadModels(page: Page, width: number): Promise<void> {
  await page.goto(`${BASE_URL}/scenarios/detail?id=${SCENARIO_ID}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page.getByRole('heading', { level: 1, name: fixture.meta.title }).waitFor();
  await page.locator('[data-scenario-facilitation-summary] summary').click();
  const homeText = await page.locator('body').innerText();
  assert.match(homeText, /1 Scene with presenter context/);
  assert.match(homeText, /1 support document/);
  assert.match(homeText, /Full runtime/);
  for (const marker of ALL_MARKERS)
    assert.ok(!homeText.includes(marker), `Scenario Home leaked ${marker}`);
  await assertNoOverflow(page, `${width}px Scenario Home facilitation summary`);

  await page.goto(`${BASE_URL}/player?id=${SCENARIO_ID}&origin=scenarios`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page.getByText('Participant-visible opening content.', { exact: true }).waitFor();
  const playerText = await page.locator('body').innerText();
  for (const marker of ALL_MARKERS)
    assert.ok(!playerText.includes(marker), `Player leaked ${marker}`);
  await assertNoOverflow(page, `${width}px ordinary Player`);
}

async function verifyViewport(browser: Browser, width: number, height: number): Promise<void> {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  await seed(context);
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

  await authorScenarioFacilitation(page, width);
  await authorSceneFacilitation(page, width);
  await proveReadModels(page, width);
  assert.deepEqual(failures, [], `${width}px browser run emitted errors`);
  await context.close();
  console.log(`✓ Facilitation metadata ${width}×${height}`);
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
  console.log('✓ Facilitation metadata browser gate passed.');
} finally {
  await browser?.close();
  await harness.stop();
}
