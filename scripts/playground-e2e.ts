#!/usr/bin/env bun
/** Public Playground acceptance: one public entry, inspected persistence,
 * direct Builder handoff, stable reuse, and narrow-layout truth. */
import { chromium } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/desktopSmoke.ts';
import {
  PLAYGROUND_FIXTURE_REVISION,
  PLAYGROUND_INSTALL_STATE_KEY,
  PLAYGROUND_SCENARIO_ID,
} from '../src/lib/playgroundScenario.ts';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

const port = Number(flag('port') ?? 4349);
const harness = createDevServerHarness({
  port,
  externalUrl: flag('url'),
  keepServer: args.includes('--keep-server'),
});

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
  console.log(`  ✓ ${message}`);
}

async function showLibraryTools(page: import('playwright').Page) {
  const tools = page.locator('[data-primary-actions] details:not([open]) > summary');
  if (await tools.isVisible()) await tools.click();
}

async function assertPublicEntry(page: import('playwright').Page): Promise<void> {
  await showLibraryTools(page);
  const playground = page.getByRole('button', { name: 'Open playground', exact: true });
  await playground.waitFor({ state: 'visible', timeout: 15_000 });
  check((await playground.count()) === 1, 'exactly one Open playground action is visible');
  for (const retired of [
    'Load sample',
    'Load logic sample',
    'Load demo scenario',
    'Load test harness',
  ]) {
    check(
      (await page.getByText(retired, { exact: true }).count()) === 0,
      `${retired} is not public`
    );
  }
}

await harness.start();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const consoleErrors: string[] = [];
const failedResources: string[] = [];

page.on('console', (message) => {
  if (message.type() !== 'error') return;
  const text = message.text();
  // Response events below retain the URL, so they can distinguish known
  // optional assets from real failed resources without a broad console match.
  if (text.includes('Failed to load resource')) return;
  if (!isIgnoredConsole(text)) consoleErrors.push(text);
});
page.on('pageerror', (error) => consoleErrors.push(error.message));
page.on('response', (response) => {
  if (response.status() >= 400 && !isIgnoredResource(response.url())) {
    failedResources.push(`${response.status()} ${response.url()}`);
  }
});

try {
  await page.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
  await assertPublicEntry(page);

  await Promise.all([
    page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
    page.getByRole('button', { name: 'Open playground', exact: true }).click(),
  ]);
  check(
    new URL(page.url()).searchParams.get('id') === PLAYGROUND_SCENARIO_ID,
    'first open navigates directly to the stable Playground'
  );
  const title = page.getByPlaceholder('Scenario title...');
  await title.waitFor({ state: 'visible', timeout: 20_000 });
  check(
    (await title.inputValue()) === 'Cynario Playground',
    'Builder opens public Playground copy'
  );
  check(
    (await page.getByText(/Builder Test Harness/i).count()) === 0,
    'Builder hides harness naming'
  );

  await title.fill('My edited playground');
  await title.blur();
  await page.waitForFunction(
    ({ id }) => {
      const saved = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      return saved?.meta?.title === 'My edited playground';
    },
    { id: PLAYGROUND_SCENARIO_ID }
  );

  await page.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
  await assertPublicEntry(page);
  check(
    (await page.getByText('My edited playground', { exact: true }).count()) === 1,
    'library contains one edited Playground copy'
  );
  await Promise.all([
    page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
    page.getByRole('button', { name: 'Open playground', exact: true }).click(),
  ]);
  check(
    (await title.inputValue()) === 'My edited playground',
    'repeat open preserves Playground edits'
  );

  const copies = await page.evaluate((id) => {
    const index = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
    return index.filter((candidate: string) => candidate === id).length;
  }, PLAYGROUND_SCENARIO_ID);
  check(copies === 1, 'repeat open creates no duplicate library entry');

  await page.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
  await page.evaluate(
    ({ key, revision }) => {
      const receipt = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(
        key,
        JSON.stringify({
          v: 1,
          installedRevision: revision - 1,
          installedFingerprint: receipt.installedFingerprint,
        })
      );
    },
    { key: PLAYGROUND_INSTALL_STATE_KEY, revision: PLAYGROUND_FIXTURE_REVISION }
  );
  await showLibraryTools(page);
  await page.getByRole('button', { name: 'Open playground', exact: true }).click();
  const refresh = page.locator('[data-playground-refresh-offer="edited-or-unknown"]');
  await refresh.waitFor({ state: 'visible', timeout: 20_000 });
  check(
    await refresh.getByRole('button', { name: 'Open my copy', exact: true }).isVisible(),
    'edited old copy is preserved behind Open my copy'
  );
  check(
    await refresh.getByRole('button', { name: 'Replace with latest', exact: true }).isVisible(),
    'edited old copy exposes explicit replacement'
  );
  await Promise.all([
    page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
    refresh.getByRole('button', { name: 'Open my copy', exact: true }).click(),
  ]);
  check((await title.inputValue()) === 'My edited playground', 'Open my copy preserves edits');

  await page.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
  await page.evaluate(
    ({ key, revision }) => {
      const receipt = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(
        key,
        JSON.stringify({
          v: 1,
          installedRevision: revision - 1,
          installedFingerprint: receipt.installedFingerprint,
        })
      );
    },
    { key: PLAYGROUND_INSTALL_STATE_KEY, revision: PLAYGROUND_FIXTURE_REVISION }
  );
  await showLibraryTools(page);
  await page.getByRole('button', { name: 'Open playground', exact: true }).click();
  const replacementOffer = page.locator('[data-playground-refresh-offer="edited-or-unknown"]');
  await replacementOffer.waitFor({ state: 'visible', timeout: 20_000 });
  const replace = replacementOffer.getByRole('button', {
    name: 'Replace with latest',
    exact: true,
  });
  await replace.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10_000 });
  check(
    (await dialog.textContent())?.includes('No second Playground will be added'),
    'replacement confirmation explains stable identity'
  );
  check(
    (await dialog.textContent())?.includes('Existing runs remain stored'),
    'replacement confirmation preserves run history honestly'
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  check(
    await replace.evaluate((button) => document.activeElement === button),
    'replacement cancellation returns focus to Replace with latest'
  );

  await replace.click();
  await dialog.waitFor({ state: 'visible', timeout: 10_000 });
  await Promise.all([
    page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
    dialog.getByRole('button', { name: 'Replace with latest', exact: true }).click(),
  ]);
  check(
    (await title.inputValue()) === 'Cynario Playground',
    'explicit replacement installs latest fixture'
  );
  const replacedCopies = await page.evaluate((id) => {
    const index = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
    return index.filter((candidate: string) => candidate === id).length;
  }, PLAYGROUND_SCENARIO_ID);
  check(replacedCopies === 1, 'replacement keeps one stable library entry');

  const shortDecisionId = await page.evaluate((id) => {
    const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
    const node = scenario?.nodes?.find((candidate: { data?: { title?: string } }) =>
      candidate.data?.title?.startsWith('A1:')
    );
    if (!node) throw new Error('Playground short Decision Scene is missing');
    localStorage.setItem(
      `cynario_builder_workspace_${id}`,
      JSON.stringify({
        v: 1,
        tabs: [{ id: node.id, pinned: true }],
        activeSceneId: node.id,
        lenses: [{ sceneId: node.id, lens: 'style' }],
      })
    );
    return node.id as string;
  }, PLAYGROUND_SCENARIO_ID);
  await page.goto(`${harness.baseUrl}/builder?id=${PLAYGROUND_SCENARIO_ID}`, {
    waitUntil: 'networkidle',
  });
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 20_000 });
  const inspector = page
    .locator('button:visible')
    .filter({ hasText: /^Inspector$/ })
    .last();
  await inspector.waitFor({ state: 'visible', timeout: 20_000 });
  await inspector.click();
  await page
    .locator('[data-style-lens-decision]:visible')
    .waitFor({ state: 'visible', timeout: 20_000 });
  check(
    (await page.locator('[data-style-lens-decision]:visible').textContent())?.includes(
      'Scenario default'
    ),
    'actual Playground short Decision exposes Scenario provenance in Style'
  );
  check(
    await page.getByRole('button', { name: 'Test this scene', exact: true }).isVisible(),
    'actual Playground Scene exposes Test this scene'
  );
  await page.getByRole('button', { name: 'Preview', exact: true }).last().click();
  await page
    .locator('[data-preview-toolbar]:visible')
    .waitFor({ state: 'visible', timeout: 20_000 });
  for (const label of ['Zoom out', 'Zoom in', 'Reset Preview zoom to 100%', 'Fit Preview']) {
    check(
      await page
        .locator('[data-preview-toolbar]:visible')
        .getByRole('button', { name: label, exact: true })
        .isVisible(),
      `actual Playground Preview exposes ${label}`
    );
  }
  check(!!shortDecisionId, 'actual Playground workspace opens the short Decision Scene');

  await page.goto(`${harness.baseUrl}/builder?id=${PLAYGROUND_SCENARIO_ID}&settings=facilitation`, {
    waitUntil: 'networkidle',
  });
  await page.locator('[data-settings-section="scenario-presentation"]').click();
  await page
    .locator('[data-scenario-presentation-defaults]')
    .waitFor({ state: 'visible', timeout: 20_000 });
  check(true, 'actual Playground exposes Scenario presentation Settings');

  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(
    ({ receiptKey, revision }) => {
      const settings = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
      localStorage.setItem('cynario_settings', JSON.stringify({ ...settings, mobileMode: 'lite' }));
      const receipt = JSON.parse(localStorage.getItem(receiptKey) ?? '{}');
      localStorage.setItem(
        receiptKey,
        JSON.stringify({
          v: 1,
          installedRevision: revision - 1,
          installedFingerprint: receipt.installedFingerprint,
        })
      );
    },
    { receiptKey: PLAYGROUND_INSTALL_STATE_KEY, revision: PLAYGROUND_FIXTURE_REVISION }
  );
  await page.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
  await assertPublicEntry(page);
  const mobilePlayground = page.getByRole('button', { name: 'Open playground', exact: true });
  const buttonBox = await mobilePlayground.boundingBox();
  check(!!buttonBox && buttonBox.height >= 44, '375px Playground action is at least 44px tall');
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    '375px My scenarios has no horizontal overflow'
  );

  await mobilePlayground.click();
  const mobileRefresh = page.locator('[data-playground-refresh-offer="untouched"]');
  await mobileRefresh.waitFor({ state: 'visible', timeout: 20_000 });
  for (const label of ['Update and open', 'Open current copy']) {
    const control = mobileRefresh.getByRole('button', { name: label, exact: true });
    const box = await control.boundingBox();
    check(!!box && box.height >= 44, `375px ${label} is at least 44px tall`);
  }
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    '375px Playground refresh offer has no horizontal overflow'
  );
  await Promise.all([
    page.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
    mobileRefresh.getByRole('button', { name: 'Open current copy', exact: true }).click(),
  ]);

  const more = page.getByRole('button', { name: 'More', exact: true });
  await more.waitFor({ state: 'visible', timeout: 20_000 });
  check(await more.isVisible(), '375px Playground opens in the Lightweight reader first');
  await more.click();
  const fullEditor = page.getByRole('button', { name: 'Full editor', exact: true });
  await fullEditor.waitFor({ state: 'visible', timeout: 10_000 });
  const fullEditorBox = await fullEditor.boundingBox();
  check(!!fullEditorBox && fullEditorBox.height >= 44, 'More → Full editor is a 44px target');
  await fullEditor.click();
  await page.locator('[data-scenario-builder]').waitFor({ state: 'visible', timeout: 20_000 });
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    '375px Full editor has no horizontal overflow'
  );

  await page.reload({ waitUntil: 'networkidle' });
  check(
    await page.evaluate(
      ({ id, receiptKey }) =>
        !!localStorage.getItem(`cynario_scenario_${id}`) && !!localStorage.getItem(receiptKey),
      { id: PLAYGROUND_SCENARIO_ID, receiptKey: PLAYGROUND_INSTALL_STATE_KEY }
    ),
    'reload under the same origin preserves the Playground and receipt'
  );

  await page.goto(`${harness.baseUrl}/`, { waitUntil: 'networkidle' });
  await assertPublicEntry(page);
  check(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    '375px homepage Playground entry has no horizontal overflow'
  );

  const phoneContext = await browser.newContext({
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const phonePage = await phoneContext.newPage();
    const phoneErrors: string[] = [];
    phonePage.on('console', (message) => {
      if (message.type() !== 'error') return;
      const text = message.text();
      if (!text.includes('Failed to load resource') && !isIgnoredConsole(text)) {
        phoneErrors.push(`console: ${text}`);
      }
    });
    phonePage.on('pageerror', (error) => phoneErrors.push(`page: ${error.message}`));
    phonePage.on('response', (response) => {
      if (response.status() >= 400 && !isIgnoredResource(response.url())) {
        phoneErrors.push(`resource: ${response.status()} ${response.url()}`);
      }
    });

    await phonePage.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
    await assertPublicEntry(phonePage);
    await Promise.all([
      phonePage.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
      phonePage.getByRole('button', { name: 'Open playground', exact: true }).click(),
    ]);
    const phoneMore = phonePage.getByRole('button', { name: 'More', exact: true });
    await phoneMore.waitFor({ state: 'visible', timeout: 20_000 });
    check(true, 'touch-phone Open playground enters the Lightweight reader');
    await phoneMore.click();
    const phoneFullEditor = phonePage.getByRole('button', { name: 'Full editor', exact: true });
    const phoneFullEditorBox = await phoneFullEditor.boundingBox();
    check(
      !!phoneFullEditorBox && phoneFullEditorBox.height >= 44,
      'touch-phone More → Full editor remains touch-sized'
    );
    await phoneFullEditor.click();
    await phonePage
      .locator('[data-scenario-builder]')
      .waitFor({ state: 'visible', timeout: 20_000 });
    await phonePage.addStyleTag({
      content: '#__pkbar,[data-dev-chrome]{pointer-events:none!important}',
    });

    await phonePage.getByRole('button', { name: 'More tools', exact: true }).click();
    await phonePage.getByRole('button', { name: 'Settings', exact: true }).click();
    await phonePage.locator('[data-settings-section="scenario-presentation"]').click();
    await phonePage
      .locator('[data-scenario-presentation-defaults]:visible')
      .waitFor({ state: 'visible', timeout: 20_000 });
    check(true, 'touch-phone More → Settings exposes Scenario presentation defaults');
    await phonePage.getByRole('button', { name: 'Close', exact: true }).click();

    await phonePage.getByRole('button', { name: 'Explorer', exact: true }).last().click();
    const phoneShortScene = phonePage.getByRole('group', {
      name: 'A1: Decision Mode',
      exact: true,
    });
    await phoneShortScene.waitFor({ state: 'visible', timeout: 20_000 });
    await phoneShortScene.getByRole('button').first().click();
    await phonePage.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 20_000 });
    check(
      (await phonePage.getByLabel('Scene name').inputValue()) === 'A1: Decision Mode',
      'touch-phone Explorer opens the actual Playground short Decision Scene'
    );

    await phonePage.getByRole('button', { name: 'Inspector', exact: true }).last().click();
    await phonePage.getByRole('button', { name: 'Style', exact: true }).last().click();
    const phoneStyle = phonePage.locator('[data-style-lens-decision]:visible');
    await phoneStyle.waitFor({ state: 'visible', timeout: 20_000 });
    check(
      (await phoneStyle.textContent())?.includes('Scenario default'),
      'touch-phone actual Playground Scene exposes Style provenance and reset targets'
    );

    await phonePage.getByRole('button', { name: 'Preview', exact: true }).last().click();
    const phonePreview = phonePage.locator('[data-preview-toolbar]:visible');
    await phonePreview.waitFor({ state: 'visible', timeout: 20_000 });
    await phonePreview.getByRole('button', { name: 'Zoom out', exact: true }).click();
    check(
      (await phonePage.locator('[data-preview-zoom-percent]:visible').textContent())?.trim() !==
        '100%',
      'touch-phone actual Playground Preview zoom control operates'
    );
    await phonePreview.getByRole('button', { name: 'Fit Preview', exact: true }).click();
    check(
      (await phonePreview
        .getByRole('button', { name: 'Fit Preview' })
        .getAttribute('aria-pressed')) === 'true',
      'touch-phone actual Playground Preview Fit operates'
    );

    const phoneTestScene = phonePage.getByRole('button', {
      name: 'Test this scene',
      exact: true,
    });
    await phoneTestScene.click();
    const phoneLaunch = phonePage.getByRole('button', { name: 'Launch test', exact: true });
    await phoneLaunch.waitFor({ state: 'visible', timeout: 10_000 });
    const phonePopupPromise = phoneContext.waitForEvent('page', { timeout: 10_000 });
    await phoneLaunch.click();
    const phoneTestPlayer = await phonePopupPromise;
    // The launcher opens about:blank to hand off the ticket before navigating.
    await phoneTestPlayer.waitForURL((url) => url.pathname === '/player', {
      waitUntil: 'domcontentloaded',
      timeout: 20_000,
    });
    check(
      new URL(phoneTestPlayer.url()).searchParams.has('testTicket'),
      'touch-phone Test this scene launches the ephemeral Player'
    );
    await phoneTestPlayer.close();
    check(
      await phonePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
      'touch-phone RC C authoring journey has no horizontal overflow'
    );
    check(
      phoneErrors.length === 0,
      `touch-phone journey has clean diagnostics: ${phoneErrors.join('; ')}`
    );
  } finally {
    await phoneContext.close();
  }

  const failureContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const failurePage = await failureContext.newPage();
    await failurePage.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
    await Promise.all([
      failurePage.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
      failurePage.getByRole('button', { name: 'Open playground', exact: true }).click(),
    ]);
    const failureTitle = failurePage.getByPlaceholder('Scenario title...');
    await failureTitle.fill('My storage-failure copy');
    await failureTitle.blur();
    await failurePage.waitForFunction(
      (id) =>
        JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null')?.meta?.title ===
        'My storage-failure copy',
      PLAYGROUND_SCENARIO_ID
    );
    await failurePage.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
    await failurePage.evaluate(
      ({ id, receiptKey }) => {
        localStorage.removeItem(receiptKey);
        const originalSetItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === `cynario_scenario_${id}`) {
            throw new DOMException('quota exceeded', 'QuotaExceededError');
          }
          return originalSetItem.call(this, key, value);
        };
      },
      { id: PLAYGROUND_SCENARIO_ID, receiptKey: PLAYGROUND_INSTALL_STATE_KEY }
    );
    await showLibraryTools(failurePage);
    await failurePage.getByRole('button', { name: 'Open playground', exact: true }).click();
    const failureOffer = failurePage.locator('[data-playground-refresh-offer="edited-or-unknown"]');
    await failureOffer.waitFor({ state: 'visible', timeout: 20_000 });
    const failureReplace = failureOffer.getByRole('button', {
      name: 'Replace with latest',
      exact: true,
    });
    await failureReplace.click();
    const failureDialog = failurePage.getByRole('dialog');
    await failureDialog.getByRole('button', { name: 'Replace with latest', exact: true }).click();
    await failurePage.getByRole('alert').waitFor({ state: 'visible', timeout: 10_000 });
    check(
      await failureReplace.evaluate((button) => document.activeElement === button),
      'replacement storage failure returns focus to Replace with latest'
    );
    check(
      await failurePage.evaluate(
        (id) =>
          JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null')?.meta?.title ===
          'My storage-failure copy',
        PLAYGROUND_SCENARIO_ID
      ),
      'replacement storage failure preserves the edited Playground copy'
    );
    check(
      new URL(failurePage.url()).pathname === '/scenarios',
      'replacement storage failure does not navigate'
    );
  } finally {
    await failureContext.close();
  }

  const isolatedContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const isolatedPage = await isolatedContext.newPage();
    await isolatedPage.goto(`${harness.baseUrl}/scenarios`, { waitUntil: 'networkidle' });
    check(
      await isolatedPage.evaluate(
        (id) => localStorage.getItem(`cynario_scenario_${id}`) === null,
        PLAYGROUND_SCENARIO_ID
      ),
      'a second browser context starts with its own local library'
    );
    await Promise.all([
      isolatedPage.waitForURL(/\/builder\/?\?/, { timeout: 20_000 }),
      isolatedPage.getByRole('button', { name: 'Open playground', exact: true }).click(),
    ]);
    check(
      await isolatedPage.evaluate(
        (id) => !!localStorage.getItem(`cynario_scenario_${id}`),
        PLAYGROUND_SCENARIO_ID
      ),
      'the second context installs its own local Playground'
    );
  } finally {
    await isolatedContext.close();
  }

  check(
    consoleErrors.length === 0 && failedResources.length === 0,
    [
      'no browser console, page, or resource errors',
      ...consoleErrors.map((error) => `console: ${error}`),
      ...failedResources.map((resource) => `resource: ${resource}`),
    ].join('\n')
  );
  console.log('\n✓ Public Playground acceptance passed.');
} finally {
  await context.close();
  await browser.close();
  harness.stop();
}
