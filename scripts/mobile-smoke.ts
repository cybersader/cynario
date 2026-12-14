/**
 * Mobile smoke test — the gate every mobile build wave must pass.
 *
 *   bun run test:mobile              # spawn own dev server, run all widths
 *   bun run test:mobile -- --port 4331 --keep-server
 *   bun scripts/mobile-smoke.ts --url http://localhost:4321   # use a running server
 *
 * What it does: drives the app through Playwright DEVICE PROFILES at 375 / 390 /
 * 412 CSS widths, walks the critical paths (home → builder → scene editor →
 * marketplace), and on each surface asserts:
 *   • no horizontal overflow (page never scrolls sideways)
 *   • no console errors
 *   • key affordances ≥ 44px tappable
 * Screenshots land in a gitignored `.mobile-smoke/` dir.
 *
 * Engine: Chromium mobile emulation with touch (WebKit — the true iOS engine —
 * is preferred but headless WebKit lacks system libs here; see ENGINE_POLICY).
 * The run prints which engine it used, honestly.
 *
 * Honesty contract: a surface that legitimately fails today (the builder is the
 * known gap) gets an ALLOWLIST entry in src/lib/testing/mobileSmoke.ts —
 * reported, dated, reasoned — NOT a deleted assertion. Allowlisted fails are
 * yellow, not red; only un-allowlisted fails set a nonzero exit code.
 */

import {
  chromium,
  webkit,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  VIEWPORTS,
  SURFACES,
  SCENARIO_HOME_FIXTURE_ID,
  ENGINE_POLICY,
  ALLOWLIST,
  isIgnoredConsole,
  isIgnoredResource,
  surfaceUsableResult,
  assertNoHorizontalOverflow,
  assertNoConsoleErrors,
  assertTapTargets,
  applyAllowlist,
  type AssertionName,
  type AssertionResult,
  type AllowlistEntry,
  type Surface,
} from '../src/lib/testing/mobileSmoke.ts';

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4331);
const EXTERNAL_URL = flag('url'); // if given, don't spawn a server
const KEEP_SERVER = hasFlag('keep-server');
const BASE_URL = EXTERNAL_URL ?? `http://localhost:${PORT}`;
const PREFER_WEBKIT = hasFlag('webkit');
const SCENARIO_HOME_FIXTURE_TITLE = 'Scenario Home mobile smoke';
const SCENARIO_HOME_FIXTURE = {
  id: SCENARIO_HOME_FIXTURE_ID,
  version: '2',
  startNodeId: 'start',
  meta: {
    title: SCENARIO_HOME_FIXTURE_TITLE,
    description: 'A deterministic local Scenario used by the permanent mobile smoke matrix.',
    created: '2026-08-24T00:00:00.000Z',
    modified: '2026-08-24T12:00:00.000Z',
    tags: ['mobile smoke', 'local'],
  },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start',
        content: 'Review the local Scenario Home.',
        outputs: [{ id: 'proceed', type: 'button', label: 'Continue', order: 0 }],
      },
    },
    {
      id: 'finish',
      type: 'outcome',
      position: { x: 320, y: 0 },
      data: {
        title: 'Finish',
        content: 'The mobile smoke Scenario is complete.',
        outputs: [],
        outcome: { type: 'success' },
      },
    },
  ],
  edges: [
    {
      id: 'edge-proceed',
      source: 'start',
      target: 'finish',
      sourceHandle: 'proceed',
    },
  ],
};

const SHOT_DIR = path.join(process.cwd(), '.mobile-smoke');
fs.mkdirSync(SHOT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Result model
// ---------------------------------------------------------------------------

interface CellResult {
  surface: string;
  width: number;
  reached: boolean;
  results: AssertionResult[];
  note?: string;
}
const cells: CellResult[] = [];
const firedAllowlist = new Set<AllowlistEntry>();

// ---------------------------------------------------------------------------
// Dev server
// ---------------------------------------------------------------------------

let server: ChildProcess | undefined;

async function isAlive(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { redirect: 'manual' });
    return res.status > 0;
  } catch {
    return false;
  }
}

async function waitForServer(url: string, timeoutMs = 90_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isAlive(url)) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`dev server never became ready at ${url} within ${timeoutMs}ms`);
}

function spawnDev(): void {
  // astro dev directly (skip predev preflight). NOTE: dev-preflight.mjs kills
  // ANY `astro dev` in a cynario cwd regardless of port, so a *sibling* agent
  // running `bun run dev` can SIGTERM this server mid-run — hence the
  // ensureServerAlive() restart guard around the matrix.
  server = spawn('bunx', ['astro', 'dev', '--port', String(PORT)], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  server.stdout?.on('data', (d) => {
    if (process.env.SMOKE_VERBOSE) process.stdout.write(`[dev] ${String(d)}`);
  });
  server.stderr?.on('data', (d) => {
    if (process.env.SMOKE_VERBOSE) process.stderr.write(`[dev!] ${String(d)}`);
  });
}

async function startServer(): Promise<void> {
  if (EXTERNAL_URL) {
    console.log(`→ Using running server at ${EXTERNAL_URL} (not spawning one).`);
    await waitForServer(EXTERNAL_URL);
    return;
  }
  console.log(`→ Spawning dev server on :${PORT} …`);
  spawnDev();
  await waitForServer(BASE_URL);
  console.log(`✓ dev server ready at ${BASE_URL}`);
}

let restarts = 0;
/**
 * Guarantee a live server before a step. If ours was externally killed (e.g. a
 * sibling agent's `bun run dev` → dev-preflight), respawn + re-warm it. Not for
 * EXTERNAL_URL mode (we don't own that server). Returns true if a restart
 * happened (caller may want to re-warm / retry).
 */
async function ensureServerAlive(browser: Browser): Promise<boolean> {
  if (await isAlive(BASE_URL)) return false;
  if (EXTERNAL_URL) {
    console.log('⚠ external server is down and we do not own it — waiting for it to return…');
    await waitForServer(EXTERNAL_URL);
    return false;
  }
  restarts++;
  console.log(
    `⚠ dev server died (likely dev-preflight from a sibling "bun run dev"). Restarting (#${restarts})…`
  );
  try {
    server?.kill('SIGTERM');
  } catch {
    /* already gone */
  }
  spawnDev();
  await waitForServer(BASE_URL);
  await warmup(browser);
  console.log('✓ dev server restarted + re-warmed.');
  return true;
}

function stopServer(): void {
  if (server && !KEEP_SERVER) {
    server.kill('SIGTERM');
    console.log('→ dev server stopped.');
  } else if (server && KEEP_SERVER) {
    console.log(`→ dev server left running on :${PORT} (--keep-server).`);
  }
}

// ---------------------------------------------------------------------------
// Browser / engine
// ---------------------------------------------------------------------------

/**
 * Warm the dev server so Vite finishes pre-bundling deps BEFORE we measure.
 * Astro's dev server pre-optimizes dependencies on first request to a route;
 * an in-flight module served during re-optimization returns 504 "Outdated
 * Optimize Dep" and the island fails to hydrate. That is dev-server warmup
 * noise, not a product fault — so we visit every route once (twice for the
 * heavy client:only builder island), let optimization settle, and only then
 * run the real matrix. A cold real run without this would flake.
 */
async function warmup(browser: Browser): Promise<void> {
  console.log('→ Warming dev server (Vite dep pre-bundling)…');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const routes = ['/', '/builder', '/marketplace'];
  for (const r of routes) {
    try {
      await page.goto(`${BASE_URL}${r}`, { waitUntil: 'networkidle', timeout: 45_000 });
      await page.waitForTimeout(1500);
    } catch {
      /* first hit may 504 during optimize; the reload below clears it */
    }
  }
  // Second pass over the heavy builder route after optimize settled — and
  // actually OPEN the scene editor once. AiryEditor is a *dynamic* import
  // (ScenarioBuilder.svelte:207); its chunk isn't Vite-optimized until first
  // opened, which is exactly why the FIRST measured width used to flake on the
  // scene-editor step. Forcing the import here warms the chunk for all widths.
  try {
    const wp = await ctx.newPage();
    await wp.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 45_000 });
    await wp.waitForTimeout(2000);
    // Mobile arc Wave 1: `mobileMode` defaults to 'lite' (no canvas/Explorer to
    // open) — force Full mode so this warm-up still reaches the graph editor
    // and its dynamic AiryEditor chunk.
    await forceFullMode(wp);
    await openSceneEditor(wp); // triggers the AiryEditor dynamic import
    await wp.waitForTimeout(1500);
    await wp.close();
  } catch {
    /* best-effort warm of the dynamic editor chunk */
  }
  await ctx.close();
  console.log('✓ warmup done.');
}

async function launchBrowser(): Promise<{ browser: Browser; engine: string }> {
  if (PREFER_WEBKIT) {
    try {
      const browser = await webkit.launch();
      return { browser, engine: 'webkit (true iOS engine)' };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
      console.log(`⚠ WebKit unavailable (${msg}). Falling back to Chromium mobile emulation.`);
    }
  }
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  return { browser, engine: `chromium mobile emulation — ${ENGINE_POLICY.note}` };
}

// ---------------------------------------------------------------------------
// Surface driving
// ---------------------------------------------------------------------------

/**
 * Force `settings.mobileMode` to 'full' on the CURRENT page, then reload so the
 * app boots straight into Full authoring (mobile arc Wave 1: `mobileMode`
 * defaults to 'lite', so surfaces that specifically exercise the full graph
 * editor — `builder-full`, `scene-editor` — must switch explicitly first,
 * mirroring the real one-tap mode-switch chip). Same localStorage key
 * `settingsStore.ts` reads (`cynario_settings`); a partial write is safe
 * because `loadSettings()` spread-merges over its defaults.
 */
async function forceFullMode(page: Page): Promise<void> {
  await page.evaluate(() => {
    try {
      const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
      localStorage.setItem('cynario_settings', JSON.stringify({ ...existing, mobileMode: 'full' }));
    } catch {
      /* best-effort */
    }
  });
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
}

/**
 * Force `settings.mobileLandingVariant` (dd-2026-07-12 mobile beginning-page
 * design review) on the CURRENT page, then reload. `mobileMode` already
 * defaults to 'lite' so no separate force is needed — the reload lands
 * straight on the phone shell's Scenes tab with the requested variant.
 */
async function forceLandingVariant(page: Page, variant: 'a' | 'b' | 'c'): Promise<void> {
  await page.evaluate((v) => {
    try {
      const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ ...existing, mobileMode: 'lite', mobileLandingVariant: v })
      );
    } catch {
      /* best-effort */
    }
  }, variant);
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
}

/**
 * Force `settings.mobileSceneDetailVariant` (dd-2026-07-12 game-craft mobile
 * explorations) + land on the Notebook landing, then reload, then open the
 * seeded "Start" scene via its real `aria-label="Open Start"` button — the
 * same tap a user makes — so the Write tab's scene-detail sub-view (the
 * default when a scene opens) is what gets screenshotted/asserted.
 */
async function openMobileSceneDetail(
  page: Page,
  variant: 'radial' | 'thread' | 'checklist'
): Promise<boolean> {
  await page.evaluate((v) => {
    try {
      const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({
          ...existing,
          mobileMode: 'lite',
          mobileLandingVariant: 'a',
          mobileSceneDetailVariant: v,
        })
      );
    } catch {
      /* best-effort */
    }
  }, variant);
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
  try {
    await page.getByRole('button', { name: 'Open Start' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(400);
    return true;
  } catch {
    return false;
  }
}

/**
 * Force the Write editor's bottom-toolbar personality (dd-2026-07-12), land on
 * the Notebook landing's seeded "Start" scene via the Radial detail variant
 * (a stable single center-card selector), then tap that center card to enter
 * the full-screen edit view — the real "open scene → edit" gesture.
 */
async function openMobileWriteEditor(page: Page, toolbar: 'minimal' | 'labeled'): Promise<boolean> {
  await page.evaluate((tb) => {
    try {
      const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({
          ...existing,
          mobileMode: 'lite',
          mobileLandingVariant: 'a',
          mobileSceneDetailVariant: 'radial',
          mobileEditorToolbar: tb,
        })
      );
    } catch {
      /* best-effort */
    }
  }, toolbar);
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
  try {
    await page.getByRole('button', { name: 'Open Start' }).first().click({ timeout: 8000 });
    await page.waitForTimeout(300);
    await page.getByRole('button', { name: /Start/ }).first().click({ timeout: 8000 });
    await page.waitForTimeout(300);
    return true;
  } catch {
    return false;
  }
}

/**
 * Force `settings.mobileScenesSurface: 'explore'` + the given
 * `mobileExploreVariant` (dd-2026-07-12), then land on the Scenes tab, which
 * now renders the Explore surface.
 */
async function openMobileExplore(
  page: Page,
  variant: 'library' | 'grouped' | 'timeline'
): Promise<boolean> {
  await page.evaluate((v) => {
    try {
      const existing = JSON.parse(localStorage.getItem('cynario_settings') || '{}');
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({
          ...existing,
          mobileMode: 'lite',
          mobileScenesSurface: 'explore',
          mobileExploreVariant: v,
        })
      );
    } catch {
      /* best-effort */
    }
  }, variant);
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
  try {
    await page.getByPlaceholder('Search scenes…').first().waitFor({ timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Reach the mobile Play or More tab from the Notebook landing (the default
 * `mobileMode: 'lite'` shell) via the real bottom-tab gesture — same tap a
 * user makes, no localStorage forcing needed since neither surface has an
 * A/B variant of its own.
 */
async function openMobileTab(page: Page, tab: 'play' | 'more'): Promise<boolean> {
  try {
    await page
      .getByRole('button', { name: tab === 'play' ? 'Play' : 'More', exact: true })
      .first()
      .click({ timeout: 8000 });
    await page.waitForTimeout(400);
    return true;
  } catch {
    return false;
  }
}

async function openMobileShare(page: Page): Promise<boolean> {
  if (!(await openMobileTab(page, 'more'))) return false;
  try {
    await page.getByRole('button', { name: 'Share this scenario', exact: true }).click({
      timeout: 8000,
    });
    // Intent gateway (owner-decided 2026-08-02): the roster lives on the Live
    // screen, one tap past the two-intent gateway.
    await page.getByRole('button', { name: 'Work on this together, live' }).click({
      timeout: 8000,
    });
    await page
      .getByRole('list', { name: 'Participants in this live session' })
      .waitFor({ state: 'visible', timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Dismiss the onboarding tour (dd-2026-07-11) exactly as a real user could.
 * The tour's first-open trigger only AUTO-fires at >= the `sm` (640px)
 * breakpoint (dd §9's mobile-cramping question, punted to a later owner
 * pass) — so it never shows at the 375/390/412 measured widths this gate
 * walks. It CAN show during `warmup()`'s dynamic-import-priming pass, whose
 * context uses Playwright's desktop-sized default viewport. Clicking
 * "Skip and explore" is the real Step-0 gesture, not a test-only hook.
 * A no-op (short timeout, swallowed) once the tour isn't showing.
 */
async function dismissOnboardingTour(page: Page): Promise<void> {
  try {
    const skip = page.getByRole('button', { name: 'Skip and explore' });
    await skip.waitFor({ state: 'visible', timeout: 1500 });
    await skip.click({ timeout: 2000 });
  } catch {
    /* tour wasn't showing — nothing to dismiss */
  }
}

/** Try to open the scene editor by opening the seeded "Start" node. */
async function openSceneEditor(page: Page): Promise<boolean> {
  const isOpen = async () =>
    (await page.getByLabel('Scene name').count()) > 0 ||
    (await page.getByRole('tab', { name: 'Write' }).count()) > 0;

  if (await isOpen()) return true;
  await dismissOnboardingTour(page);

  // The builder (client:only Svelte) seeds a "Start" node on mount, and on a
  // phone the default view is the CANVAS (bottom tabs: Explorer / Canvas /
  // More). Wait for the seeded node to render — networkidle resolves before
  // Svelte hydrates + seeds.
  try {
    await page.getByText('Start', { exact: true }).first().waitFor({ timeout: 8000 });
  } catch {
    /* fall through — strategies below still try */
  }

  // Make sure the builder shell is interactive before we drive it — the bottom
  // Explorer tab is a good "hydrated" signal.
  try {
    await page
      .getByRole('button', { name: /explorer/i })
      .first()
      .waitFor({ timeout: 8000 });
  } catch {
    /* strategies still try */
  }

  const strategies: (() => Promise<void>)[] = [
    // Deterministic: switch to the Explorer/outline bottom tab, then a SINGLE
    // tap on the "Start" row opens its editor (selectNodeFromExplorer→openTab).
    // The outline row is a real <button> named "Start" once the tab is visible.
    async () => {
      await page
        .getByRole('button', { name: /explorer/i })
        .first()
        .click({ timeout: 4000 });
      const startRow = page.getByRole('button', { name: 'Start', exact: true }).first();
      await startRow.waitFor({ state: 'visible', timeout: 5000 });
      await startRow.click({ timeout: 4000 });
    },
    // Fallback: double-tap the node card on the canvas (svelte-flow node).
    async () => {
      await page
        .getByRole('button', { name: /^canvas$/i })
        .first()
        .click({ timeout: 3000 });
      const canvasNode = page.locator('.svelte-flow__node').getByText('Start', { exact: true });
      await canvasNode.waitFor({ state: 'visible', timeout: 5000 });
      await canvasNode.dblclick({ timeout: 4000 });
    },
  ];

  // Two rounds — the first measured width can still catch a hydration tail.
  for (let round = 0; round < 2; round++) {
    for (const strat of strategies) {
      try {
        await strat();
        await page.waitForTimeout(700);
        if (await isOpen()) return true;
      } catch {
        /* try next */
      }
    }
    await page.waitForTimeout(500);
  }
  return false;
}

async function probeSurfaceUsability(
  page: Page,
  surface: Surface
): Promise<{ found: boolean; detail: string }> {
  const visible = async (locator: Locator): Promise<boolean> =>
    locator
      .first()
      .isVisible()
      .catch(() => false);

  switch (surface.id) {
    case 'home': {
      const found = await visible(page.getByRole('heading', { level: 1 }));
      return { found, detail: found ? 'home H1 is visible.' : 'home H1 is not visible.' };
    }
    case 'builder': {
      const found = await visible(page.getByRole('button', { name: 'Open Start' }));
      return {
        found,
        detail: found
          ? 'Lightweight Builder exposes the real Open Start control.'
          : 'Lightweight Builder Open Start control is not visible.',
      };
    }
    case 'builder-full': {
      const root = page.locator('[data-scenario-builder]');
      const canvas = page.getByRole('button', { name: 'Canvas', exact: true });
      const found = (await visible(root)) && (await visible(canvas));
      return {
        found,
        detail: found
          ? 'full Builder root and Canvas control are visible.'
          : 'full Builder root or Canvas control is not visible.',
      };
    }
    case 'scene-editor': {
      const sceneName = page.getByLabel('Scene name');
      const writeTab = page.getByRole('tab', { name: 'Write', exact: true });
      const found = (await visible(sceneName)) || (await visible(writeTab));
      return {
        found,
        detail: found
          ? 'Scene editor exposes a Scene name input or Write tab.'
          : 'Scene editor controls are not visible.',
      };
    }
    case 'marketplace': {
      const found = await visible(page.getByPlaceholder('Search titles, topics, publishers…'));
      if (!found) return { found, detail: 'Marketplace search is not visible.' };
      await page.getByRole('button', { name: 'Submit a scenario', exact: true }).tap();
      const picker = page.getByRole('dialog', { name: 'Submit a scenario', exact: true });
      await picker.getByRole('button', { name: /I have a ZIP or public link/ }).tap();
      const review = page.getByRole('dialog', { name: 'Submit a scenario for review' });
      const link = review.getByRole('link', { name: /Open GitHub form/ });
      // Check the handoff without navigating to GitHub or creating a public issue.
      const ready =
        (await visible(link)) &&
        (await link.getAttribute('href')) ===
          'https://github.com/cybersader/cynario/issues/new?template=scenario_submission.yml' &&
        (await visible(review.getByText('Public on GitHub:'))) &&
        (await visible(review.getByText('Best on desktop for ZIPs:')));
      const fallback = review.getByRole('button', { name: /No GitHub account/ });
      const fits = await review.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          !el.querySelector('details')?.open &&
          [...el.querySelectorAll<HTMLElement>('button, a, summary')].every(
            (control) => control.offsetHeight >= 44 && control.offsetWidth >= 44
          )
      );
      await review.getByText('What maintainers check').tap();
      const checklist = await visible(review.getByText(/media permissions/));
      await fallback.tap();
      const feedback = page.getByRole('dialog', { name: 'Send feedback' });
      const blank = (await feedback.locator('textarea').inputValue()) === '';
      await feedback.getByRole('button', { name: 'Close feedback' }).tap();
      const restored = await fallback.evaluate((button) => document.activeElement === button);
      await review.getByRole('button', { name: 'Close', exact: true }).tap();
      return {
        found: ready && fits && checklist && blank && restored,
        detail: `Marketplace handoff=${ready}, fits=${fits}, checklist=${checklist}, blank feedback=${blank}, focus restored=${restored}.`,
      };
    }
    case 'mobile-landing-a':
    case 'mobile-landing-b':
    case 'mobile-landing-c': {
      const start = page.getByText('Start', { exact: true });
      const scenes = page.getByRole('button', { name: 'Scenes', exact: true });
      const found = (await visible(start)) && (await visible(scenes));
      return {
        found,
        detail: found
          ? 'mobile landing exposes the Start Scene and Scenes navigation control.'
          : 'mobile landing Start Scene or Scenes navigation is not visible.',
      };
    }
    case 'mobile-scene-radial':
    case 'mobile-scene-thread':
    case 'mobile-scene-checklist': {
      const title = page.getByText('Start', { exact: true });
      const write = page.getByRole('button', { name: 'Write', exact: true });
      const found = (await visible(title)) && (await visible(write));
      return {
        found,
        detail: found
          ? 'Start Scene detail and Write navigation are visible.'
          : 'Start Scene detail or Write navigation is not visible.',
      };
    }
    case 'mobile-write-editor-minimal':
    case 'mobile-write-editor-labeled': {
      const prose = page.locator('.cm-editor');
      const back = page.getByRole('button', { name: 'Back to scene detail' });
      const found = (await visible(prose)) && (await visible(back));
      return {
        found,
        detail: found
          ? 'Write editor and Back control are visible.'
          : 'Write editor or Back control is not visible.',
      };
    }
    case 'mobile-explore-library':
    case 'mobile-explore-grouped':
    case 'mobile-explore-timeline': {
      const found = await visible(page.getByPlaceholder('Search scenes…'));
      return {
        found,
        detail: found ? 'Explore search is usable.' : 'Explore search is not visible.',
      };
    }
    case 'mobile-play': {
      const restart = page.getByRole('button', { name: 'Restart', exact: true });
      const edit = page.getByRole('button', { name: 'Edit this scene', exact: true });
      const found = (await visible(restart)) && (await visible(edit));
      return {
        found,
        detail: found
          ? 'Play tab exposes Restart and Edit this scene controls.'
          : 'Play tab controls are not visible.',
      };
    }
    case 'mobile-more': {
      const found = await visible(page.getByRole('button', { name: 'Full editor', exact: true }));
      return {
        found,
        detail: found
          ? 'More tab exposes Full editor.'
          : 'More tab Full editor control is not visible.',
      };
    }
    case 'mobile-share': {
      const found = await visible(
        page.getByRole('list', { name: 'Participants in this live session' })
      );
      return {
        found,
        detail: found
          ? 'Share participant roster is visible.'
          : 'Share participant roster is not visible.',
      };
    }
    case 'scenario-home': {
      const found = await visible(
        page.getByRole('heading', { level: 1, name: SCENARIO_HOME_FIXTURE_TITLE })
      );
      return {
        found,
        detail: found ? 'Scenario Home title is visible.' : 'Scenario Home title is not visible.',
      };
    }
    default:
      return { found: false, detail: 'No usability probe is defined for this required surface.' };
  }
}

async function driveSurface(
  context: BrowserContext,
  page: Page,
  surface: Surface,
  width: number,
  consoleErrors: string[]
): Promise<CellResult> {
  let reached = true;
  let note: string | undefined;

  // Reset the console-error buffer for THIS surface visit.
  consoleErrors.length = 0;

  try {
    if (surface.id === 'scenario-home') {
      if (!surface.path) throw new Error('Scenario Home smoke surface needs a path');
      await page.addInitScript(
        ({ id, value }) => {
          try {
            localStorage.setItem('cynario_scenario_index', JSON.stringify([id]));
            localStorage.setItem(`cynario_scenario_${id}`, JSON.stringify(value));
          } catch {
            // The script may run once against an opaque initial document before navigation.
          }
        },
        { id: SCENARIO_HOME_FIXTURE_ID, value: SCENARIO_HOME_FIXTURE }
      );
      await page.goto(`${BASE_URL}${surface.path}`, {
        waitUntil: 'networkidle',
        timeout: 30_000,
      });
      await page
        .getByRole('heading', { level: 1, name: SCENARIO_HOME_FIXTURE_TITLE })
        .waitFor({ state: 'visible', timeout: 8000 });
    } else if (surface.path) {
      await page.goto(`${BASE_URL}${surface.path}`, { waitUntil: 'networkidle', timeout: 30_000 });
    } else if (surface.id === 'builder-full') {
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      await forceFullMode(page);
      // clear the initial nav's + the forced reload's console noise
      consoleErrors.length = 0;
    } else if (surface.id === 'scene-editor') {
      // Reached by interaction from the builder, in FULL mode (the graph editor
      // — Lite mode has no canvas/node to open).
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      await forceFullMode(page);
      // clear the navigation's console noise before the interaction
      consoleErrors.length = 0;
      reached = await openSceneEditor(page);
      if (!reached) note = 'could not open the scene editor (no Start node reachable on touch)';
    } else if (
      surface.id === 'mobile-landing-a' ||
      surface.id === 'mobile-landing-b' ||
      surface.id === 'mobile-landing-c'
    ) {
      const variant = surface.id.slice(-1) as 'a' | 'b' | 'c';
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      await forceLandingVariant(page, variant);
      consoleErrors.length = 0;
    } else if (
      surface.id === 'mobile-scene-radial' ||
      surface.id === 'mobile-scene-thread' ||
      surface.id === 'mobile-scene-checklist'
    ) {
      const variant = surface.id.slice('mobile-scene-'.length) as 'radial' | 'thread' | 'checklist';
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      reached = await openMobileSceneDetail(page, variant);
      if (!reached) note = 'could not open the seeded Start scene from the Notebook landing';
      consoleErrors.length = 0;
    } else if (
      surface.id === 'mobile-write-editor-minimal' ||
      surface.id === 'mobile-write-editor-labeled'
    ) {
      const toolbar = surface.id.endsWith('minimal') ? 'minimal' : 'labeled';
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      reached = await openMobileWriteEditor(page, toolbar);
      if (!reached) note = 'could not reach the full-screen Write editor from the Start scene';
      consoleErrors.length = 0;
    } else if (
      surface.id === 'mobile-explore-library' ||
      surface.id === 'mobile-explore-grouped' ||
      surface.id === 'mobile-explore-timeline'
    ) {
      const variant = surface.id.slice('mobile-explore-'.length) as
        | 'library'
        | 'grouped'
        | 'timeline';
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      reached = await openMobileExplore(page, variant);
      if (!reached) note = 'could not reach the Explore surface';
      consoleErrors.length = 0;
    } else if (surface.id === 'mobile-play' || surface.id === 'mobile-more') {
      const tab = surface.id === 'mobile-play' ? 'play' : 'more';
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      reached = await openMobileTab(page, tab);
      if (!reached) note = `could not reach the mobile ${tab} tab`;
      consoleErrors.length = 0;
    } else if (surface.id === 'mobile-share') {
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      reached = await openMobileShare(page);
      if (!reached) note = 'could not open Share from the mobile More tab';
      consoleErrors.length = 0;
    }
    // let layout settle + fonts load
    await page.waitForTimeout(700);
  } catch (e: unknown) {
    reached = false;
    note = `navigation failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`;
  }

  // Screenshot regardless — a picture of the failure is worth keeping.
  try {
    await page.screenshot({
      path: path.join(SHOT_DIR, `${surface.id}-${width}.png`),
      fullPage: false,
    });
  } catch {
    /* ignore screenshot errors */
  }

  const results: AssertionResult[] = [];
  for (const name of surface.assertions) {
    let raw: AssertionResult;
    if (name === 'surfaceUsable') {
      if (!reached) {
        raw = surfaceUsableResult(false, `NOT REACHED: ${note ?? 'surface navigation failed.'}`);
      } else {
        const { found, detail } = await probeSurfaceUsability(page, surface);
        raw = surfaceUsableResult(found, detail);
      }
    } else if (!reached) {
      raw = { name, status: 'skip', detail: 'surface not reached; usability assertion failed' };
    } else if (name === 'noConsoleErrors') {
      raw = assertNoConsoleErrors([...consoleErrors]);
    } else if (name === 'noHorizontalOverflow') {
      raw = await assertNoHorizontalOverflow(page);
    } else if (name === 'tapTargets') {
      raw = await assertTapTargets(page);
    } else {
      raw = { name: name as AssertionName, status: 'skip', detail: 'unknown assertion' };
    }
    const { result, firedAllowlist: fired } = applyAllowlist(raw, surface.id, width);
    if (fired) firedAllowlist.add(fired);
    results.push(result);
  }

  return { surface: surface.label, width, reached, results, note };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const ICON: Record<string, string> = {
  pass: '✓',
  fail: '✗',
  allowlisted: '~',
  skip: '·',
};

function report(): number {
  console.log('\n' + '='.repeat(72));
  console.log('MOBILE SMOKE — RESULTS');
  console.log('='.repeat(72));

  let hardFails = 0;
  let allowed = 0;

  for (const cell of cells) {
    const head = `${cell.surface}  @${cell.width}px${cell.reached ? '' : '  [NOT REACHED]'}`;
    console.log(`\n${head}`);
    if (cell.note) console.log(`   note: ${cell.note}`);
    for (const r of cell.results) {
      console.log(`   ${ICON[r.status] ?? '?'} ${r.name}: ${r.detail}`);
      if (r.status === 'fail') hardFails++;
      if (r.status === 'allowlisted') allowed++;
    }
  }

  // Allowlist hygiene: flag entries that never fired (surface may be fixed).
  const unused = ALLOWLIST.filter((e) => !firedAllowlist.has(e));
  if (unused.length) {
    console.log('\n' + '-'.repeat(72));
    console.log('ALLOWLIST HYGIENE — entries that did NOT fire (candidate for removal):');
    for (const e of unused) {
      console.log(`   • ${e.surface}/${e.assertion} (added ${e.added}) — ${e.reason.slice(0, 80)}`);
    }
  }

  console.log('\n' + '='.repeat(72));
  console.log(
    `SUMMARY: ${hardFails} hard fail(s), ${allowed} allowlisted (known-bad), ` +
      `${cells.length} surface×width cells. Screenshots → ${path.relative(process.cwd(), SHOT_DIR)}/`
  );
  console.log('='.repeat(72));

  if (hardFails > 0) {
    console.log('\n✗ FAIL — un-allowlisted assertions failed (see ✗ above).');
    return 1;
  }
  console.log('\n✓ GREEN — every un-allowlisted assertion passed at all tested widths.');
  return 0;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await startServer();
  const { browser, engine } = await launchBrowser();
  console.log(`→ Engine: ${engine}`);
  console.log(`→ Widths: ${VIEWPORTS.map((v) => `${v.width}(${v.label})`).join(', ')}\n`);

  try {
    await warmup(browser);

    for (const vp of VIEWPORTS) {
      await ensureServerAlive(browser); // sibling `bun run dev` may have killed it
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.deviceScaleFactor,
        isMobile: true,
        hasTouch: true,
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        // A failed-resource console error is URL-less; it is tracked precisely
        // by the response listener below (which knows the URL), so drop the
        // duplicate generic line here.
        if (text.includes('Failed to load resource')) return;
        if (!isIgnoredConsole(text)) consoleErrors.push(text);
      });
      page.on('pageerror', (err) => consoleErrors.push(err.message));
      // Track failed HTTP responses BY URL so known static-asset 404s
      // (manifest.json, favicon) are ignored precisely while a real missing
      // chunk / broken API call still fails the run.
      page.on('response', (res) => {
        const status = res.status();
        if (status >= 400 && !isIgnoredResource(res.url())) {
          consoleErrors.push(`HTTP ${status} ${res.url()}`);
        }
      });

      for (const surface of SURFACES) {
        let cell = await driveSurface(context, page, surface, vp.width, consoleErrors);
        // If the server was killed mid-surface, restart it and re-drive once so a
        // sibling agent's dev-server churn doesn't produce a false failure.
        if (
          !cell.reached &&
          /REFUSED|ECONNREFUSED|not ready/i.test(cell.note ?? '') &&
          (await ensureServerAlive(browser))
        ) {
          cell = await driveSurface(context, page, surface, vp.width, consoleErrors);
        }
        // Interaction-reached surfaces (the scene editor) can flake on the FIRST
        // measured width while the app's dynamic chunks finish warming — one
        // deterministic retry on the (alive) server clears it.
        if (!cell.reached && surface.path === null && (await isAlive(BASE_URL))) {
          await page.waitForTimeout(800);
          const retry = await driveSurface(context, page, surface, vp.width, consoleErrors);
          if (retry.reached) cell = retry;
        }
        cells.push(cell);
        const worst = cell.results.some((r) => r.status === 'fail')
          ? '✗'
          : cell.results.some((r) => r.status === 'allowlisted')
            ? '~'
            : cell.reached
              ? '✓'
              : '·';
        console.log(`  ${worst} ${surface.label} @${vp.width}`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
    stopServer();
  }

  const code = report();
  process.exit(code);
}

main().catch((e) => {
  console.error('FATAL:', e);
  stopServer();
  process.exit(2);
});
