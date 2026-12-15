#!/usr/bin/env bun
/**
 * Permanent Image Mode browser smoke.
 *
 * Proves the production authoring path with the locked local raster fixture:
 * mode selection, upload + accessibility, draw/numeric editing, synchronized
 * Regions selection, Paths/Rules persistence, Player activation and gate
 * projection, unavailable/malformed fallback, IndexedDB reload, undo/redo,
 * connected deletion, portrait and 375px layout, and no remote/error/overflow
 * regressions.
 *
 *   bun scripts/image-authoring-smoke.ts
 *   bun scripts/image-authoring-smoke.ts --url http://127.0.0.1:4344
 */
import { chromium, type Locator, type Page } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/desktopSmoke.ts';
import { createMarkupBakeoffScenario } from '../src/lib/sampleScenario.ts';

const IMAGE_TITLE = 'Image Mode browser smoke';
const TARGET_TITLE = 'Image target';
const HOTSPOT_LABEL = 'Inspect image region';
const FIXTURE_PATH = path.resolve('docs-site/src/assets/marketplace/marketplace-browse.png');
const PORTRAIT_FIXTURE_PATH = path.resolve(
  'docs-site/src/assets/marketplace/marketplace-detail-thirdparty.png'
);
const FIXTURE_BYTES = readFileSync(FIXTURE_PATH);
const FIXTURE_HASH = createHash('sha256').update(FIXTURE_BYTES).digest('hex');
const FIXTURE_REF = `asset:sha256-${FIXTURE_HASH}`;
const PORTRAIT_FIXTURE_BYTES = readFileSync(PORTRAIT_FIXTURE_PATH);
const PORTRAIT_FIXTURE_HASH = createHash('sha256').update(PORTRAIT_FIXTURE_BYTES).digest('hex');
const PORTRAIT_FIXTURE_REF = `asset:sha256-${PORTRAIT_FIXTURE_HASH}`;

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

const port = Number(flag('port') ?? 4344);
const externalUrl = flag('url');
const keepServer = args.includes('--keep-server');
const harness = createDevServerHarness({ port, externalUrl, keepServer });
const baseUrl = harness.baseUrl;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
  console.log(`  ✓ ${message}`);
}

async function seedHarness(page: Page): Promise<string> {
  const scenario = createMarkupBakeoffScenario();
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 45_000 });
  await page.evaluate((value) => {
    localStorage.setItem(`cynario_scenario_${value.id}`, JSON.stringify(value));
    localStorage.setItem('cynario_scenario_index', JSON.stringify([value.id]));
  }, scenario);
  const storedId = await page.evaluate((id) => {
    const stored = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
    const index = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
    return stored?.id === id && Array.isArray(index) && index.includes(id) ? id : null;
  }, scenario.id);
  check(storedId === scenario.id, 'seeded harness uses the real per-scenario persistence layout');
  return scenario.id;
}

async function prepareScenario(
  page: Page,
  scenarioId: string
): Promise<{ imageNodeId: string; targetNodeId: string }> {
  return page.evaluate(
    ({ id, imageTitle, targetTitle }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const imageNode = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === 'A1: Decision Mode'
      );
      const targetNode = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === 'A4: Slides Mode'
      );
      if (!imageNode?.id || !targetNode?.id)
        throw new Error('Harness source/target Scenes not found');
      imageNode.data = {
        ...imageNode.data,
        title: imageTitle,
        content: '# Image Mode browser smoke\n\nSelect the hotspot to continue.',
        contentType: 'markdown',
        sceneMode: 'decision',
        image: undefined,
        outputs: [],
      };
      targetNode.data = {
        ...targetNode.data,
        title: targetTitle,
        sceneMode: 'decision',
        contentType: 'markdown',
        content: '# Image target\n\nThe original Output reached this Scene.',
      };
      scenario.edges = scenario.edges.filter(
        (edge: { source?: string }) => edge.source !== imageNode.id
      );
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
      return { imageNodeId: imageNode.id, targetNodeId: targetNode.id };
    },
    { id: scenarioId, imageTitle: IMAGE_TITLE, targetTitle: TARGET_TITLE }
  );
}

async function openImageScene(page: Page, scenarioId: string): Promise<void> {
  await page.goto(`${baseUrl}/builder?id=${encodeURIComponent(scenarioId)}`, {
    waitUntil: 'networkidle',
    timeout: 45_000,
  });
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // Tour was not showing.
  }
  if ((await page.getByLabel('Scene name').count()) === 0) {
    const node = page.locator('.svelte-flow__node').getByText(IMAGE_TITLE, { exact: true });
    await node.waitFor({ state: 'visible', timeout: 15_000 });
    await node.dblclick();
  }
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 15_000 });
}

async function reopenImageScene(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'networkidle', timeout: 45_000 });
  if ((await page.getByLabel('Scene name').count()) === 0) {
    const node = page.locator('.svelte-flow__node').getByText(IMAGE_TITLE, { exact: true });
    await node.waitFor({ state: 'visible', timeout: 15_000 });
    await node.dblclick();
  }
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 15_000 });
}

async function persistedImageState(page: Page, scenarioId: string) {
  return page.evaluate(
    ({ id, imageTitle }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const node = scenario?.nodes?.find(
        (candidate: { data?: { title?: string } }) => candidate.data?.title === imageTitle
      );
      if (!node) throw new Error('Image Scene not persisted');
      return {
        nodeId: node.id as string,
        image: node.data.image ?? null,
        outputs: node.data.outputs ?? node.data.choices ?? [],
        edges: scenario.edges.filter((edge: { source?: string }) => edge.source === node.id),
      };
    },
    { id: scenarioId, imageTitle: IMAGE_TITLE }
  );
}

async function waitForPersistedImageState(
  page: Page,
  scenarioId: string,
  predicate: (state: Awaited<ReturnType<typeof persistedImageState>>) => boolean
) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const state = await persistedImageState(page, scenarioId);
    if (predicate(state)) return state;
    await page.waitForTimeout(100);
  }
  return persistedImageState(page, scenarioId);
}

async function setPersistedMutation(
  page: Page,
  scenarioId: string,
  mutate: 'missing' | 'malformed' | 'disabled' | 'hidden' | 'enabled'
): Promise<void> {
  await page.evaluate(
    ({ id, imageTitle, mutation }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const node = scenario?.nodes?.find(
        (candidate: { data?: { title?: string } }) => candidate.data?.title === imageTitle
      );
      const output = (node?.data?.outputs ?? node?.data?.choices ?? [])[0];
      const edge = scenario?.edges?.find(
        (candidate: { source?: string; sourceHandle?: string }) =>
          candidate.source === node?.id && candidate.sourceHandle === output?.id
      );
      if (!node || !output || !edge) throw new Error('Image Scene output/edge not found');
      if (mutation === 'missing')
        node.data.image = { ...node.data.image, src: `asset:sha256-${'f'.repeat(64)}` };
      else if (mutation === 'malformed')
        output.presentations.image.geometry = {
          kind: 'rect',
          x: 0.9,
          y: 0.1,
          width: 0.3,
          height: 0.3,
        };
      else {
        output.presentations.image.geometry = {
          kind: 'rect',
          x: 0.18,
          y: 0.2,
          width: 0.3,
          height: 0.26,
        };
        edge.data = { ...(edge.data ?? {}) };
        edge.data.logic = { ...(edge.data.logic ?? {}) };
        if (mutation === 'enabled') {
          delete edge.data.logic.visibility;
          delete edge.data.logic.once;
        } else {
          edge.data.logic.visibility = {
            condition: false,
            gate: mutation === 'hidden' ? 'show' : 'disable',
            ...(mutation === 'disabled' ? { reason: 'Browser smoke lock' } : {}),
          };
        }
      }
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
    },
    { id: scenarioId, imageTitle: IMAGE_TITLE, mutation: mutate }
  );
}

async function openImageDetails(page: Page): Promise<void> {
  const details = page.locator('[data-image-source-editor]');
  if ((await details.getAttribute('open')) === null) {
    await details.locator('summary').click();
    await page.waitForFunction(
      () => document.querySelector('[data-image-source-editor]')?.hasAttribute('open') === true
    );
  }
}

async function restoreImageAsset(page: Page): Promise<void> {
  await openImageDetails(page);
  await page.getByLabel('Choose replacement Image Scene file').setInputFiles(FIXTURE_PATH);
  const decorative = page.locator('input[value="decorative"]');
  await decorative.check();
  await page.getByRole('button', { name: 'Replace image' }).click();
  await page.locator('[data-image-stage]').waitFor({ state: 'visible', timeout: 15_000 });
}

async function openPlayerAtImage(
  page: Page,
  scenarioId: string,
  imageNodeId: string
): Promise<void> {
  const playerPath = await page.evaluate(
    ({ boundScenarioId, startNodeId }) => {
      const nonce = crypto.randomUUID();
      sessionStorage.setItem(
        `cynario:player-test-ticket:${nonce}`,
        JSON.stringify({
          format: 'cynario-player-test-ticket/1',
          scenarioId: boundScenarioId,
          startNodeId,
          overrides: {},
        })
      );
      return `/player?${new URLSearchParams({ launch: '1', id: boundScenarioId, origin: 'builder', testTicket: nonce })}`;
    },
    { boundScenarioId: scenarioId, startNodeId: imageNodeId }
  );
  await page.goto(`${baseUrl}${playerPath}`, { waitUntil: 'networkidle', timeout: 45_000 });
  await page
    .getByRole('heading', { name: IMAGE_TITLE, exact: true, level: 2 })
    .waitFor({ state: 'visible', timeout: 15_000 });
}

async function waitForStableBox(locator: Locator) {
  const readBox = () =>
    locator.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
  let previous = await readBox();
  let stableSamples = 0;
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const current = await readBox();
    const stable =
      Math.abs(current.x - previous.x) < 0.5 &&
      Math.abs(current.y - previous.y) < 0.5 &&
      Math.abs(current.width - previous.width) < 0.5 &&
      Math.abs(current.height - previous.height) < 0.5;
    stableSamples = stable ? stableSamples + 1 : 0;
    if (stableSamples >= 3) return current;
    previous = current;
  }
  throw new Error('Image media plane did not settle before interaction');
}

function sameBox(
  first: { x: number; y: number; width: number; height: number },
  second: { x: number; y: number; width: number; height: number }
): boolean {
  return (
    Math.abs(first.x - second.x) < 0.75 &&
    Math.abs(first.y - second.y) < 0.75 &&
    Math.abs(first.width - second.width) < 0.75 &&
    Math.abs(first.height - second.height) < 0.75
  );
}

function remoteHttpRequests(requests: string[]): string[] {
  return requests.filter((url) => {
    try {
      const parsed = new URL(url);
      const base = new URL(baseUrl);
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.origin !== base.origin
      );
    } catch {
      return false;
    }
  });
}

await harness.start();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1365, height: 900 } });
const page = await context.newPage();
const consoleErrors: string[] = [];
const failedResources: string[] = [];
const requests: string[] = [];

page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
    const text = message.text();
    if (!isIgnoredConsole(text)) consoleErrors.push(text);
  }
});
page.on('pageerror', (error) => consoleErrors.push(error.message));
page.on('request', (request) => requests.push(request.url()));
page.on('response', (response) => {
  if (response.status() >= 400 && !isIgnoredResource(response.url())) {
    failedResources.push(`${response.status()} ${response.url()}`);
  }
});

try {
  console.log('→ Preparing the ordinary Builder harness for Image Mode…');
  const scenarioId = await seedHarness(page);
  const { imageNodeId } = await prepareScenario(page, scenarioId);
  await openImageScene(page, scenarioId);

  await page.getByRole('tab', { name: 'Image', exact: true }).click();
  await page.getByRole('tab', { name: 'Image', exact: true }).waitFor({ state: 'visible' });
  check(
    (await page.getByRole('tab', { name: 'Image', exact: true }).getAttribute('aria-selected')) ===
      'true',
    'Image mode pill selects the production pipeline'
  );
  check(
    (await page.locator('[title="How this Scene renders to a player: Image Mode"]').count()) === 1,
    'Player preview labels Image Mode'
  );

  console.log('→ Uploading the locked local raster with accessibility…');
  await page.getByLabel('Choose Image Scene file').setInputFiles(FIXTURE_PATH);
  await page
    .getByLabel('Image description')
    .fill('Marketplace interface used for Image Mode browser proof.');
  await page.getByRole('button', { name: 'Use this image' }).click();
  const stage = page.locator('[data-image-stage]');
  await stage.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(
    () => document.activeElement?.matches('[data-image-authoring-toolbar]'),
    undefined,
    { timeout: 15_000 }
  );
  check(true, 'upload lands focus on the resolved Image canvas toolbar');
  check(
    (await page.locator('[data-image-source-editor]').getAttribute('open')) === null,
    'Image details collapse after upload so region authoring becomes primary'
  );
  const initialStageBox = await waitForStableBox(stage);
  const fittedGeometry = await page.evaluate(() => {
    const scrollport = document.querySelector<HTMLElement>('[data-image-preview-scrollport]');
    const toolbar = document.querySelector<HTMLElement>('[data-image-authoring-toolbar]');
    const shell = document.querySelector<HTMLElement>('[data-image-stage-shell]');
    if (!scrollport || !toolbar || !shell) return null;
    const viewport = scrollport.getBoundingClientRect();
    const toolbarBox = toolbar.getBoundingClientRect();
    const stageBox = shell.getBoundingClientRect();
    return {
      viewport: { top: viewport.top, bottom: viewport.bottom },
      toolbar: { top: toolbarBox.top, bottom: toolbarBox.bottom },
      stage: { top: stageBox.top, bottom: stageBox.bottom },
    };
  });
  check(
    fittedGeometry &&
      fittedGeometry.toolbar.top >= fittedGeometry.viewport.top - 1 &&
      fittedGeometry.stage.bottom <= fittedGeometry.viewport.bottom + 1,
    `fitted Image toolbar and complete canvas stay inside the Preview viewport (${JSON.stringify(fittedGeometry)})`
  );
  check(
    (await stage.getAttribute('data-intrinsic-width')) !== null,
    'uploaded raster decodes with intrinsic dimensions'
  );
  let persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.image?.src === FIXTURE_REF
  );
  check(
    persisted.image?.src === FIXTURE_REF,
    'upload commits the canonical content-addressed Image reference'
  );
  check(
    persisted.image?.accessibility?.description ===
      'Marketplace interface used for Image Mode browser proof.',
    'upload commits the trimmed description in one Image config'
  );

  console.log('→ Drawing a rectangle and refining it numerically…');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const overlay = page.locator('[data-spatial-region-overlay]');
  const box = await overlay.boundingBox();
  check(
    box && box.width > 100 && box.height > 100,
    'contain stage exposes measurable drawing geometry'
  );
  check(
    (await overlay.getAttribute('data-authoring-tool')) === 'rectangle',
    'Rectangle arms the spatial overlay'
  );
  const drawStartPoint = { x: box.x + box.width * 0.18, y: box.y + box.height * 0.2 };
  const drawHit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    return {
      overlay: !!element?.closest('[data-spatial-region-overlay]'),
      tag: element?.tagName ?? null,
      classes: element?.className ?? null,
      text: element?.textContent?.trim().slice(0, 80) ?? null,
    };
  }, drawStartPoint);
  check(
    drawHit.overlay,
    `the visible draw start point reaches the spatial overlay (${JSON.stringify(drawHit)})`
  );
  await page.mouse.move(drawStartPoint.x, drawStartPoint.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.48, box.y + box.height * 0.46, { steps: 5 });
  await page.mouse.up();
  const hotspot = page.locator('button[data-image-region-id]').first();
  await hotspot.waitFor({ state: 'visible', timeout: 10_000 });
  const outputId = await hotspot.getAttribute('data-image-region-id');
  check(!!outputId, 'desktop drawing creates one ordinary button Output region');
  await page.getByRole('button', { name: /^Regions/ }).click();
  const row = page.locator(`[data-image-region-row="${outputId}"]`);
  await row.waitFor({ state: 'visible' });
  await row.getByRole('button', { name: /Select region/i }).click();
  check(
    (await hotspot.getAttribute('aria-pressed')) === 'true',
    'Regions selection highlights the synchronized stage hotspot'
  );
  await row.getByLabel(/x percentage/i).fill('20');
  await row.getByLabel(/x percentage/i).press('Tab');
  await row.getByLabel(/width percentage/i).fill('28');
  await row.getByLabel(/width percentage/i).press('Tab');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) =>
      Math.abs(state.outputs[0]?.presentations?.image?.geometry?.x - 0.2) < 0.001 &&
      Math.abs(state.outputs[0]?.presentations?.image?.geometry?.width - 0.28) < 0.001
  );
  check(
    Math.abs(persisted.outputs[0].presentations.image.geometry.x - 0.2) < 0.001,
    'numeric X editing persists normalized geometry'
  );
  check(
    Math.abs(persisted.outputs[0].presentations.image.geometry.width - 0.28) < 0.001,
    'numeric width editing persists normalized geometry'
  );
  await page.getByRole('button', { name: /^Paths/ }).click();
  await hotspot.click();
  await page.getByRole('button', { name: /^Regions/ }).click();
  check(
    (await row.getByRole('button', { name: /Select region/i }).getAttribute('aria-pressed')) ===
      'true',
    'stage click selects the synchronized Regions row'
  );
  const afterRegionInteractionBox = await waitForStableBox(stage);
  check(
    sameBox(initialStageBox, afterRegionInteractionBox),
    `Image media-plane rectangle stays fixed through draw, selection, numeric edits, and lens changes (${JSON.stringify({ initialStageBox, afterRegionInteractionBox })})`
  );

  console.log('→ Creating a click polygon, editing a vertex, and drawing a lasso…');
  await page.getByRole('button', { name: 'Polygon', exact: true }).click();
  const polygonBox = await overlay.boundingBox();
  check(!!polygonBox, 'Polygon tool retains measurable stage geometry');
  const clickPolygonPoint = async (x: number, y: number, count: number) => {
    const currentBox = await overlay.boundingBox();
    if (!currentBox) throw new Error('Polygon authoring canvas lost its measurable bounds');
    const clientX = currentBox.x + currentBox.width * x;
    const clientY = currentBox.y + currentBox.height * y;
    const target = await page.evaluate(
      ({ pointX, pointY }) => {
        const element = document.elementFromPoint(pointX, pointY) as HTMLElement | null;
        const controls = document.querySelector<HTMLElement>('[data-polygon-draft-controls]');
        const controlsBox = controls?.getBoundingClientRect();
        return {
          tag: element?.tagName ?? null,
          classes: element?.className ?? null,
          inOverlay: !!element?.closest('[data-spatial-region-overlay]'),
          draftControl: !!element?.closest('[data-spatial-draft-control]'),
          controlsBox: controlsBox
            ? {
                x: controlsBox.x,
                y: controlsBox.y,
                width: controlsBox.width,
                height: controlsBox.height,
              }
            : null,
        };
      },
      { pointX: clientX, pointY: clientY }
    );
    check(
      target.inOverlay && !target.draftControl,
      `polygon point ${count} reaches the authoring canvas (${JSON.stringify({ canvas: currentBox, target })})`
    );
    await page.mouse.click(clientX, clientY);
    await page.waitForFunction(
      (expected) =>
        document
          .querySelector('[data-polygon-draft-controls]')
          ?.textContent?.includes(`${expected}/64 points`) === true,
      count
    );
  };
  await clickPolygonPoint(0.15, 0.2, 1);
  await clickPolygonPoint(0.75, 0.22, 2);
  await clickPolygonPoint(0.42, 0.45, 3);
  const polygonDraftStatus =
    (await page.locator('[data-polygon-draft-controls]').textContent())?.trim() ?? '';
  check(
    polygonDraftStatus.includes('3/64 points'),
    `click-point Polygon records all three pointer vertices (${polygonDraftStatus})`
  );
  await page.getByRole('button', { name: 'Finish polygon', exact: true }).click();
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) =>
      state.outputs.length === 2 &&
      state.outputs[1]?.presentations?.image?.geometry?.kind === 'polygon'
  );
  const polygonId = persisted.outputs[1].id;
  const polygonGeometry = persisted.outputs[1].presentations.image.geometry;
  check(
    polygonGeometry.points.length === 3,
    'click-point Polygon persists the canonical object-point wire shape'
  );
  const createdPolygonHotspot = page.locator(`button[data-image-region-id="${polygonId}"]`);
  await createdPolygonHotspot.waitFor({ state: 'visible' });
  const finishedPolygonState = {
    tool: await overlay.getAttribute('data-authoring-tool'),
    selected: await createdPolygonHotspot.getAttribute('aria-pressed'),
  };
  check(
    finishedPolygonState.tool === 'browse' && finishedPolygonState.selected === 'true',
    `finished Polygon returns to Browse and selects the fresh region (${JSON.stringify(finishedPolygonState)})`
  );
  const firstVertex = page.locator('[data-spatial-vertex-index="0"]');
  await firstVertex.waitFor({ state: 'visible' });
  const originalVertexX = polygonGeometry.points[0].x;
  await firstVertex.press('Shift+ArrowRight');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) =>
      Math.abs(
        state.outputs[1]?.presentations?.image?.geometry?.points?.[0]?.x - (originalVertexX + 0.01)
      ) < 0.0001
  );
  check(true, 'shared stage vertex handle persists a keyboard nudge');
  const polygonHotspot = page.locator(`button[data-image-region-id="${polygonId}"]`);
  await polygonHotspot.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await waitForPersistedImageState(page, scenarioId, (state) => state.outputs.length === 1);

  await page.getByRole('button', { name: 'Lasso', exact: true }).click();
  const lassoBox = await overlay.boundingBox();
  await page.mouse.move(lassoBox.x + lassoBox.width * 0.18, lassoBox.y + lassoBox.height * 0.2);
  await page.mouse.down();
  await page.mouse.move(lassoBox.x + lassoBox.width * 0.72, lassoBox.y + lassoBox.height * 0.2, {
    steps: 8,
  });
  await page.mouse.move(lassoBox.x + lassoBox.width * 0.48, lassoBox.y + lassoBox.height * 0.75, {
    steps: 8,
  });
  await page.mouse.move(lassoBox.x + lassoBox.width * 0.2, lassoBox.y + lassoBox.height * 0.5, {
    steps: 8,
  });
  await page.mouse.up();
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) =>
      state.outputs.length === 2 &&
      state.outputs[1]?.presentations?.image?.geometry?.kind === 'polygon'
  );
  const lassoId = persisted.outputs[1].id;
  check(
    persisted.outputs[1].presentations.image.geometry.points.length <= 64,
    'Lasso simplifies to a readable canonical polygon capped at 64 points'
  );
  await page.locator(`button[data-image-region-id="${lassoId}"]`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await waitForPersistedImageState(page, scenarioId, (state) => state.outputs.length === 1);

  console.log('→ Connecting through Paths and adding ordinary Rules behavior…');
  await page.getByRole('button', { name: /^Paths/ }).click();
  const connect = page.getByRole('button', { name: 'connect…', exact: true }).first();
  await connect.click();
  await page
    .getByText(`Connect this path to…`, { exact: true })
    .locator('..')
    .locator('..')
    .getByRole('button', { name: TARGET_TITLE, exact: true })
    .click();
  await page.getByRole('button', { name: 'Rules', exact: true }).first().click();
  await page
    .getByRole('button', {
      name: new RegExp(`Add rule.*${HOTSPOT_LABEL}|Add rule.*New region`, 'i'),
    })
    .click();
  await page.getByRole('button', { name: 'Effect', exact: true }).click();
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) =>
      state.edges.length === 1 &&
      !!state.edges[0].target &&
      (state.edges[0].data?.logic?.rules?.[0]?.do?.length ?? 0) === 1
  );
  check(
    persisted.edges.length === 1 && !!persisted.edges[0].target,
    'Paths connects the original Image Output'
  );
  check(
    (persisted.edges[0].data?.logic?.rules?.[0]?.do?.length ?? 0) === 1,
    'Rules persists an ordinary edge effect for the Image Output'
  );

  console.log('→ Proving reload from IndexedDB and authoring undo/redo…');
  await reopenImageScene(page);
  await page.locator('[data-image-stage]').waitFor({ state: 'visible', timeout: 15_000 });
  check(
    (await page.locator('img[data-image-stage-raster]').getAttribute('src'))?.startsWith(
      'blob:'
    ) === true,
    'uploaded Image resolves from IndexedDB after reload'
  );
  await page.getByRole('button', { name: /^Regions/ }).click();
  const label = page.getByLabel('Region label').first();
  await label.fill(HOTSPOT_LABEL);
  await label.press('Tab');
  await page.keyboard.press('ControlOrMeta+z');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs[0]?.label !== HOTSPOT_LABEL
  );
  check(persisted.outputs[0].label !== HOTSPOT_LABEL, 'Undo reverses the Image Output rename');
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs[0]?.label === HOTSPOT_LABEL
  );
  check(persisted.outputs[0].label === HOTSPOT_LABEL, 'Redo restores the Image Output rename');

  console.log('→ Proving shared region actions, disconnected duplicate, and connected delete…');
  const reloadedHotspot = page.locator(`button[data-image-region-id="${outputId}"]`);
  await reloadedHotspot.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Region actions' });
  await menu.waitFor({ state: 'visible' });
  check(
    JSON.stringify(await menu.getByRole('menuitem').allTextContents()) ===
      JSON.stringify(['Edit', 'Duplicate', 'Delete']),
    'right-click opens the shared Edit, Duplicate and Delete menu in order'
  );
  await menu.getByRole('menuitem', { name: 'Duplicate' }).click();
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 2 && state.edges.length === 1
  );
  check(
    persisted.outputs[1].id !== outputId &&
      !persisted.edges.some(
        (edge: { sourceHandle?: string }) => edge.sourceHandle === persisted.outputs[1].id
      ),
    'Duplicate creates a fresh offset region without copying its Path'
  );
  await page.locator('[data-image-authoring-toolbar]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 1 && state.edges.length === 1
  );
  check(
    (await page.locator('[data-image-region-row]').count()) === 1,
    'Undo removes the selected duplicate without leaving a ghost region row'
  );

  await reloadedHotspot.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete region and Path' }).click();
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 0 && state.edges.length === 0
  );
  check(
    persisted.outputs.length === 0 && persisted.edges.length === 0,
    'keyboard menu confirms and removes both connected Output and edge'
  );
  await page.keyboard.press('ControlOrMeta+z');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 1 && state.edges.length === 1
  );
  check(
    persisted.outputs.length === 1 && persisted.edges.length === 1,
    'one Undo restores both Output and connected edge'
  );
  await page.keyboard.press('ControlOrMeta+Shift+Z');
  persisted = await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 0 && state.edges.length === 0
  );
  check(
    persisted.outputs.length === 0 && persisted.edges.length === 0,
    'Redo removes the connected region again'
  );
  await page.keyboard.press('ControlOrMeta+z');
  await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.outputs.length === 1 && state.edges.length === 1
  );

  console.log('→ Proving Player activation, disabled/hidden projection, and fallback…');
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  const playerHotspot = page.locator(`button[data-image-region-id="${outputId}"]`);
  await playerHotspot.waitFor({ state: 'visible', timeout: 15_000 });
  await playerHotspot.click();
  await page
    .getByRole('heading', { name: TARGET_TITLE, exact: true, level: 2 })
    .waitFor({ state: 'visible' });
  check(true, 'Player hotspot activates through the original Output and shared path');

  await setPersistedMutation(page, scenarioId, 'disabled');
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  const disabled = page.locator(`button[data-image-region-id="${outputId}"]`);
  await disabled.waitFor({ state: 'visible' });
  check(
    (await disabled.getAttribute('aria-disabled')) === 'true' &&
      !!(await disabled.getAttribute('aria-describedby')) &&
      (await disabled.getAttribute('disabled')) === null,
    'disabled Player hotspot stays native, focusable, described, and projected'
  );
  await disabled.dispatchEvent('click');
  check(
    (await page.getByRole('heading', { name: IMAGE_TITLE, level: 2 }).count()) === 1,
    'disabled hotspot activation is inert'
  );

  await setPersistedMutation(page, scenarioId, 'hidden');
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  check(
    (await page.locator(`button[data-image-region-id="${outputId}"]`).count()) === 0 &&
      (await page.getByRole('button', { name: HOTSPOT_LABEL }).count()) === 0,
    'hidden Output produces neither hotspot nor fallback'
  );

  await setPersistedMutation(page, scenarioId, 'enabled');
  await setPersistedMutation(page, scenarioId, 'malformed');
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  check(
    (await page.locator(`button[data-image-region-id="${outputId}"]`).count()) === 0 &&
      (await page.getByRole('button', { name: HOTSPOT_LABEL }).count()) === 1,
    'malformed geometry uses the ordinary Output fallback'
  );

  await setPersistedMutation(page, scenarioId, 'enabled');
  await setPersistedMutation(page, scenarioId, 'missing');
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  check(
    (await page.getByText('This image is unavailable on this device').count()) === 1 &&
      (await page.getByRole('button', { name: HOTSPOT_LABEL }).count()) === 1,
    'missing asset uses the ordinary Output fallback'
  );

  await openImageScene(page, scenarioId);
  await restoreImageAsset(page);
  persisted = await persistedImageState(page, scenarioId);
  check(
    persisted.outputs.length === 1 && persisted.edges.length === 1,
    'replacing a missing image preserves normalized regions and wiring'
  );

  console.log('→ Proving portrait raster geometry and 375px Player layout…');
  await openImageDetails(page);
  await page.getByLabel('Choose replacement Image Scene file').setInputFiles(PORTRAIT_FIXTURE_PATH);
  await page.locator('input[value="decorative"]').check();
  await page.getByRole('button', { name: 'Replace image' }).click();
  await page.waitForFunction(() => {
    const element = document.querySelector('[data-image-stage]');
    if (!element) return false;
    const width = Number(element.getAttribute('data-intrinsic-width'));
    const height = Number(element.getAttribute('data-intrinsic-height'));
    return height > width;
  });
  const portraitStage = await page.locator('[data-image-stage]').evaluate((element) => ({
    width: Number(element.getAttribute('data-intrinsic-width')),
    height: Number(element.getAttribute('data-intrinsic-height')),
  }));
  check(
    portraitStage.height > portraitStage.width,
    'replacement decodes and renders a genuine portrait raster'
  );
  await waitForPersistedImageState(
    page,
    scenarioId,
    (state) => state.image?.src === PORTRAIT_FIXTURE_REF
  );
  await setPersistedMutation(page, scenarioId, 'enabled');
  await page.evaluate(
    ({ id, imageTitle }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const node = scenario.nodes.find(
        (candidate: { data?: { title?: string } }) => candidate.data?.title === imageTitle
      );
      const output = (node.data.outputs ?? node.data.choices ?? [])[0];
      if (!output) throw new Error('Image Scene output not found');
      output.presentations.image.geometry = {
        kind: 'rect',
        x: 0.2,
        y: 0.15,
        width: 0.35,
        height: 0.2,
      };
      localStorage.setItem(key, JSON.stringify(scenario));
    },
    { id: scenarioId, imageTitle: IMAGE_TITLE }
  );
  await page.setViewportSize({ width: 375, height: 812 });
  await openPlayerAtImage(page, scenarioId, imageNodeId);
  await page
    .locator(`button[data-image-region-id="${outputId}"]`)
    .waitFor({ state: 'visible', timeout: 15_000 });
  const mobile = await page.evaluate(() => {
    const image = document.querySelector<HTMLImageElement>('img[data-image-stage-raster]');
    const stage = document.querySelector<HTMLElement>('[data-image-stage]');
    const buttons = [...document.querySelectorAll<HTMLElement>('button[data-image-region-id]')];
    return {
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      imageRight: image?.getBoundingClientRect().right ?? 0,
      stageRight: stage?.getBoundingClientRect().right ?? 0,
      hotspotCount: buttons.length,
    };
  });
  check(mobile.innerWidth === 375, 'Player runs at a 375px viewport');
  check(
    mobile.scrollWidth <= mobile.innerWidth &&
      mobile.imageRight <= mobile.innerWidth + 1 &&
      mobile.stageRight <= mobile.innerWidth + 1,
    '375px Image Player has no horizontal overflow'
  );
  check(mobile.hotspotCount === 1, '375px Player preserves Image hotspot projection');

  check(remoteHttpRequests(requests).length === 0, 'Image smoke makes no remote HTTP requests');
  check(consoleErrors.length === 0, 'no browser console or page errors');
  check(failedResources.length === 0, 'no unexpected failed resources');

  console.log('\n✓ Image authoring smoke passed.');
} finally {
  await context.close();
  await browser.close();
  harness.stop();
}
