#!/usr/bin/env bun
import assert from 'node:assert/strict';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/desktopSmoke.ts';
import type { Scenario } from '../src/types/scenario.ts';

const PORT = 4437;
const TIMEOUT_MS = 60_000;
const SCENARIO_ID = 'preview-zoom-browser-proof';
const SCENE_TITLE = 'Preview zoom Scene';
const harness = createDevServerHarness({ port: PORT });
const URLLESS_DEV_404_MESSAGES = new Set([
  'Failed to load resource: the server responded with a status of 404',
  'Failed to load resource: the server responded with a status of 404 (Not Found)',
]);

const fixture: Scenario = {
  id: SCENARIO_ID,
  version: '3',
  startNodeId: 'scene',
  meta: {
    title: 'Preview zoom browser proof',
    created: '2026-09-03T00:00:00.000Z',
    modified: '2026-09-03T00:00:00.000Z',
  },
  settings: {
    presentation: {
      decision: { v: 1, width: 'wide', density: 'compact', placement: 'docked' },
    },
  },
  nodes: [
    {
      id: 'scene',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: SCENE_TITLE,
        content: Array.from(
          { length: 24 },
          (_, index) => `Paragraph ${index + 1}. Preview zoom keeps document prose scrollable.`
        ).join('\n\n'),
        sceneMode: 'decision',
        outputs: [{ id: 'continue', type: 'button', label: 'Continue' }],
      },
    },
    {
      id: 'target',
      type: 'outcome',
      position: { x: 500, y: 0 },
      data: { title: 'Target', content: 'Completed.', outputs: [] },
    },
  ],
  edges: [{ id: 'edge-continue', source: 'scene', target: 'target', sourceHandle: 'continue' }],
};

function check(condition: unknown, message: string): asserts condition {
  assert.ok(condition, message);
  console.log(`  PASS ${message}`);
}

async function openScene(page: Page): Promise<void> {
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2_000 });
  } catch {
    // Tour was not showing.
  }
  if ((await page.getByLabel('Scene name').count()) === 0) {
    const node = page.locator('.svelte-flow__node').getByText(SCENE_TITLE, { exact: true });
    await node.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    await node.dblclick();
  }
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await page.locator('[data-preview-toolbar]').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
}

async function setMode(page: Page, mode: 'decision' | 'slides' | 'image' | 'video'): Promise<void> {
  await page.goto(`${harness.baseUrl}/`, { waitUntil: 'networkidle', timeout: TIMEOUT_MS });
  await page.evaluate(
    ({ id, nextMode }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const node = scenario?.nodes?.find((candidate: { id?: string }) => candidate.id === 'scene');
      if (!node) throw new Error('Preview zoom fixture Scene missing');
      node.data.sceneMode = nextMode;
      node.data.content =
        nextMode === 'slides'
          ? '# First slide\n\n--\n\n## Vertical slide\n\n---\n\n# Final slide'
          : Array.from(
              { length: 24 },
              (_, index) => `Paragraph ${index + 1}. Preview zoom keeps prose scrollable.`
            ).join('\n\n');
      delete node.data.image;
      delete node.data.video;
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
    },
    { id: SCENARIO_ID, nextMode: mode }
  );
  await page.goto(`${harness.baseUrl}/builder?id=${encodeURIComponent(SCENARIO_ID)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await openScene(page);
}

async function displayedZoom(page: Page): Promise<number> {
  const text = (await page.locator('[data-preview-zoom-percent]').textContent())?.trim() ?? '';
  return Number.parseInt(text, 10);
}

function previewButton(page: Page, name: string) {
  return page.locator('[data-preview-toolbar]').getByRole('button', { name, exact: true });
}

async function clickZoomTo(page: Page, target: number): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const current = await displayedZoom(page);
    if (current === target) return;
    await previewButton(page, current < target ? 'Zoom in' : 'Zoom out').click();
  }
  assert.equal(await displayedZoom(page), target);
}

async function verifyControls(page: Page): Promise<void> {
  const controls = [
    previewButton(page, 'Zoom out'),
    previewButton(page, 'Zoom in'),
    previewButton(page, 'Reset Preview zoom to 100%'),
    previewButton(page, 'Fit Preview'),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    check(
      !!box && box.height >= 44,
      `${await control.getAttribute('aria-label')} is at least 44px tall`
    );
  }
}

async function setDecisionContent(page: Page, content: string): Promise<void> {
  await page.goto(`${harness.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
  await page.evaluate(
    ({ id, nextContent }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const node = scenario?.nodes?.find((candidate: { id?: string }) => candidate.id === 'scene');
      if (!node) throw new Error('Preview zoom fixture Scene missing');
      node.data.sceneMode = 'decision';
      node.data.content = nextContent;
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
      localStorage.removeItem(`cynario_playlog_${id}`);
    },
    { id: SCENARIO_ID, nextContent: content }
  );
}

async function verifyPlayerDocking(page: Page): Promise<void> {
  await page.setViewportSize({ width: 800, height: 700 });
  for (const [kind, count] of [
    ['short', 1],
    ['long', 40],
  ] as const) {
    await setDecisionContent(
      page,
      Array.from(
        { length: count },
        (_, index) => `Paragraph ${index + 1}. Player docking proof.`
      ).join('\n\n')
    );
    await page.goto(`${harness.baseUrl}/player?id=${encodeURIComponent(SCENARIO_ID)}`, {
      waitUntil: 'networkidle',
      timeout: TIMEOUT_MS,
    });
    const band = page.locator('[data-decision-choice-band="docked"]');
    await band.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const [bandBox, canvasBox] = await Promise.all([
      band.boundingBox(),
      page.locator('.cy-presentation-canvas').boundingBox(),
    ]);
    check(!!bandBox && !!canvasBox, `${kind} Player docking geometry is measurable`);
    const visibleCanvasBottom = Math.min(canvasBox!.y + canvasBox!.height, 700);
    check(
      Math.abs(bandBox!.y + bandBox!.height - visibleCanvasBottom) <= 1,
      `${kind} Player Scene docks choices to the visible Scenario-canvas bottom`
    );
  }
  await setDecisionContent(
    page,
    Array.from(
      { length: 24 },
      (_, index) => `Paragraph ${index + 1}. Preview zoom keeps document prose scrollable.`
    ).join('\n\n')
  );
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function verifyDockedPreviewAtZoom(page: Page, target: 50 | 100 | 200): Promise<void> {
  await clickZoomTo(page, target);
  const scrollport = page.locator('[data-preview-scrollport]');
  await scrollport.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await page.waitForTimeout(50);
  const band = page.locator(
    '[data-preview-docked-affordances] [data-decision-choice-band="docked"]'
  );
  const [scrollportBox, bandBox] = await Promise.all([
    scrollport.boundingBox(),
    band.boundingBox(),
  ]);
  check(!!scrollportBox && !!bandBox, `${target}% docked Preview geometry is measurable`);
  check(
    Math.abs(bandBox!.y + bandBox!.height - (scrollportBox!.y + scrollportBox!.height)) <= 1,
    `${target}% keeps docked choices at the visible Preview bottom`
  );
  check(
    !(await band.evaluate((element) => !!element.closest('[data-preview-zoom-surface]'))),
    `${target}% keeps the sticky docking layer outside the transformed surface`
  );
}

async function verifyDocumentZoom(page: Page): Promise<void> {
  await verifyControls(page);
  await verifyDockedPreviewAtZoom(page, 50);
  await verifyDockedPreviewAtZoom(page, 100);
  await verifyDockedPreviewAtZoom(page, 200);
  const toolbarBox = await page.locator('[data-preview-toolbar]').boundingBox();
  check(!!toolbarBox, 'Preview toolbar is measurable outside the Scenario surface');

  await clickZoomTo(page, 200);
  const overflow = await page.locator('[data-preview-scrollport]').evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    pageClientWidth: document.documentElement.clientWidth,
    pageScrollWidth: document.documentElement.scrollWidth,
  }));
  check(
    overflow.scrollWidth > overflow.clientWidth,
    '200% horizontal overflow stays in the Preview scrollport'
  );
  check(
    overflow.scrollHeight > overflow.clientHeight,
    'long document prose remains vertically scrollable'
  );
  check(
    overflow.pageScrollWidth <= overflow.pageClientWidth,
    '200% Preview zoom does not create editor-page horizontal overflow'
  );
  const toolbarAt200 = await page.locator('[data-preview-toolbar]').boundingBox();
  check(
    !!toolbarAt200 && Math.abs(toolbarAt200.height - toolbarBox!.height) < 1,
    'Preview controls remain outside the scaled Scenario surface'
  );

  const scrollport = page.locator('[data-preview-scrollport]');
  await scrollport.evaluate((element) => {
    element.scrollLeft = 120;
    element.scrollTop = 180;
  });
  const anchorBefore = await scrollport.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      left: element.scrollLeft,
      top: element.scrollTop,
      x: element.clientWidth / 2,
      y: element.clientHeight / 2,
      clientX: rect.left + element.clientWidth / 2,
      clientY: rect.top + element.clientHeight / 2,
    };
  });
  await scrollport.dispatchEvent('wheel', {
    deltaY: 100,
    ctrlKey: true,
    clientX: anchorBefore.clientX,
    clientY: anchorBefore.clientY,
  });
  await page.waitForFunction(() =>
    document.querySelector('[data-preview-zoom-percent]')?.textContent?.includes('150%')
  );
  const anchorAfter = await scrollport.evaluate((element) => ({
    left: element.scrollLeft,
    top: element.scrollTop,
    x: element.clientWidth / 2,
    y: element.clientHeight / 2,
  }));
  const beforePoint = {
    x: (anchorBefore.left + anchorBefore.x) / 2,
    y: (anchorBefore.top + anchorBefore.y) / 2,
  };
  const afterPoint = {
    x: (anchorAfter.left + anchorAfter.x) / 1.5,
    y: (anchorAfter.top + anchorAfter.y) / 1.5,
  };
  check(
    Math.abs(beforePoint.x - afterPoint.x) < 2,
    'modifier wheel preserves the horizontal cursor point'
  );
  check(
    Math.abs(beforePoint.y - afterPoint.y) < 2,
    'modifier wheel preserves the vertical cursor point'
  );

  const ordinaryPrevented = await scrollport.evaluate((element) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 });
    element.dispatchEvent(event);
    return event.defaultPrevented;
  });
  check(
    ordinaryPrevented === false,
    'ordinary wheel remains ordinary scrolling and is not prevented'
  );

  await previewButton(page, 'Fit Preview').click();
  check(
    (await previewButton(page, 'Fit Preview').getAttribute('aria-pressed')) === 'true',
    'Fit activates explicitly'
  );
  check((await displayedZoom(page)) <= 100, 'Fit never enlarges above 100%');
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.waitForTimeout(100);
  check(
    (await previewButton(page, 'Fit Preview').getAttribute('aria-pressed')) === 'true',
    'Fit remains active and recomputes across Preview-area resize'
  );
  await previewButton(page, 'Zoom out').click();
  check(
    (await previewButton(page, 'Fit Preview').getAttribute('aria-pressed')) === 'false',
    'manual zoom exits Fit'
  );
  await previewButton(page, 'Reset Preview zoom to 100%').click();
  assert.equal(await displayedZoom(page), 100);
}

async function verifySlides(page: Page): Promise<void> {
  await setMode(page, 'slides');
  const bytesBefore = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    SCENARIO_ID
  );
  await clickZoomTo(page, 50);
  check(
    (await page.locator('[data-slides-navigation]').count()) === 1,
    `Slides Preview mounted its host controls (${(await page.locator('[data-preview-content]').innerText()).slice(0, 160)})`
  );
  const next = page.getByRole('button', { name: 'Next slide', exact: true });
  const nextAt50 = await next.boundingBox();
  check(
    !!nextAt50 && nextAt50.height >= 44,
    'Slides host navigation stays unscaled and touch-sized at 50%'
  );
  await next.click();
  check(
    (await page.locator('[data-slides-navigation]').innerText()).includes('Slide 2 of 3'),
    'Slides host navigation remains operable at 50%'
  );
  await clickZoomTo(page, 200);
  const nextAt200 = await next.boundingBox();
  check(
    !!nextAt200 && nextAt200.height >= 44,
    'Slides host navigation stays unscaled and touch-sized at 200%'
  );

  const scrollport = page.locator('[data-preview-scrollport]');
  await scrollport.evaluate((element) => {
    element.scrollLeft = Math.min(120, Math.max(0, element.scrollWidth - element.clientWidth));
    element.scrollTop = Math.min(90, Math.max(0, element.scrollHeight - element.clientHeight));
  });
  const stageAnchorBefore = await page.evaluate(() => {
    const viewport = document.querySelector<HTMLElement>('[data-preview-scrollport]');
    const stage = document.querySelector<HTMLElement>('[data-slides-stage]');
    if (!viewport || !stage) throw new Error('Slides cursor-anchor geometry is unavailable');
    const viewportRect = viewport.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const left = Math.max(viewportRect.left, stageRect.left);
    const right = Math.min(viewportRect.right, stageRect.right);
    const top = Math.max(viewportRect.top, stageRect.top);
    const bottom = Math.min(viewportRect.bottom, stageRect.bottom);
    if (right - left < 20 || bottom - top < 20) {
      throw new Error('Slides stage has no measurable visible anchor area');
    }
    const clientX = left + (right - left) * 0.6;
    const clientY = top + (bottom - top) * 0.55;
    return {
      clientX,
      clientY,
      normalizedX: (clientX - stageRect.left) / stageRect.width,
      normalizedY: (clientY - stageRect.top) / stageRect.height,
    };
  });
  await scrollport.dispatchEvent('wheel', {
    deltaY: 100,
    ctrlKey: true,
    clientX: stageAnchorBefore.clientX,
    clientY: stageAnchorBefore.clientY,
  });
  await page.waitForFunction(() =>
    document.querySelector('[data-preview-zoom-percent]')?.textContent?.includes('150%')
  );
  const stageAnchorAfter = await page.evaluate(({ clientX, clientY }) => {
    const stage = document.querySelector<HTMLElement>('[data-slides-stage]');
    if (!stage) throw new Error('Slides stage disappeared after modifier-wheel zoom');
    const stageRect = stage.getBoundingClientRect();
    return {
      normalizedX: (clientX - stageRect.left) / stageRect.width,
      normalizedY: (clientY - stageRect.top) / stageRect.height,
    };
  }, stageAnchorBefore);
  check(
    Math.abs(stageAnchorBefore.normalizedX - stageAnchorAfter.normalizedX) < 0.005 &&
      Math.abs(stageAnchorBefore.normalizedY - stageAnchorAfter.normalizedY) < 0.005,
    `Slides modifier wheel preserves the normalized stage point (x ${stageAnchorBefore.normalizedX.toFixed(4)} → ${stageAnchorAfter.normalizedX.toFixed(4)}, y ${stageAnchorBefore.normalizedY.toFixed(4)} → ${stageAnchorAfter.normalizedY.toFixed(4)})`
  );

  await next.click();
  check(
    (await page.locator('[data-slides-navigation]').innerText()).includes('Slide 3 of 3'),
    'Slides host navigation remains operable at 200%'
  );
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`cynario_scenario_${id}`), SCENARIO_ID),
    bytesBefore,
    'Slides Preview zoom changed persisted Scenario bytes'
  );
}

async function verifyPresentationControlTargets(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${harness.baseUrl}/`, { waitUntil: 'domcontentloaded', timeout: TIMEOUT_MS });
  await page.evaluate((id) => {
    const key = `cynario_scenario_${id}`;
    const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
    const node = scenario?.nodes?.find((candidate: { id?: string }) => candidate.id === 'scene');
    if (!node) throw new Error('Preview zoom fixture Scene missing');
    node.data.sceneMode = 'decision';
    node.data.presentation = {
      decision: { v: 1, width: 'narrow', density: 'relaxed', placement: 'docked' },
    };
    scenario.meta.modified = new Date().toISOString();
    localStorage.setItem(key, JSON.stringify(scenario));
    localStorage.setItem(
      `cynario_builder_workspace_${id}`,
      JSON.stringify({
        v: 1,
        tabs: [{ id: 'scene', pinned: true }],
        activeSceneId: 'scene',
        lenses: [{ sceneId: 'scene', lens: 'style' }],
      })
    );
    const settings = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    localStorage.setItem('cynario_settings', JSON.stringify({ ...settings, mobileMode: 'full' }));
  }, SCENARIO_ID);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${harness.baseUrl}/builder?id=${encodeURIComponent(SCENARIO_ID)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const mobileInspector = page
    .locator('button:visible')
    .filter({ hasText: /^Inspector$/ })
    .last();
  await mobileInspector.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await mobileInspector.click();
  const styleLens = page.locator('[data-style-lens-decision]:visible');
  await styleLens.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await verifyDecisionControlTargets(styleLens, 'Style lens');

  await page.goto(
    `${harness.baseUrl}/builder?id=${encodeURIComponent(SCENARIO_ID)}&settings=facilitation`,
    { waitUntil: 'networkidle', timeout: TIMEOUT_MS }
  );
  const allSettings = page.getByRole('button', { name: 'All settings', exact: true });
  if (await allSettings.isVisible()) await allSettings.click();
  await page.locator('[data-settings-section="scenario-presentation"]').click();
  const scenarioSettings = page.locator('[data-scenario-presentation-defaults]:visible');
  await scenarioSettings.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  await verifyDecisionControlTargets(scenarioSettings, 'Scenario settings');
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function verifyDecisionControlTargets(root: Locator, surface: string): Promise<void> {
  const controls = root.locator('[data-decision-presentation-controls] button:visible');
  check((await controls.count()) >= 10, `${surface} exposes segmented and reset controls`);
  for (let index = 0; index < (await controls.count()); index += 1) {
    const control = controls.nth(index);
    const box = await control.boundingBox();
    const label =
      (await control.textContent())?.trim().replace(/\s+/g, ' ') || `control ${index + 1}`;
    const geometry = box ? `${box.width.toFixed(1)}x${box.height.toFixed(1)}px` : 'unmeasurable';
    check(
      !!box && box.width >= 44 && box.height >= 44,
      `${surface} ${label} has a 44x44px hit area (${geometry})`
    );
  }
}

async function verifySpatialRestriction(page: Page, mode: 'image' | 'video'): Promise<void> {
  await setMode(page, mode);
  const bytesBefore = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    SCENARIO_ID
  );
  check((await displayedZoom(page)) === 100, `${mode} authoring opens at 100%`);
  check(await previewButton(page, 'Zoom out').isDisabled(), `${mode} authoring disables Zoom out`);
  check(await previewButton(page, 'Zoom in').isDisabled(), `${mode} authoring disables Zoom in`);
  check(await previewButton(page, 'Fit Preview').isDisabled(), `${mode} authoring disables Fit`);
  check(
    (await page.getByRole('status').filter({ hasText: 'authoring stays at 100%' }).count()) === 1,
    `${mode} authoring reports the transformed-geometry boundary honestly`
  );
  await page.getByRole('button', { name: 'Clean', exact: true }).click();
  await clickZoomTo(page, 50);
  await clickZoomTo(page, 200);
  check(
    (await displayedZoom(page)) === 200,
    `${mode} Clean inspection supports the full zoom range`
  );
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`cynario_scenario_${id}`), SCENARIO_ID),
    bytesBefore,
    `${mode} Preview zoom changed persisted Scenario bytes`
  );
}

let browser: Browser | null = null;
try {
  await harness.start();
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript((scenario) => {
    try {
      const key = `cynario_scenario_${scenario.id}`;
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(scenario));
      if (!localStorage.getItem('cynario_scenario_index')) {
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
      }
    } catch {
      // Chromium's initial opaque document has no storage.
    }
  }, fixture);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      !URLLESS_DEV_404_MESSAGES.has(message.text()) &&
      !isIgnoredConsole(message.text())
    ) {
      failures.push(`console: ${message.text()}`);
    }
  });
  page.on('pageerror', (error) => failures.push(`pageerror: ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !isIgnoredResource(response.url())) {
      failures.push(`HTTP ${response.status()} ${response.url()}`);
    }
  });

  await verifyPlayerDocking(page);
  await page.goto(`${harness.baseUrl}/builder?id=${encodeURIComponent(SCENARIO_ID)}`, {
    waitUntil: 'networkidle',
    timeout: TIMEOUT_MS,
  });
  await openScene(page);
  const scenarioBytesBefore = await page.evaluate(
    (id) => localStorage.getItem(`cynario_scenario_${id}`),
    SCENARIO_ID
  );
  const stateKeysBefore = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => /play|present|event|mode_state/i.test(key))
      .sort()
  );

  await verifyDocumentZoom(page);
  assert.equal(
    await page.evaluate((id) => localStorage.getItem(`cynario_scenario_${id}`), SCENARIO_ID),
    scenarioBytesBefore,
    'Decision Preview zoom changed persisted Scenario bytes'
  );
  await verifySlides(page);
  await verifySpatialRestriction(page, 'image');
  await verifySpatialRestriction(page, 'video');
  await verifyPresentationControlTargets(page);

  const stateKeysAfter = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => /play|present|event|mode_state/i.test(key))
      .sort()
  );
  assert.deepEqual(
    stateKeysAfter,
    stateKeysBefore,
    'Preview zoom created run/presenter/event state'
  );
  assert.deepEqual(failures, []);
  console.log('PASS Preview zoom browser checkpoint.');
  await context.close();
} finally {
  await browser?.close();
  harness.stop();
}
