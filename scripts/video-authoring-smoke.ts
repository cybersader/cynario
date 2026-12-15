#!/usr/bin/env bun
/**
 * Focused Video Mode smoke — the ordinary Builder Test Harness uses a local,
 * same-origin HTML5 clip. Remote YouTube support runs only in a separate,
 * deterministic IFrame-API stub phase.
 *
 * Covers fitted authoring, immediate local playback, hotspot timing, the region route
 * to Image, 375px Player rendering, real upload/reload persistence, and remote
 * consent plus mutually exclusive Player input layers.
 *
 *   bun scripts/video-authoring-smoke.ts
 *   bun scripts/video-authoring-smoke.ts --url http://127.0.0.1:4342
 */
import { chromium, type Locator, type Page } from 'playwright';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { isIgnoredConsole, isIgnoredResource } from '../src/lib/testing/desktopSmoke.ts';
import { createMarkupBakeoffScenario } from '../src/lib/sampleScenario.ts';
import { DEFAULT_MEDIA_CHROME_ALLOWANCE_PX } from '../src/lib/presentation/availableSpace.ts';
import type { Scenario } from '../src/types/scenario.ts';
import {
  authoredFitProblems,
  describeZoomMechanism,
  geometryProblems,
  independenceProblems,
  installBoundedPaneHost,
  captureProofStorage,
  compactPaneScenario,
  restoreProofStorage,
  waitForBoundedPaneReady,
  paneFixtureProblems,
  paneControlContainmentProblems,
  paneControlReachabilityProblems,
  paneCapProblems,
  paneResizeProblems,
  paneScrollProblems,
  pointerContextProblems,
  previewAperture,
  previewScrollGeometryProblems,
  previewScrollTargets,
  previewReachabilityProblems,
  scrollPreviewUntilSettled,
  type PreviewScrollStep,
  readPresentationGeometry,
  sampleUntilSettled,
  scrollBoundedPaneHost,
  scrollWindowUntilSettled,
  settlingProblems,
  unauthoredDefaultProblems,
  type PresentationGeometry,
} from '../src/lib/testing/lmsPresentationProof.ts';

const VIDEO_TITLE = 'A6: Video Mode: Local clip';
const IMAGE_TITLE = 'A7: Image Mode';
const HOTSPOT_LABEL = 'Continue to Image';
const CONTINUE_LABEL = 'Continue → (to Custom)';
const LOCAL_VIDEO_SRC = '/test-assets/video-mode-smoke.webm';
const YOUTUBE_VIDEO_SRC = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

const port = Number(flag('port') ?? 4343);
const externalUrl = flag('url');
const keepServer = args.includes('--keep-server');
const harness = createDevServerHarness({ port, externalUrl, keepServer });
const baseUrl = harness.baseUrl;
const localFixturePath = path.resolve('public/test-assets/video-mode-smoke.webm');
const localFixtureRef = `asset:sha256-${createHash('sha256')
  .update(readFileSync(localFixturePath))
  .digest('hex')}`;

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

function isProviderRequest(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return (
      host === 'youtu.be' ||
      host.endsWith('.youtube.com') ||
      host === 'youtube.com' ||
      host.endsWith('.youtube-nocookie.com') ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.googlevideo.com') ||
      host === 'googlevideo.com'
    );
  } catch {
    return false;
  }
}

async function installDeterministicYouTubeApi(page: Page, onRequest: () => void): Promise<void> {
  await page.route('https://www.youtube.com/iframe_api', async (route) => {
    onRequest();
    await route.fulfill({
      contentType: 'application/javascript',
      body: `window.YT={Player:class{constructor(el,opts){this.time=0;this.state=2;this.opts=opts;this.iframe=document.createElement('iframe');this.iframe.title='YouTube video player';el.replaceWith(this.iframe);setTimeout(()=>opts.events?.onReady?.({target:this}),0)}notify(){this.opts.events?.onStateChange?.({data:this.state,target:this})}getCurrentTime(){return this.time}getDuration(){return 213}getPlayerState(){return this.state}seekTo(t){this.time=t;this.notify()}pauseVideo(){this.state=2;this.notify()}playVideo(){this.state=1;this.notify()}destroy(){this.iframe?.remove()}}};window.onYouTubeIframeAPIReady?.();`,
    });
  });
}

async function setPersistedVideoSource(
  page: Page,
  src: string | null,
  regionWindow?: { start: number; end: number }
): Promise<void> {
  const scenarioId = new URL(page.url()).searchParams.get('id');
  await page.evaluate(
    ({ id, src, regionWindow, videoTitle, hotspotLabel }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      if (!scene) throw new Error('Video harness Scene not found');
      scene.data.video = src ? { ...(scene.data.video ?? {}), src } : undefined;
      if (regionWindow) {
        const output = (scene.data.outputs ?? scene.data.choices ?? []).find(
          (candidate: { type?: string; label?: string }) =>
            candidate.type === 'area' && candidate.label === hotspotLabel
        );
        if (!output?.presentations?.video) throw new Error('Harness video region not found');
        output.presentations.video = { ...output.presentations.video, ...regionWindow };
      }
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
    },
    { id: scenarioId, src, regionWindow, videoTitle: VIDEO_TITLE, hotspotLabel: HOTSPOT_LABEL }
  );
}

async function getPersistedVideoScene(page: Page): Promise<{ sceneId: string; hotspotId: string }> {
  const scenarioId = new URL(page.url()).searchParams.get('id');
  return page.evaluate(
    ({ id, videoTitle, hotspotLabel }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      const hotspot = (scene?.data?.outputs ?? scene?.data?.choices ?? []).find(
        (output: { type?: string; label?: string }) =>
          output.type === 'area' && output.label === hotspotLabel
      );
      if (!scene?.id || !hotspot?.id) throw new Error('Video harness Scene or hotspot not found');
      return { sceneId: scene.id, hotspotId: hotspot.id };
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE, hotspotLabel: HOTSPOT_LABEL }
  );
}

async function getVideoActionState(
  page: Page,
  scenarioId: string
): Promise<{ outputIds: string[]; edgeHandles: string[] }> {
  return page.evaluate(
    ({ id, videoTitle }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      return {
        outputIds: (scene?.data?.outputs ?? scene?.data?.choices ?? []).map(
          (output: { id: string }) => output.id
        ),
        edgeHandles: (scenario?.edges ?? [])
          .filter((edge: { source?: string }) => edge.source === scene?.id)
          .map((edge: { sourceHandle?: string }) => edge.sourceHandle ?? ''),
      };
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE }
  );
}

async function waitForVideoActionState(
  page: Page,
  scenarioId: string,
  expected: { outputs: number; edges: number; includes?: string; excludes?: string }
): Promise<{ outputIds: string[]; edgeHandles: string[] }> {
  await page.waitForFunction(
    ({ id, videoTitle, expected }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      const outputIds = (scene?.data?.outputs ?? scene?.data?.choices ?? []).map(
        (output: { id: string }) => output.id
      );
      const edgeHandles = (scenario?.edges ?? [])
        .filter((edge: { source?: string }) => edge.source === scene?.id)
        .map((edge: { sourceHandle?: string }) => edge.sourceHandle ?? '');
      return (
        outputIds.length === expected.outputs &&
        edgeHandles.length === expected.edges &&
        (!expected.includes || outputIds.includes(expected.includes)) &&
        (!expected.excludes || !outputIds.includes(expected.excludes))
      );
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE, expected }
  );
  return getVideoActionState(page, scenarioId);
}

async function openVideoScene(page: Page, scenarioId: string): Promise<void> {
  await page.goto(`${baseUrl}/builder?id=${encodeURIComponent(scenarioId)}`, {
    waitUntil: 'networkidle',
    timeout: 45_000,
  });
  try {
    await page.getByRole('button', { name: 'Skip and explore' }).click({ timeout: 2000 });
  } catch {
    // The tour was not showing.
  }
  if ((await page.getByLabel('Scene name').count()) === 0) {
    const node = page.locator('.svelte-flow__node').getByText(VIDEO_TITLE, { exact: true });
    await node.waitFor({ state: 'visible', timeout: 15_000 });
    await node.dblclick();
  }
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 15_000 });
}

async function reopenVideoScene(page: Page): Promise<void> {
  await page.reload({ waitUntil: 'networkidle' });
  if ((await page.getByLabel('Scene name').count()) === 0) {
    const node = page.locator('.svelte-flow__node').getByText(VIDEO_TITLE, { exact: true });
    await node.waitFor({ state: 'visible', timeout: 15_000 });
    await node.dblclick();
  }
  await page.getByLabel('Scene name').waitFor({ state: 'visible', timeout: 15_000 });
}

async function openPlayerAtVideo(page: Page, scenarioId: string, sceneId: string): Promise<void> {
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
      const params = new URLSearchParams({
        launch: '1',
        id: boundScenarioId,
        origin: 'builder',
        testTicket: nonce,
      });
      return `/player?${params.toString()}`;
    },
    { boundScenarioId: scenarioId, startNodeId: sceneId }
  );
  await page.goto(`${baseUrl}${playerPath}`, { waitUntil: 'networkidle', timeout: 45_000 });
  await page.getByRole('heading', { name: VIDEO_TITLE, exact: true, level: 2 }).waitFor({
    state: 'visible',
    timeout: 15_000,
  });
}

async function waitForLocalVideo(page: Page): Promise<Locator> {
  const video = page.locator('video').first();
  await video.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(() => {
    const candidate = document.querySelector<HTMLVideoElement>('video');
    return !!candidate && Number.isFinite(candidate.duration) && candidate.duration > 3.9;
  });
  return video;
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
  throw new Error('Video stage did not settle before pointer input');
}

// ── LMS presentation fitting proof (`lms-fit:*` cases) ──────────────────────
//
// Real geometry, measured by the engine, in the frame shapes an LMS actually
// hands an activity. Every failure writes a full-page screenshot next to the
// other smoke artifacts so a CI failure is diagnosable without a rerun.

const lmsProofDir = path.resolve('.video-smoke-proof');

async function lmsCheck(page: Page, caseName: string, problems: string[]): Promise<void> {
  if (problems.length === 0) {
    check(true, `lms-fit:${caseName}`);
    return;
  }
  await mkdir(lmsProofDir, { recursive: true });
  const shot = path.join(lmsProofDir, `lms-fit-${caseName}.png`);
  await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
  throw new Error(
    `lms-fit:${caseName} failed (screenshot: ${shot})\n  - ${problems.join('\n  - ')}`
  );
}

/** Write a scenario-level and/or Scene-level media presentation and reload the Player. */
async function applyMediaPresentation(
  page: Page,
  scenarioId: string,
  sceneId: string,
  value: {
    scenario?: { height?: string; fit?: string } | null;
    scene?: { height?: string; fit?: string } | null;
  }
): Promise<void> {
  await page.evaluate(
    ({ id, node, settings }) => {
      const key = `cynario_scenario_${id}`;
      const scenario = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (!scenario) throw new Error('scenario missing while applying a media presentation');
      scenario.settings = scenario.settings ?? {};
      scenario.settings.presentation = scenario.settings.presentation ?? {};
      if (settings.scenario === null) delete scenario.settings.presentation.media;
      else if (settings.scenario)
        scenario.settings.presentation.media = { v: 1, ...settings.scenario };
      const scene = scenario.nodes?.find((candidate: { id?: string }) => candidate.id === node);
      if (!scene) throw new Error('Scene missing while applying a media presentation');
      scene.data.presentation = scene.data.presentation ?? {};
      if (settings.scene === null) delete scene.data.presentation.media;
      else if (settings.scene) scene.data.presentation.media = { v: 1, ...settings.scene };
      scenario.meta.modified = new Date().toISOString();
      localStorage.setItem(key, JSON.stringify(scenario));
    },
    { id: scenarioId, node: sceneId, settings: value }
  );
}

async function measureAfterSettle(
  page: Page,
  label: string,
  options: { paneSelector?: string } = {}
): Promise<{ last: PresentationGeometry; samples: PresentationGeometry[] }> {
  const samples = await sampleUntilSettled(page, label, 4, options);
  return { last: samples[samples.length - 1], samples };
}

async function waitForFreshRegionControl(
  page: Page,
  outputId: string,
  persistedStart: number
): Promise<Locator> {
  const control = page.locator(`button[data-region-id="${outputId}"]`);
  try {
    await control.waitFor({ state: 'visible', timeout: 5_000 });
    return control;
  } catch {
    const diagnostic = await page.evaluate((id) => {
      const video = document.querySelector<HTMLVideoElement>('video');
      return {
        currentTime: video?.currentTime ?? null,
        paused: video?.paused ?? null,
        authoringTool:
          document.querySelector<HTMLElement>('[data-video-draw-overlay]')?.dataset.authoringTool ??
          null,
        controlPresent: !!document.querySelector(`button[data-region-id="${id}"]`),
        renderedRegionIds: Array.from(
          document.querySelectorAll<HTMLElement>('button[data-region-id]')
        ).map((element) => element.dataset.regionId),
      };
    }, outputId);
    throw new Error(
      `Fresh Video region control did not render after persistence (${JSON.stringify({ outputId, persistedStart, ...diagnostic })})`
    );
  }
}

await harness.start();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
const consoleErrors: string[] = [];
const failedResources: string[] = [];
const providerRequests: string[] = [];
const localVideoResponses: number[] = [];

page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().startsWith('Failed to load resource:')) {
    const text = message.text();
    if (!isIgnoredConsole(text)) consoleErrors.push(text);
  }
});
page.on('pageerror', (error) => consoleErrors.push(error.message));
page.on('request', (request) => {
  if (isProviderRequest(request.url())) providerRequests.push(request.url());
});
page.on('response', (response) => {
  if (new URL(response.url()).pathname === LOCAL_VIDEO_SRC)
    localVideoResponses.push(response.status());
  if (response.status() >= 400 && !isIgnoredResource(response.url())) {
    failedResources.push(`${response.status()} ${response.url()}`);
  }
});

try {
  let youtubeApiRequests = 0;
  await installDeterministicYouTubeApi(page, () => youtubeApiRequests++);

  console.log('→ Loading the ordinary local Video Mode harness Scene…');
  const scenarioId = await seedHarness(page);
  await openVideoScene(page, scenarioId);

  const panelStateBefore = await page.evaluate(() => ({
    inspector: localStorage.getItem('cynario_panel_inspector'),
    preview: localStorage.getItem('cynario_panel_preview'),
  }));

  const scrollport = page.locator('[data-video-preview-scrollport]');
  const regionsScrollport = page.locator('[data-regions-scrollport="video"]');
  const stage = scrollport.locator('[data-video-authoring-stage]');
  const authoringSurface = scrollport.locator('[data-video-authoring-surface]');
  await stage.waitFor({ state: 'visible' });
  check(
    (await authoringSurface.getAttribute('data-video-stage-size')) === 'fit',
    'local stage starts fitted'
  );
  check(
    (await page.locator('[data-video-load-preference]').count()) === 0 &&
      (await page.getByRole('button', { name: 'Load video' }).count()) === 0,
    'ordinary local harness shows no remote-provider prompt'
  );
  check(providerRequests.length === 0, 'ordinary local harness makes zero provider requests');
  check(youtubeApiRequests === 0, 'ordinary local harness never requests the YouTube API');

  const toolbar = scrollport.locator('[data-video-authoring-toolbar]');
  await toolbar.waitFor({ state: 'visible', timeout: 15_000 });
  await authoringSurface.scrollIntoViewIfNeeded();
  await waitForStableBox(stage);

  const initial = await page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return {
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      };
    };
    const preview = document.querySelector<HTMLElement>('[data-video-preview-scrollport]')!;
    const regions = document.querySelector<HTMLElement>('[data-regions-scrollport="video"]')!;
    return {
      preview: box('[data-video-preview-scrollport]'),
      stage: box('[data-video-authoring-stage]'),
      toolbar: box('[data-video-authoring-toolbar]'),
      previewClientHeight: preview.clientHeight,
      stageInlineStyle: document
        .querySelector<HTMLElement>('[data-video-authoring-stage]')
        ?.getAttribute('style'),
      surfaceInlineStyle: document
        .querySelector<HTMLElement>('[data-video-authoring-surface]')
        ?.getAttribute('style'),
      previewContentWidth:
        document.querySelector<HTMLElement>('[data-preview-content]')?.clientWidth,
      resizeObserverAvailable: typeof ResizeObserver !== 'undefined',
      previewOverscroll: getComputedStyle(preview).overscrollBehaviorY,
      regionsOverscroll: getComputedStyle(regions).overscrollBehaviorY,
      documentScrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
    };
  });

  check(
    initial.stage.top >= initial.preview.top - 1,
    `fitted stage starts inside the Preview viewport (${JSON.stringify({ preview: initial.preview, previewClientHeight: initial.previewClientHeight, stage: initial.stage, stageInlineStyle: initial.stageInlineStyle, surfaceInlineStyle: initial.surfaceInlineStyle, previewContentWidth: initial.previewContentWidth, resizeObserverAvailable: initial.resizeObserverAvailable })})`
  );
  check(
    initial.stage.bottom <= initial.preview.bottom + 1,
    `fitted stage is fully visible (${JSON.stringify({ preview: initial.preview, previewClientHeight: initial.previewClientHeight, stage: initial.stage, stageInlineStyle: initial.stageInlineStyle, surfaceInlineStyle: initial.surfaceInlineStyle, previewContentWidth: initial.previewContentWidth, resizeObserverAvailable: initial.resizeObserverAvailable })})`
  );
  check(
    initial.toolbar.top >= initial.preview.top - 1 &&
      initial.toolbar.bottom <= initial.preview.bottom + 1,
    `Browse/Draw toolbar is visible with the stage (${JSON.stringify({ preview: initial.preview, toolbar: initial.toolbar })})`
  );
  check(initial.stage.width <= 960, 'fitted stage respects its width cap');
  check(initial.previewOverscroll === 'contain', 'Preview scrolling is contained');
  check(initial.regionsOverscroll === 'contain', 'Regions scrolling is independently contained');
  check(
    initial.documentScrollHeight === initial.innerHeight && initial.scrollY === 0,
    'Video authoring does not scroll the document shell'
  );

  // Expand is the escape hatch from a CRAMPED stage, so it only appears when the
  // fitted stage is actually constrained. Under the shipped centre-stage
  // topology for Video (owner decision 2026-08-15) the fit already uses the
  // available width, and a control that cannot act is not rendered. Assert
  // whichever contract applies, rather than assuming the rail-era one.
  const fitBefore = await stage.boundingBox();
  const expandToggle = page.getByRole('button', { name: 'Expand video stage' });
  const expandOffered = (await expandToggle.count()) > 0;

  if (expandOffered) {
    await expandToggle.click();
    await page.waitForTimeout(150);
    const expanded = await stage.boundingBox();
    check(
      !!fitBefore &&
        !!expanded &&
        expanded.width > fitBefore.width &&
        expanded.height > fitBefore.height,
      'Expand grows the Video stage'
    );
    await page.getByRole('button', { name: 'Fit video stage' }).click();
  } else {
    // No toggle ⇒ the stage must already be using the width it has; a hidden
    // toggle over a cramped stage would be a real regression.
    check(
      !!fitBefore && fitBefore.width >= Math.min(initial.previewContentWidth - 4, 960),
      `Expand is hidden only when the fitted stage already fills the available width (${JSON.stringify(
        { fitBefore, previewContentWidth: initial.previewContentWidth }
      )})`
    );
  }
  await page.waitForTimeout(300);
  const fitAfter = await stage.boundingBox();
  check(
    !!fitBefore &&
      !!fitAfter &&
      Math.abs(fitAfter.width - fitBefore.width) < 1 &&
      Math.abs(fitAfter.height - fitBefore.height) < 1,
    'Fit restores the original stage size'
  );

  const localVideo = await waitForLocalVideo(page);
  check(
    localVideoResponses.some((status) => status >= 200 && status < 300),
    'same-origin clip responds successfully'
  );
  check(
    (await localVideo.evaluate((video) => new URL(video.currentSrc).pathname)) === LOCAL_VIDEO_SRC,
    'ordinary harness resolves the bundled same-origin clip'
  );
  check(
    (await localVideo.evaluate((video) => video.paused)) === true,
    'same-origin video loads without autoplay'
  );
  const playbackStart = await localVideo.evaluate(async (video) => {
    video.muted = true;
    const start = video.currentTime;
    await video.play();
    return start;
  });
  await page.waitForFunction(
    ({ start }) => {
      const video = document.querySelector<HTMLVideoElement>('video');
      return !!video && !video.paused && video.currentTime > start + 0.1;
    },
    { start: playbackStart }
  );
  await localVideo.evaluate((video) => video.pause());
  check(true, 'same-origin HTML5 playback starts immediately');

  const { hotspotId } = await getPersistedVideoScene(page);
  const timedRegion = page.locator(`button[data-region-id="${hotspotId}"]`);
  await localVideo.evaluate((video) => {
    video.currentTime = 0.5;
    video.dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(20);
  check((await timedRegion.count()) === 0, 'hotspot stays hidden before 1 second');

  await localVideo.evaluate((video) => {
    video.currentTime = 1.2;
    video.dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(20);
  check((await timedRegion.count()) === 1, 'hotspot appears inside its 1–3 second window');

  const regionTag = timedRegion;
  await regionTag.click();
  check(
    (await regionTag.getAttribute('aria-pressed')) === 'true',
    'region control selects its region'
  );
  await page.getByText('Player preview', { exact: true }).click();
  check(
    (await regionTag.getAttribute('aria-pressed')) === 'false',
    'click-away clears region selection'
  );

  await regionTag.click();
  await localVideo.click({ position: { x: 10, y: 10 } });
  await localVideo.evaluate((video) => video.pause());
  await page.waitForTimeout(50);
  const regionTagCountAfterVideoInput = await regionTag.count();
  check(
    regionTagCountAfterVideoInput === 0 ||
      (await regionTag.getAttribute('aria-pressed', { timeout: 500 })) === 'false',
    'HTML5 video input clears region selection'
  );

  const drawStateBefore = await getVideoActionState(page, scenarioId);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const fullDrawBox = await waitForStableBox(stage);
  const visibleDrawBox = await stage.boundingBox();
  check(
    visibleDrawBox && fullDrawBox.width > 0 && fullDrawBox.height > 0,
    'fitted draw stage has measurable geometry'
  );
  const drawStart = {
    x: visibleDrawBox.x + visibleDrawBox.width * 0.1,
    y: visibleDrawBox.y + visibleDrawBox.height * 0.1,
  };
  const drawEnd = {
    x: visibleDrawBox.x + visibleDrawBox.width * 0.3,
    y: visibleDrawBox.y + visibleDrawBox.height * 0.3,
  };
  const expectedDraw = {
    x: (drawStart.x - fullDrawBox.x) / fullDrawBox.width,
    y: (drawStart.y - fullDrawBox.y) / fullDrawBox.height,
    width: (drawEnd.x - drawStart.x) / fullDrawBox.width,
    height: (drawEnd.y - drawStart.y) / fullDrawBox.height,
  };
  const drawHit = await page.evaluate(({ x, y }) => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    return {
      overlay: !!element?.closest('[data-video-draw-overlay]'),
      tag: element?.tagName ?? null,
      classes: element?.className ?? null,
      text: element?.textContent?.trim().slice(0, 80) ?? null,
    };
  }, drawStart);
  check(
    drawHit.overlay,
    `the visible draw start point reaches the Video drawing overlay (${JSON.stringify({ drawHit, fullDrawBox, visibleDrawBox })})`
  );
  await page.mouse.move(drawStart.x, drawStart.y);
  await page.mouse.down();
  await page.mouse.move(drawEnd.x, drawEnd.y, { steps: 4 });
  await page.mouse.up();
  await waitForVideoActionState(page, scenarioId, {
    outputs: drawStateBefore.outputIds.length + 1,
    edges: drawStateBefore.edgeHandles.length,
  });
  check(true, 'drawing on the fitted stage creates one region');

  const drawnRegion = await page.evaluate(
    ({ id, videoTitle, hotspotLabel }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      const created = (scene?.data?.outputs ?? scene?.data?.choices ?? []).find(
        (output: { type: string; label?: string }) =>
          output.type === 'area' && output.label !== hotspotLabel
      );
      return created?.presentations?.video?.geometry ?? null;
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE, hotspotLabel: HOTSPOT_LABEL }
  );
  check(
    drawnRegion?.kind === 'rect' &&
      Math.abs(drawnRegion.x - expectedDraw.x) < 0.01 &&
      Math.abs(drawnRegion.y - expectedDraw.y) < 0.01 &&
      Math.abs(drawnRegion.width - expectedDraw.width) < 0.01 &&
      Math.abs(drawnRegion.height - expectedDraw.height) < 0.01,
    `drawn region remains canonical normalized geometry (${JSON.stringify(drawnRegion)})`
  );

  // Pin the playhead to the exact half-tenth that exposed the hosted race:
  // nearest-tenth creation used to persist 1.3 while the paused stage stayed at
  // 1.25, so the correctly live-filtered control could never render.
  const polygonCreationTime = 1.25;
  const actualPolygonCreationTime = await localVideo.evaluate((video, seconds) => {
    video.currentTime = seconds;
    video.pause();
    video.dispatchEvent(new Event('timeupdate'));
    return video.currentTime;
  }, polygonCreationTime);
  check(
    Math.abs(actualPolygonCreationTime - polygonCreationTime) < 0.001,
    'Video polygon gate controls the paused creation playhead at the round-up boundary'
  );

  console.log('→ Creating Video click polygons, editing vertices, and drawing a lasso…');
  const spatialBaseline = await getVideoActionState(page, scenarioId);
  const drawOverlay = page.locator('[data-video-draw-overlay]');
  await page.getByRole('button', { name: 'Polygon', exact: true }).click();
  check(
    (await drawOverlay.getAttribute('data-authoring-tool')) === 'polygon',
    'Polygon arms the Video authoring canvas'
  );
  const clickVideoPolygonPoint = async (x: number, y: number, count: number) => {
    const box = await drawOverlay.boundingBox();
    if (!box) throw new Error('Video polygon authoring canvas lost its measurable bounds');
    const clientX = box.x + box.width * x;
    const clientY = box.y + box.height * y;
    const target = await page.evaluate(
      ({ pointX, pointY }) => {
        const element = document.elementFromPoint(pointX, pointY) as HTMLElement | null;
        return {
          inOverlay: !!element?.closest('[data-video-draw-overlay]'),
          draftControl: !!element?.closest('[data-spatial-draft-control]'),
        };
      },
      { pointX: clientX, pointY: clientY }
    );
    check(
      target.inOverlay && !target.draftControl,
      `Video polygon point ${count} reaches the authoring canvas (${JSON.stringify(target)})`
    );
    await page.mouse.click(clientX, clientY);
    await page.waitForFunction(
      (expected) =>
        document
          .querySelector('[data-video-draw-overlay] [data-polygon-draft-controls]')
          ?.textContent?.includes(`${expected}/64 points`) === true,
      count
    );
  };
  await clickVideoPolygonPoint(0.15, 0.2, 1);
  await clickVideoPolygonPoint(0.75, 0.22, 2);
  await clickVideoPolygonPoint(0.42, 0.45, 3);
  await page.getByRole('button', { name: 'Finish polygon', exact: true }).click();
  const polygonState = await waitForVideoActionState(page, scenarioId, {
    outputs: spatialBaseline.outputIds.length + 1,
    edges: spatialBaseline.edgeHandles.length,
  });
  const polygonId = polygonState.outputIds.find((id) => !spatialBaseline.outputIds.includes(id));
  if (!polygonId) throw new Error('Video point polygon id was not persisted');
  const polygonRegion = await page.evaluate(
    ({ id, videoTitle, outputId }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      return (scene?.data?.outputs ?? []).find((output: { id?: string }) => output.id === outputId)
        ?.presentations?.video;
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE, outputId: polygonId }
  );
  check(
    polygonRegion?.geometry?.kind === 'polygon' && polygonRegion.geometry.points.length === 3,
    'Video click-point Polygon persists canonical object points'
  );
  check(
    polygonRegion.start === 1.2 && polygonRegion.start <= actualPolygonCreationTime,
    `fresh Video Polygon starts no later than its paused creation playhead (${JSON.stringify({ currentTime: actualPolygonCreationTime, start: polygonRegion.start })})`
  );
  const polygonTag = await waitForFreshRegionControl(page, polygonId, polygonRegion.start);
  check(
    (await drawOverlay.getAttribute('data-authoring-tool')) === 'browse' &&
      (await polygonTag.getAttribute('aria-pressed')) === 'true',
    'finished Video Polygon returns to Browse and selects the fresh region'
  );
  const originalPolygonX = polygonRegion.geometry.points[0].x;
  await page.locator('[data-spatial-vertex-index="0"]').press('Shift+ArrowRight');
  await page.waitForFunction(
    ({ id, videoTitle, outputId, expectedX }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      const output = (scene?.data?.outputs ?? []).find(
        (candidate: { id?: string }) => candidate.id === outputId
      );
      return Math.abs(output?.presentations?.video?.geometry?.points?.[0]?.x - expectedX) < 0.0001;
    },
    {
      id: scenarioId,
      videoTitle: VIDEO_TITLE,
      outputId: polygonId,
      expectedX: originalPolygonX + 0.01,
    }
  );
  check(true, 'shared Video stage vertex handle persists a keyboard nudge');
  await polygonTag.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await waitForVideoActionState(page, scenarioId, {
    outputs: spatialBaseline.outputIds.length,
    edges: spatialBaseline.edgeHandles.length,
    excludes: polygonId,
  });

  await page.getByRole('button', { name: 'Lasso', exact: true }).click();
  const lassoBox = await drawOverlay.boundingBox();
  if (!lassoBox) throw new Error('Video lasso canvas lost its measurable bounds');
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
  const lassoState = await waitForVideoActionState(page, scenarioId, {
    outputs: spatialBaseline.outputIds.length + 1,
    edges: spatialBaseline.edgeHandles.length,
  });
  const lassoId = lassoState.outputIds.find((id) => !spatialBaseline.outputIds.includes(id));
  if (!lassoId) throw new Error('Video lasso polygon id was not persisted');
  const lassoGeometry = await page.evaluate(
    ({ id, videoTitle, outputId }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      return (scene?.data?.outputs ?? []).find((output: { id?: string }) => output.id === outputId)
        ?.presentations?.video?.geometry;
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE, outputId: lassoId }
  );
  check(
    lassoGeometry?.kind === 'polygon' && lassoGeometry.points.length <= 64,
    'Video Lasso simplifies to canonical polygon geometry capped at 64 points'
  );
  await page.locator(`button[data-region-id="${lassoId}"]`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await waitForVideoActionState(page, scenarioId, {
    outputs: spatialBaseline.outputIds.length,
    edges: spatialBaseline.edgeHandles.length,
    excludes: lassoId,
  });

  await localVideo.evaluate((video) => {
    video.currentTime = 1.2;
    video.dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(20);
  await timedRegion.dispatchEvent('click');
  const regionLabel = page.getByLabel('Region label').first();
  await regionLabel.fill(`${HOTSPOT_LABEL} updated`);
  await page.waitForTimeout(50);
  check(
    Math.abs((await localVideo.evaluate((video) => video.currentTime)) - 1.2) < 0.05,
    'ordinary region edits do not reset the media playhead'
  );
  await regionLabel.fill(HOTSPOT_LABEL);
  await regionLabel.press('Tab');
  await page.waitForTimeout(50);

  console.log('→ Proving shared Video region actions and canonical connected delete…');
  await localVideo.evaluate((video) => {
    video.currentTime = 1.2;
    video.dispatchEvent(new Event('timeupdate'));
  });
  await timedRegion.waitFor({ state: 'visible', timeout: 15_000 });
  const actionBaseline = await getVideoActionState(page, scenarioId);
  await timedRegion.click({ button: 'right' });
  const regionMenu = page.getByRole('menu', { name: 'Region actions' });
  await regionMenu.waitFor({ state: 'visible' });
  const menuItems = await regionMenu.getByRole('menuitem').allTextContents();
  check(
    JSON.stringify(menuItems) === JSON.stringify(['Edit', 'Duplicate', 'Delete']),
    `Video right-click opens the shared Edit, Duplicate and Delete menu (${JSON.stringify(menuItems)})`
  );
  await regionMenu.getByRole('menuitem', { name: 'Duplicate' }).click();
  const duplicatedState = await waitForVideoActionState(page, scenarioId, {
    outputs: actionBaseline.outputIds.length + 1,
    edges: actionBaseline.edgeHandles.length,
  });
  const duplicateId = duplicatedState.outputIds.find(
    (id) => !actionBaseline.outputIds.includes(id)
  );
  check(
    !!duplicateId && !duplicatedState.edgeHandles.includes(duplicateId),
    'Video Duplicate creates a fresh region without copying its Path'
  );
  await page.locator('[data-video-authoring-toolbar]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await waitForVideoActionState(page, scenarioId, {
    outputs: actionBaseline.outputIds.length,
    edges: actionBaseline.edgeHandles.length,
    excludes: duplicateId,
  });
  check(true, 'Undo removes the selected Video duplicate without a ghost Output');

  await timedRegion.focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete region and Path' }).click();
  const deletedState = await waitForVideoActionState(page, scenarioId, {
    outputs: actionBaseline.outputIds.length - 1,
    edges: actionBaseline.edgeHandles.length - 1,
    excludes: hotspotId,
  });
  check(
    !deletedState.outputIds.includes(hotspotId) && !deletedState.edgeHandles.includes(hotspotId),
    'canonical Video deletion removes the connected Output and edge'
  );
  await page.locator('[data-video-authoring-toolbar]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await waitForVideoActionState(page, scenarioId, {
    outputs: actionBaseline.outputIds.length,
    edges: actionBaseline.edgeHandles.length,
    includes: hotspotId,
  });
  check(true, 'one Undo restores the Video region and its connected edge');
  check(
    Math.abs((await localVideo.evaluate((video) => video.currentTime)) - 1.2) < 0.05,
    'shared Video region actions do not reset the media playhead'
  );

  await localVideo.evaluate((video) => {
    video.currentTime = 3.2;
    video.dispatchEvent(new Event('timeupdate'));
  });
  await page.waitForTimeout(20);
  // The A4 fixture is now a pure Video Scene whose single region is OPEN-ended:
  // with no button path beside the stage, a closed window would strand the reader
  // once it passed (owner, 2026-08-17). So the truth here inverts — an open window
  // stays live past any given second. The CLOSED-window case moved to
  // VideoScene.playback.test.ts, where the window is set directly rather than
  // depending on demo content.
  check(
    (await timedRegion.count()) === 1,
    'an OPEN window keeps its hotspot live past any given second'
  );

  const localTimeline = page.locator('[data-video-region-timeline]');
  const timeBeforeBlankClick = await localVideo.evaluate((video) => video.currentTime);
  await localTimeline.dispatchEvent('click');
  const timeAfterBlankClick = await localVideo.evaluate((video) => video.currentTime);
  check(
    Math.abs(timeAfterBlankClick - timeBeforeBlankClick) < 0.01,
    'blank timeline space does not scrub playback'
  );

  await localTimeline
    .locator('[aria-label^="Select region"], [role="slider"][aria-label^="Move region"]')
    .first()
    .dispatchEvent('click');
  await page.waitForTimeout(20);
  const timeAfterBarClick = await localVideo.evaluate((video) => video.currentTime);
  check(
    Math.abs(timeAfterBarClick - 1) < 0.05,
    `region bar seeks precisely to its start (${timeAfterBarClick.toFixed(3)}s)`
  );
  check(
    (await timedRegion.count()) === 1,
    'bar activation makes the selected live hotspot visible'
  );
  check(
    (await localVideo.evaluate((video) => video.paused)) === true,
    'region bar seek does not autoplay'
  );

  const panelStateAfter = await page.evaluate(() => ({
    inspector: localStorage.getItem('cynario_panel_inspector'),
    preview: localStorage.getItem('cynario_panel_preview'),
  }));
  check(
    JSON.stringify(panelStateAfter) === JSON.stringify(panelStateBefore),
    'Video controls do not mutate persisted panel geometry'
  );

  console.log('→ Proving uploaded video recovery, persistence, and blob resolution…');
  await setPersistedVideoSource(page, localFixtureRef);
  await reopenVideoScene(page);
  const missingAssetMessage = page.getByText("This video isn't available on this device");
  await missingAssetMessage.waitFor({ state: 'visible', timeout: 15_000 });
  check(
    (await missingAssetMessage.count()) === 1,
    'missing local asset shows its recovery surface'
  );
  const uploadInput = page.locator('input[type="file"][accept="video/*"]');
  await uploadInput.setInputFiles(localFixturePath);
  await page.locator('video').waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video');
    return !!video && video.currentSrc.startsWith('blob:') && video.duration > 3.9;
  });
  await page.waitForTimeout(1000);

  const uploadedRef = await page.evaluate(
    ({ id, videoTitle }) => {
      const scenario = JSON.parse(localStorage.getItem(`cynario_scenario_${id}`) ?? 'null');
      const scene = scenario?.nodes?.find(
        (node: { data?: { title?: string } }) => node.data?.title === videoTitle
      );
      return scene?.data?.video?.src ?? null;
    },
    { id: scenarioId, videoTitle: VIDEO_TITLE }
  );
  check(
    uploadedRef === localFixtureRef,
    'upload recovers the unchanged content-addressed asset reference immediately'
  );
  check(
    (await page.locator('[data-video-load-preference]').count()) === 0 &&
      (await page.getByRole('button', { name: 'Load video' }).count()) === 0,
    'uploaded video bypasses remote loading prompts'
  );
  check(providerRequests.length === 0, 'local upload phase makes zero provider requests');

  await reopenVideoScene(page);
  const reloadedUpload = page.locator('video').first();
  await reloadedUpload.waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForFunction(() => {
    const video = document.querySelector<HTMLVideoElement>('video');
    return !!video && video.currentSrc.startsWith('blob:') && video.duration > 3.9;
  });
  check(
    (await reloadedUpload.evaluate((video) => video.currentSrc.startsWith('blob:'))) === true,
    'uploaded asset resolves from IndexedDB after reload'
  );
  check(
    (await reloadedUpload.evaluate((video) => video.paused)) === true,
    'reloaded upload remains playable without autoplay'
  );

  console.log('→ Proving ordinary local Player timing and the region route to Image…');
  await setPersistedVideoSource(page, LOCAL_VIDEO_SRC, { start: 1, end: 3 });
  const { sceneId, hotspotId: playerHotspotId } = await getPersistedVideoScene(page);
  await openPlayerAtVideo(page, scenarioId, sceneId);
  const playerVideo = await waitForLocalVideo(page);
  check(
    (await page.locator('[data-video-load-preference]').count()) === 0 &&
      (await page.getByRole('button', { name: 'Load video' }).count()) === 0,
    'ordinary local Player opens without a provider prompt'
  );
  check(providerRequests.length === 0, 'ordinary local Player makes zero provider requests');
  check(
    (await page.locator('iframe[title="YouTube video player"]').count()) === 0,
    'ordinary Player uses HTML5 video, not a provider iframe'
  );

  const playerHotspot = page.locator(`button[data-region-id="${playerHotspotId}"]`);
  check(
    (await playerHotspot.count()) === 0,
    'Player hotspot is hidden before playback reaches 1 second'
  );
  // A cold Player now carries two deliberate play affordances: the large start
  // target over the poster and the play/pause control in the bar. Both answer to
  // the accessible name "Play video", so every locator here names the control it
  // actually means instead of matching that name twice.
  await page.locator('[data-video-start-button]').click();
  await playerHotspot.waitFor({ state: 'visible', timeout: 5000 });
  await playerHotspot.click();
  await page
    .getByRole('heading', { name: IMAGE_TITLE, exact: true, level: 2 })
    .waitFor({ state: 'visible' });
  check(true, 'timed hotspot routes from Video to Image');

  // The ordinary-button route is gone: a Video Scene no longer ships a decision
  // button beside its stage (owner, 2026-08-17). What must still hold is that the
  // region is the reader's route and nothing renders below the video.
  check(
    (await page.getByRole('button', { name: CONTINUE_LABEL, exact: true }).count()) === 0,
    'Video Scene renders no decision button beside the stage'
  );

  console.log('→ Proving the local Player at 375px…');
  await page.setViewportSize({ width: 375, height: 812 });
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const mobileGeometry = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    videoRight: document.querySelector('video')!.getBoundingClientRect().right,
  }));
  check(mobileGeometry.innerWidth === 375, 'Player runs at a 375px viewport');
  check(
    mobileGeometry.scrollWidth <= mobileGeometry.innerWidth &&
      mobileGeometry.videoRight <= mobileGeometry.innerWidth + 1,
    '375px local Video Player has no horizontal overflow'
  );
  check(
    (await page.locator('[data-video-start-button]').count()) === 1 &&
      (await page.locator('[data-video-playback-toggle]').count()) === 1 &&
      (await page.locator('[data-video-playback-toggle][aria-label="Play video"]').count()) === 1 &&
      (await page.getByRole('button', { name: CONTINUE_LABEL, exact: true }).count()) === 0,
    '375px Player keeps playback and shows no stray decision button'
  );
  check(providerRequests.length === 0, '375px ordinary Player still makes zero provider requests');

  console.log('→ Proving LMS-shaped presentation fitting with measured geometry…');
  // Every case below reads boxes the engine produced. None of it is derived from
  // anything the app reports about itself, and none of it is a jsdom result.
  //
  // The frames are swept TWICE, because the default and an authored height are two
  // different promises and running them together quietly measures neither:
  //
  //   1. The uncapped DEFAULT. Authored sizing is opt-in — an unauthored Scene
  //      publishes no `--cy-presentation-media-max-h` at all, deliberately, so that
  //      scenarios written before presentation existed render exactly as they did.
  //      With no cap the media takes its intrinsic height and a 420px frame simply
  //      scrolls. Asserting "fits the fold" here would be asserting a promise the
  //      product never made, and the only way to make it true would be to start
  //      capping every legacy Scene. So this sweep proves what the default actually
  //      claims: no cap, nothing clipped sideways, a sane box, real tap targets.
  //   2. An AUTHORED height. Here there IS a cap the Player owes, so the fit is
  //      asserted in full — and `fill` is authored rather than a smaller preset
  //      because it is the only share with no headroom of its own, which makes the
  //      chrome reservation load-bearing instead of incidental.
  const frames = [
    { name: 'narrow', width: 360, height: 640 },
    { name: 'wide', width: 1440, height: 700 },
    { name: 'short', width: 1024, height: 420 },
  ];
  await applyMediaPresentation(page, scenarioId, sceneId, { scenario: null, scene: null });
  for (const frame of frames) {
    await page.setViewportSize({ width: frame.width, height: frame.height });
    await openPlayerAtVideo(page, scenarioId, sceneId);
    await waitForLocalVideo(page);
    const { last, samples } = await measureAfterSettle(page, `default-${frame.name}`);
    await lmsCheck(page, `default-${frame.name}`, [
      // Desktop contexts render the 36px control by design; the 44px touch floor is
      // proved in the coarse-pointer context further down, where it is rendered.
      ...pointerContextProblems(last, 'fine'),
      ...unauthoredDefaultProblems(last),
      ...geometryProblems(last, {
        bound: 'viewport',
        requireMedia: true,
        uncappedDefault: true,
      }),
      ...settlingProblems(samples),
    ]);
  }

  // The authored half of the same three frames. `short` (1024x420) is the
  // discriminating one: it is the shape where a reservation that covered only the
  // track's padding published a cap tall enough to push the player's own control
  // bar off the bottom of the frame, so `fill` passing here is the fix and `fill`
  // failing here is the regression.
  await applyMediaPresentation(page, scenarioId, sceneId, { scene: { height: 'fill' } });
  for (const frame of frames) {
    await page.setViewportSize({ width: frame.width, height: frame.height });
    await openPlayerAtVideo(page, scenarioId, sceneId);
    await waitForLocalVideo(page);
    const { last, samples } = await measureAfterSettle(page, `fill-${frame.name}`);
    await lmsCheck(page, `fill-${frame.name}`, [
      ...pointerContextProblems(last, 'fine'),
      ...authoredFitProblems(last, {
        bound: 'viewport',
        height: 'fill',
        share: 1,
        requireControls: true,
      }),
      ...geometryProblems(last, {
        bound: 'viewport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...settlingProblems(samples),
    ]);
  }
  await applyMediaPresentation(page, scenarioId, sceneId, { scenario: null, scene: null });

  // A live resize, with no reload: the cap has to follow the frame, and it has to
  // stop following it. A shape that keeps moving is the feedback loop.
  //
  // This case and the scroll case below are about the CAP, so they author one. On
  // the uncapped default there is no cap to follow a frame and the only thing a
  // resize would show is that the browser reflowed a `w-full` element.
  await applyMediaPresentation(page, scenarioId, sceneId, { scene: { height: 'fill' } });
  await page.setViewportSize({ width: 1440, height: 700 });
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const beforeResize = await readPresentationGeometry(page, 'resize-before');
  await page.setViewportSize({ width: 1024, height: 420 });
  const resized = await measureAfterSettle(page, 'resize-after');
  await lmsCheck(page, 'resize', [
    ...authoredFitProblems(resized.last, {
      bound: 'viewport',
      height: 'fill',
      share: 1,
      requireControls: true,
    }),
    ...geometryProblems(resized.last, {
      bound: 'viewport',
      chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
      requireMedia: true,
    }),
    ...settlingProblems(resized.samples),
    ...((beforeResize.media?.height ?? 0) - (resized.last.media?.height ?? 0) < 1
      ? ['[resize] a 700px frame and a 420px frame produced the same media height']
      : []),
    ...((beforeResize.mediaMaxHeightPx ?? 0) - (resized.last.mediaMaxHeightPx ?? 0) < 1
      ? [
          `[resize] the published cap did not follow the frame (${beforeResize.mediaMaxHeightPx} → ${resized.last.mediaMaxHeightPx})`,
        ]
      : []),
  ]);

  // Scrolling the WINDOW moves the probe, and the cap is read in viewport
  // coordinates, so the answer has to follow. This case is kept honest about what it
  // can show: on a page with nothing to scroll, `scrollBy` is a no-op and the case
  // has measured a still page. The scroll offset is therefore read back rather than
  // assumed, and the staleness proof itself lives in the nested-pane case below,
  // where the probe moves against a pane that does not.
  const windowScroll = await scrollWindowUntilSettled(page, 'scroll', 240);
  console.log(
    `   note: window scroll offset ${Math.round(windowScroll.before.offset)} → ${Math.round(windowScroll.after.offset)}px, target ${windowScroll.target}px of ${Math.round(windowScroll.before.maxOffset)}px maximum`
  );
  const scrolled = {
    last: windowScroll.samples.at(-1) ?? (await readPresentationGeometry(page, 'scroll')),
    samples: windowScroll.samples,
  };
  await lmsCheck(page, 'scroll', [
    ...windowScroll.problems,
    ...authoredFitProblems(scrolled.last, {
      bound: 'viewport',
      height: 'fill',
      share: 1,
      requireControls: true,
    }),
    ...geometryProblems(scrolled.last, {
      bound: 'viewport',
      chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
      requireMedia: true,
    }),
    ...settlingProblems(scrolled.samples),
  ]);
  await page.evaluate(() => window.scrollTo(0, 0));

  // Tall is a maximum, not a request to enlarge the source. Use a short enough
  // viewport that even the compact Player header leaves this cap binding.
  await page.setViewportSize({ width: 1280, height: 580 });
  await applyMediaPresentation(page, scenarioId, sceneId, { scenario: null, scene: null });
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const inherited = (await measureAfterSettle(page, 'preset-inherited')).last;

  await applyMediaPresentation(page, scenarioId, sceneId, { scenario: { height: 'tall' } });
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const scenarioTall = (await measureAfterSettle(page, 'preset-scenario-tall')).last;
  await lmsCheck(page, 'preset-scenario', [
    ...independenceProblems(inherited, scenarioTall, {
      mediaHeightDiffers: true,
      readingHoldsSteady: true,
    }),
    ...(scenarioTall.projection.presentationMediaHeight === 'tall'
      ? []
      : [
          `[preset-scenario-tall] track reported media height "${scenarioTall.projection.presentationMediaHeight}"`,
        ]),
  ]);

  await applyMediaPresentation(page, scenarioId, sceneId, { scene: { height: 'short' } });
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const sceneShort = (await measureAfterSettle(page, 'preset-scene-short')).last;
  await lmsCheck(page, 'preset-scene-override', [
    ...independenceProblems(scenarioTall, sceneShort, {
      mediaHeightDiffers: true,
      readingHoldsSteady: true,
    }),
    ...(sceneShort.projection.presentationMediaHeight === 'short'
      ? []
      : [
          `[preset-scene-short] Scene override did not win: "${sceneShort.projection.presentationMediaHeight}"`,
        ]),
    ...((sceneShort.media?.height ?? 0) < (scenarioTall.media?.height ?? 0)
      ? []
      : ['[preset-scene-short] "short" was not shorter than "tall"']),
  ]);
  await applyMediaPresentation(page, scenarioId, sceneId, { scenario: null, scene: null });

  await page.setViewportSize({ width: 1280, height: 900 });
  // Controls: the overlay, the left-anchored play/pause, keyboard activation, and
  // the target-size floor, all measured rather than asserted by presence alone.
  await openPlayerAtVideo(page, scenarioId, sceneId);
  await waitForLocalVideo(page);
  const controlProblems: string[] = [];
  if ((await page.locator('[data-video-start-overlay]').count()) !== 1)
    controlProblems.push('[controls] a cold Scene did not offer the start overlay');
  const toggle = page.locator('[data-video-playback-toggle]');
  const placement = await page.evaluate(() => {
    const bar = document.querySelector('[data-video-player-controls]');
    const button = document.querySelector('[data-video-playback-toggle]');
    if (!bar || !button) return null;
    const barBox = bar.getBoundingClientRect();
    const buttonBox = button.getBoundingClientRect();
    const controls = Array.from(bar.querySelectorAll('button'));
    return {
      offsetFromLeft: buttonBox.left - barBox.left,
      barWidth: barBox.width,
      isFirstControl: controls[0] === button,
    };
  });
  if (!placement) controlProblems.push('[controls] no control bar was measured');
  else {
    if (!placement.isFirstControl)
      controlProblems.push('[controls] play/pause is not the first control in the bar');
    if (placement.offsetFromLeft > placement.barWidth / 3)
      controlProblems.push(
        `[controls] play/pause sits ${Math.round(placement.offsetFromLeft)}px into a ${Math.round(placement.barWidth)}px bar`
      );
  }
  await toggle.focus();
  if (!(await toggle.evaluate((element) => element === document.activeElement)))
    controlProblems.push('[controls] play/pause did not take keyboard focus');
  await page.keyboard.press('Enter');
  const playedByKeyboard = await page
    .waitForFunction(
      () => {
        const video = document.querySelector('video');
        return !!video && !video.paused;
      },
      undefined,
      { timeout: 5_000 }
    )
    .then(() => true)
    .catch(() => false);
  if (!playedByKeyboard)
    controlProblems.push('[controls] keyboard activation did not start playback');
  const controlGeometry = await readPresentationGeometry(page, 'controls');
  await lmsCheck(page, 'controls', [
    ...controlProblems,
    // This case's subject is the control bar — where it sits, whether it takes
    // focus, whether its targets clear the floor. The Scene is unauthored here, so
    // the vertical fit is not its claim to make; the authored sweep above owns it.
    ...pointerContextProblems(controlGeometry, 'fine'),
    ...geometryProblems(controlGeometry, {
      bound: 'viewport',
      requireMedia: true,
      uncappedDefault: true,
    }),
  ]);

  // Accessibility sizing. This is NOT user-agent zoom and is not reported as such.
  console.log(`   note: ${describeZoomMechanism('root-font-size-proxy')}`);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '24px';
  });
  const enlarged = await measureAfterSettle(page, 'text-enlarged');
  await lmsCheck(page, 'text-enlarged-proxy', [
    // Still the unauthored Scene: what this shows is that enlarging the root font
    // does not break the layout sideways or shrink a control below its floor.
    ...geometryProblems(enlarged.last, {
      bound: 'viewport',
      requireMedia: true,
      uncappedDefault: true,
    }),
    ...settlingProblems(enlarged.samples),
  ]);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });

  // Uncapped authoring-preview SCROLL-REACHABILITY smoke, NOT authored fitting.
  // A tall frame need not fit simultaneously. Local contain/crop, default edit
  // projection, 100% identity zoom and all destinations remain mandatory. The
  // Player's strict bounded-pane cap proof is separate and unchanged below.
  await page.setViewportSize({ width: 1280, height: 560 });
  await openVideoScene(page, scenarioId);
  const previewVideo = page.locator('[data-preview-scrollport] video').first();
  await previewVideo.waitFor({ state: 'visible', timeout: 15_000 });
  const previewOptions = { paneSelector: '[data-preview-scrollport]', previewScroll: true };
  const initialPreview = await readPresentationGeometry(page, 'preview-pane', previewOptions);
  await lmsCheck(page, 'preview-pane-contract', previewScrollGeometryProblems(initialPreview));
  const stops = previewScrollTargets(initialPreview);
  await lmsCheck(
    page,
    'preview-pane-plan',
    stops.length ? [] : ['[preview-pane] no bounded continuous-coverage scroll plan']
  );
  const previewSteps: PreviewScrollStep[] = [];
  let playback = { focused: false, beforePaused: false, afterPaused: true, timeAdvanced: false };
  let currentPreview = initialPreview;
  for (const target of stops) {
    const step = await scrollPreviewUntilSettled(page, 'preview-pane', target, async (before) => {
      const aperture = previewAperture(before, false)!;
      await page.mouse.move(aperture.x + aperture.width / 2, aperture.y + aperture.height / 2);
      await page.mouse.wheel(0, target - before.previewScroll!.owner.scrollTop);
    });
    previewSteps.push(step);
    await lmsCheck(page, 'preview-pane-scroll', step.problems);
    currentPreview = step.samples.at(-1)!;
    await lmsCheck(
      page,
      'preview-pane-scroll-contract',
      previewScrollGeometryProblems(currentPreview)
    );
    console.log(
      `   note: preview scroll ${step.before.previewScroll!.owner.scrollTop} → ${currentPreview.previewScroll!.owner.scrollTop}px, target ${target}px`
    );
    const native = currentPreview.previewScroll!.nativeDestination;
    const aperture = previewAperture(currentPreview)!;
    if (
      !playback.timeAdvanced &&
      native?.hit &&
      native.box.y >= aperture.y - 1 &&
      native.box.y + native.box.height <= aperture.y + aperture.height + 1
    ) {
      // Native controls are UA shadow DOM: a visible/hit-tested lower strip is
      // only the destination proxy. Trusted keyboard input and actual playback
      // are the evidence. Never substitute evaluate(video.play()) here.
      await page.mouse.move(
        native.box.x + native.box.width / 2,
        native.box.y + native.box.height / 2
      );
      await previewVideo.focus();
      // Focus is permitted to scroll; remeasure rather than claiming that the
      // pre-focus control destination is still visible when Space is delivered.
      const focusedPreview = await readPresentationGeometry(page, 'preview-pane', previewOptions);
      const focusedNative = focusedPreview.previewScroll!.nativeDestination;
      const focusedAperture = previewAperture(focusedPreview)!;
      await lmsCheck(page, 'preview-pane-focused-control', [
        ...previewScrollGeometryProblems(focusedPreview),
        ...(focusedNative?.hit &&
        focusedNative.box.y >= focusedAperture.y - 1 &&
        focusedNative.box.y + focusedNative.box.height <=
          focusedAperture.y + focusedAperture.height + 1
          ? []
          : ['[preview-pane] focus made the native playback destination inaccessible']),
      ]);
      const before = await previewVideo.evaluate((video: HTMLVideoElement) => ({
        focused: document.activeElement === video,
        paused: video.paused,
        time: video.currentTime,
      }));
      await lmsCheck(
        page,
        'preview-pane-native-focus',
        before.focused && before.paused
          ? []
          : ['[preview-pane] native video must be focused and initially paused']
      );
      await previewVideo.press('Space');
      await page.waitForFunction(
        (time) => {
          const video = document.querySelector<HTMLVideoElement>('[data-preview-scrollport] video');
          return !!video && !video.paused && video.currentTime > time;
        },
        before.time,
        { timeout: 2000 }
      );
      const after = await previewVideo.evaluate((video: HTMLVideoElement) => ({
        paused: video.paused,
        time: video.currentTime,
      }));
      playback = {
        focused: before.focused,
        beforePaused: before.paused,
        afterPaused: after.paused,
        timeAdvanced: after.time > before.time,
      };
      await previewVideo.press('Space');
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLVideoElement>('[data-preview-scrollport] video')?.paused ===
          true,
        null,
        { timeout: 2000 }
      );
    }
    // Keep authoring access distinct from learner target floors. Focus a real,
    // visible Browse/size control; do not expand the stage to evade this proof.
    for (const destination of currentPreview.previewScroll!.authoringDestinations.filter(
      (d) => d.hit
    )) {
      const control = page
        .locator('[data-preview-scrollport]')
        .getByRole('button', { name: destination.name, exact: true });
      await control.focus();
      await lmsCheck(
        page,
        'preview-pane-authoring-focus',
        (await control.evaluate((element) => document.activeElement === element))
          ? []
          : [`[preview-pane] authoring control ${destination.name} could not receive focus`]
      );
    }
  }
  await lmsCheck(
    page,
    'preview-pane',
    previewReachabilityProblems(initialPreview, previewSteps, playback)
  );

  // ── The nested bounded pane, with the REAL Player inside it ───────────────
  //
  // This is where "fits the viewport" and "fits the space it actually has" come
  // apart, and it is the only place the bounded-scrollport half of the cap is
  // reachable at all. The standalone Player page has no bounded clip ancestor — it
  // IS the activity's frame — so the case supplies one: the real Player, the real
  // canvas probe, the real `observeAvailableSpace` call site, inside a fixed-height
  // scrolling host of the proof's own making. This synthetic POST-MOUNT relocation
  // uses ONE supported resize invalidation on installation; it does NOT prove
  // autonomous reparent discovery. Later height-only changes use the adopted host
  // ResizeObserver alone. Normal product hosts exist before Player observation.
  //
  // Every assertion is two-sided. The required cap is recomputed from the pane's
  // padding box, the probe's top edge and the viewport — inputs the media appears in
  // nowhere — and the published value has to equal it. A cap taken from the viewport
  // instead of the pane fails. A cap cached from before the pane scrolled fails. A
  // cap frozen at a pane height the host has already taken away fails. "The video
  // still happens to fit" satisfies none of them.
  // A cap only exists because a Scene asked for one, so the Scene asks before the
  // pane is installed rather than after. Measuring the pane against the unauthored
  // default would have nothing to compare — the Player publishes no cap there —
  // and the case would be reporting on the host's own CSS.
  //
  // `fill` is the authored value throughout this block, and `paneCapProblems`
  // expects exactly the whole of the pane's available space, so the share and the
  // predicate agree by construction. The required reservation is left UNSET on
  // every pane predicate below: unset means "recompute the reservation the product
  // is required to measure, from this measurement's own parts". Pinning the old
  // 48px constant here would pin the defect — 48 was the track's block padding
  // alone, with nothing kept for the Scene title above the stage or for the
  // player's control bar below it.
  const PANE_TALL_PX = 380;
  const PANE_SHORT_PX = 280;
  // The shared prose-heavy sample is NOT a feasible strict-fit fixture in these
  // short panes. Clone it privately, retaining title/source/controls and putting
  // the real stage first. The original and ALL persistence are restored even on
  // failure, before coarse-pointer/YouTube continue on the original scenario.
  const storageBeforePane = await captureProofStorage(page);
  try {
    const original = await page.evaluate((id: string): Scenario => {
      const stored = localStorage.getItem(`cynario_scenario_${id}`);
      if (!stored) throw new Error('Original pane fixture scenario missing');
      return JSON.parse(stored);
    }, scenarioId);
    const fixtureId = await page.evaluate(() => crypto.randomUUID(), null);
    const fixture = compactPaneScenario(original, sceneId, fixtureId);
    await page.evaluate((value: Scenario) => {
      const key = `cynario_scenario_${value.id}`;
      if (localStorage.getItem(key) !== null) throw new Error('Pane fixture id collision');
      const index = JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]');
      if (!Array.isArray(index)) throw new Error('Pane fixture scenario index invalid');
      localStorage.setItem(key, JSON.stringify(value));
      localStorage.setItem('cynario_scenario_index', JSON.stringify([...index, value.id]));
    }, fixture);
    await page.setViewportSize({ width: 1280, height: 900 });
    await openPlayerAtVideo(page, fixtureId, sceneId);
    await waitForLocalVideo(page);
    check(
      await installBoundedPaneHost(page, PANE_TALL_PX),
      'post-mount pane installation issues ONE supported window-resize invalidation'
    );
    // Feasibility is derived from actual cold-start/control geometry, not from
    // the published cap. Both budgets must work BEFORE strict fit is accepted.
    await lmsCheck(
      page,
      'nested-pane-fixture-feasibility',
      paneFixtureProblems(await readPresentationGeometry(page, 'nested-pane-fixture'), [
        PANE_TALL_PX,
        PANE_SHORT_PX,
      ])
    );
    const nested = await waitForBoundedPaneReady(page, 'nested-pane', PANE_TALL_PX);
    await lmsCheck(page, 'nested-pane', [
      ...nested.problems,
      ...(nested.last.viewport.width === 1280 &&
      nested.last.viewport.height === 900 &&
      nested.last.scrollport?.width === 1280
        ? []
        : ['[nested-pane] fixture must keep the 1280x900 outer viewport and 1280px pane width']),
      ...paneCapProblems(nested.last, {}),
      ...authoredFitProblems(nested.last, {
        bound: 'scrollport',
        height: 'fill',
        share: 1,
        requireControls: true,
      }),
      ...geometryProblems(nested.last, {
        bound: 'scrollport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...paneControlContainmentProblems(nested.last),
      ...(await paneControlReachabilityProblems(page)),
      ...settlingProblems(nested.samples),
    ]);

    // Request ONE actual pane scroll; assignment is not displacement evidence.
    await scrollBoundedPaneHost(page, 200);
    const nestedScrolled = await waitForBoundedPaneReady(
      page,
      'nested-pane-scrolled',
      PANE_TALL_PX,
      200
    );
    await lmsCheck(page, 'nested-pane-scroll', [
      ...nestedScrolled.problems,
      ...paneScrollProblems(nested.last, nestedScrolled.last, {}),
      ...authoredFitProblems(nestedScrolled.last, {
        bound: 'scrollport',
        height: 'fill',
        share: 1,
        requireControls: true,
      }),
      ...geometryProblems(nestedScrolled.last, {
        bound: 'scrollport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...settlingProblems(nestedScrolled.samples),
    ]);
    await scrollBoundedPaneHost(page, 0);
    const beforePaneResize = await waitForBoundedPaneReady(page, 'nested-pane-reset', PANE_TALL_PX);
    await lmsCheck(page, 'nested-pane-reset', [
      ...beforePaneResize.problems,
      ...(beforePaneResize.last.probe &&
      nested.last.probe &&
      Math.abs(beforePaneResize.last.probe.y - nested.last.probe.y) <= 1
        ? []
        : ['[nested-pane-reset] actual probe did not return after pane scroll reset']),
      ...(JSON.stringify(beforePaneResize.last.chrome) === JSON.stringify(nested.last.chrome) &&
      JSON.stringify(beforePaneResize.last.viewport) === JSON.stringify(nested.last.viewport) &&
      beforePaneResize.last.probe?.width === nested.last.probe?.width &&
      beforePaneResize.last.scrollport?.width === nested.last.scrollport?.width
        ? []
        : ['[nested-pane-reset] media-independent chrome/viewport/width changed during reset']),
      ...paneControlContainmentProblems(beforePaneResize.last),
    ]);

    // HEIGHT ONLY: fixed outer viewport/width, no window resize or scroll event
    // injected here. Only the already-adopted host ResizeObserver can notify.
    check(await installBoundedPaneHost(page, PANE_SHORT_PX), 'the bounded pane can be shortened');
    const afterPaneResize = await waitForBoundedPaneReady(
      page,
      'nested-pane-shortened',
      PANE_SHORT_PX
    );
    await lmsCheck(page, 'nested-pane-resize', [
      ...afterPaneResize.problems,
      ...paneResizeProblems(beforePaneResize.last, afterPaneResize.last, {}),
      ...authoredFitProblems(afterPaneResize.last, {
        bound: 'scrollport',
        height: 'fill',
        share: 1,
        requireControls: true,
      }),
      ...geometryProblems(afterPaneResize.last, {
        bound: 'scrollport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...paneControlContainmentProblems(afterPaneResize.last),
      ...(await paneControlReachabilityProblems(page)),
      ...settlingProblems(afterPaneResize.samples),
    ]);
  } finally {
    // Dispose the mounted clone/host before restoring storage, preventing its
    // playback log from writing again. Return to an original-id URL for YouTube.
    try {
      await page.goto(`${baseUrl}/builder?id=${encodeURIComponent(scenarioId)}`, {
        waitUntil: 'networkidle',
        timeout: 45_000,
      });
    } finally {
      await restoreProofStorage(page, storageBeforePane);
    }
    check(
      (await page.locator('[data-lms-proof-pane]').count()) === 0,
      'nested fixture host is disposed and all original storage is restored'
    );
  }

  check(
    providerRequests.length === 0,
    'LMS presentation fitting cases make zero provider requests'
  );

  // ── The 44px touch floor, in a context that is actually touch ─────────────
  //
  // The media controls are 36px on a fine pointer and 44px under
  // `@media (pointer: coarse)`, on purpose: 44 is WCAG 2.5.5 AAA's touch floor and
  // 36 clears the AA 24px floor a mouse is held to. Every case above runs in a
  // desktop context, including the 360px one — `(pointer: coarse)` keys off the
  // INPUT, not the width, so a narrow window renders the 36px control and proves
  // nothing about the touch one.
  //
  // So the touch floor gets a context of its own, with `isMobile`/`hasTouch` set,
  // and the engine's own `matchMedia('(pointer: coarse)')` is asserted before
  // anything is measured. A context that silently stopped emulating touch fails
  // here instead of re-proving the desktop design under a touch label. The seeded
  // scenario travels with the storage state, since the Player reads it from
  // localStorage and a fresh context starts empty.
  console.log('→ Proving the 44px touch floor in a real coarse-pointer context…');
  const coarseContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    storageState: await context.storageState(),
  });
  const coarsePage = await coarseContext.newPage();
  coarsePage.on('console', (message) => {
    const text = message.text();
    if (
      message.type() === 'error' &&
      !text.startsWith('Failed to load resource:') &&
      !isIgnoredConsole(text)
    )
      consoleErrors.push(`coarse: ${text}`);
  });
  coarsePage.on('pageerror', (error) => consoleErrors.push(`coarse: ${error.message}`));
  coarsePage.on('request', (request) => {
    if (isProviderRequest(request.url())) providerRequests.push(request.url());
  });
  try {
    await coarsePage.goto(`${baseUrl}/`, { waitUntil: 'networkidle', timeout: 45_000 });
    await applyMediaPresentation(coarsePage, scenarioId, sceneId, { scene: { height: 'fill' } });
    await openPlayerAtVideo(coarsePage, scenarioId, sceneId);
    await waitForLocalVideo(coarsePage);
    const coarse = await measureAfterSettle(coarsePage, 'coarse-pointer');
    const coarseLast = coarse.last;
    await lmsCheck(coarsePage, 'coarse-pointer', [
      // The precondition first: without it everything below is about the wrong design.
      ...pointerContextProblems(coarseLast, 'coarse'),
      ...(coarseLast.pointer === 'coarse'
        ? [
            // A floor applied to nothing passes, so the targets are required to exist.
            ...(coarseLast.targets.length === 0
              ? [
                  '[coarse-pointer] no media control was measured, so the 44px touch floor was applied to nothing',
                ]
              : []),
            ...(coarseLast.targets.some((target) => target.name === 'Play video')
              ? []
              : [
                  `[coarse-pointer] the play control was not among the measured targets (${
                    coarseLast.targets.map((target) => target.name).join(', ') || 'none'
                  })`,
                ]),
            ...authoredFitProblems(coarseLast, {
              bound: 'viewport',
              height: 'fill',
              share: 1,
              requireControls: true,
            }),
            ...geometryProblems(coarseLast, {
              bound: 'viewport',
              chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
              requireMedia: true,
            }),
            ...settlingProblems(coarse.samples),
          ]
        : []),
    ]);
  } finally {
    await coarseContext.close();
  }

  console.log('→ Proving YouTube support in a separate deterministic-stub phase…');
  await page.setViewportSize({ width: 1280, height: 800 });
  await setPersistedVideoSource(page, YOUTUBE_VIDEO_SRC, { start: 0, end: 2 });
  await openVideoScene(page, scenarioId);
  const remoteStage = page.locator('[data-video-authoring-stage]');
  await remoteStage.waitFor({ state: 'visible' });
  check(
    (await remoteStage.getAttribute('data-video-stage-size')) === 'fit',
    'remote consent stage starts fitted'
  );
  check(
    providerRequests.length === 0,
    'remote provider remains untouched before a loading preference'
  );
  await page.getByRole('button', { name: 'No, click to load' }).click();
  check(providerRequests.length === 0, 'choosing click-to-load still makes no provider request');
  await page.getByRole('button', { name: 'Load video' }).click();
  await page.waitForTimeout(50);
  check(youtubeApiRequests === 1, 'explicit Load starts the deterministic YouTube API once');
  check(providerRequests.length === 1, 'the stub phase makes exactly one provider request');

  await page
    .locator('iframe[title="YouTube video player"]')
    .waitFor({ state: 'visible', timeout: 15_000 });
  check(true, 'deterministic YouTube iframe mounts after explicit consent');

  console.log('→ Proving deterministic YouTube Player input layers…');
  await openPlayerAtVideo(page, scenarioId, sceneId);
  const playerControls = page.locator('[data-video-player-controls]');
  await playerControls.waitFor({ state: 'visible', timeout: 15_000 });
  const playerIframe = page.locator('iframe[title="YouTube video player"]');
  await playerIframe.waitFor({ state: 'visible', timeout: 15_000 });
  const youtubeRegion = page.locator(`button[data-region-id="${playerHotspotId}"]`);
  check((await youtubeRegion.count()) === 1, 'Choices mode shows Cynario regions');
  check(
    (await playerIframe.evaluate(
      (iframe) => getComputedStyle(iframe.parentElement!).pointerEvents
    )) === 'none',
    'Choices mode shields the provider surface from pointer and hover input'
  );
  check(
    (await playerIframe.evaluate((iframe) => iframe.closest('[inert]') !== null)) === true,
    'Choices mode removes the provider iframe from keyboard focus order'
  );

  // External play means the control in the bar, not the start target over the
  // poster — name it so the shared "Play video" label cannot match both.
  const playbackToggle = page.locator('[data-video-playback-toggle]');
  await playbackToggle.click();
  await page.waitForTimeout(20);
  check(
    (await page.getByRole('button', { name: 'Pause video' }).count()) === 1,
    'Choices mode exposes external play and pause'
  );
  check(
    (await playerControls.getByText('Space', { exact: true }).count()) === 1,
    'Choices mode shows the Space shortcut hint'
  );
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Space');
  await page
    .locator('[data-video-playback-toggle][aria-label="Play video"]')
    .waitFor({ state: 'visible' });
  check(true, 'Space pauses playback outside interactive controls');
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Pause video' }).waitFor({ state: 'visible' });
  check(true, 'Space resumes playback in Choices mode');
  await page.getByRole('button', { name: 'Video controls' }).click();
  check((await youtubeRegion.count()) === 0, 'Video controls mode hides Cynario regions');
  check(
    (await playerIframe.evaluate(
      (iframe) => getComputedStyle(iframe.parentElement!).pointerEvents
    )) !== 'none',
    'Video controls mode exposes the provider surface'
  );
  check(
    (await playerIframe.evaluate((iframe) => iframe.closest('[inert]') === null)) === true,
    'Video controls mode restores provider keyboard focus'
  );
  check(
    (await page.getByText('Regions are hidden while native video controls are active.').count()) ===
      1,
    'Video controls mode explains the hidden region layer'
  );
  await page.getByRole('button', { name: 'Choices' }).click();
  check((await youtubeRegion.count()) === 1, 'returning to Choices restores Cynario regions');

  check(consoleErrors.length === 0, 'no browser console or page errors');
  check(failedResources.length === 0, 'no unexpected failed resources');

  console.log('\n✓ Video authoring smoke passed.');
} finally {
  await context.close();
  await browser.close();
  harness.stop();
}
