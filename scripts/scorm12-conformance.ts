import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright';
import { unzipSync } from 'fflate';
import { JSDOM } from 'jsdom';
import { hashBlob } from '../src/lib/assets/assetRef.ts';
import { scenarioContentFingerprint } from '../src/lib/learning/contentFingerprint.ts';
import { createScorm12ConformanceScenario } from '../src/lib/learning/scorm12/conformanceFixture.ts';
import {
  WATCH_GATE_COPY,
  WATCH_GATE_MEDIA_HEIGHT,
  WATCH_GATE_MEDIA_SHARE,
  createScorm12WatchGateScenario,
} from '../src/lib/learning/scorm12/watchGateFixture.ts';
import { DEFAULT_MEDIA_CHROME_ALLOWANCE_PX } from '../src/lib/presentation/availableSpace.ts';
import { trailingToleranceCs, watchWindowCs } from '../src/lib/video/watchCoverage.ts';
import {
  authoredFitProblems,
  describeZoomMechanism,
  geometryProblems,
  pointerContextProblems,
  playUntilTrailingGap,
  readPlayedEvidence,
  sampleUntilSettled,
  seekToEnd,
  seekToEndWhilePlaying,
  settlingProblems,
  playUntilCovered,
  trailingGapProblems,
  type PlayedEvidence,
  type PresentationGeometry,
  type ProofBox,
  type ProofScope,
} from '../src/lib/testing/lmsPresentationProof.ts';
import { buildScorm12PackageArchive } from '../src/lib/learning/scorm12/package.ts';
import { validateScorm12PackageZip } from '../src/lib/learning/scorm12/packageValidation.ts';
import { loadLocalScorm12BuildResources } from './scorm12-local-resources.ts';
import { CONTROLLED_REVEAL_SCRIPT } from '../src/lib/slides/revealAssets.ts';
import { prepareScenarioForEmission } from '../src/lib/storage.ts';
import type { Scenario } from '../src/types/scenario.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const proofDir = path.join(root, '.scorm12-proof');
const packageDir = path.join(proofDir, 'package');
const watchPackageDir = path.join(proofDir, 'package-watch');
const outputWatchZip = path.join(proofDir, 'scorm12-watch-gate.scorm12.zip');
const outputZip = path.join(proofDir, 'scorm12-conformance-journey.scorm12.zip');
const outputReport = path.join(proofDir, 'report.json');
const outputDiagnostics = path.join(proofDir, 'third-party-lms-diagnostics.txt');
const outputScreenshot = path.join(proofDir, 'completed.png');
const PORT = 4397;
const baseUrl = `http://127.0.0.1:${PORT}`;
const timeout = 120_000;
const controlledRevealCspHash = createHash('sha256')
  .update(CONTROLLED_REVEAL_SCRIPT)
  .digest('base64');

if (typeof globalThis.DOMParser === 'undefined') {
  Object.defineProperty(globalThis, 'DOMParser', { value: new JSDOM('').window.DOMParser });
}

interface LmsState {
  committed: Record<string, string>;
  working: Record<string, string>;
  initialized: boolean;
  finished: boolean;
  lastError: string;
  calls: Array<{ method: string; args: string[] }>;
}

interface BrowserRunEvidence {
  label: string;
  committed: Record<string, string>;
  calls: Array<{ method: string; args: string[] }>;
  consoleErrors: string[];
  requestPaths: string[];
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function mediaAssets() {
  const imageBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAZElEQVR4nO3PQQ3AIADAQEhwgjLso2IieFyW9BS0c587/mzpgFcNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaB8dUAJsZwc4DgAAAABJRU5ErkJggg==',
    'base64'
  );
  const posterBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAKAAAABaCAIAAACwpMoFAAAACXBIWXMAAAABAAAAAQBPJcTWAAAA7ElEQVR4nO3RAQkAIQDAwBc+gqWsaVJTiDDuEgw25l4fXf/rAO4yOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI4zOM7gOIPjDI47ZcwCZQqbWx0AAAAASUVORK5CYII=',
    'base64'
  );
  const videoBytes = await readFile(
    path.join(root, 'public', 'test-assets', 'video-mode-smoke.webm')
  );
  const blobs = {
    image: new Blob([imageBytes], { type: 'image/png' }),
    poster: new Blob([posterBytes], { type: 'image/png' }),
    video: new Blob([videoBytes], { type: 'video/webm' }),
  };
  const hashes = {
    image: await hashBlob(blobs.image),
    poster: await hashBlob(blobs.poster),
    video: await hashBlob(blobs.video),
  };
  return { blobs, hashes };
}

async function extractPackage(bytes: Uint8Array, destinationDir = packageDir): Promise<string[]> {
  await rm(destinationDir, { recursive: true, force: true });
  await mkdir(destinationDir, { recursive: true });
  const files = unzipSync(bytes);
  for (const [member, data] of Object.entries(files)) {
    const destination = path.join(destinationDir, member);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, data);
  }
  return Object.keys(files).sort();
}

function createLmsState(seed: Partial<Record<string, string>> = {}): LmsState {
  const committed = {
    'cmi.core.student_id': 'conformance-learner',
    'cmi.core.student_name': 'Conformance Learner',
    'cmi.core.entry': 'ab-initio',
    'cmi.core.lesson_mode': 'normal',
    'cmi.core.lesson_status': 'not attempted',
    'cmi.core.lesson_location': '',
    'cmi.suspend_data': '',
    'cmi.core.score.raw': '',
    'cmi.core.score.min': '',
    'cmi.core.score.max': '',
    'cmi.core.session_time': '',
    'cmi.core.exit': '',
    ...seed,
  };
  return {
    committed,
    working: { ...committed },
    initialized: false,
    finished: false,
    lastError: '0',
    calls: [],
  };
}

async function installApi(page: Page, state: LmsState): Promise<void> {
  await page.addInitScript((seed) => {
    const host = {
      committed: { ...seed.committed },
      working: { ...seed.working },
      initialized: false,
      finished: false,
      lastError: '0',
      calls: [] as Array<{ method: string; args: string[] }>,
    };
    const record = (method: string, ...args: string[]) => host.calls.push({ method, args });
    const fail = (code: string, value = 'false') => {
      host.lastError = code;
      return value;
    };
    const API = {
      LMSInitialize(parameter: string) {
        record('LMSInitialize', parameter);
        if (parameter !== '' || host.initialized || host.finished) return fail('101');
        host.initialized = true;
        host.lastError = '0';
        return 'true';
      },
      LMSFinish(parameter: string) {
        record('LMSFinish', parameter);
        if (parameter !== '' || !host.initialized || host.finished) return fail('301');
        host.finished = true;
        host.initialized = false;
        host.lastError = '0';
        return 'true';
      },
      LMSGetValue(element: string) {
        record('LMSGetValue', element);
        if (!host.initialized || host.finished) return fail('301', '');
        if (!(element in host.working)) return fail('401', '');
        host.lastError = '0';
        return host.working[element as keyof typeof host.working];
      },
      LMSSetValue(element: string, value: string) {
        record('LMSSetValue', element, value);
        if (!host.initialized || host.finished) return fail('301');
        if (!(element in host.working)) return fail('401');
        if (
          element === 'cmi.core.lesson_location' &&
          (value.length > 255 || /[^\x00-\x7f]/.test(value))
        )
          return fail('405');
        if (element === 'cmi.suspend_data' && (value.length > 4096 || /[^\x00-\x7f]/.test(value)))
          return fail('405');
        host.working[element as keyof typeof host.working] = value;
        host.lastError = '0';
        return 'true';
      },
      LMSCommit(parameter: string) {
        record('LMSCommit', parameter);
        if (parameter !== '' || !host.initialized || host.finished) return fail('301');
        Object.assign(host.committed, host.working);
        host.lastError = '0';
        return 'true';
      },
      LMSGetLastError() {
        record('LMSGetLastError');
        return host.lastError;
      },
      LMSGetErrorString(code: string) {
        record('LMSGetErrorString', code);
        return code === '0' ? 'No error' : 'Emulated error';
      },
      LMSGetDiagnostic(code: string) {
        record('LMSGetDiagnostic', code);
        return `Conformance emulator ${code}`;
      },
    };
    if (window.top === window) {
      Object.defineProperty(window, 'API', { value: API, configurable: false });
      Object.defineProperty(window, '__SCORM_PROOF__', { value: host, configurable: false });
    }
  }, state);
}

async function snapshot(page: Page): Promise<LmsState> {
  return page.evaluate(() => {
    const host = (window as unknown as { __SCORM_PROOF__: LmsState }).__SCORM_PROOF__;
    return JSON.parse(JSON.stringify(host));
  });
}

async function traversePackagedSlides(frame: FrameLocator): Promise<void> {
  const slideFrame = frame.locator('iframe[data-host-controlled]');
  await slideFrame.waitFor({ state: 'visible', timeout });
  if ((await slideFrame.getAttribute('sandbox')) !== 'allow-scripts') {
    throw new Error('Packaged Slides iframe did not preserve the exact opaque sandbox.');
  }
  await slideFrame
    .contentFrame()
    .getByRole('heading', { name: 'Packaged first slide', exact: true })
    .waitFor({ timeout });
  if ((await frame.getByRole('button', { name: 'Continue to image', exact: true }).count()) !== 0) {
    throw new Error('Packaged Slides exposed its standard exit before the final surface.');
  }
  if (/\b(?:10|20|30|40|50|60|70|80|90|100)%\b/.test(await frame.locator('body').innerText())) {
    throw new Error('Packaged Player exposed a visible completion percentage.');
  }

  const route = slideFrame.contentFrame().getByRole('group', { name: 'Survey route' });
  await route.waitFor();
  if (await route.locator('text').count())
    throw new Error('Packaged diagram disclosed a future step.');
  await frame.getByRole('button', { name: 'Next slide', exact: true }).click();
  await route.getByText('Lookout').waitFor({ timeout });
  const drawing = await route.locator('path').evaluate((el) => getComputedStyle(el).animationName);
  if (drawing !== 'cy-draw') throw new Error('Packaged diagram did not load the draw preset.');

  await frame.getByRole('button', { name: 'Next slide', exact: true }).click();
  await slideFrame
    .contentFrame()
    .getByRole('heading', { name: 'Packaged vertical slide', exact: true })
    .waitFor({ timeout });
  if ((await frame.getByRole('button', { name: 'Continue to image', exact: true }).count()) !== 0) {
    throw new Error('Packaged Slides exposed its standard exit on a non-final vertical surface.');
  }

  await frame.getByRole('button', { name: 'Next slide', exact: true }).click();
  await slideFrame
    .contentFrame()
    .getByRole('heading', { name: 'Packaged final slide', exact: true })
    .waitFor({ timeout });
  if ((await frame.getByRole('button', { name: 'Continue to image', exact: true }).count()) !== 1) {
    throw new Error('Packaged Slides did not expose its standard exit on the final surface.');
  }
}

async function runBrowserJourney(browser: Browser): Promise<{
  complete: BrowserRunEvidence;
  suspend: BrowserRunEvidence;
  resume: BrowserRunEvidence;
}> {
  const completeState = createLmsState();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('request', (request) => requests.push(request.url()));
  await installApi(page, completeState);
  await page.goto(`${baseUrl}/lms.html`, { waitUntil: 'load' });
  const frame = page.frameLocator('#sco');
  try {
    await frame.getByRole('button', { name: 'Branch B', exact: true }).click();
  } catch (error) {
    const debug = await page.evaluate(() => ({
      body: document.body.innerText,
      frames: [...document.querySelectorAll('iframe')].map((iframe) => ({ src: iframe.src })),
      proof: (window as unknown as { __SCORM_PROOF__?: LmsState }).__SCORM_PROOF__ ?? null,
    }));
    const child = page.frames().find((candidate) => candidate !== page.mainFrame());
    const childBody = child
      ? await child
          .locator('body')
          .innerText()
          .catch(() => '')
      : '';
    throw new Error(
      `Fresh launch debug: ${JSON.stringify({ debug, childBody })}; ${String(error)}`
    );
  }
  await frame.getByRole('button', { name: 'Continue to convergence', exact: true }).click();
  await frame.getByRole('button', { name: 'Enter an alias', exact: true }).click();
  await frame.getByLabel('Alias').fill('operator-7');
  await frame.getByRole('button', { name: 'Submit', exact: true }).click();
  await frame.getByRole('button', { name: 'Take once-only loop', exact: true }).click();
  await frame
    .getByRole('button', { name: 'Take once-only loop', exact: true })
    .waitFor({ state: 'detached' });
  await frame.getByRole('button', { name: 'Continue to slides', exact: true }).click();
  await traversePackagedSlides(frame);
  await frame.getByRole('button', { name: 'Continue to image', exact: true }).click();
  try {
    await frame.locator('[data-image-stage-raster]').waitFor({ timeout: 30_000 });
  } catch (error) {
    const imageDebug = await page
      .frames()
      .find((candidate) => candidate !== page.mainFrame())
      ?.locator('body')
      .innerText()
      .catch(() => '');
    const imageState = await snapshot(page);
    const imageProbe = await page
      .frames()
      .find((candidate) => candidate !== page.mainFrame())
      ?.evaluate(async () => {
        const manifest = await fetch('content/asset-manifest.json').then((response) =>
          response.json()
        );
        const entry = manifest.assets.find((asset: { uses: Array<{ field: string }> }) =>
          asset.uses.some((use) => use.field === 'image.src')
        );
        const response = await fetch(entry.path);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const decoded = await new Promise<Record<string, unknown>>((resolve) => {
          const image = new Image();
          image.onload = () =>
            resolve({ ok: true, width: image.naturalWidth, height: image.naturalHeight });
          image.onerror = () => resolve({ ok: false });
          image.src = url;
        });
        URL.revokeObjectURL(url);
        return { entry, status: response.status, type: blob.type, size: blob.size, decoded };
      });
    throw new Error(
      `Image stage debug: ${JSON.stringify({ imageDebug, imageState, imageProbe, errors, requests })}; ${String(error)}`
    );
  }
  await frame.getByRole('button', { name: 'Continue to video', exact: true }).click();
  await frame.locator('video').waitFor({ timeout });
  await frame.getByRole('button', { name: 'Complete activity', exact: true }).click();
  await frame.getByText('Reported to LMS', { exact: true }).waitFor({ timeout });
  await page.screenshot({ path: outputScreenshot, fullPage: true });
  const completed = await snapshot(page);
  await context.close();

  const suspendContext = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const suspendPage = await suspendContext.newPage();
  const suspendErrors: string[] = [];
  const suspendRequests: string[] = [];
  suspendPage.on('console', (message) => {
    if (message.type() === 'error') suspendErrors.push(message.text());
  });
  suspendPage.on('pageerror', (error) => suspendErrors.push(`pageerror: ${error.message}`));
  suspendPage.on('request', (request) => suspendRequests.push(request.url()));
  await installApi(suspendPage, createLmsState());
  await suspendPage.goto(`${baseUrl}/lms.html`, { waitUntil: 'load' });
  const suspendFrame = suspendPage.frameLocator('#sco');
  await suspendFrame.getByRole('button', { name: 'Branch A', exact: true }).click();
  await suspendFrame.getByRole('button', { name: 'Continue to convergence', exact: true }).click();
  await suspendFrame.getByRole('button', { name: 'Enter an alias', exact: true }).click();
  await suspendFrame.getByLabel('Alias').fill('resume-alias');
  await suspendFrame.getByRole('button', { name: 'Submit', exact: true }).click();
  await suspendFrame.getByRole('button', { name: 'Save and exit', exact: true }).click();
  await suspendFrame.getByText('Reported to LMS', { exact: true }).waitFor({ timeout });
  const suspended = await snapshot(suspendPage);
  await suspendContext.close();

  const resumedState = createLmsState({
    ...suspended.committed,
    'cmi.core.entry': 'resume',
  });
  const resumeContext = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const resumePage = await resumeContext.newPage();
  const resumeErrors: string[] = [];
  const resumeRequests: string[] = [];
  resumePage.on('console', (message) => {
    if (message.type() === 'error') resumeErrors.push(message.text());
  });
  resumePage.on('pageerror', (error) => resumeErrors.push(`pageerror: ${error.message}`));
  resumePage.on('request', (request) => resumeRequests.push(request.url()));
  await installApi(resumePage, resumedState);
  await resumePage.goto(`${baseUrl}/lms.html`, { waitUntil: 'load' });
  const resumeFrame = resumePage.frameLocator('#sco');
  await resumeFrame
    .getByRole('heading', { name: 'Loop and ordered effects', exact: true })
    .waitFor({ timeout });
  await resumeFrame.getByRole('button', { name: /Go back|Back/i }).click();
  await resumeFrame
    .getByRole('heading', { name: 'Captured input', exact: true })
    .waitFor({ timeout });
  await resumeFrame.getByLabel('Alias').fill('resume-alias-2');
  await resumeFrame.getByRole('button', { name: 'Submit', exact: true }).click();
  await resumeFrame.getByRole('button', { name: 'Continue to slides', exact: true }).click();
  await traversePackagedSlides(resumeFrame);
  await resumeFrame.getByRole('button', { name: 'Continue to image', exact: true }).click();
  await resumeFrame.getByRole('button', { name: 'Continue to video', exact: true }).click();
  await resumeFrame.getByRole('button', { name: 'Complete activity', exact: true }).click();
  await resumeFrame.getByText('Reported to LMS', { exact: true }).waitFor({ timeout });
  const resumed = await snapshot(resumePage);
  await resumeContext.close();

  return {
    complete: {
      label: 'fresh-complete',
      committed: completed.committed,
      calls: completed.calls,
      consoleErrors: errors,
      requestPaths: requests,
    },
    suspend: {
      label: 'suspend',
      committed: suspended.committed,
      calls: suspended.calls,
      consoleErrors: suspendErrors,
      requestPaths: suspendRequests,
    },
    resume: {
      label: 'resume-back-complete',
      committed: resumed.committed,
      calls: resumed.calls,
      consoleErrors: resumeErrors,
      requestPaths: resumeRequests,
    },
  };
}

// ── Packaged watch-gate proof (the `watch-gate:*` cases) ────────────────────
//
// The gate's only evidence is the user agent's own `HTMLMediaElement.played`
// set, so nothing here stubs it: the packaged runtime plays the package-local
// webm and the proof reads `played` straight off the element. Geometry is read
// in the SAME frame, because for a packaged activity the LMS-shaped box IS the
// iframe's own viewport.

interface WatchGateEvidence {
  label: string;
  committed: Record<string, string>;
  consoleErrors: string[];
  requestPaths: string[];
  problems: string[];
  geometry: Array<{ label: string; media: ProofBox | null; viewportHeight: number }>;
  played: Record<string, PlayedEvidence | null>;
  zoomMechanism: string;
}

/** How long to wait for something we EXPECT not to happen. */
const refusalTimeout = 6_000;

function scoScope(page: Page): ProofScope {
  const frame = page.frames().find((candidate) => candidate.url().includes('/package-watch/'));
  if (!frame) throw new Error('The packaged watch-gate activity frame was not found.');
  return frame as unknown as ProofScope;
}

async function watchGateShot(page: Page, caseName: string): Promise<void> {
  await page
    .screenshot({ path: path.join(proofDir, `watch-gate-${caseName}.png`), fullPage: true })
    .catch(() => {});
}

function gateNotice(frame: FrameLocator) {
  return frame.locator('[data-watch-gate-notice]');
}

/** Seek without playing, then leave the element paused and double speed. */
async function cueTo(scope: ProofScope, seconds: number): Promise<void> {
  await scope.evaluate(async (target: number) => {
    const video = document.querySelector('video');
    if (!video) return;
    video.pause();
    video.playbackRate = 2;
    await new Promise<void>((resolve) => {
      const done = () => {
        video.removeEventListener('seeked', done);
        resolve();
      };
      video.addEventListener('seeked', done);
      video.currentTime = target;
      setTimeout(done, 3_000);
    });
  }, seconds);
}

/**
 * Play REAL media until the element reports `ended`. The gate wants a natural
 * end, not a coverage number, so this waits for the event the element itself
 * fires rather than for an arbitrary played total.
 */
async function playThroughToEnd(
  scope: ProofScope,
  timeoutMs = 40_000
): Promise<PlayedEvidence | null> {
  await scope.evaluate(async () => {
    const video = document.querySelector('video');
    if (!video) return;
    video.muted = true;
    video.playbackRate = 2;
    try {
      await video.play();
    } catch {
      /* The caller reads the played evidence and reports the shortfall. */
    }
  }, null);
  const deadline = Date.now() + timeoutMs;
  let evidence = await readPlayedEvidence(scope);
  while (Date.now() < deadline && !evidence?.ended) {
    await scope.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 200)), null);
    evidence = await readPlayedEvidence(scope);
  }
  return evidence;
}

async function runWatchGateJourney(browser: Browser): Promise<WatchGateEvidence[]> {
  const runs: WatchGateEvidence[] = [];
  const clipHeading = { name: WATCH_GATE_COPY.clipTitle, exact: true as const };
  const continueLabel = { name: WATCH_GATE_COPY.continueLabel, exact: true as const };
  const startLabel = { name: WATCH_GATE_COPY.startLabel, exact: true as const };

  // ── Case 1: a fresh attempt, with the gate doing its whole job ────────────
  const problems: string[] = [];
  const errors: string[] = [];
  const requests: string[] = [];
  const geometry: WatchGateEvidence['geometry'] = [];
  const played: Record<string, PlayedEvidence | null> = {};
  const context = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('request', (request) => requests.push(request.url()));
  await installApi(page, createLmsState());
  await page.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const frame = page.frameLocator('#sco');
  await frame.getByRole('button', startLabel).click();
  await frame.getByRole('heading', clipHeading).waitFor({ timeout });
  await frame.locator('video').waitFor({ timeout });
  const continueButton = frame.getByRole('button', continueLabel);

  // 1a. The gate holds before any playback at all.
  if ((await gateNotice(frame).count()) === 0)
    problems.push('[watch-gate:cold] no gate notice before any playback');
  await continueButton.click({ timeout: refusalTimeout }).catch(() => {});
  if ((await frame.getByRole('heading', clipHeading).count()) !== 1)
    problems.push('[watch-gate:cold] Continue left the gated Scene before any playback');

  // 1b. Scrubbing to the last frame is not watching — a generic bypass test from a
  // cold start, and NOT receipt O1. With near-zero coverage the gate is shut on the
  // interior alone, so it is shut here whatever the endpoint provenance says; this
  // case would pass against the pre-repair build too. O1 needs the interior covered
  // first, which is Case 3 below.
  await seekToEnd(scoScope(page));
  played.afterSeekToEnd = await readPlayedEvidence(scoScope(page));
  if ((played.afterSeekToEnd?.totalPlayedSeconds ?? 0) > 0.5)
    problems.push(
      `[watch-gate:seek] a bare seek grew the played set to ${played.afterSeekToEnd?.totalPlayedSeconds}s`
    );
  await continueButton.click({ timeout: refusalTimeout }).catch(() => {});
  if ((await frame.getByRole('heading', clipHeading).count()) !== 1)
    problems.push('[watch-gate:seek] a seek to the end released the gate');
  if ((await gateNotice(frame).count()) === 0)
    problems.push('[watch-gate:seek] the gate notice cleared after a mere seek');

  // 1c. Geometry, in three LMS-shaped frames, measured inside the activity.
  //
  // The clip Scene AUTHORS `fill` (`watchGateFixture.ts`), so this is an authored-fit
  // acceptance case and not a smoke test of the uncapped default. That distinction is
  // the whole of its standing: on an unauthored Scene the Player publishes no cap by
  // design, so "does it fit the frame" would be a question about the page's own CSS
  // rather than about a promise the product made. `fill` is also the only share with
  // no headroom of its own, so the case fails unless the available space the cap is a
  // share OF is genuinely net of the track padding, the Scene title above the stage
  // and the player's own control bar below it.
  //
  // `authoredFitProblems` therefore asserts, for every shape: the authored projection
  // really reached the Player, the published cap is the WHOLE space left after the
  // measured chrome, a control bar exists at all, and both the media bottom and the
  // control-bar bottom are inside the frame with no overlap. The 420px frame is the
  // discriminating one — it is where the pre-repair padding-only reservation put the
  // bar below the fold — and it is kept at 420 deliberately.
  for (const shape of [
    { name: 'wide', width: 1280, height: 720 },
    { name: 'short', width: 1024, height: 420 },
    { name: 'narrow', width: 380, height: 720 },
  ]) {
    await page.setViewportSize({ width: shape.width, height: shape.height });
    const samples = await sampleUntilSettled(scoScope(page), `packaged-${shape.name}`, 3);
    const last: PresentationGeometry = samples[samples.length - 1];
    geometry.push({
      label: last.label,
      media: last.media,
      viewportHeight: last.viewport.height,
    });
    problems.push(
      // The desktop contexts render the 36px control deliberately, so the floor this
      // applies is the fine-pointer one. The 44px touch floor is proved where it is
      // actually rendered: in the coarse-pointer context below.
      ...pointerContextProblems(last, 'fine'),
      ...geometryProblems(last, {
        bound: 'viewport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...authoredFitProblems(last, {
        bound: 'viewport',
        height: WATCH_GATE_MEDIA_HEIGHT,
        share: WATCH_GATE_MEDIA_SHARE,
        requireControls: true,
      }),
      ...settlingProblems(samples)
    );
  }
  await page.setViewportSize({ width: 1024, height: 700 });

  // 1d. Genuine playback from the start, through the natural end, releases it.
  await cueTo(scoScope(page), 0);
  played.afterPlayback = await playThroughToEnd(scoScope(page));
  if (!played.afterPlayback?.nativePlayed)
    problems.push('[watch-gate:play] the packaged element exposed no native played set');
  if ((played.afterPlayback?.totalPlayedSeconds ?? 0) < 3.5)
    problems.push(
      `[watch-gate:play] only ${played.afterPlayback?.totalPlayedSeconds ?? 0}s of real playback was recorded`
    );
  await gateNotice(frame)
    .waitFor({ state: 'detached', timeout: 30_000 })
    .catch(() =>
      problems.push('[watch-gate:play] the gate never cleared after a genuinely played clip')
    );
  await continueButton
    .click({ timeout: 30_000 })
    .catch(() =>
      problems.push('[watch-gate:play] Continue was still unusable after full playback')
    );
  await frame
    .getByText('Reported to LMS', { exact: true })
    .waitFor({ timeout: 30_000 })
    .catch(() => problems.push('[watch-gate:play] the released gate did not reach the terminal'));
  const freshState = await snapshot(page);
  if (!['passed', 'completed'].includes(freshState.committed['cmi.core.lesson_status'] ?? ''))
    problems.push(
      `[watch-gate:play] terminal status was "${freshState.committed['cmi.core.lesson_status']}"`
    );
  if (problems.length) await watchGateShot(page, 'fresh');
  runs.push({
    label: 'watch-gate-fresh',
    committed: freshState.committed,
    consoleErrors: errors,
    requestPaths: requests,
    problems,
    geometry,
    played,
    zoomMechanism: describeZoomMechanism('narrow-viewport-proxy'),
  });
  await context.close();

  // ── Case 2: suspend keeps the attempt's coverage, a new attempt does not ──
  const resumeProblems: string[] = [];
  const resumeErrors: string[] = [];
  const resumeRequests: string[] = [];
  const resumePlayed: Record<string, PlayedEvidence | null> = {};

  const suspendContext = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const suspendPage = await suspendContext.newPage();
  suspendPage.on('console', (message) => {
    if (message.type() === 'error') resumeErrors.push(`suspend: ${message.text()}`);
  });
  suspendPage.on('pageerror', (error) => resumeErrors.push(`suspend pageerror: ${error.message}`));
  suspendPage.on('request', (request) => resumeRequests.push(request.url()));
  await installApi(suspendPage, createLmsState());
  await suspendPage.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const suspendFrame = suspendPage.frameLocator('#sco');
  await suspendFrame.getByRole('button', startLabel).click();
  await suspendFrame.locator('video').waitFor({ timeout });
  resumePlayed.beforeSuspend = await playUntilCovered(scoScope(suspendPage), 1.8, 30_000);
  await scoScope(suspendPage).evaluate(() => {
    document.querySelector('video')?.pause();
  }, null);
  if ((resumePlayed.beforeSuspend?.totalPlayedSeconds ?? 0) < 1.5)
    resumeProblems.push('[watch-gate:suspend] the first half was never genuinely played');
  await suspendFrame.getByRole('button', { name: 'Save and exit', exact: true }).click();
  await suspendFrame.getByText('Reported to LMS', { exact: true }).waitFor({ timeout });
  const suspended = await snapshot(suspendPage);
  if (!suspended.committed['cmi.suspend_data'])
    resumeProblems.push('[watch-gate:suspend] no resume envelope was committed');
  if ((suspended.committed['cmi.suspend_data'] ?? '').length > 4096)
    resumeProblems.push('[watch-gate:suspend] the resume envelope exceeded the SCORM budget');
  if (resumeProblems.length) await watchGateShot(suspendPage, 'suspend');
  await suspendContext.close();

  // Resume, then play ONLY the part that was never watched. The gate can release
  // here if, and only if, the suspended coverage genuinely survived the envelope.
  const resumeContext = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const resumePage = await resumeContext.newPage();
  resumePage.on('console', (message) => {
    if (message.type() === 'error') resumeErrors.push(`resume: ${message.text()}`);
  });
  resumePage.on('pageerror', (error) => resumeErrors.push(`resume pageerror: ${error.message}`));
  resumePage.on('request', (request) => resumeRequests.push(request.url()));
  await installApi(
    resumePage,
    createLmsState({ ...suspended.committed, 'cmi.core.entry': 'resume' })
  );
  await resumePage.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const resumeFrame = resumePage.frameLocator('#sco');
  await resumeFrame.getByRole('heading', clipHeading).waitFor({ timeout });
  await resumeFrame.locator('video').waitFor({ timeout });
  if ((await gateNotice(resumeFrame).count()) === 0)
    resumeProblems.push('[watch-gate:resume] a half-watched clip resumed already satisfied');
  await cueTo(scoScope(resumePage), 1.6);
  resumePlayed.afterResumeRemainder = await playThroughToEnd(scoScope(resumePage));
  if ((resumePlayed.afterResumeRemainder?.totalPlayedSeconds ?? 0) > 3.0)
    resumeProblems.push(
      `[watch-gate:resume] the remainder pass played ${resumePlayed.afterResumeRemainder?.totalPlayedSeconds}s, so it was not a remainder and proves nothing about retention`
    );
  await gateNotice(resumeFrame)
    .waitFor({ state: 'detached', timeout: 30_000 })
    .catch(() =>
      resumeProblems.push(
        '[watch-gate:resume] playing only the remainder left the gate shut, so the suspended coverage was lost'
      )
    );
  await resumeFrame
    .getByRole('button', continueLabel)
    .click({ timeout: 30_000 })
    .catch(() => resumeProblems.push('[watch-gate:resume] Continue never became usable'));
  const resumed = await snapshot(resumePage);
  if (resumeProblems.length) await watchGateShot(resumePage, 'resume');
  await resumeContext.close();

  // A NEW attempt starts from nothing, however much the last one covered.
  const restartContext = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const restartPage = await restartContext.newPage();
  restartPage.on('console', (message) => {
    if (message.type() === 'error') resumeErrors.push(`restart: ${message.text()}`);
  });
  restartPage.on('pageerror', (error) => resumeErrors.push(`restart pageerror: ${error.message}`));
  restartPage.on('request', (request) => resumeRequests.push(request.url()));
  await installApi(
    restartPage,
    createLmsState({ ...resumed.committed, 'cmi.core.entry': 'ab-initio' })
  );
  await restartPage.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const restartFrame = restartPage.frameLocator('#sco');
  await restartFrame
    .getByRole('button', startLabel)
    .click({ timeout: 30_000 })
    .catch(() =>
      resumeProblems.push('[watch-gate:restart] a new attempt did not begin at the first Scene')
    );
  await restartFrame.locator('video').waitFor({ timeout: 30_000 });
  if ((await gateNotice(restartFrame).count()) === 0)
    resumeProblems.push('[watch-gate:restart] a new attempt inherited the previous coverage');
  if (resumeProblems.length) await watchGateShot(restartPage, 'restart');
  await restartContext.close();

  runs.push({
    label: 'watch-gate-suspend-resume',
    committed: resumed.committed,
    consoleErrors: resumeErrors,
    requestPaths: resumeRequests,
    problems: resumeProblems,
    geometry: [],
    played: resumePlayed,
    zoomMechanism: describeZoomMechanism('narrow-viewport-proxy'),
  });

  // ── Case 3: endpoint PROVENANCE, which only this state can test ───────────
  //
  // Case 1b's bare seek from zero is a good generic bypass test and it stays, but it
  // cannot fail for receipt O1 and it must not be described as if it could. With
  // near-zero coverage the gate is shut on the interior alone — `interior-gap`, no
  // join tolerance anywhere — so it is shut whatever the endpoint provenance says.
  // `reachedEnd` only ever matters once the interior is otherwise covered and a small
  // trailing gap is all that is left.
  //
  // So this case puts the clip in exactly that state: the interior genuinely played,
  // a strictly positive trailing gap, and that gap inside the product's own endpoint
  // allowance. From there, and only from there, a seek to the end is the difference
  // between a shut gate and an open one. The gap is read from the element's OWN
  // played set before the seek and again after it, because the state is reached by
  // real playback against a wall clock: an overshoot that plays the last fraction of
  // a second turns the whole case into an ordinary natural-end success and it would
  // go green having proved nothing.
  //
  // The seek targets EXACTLY `duration`. That is what produces the O1 event order —
  // `seeking → seeked → ended` with no new ground played, byte-for-byte a genuine
  // finish. Landing just short of `duration` would let the element play the remaining
  // frames, and that growth is legitimate progression.
  const endpointProblems: string[] = [];
  const endpointErrors: string[] = [];
  const endpointRequests: string[] = [];
  const endpointPlayed: Record<string, PlayedEvidence | null> = {};

  const endpointContext = await browser.newContext({ viewport: { width: 1024, height: 700 } });
  const endpointPage = await endpointContext.newPage();
  endpointPage.on('console', (message) => {
    if (message.type() === 'error') endpointErrors.push(`endpoint: ${message.text()}`);
  });
  endpointPage.on('pageerror', (error) =>
    endpointErrors.push(`endpoint pageerror: ${error.message}`)
  );
  endpointPage.on('request', (request) => endpointRequests.push(request.url()));
  await installApi(endpointPage, createLmsState());
  await endpointPage.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const endpointFrame = endpointPage.frameLocator('#sco');
  await endpointFrame.getByRole('button', startLabel).click();
  await endpointFrame.getByRole('heading', clipHeading).waitFor({ timeout });
  await endpointFrame.locator('video').waitFor({ timeout });
  const endpointContinue = endpointFrame.getByRole('button', continueLabel);

  // 3a. Play the interior for real and stop with a small trailing gap left.
  const TRAILING_GAP_TARGET_S = 0.35;
  endpointPlayed.nearEnd = await playUntilTrailingGap(
    scoScope(endpointPage),
    TRAILING_GAP_TARGET_S,
    { timeoutMs: 25_000 }
  );
  // The allowance is the PRODUCT's answer for this clip, not the headline constant:
  // it is capped at a tenth of the window, so this four-second fixture forgives 0.4s,
  // not 0.5s.
  const endpointDuration = endpointPlayed.nearEnd?.duration ?? 0;
  const endpointToleranceS =
    trailingToleranceCs(watchWindowCs(0, null, endpointDuration > 0 ? endpointDuration : null)) /
    100;
  if (endpointToleranceS <= 0)
    endpointProblems.push(
      `[watch-gate:endpoint] the clip reported duration ${endpointDuration}, so no endpoint allowance could be derived`
    );
  endpointProblems.push(
    ...trailingGapProblems(endpointPlayed.nearEnd, 'watch-gate:endpoint/near-end', {
      toleranceSeconds: endpointToleranceS,
    })
  );
  // The gate must be SHUT here. If it were already open, the post-seek assertion
  // below would be asserting nothing at all.
  if ((await gateNotice(endpointFrame).count()) === 0)
    endpointProblems.push(
      '[watch-gate:endpoint] the gate was already released with a trailing gap outstanding, so the seek case has nothing left to prove'
    );
  await endpointContinue.click({ timeout: refusalTimeout }).catch(() => {});
  if ((await endpointFrame.getByRole('heading', clipHeading).count()) !== 1)
    endpointProblems.push(
      '[watch-gate:endpoint] Continue left the Scene with a trailing gap outstanding'
    );

  // 3b. Resume and scrub to the very end. The engine produces a genuine
  // `seeking → seeked → ended`; the element's played set does not grow.
  endpointPlayed.afterSeekToEnd = await seekToEndWhilePlaying(scoScope(endpointPage));
  if (!endpointPlayed.afterSeekToEnd?.ended)
    endpointProblems.push(
      '[watch-gate:endpoint] the seek to the end produced no `ended`, so the O1 event order was never exercised'
    );
  // The precondition again, AFTER the seek: resuming costs a little media time, and
  // if that paid off the whole gap then the remainder was genuinely played and the
  // gate is entitled to open.
  endpointProblems.push(
    ...trailingGapProblems(endpointPlayed.afterSeekToEnd, 'watch-gate:endpoint/after-seek', {
      toleranceSeconds: endpointToleranceS,
    }).filter((problem) => !problem.includes('`ended`'))
  );
  if ((await gateNotice(endpointFrame).count()) === 0)
    endpointProblems.push(
      '[watch-gate:endpoint] a seek to the end released the gate over an unplayed trailing remainder'
    );
  await endpointContinue.click({ timeout: refusalTimeout }).catch(() => {});
  if ((await endpointFrame.getByRole('heading', clipHeading).count()) !== 1)
    endpointProblems.push('[watch-gate:endpoint] Continue became usable after a seek to the end');

  // 3c. The refusal is scoped to the seek, not permanent: playing the remainder for
  // real releases the gate. A gate that stayed shut here would be a different defect.
  await cueTo(scoScope(endpointPage), Math.max(0, endpointDuration - TRAILING_GAP_TARGET_S - 0.4));
  endpointPlayed.afterRemainder = await playThroughToEnd(scoScope(endpointPage));
  if (!endpointPlayed.afterRemainder?.ended)
    endpointProblems.push('[watch-gate:endpoint] the remainder pass never reached a natural end');
  await gateNotice(endpointFrame)
    .waitFor({ state: 'detached', timeout: 30_000 })
    .catch(() =>
      endpointProblems.push(
        '[watch-gate:endpoint] genuinely playing the trailing remainder did not release the gate, so the refusal is permanent rather than scoped to the seek'
      )
    );
  await endpointContinue
    .click({ timeout: 30_000 })
    .catch(() =>
      endpointProblems.push(
        '[watch-gate:endpoint] Continue never became usable after the remainder'
      )
    );
  const endpointState = await snapshot(endpointPage);
  if (endpointProblems.length) await watchGateShot(endpointPage, 'endpoint');
  await endpointContext.close();

  runs.push({
    label: 'watch-gate-endpoint-provenance',
    committed: endpointState.committed,
    consoleErrors: endpointErrors,
    requestPaths: endpointRequests,
    problems: endpointProblems,
    geometry: [],
    played: endpointPlayed,
    zoomMechanism: describeZoomMechanism('narrow-viewport-proxy'),
  });

  // ── Case 4: the 44px TOUCH floor, in a context that is actually touch ─────
  //
  // The product's media controls are 36px on a fine pointer and 44px under
  // `@media (pointer: coarse)` (`VideoScene.svelte`, `coarse:h-11 coarse:w-11`),
  // deliberately: 44 is WCAG 2.5.5 AAA's touch floor, 36 clears the AA 24px floor a
  // mouse is held to. The three shapes above emulate no touch, so none of them
  // renders the 44px control and none of them can prove it — a 380px wide desktop
  // viewport is a narrow window, not a thumb.
  //
  // So the floor gets its own device context, with `isMobile`/`hasTouch` set, and the
  // engine's own `matchMedia('(pointer: coarse)')` is asserted BEFORE anything is
  // measured (the same precondition `source-name-controls-mobile-smoke.ts` uses). A
  // context that silently lost its touch emulation fails loudly here instead of
  // quietly re-proving the desktop design.
  const coarseProblems: string[] = [];
  const coarseErrors: string[] = [];
  const coarseRequests: string[] = [];
  const coarseGeometry: WatchGateEvidence['geometry'] = [];
  const coarseContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  const coarsePage = await coarseContext.newPage();
  coarsePage.on('console', (message) => {
    if (message.type() === 'error') coarseErrors.push(`coarse: ${message.text()}`);
  });
  coarsePage.on('pageerror', (error) => coarseErrors.push(`coarse pageerror: ${error.message}`));
  coarsePage.on('request', (request) => coarseRequests.push(request.url()));
  await installApi(coarsePage, createLmsState());
  await coarsePage.goto(`${baseUrl}/lms-watch.html`, { waitUntil: 'load' });
  const coarseFrame = coarsePage.frameLocator('#sco');
  await coarseFrame.getByRole('button', startLabel).click();
  await coarseFrame.getByRole('heading', clipHeading).waitFor({ timeout });
  await coarseFrame.locator('video').waitFor({ timeout });

  const coarseSamples = await sampleUntilSettled(scoScope(coarsePage), 'packaged-coarse', 3);
  const coarseLast: PresentationGeometry = coarseSamples[coarseSamples.length - 1];
  coarseGeometry.push({
    label: coarseLast.label,
    media: coarseLast.media,
    viewportHeight: coarseLast.viewport.height,
  });
  coarseProblems.push(...pointerContextProblems(coarseLast, 'coarse'));
  if (coarseLast.pointer === 'coarse') {
    // Only measure once the context has proved it is the one this case is about.
    // A vacuous pass is the other failure mode: no measured target means no floor
    // was applied to anything.
    if (coarseLast.targets.length === 0)
      coarseProblems.push(
        '[watch-gate:coarse] no media control was measured, so the 44px touch floor was applied to nothing'
      );
    if (!coarseLast.targets.some((target) => target.name === 'Play video'))
      coarseProblems.push(
        `[watch-gate:coarse] the play control was not among the measured targets (${coarseLast.targets.map((target) => target.name).join(', ') || 'none'})`
      );
    coarseProblems.push(
      ...geometryProblems(coarseLast, {
        bound: 'viewport',
        chromeAllowancePx: DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
        requireMedia: true,
      }),
      ...authoredFitProblems(coarseLast, {
        bound: 'viewport',
        height: WATCH_GATE_MEDIA_HEIGHT,
        share: WATCH_GATE_MEDIA_SHARE,
        requireControls: true,
      }),
      ...settlingProblems(coarseSamples)
    );
  }
  const coarseState = await snapshot(coarsePage);
  if (coarseProblems.length) await watchGateShot(coarsePage, 'coarse');
  await coarseContext.close();

  runs.push({
    label: 'watch-gate-coarse-pointer',
    committed: coarseState.committed,
    consoleErrors: coarseErrors,
    requestPaths: coarseRequests,
    problems: coarseProblems,
    geometry: coarseGeometry,
    played: {},
    zoomMechanism: describeZoomMechanism('narrow-viewport-proxy'),
  });
  return runs;
}

function assertWatchGateEvidence(runs: WatchGateEvidence[]): void {
  const failures = runs.flatMap((run) => run.problems.map((problem) => `${run.label}: ${problem}`));
  if (failures.length)
    throw new Error(`Packaged watch-gate proof failed:\n  - ${failures.join('\n  - ')}`);
  const consoleErrors = runs.flatMap((run) =>
    run.consoleErrors.map((message) => `${run.label}: ${message}`)
  );
  if (consoleErrors.length)
    throw new Error(`Packaged watch-gate console errors: ${consoleErrors.join('; ')}`);
  const allowedPrefixes = [`${baseUrl}/lms-watch.html`, `${baseUrl}/package-watch/`, 'blob:'];
  for (const run of runs) {
    const external = run.requestPaths.filter(
      (requestUrl) => !allowedPrefixes.some((prefix) => requestUrl.startsWith(prefix))
    );
    if (external.length)
      throw new Error(
        `${run.label} made requests outside the local package topology: ${external.join(', ')}`
      );
  }
}

/** The watch-gate runs carry a resume envelope too, so redact it the same way. */
function privacySafeWatchGateEvidence(runs: WatchGateEvidence[]) {
  return runs.map((run) => {
    const suspendData = run.committed['cmi.suspend_data'] ?? '';
    return {
      ...run,
      committed: {
        ...run.committed,
        'cmi.suspend_data': suspendData
          ? `[redacted exact resume envelope: ${suspendData.length} ASCII chars, sha256-${sha256(new TextEncoder().encode(suspendData))}]`
          : '',
      },
    };
  });
}

function startServer() {
  const hostHtml = (packagePath: string) =>
    `<!doctype html><html><body style="margin:0"><iframe id="sco" title="SCORM activity" src="${packagePath}" style="width:100vw;height:100vh;border:0"></iframe></body></html>`;
  const html = hostHtml('/package/index.html');
  const watchHtml = hostHtml('/package-watch/index.html');
  const mime: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json',
    '.png': 'image/png',
    '.webm': 'video/webm',
    '.woff2': 'font/woff2',
    '.xml': 'application/xml',
  };
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    try {
      const pathname = new URL(request.url ?? '/', baseUrl).pathname;
      if (pathname === '/lms.html') {
        response.writeHead(200, { 'content-type': mime['.html'], 'cache-control': 'no-store' });
        response.end(html);
        return;
      }
      if (pathname === '/lms-watch.html') {
        response.writeHead(200, { 'content-type': mime['.html'], 'cache-control': 'no-store' });
        response.end(watchHtml);
        return;
      }
      const mount = pathname.startsWith('/package-watch/')
        ? { prefix: '/package-watch/', dir: watchPackageDir }
        : pathname.startsWith('/package/')
          ? { prefix: '/package/', dir: packageDir }
          : null;
      if (!mount) {
        response.writeHead(404);
        response.end();
        return;
      }
      const relative = decodeURIComponent(pathname.slice(mount.prefix.length)) || 'index.html';
      const absolute = path.resolve(mount.dir, relative);
      if (
        !absolute.startsWith(`${path.resolve(mount.dir)}${path.sep}`) &&
        absolute !== path.resolve(mount.dir, 'index.html')
      ) {
        response.writeHead(400);
        response.end();
        return;
      }
      const bytes = await readFile(absolute);
      response.writeHead(200, {
        'content-type': mime[path.extname(absolute)] ?? 'application/octet-stream',
        'content-security-policy': `default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; script-src 'self' 'wasm-unsafe-eval' 'sha256-${controlledRevealCspHash}'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; media-src 'self' blob:; frame-src 'self' blob:; worker-src 'self' blob:`,
        'cache-control': 'no-store',
      });
      response.end(bytes);
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  return new Promise<{ close(): Promise<void> }>((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () =>
      resolve({ close: () => new Promise<void>((done) => server.close(() => done())) })
    );
  });
}

function privacySafeBrowserEvidence(evidence: Awaited<ReturnType<typeof runBrowserJourney>>) {
  return Object.fromEntries(
    Object.entries(evidence).map(([key, run]) => {
      const suspendData = run.committed['cmi.suspend_data'] ?? '';
      return [
        key,
        {
          ...run,
          committed: {
            ...run.committed,
            'cmi.suspend_data': suspendData
              ? `[redacted exact resume envelope: ${suspendData.length} ASCII chars, sha256-${sha256(new TextEncoder().encode(suspendData))}]`
              : '',
          },
          calls: run.calls.map((call) => ({
            ...call,
            args:
              call.method === 'LMSSetValue' && call.args[0] === 'cmi.suspend_data'
                ? [
                    'cmi.suspend_data',
                    `[redacted exact resume envelope: ${call.args[1]?.length ?? 0} ASCII chars]`,
                  ]
                : call.args,
          })),
        },
      ];
    })
  );
}

function assertBrowserEvidence(evidence: Awaited<ReturnType<typeof runBrowserJourney>>): void {
  const { complete, suspend, resume } = evidence;
  if (
    complete.consoleErrors.length ||
    suspend.consoleErrors.length ||
    resume.consoleErrors.length
  ) {
    throw new Error(
      `Browser console errors: ${JSON.stringify({ complete: complete.consoleErrors, suspend: suspend.consoleErrors, resume: resume.consoleErrors })}`
    );
  }
  if (complete.committed['cmi.core.lesson_status'] !== 'passed')
    throw new Error('Fresh completion did not report passed.');
  if (complete.committed['cmi.core.score.raw'] !== '50')
    throw new Error('Fresh completion did not report the expected percentage score.');
  if (complete.committed['cmi.core.exit'] !== '')
    throw new Error('Fresh completion did not clear exit.');
  if (!complete.calls.some((call) => call.method === 'LMSFinish'))
    throw new Error('Fresh completion did not finish.');
  if (suspend.committed['cmi.core.exit'] !== 'suspend')
    throw new Error('Suspend did not report exit=suspend.');
  if (suspend.committed['cmi.core.lesson_status'] !== 'incomplete')
    throw new Error('Suspend overwrote incomplete status.');
  if (!suspend.committed['cmi.suspend_data'])
    throw new Error('Suspend did not retain an exact resume envelope.');
  if (resume.committed['cmi.core.lesson_status'] !== 'passed')
    throw new Error('Relaunch did not complete successfully.');
  if (resume.committed['cmi.core.score.raw'] !== '10')
    throw new Error(
      `Relaunch/Back did not preserve the expected score rewind: ${resume.committed['cmi.core.score.raw']}`
    );
  const allowedPrefixes = [`${baseUrl}/lms.html`, `${baseUrl}/package/`, 'blob:'];
  for (const run of [complete, suspend, resume]) {
    const external = run.requestPaths.filter(
      (requestUrl) => !allowedPrefixes.some((prefix) => requestUrl.startsWith(prefix))
    );
    if (external.length)
      throw new Error(
        `${run.label} made requests outside the local package topology: ${external.join(', ')}`
      );
  }
}

async function main(): Promise<void> {
  await rm(proofDir, { recursive: true, force: true });
  await mkdir(proofDir, { recursive: true });
  const { blobs, hashes } = await mediaAssets();
  const receipt: Scenario = createScorm12ConformanceScenario({
    image: `asset:sha256-${hashes.image}`,
    video: `asset:sha256-${hashes.video}`,
    poster: `asset:sha256-${hashes.poster}`,
  });
  const scenario = prepareScenarioForEmission(receipt);
  const fingerprint = await scenarioContentFingerprint(scenario);
  const resources = await loadLocalScorm12BuildResources();
  const byHash = new Map([
    [hashes.image, blobs.image],
    [hashes.video, blobs.video],
    [hashes.poster, blobs.poster],
  ]);
  const built = await buildScorm12PackageArchive({
    scenario,
    fingerprint,
    ...resources,
    scorePolicy: { kind: 'percentage' },
    getAsset: async (hash) => byHash.get(hash) ?? null,
    decodeRasterDimensions: async () => ({ width: 160, height: 90 }),
  });
  await writeFile(outputZip, built.bytes);
  const members = await extractPackage(built.bytes);
  const validation = validateScorm12PackageZip(built.bytes, fingerprint);
  if (!validation.ok)
    throw new Error(`Generated package validation failed: ${validation.errors.join('; ')}`);
  const second = await buildScorm12PackageArchive({
    scenario,
    fingerprint,
    ...resources,
    scorePolicy: { kind: 'percentage' },
    getAsset: async (hash) => byHash.get(hash) ?? null,
    decodeRasterDimensions: async () => ({ width: 160, height: 90 }),
  });
  if (sha256(built.bytes) !== sha256(second.bytes))
    throw new Error('Repeated package builds were not deterministic.');

  // A second, deliberately tiny package whose only subject is the watch gate.
  // Keeping it separate leaves the journey/score assertions above measuring
  // exactly what they measured before this proof existed.
  const watchScenario = prepareScenarioForEmission(
    createScorm12WatchGateScenario({
      video: `asset:sha256-${hashes.video}`,
      poster: `asset:sha256-${hashes.poster}`,
    })
  );
  const watchFingerprint = await scenarioContentFingerprint(watchScenario);
  const watchBuilt = await buildScorm12PackageArchive({
    scenario: watchScenario,
    fingerprint: watchFingerprint,
    ...resources,
    scorePolicy: { kind: 'percentage' },
    getAsset: async (hash) => byHash.get(hash) ?? null,
    decodeRasterDimensions: async () => ({ width: 160, height: 90 }),
  });
  await writeFile(outputWatchZip, watchBuilt.bytes);
  const watchMembers = await extractPackage(watchBuilt.bytes, watchPackageDir);
  const watchValidation = validateScorm12PackageZip(watchBuilt.bytes, watchFingerprint);
  if (!watchValidation.ok)
    throw new Error(`Watch-gate package validation failed: ${watchValidation.errors.join('; ')}`);

  const server = await startServer();
  let browser: Browser | undefined;
  try {
    browser = await chromium.launch();
    const browserEvidence = await runBrowserJourney(browser);
    assertBrowserEvidence(browserEvidence);
    const watchGateEvidence = await runWatchGateJourney(browser);
    assertWatchGateEvidence(watchGateEvidence);
    const report = {
      format: 'cynario-scorm12-conformance-report/1',
      package: {
        path: outputZip,
        filename: built.filename,
        sha256: built.sha256,
        contentFingerprint: fingerprint,
        compressedBytes: built.compressedBytes,
        expandedBytes: built.expandedBytes,
        members,
        validation,
        deterministicRebuild: built.sha256 === second.sha256,
      },
      browser: privacySafeBrowserEvidence(browserEvidence),
      watchGate: {
        package: {
          path: outputWatchZip,
          filename: watchBuilt.filename,
          sha256: watchBuilt.sha256,
          contentFingerprint: watchFingerprint,
          members: watchMembers,
          validation: watchValidation,
        },
        runs: privacySafeWatchGateEvidence(watchGateEvidence),
        failureArtifacts: path.join(proofDir, 'watch-gate-<case>.png'),
        claims: {
          provesHumanAttention: false,
          defeatsClientSideTampering: false,
          note: 'Played-range evidence proves the user agent played the media in this attempt. It does not prove a person watched it, and a client-side gate is not a tamper-proof control.',
        },
      },
      boundaries: { suspendDataAccepted: [4095, 4096], suspendDataRejected: [4097] },
      moodle: {
        executed: false,
        reason:
          'Docker is not installed in this environment; no Moodle import or launch proof was fabricated.',
        operatorPath: path.join(root, 'scripts', 'scorm12-moodle-operator.md'),
      },
      claims: { vendorCompatibility: false, scope: 'Local SCORM 1.2 emulator/API topology only.' },
    };
    await writeFile(outputReport, `${JSON.stringify(report, null, 2)}\n`);
    await writeFile(
      outputDiagnostics,
      [
        'Cynario SCORM 1.2 third-party LMS diagnostic bundle',
        `Package: ${outputZip}`,
        `Package SHA-256: ${built.sha256}`,
        `Content fingerprint: ${fingerprint}`,
        `Report: ${outputReport}`,
        'This local proof does not claim vendor compatibility.',
        'For a proprietary LMS: import the ZIP unchanged, launch it as one SCORM 1.2 activity, reproduce the journey, and return the LMS launch/commit error codes plus this report.',
      ].join('\n') + '\n'
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser?.close();
    await server.close();
  }
}

await main();
