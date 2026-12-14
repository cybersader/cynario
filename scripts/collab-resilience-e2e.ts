/**
 * Live-collaboration RESILIENCE E2E — dd-2026-07-12 §7.
 *
 *   bun run test:resilience
 *   bun scripts/collab-resilience-e2e.ts -- --keep-server
 *   bun scripts/collab-resilience-e2e.ts -- --url http://localhost:4321   # use a running server
 *
 * Three real, no-mock Playwright scenarios proving the resilience model
 * `src/lib/p2p/liveSession.ts` §7 implements — any-peer snapshot custody,
 * deterministic responder election, transport-drop detection + forced
 * rejoin, and rejoin reconciliation. See that module's header and
 * `knowledge-base/01-working/dd-2026-07-12-sharing-collab-design.md` §7 for
 * the full model this proves.
 *
 *   1. STARTER LEAVES, THIRD BROWSER JOINS LATE — A starts, B joins and
 *      catches up, A edits the title, A ends its session (leaves the room),
 *      a FRESH context C opens the same live link and still reaches full
 *      sync — proving B (not A) served the catch-up snapshot.
 *   2. TRANSPORT SEVERED MID-SESSION — B's browser context goes offline via
 *      Playwright's CDP-backed `context.setOffline(true)`, the UI honestly
 *      shows "reconnecting," A edits the scenario, B comes back online and
 *      reconverges to A's edit without a manual reload.
 *   3. CONCURRENT EDITS DURING AN OUTAGE — B edits the title while offline;
 *      A (still connected) edits the SAME field; B reconnects; per the
 *      documented tiebreak (dd-07-12 §7.3: a reconnecting peer's own edits
 *      win the fields it touched during the outage), B's edit is the final
 *      value on BOTH sides, and the document stays well-formed throughout.
 *
 * Each scenario uses its OWN pair/trio of fresh browser contexts so the
 * three are independent (no shared state, no ordering dependency) even
 * though they run against the same dev server in one process.
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const CONSOLE_NOISE_PATTERNS = [
  'ERR_NAME_NOT_RESOLVED',
  'Failed to load resource: the server responded with a status of 404',
  // Expected: while a context is deliberately offline, other outbound
  // fetch/websocket attempts (Vite HMR, signaling) fail loudly — that IS
  // the scenario, not an app defect.
  'ERR_INTERNET_DISCONNECTED',
  'net::ERR_INTERNET_DISCONNECTED',
  'WebSocket connection to',
  'Trystero peer error: OperationError: User-Initiated Abort, reason=Close called',
];
function isIgnorableConsoleNoise(text: string): boolean {
  return CONSOLE_NOISE_PATTERNS.some((p) => text.includes(p));
}

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4352); // distinct from collab (4351) / desktop (4341) / mobile (4331)
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const TIMEOUT_MS = 45_000;
const RECONNECT_TIMEOUT_MS = 60_000; // forced-rejoin backoff can take a few attempts
const POLL_MS = 400;

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

function log(msg: string) {
  console.log(msg);
}

async function poll<T>(
  label: string,
  fn: () => Promise<T | undefined | null | false>,
  timeoutMs = TIMEOUT_MS
): Promise<T> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      const result = await fn();
      if (result) return result;
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`timed out waiting for: ${label}${lastErr ? ` (last error: ${lastErr})` : ''}`);
}

async function gotoWithRetry(page: Page, url: string, attempts = 3): Promise<void> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      return;
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw lastErr;
}

async function avatarCount(page: Page): Promise<number> {
  const group = page.getByRole('group', { name: "Who's on this scenario" }).first();
  if ((await group.count()) === 0) return 0;
  return group.locator('span[title]').count();
}

async function newTrackedPage(
  browser: Browser,
  label: string,
  consoleErrors: string[]
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await context.addInitScript(() => {
    localStorage.setItem(
      'cynario_settings',
      JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
    );
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !isIgnorableConsoleNoise(msg.text())) {
      consoleErrors.push(`[${label}] ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => consoleErrors.push(`[${label}] pageerror: ${err.message}`));
  return { context, page };
}

async function warmup(browser: Browser): Promise<void> {
  log('→ Warming dev server (Vite dep pre-bundling)…');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (const route of ['/', '/builder']) {
    try {
      await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle', timeout: 45_000 });
      await page.waitForTimeout(1000);
    } catch {
      /* first hit may 504/refuse during optimize; the real run retries */
    }
  }
  await ctx.close();
  log('✓ warmup done.');
}

/** Start a live session in a fresh context, return the live link + the page. */
async function startSession(
  browser: Browser,
  label: string,
  consoleErrors: string[]
): Promise<{
  context: BrowserContext;
  page: Page;
  liveUrl: string;
  titleInput: ReturnType<Page['getByPlaceholder']>;
}> {
  const { context, page } = await newTrackedPage(browser, label, consoleErrors);
  await gotoWithRetry(page, `${BASE_URL}/builder`);
  const titleInput = page.getByPlaceholder('Scenario title...');
  await titleInput.waitFor({ state: 'visible', timeout: 20_000 });

  await page.getByRole('button', { name: 'Share this scenario' }).click();
  await page.getByRole('button', { name: 'Work on this together, live' }).click();
  const startLiveButton = page.getByRole('button', { name: 'Start live session' });
  await startLiveButton.waitFor({ state: 'visible', timeout: 10_000 });
  await startLiveButton.click();

  const liveLinkInput = page.getByRole('textbox', { name: 'Live session link', exact: true });
  await liveLinkInput.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
  const liveUrl = await liveLinkInput.inputValue();
  if (!/^https?:\/\/[^/]+\/live#[A-Za-z0-9_-]{43}$/.test(liveUrl))
    throw new Error(`[${label}] live link was not a compact /live capability`);

  await page.getByRole('button', { name: 'Close share dialog', exact: true }).click();
  return { context, page, liveUrl, titleInput };
}

/** Join an existing live link in a fresh context. */
async function joinSession(
  browser: Browser,
  label: string,
  liveUrl: string,
  consoleErrors: string[]
): Promise<{
  context: BrowserContext;
  page: Page;
  titleInput: ReturnType<Page['getByPlaceholder']>;
}> {
  const { context, page } = await newTrackedPage(browser, label, consoleErrors);
  await gotoWithRetry(page, liveUrl);
  const joinButton = page.getByRole('button', { name: 'Join live session' });
  await joinButton.waitFor({ state: 'visible', timeout: 20_000 });
  await Promise.all([page.waitForURL(/\/builder\/?\?/, { timeout: 30_000 }), joinButton.click()]);
  const titleInput = page.getByPlaceholder('Scenario title...');
  await titleInput.waitFor({ state: 'visible', timeout: 20_000 });
  return { context, page, titleInput };
}

async function editTitle(
  page: Page,
  titleInput: ReturnType<Page['getByPlaceholder']>,
  value: string
): Promise<void> {
  await titleInput.fill(value);
  await titleInput.blur();
}

// ---------------------------------------------------------------------------
// Scenario 1: starter leaves, third browser joins late
// ---------------------------------------------------------------------------
async function scenarioStarterLeavesLateJoiner(
  browser: Browser,
  consoleErrors: string[]
): Promise<void> {
  log('\n=== Scenario 1: starter leaves, third browser joins late ===');
  const a = await startSession(browser, 'S1-A', consoleErrors);
  const b = await joinSession(browser, 'S1-B', a.liveUrl, consoleErrors);

  await poll('S1 A sees 2 avatars', async () => (await avatarCount(a.page)) >= 2);
  await poll('S1 B sees 2 avatars', async () => (await avatarCount(b.page)) >= 2);
  log('✓ [S1] A + B synced.');

  const title = `S1 live title ${Date.now()}`;
  await editTitle(a.page, a.titleInput, title);
  await poll("S1 B sees A's title", async () => (await b.titleInput.inputValue()) === title);
  log("✓ [S1] B has A's latest state (this is what C must catch up to from B, not A).");

  // A leaves cleanly (End live session), then closes entirely — simulating
  // the starter genuinely gone, not just idle.
  await a.page.getByRole('button', { name: 'Share this scenario' }).click();
  await a.page.getByRole('button', { name: 'End live session' }).click();
  await a.context.close();
  log('✓ [S1] A ended its session and closed.');

  await poll(
    'S1 B notices A left (back to 1 avatar)',
    async () => (await avatarCount(b.page)) === 1
  );
  log('✓ [S1] B observed A leaving — session continues without A.');

  // A fresh context C opens the SAME live link A originally generated.
  const c = await joinSession(browser, 'S1-C', a.liveUrl, consoleErrors);
  await poll('S1 C sees 2 avatars (B + C)', async () => (await avatarCount(c.page)) >= 2);
  await poll('S1 B sees 2 avatars again (B + C)', async () => (await avatarCount(b.page)) >= 2);
  await poll(
    'S1 C caught up to the live title',
    async () => (await c.titleInput.inputValue()) === title
  );
  log('✓ [S1] C reached full sync via B — the starter leaving did not strand later joiners.');

  await b.context.close();
  await c.context.close();
}

// ---------------------------------------------------------------------------
// Scenario 2: transport severed mid-session
// ---------------------------------------------------------------------------
async function scenarioTransportSeveredMidSession(
  browser: Browser,
  consoleErrors: string[]
): Promise<void> {
  log('\n=== Scenario 2: transport severed mid-session ===');
  const a = await startSession(browser, 'S2-A', consoleErrors);
  const b = await joinSession(browser, 'S2-B', a.liveUrl, consoleErrors);

  await poll('S2 A sees 2 avatars', async () => (await avatarCount(a.page)) >= 2);
  await poll('S2 B sees 2 avatars', async () => (await avatarCount(b.page)) >= 2);
  log('✓ [S2] A + B synced.');

  await b.context.setOffline(true);
  await poll(
    'S2 B shows "Reconnecting"',
    async () => (await b.page.getByText('Reconnecting', { exact: true }).count()) > 0
  );
  log('✓ [S2] B honestly shows "Reconnecting" after its transport dropped.');

  const title = `S2 edit while B offline ${Date.now()}`;
  await editTitle(a.page, a.titleInput, title);
  log('→ [S2] A edited the title while B is offline…');

  await b.context.setOffline(false);
  log('→ [S2] B back online — expecting an automatic forced rejoin…');

  await poll(
    "S2 B reconverges to A's edit",
    async () => (await b.titleInput.inputValue()) === title,
    RECONNECT_TIMEOUT_MS
  );
  await poll(
    'S2 B shows "Live" again',
    async () => (await b.page.getByText('Live', { exact: true }).count()) > 0,
    RECONNECT_TIMEOUT_MS
  );
  log('✓ [S2] B reconnected and reconverged to the edit it missed, without a manual reload.');

  await a.context.close();
  await b.context.close();
}

// ---------------------------------------------------------------------------
// Scenario 3: concurrent edits during an outage
// ---------------------------------------------------------------------------
async function scenarioConcurrentEditsDuringOutage(
  browser: Browser,
  consoleErrors: string[]
): Promise<void> {
  log('\n=== Scenario 3: concurrent edits during an outage ===');
  const a = await startSession(browser, 'S3-A', consoleErrors);
  const b = await joinSession(browser, 'S3-B', a.liveUrl, consoleErrors);

  await poll('S3 A sees 2 avatars', async () => (await avatarCount(a.page)) >= 2);
  await poll('S3 B sees 2 avatars', async () => (await avatarCount(b.page)) >= 2);
  log('✓ [S3] A + B synced.');

  await b.context.setOffline(true);
  await poll(
    'S3 B shows "Reconnecting"',
    async () => (await b.page.getByText('Reconnecting', { exact: true }).count()) > 0
  );

  const bOfflineTitle = `S3 B offline edit ${Date.now()}`;
  const aOnlineTitle = `S3 A online edit ${Date.now()}`;
  await editTitle(b.page, b.titleInput, bOfflineTitle);
  log(`→ [S3] B (offline) edited the title to "${bOfflineTitle}".`);
  await editTitle(a.page, a.titleInput, aOnlineTitle);
  log(`→ [S3] A (online) edited the SAME field to "${aOnlineTitle}".`);

  await b.context.setOffline(false);
  log('→ [S3] B back online — reconciling…');

  // Per dd-2026-07-12 §7.3's documented tiebreak: the reconnecting peer's
  // own edits win the fields it touched during the outage. B's edit must be
  // the final value on BOTH sides.
  await poll(
    "S3 B's own edit wins on B",
    async () => (await b.titleInput.inputValue()) === bOfflineTitle,
    RECONNECT_TIMEOUT_MS
  );
  await poll(
    "S3 B's edit propagates to A too (rebroadcast after reconnect)",
    async () => (await a.titleInput.inputValue()) === bOfflineTitle,
    RECONNECT_TIMEOUT_MS
  );
  log(
    "✓ [S3] B's offline edit is the converged value on both sides — documented LWW tiebreak held."
  );

  // Corruption check: the scenario is still well-formed on both sides (a
  // title field, present, non-empty) and both peers still see each other.
  await poll(
    'S3 A still sees 2 avatars (no corruption/crash)',
    async () => (await avatarCount(a.page)) >= 2
  );
  await poll(
    'S3 B still sees 2 avatars (no corruption/crash)',
    async () => (await avatarCount(b.page)) >= 2
  );
  log('✓ [S3] Document stayed well-formed throughout reconciliation — no corruption.');

  await a.context.close();
  await b.context.close();
}

async function main() {
  await harness.start();
  const browser: Browser = await chromium.launch();
  await warmup(browser);

  const consoleErrors: string[] = [];
  try {
    await scenarioStarterLeavesLateJoiner(browser, consoleErrors);
    await scenarioTransportSeveredMidSession(browser, consoleErrors);
    await scenarioConcurrentEditsDuringOutage(browser, consoleErrors);

    if (consoleErrors.length > 0) {
      log('⚠ console errors observed during the run:');
      for (const e of consoleErrors) log(`   ${e}`);
      throw new Error(`${consoleErrors.length} console error(s) during the resilience run`);
    }

    log('');
    log('========================================================================');
    log(
      'COLLAB RESILIENCE E2E — GREEN: any-peer snapshot custody, reconnect, and rejoin reconciliation all verified.'
    );
    log('========================================================================');
  } finally {
    await browser.close();
    harness.stop();
  }
}

main().catch((err) => {
  console.error('✗ COLLAB RESILIENCE E2E FAILED:', err);
  process.exitCode = 1;
});
