import assert from 'node:assert/strict';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/mobileSmoke.ts';

const PORT = 4398;
const harness = createDevServerHarness({ port: PORT });
const BASE_URL = harness.baseUrl;
const SCENARIO_ID = 'scenario-home-e2e';
const BUILDER_NAVIGATION_TIMEOUT_MS = 15_000;
const COLD_BUILDER_SCRIPT_DELAY_MS = 3_500;
const TRACE_LIMIT = 30;

interface BrowserTrace {
  pageErrors: string[];
  console: string[];
  requests: string[];
  responses: string[];
}

const scenario = {
  id: SCENARIO_ID,
  version: '2',
  startNodeId: 'start',
  meta: {
    title: 'Scenario Home browser gate',
    description: 'A deterministic local Scenario used to verify Scenario Home navigation.',
    created: '2026-08-24T00:00:00.000Z',
    modified: '2026-08-24T12:00:00.000Z',
    tags: ['browser gate', 'local'],
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'Choose the next response.',
        outputs: [
          { id: 'proceed', type: 'button', label: 'Continue', order: 0 },
          { id: 'alternate', type: 'button', label: 'Alternate', order: 1 },
        ],
      },
    },
    {
      id: 'finish',
      type: 'outcome',
      position: { x: 320, y: -90 },
      data: {
        title: 'Finish',
        content: 'The exercise is complete.',
        outputs: [],
        outcome: { type: 'success' },
      },
    },
    {
      id: 'alternate',
      type: 'outcome',
      position: { x: 320, y: 110 },
      data: {
        title: 'Alternate finish',
        content: 'A second ending.',
        outputs: [],
        outcome: { type: 'neutral' },
      },
    },
  ],
  edges: [
    { id: 'edge-continue', source: 'start', target: 'finish', sourceHandle: 'proceed' },
    { id: 'edge-alternate', source: 'start', target: 'alternate', sourceHandle: 'alternate' },
  ],
};

function pushTrace(target: string[], value: string): void {
  target.push(value);
  if (target.length > TRACE_LIMIT) target.shift();
}

async function seed(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ({ id, value }) => {
      try {
        localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
        localStorage.setItem(`cynario_scenario_${id}`, JSON.stringify(value));
      } catch {
        // The script may run once against an opaque initial document before navigation.
      }
    },
    { id: SCENARIO_ID, value: scenario }
  );
}

async function dismissOnboarding(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // The tour only appears in a fresh Builder profile.
  }
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  assert.ok(
    dimensions.scrollWidth <= dimensions.clientWidth + 1 &&
      dimensions.bodyScrollWidth <= dimensions.clientWidth + 1,
    `${label} must not scroll horizontally: ${JSON.stringify(dimensions)}`
  );
}

async function assertTargetHeight(page: Page, name: string): Promise<void> {
  const button = page.getByRole('button', { name, exact: true });
  const target =
    (await button.count()) > 0
      ? button.first()
      : page.getByRole('link', { name, exact: true }).first();
  await target.waitFor({ state: 'visible' });
  const box = await target.boundingBox();
  assert.ok(box && box.height >= 43.5, `${name} must be at least 44px tall; got ${box?.height}`);
}

async function reportBuilderNavigationFailure(
  page: Page,
  width: number,
  height: number,
  trace: BrowserTrace
): Promise<void> {
  const scenarioHome = page.getByRole('button', { name: 'Scenario Home', exact: true });
  const mobileMore = page.getByRole('button', { name: 'More', exact: true });
  const pageState = {
    url: page.url(),
    readyState: await page.evaluate(() => document.readyState).catch(() => 'unavailable'),
    scenarioHomeVisible: await scenarioHome.isVisible().catch(() => false),
    mobileMoreVisible: await mobileMore.isVisible().catch(() => false),
    builderScenarioId: await page
      .locator('[data-scenario-builder]')
      .getAttribute('data-scenario-id')
      .catch(() => null),
  };
  console.error(
    [
      `Scenario Home ${width}×${height} Builder navigation diagnostics`,
      `page: ${JSON.stringify(pageState)}`,
      `page errors: ${JSON.stringify(trace.pageErrors)}`,
      `console: ${JSON.stringify(trace.console)}`,
      `requests (last ${TRACE_LIMIT}): ${JSON.stringify(trace.requests)}`,
      `responses (last ${TRACE_LIMIT}): ${JSON.stringify(trace.responses)}`,
    ].join('\n')
  );
}

async function navigateBuilderToScenarioHome(page: Page, width: number): Promise<void> {
  const scenarioHome = page.getByRole('button', { name: 'Scenario Home', exact: true });
  const mobileMore = page.getByRole('button', { name: 'More', exact: true });

  try {
    await scenarioHome
      .or(mobileMore)
      .waitFor({ state: 'visible', timeout: BUILDER_NAVIGATION_TIMEOUT_MS });
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : '';
    assert.fail(`Neither valid Builder navigation control became visible${detail}`);
  }

  const desktopVisible = await scenarioHome.isVisible().catch(() => false);
  const mobileVisible = await mobileMore.isVisible().catch(() => false);
  assert.equal(
    Number(desktopVisible) + Number(mobileVisible),
    1,
    'Exactly one visible Builder navigation branch is required'
  );

  const actualBranch = desktopVisible ? 'desktop' : 'mobile';
  const expectedBranch = width < 768 ? 'mobile' : 'desktop';
  assert.equal(
    actualBranch,
    expectedBranch,
    `${width}px Builder must render the ${expectedBranch} navigation branch`
  );

  if (desktopVisible) {
    await scenarioHome.click();
    return;
  }

  await mobileMore.click();
  await scenarioHome.waitFor({ state: 'visible', timeout: BUILDER_NAVIGATION_TIMEOUT_MS });
  await scenarioHome.click();
}

async function verifyViewport(browser: Browser, width: number, height: number): Promise<void> {
  const context = await browser.newContext({
    viewport: { width, height },
    ...(width < 640 ? { isMobile: true, hasTouch: true } : {}),
  });
  await seed(context);
  const page = await context.newPage();
  const failures: string[] = [];
  const trace: BrowserTrace = { pageErrors: [], console: [], requests: [], responses: [] };
  let delayNextBuilderScript = false;
  let delayedBuilderScript = false;

  if (width === 1280) {
    await page.route('**/*', async (route) => {
      const request = route.request();
      if (delayNextBuilderScript && !delayedBuilderScript && request.resourceType() === 'script') {
        delayedBuilderScript = true;
        await new Promise((resolve) => setTimeout(resolve, COLD_BUILDER_SCRIPT_DELAY_MS));
      }
      await route.continue();
    });
  }

  page.on('pageerror', (error) => {
    const detail = `pageerror: ${error.message}`;
    pushTrace(trace.pageErrors, detail);
    failures.push(detail);
  });
  page.on('console', (message) => {
    const text = message.text();
    pushTrace(trace.console, `${message.type()}: ${text}`);
    if (message.type() !== 'error') return;
    if (text.includes('Failed to load resource')) return;
    if (!isIgnoredConsole(text)) failures.push(`console: ${text}`);
  });
  page.on('request', (request) => {
    pushTrace(trace.requests, `${request.method()} ${request.resourceType()} ${request.url()}`);
  });
  page.on('requestfailed', (request) => {
    pushTrace(
      trace.requests,
      `FAILED ${request.method()} ${request.resourceType()} ${request.url()} ${request.failure()?.errorText ?? 'unknown'}`
    );
  });
  page.on('response', (response) => {
    const status = response.status();
    pushTrace(trace.responses, `${status} ${response.url()}`);
    if (status >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${status} ${response.url()}`);
    }
  });

  await page.goto(`${BASE_URL}/scenarios`, { waitUntil: 'networkidle', timeout: 45_000 });
  const card = page.locator('.scenario-card').first();
  await card.waitFor({ state: 'visible' });

  const detailLink = card.locator(`[data-scenario-detail-link="${SCENARIO_ID}"]`);
  const editLink = card.locator(`a[href="/builder?id=${SCENARIO_ID}"]`);
  const playLink = card.locator('a[href*="origin=scenarios"]');
  assert.equal(await detailLink.getAttribute('href'), `/scenarios/detail?id=${SCENARIO_ID}`);
  assert.equal(await editLink.count(), 1, 'Edit must remain a direct sibling shortcut');
  assert.equal(await playLink.count(), 1, 'Play must remain a direct sibling shortcut');
  assert.equal(
    await editLink.evaluate((edit) => edit.closest('[data-scenario-detail-link]') !== null),
    false,
    'Edit must not be nested inside the detail link'
  );

  await detailLink.click();
  await page.waitForURL(`**/scenarios/detail?id=${SCENARIO_ID}`);
  await page.getByRole('heading', { level: 1, name: scenario.meta.title }).waitFor();
  assert.equal(
    await page.getByRole('heading', { level: 1 }).count(),
    1,
    'Scenario Home needs one H1'
  );
  assert.equal(
    await page.getByRole('heading', { name: 'Work with this scenario' }).count(),
    1,
    'Action module must render once'
  );
  await assertNoOverflow(page, `${width}px Scenario Home`);
  const breadcrumbHome = page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'My scenarios', exact: true });
  await breadcrumbHome.waitFor({ state: 'visible' });
  const breadcrumbHomeBox = await breadcrumbHome.boundingBox();
  assert.ok(
    breadcrumbHomeBox && breadcrumbHomeBox.height >= 43.5,
    `My scenarios breadcrumb must be at least 44px tall; got ${breadcrumbHomeBox?.height}`
  );
  for (const label of ['Edit', 'Play', 'Present', 'Show as diagram']) {
    await assertTargetHeight(page, label);
  }
  const actions = page.locator('section[aria-labelledby="scenario-actions-heading"]');
  const share = actions.locator('summary[aria-label="Share and export"]');
  const mobileDisclosure = actions.getByRole('button', { name: 'More ways to work' });
  if (width < 1024) {
    assert.equal(await share.isVisible(), false, 'Secondary actions must start collapsed');
    await assertTargetHeight(page, 'More ways to work');
    await mobileDisclosure.click();
  } else {
    assert.equal(
      await mobileDisclosure.count(),
      0,
      'The phone disclosure must be hidden on desktop'
    );
    assert.equal(await share.isVisible(), true, 'Desktop groups are shown without a wrapper');
  }
  for (const label of ['Use with AI', 'Share and export', 'More']) {
    const summary = actions.locator(`summary[aria-label="${label}"]`);
    await summary.waitFor({ state: 'visible' });
    const box = await summary.boundingBox();
    assert.ok(box && box.height >= 43.5, `${label} must be at least 44px tall; got ${box?.height}`);
  }
  await share.click();
  await assertTargetHeight(page, 'Share encrypted copy or collaborate');
  await assertTargetHeight(page, 'Export Scenario');
  await assertNoOverflow(page, `${width}px expanded Scenario Home actions`);
  assert.equal(await page.locator('[data-scenario-narrative-map-direction]').count(), 0);
  await page.getByRole('button', { name: 'Show as diagram', exact: true }).click();
  const direction = width < 640 ? 'TB' : 'LR';
  const diagram = page.locator(`[data-scenario-narrative-map-direction="${direction}"]`);
  await diagram.waitFor();
  const fit = diagram.getByRole('button', { name: 'Fit to view', exact: true });
  const camera = diagram.locator('[data-narrative-camera]');
  await fit.click();
  const fittedTransform = await camera.getAttribute('transform');
  await diagram
    .getByRole('group', { name: `Narrative Map for ${scenario.meta.title}`, exact: true })
    .press('ArrowRight');
  assert.notEqual(await camera.getAttribute('transform'), fittedTransform, 'Arrow keys must pan');
  const zoom = diagram.locator('[aria-label="Zoom level"]');
  const fittedZoom = await zoom.textContent();
  await diagram.getByRole('button', { name: 'Zoom in', exact: true }).click();
  assert.notEqual(await zoom.textContent(), fittedZoom, 'Zoom in must change scale');
  await fit.click();
  assert.equal(
    await camera.getAttribute('transform'),
    fittedTransform,
    'Fit to view must reset pan and zoom'
  );
  await assertNoOverflow(page, `${width}px Scenario Home diagram`);
  await page.getByRole('button', { name: 'Show as outline', exact: true }).click();
  await page.locator('[data-narrative-outline]').waitFor();

  await page.getByRole('link', { name: 'Play', exact: true }).click();
  await page.waitForURL('**/player?**');
  const backToHome = page.getByRole('link', { name: /Back to Scenario Home/ }).first();
  await backToHome.waitFor({ state: 'visible', timeout: 15_000 });
  await backToHome.click();
  await page.waitForURL(`**/scenarios/detail?id=${SCENARIO_ID}`);

  delayNextBuilderScript = width === 1280;
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(`**/builder?id=${SCENARIO_ID}`);
  await dismissOnboarding(page);

  try {
    await navigateBuilderToScenarioHome(page, width);
  } catch (error) {
    await reportBuilderNavigationFailure(page, width, height, trace);
    throw error;
  }
  if (width === 1280) {
    assert.equal(
      delayedBuilderScript,
      true,
      'Cold-start proof must delay the first Builder script response'
    );
  }
  await page.waitForURL(`**/scenarios/detail?id=${SCENARIO_ID}`);
  await page.getByRole('heading', { level: 1, name: scenario.meta.title }).waitFor();
  await assertNoOverflow(page, `${width}px round trip`);

  assert.deepEqual(failures, [], `${width}px browser run emitted errors`);
  await context.close();
  console.log(`✓ Scenario Home ${width}×${height}`);
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 900, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await verifyViewport(browser, viewport.width, viewport.height);
  }
  console.log('✓ Scenario Home browser gate passed.');
} finally {
  await browser?.close();
  harness.stop();
}
