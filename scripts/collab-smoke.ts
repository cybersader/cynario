/**
 * Live-collaboration smoke test — a REUSABLE two(+)-browser-context harness.
 *
 *   bun scripts/collab-smoke.ts                     # spawn own dev server, 2 contexts
 *   bun scripts/collab-smoke.ts --contexts 3         # spawn 3 joined contexts
 *   bun scripts/collab-smoke.ts --against http://localhost:4321   # use a running server
 *   bun scripts/collab-smoke.ts --port 4351 --keep-server
 *
 * What it does: spawns N independent Playwright browser contexts (each its own
 * cookie jar / storage — a real "different browser" simulation, not just N
 * tabs sharing state), drives context 0 to the builder, looks for a
 * live-session start action, and:
 *
 *   - IF FOUND (the collaboration feature is merged into this build): starts a
 *     session, joins every other context to the same session URL, waits for
 *     the presence roster to show all joined contexts, writes a probe edit
 *     from context 0, and asserts every other context converges on it.
 *   - IF NOT FOUND (today, before the sibling collaboration branch merges):
 *     falls back to a SCAFFOLDING SELF-TEST — every context still spawns and
 *     navigates cleanly, and the selectors this harness depends on (the real,
 *     shipped AvatarStack presence group + the scene editor's "Scene name"
 *     field) still resolve. This is reported honestly as "feature not
 *     present," never as a fabricated pass on the join/convergence checks —
 *     see the honesty contract below.
 *
 * Where the sibling collaboration build plugs in: `src/lib/testing/collabSmoke.ts`
 * — every selector/role/config this runner drives lives in ONE named block
 * (`COLLAB_SELECTORS`) at the top of that file. A build that ships different
 * copy or a different start-session affordance only needs to update that
 * block; nothing here should need to change.
 *
 * Honesty contract: this harness NEVER reports "pass" on join/presence/
 * convergence unless it actually observed the behavior. Before the feature
 * merges, `featurePresent` reports `not-present` (a distinct, honest status —
 * see `CheckStatus` in collabSmoke.ts) and the run still exits 0, because the
 * thing this run COULD verify (the scaffolding) passed. It never fakes green
 * on the parts it couldn't verify.
 *
 * Architecture mirrors `scripts/mobile-smoke.ts` / `scripts/desktop-smoke.ts`:
 * a pure policy module (`src/lib/testing/collabSmoke.ts`) plus this runner.
 * Dev-server spawn/restart-guard reuses the shared `createDevServerHarness`
 * (`src/lib/testing/devServer.ts`) that `desktop-smoke.ts` introduced.
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import {
  COLLAB_SELECTORS,
  evaluateFeaturePresence,
  evaluateSessionLink,
  evaluatePresenceCount,
  evaluateConvergence,
  exitCodeFor,
  isIgnoredConsoleText,
  isIgnoredResourceUrl,
  type ElementDescriptor,
  type CheckResult,
  type RunSummary,
} from '../src/lib/testing/collabSmoke.ts';

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4361); // distinct from mobile (4331) / desktop (4341)
const EXTERNAL_URL = flag('against') ?? flag('url'); // --against is the spec'd flag; --url kept as an alias
const KEEP_SERVER = hasFlag('keep-server');
const NUM_CONTEXTS = Math.max(2, Number(flag('contexts') ?? 2));
const PRESENCE_TIMEOUT_MS = Number(flag('presence-timeout') ?? 15_000);
const CONVERGENCE_TIMEOUT_MS = Number(flag('convergence-timeout') ?? 15_000);

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

// ---------------------------------------------------------------------------
// Locator resolution — the one place an ElementDescriptor becomes a real
// Playwright Locator. Kept out of collabSmoke.ts so that module stays
// Playwright-import-free (unit-testable without a browser).
// ---------------------------------------------------------------------------

function locate(page: Page, d: ElementDescriptor) {
  switch (d.kind) {
    case 'role':
      return page.getByRole(d.role as Parameters<Page['getByRole']>[0], {
        name: d.name,
        exact: d.exact,
      });
    case 'label':
      return page.getByLabel(d.text);
    case 'css':
      return page.locator(d.selector);
  }
}

async function existsWithin(page: Page, d: ElementDescriptor, timeoutMs: number): Promise<boolean> {
  try {
    await locate(page, d).first().waitFor({ state: 'visible', timeout: timeoutMs });
    return true;
  } catch {
    return false;
  }
}

async function pollUntil<T>(
  fn: () => Promise<T>,
  predicate: (v: T) => boolean,
  timeoutMs: number,
  intervalMs = 400
): Promise<T> {
  const start = Date.now();
  let last: T;
  do {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  } while (Date.now() - start < timeoutMs);
  return last;
}

// ---------------------------------------------------------------------------
// Context spawning / teardown — the reusable core the spec asks for.
// ---------------------------------------------------------------------------

interface Joined {
  context: BrowserContext;
  page: Page;
  consoleErrors: string[];
}

async function spawnContexts(browser: Browser, n: number): Promise<Joined[]> {
  const out: Joined[] = [];
  for (let i = 0; i < n; i++) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (!isIgnoredConsoleText(text)) consoleErrors.push(text);
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));
    // Failed-resource console lines are URL-less; track precisely by URL here
    // instead (same pattern as scripts/mobile-smoke.ts) so a known, by-design
    // 404 (e.g. the optional config.json fail-safe) doesn't look like a
    // product fault while any OTHER 4xx/5xx still fails the run.
    page.on('response', (res) => {
      const status = res.status();
      if (status >= 400 && !isIgnoredResourceUrl(res.url())) {
        consoleErrors.push(`HTTP ${status} ${res.url()}`);
      }
    });
    out.push({ context, page, consoleErrors });
  }
  return out;
}

async function navigateAll(joined: Joined[], path: string): Promise<void> {
  for (const j of joined) {
    await j.page.goto(`${BASE_URL}${path}`, { waitUntil: 'networkidle', timeout: 30_000 });
  }
}

async function joinSessionUrl(joined: Joined[], sessionUrl: string): Promise<void> {
  for (const j of joined) {
    await j.page.goto(sessionUrl, { waitUntil: 'networkidle', timeout: 30_000 });
  }
}

async function teardown(joined: Joined[], browser: Browser): Promise<void> {
  for (const j of joined) {
    try {
      await j.context.close();
    } catch {
      /* best-effort */
    }
  }
  try {
    await browser.close();
  } catch {
    /* best-effort */
  }
}

// ---------------------------------------------------------------------------
// Presence / probe helpers
// ---------------------------------------------------------------------------

async function presenceCount(page: Page): Promise<number> {
  try {
    return await page.locator(COLLAB_SELECTORS.presenceItemSelector).count();
  } catch {
    return 0;
  }
}

async function awaitPresenceCount(
  page: Page,
  expected: number,
  timeoutMs: number
): Promise<number> {
  const result = await pollUntil(
    () => presenceCount(page),
    (n) => n >= expected,
    timeoutMs
  );
  return result;
}

async function readProbeField(page: Page): Promise<string | undefined> {
  try {
    return (await locate(page, COLLAB_SELECTORS.probeField).first().inputValue()) ?? undefined;
  } catch {
    return undefined;
  }
}

async function writeProbeField(page: Page, value: string): Promise<boolean> {
  try {
    const field = locate(page, COLLAB_SELECTORS.probeField).first();
    await field.fill(value);
    return true;
  } catch {
    return false;
  }
}

async function readSessionLink(page: Page): Promise<string | undefined> {
  for (const descriptor of COLLAB_SELECTORS.sessionLinkLocators) {
    try {
      const loc = locate(page, descriptor).first();
      await loc.waitFor({ state: 'visible', timeout: 3000 });
      const value = (await loc.inputValue().catch(() => undefined)) ?? (await loc.textContent());
      if (value && value.trim().length > 0) return value.trim();
    } catch {
      /* try next locator */
    }
  }
  // Fallback: some builds may navigate the starting context itself to the
  // session URL rather than exposing a readable link element.
  const url = page.url();
  return url.includes('#') || url.includes('session') ? url : undefined;
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const ICON: Record<CheckResult['status'], string> = {
  pass: '✓',
  fail: '✗',
  'not-present': '○',
  skip: '·',
};

function report(summary: RunSummary): number {
  console.log('\n' + '='.repeat(72));
  console.log('COLLAB SMOKE — RESULTS');
  console.log('='.repeat(72));
  for (const r of summary.results) {
    console.log(`  ${ICON[r.status]} ${r.name}: ${r.detail}`);
  }
  console.log('='.repeat(72));
  const code = exitCodeFor(summary);
  if (code === 0) {
    console.log(
      summary.featurePresent
        ? '\n✓ GREEN — live session joined, presence + convergence verified for real.'
        : '\n✓ GREEN (scaffolding) — harness drives real contexts against real selectors; ' +
            'the collaboration feature itself is not in this build yet (expected).'
    );
  } else {
    console.log('\n✗ FAIL — see ✗ entries above.');
  }
  console.log('='.repeat(72));
  return code;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Returns the exit code rather than calling `process.exit()` directly, so
 * every early-return branch below still runs the `finally` teardown (close
 * contexts, stop the dev server) before the process actually exits — a
 * `process.exit()` inside `try` would skip `finally` and leak the browser /
 * dev server on every "feature not present" or early-failure path.
 */
async function main(): Promise<number> {
  await harness.start();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-gpu'] });
  const results: CheckResult[] = [];
  let joined: Joined[] = [];

  try {
    console.log(`→ Spawning ${NUM_CONTEXTS} browser contexts…`);
    joined = await spawnContexts(browser, NUM_CONTEXTS);

    console.log(`→ Navigating every context to ${COLLAB_SELECTORS.entryPath}…`);
    await navigateAll(joined, COLLAB_SELECTORS.entryPath);

    // Scaffolding check 1: every context actually reached a live page (no
    // console errors on load — a real signal, not a fabricated one).
    for (const [i, j] of joined.entries()) {
      results.push({
        name: `context${i}Loaded`,
        status: j.consoleErrors.length === 0 ? 'pass' : 'fail',
        detail:
          j.consoleErrors.length === 0
            ? `context ${i} navigated to ${COLLAB_SELECTORS.entryPath} with no console errors.`
            : `context ${i} logged ${j.consoleErrors.length} console error(s): ${j.consoleErrors[0]?.slice(0, 120)}`,
      });
    }

    // Scaffolding check 2: the shipped presence group is real and resolves —
    // proves the selector this whole harness depends on hasn't drifted.
    const zero = joined[0].page;
    const presenceResolves = await existsWithin(zero, COLLAB_SELECTORS.presenceGroup, 8000);
    results.push({
      name: 'presenceGroupResolves',
      status: presenceResolves ? 'pass' : 'fail',
      detail: presenceResolves
        ? 'the shipped presence roster (AvatarStack) is present on the page.'
        : 'the shipped presence roster selector did not resolve — check COLLAB_SELECTORS.presenceGroup ' +
          'against src/components/AvatarStack.svelte for drift.',
    });

    // Feature detection — the ONE gate deciding whether we run the real flow
    // or stop at the scaffolding self-test.
    const featureFound = await existsWithin(zero, COLLAB_SELECTORS.startSessionAction, 5000);
    const presenceResult = evaluateFeaturePresence(featureFound);
    results.push(presenceResult);

    if (!featureFound) {
      const summary: RunSummary = { featurePresent: false, results };
      return report(summary);
    }

    // --- Real flow: only reachable once the collaboration feature merges. ---
    console.log('→ Live-session action found — starting a session from context 0…');
    await locate(zero, COLLAB_SELECTORS.startSessionAction).first().click();

    const sessionUrl = await readSessionLink(zero);
    const linkResult = evaluateSessionLink(sessionUrl);
    results.push(linkResult);
    if (!sessionUrl) {
      return report({ featurePresent: true, results });
    }

    console.log(`→ Joining ${joined.length - 1} other context(s) to the session…`);
    await joinSessionUrl(joined.slice(1), sessionUrl);

    console.log('→ Awaiting presence roster to reflect every joined context…');
    const observedPresence = await awaitPresenceCount(zero, joined.length, PRESENCE_TIMEOUT_MS);
    results.push(evaluatePresenceCount(observedPresence, joined.length));

    console.log('→ Writing a probe edit from context 0…');
    const probeValue = `collab-smoke-probe-${Date.now()}`;
    const wrote = await writeProbeField(zero, probeValue);
    if (!wrote) {
      results.push({
        name: 'probeWrite',
        status: 'fail',
        detail: 'could not write to the configured probe field (COLLAB_SELECTORS.probeField).',
      });
      return report({ featurePresent: true, results });
    }

    console.log('→ Awaiting convergence on the other context(s)…');
    const observedByContext: { contextIndex: number; value: string }[] = [];
    for (let i = 1; i < joined.length; i++) {
      const value = await pollUntil(
        () => readProbeField(joined[i].page),
        (v) => v === probeValue,
        CONVERGENCE_TIMEOUT_MS
      );
      observedByContext.push({ contextIndex: i, value: value ?? '' });
    }
    results.push(evaluateConvergence(probeValue, observedByContext));

    return report({ featurePresent: true, results });
  } finally {
    await teardown(joined, browser);
    harness.stop();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error('FATAL:', e);
    try {
      harness.stop();
    } catch {
      /* best-effort */
    }
    process.exitCode = 2;
  });
