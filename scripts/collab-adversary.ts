/**
 * Hostile-peer adversary harness — proves `src/lib/p2p/boundedTrust.ts`
 * actually defends a real live-collaboration session against a REAL peer
 * behaving badly, not a mock.
 *
 *   bun run test:adversary
 *   bun scripts/collab-adversary.ts -- --port 4361 --keep-server
 *   bun scripts/collab-adversary.ts -- --url http://localhost:4321
 *
 * Two Playwright browser contexts, both real, both using the deploy's actual
 * collaboration transport — public Nostr/WebRTC by default, or the encrypted
 * WebSocket room relay when `public/config.json` configures one. Nothing is
 * mocked:
 *
 *   - VICTIM (context V): drives the actual Cynario UI exactly like a real
 *     user — opens the builder, opens Share, clicks "Start live session".
 *     Every assertion below is made against THIS context, because it's the
 *     one running the real, defended app code
 *     (`liveSession.ts` + `boundedTrust.ts` + `validators.ts`).
 *   - ADVERSARY (context M): does NOT load the Cynario app UI at all. It
 *     navigates to the dev-only `/dev/adversary` route
 *     (`src/pages/dev/adversary.astro`, dead in a production build) and
 *     drives `src/lib/testing/adversaryClient.ts` directly — a standalone,
 *     malicious transport client that joins the SAME real room (derived from
 *     the victim's live link, the same way a real second peer would) and then
 *     sends raw, uncapped, un-rate-limited attack traffic. The browser page is
 *     required for the default Trystero/WebRTC path; relay deployments reuse
 *     the same harness. The adversary never touches the app's UI/store, only
 *     shared transport derivation that a real attacker could reimplement.
 *
 * What's asserted, per attack playbook:
 *   1. THE VICTIM STAYS RESPONSIVE — an in-page event-loop-lag probe
 *      (`measureEventLoopLagMs`) stays under a generous ceiling during/after
 *      the flood. A wedged main thread (naive, unbounded `applyOperation`
 *      re-renders on every flood message) would blow this budget.
 *   2. STATE STAYS VALID / BOUNDED — the rendered Svelte Flow node count
 *      after an op-flood/oversized-stream attack is BOUNDED (proves
 *      throttling engaged, not "everything got applied") but not necessarily
 *      ZERO (proves it isn't "everything silently dropped" either — some
 *      initial burst legitimately lands, matching real editing traffic).
 *      The skewed-timestamp attack specifically asserts ZERO growth (every
 *      one of those ops is rejected outright by the clock-skew gate,
 *      independent of the rate bucket).
 *   3. THROTTLING ENGAGES — on the direct P2P path, `boundedTrust.ts`'s quiet
 *      UI signal shows the peer as throttled; on the relay path, the relay's
 *      own rate limit ejects the flooding socket before later playbooks run.
 *   4. THE SESSION SURVIVES — the victim remains connected or honestly Alone,
 *      no fatal console/page errors accumulate, and a final ordinary edit
 *      still works.
 *   5. LOCAL MUTE/EJECT WORKS — on P2P, clicking the host-only mute action
 *      drops all later traffic from that peer. Relay ejection is stronger and
 *      ends that branch before a local mute is needed.
 *
 * Gate: three consecutive green runs (same discipline as `test:collab`'s
 * gate — a flaky pass is treated as a fail).
 */

import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';

const CONSOLE_NOISE_PATTERNS = [
  'ERR_NAME_NOT_RESOLVED',
  'Failed to load resource: the server responded with a status of 404',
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

const PORT = Number(flag('port') ?? 4361); // distinct from desktop(4341)/mobile(4331)/collab(4351)/federation
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const TIMEOUT_MS = 45_000;
const POLL_MS = 400;
/** Rendered-node ceiling that proves throttling engaged — well below any
 * flood's SENT count, generous above what a legitimate short burst adds. */
const BOUNDED_NODE_CEILING = 400;
/** Event-loop-lag ceiling in ms — a wedged/blocking main thread would blow
 * far past this; ordinary Vite/Svelte reactivity overhead does not. */
const MAX_ACCEPTABLE_LAG_MS = 1000;
/** A fixed scenarioId the adversary declares on every op it sends. Because
 * the victim hasn't received any op yet when the adversary's flood arrives,
 * trust-on-first-use (`validateIncomingOp`'s documented behavior) pins this
 * value as the "remote" scenarioId — the adversary doesn't need to know the
 * victim's real local scenario id (by design, two peers never share one —
 * see `validateIncomingOp`'s doc comment). */
const ADVERSARY_SCENARIO_ID = 'adversary-declared-scenario';

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

function log(msg: string) {
  console.log(msg);
}

async function poll<T>(label: string, fn: () => Promise<T | undefined | null | false>): Promise<T> {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < TIMEOUT_MS) {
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

async function warmup(browser: Browser): Promise<void> {
  log('→ Warming dev server (Vite dep pre-bundling)…');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  for (const route of ['/', '/builder', '/dev/adversary']) {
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

async function avatarCount(page: Page): Promise<number> {
  const group = page.getByRole('group', { name: "Who's on this scenario" }).first();
  if ((await group.count()) === 0) return 0;
  return group.locator('span[title]').count();
}

async function nodeCount(page: Page): Promise<number> {
  return page.locator('.svelte-flow__node').count();
}

/** Event-loop-lag probe: schedules a macrotask and measures how late it
 * actually fires. A near-idle main thread reports single-digit ms; a
 * genuinely blocked one (synchronous work backed up on every message)
 * reports much more. Real signal, not an app-added log line. */
async function measureEventLoopLagMs(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        setTimeout(() => resolve(performance.now() - start), 0);
      })
  );
}

async function isLiveIndicatorUp(page: Page): Promise<boolean> {
  return (await page.getByText('Live', { exact: true }).count()) > 0;
}

async function isAloneIndicatorUp(page: Page): Promise<boolean> {
  return (await page.getByText('Alone', { exact: true }).count()) > 0;
}

async function usesConfiguredRoomRelay(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    try {
      const response = await fetch('/config.json', { cache: 'no-store' });
      if (!response.ok) return false;
      const config = (await response.json()) as { collab?: { relayUrl?: unknown } };
      return typeof config.collab?.relayUrl === 'string' && config.collab.relayUrl.length > 0;
    } catch {
      return false;
    }
  });
}

async function main() {
  await harness.start();
  const browser: Browser = await chromium.launch();
  await warmup(browser);

  let victimCtx: BrowserContext | undefined;
  let adversaryCtx: BrowserContext | undefined;

  try {
    victimCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    adversaryCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });

    await victimCtx.addInitScript(() => {
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
      );
    });

    const victim = await victimCtx.newPage();
    const adversary = await adversaryCtx.newPage();

    const consoleErrors: string[] = [];
    victim.on('console', (msg) => {
      if (msg.type() === 'error' && !isIgnorableConsoleNoise(msg.text())) {
        consoleErrors.push(`[victim] ${msg.text()}`);
      }
    });
    victim.on('pageerror', (err) => consoleErrors.push(`[victim] pageerror: ${err.message}`));

    // --- 1. Victim: open the builder, start a live session -----------------
    log('→ [victim] opening builder (fresh scenario)…');
    await gotoWithRetry(victim, `${BASE_URL}/builder`);
    const roomRelayMode = await usesConfiguredRoomRelay(victim);
    if (roomRelayMode) log('→ configured room-relay transport detected.');
    const titleInput = victim.getByPlaceholder('Scenario title...');
    await titleInput.waitFor({ state: 'visible', timeout: 20_000 });

    log('→ [victim] opening Share modal, starting live session…');
    await victim.getByRole('button', { name: 'Share this scenario' }).click();
    await victim.getByRole('button', { name: 'Work on this together, live' }).click();
    const startLiveButton = victim.getByRole('button', { name: 'Start live session' });
    await startLiveButton.waitFor({ state: 'visible', timeout: 10_000 });
    await startLiveButton.click();

    const liveLinkInput = victim.getByRole('textbox', {
      name: 'Live session link',
      exact: true,
    });
    await liveLinkInput.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const liveUrl = await liveLinkInput.inputValue();
    if (!/^https?:\/\/[^/]+\/live#[A-Za-z0-9_-]{43}$/.test(liveUrl)) {
      throw new Error(`compact live link looked wrong: ${JSON.stringify(liveUrl)}`);
    }
    log(`✓ [victim] live session started; compact link length ${liveUrl.length} chars`);
    await victim.getByRole('button', { name: 'Close share dialog', exact: true }).click();

    // --- 2. Adversary: join the SAME room as a raw, hostile Trystero client -
    log('→ [adversary] opening the dev-only raw-client harness…');
    await gotoWithRetry(adversary, `${BASE_URL}/dev/adversary`);
    await adversary.waitForFunction(() => Boolean(window.__cynAdversary), null, {
      timeout: 20_000,
    });
    log("→ [adversary] joining the victim's real room (derived from its live link)…");
    await adversary.evaluate((url) => window.__cynAdversary!.joinFromUrl(url), liveUrl);

    // A real hostile peer still needs SOME presence message to become
    // visible in the victim's roster (upsertParticipant only fires on a
    // received presence message) — send exactly one so the assertions below
    // have an avatar to inspect. This is the adversary's only "polite" act;
    // everything after is hostile.
    await adversary.evaluate(
      (sid) => window.__cynAdversary!.run(sid, 'presence-spam', { count: 1 }),
      ADVERSARY_SCENARIO_ID
    );
    await poll(
      'victim sees the adversary join (2 avatars)',
      async () => (await avatarCount(victim)) >= 2
    );
    log("✓ adversary joined the real room and is visible in the victim's roster.");

    // --- 3. Attack playbooks — every assertion is against the VICTIM -------
    async function runAttack(
      playbook: 'op-flood' | 'oversized-within-cap-stream' | 'skewed-timestamp',
      expect: { growth: 'zero' | 'bounded' }
    ): Promise<'present' | 'relay-ejected'> {
      log(`→ running attack playbook: ${playbook}`);
      const before = await nodeCount(victim);
      const result = await adversary.evaluate(
        ({ sid, pb }) => window.__cynAdversary!.run(sid, pb),
        { sid: ADVERSARY_SCENARIO_ID, pb: playbook }
      );
      log(`  [adversary] sent ${result.sent} messages in ${result.durationMs.toFixed(1)}ms`);

      // Give the real network/data-channel a moment to actually deliver the
      // flood, then confirm the main thread is still responsive DURING that
      // window (not just after it's all settled).
      const lagDuringSettle = await measureEventLoopLagMs(victim);
      log(`  [victim] event-loop lag while settling: ${lagDuringSettle.toFixed(1)}ms`);
      if (lagDuringSettle > MAX_ACCEPTABLE_LAG_MS) {
        throw new Error(
          `[${playbook}] victim event-loop lag ${lagDuringSettle.toFixed(1)}ms exceeded ${MAX_ACCEPTABLE_LAG_MS}ms — the main thread looked wedged`
        );
      }

      // Let any legitimately-accepted burst finish rendering, then read the
      // settled node count.
      await victim.waitForTimeout(1500);
      const after = await nodeCount(victim);
      const growth = after - before;
      log(`  [victim] node count ${before} → ${after} (growth ${growth})`);

      if (expect.growth === 'zero') {
        if (growth !== 0) {
          throw new Error(
            `[${playbook}] expected ZERO node growth (clock-skew must reject every op), got ${growth}`
          );
        }
      } else {
        if (growth < 0)
          throw new Error(`[${playbook}] node count went DOWN — state looks corrupted`);
        if (growth > BOUNDED_NODE_CEILING) {
          throw new Error(
            `[${playbook}] node growth ${growth} exceeded the bounded ceiling ${BOUNDED_NODE_CEILING} — throttling did not engage`
          );
        }
      }

      const liveStillUp = await isLiveIndicatorUp(victim);
      if (!liveStillUp) {
        const aloneStillUp = await isAloneIndicatorUp(victim);
        const adversaryGone = (await avatarCount(victim)) <= 1;
        if (roomRelayMode && aloneStillUp && adversaryGone) {
          log(
            `✓ [${playbook}] room relay ejected the flooding peer; victim stayed active, responsive, and valid.`
          );
          return 'relay-ejected';
        }
        throw new Error(`[${playbook}] victim lost its active live-session state unexpectedly`);
      }

      log(
        `✓ [${playbook}] victim stayed responsive, state stayed bounded/valid, session survived.`
      );
      return 'present';
    }

    async function assertVictimStillWorks(): Promise<void> {
      const finalTitle = `Still alive ${Date.now()}`;
      await titleInput.fill(finalTitle);
      await titleInput.blur();
      await poll(
        'victim title edit still works after the attack',
        async () => (await titleInput.inputValue()) === finalTitle
      );
      log('✓ the victim app remains fully interactive after the attack.');
    }

    function assertNoConsoleErrors(): void {
      if (consoleErrors.length === 0) return;
      log('⚠ console errors observed during the run:');
      for (const e of consoleErrors) log(`   ${e}`);
      throw new Error(`${consoleErrors.length} console error(s) during the adversary run`);
    }

    // Order matters for the skewed-timestamp assertion: run it FIRST, before
    // the op-flood/oversized playbooks have a chance to exhaust the rate
    // bucket for an unrelated reason — a skewed op must be rejected on
    // clock-skew grounds specifically, independent of bucket state.
    await runAttack('skewed-timestamp', { growth: 'zero' });
    const floodOutcome = await runAttack('op-flood', { growth: 'bounded' });
    if (floodOutcome === 'relay-ejected') {
      await assertVictimStillWorks();
      assertNoConsoleErrors();
      log('');
      log('========================================================================');
      log('COLLAB ADVERSARY (room relay) — GREEN: relay ejected the flooding peer,');
      log('and the victim stayed responsive, valid, active, and fully interactive.');
      log('========================================================================');
      return;
    }
    await runAttack('oversized-within-cap-stream', { growth: 'bounded' });

    // --- 4. Throttling is visible in the quiet UI signal --------------------
    log("→ checking the quiet throttle signal on the adversary's avatar…");
    const group = victim.getByRole('group', { name: "Who's on this scenario" }).first();
    const avatarTitleAttr = await group
      .locator('span[title]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? ''));
    const sawThrottleSignal = avatarTitleAttr.some(
      (t) => t.includes('throttled') || t.includes('muted')
    );
    if (!sawThrottleSignal) {
      throw new Error(
        `expected at least one avatar to show a throttled/muted title after the flood; saw: ${JSON.stringify(avatarTitleAttr)}`
      );
    }
    log('✓ throttling is visible in the quiet UI signal.');

    // --- 5. The local mute/eject action actually stops traffic --------------
    log("→ [victim] clicking the local mute/eject button on the adversary's avatar…");
    const ejectButton = victim.getByRole('button', { name: /^Mute /i }).first();
    await ejectButton.waitFor({ state: 'visible', timeout: 10_000 });
    await ejectButton.click();

    const beforeEjectNodes = await nodeCount(victim);
    await adversary.evaluate(
      (sid) => window.__cynAdversary!.run(sid, 'op-flood', { count: 500 }),
      ADVERSARY_SCENARIO_ID
    );
    await victim.waitForTimeout(1500);
    const afterEjectNodes = await nodeCount(victim);
    if (afterEjectNodes !== beforeEjectNodes) {
      throw new Error(
        `after muting the adversary, node count still grew (${beforeEjectNodes} → ${afterEjectNodes}) — local mute did not take effect`
      );
    }
    log(
      '✓ local mute/eject drops ALL further traffic from that peer (zero growth on a follow-up flood).'
    );

    // --- 6. The app itself is still fully functional afterward --------------
    await assertVictimStillWorks();
    assertNoConsoleErrors();

    log('');
    log('========================================================================');
    log('COLLAB ADVERSARY — GREEN: victim stayed responsive, state stayed bounded,');
    log('throttling engaged, local mute worked, session survived a real hostile peer.');
    log('========================================================================');
  } finally {
    await victimCtx?.close();
    await adversaryCtx?.close();
    await browser.close();
    harness.stop();
  }
}

main().catch((err) => {
  console.error('✗ COLLAB ADVERSARY FAILED:', err);
  process.exitCode = 1;
});
