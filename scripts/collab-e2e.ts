/**
 * Live-collaboration E2E — the deliverable's heart.
 *
 *   bun run test:collab
 *   bun scripts/collab-e2e.ts -- --port 4351 --keep-server
 *   bun scripts/collab-e2e.ts -- --url http://localhost:4321   # use a running server
 *   bun scripts/collab-e2e.ts -- --self-hosted-tracker ws://localhost:8000
 *   bun scripts/collab-e2e.ts -- --room-relay   # the boring relay, P2P never invoked
 *
 * Drives TWO independent Playwright browser contexts (context A and context
 * B — separate cookie/localStorage jars, exactly like two different people's
 * browsers) through the real live-collaboration path with NO mocks:
 *
 *   1. Context A opens the builder on a fresh Scenario, opens Share, and
 *      clicks "Start live session" — this generates a compact random room
 *      capability, derives transport credentials via HKDF, and joins a room.
 *   2. Context A's `/live#<capability>` invitation is read straight out of
 *      the DOM and given to context B, simulating a teammate receiving it.
 *   3. Context B opens the invitation, clicks "Join live session", receives
 *      a peer snapshot through the untrusted import gate, persists it, and
 *      reconnects from Builder to the SAME derived room.
 *   4. Once both sides show a connected peer (AvatarStack has 2 avatars,
 *      the toolbar's quiet "Live" indicator is up), A edits the scenario
 *      title and B's title input is asserted to update WITHOUT B doing
 *      anything — then the reverse, B edits and A sees it.
 *
 * By default this is real Trystero traffic over the public signaling network
 * (Nostr relays, Trystero's default strategy) and a real WebRTC data channel
 * between two browser contexts on this machine — nothing here is stubbed.
 * A flaky pass is treated as a fail: the gate is three consecutive green
 * runs (see the project's CLAUDE.md/roadmap gate for this delegation).
 *
 * ROOM-RELAY MODE (`--room-relay`, optionally `--room-relay-url <ws-url>` to
 * point at an already-running one): mounts `public/config.json`
 * (`collab.relayUrl`), which switches `collabTransport.ts`'s precedence to
 * the BORING RELAY transport (`relayTransport.ts`) — a full swap of the data
 * plane, not just signaling; Trystero/WebRTC is never touched on this path
 * at all. With no `--room-relay-url`, this script spawns the repo's own
 * `relays/room-relay/server.mjs` (Bun, no build step) on an ephemeral port
 * and tears it down on exit — nothing external to run first. Runs the exact
 * same bidirectional-sync assertions as the default path, PLUS
 * `assertNoWebRTCUsed` (real proof, via an injected `RTCPeerConnection`
 * constructor probe, that P2P was never invoked — not merely "the config
 * says relay").
 * `--crdt-prose` (dd-2026-07-13-concurrent-editing.md, `settings.collabTextCrdt`):
 * flips the CRDT-text flag on for BOTH contexts (via `addInitScript` seeding
 * localStorage BEFORE the app boots — the flag is read at store-init time, so
 * it can't be toggled mid-run without a reload that would tear down the live
 * room) and, once the ordinary title-sync assertions above pass, runs an
 * ADDITIONAL step: both contexts open the same Scene's prose editor and type
 * DIFFERENT, INTERLEAVED text into it AT THE SAME TIME (two concurrent
 * `pressSequentially` calls, not sequential turns) — asserting BOTH sides
 * converge to ONE merged text containing BOTH contributions, proving a real
 * CRDT merge rather than last-writer-wins eating one side's edit. Without
 * this flag, the script's behavior is byte-identical to before this feature
 * existed (flag-off zero-regression path — run this way for the ordinary
 * `bun run test:collab` gate).
 *
 * SELF-HOSTED TRACKER MODE (`--self-hosted-tracker <ws-url>`): mounts a
 * `public/config.json` (`collab.trackerUrls: [<ws-url>]`, restored/removed
 * on exit) so the app's deploy-config seam (`deployConfig.ts`) picks it up,
 * which switches `src/lib/p2p/collabTransport.ts`'s strategy from the
 * public Nostr default to `@trystero-p2p/torrent` pointed ONLY at that URL
 * — see that module's header for why the strategy itself has to switch, not
 * just the relay list. Proof that signaling actually went through the given
 * tracker (and NOT any public relay) comes from Playwright's own
 * `page.on('websocket')` instrumentation — real network observation, not an
 * app-added log line — asserted in `assertSelfHostedSignaling` below.
 */

import {
  chromium,
  devices,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from 'playwright';
import { writeFileSync, existsSync, unlinkSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';
import { createDevServerHarness } from '../src/lib/testing/devServer.ts';
import { defaultRelayUrls as publicNostrRelayHosts } from '@trystero-p2p/nostr';

/**
 * Known-benign console noise — same convention as
 * `src/lib/testing/mobileSmoke.ts`'s `CONSOLE_IGNORE` (a reasoned, dated
 * allowlist, never a silently-deleted assertion):
 *   - Trystero's default strategy (Nostr) connects to a REDUNDANT set of
 *     public relays and only needs SOME of them to reach a peer; a relay
 *     that doesn't resolve in this sandbox's DNS is expected noise, not an
 *     app defect — the run's actual sync assertions below are the real
 *     proof the connection worked.
 *   - Same redundant-relay reasoning covers a relay that resolves but
 *     refuses/drops the WebSocket handshake itself (e.g. a transient 502
 *     from a public relay's own infra, observed in practice during this
 *     spike's convergence runs) — "Error during WebSocket handshake" is
 *     specific enough to be a signaling-transport hiccup, not an app defect
 *     (an app-level JS error never logs in this shape).
 *   - Same reasoning again for a public relay that refuses the TCP connection
 *     outright (2026-10-29: wss://relay.artio.inf.unibe.ch went down and
 *     failed every run). Matched only for wss:// relays, so a refused local
 *     ws:// self-hosted tracker still fails the run.
 *   - A generic "Failed to load resource: 404" with no URL attached (the
 *     browser doesn't include the URL on this console line) matches the
 *     existing project-wide precedent that a dev-mode favicon/asset 404 is
 *     cosmetic.
 */
const CONSOLE_NOISE_PATTERNS = [
  'ERR_NAME_NOT_RESOLVED',
  'Error during WebSocket handshake',
  'Failed to load resource: the server responded with a status of 404',
  // Compact /live bootstrap intentionally closes its temporary peer when the
  // browser navigates into Builder and reconnects with the persisted Scenario.
  'Trystero peer error: OperationError: User-Initiated Abort, reason=Close called',
];
function isIgnorableConsoleNoise(text: string): boolean {
  return (
    CONSOLE_NOISE_PATTERNS.some((p) => text.includes(p)) ||
    /WebSocket connection to 'wss:\/\/[^']+' failed: .*net::ERR_CONNECTION_REFUSED/.test(text)
  );
}

// ---------------------------------------------------------------------------
// CLI args
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
function flag(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const PORT = Number(flag('port') ?? 4351); // distinct from desktop (4341) / mobile (4331)
const EXTERNAL_URL = flag('url');
const KEEP_SERVER = hasFlag('keep-server');
const SELF_HOSTED_TRACKER = flag('self-hosted-tracker'); // e.g. ws://localhost:8000
const SELF_HOSTED_TURN_URL = flag('self-hosted-turn'); // e.g. turn:localhost:3478
const SELF_HOSTED_TURN_USER = flag('self-hosted-turn-user');
const SELF_HOSTED_TURN_CRED = flag('self-hosted-turn-cred');
const ROOM_RELAY_MODE = hasFlag('room-relay'); // the boring relay — see the header
const ROOM_RELAY_EXTERNAL_URL = flag('room-relay-url'); // point at an already-running one instead of spawning
const CRDT_PROSE = hasFlag('crdt-prose');
const MOBILE_PEER = hasFlag('mobile-peer'); // context B (the joiner) emulates an iPhone 15
const TIMEOUT_MS = 45_000;
const POLL_MS = 400;

const harness = createDevServerHarness({
  port: PORT,
  externalUrl: EXTERNAL_URL,
  keepServer: KEEP_SERVER,
});
const BASE_URL = harness.baseUrl;

// ---------------------------------------------------------------------------
// Self-hosted relay wiring — mount public/config.json for the run, restore
// whatever (if anything) was there on exit. Only touched when
// --self-hosted-tracker is passed; the default run never writes this file.
// ---------------------------------------------------------------------------

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const CONFIG_PATH = `${PUBLIC_DIR}config.json`;
const CONFIG_BACKUP_PATH = `${PUBLIC_DIR}config.json.collab-e2e-backup`;
let mountedConfig = false;
let backedUpExistingConfig = false;

function mountSelfHostedCollabConfig(): void {
  if (!SELF_HOSTED_TRACKER) return;
  if (existsSync(CONFIG_PATH)) {
    renameSync(CONFIG_PATH, CONFIG_BACKUP_PATH);
    backedUpExistingConfig = true;
  }
  const collab: Record<string, unknown> = { trackerUrls: [SELF_HOSTED_TRACKER] };
  if (SELF_HOSTED_TURN_URL) {
    collab.turn = {
      urls: [SELF_HOSTED_TURN_URL],
      ...(SELF_HOSTED_TURN_USER ? { username: SELF_HOSTED_TURN_USER } : {}),
      ...(SELF_HOSTED_TURN_CRED ? { credential: SELF_HOSTED_TURN_CRED } : {}),
    };
  }
  writeFileSync(CONFIG_PATH, JSON.stringify({ collab }, null, 2));
  mountedConfig = true;
  log(`→ mounted public/config.json for this run: ${JSON.stringify({ collab })}`);
}

function unmountSelfHostedCollabConfig(): void {
  if (!mountedConfig) return;
  try {
    unlinkSync(CONFIG_PATH);
  } catch {
    /* already gone */
  }
  if (backedUpExistingConfig) {
    renameSync(CONFIG_BACKUP_PATH, CONFIG_PATH);
    log('→ restored the public/config.json that was there before this run.');
  } else {
    log('→ removed the config.json this run mounted.');
  }
}

// ---------------------------------------------------------------------------
// Room-relay mode — spawn the real relays/room-relay/server.mjs (unless an
// external one was given via --room-relay-url) and mount collab.relayUrl.
// ---------------------------------------------------------------------------

let roomRelayProc: ChildProcess | undefined;
let roomRelayUrl: string | undefined;

async function startRoomRelayIfNeeded(): Promise<void> {
  if (!ROOM_RELAY_MODE) return;
  if (ROOM_RELAY_EXTERNAL_URL) {
    roomRelayUrl = ROOM_RELAY_EXTERNAL_URL;
    log(`→ using the already-running room relay at ${roomRelayUrl}`);
    return;
  }
  const relayPort = PORT + 4000; // distinct from the dev-server port, this run only
  roomRelayProc = spawn('bun', ['relays/room-relay/server.mjs'], {
    env: { ...process.env, PORT: String(relayPort) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error('room-relay server did not start in time')),
      10_000
    );
    roomRelayProc!.stdout?.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('"event":"listening"')) {
        clearTimeout(timeout);
        resolve();
      }
    });
    roomRelayProc!.on('error', reject);
  });
  roomRelayUrl = `ws://localhost:${relayPort}`;
  log(`→ spawned the room relay on ${roomRelayUrl} (relays/room-relay/server.mjs)`);
}

function stopRoomRelay(): void {
  roomRelayProc?.kill();
}

function mountRoomRelayCollabConfig(): void {
  if (!ROOM_RELAY_MODE || !roomRelayUrl) return;
  if (existsSync(CONFIG_PATH)) {
    renameSync(CONFIG_PATH, CONFIG_BACKUP_PATH);
    backedUpExistingConfig = true;
  }
  const collab = { relayUrl: roomRelayUrl };
  writeFileSync(CONFIG_PATH, JSON.stringify({ collab }, null, 2));
  mountedConfig = true;
  log(`→ mounted public/config.json for this run: ${JSON.stringify({ collab })}`);
}

/**
 * Injected into every page BEFORE any app code runs: wraps
 * `window.RTCPeerConnection` so the test can prove — from real browser
 * behavior, not an app-added log line — whether WebRTC/P2P was EVER invoked
 * during this session. In room-relay mode this must stay at 0: the boring
 * relay is a full data-plane replacement, not just alternate signaling for a
 * WebRTC data channel.
 */
async function installRtcProbe(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __rtcPeerConnectionCount: number };
    w.__rtcPeerConnectionCount = 0;
    const OriginalRTCPeerConnection = window.RTCPeerConnection;
    if (!OriginalRTCPeerConnection) return; // some environments may not expose it at all
    window.RTCPeerConnection = new Proxy(OriginalRTCPeerConnection, {
      construct(target, ctorArgs) {
        w.__rtcPeerConnectionCount += 1;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- proxying a native constructor
        return new (target as any)(...ctorArgs);
      },
    });
  });
}

/** Real proof that P2P/WebRTC was never invoked this session (room-relay mode). */
async function assertNoWebRTCUsed(label: string, page: Page): Promise<void> {
  const count = await page.evaluate(
    () => (window as unknown as { __rtcPeerConnectionCount?: number }).__rtcPeerConnectionCount ?? 0
  );
  log(`  [${label}] RTCPeerConnection constructions observed: ${count}`);
  if (count !== 0) {
    throw new Error(
      `[${label}] constructed ${count} RTCPeerConnection(s) — the room-relay path must never touch WebRTC at all`
    );
  }
}

/**
 * Real proof (via `page.on('websocket')`, not an app-added log line) that
 * this run's ENTIRE data plane went through the room relay: every non-dev-
 * tooling WebSocket this page opened must be the relay's own origin, and
 * (redundantly, belt-and-suspenders) none may be a public Nostr relay host.
 */
function assertRoomRelayOnlyTraffic(label: string, socketUrls: string[]): void {
  const relayHost = new URL(roomRelayUrl!).host;
  const observed = socketUrls.filter((u) => !isDevToolingSocket(u));
  log(`  [${label}] websocket connections observed: ${JSON.stringify(observed)}`);

  const hitRelay = observed.some((u) => {
    try {
      return new URL(u).host === relayHost;
    } catch {
      return false;
    }
  });
  if (!hitRelay) {
    throw new Error(`[${label}] never opened a WebSocket to the room relay (${relayHost})`);
  }

  const hitPublicRelay = observed.some((u) => {
    try {
      const host = new URL(u).host.split(':')[0];
      return publicNostrRelayHosts.some(
        (relayHost2) => host === relayHost2 || host.endsWith(`.${relayHost2}`)
      );
    } catch {
      return false;
    }
  });
  if (hitPublicRelay) {
    throw new Error(
      `[${label}] opened a WebSocket to a public Nostr relay — P2P was not fully bypassed`
    );
  }
}

/**
 * Known-benign WebSocket hosts every dev-mode Astro page opens regardless of
 * collab — Vite's own HMR socket. Never a signaling connection; excluded so
 * the self-hosted-tracker assertion only looks at Trystero's own sockets.
 */
function isDevToolingSocket(url: string): boolean {
  try {
    const u = new URL(url);
    return u.pathname.includes('vite') || u.searchParams.has('token');
  } catch {
    return false;
  }
}

/**
 * Real proof (not an app-added log line) that this run's signaling went
 * ONLY through the self-hosted tracker: Playwright's own `page.on('websocket')`
 * instrumentation records every WebSocket URL each page actually opened.
 * Asserts the tracker's origin was contacted, and that NONE of Trystero's
 * public Nostr relay hosts were — the strategy switch in `collabTransport.ts`
 * really took effect, not just "a tracker was reachable somewhere."
 */
function assertSelfHostedSignaling(label: string, socketUrls: string[]): void {
  const trackerHost = new URL(SELF_HOSTED_TRACKER!).host;
  const signaling = socketUrls.filter((u) => !isDevToolingSocket(u));
  log(`  [${label}] websocket connections observed: ${JSON.stringify(signaling)}`);

  const hitTracker = signaling.some((u) => {
    try {
      return new URL(u).host === trackerHost;
    } catch {
      return false;
    }
  });
  if (!hitTracker) {
    throw new Error(
      `[${label}] never opened a WebSocket to the self-hosted tracker (${trackerHost}) — signaling did not go through it`
    );
  }

  const hitPublicRelay = signaling.some((u) => {
    try {
      const host = new URL(u).host.split(':')[0];
      return publicNostrRelayHosts.some(
        (relayHost) => host === relayHost || host.endsWith(`.${relayHost}`)
      );
    } catch {
      return false;
    }
  });
  if (hitPublicRelay) {
    throw new Error(
      `[${label}] opened a WebSocket to a public Nostr relay — the self-hosted tracker config did not fully replace the defaults`
    );
  }
}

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

/** A couple of retries around navigation — the dev server can refuse the very
 * first connection for a moment right after it reports "ready" (Vite still
 * finishing its initial optimize pass). */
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
  return group.locator('button[aria-label^="Open Share for "]').count();
}

async function expectNames(roster: Locator, names: string[]): Promise<void> {
  for (const name of names) {
    await roster.getByText(name, { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  }
}

/**
 * Warm the dev server so Vite finishes pre-bundling deps before we measure —
 * same rationale as desktop-smoke.ts/mobile-smoke.ts's warmup: a cold first
 * hit against a freshly-spawned `astro dev` flakes (can even ECONNREFUSED
 * for a moment right after the harness's readiness probe succeeds).
 */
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

async function main() {
  if (ROOM_RELAY_MODE && SELF_HOSTED_TRACKER) {
    throw new Error(
      '--room-relay and --self-hosted-tracker are separate modes — pass one, not both.'
    );
  }
  await startRoomRelayIfNeeded();
  mountSelfHostedCollabConfig();
  mountRoomRelayCollabConfig();
  await harness.start();

  const browser: Browser = await chromium.launch();
  await warmup(browser);
  let contextA: BrowserContext | undefined;
  let contextB: BrowserContext | undefined;

  try {
    contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    contextB = await browser.newContext(
      MOBILE_PEER ? { ...devices['iPhone 15'] } : { viewport: { width: 1280, height: 800 } }
    );

    // Both contexts are genuinely-first-open browsers (fresh profiles) — mark
    // the builder's first-run onboarding tour as already-seen so its
    // full-screen spotlight overlay doesn't intercept clicks. This isn't
    // testing the tour; it's testing live collaboration.
    //
    // `--crdt-prose` ALSO seeds `collabTextCrdt: true` here — the flag is
    // read once at store-init time (settingsStore.loadSettings), so it has
    // to be in localStorage before the app's very first script runs; there's
    // no way to flip it mid-run without a reload that would tear the live
    // room down. Without the flag, this seeds exactly what the script always
    // seeded — zero behavior change for the default `test:collab` run.
    for (const [ctx, displayName] of [
      [contextA, 'Alex Rivera'],
      [contextB, 'Morgan Lee'],
    ] as const) {
      await ctx.addInitScript(
        ({ crdtProse, name }: { crdtProse: boolean; name: string }) => {
          localStorage.setItem(
            'cynario_settings',
            JSON.stringify({
              displayName: name,
              seenTours: { 'builder-first-run': 999 },
              ...(crdtProse ? { collabTextCrdt: true } : {}),
            })
          );
        },
        { crdtProse: CRDT_PROSE, name: displayName }
      );
    }

    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const consoleErrors: string[] = [];
    const socketUrls: Record<'A' | 'B', string[]> = { A: [], B: [] };
    for (const [label, page] of [
      ['A', pageA],
      ['B', pageB],
    ] as const) {
      page.on('console', (msg) => {
        if (msg.type() === 'error' && !isIgnorableConsoleNoise(msg.text())) {
          consoleErrors.push(`[${label}] ${msg.text()}`);
        }
      });
      page.on('pageerror', (err) => consoleErrors.push(`[${label}] pageerror: ${err.message}`));
      // Real network observation (not an app-added log) of every WebSocket
      // this page opens — the self-hosted-tracker/room-relay proofs below read this.
      page.on('websocket', (ws) => socketUrls[label].push(ws.url()));
      if (ROOM_RELAY_MODE) await installRtcProbe(page);
    }

    // --- 1. Context A: open the builder on a fresh scenario -----------------
    log('→ [A] opening builder (fresh scenario)…');
    await gotoWithRetry(pageA, `${BASE_URL}/builder`);
    const titleInputA = pageA.getByPlaceholder('Scenario title...');
    await titleInputA.waitFor({ state: 'visible', timeout: 20_000 });

    // --- 2. Context A: Share modal → Start live session ---------------------
    log('→ [A] opening Share modal…');
    await pageA.getByRole('button', { name: 'Share this scenario' }).click();
    await pageA.getByRole('button', { name: 'Work on this together, live' }).click();
    const startLiveButton = pageA.getByRole('button', { name: 'Start live session' });
    await startLiveButton.waitFor({ state: 'visible', timeout: 10_000 });
    log('→ [A] clicking "Start live session"…');
    await startLiveButton.click();

    const liveLinkInput = pageA.getByRole('textbox', { name: 'Live session link', exact: true });
    await liveLinkInput.waitFor({ state: 'visible', timeout: TIMEOUT_MS });
    const liveUrl = await liveLinkInput.inputValue();
    if (!/^https?:\/\/[^/]+\/live#[A-Za-z0-9_-]{43}$/.test(liveUrl)) {
      throw new Error('live link was not a compact /live capability');
    }
    log(`✓ [A] live session started; compact link length ${liveUrl.length} chars`);

    // Close the modal so it doesn't block clicks on the title input below.
    // (Two elements match "Close": the invisible backdrop button and the
    // visible footer button — target the visible one specifically.)
    await pageA.getByRole('button', { name: 'Close share dialog', exact: true }).click();

    // --- 3. Context B: open the live link, join --------------------------
    log('→ [B] opening the live link…');
    await gotoWithRetry(pageB, liveUrl);
    const joinButton = pageB.getByRole('button', { name: 'Join live session' });
    await joinButton.waitFor({ state: 'visible', timeout: 20_000 });
    log('→ [B] clicking "Join live session"…');
    await Promise.all([
      pageB.waitForURL(/\/builder\/?\?/, { timeout: 30_000 }),
      joinButton.click(),
    ]);

    // The phone builder is its own shell: its title field is labelled, not the
    // desktop toolbar's placeholder input.
    const titleInputB = MOBILE_PEER
      ? pageB.getByRole('textbox', { name: 'Scenario title', exact: true })
      : pageB.getByPlaceholder('Scenario title...');
    if (MOBILE_PEER) {
      // A phone joiner lands on Play, watching live; editing starts from the Scenes tab.
      await pageB.getByText(/^Watching live/).waitFor({ state: 'visible', timeout: 20_000 });
      // `dispatchEvent`: the dev-only element picker floats over the bottom tab bar.
      await pageB.getByRole('button', { name: 'Scenes', exact: true }).dispatchEvent('click');
    }
    await titleInputB.waitFor({ state: 'visible', timeout: 20_000 });

    // --- 4. Wait for both sides to see a connected peer ---------------------
    log('→ waiting for both sides to show a connected peer…');
    await poll('A sees 2 avatars', async () => (await avatarCount(pageA)) >= 2);
    await poll(
      'A toolbar shows "Live"',
      async () => (await pageA.getByText('Live', { exact: true }).count()) > 0
    );
    if (MOBILE_PEER) {
      // The phone shell has no desktop toolbar roster; the edits below prove B is live.
      log('✓ A sees the phone joined (2 avatars, "Live" indicator up)');
    } else {
      await poll('B sees 2 avatars', async () => (await avatarCount(pageB)) >= 2);
      await poll(
        'B toolbar shows "Live"',
        async () => (await pageB.getByText('Live', { exact: true }).count()) > 0
      );
      log('✓ both sides connected (2 avatars, "Live" indicator up)');
    }

    // The compact avatar is only a doorway: Share owns the complete named
    // roster and the honest local Ignore/Resume controls.
    log('→ [A] opening Morgan Lee from the participant avatar…');
    await pageA.getByRole('button', { name: 'Open Share for Morgan Lee', exact: true }).click();
    const rosterA = pageA.getByRole('list', { name: 'Participants in this live session' });
    await rosterA.waitFor({ state: 'visible', timeout: 10_000 });
    await expectNames(rosterA, ['Alex Rivera', 'Morgan Lee']);
    const morganRow = rosterA.locator('[data-participant-id]').filter({ hasText: 'Morgan Lee' });
    await poll('Morgan roster row receives focus', async () =>
      morganRow.evaluate((element) => document.activeElement === element)
    );
    if ((await liveLinkInput.inputValue()) !== liveUrl) {
      throw new Error('opening a participant rotated the active live invitation');
    }

    await pageA
      .getByRole('button', { name: "Ignore Morgan Lee's activity on this device", exact: true })
      .click();
    await pageA.getByRole('button', { name: 'Close share dialog', exact: true }).click();

    const ignoredTitle = `Ignored from B ${Date.now()}`;
    await titleInputB.fill(ignoredTitle);
    await titleInputB.blur();
    await new Promise((resolve) => setTimeout(resolve, 500));
    if ((await titleInputA.inputValue()) === ignoredTitle) {
      throw new Error('A applied an edit from a participant whose activity was ignored');
    }

    await pageA.getByRole('button', { name: 'Open Share for Morgan Lee', exact: true }).click();
    await pageA
      .getByRole('button', { name: "Resume Morgan Lee's activity on this device", exact: true })
      .click();
    await pageA.getByRole('button', { name: 'Close share dialog', exact: true }).click();

    const resumedTitle = `Resumed from B ${Date.now()}`;
    await titleInputB.fill(resumedTitle);
    await titleInputB.blur();
    await poll(
      "A accepts B's edits after Resume activity",
      async () => (await titleInputA.inputValue()) === resumedTitle
    );
    log('✓ named roster opens from avatars; Ignore/Resume is local and reversible');

    // --- 5. A edits the title → B sees it live ------------------------------
    const titleFromA = `Live from A ${Date.now()}`;
    log(`→ [A] editing title to "${titleFromA}"…`);
    await titleInputA.fill(titleFromA);
    await titleInputA.blur();
    await poll(
      "B sees A's title edit",
      async () => (await titleInputB.inputValue()) === titleFromA
    );
    log("✓ B's title updated live from A's edit");

    // --- 6. B edits the title → A sees it live ------------------------------
    const titleFromB = `Live from B ${Date.now()}`;
    log(`→ [B] editing title to "${titleFromB}"…`);
    await titleInputB.fill(titleFromB);
    await titleInputB.blur();
    await poll(
      "A sees B's title edit",
      async () => (await titleInputA.inputValue()) === titleFromB
    );
    log("✓ A's title updated live from B's edit");

    // --- 7. [--crdt-prose] Both sides type into the SAME scene prose AT ONCE,
    //        prove the CRDT merges both contributions (not LWW word-eating) --
    if (CRDT_PROSE) {
      log('→ [CRDT] opening the Start scene editor on both sides…');
      // Explorer row's accessible name is "<title> <end-cap tag>" — the Start
      // node's own row reads "Start Start" (title + the "Start" end-cap tag),
      // so this is intentionally NOT an exact match. Scoped to the Explorer's
      // <aside> specifically so it can never ambiguously match an unrelated
      // "Start ..." button elsewhere on the page (e.g. a closed-but-still-in-DOM
      // modal action).
      const startRowA = pageA.locator('aside').getByRole('button', { name: 'Start' }).first();
      const startRowB = pageB.locator('aside').getByRole('button', { name: 'Start' }).first();
      await startRowA.waitFor({ state: 'visible', timeout: 20_000 });
      await startRowB.waitFor({ state: 'visible', timeout: 20_000 });
      await startRowA.click();
      await startRowB.click();

      const proseSelector = '[data-testid="scene-prose-editor"] .cm-content';
      const proseA = pageA.locator(proseSelector);
      const proseB = pageB.locator(proseSelector);
      // Generous timeout: the Scene editor + CodeMirror are a lazy dynamic
      // import (`import('./scene-editor/airy/AiryEditor.svelte')`) — a cold
      // chunk fetch the FIRST time either page opens an editor can take
      // longer than the ordinary UI-only assertions above.
      await proseA.waitFor({ state: 'visible', timeout: 30_000 });
      await proseB.waitFor({ state: 'visible', timeout: 30_000 });

      // Distinct, greppable markers so convergence can be asserted on CONTENT
      // (both substrings present), not on an exact interleave ordering that
      // depends on unpredictable per-keystroke timing.
      const markerA = `AAA-alpha-${Date.now()}`;
      const markerB = `BBB-bravo-${Date.now()}`;

      log(`→ [CRDT] [A] and [B] typing INTERLEAVED keystrokes into the SAME field, concurrently…`);
      await Promise.all([
        (async () => {
          await proseA.click();
          await proseA.pressSequentially(markerA, { delay: 25 });
        })(),
        (async () => {
          await proseB.click();
          await proseB.pressSequentially(markerB, { delay: 25 });
        })(),
      ]);

      await poll("A's prose converges to include BOTH contributions", async () => {
        const text = await proseA.innerText();
        return text.includes(markerA) && text.includes(markerB);
      });
      await poll("B's prose converges to include BOTH contributions", async () => {
        const text = await proseB.innerText();
        return text.includes(markerA) && text.includes(markerB);
      });

      const finalA = await proseA.innerText();
      const finalB = await proseB.innerText();
      if (finalA !== finalB) {
        throw new Error(
          `[CRDT] both sides mention both contributions but did NOT converge to the ` +
            `IDENTICAL text — A=${JSON.stringify(finalA)} B=${JSON.stringify(finalB)}`
        );
      }
      log(
        `✓ [CRDT] both sides converged to the IDENTICAL merged text (${finalA.length} chars) — ` +
          'both concurrent contributions present, no LWW clobber'
      );
    }

    if (SELF_HOSTED_TRACKER) {
      log('→ verifying signaling went through the self-hosted tracker only…');
      assertSelfHostedSignaling('A', socketUrls.A);
      assertSelfHostedSignaling('B', socketUrls.B);
      log(
        '✓ both sides signaled exclusively through the self-hosted tracker (no public relay contacted)'
      );
    }

    if (ROOM_RELAY_MODE) {
      log('→ verifying the ENTIRE session went through the room relay, with P2P never invoked…');
      assertRoomRelayOnlyTraffic('A', socketUrls.A);
      assertRoomRelayOnlyTraffic('B', socketUrls.B);
      await assertNoWebRTCUsed('A', pageA);
      await assertNoWebRTCUsed('B', pageB);
      log('✓ both sides used the room relay exclusively — zero RTCPeerConnection constructions');
    }

    if (consoleErrors.length > 0) {
      log('⚠ console errors observed during the run:');
      for (const e of consoleErrors) log(`   ${e}`);
      throw new Error(`${consoleErrors.length} console error(s) during the collab session`);
    }

    log('');
    log('========================================================================');
    log(
      ROOM_RELAY_MODE
        ? 'COLLAB E2E (room relay, P2P disabled) — GREEN: bidirectional live sync + presence verified, zero WebRTC.'
        : SELF_HOSTED_TRACKER
          ? 'COLLAB E2E (self-hosted tracker) — GREEN: bidirectional live sync + presence + self-hosted-only signaling verified.'
          : CRDT_PROSE
            ? 'COLLAB E2E (--crdt-prose) — GREEN: bidirectional live sync + presence + concurrent scene-prose CRDT convergence verified.'
            : 'COLLAB E2E — GREEN: bidirectional live sync + presence verified.'
    );
    log('========================================================================');
  } finally {
    await contextA?.close();
    await contextB?.close();
    await browser.close();
    harness.stop();
    unmountSelfHostedCollabConfig();
    stopRoomRelay();
  }
}

main().catch((err) => {
  console.error('✗ COLLAB E2E FAILED:', err);
  process.exitCode = 1;
});
