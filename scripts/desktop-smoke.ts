/**
 * Desktop smoke test — the gate every desktop build must pass.
 *
 *   bun run test:smoke                # spawn own dev server
 *   bun run test:smoke -- --port 4341 --keep-server
 *   bun scripts/desktop-smoke.ts --url http://localhost:4321   # use a running server
 *
 * Why this exists: two dev-server-staleness / stale-rename regressions broke
 * "the editor doesn't open" in one week while unit suites stayed green — a
 * live audit caught the first, nothing automated caught the second. Green
 * unit tests prove the logic is right; they don't prove the app boots in a
 * real browser. This does, at the one profile that matters most: a normal
 * desktop viewport driving the actual critical path.
 *
 * What it does: spawns its own `astro dev` server on a distinct port, warms
 * Vite's dep pre-bundling, then at 1280×800 (Chromium) walks home → builder →
 * double-click the seeded "Start" node → scene editor (markup pane + base
 * lens rail) → preview pane (same persistent split) → marketplace. Each
 * surface asserts zero console errors (URL-aware ignore list, shared with the
 * mobile gate) and that its key surface is actually on screen via resilient
 * (role/label/text) selectors — not brittle CSS classes.
 *
 * Architecture mirrors `scripts/mobile-smoke.ts` + `src/lib/testing/mobileSmoke.ts`
 * (mobile arc, 2026-07-11): a pure policy module (`src/lib/testing/desktopSmoke.ts`)
 * plus this runner. The dev-server spawn/restart-guard dance is factored into
 * `src/lib/testing/devServer.ts` (new, shared going forward) so this runner
 * doesn't reimplement it inline — mobile-smoke.ts is untouched.
 *
 * Honesty contract: a surface that legitimately can't pass yet gets a dated,
 * reasoned entry in `DESKTOP_ALLOWLIST` (src/lib/testing/desktopSmoke.ts) —
 * never a deleted assertion. It starts empty; entries should be rare.
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import {
  DESKTOP_VIEWPORT,
  DESKTOP_SURFACES,
  DESKTOP_ALLOWLIST,
  isIgnoredConsole,
  isIgnoredResource,
  assertNoConsoleErrors,
  surfaceUsableResult,
  applyDesktopAllowlist,
  type AssertionResult,
  type DesktopAllowlistEntry,
  type DesktopSurface,
} from '../src/lib/testing/desktopSmoke.ts';

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4341); // distinct from mobile's 4331
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');

const SHOT_DIR = path.join(process.cwd(), '.desktop-smoke');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

// ---------------------------------------------------------------------------
// Result model
// ---------------------------------------------------------------------------

interface CellResult {
  id: DesktopSurface['id'];
  surface: string;
  reached: boolean;
  results: AssertionResult[];
  note?: string;
}
const cells: CellResult[] = [];
const firedAllowlist = new Set<DesktopAllowlistEntry>();

// ---------------------------------------------------------------------------
// Warmup
// ---------------------------------------------------------------------------

/**
 * Warm the dev server so Vite finishes pre-bundling deps AND the builder's
 * dynamically-imported AiryEditor chunk BEFORE we measure — same rationale as
 * mobile-smoke.ts's warmup (see its comment): a cold first hit flakes.
 */
async function warmup(browser: Browser): Promise<void> {
  console.log('→ Warming dev server (Vite dep pre-bundling)…');
  const ctx = await browser.newContext({
    viewport: { width: DESKTOP_VIEWPORT.width, height: DESKTOP_VIEWPORT.height },
  });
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
  try {
    const wp = await ctx.newPage();
    await wp.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 45_000 });
    await wp.waitForTimeout(2000);
    await openSceneEditor(wp); // triggers the AiryEditor dynamic import
    await wp.waitForTimeout(1500);
    await wp.close();
  } catch {
    /* best-effort warm of the dynamic editor chunk */
  }
  await ctx.close();
  console.log('✓ warmup done.');
}

// ---------------------------------------------------------------------------
// Surface driving
// ---------------------------------------------------------------------------

/** Is the scene editor open? Same signal mobile-smoke uses — the aria-labeled
 * Scene-name input renders regardless of viewport width. */
async function isSceneEditorOpen(page: Page): Promise<boolean> {
  return (await page.getByLabel('Scene name').count()) > 0;
}

/**
 * Open the scene editor by double-clicking the seeded "Start" node on the
 * canvas — the primary desktop interaction this gate exercises. The Explorer
 * outline row is a docked pane on desktop (not a bottom-tab like mobile), so
 * it doubles as a resilient fallback if the canvas double-click ever misses
 * (e.g. the node hasn't laid out yet).
 */
/**
 * Dismiss the onboarding tour (dd-2026-07-11) exactly as a real user could — a
 * fresh browser context has never saved a scenario, so the tour's first-open
 * trigger fires the instant `/builder` mounts, and its dim spotlight sits over
 * the whole canvas including the Start node this smoke needs to double-click.
 * Clicking "Skip and explore" is the real Step-0 gesture, not a test-only
 * hook — it's the same kill switch any genuinely-first user would reach for.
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

async function openSceneEditor(page: Page): Promise<boolean> {
  if (await isSceneEditorOpen(page)) return true;
  await dismissOnboardingTour(page);

  try {
    await page.getByText('Start', { exact: true }).first().waitFor({ timeout: 8000 });
  } catch {
    /* fall through — strategies below still try */
  }

  const strategies: (() => Promise<void>)[] = [
    // Primary: double-click the "Start" node card on the canvas.
    async () => {
      const canvasNode = page.locator('.svelte-flow__node').getByText('Start', { exact: true });
      await canvasNode.waitFor({ state: 'visible', timeout: 5000 });
      await canvasNode.dblclick({ timeout: 4000 });
    },
    // Fallback: the docked Explorer outline row (a real <button> "Start").
    async () => {
      const startRow = page.getByRole('button', { name: 'Start', exact: true }).first();
      await startRow.waitFor({ state: 'visible', timeout: 5000 });
      await startRow.click({ timeout: 4000 });
    },
  ];

  for (let round = 0; round < 2; round++) {
    for (const strat of strategies) {
      try {
        await strat();
        await page.waitForTimeout(700);
        if (await isSceneEditorOpen(page)) return true;
      } catch {
        /* try next */
      }
    }
    await page.waitForTimeout(500);
  }
  return false;
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (Object.is(actual, expected)) return;
  throw new Error(
    `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );
}

function assertList(actual: string[], expected: string[], message: string): void {
  if (actual.length === expected.length && actual.every((value, i) => value === expected[i]))
    return;
  throw new Error(
    `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`
  );
}

async function readHistoryDepths(page: Page): Promise<{ undo: number; redo: number }> {
  const panel = page.locator('.debug-panel');
  const readDepth = async (label: 'Undo' | 'Redo'): Promise<number> => {
    const text =
      (await panel
        .locator('.status-row')
        .filter({ hasText: `${label} Stack:` })
        .textContent()) ?? '';
    const match = text.match(/(\d+) operations/);
    if (!match)
      throw new Error(
        `could not parse ${label.toLowerCase()} stack depth from ${JSON.stringify(text)}`
      );
    return Number(match[1]);
  };
  return { undo: await readDepth('Undo'), redo: await readDepth('Redo') };
}

async function readHistoryTypes(page: Page, stack: 'undo' | 'redo'): Promise<string[]> {
  const heading = stack === 'undo' ? 'Undo Stack (newest first)' : 'Redo Stack';
  return page
    .locator('.debug-panel')
    .getByText(heading, { exact: true })
    .locator('..')
    .locator('.op-type')
    .allTextContents();
}

async function assertHistory(
  page: Page,
  undo: number,
  redo: number,
  expectedUndoTypes: string[] = [],
  expectedRedoTypes: string[] = []
): Promise<void> {
  const depths = await readHistoryDepths(page);
  assertEqual(depths.undo, undo, 'undo stack depth');
  assertEqual(depths.redo, redo, 'redo stack depth');
  assertList(await readHistoryTypes(page, 'undo'), expectedUndoTypes, 'undo operation types');
  assertList(await readHistoryTypes(page, 'redo'), expectedRedoTypes, 'redo operation types');
}

async function waitForTitleValue(page: Page, expected: string): Promise<void> {
  await page.waitForFunction(
    (value) =>
      (document.querySelector('input[aria-label="Scene name"]') as HTMLInputElement | null)
        ?.value === value,
    expected
  );
}

async function openRenameThroughExplorerF2(page: Page, currentTitle: string): Promise<void> {
  const renameButton = page.getByRole('button', { name: `Rename ${currentTitle}`, exact: true });
  await renameButton.waitFor({ state: 'visible', timeout: 8000 });
  const sceneRow = renameButton.locator('..').locator('button').first();
  await sceneRow.focus();
  await page.keyboard.press('F2');

  const title = page.getByLabel('Scene name');
  await title.waitFor({ state: 'visible', timeout: 8000 });
  assertEqual(
    await title.evaluate((input) => document.activeElement === input),
    true,
    'Scene name focus after Explorer F2'
  );
}

async function openDebugPanel(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+Shift+D');
  await page.getByText('Debug Panel', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
}

async function withFreshRenamePage(
  browser: Browser,
  caseName: string,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: DESKTOP_VIEWPORT.width, height: DESKTOP_VIEWPORT.height },
  });
  const page = await context.newPage();
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (!text.includes('Failed to load resource') && !isIgnoredConsole(text))
      consoleErrors.push(text);
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400 && !isIgnoredResource(res.url())) {
      consoleErrors.push(`HTTP ${res.status()} ${res.url()}`);
    }
  });

  try {
    await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
    await dismissOnboardingTour(page);
    await openDebugPanel(page);
    await assertHistory(page, 0, 0);
    await run(page);
    assertList(consoleErrors, [], `${caseName} console errors`);
    console.log(`  ✓ ${caseName}`);
  } catch (error) {
    await page.screenshot({
      path: path.join(
        SHOT_DIR,
        `scene-rename-${caseName.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
      ),
      fullPage: false,
    });
    throw error;
  } finally {
    await context.close();
  }
}

/** Real-keyboard regression for the focus-dependent Scene rename undo bug. */
/**
 * The tablet band (768–1023) collapses BOTH rails to their slim rails, and
 * neither smoke covered that width — which is how an inert expand handle
 * shipped twice (owner, 2026-08-19: "I cannot click them to expand them").
 *
 * Clicks for real. An earlier probe fell back to dispatching the event when the
 * click failed actionability, and that is exactly how a control that was hidden
 * behind `md:hidden` passed as working: if Playwright cannot click it, neither
 * can the author. No `force`, no dispatchEvent.
 */
async function runTabletRailChecks(browser: Browser): Promise<void> {
  console.log('→ Tablet-band rails (768–1023)…');

  for (const width of [900, 800]) {
    const context = await browser.newContext({ viewport: { width, height: 850 } });
    const page = await context.newPage();
    try {
      await page.goto(`${harness.baseUrl}/builder`, { waitUntil: 'networkidle' });
      await dismissOnboardingTour(page);
      if (!(await openSceneEditor(page))) throw new Error(`editor did not open at ${width}px`);

      for (const [rail, which] of [
        ['Inspector', 'last'],
        ['Explorer', 'first'],
      ] as const) {
        const aside = page.locator('aside')[which]();
        const widthOf = () => aside.evaluate((e) => (e as HTMLElement).offsetWidth);
        const before = await widthOf();

        const expand = page
          .getByRole('button', { name: `Expand the ${rail}`, exact: true })
          .first();
        assertEqual(await expand.count(), 1, `${width}px: one Expand-the-${rail} control`);
        assertEqual(await expand.isVisible(), true, `${width}px: ${rail} expander is visible`);
        await expand.click({ timeout: 5000 });
        await page.waitForTimeout(400);

        const after = await widthOf();
        if (after <= before) {
          throw new Error(
            `${width}px: clicking Expand the ${rail} did nothing (${before}px → ${after}px)`
          );
        }
      }
      console.log(`  ✓ ${width}px — both rails expand on a real click`);
    } finally {
      await context.close();
    }
  }
}

async function runSceneRenameUndoChecks(browser: Browser): Promise<void> {
  console.log('→ Scene rename keyboard history…');

  await withFreshRenamePage(browser, 'dirty native undo and clean graph history', async (page) => {
    await openRenameThroughExplorerF2(page, 'Start');
    const title = page.getByLabel('Scene name');

    await page.keyboard.press('ControlOrMeta+a');
    // One native edit avoids Chromium splitting per-key typing into several undo steps under load.
    await page.keyboard.insertText('Draft rename');
    assertEqual(await title.inputValue(), 'Draft rename', 'dirty title draft');
    await page.getByRole('button', { name: 'Rename Start', exact: true }).waitFor();
    await assertHistory(page, 0, 0);

    await page.keyboard.press('ControlOrMeta+z');
    await waitForTitleValue(page, 'Start');
    await page.getByRole('button', { name: 'Rename Start', exact: true }).waitFor();
    await assertHistory(page, 0, 0);

    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Blur renamed');
    await page.getByText('Authoring mode', { exact: true }).click();
    await page.getByRole('button', { name: 'Rename Blur renamed', exact: true }).waitFor();
    await assertHistory(page, 1, 0, ['node:update']);

    await title.focus();
    await page.keyboard.press('ControlOrMeta+z');
    await waitForTitleValue(page, 'Start');
    await page.getByRole('button', { name: 'Rename Start', exact: true }).waitFor();
    await assertHistory(page, 0, 1, [], ['node:update']);
    assertEqual(
      await title.evaluate((input) => document.activeElement === input),
      false,
      'clean undo blurs title input'
    );

    await title.focus();
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await waitForTitleValue(page, 'Blur renamed');
    await assertHistory(page, 1, 0, ['node:update']);
    assertEqual(
      await title.evaluate((input) => document.activeElement === input),
      false,
      'clean Shift+Z redo blurs title input'
    );

    await title.focus();
    await page.keyboard.press('ControlOrMeta+z');
    await waitForTitleValue(page, 'Start');
    await assertHistory(page, 0, 1, [], ['node:update']);
    await title.focus();
    await page.keyboard.press('ControlOrMeta+y');
    await waitForTitleValue(page, 'Blur renamed');
    await assertHistory(page, 1, 0, ['node:update']);
    assertEqual(
      await title.evaluate((input) => document.activeElement === input),
      false,
      'clean Y redo blurs title input'
    );
  });

  await withFreshRenamePage(browser, 'Enter commits one operation', async (page) => {
    await openRenameThroughExplorerF2(page, 'Start');
    const title = page.getByLabel('Scene name');
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('Enter renamed');
    await assertHistory(page, 0, 0);

    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Rename Enter renamed', exact: true }).waitFor();
    assertEqual(
      await title.evaluate((input) => document.activeElement === input),
      false,
      'Enter blurs title input'
    );
    await assertHistory(page, 1, 0, ['node:update']);

    await page.keyboard.press('ControlOrMeta+z');
    await waitForTitleValue(page, 'Start');
    await assertHistory(page, 0, 1, [], ['node:update']);
  });

  await withFreshRenamePage(
    browser,
    'CodeMirror undo stays local and canvas undo is graph history',
    async (page) => {
      await openRenameThroughExplorerF2(page, 'Start');
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type('CodeMirror rename');

      const prose = page.locator('[data-testid="scene-prose-editor"] .cm-content');
      await prose.click();
      await page.getByRole('button', { name: 'Rename CodeMirror rename', exact: true }).waitFor();
      await assertHistory(page, 1, 0, ['node:update']);

      const before = (await prose.textContent()) ?? '';
      await page.keyboard.type('x');
      const typed = (await prose.textContent()) ?? '';
      if (typed === before) throw new Error('CodeMirror marker character was not inserted');
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForFunction(
        ({ selector, value }) => document.querySelector(selector)?.textContent === value,
        { selector: '[data-testid="scene-prose-editor"] .cm-content', value: before }
      );
      await page.waitForTimeout(650);
      await page.getByRole('button', { name: 'Rename CodeMirror rename', exact: true }).waitFor();
      await assertHistory(page, 1, 0, ['node:update']);

      await page.getByRole('tab', { name: 'Canvas', exact: true }).click();
      const pane = page.locator('.svelte-flow__pane');
      await pane.waitFor({ state: 'visible', timeout: 5000 });
      await pane.click({ position: { x: 20, y: 20 } });
      await page.keyboard.press('ControlOrMeta+z');
      await page.getByRole('button', { name: 'Rename Start', exact: true }).waitFor();
      await assertHistory(page, 0, 1, [], ['node:update']);
    }
  );
}

/** Resilient per-surface presence probe. Returns { found, detail }. */
async function probeSurface(
  page: Page,
  surface: DesktopSurface
): Promise<{ found: boolean; detail: string }> {
  switch (surface.id) {
    case 'home': {
      const found = (await page.getByRole('heading', { level: 1 }).count()) > 0;
      return { found, detail: found ? 'h1 heading present.' : 'no h1 heading found.' };
    }
    case 'builder': {
      const found = (await page.getByLabel('Explorer').count()) > 0;
      return {
        found,
        detail: found ? 'Explorer pane present.' : 'Explorer pane not found (builder shell dead?).',
      };
    }
    case 'scene-editor': {
      // Under the shipped `preview-tab` topology (owner decision 2026-08-15) a
      // prose Scene opens with the Preview active, so the lens rail is REACHABLE
      // rather than visible at rest. The assertion therefore proves the stronger
      // thing: the Inspector tab exists AND actually reveals the Paths lens. A rail
      // that cannot be reached is exactly the tabbed-inspector failure this
      // topology had to avoid.
      const markup = (await page.getByRole('group', { name: 'Markup view' }).count()) > 0;
      const cm = (await page.locator('.cm-editor').count()) > 0;

      let lensRail = (await page.getByRole('button', { name: /^Paths/ }).count()) > 0;
      let via = 'visible at rest';
      if (!lensRail) {
        const inspect = page
          .locator('[data-preview-tab-rail] button', { hasText: /^Inspector$/ })
          .first();
        if (await inspect.count()) {
          await inspect.click().catch(() => {});
          await page.waitForTimeout(500);
          lensRail = (await page.getByRole('button', { name: /^Paths/ }).count()) > 0;
          via = 'revealed by the Inspector tab';
        }
      }

      const found = markup && cm && lensRail;
      return {
        found,
        detail: found
          ? `markup pane (Markup view group + CodeMirror) present; lens rail (Paths tab) ${via}.`
          : `missing: ${[
              !markup && 'markup-view group',
              !cm && 'CodeMirror editor',
              !lensRail && 'lens rail (Paths tab, incl. behind the Inspector tab)',
            ]
              .filter(Boolean)
              .join(', ')}.`,
      };
    }
    case 'preview': {
      const found = (await page.getByText('Player preview').count()) > 0;
      return {
        found,
        detail: found ? '"Player preview" pane present.' : 'preview pane not found.',
      };
    }
    case 'marketplace': {
      const found = (await page.getByPlaceholder('Search titles, topics, publishers…').count()) > 0;
      return {
        found,
        detail: found ? 'search box present.' : 'marketplace search box not found.',
      };
    }
    default:
      return { found: false, detail: 'unknown surface' };
  }
}

async function driveSurface(
  page: Page,
  surface: DesktopSurface,
  consoleErrors: string[]
): Promise<CellResult> {
  let reached = true;
  let note: string | undefined;

  consoleErrors.length = 0;

  try {
    if (surface.path) {
      await page.goto(`${BASE_URL}${surface.path}`, { waitUntil: 'networkidle', timeout: 30_000 });
      await page.waitForTimeout(700);
    } else if (surface.id === 'scene-editor') {
      await page.goto(`${BASE_URL}/builder`, { waitUntil: 'networkidle', timeout: 30_000 });
      consoleErrors.length = 0; // drop the navigation's own console noise
      reached = await openSceneEditor(page);
      if (!reached) note = 'could not open the scene editor (no Start node reachable).';
      await page.waitForTimeout(700);
    } else if (surface.id === 'preview') {
      // Already on-screen once the scene editor opened (persistent split) —
      // reached iff the scene editor is (still) open right now.
      reached = await isSceneEditorOpen(page);
      if (!reached) note = 'scene editor was not open; preview pane has nothing to show.';
    }
  } catch (e: unknown) {
    reached = false;
    note = `navigation failed: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`;
  }

  try {
    await page.screenshot({
      path: path.join(SHOT_DIR, `${surface.id}.png`),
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
        const { found, detail } = await probeSurface(page, surface);
        raw = surfaceUsableResult(found, detail);
      }
    } else if (!reached) {
      raw = { name, status: 'skip', detail: 'surface not reached; usability assertion failed' };
    } else if (name === 'noConsoleErrors') {
      raw = assertNoConsoleErrors([...consoleErrors]);
    } else {
      raw = { name, status: 'skip', detail: 'unknown assertion' };
    }
    const { result, firedAllowlist: fired } = applyDesktopAllowlist(raw, surface.id);
    if (fired) firedAllowlist.add(fired);
    results.push(result);
  }

  return { id: surface.id, surface: surface.label, reached, results, note };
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
  console.log('DESKTOP SMOKE — RESULTS');
  console.log('='.repeat(72));

  let hardFails = 0;
  let allowed = 0;

  for (const cell of cells) {
    const head = `${cell.surface}${cell.reached ? '' : '  [NOT REACHED]'}`;
    console.log(`\n${head}`);
    if (cell.note) console.log(`   note: ${cell.note}`);
    for (const r of cell.results) {
      console.log(`   ${ICON[r.status] ?? '?'} ${r.name}: ${r.detail}`);
      if (r.status === 'fail') hardFails++;
      if (r.status === 'allowlisted') allowed++;
    }
  }

  const unused = DESKTOP_ALLOWLIST.filter((e) => !firedAllowlist.has(e));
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
      `${cells.length} surface cell(s). Screenshots → ${path.relative(process.cwd(), SHOT_DIR)}/`
  );
  console.log('='.repeat(72));

  if (hardFails > 0) {
    console.log('\n✗ FAIL — un-allowlisted assertions failed (see ✗ above).');
    return 1;
  }
  console.log('\n✓ GREEN — every un-allowlisted assertion passed.');
  return 0;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  await harness.start();
  const browser: Browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  console.log(`→ Engine: chromium (desktop)`);
  console.log(`→ Viewport: ${DESKTOP_VIEWPORT.width}x${DESKTOP_VIEWPORT.height}\n`);

  let context: BrowserContext | undefined;
  try {
    await warmup(browser);
    await runSceneRenameUndoChecks(browser);
    await runTabletRailChecks(browser);

    context = await browser.newContext({
      viewport: { width: DESKTOP_VIEWPORT.width, height: DESKTOP_VIEWPORT.height },
    });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (text.includes('Failed to load resource')) return;
      if (!isIgnoredConsole(text)) consoleErrors.push(text);
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 400 && !isIgnoredResource(res.url())) {
        consoleErrors.push(`HTTP ${status} ${res.url()}`);
      }
    });

    for (const surface of DESKTOP_SURFACES) {
      await harness.ensureAlive(() => warmup(browser));
      let cell = await driveSurface(page, surface, consoleErrors);
      if (
        !cell.reached &&
        /REFUSED|ECONNREFUSED|not ready/i.test(cell.note ?? '') &&
        (await harness.ensureAlive(() => warmup(browser)))
      ) {
        cell = await driveSurface(page, surface, consoleErrors);
      }
      // The scene editor (reached by interaction) can flake on a still-warming
      // dynamic chunk — one deterministic retry on the (alive) server clears it.
      if (!cell.reached && surface.path === null && (await harness.isAlive())) {
        await page.waitForTimeout(800);
        const retry = await driveSurface(page, surface, consoleErrors);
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
      console.log(`  ${worst} ${surface.label}`);
    }
  } finally {
    await context?.close();
    await browser.close();
    harness.stop();
  }

  const code = report();
  process.exit(code);
}

main().catch((e) => {
  console.error('FATAL:', e);
  harness.stop();
  process.exit(2);
});
