// bun scripts/relay-ladder-e2e.ts [--relay worker|bun] [--port 4399] [--only handoff,audience,coedit] [--mobile]
//
// Relay ladder rung 1, end to end in two real browsers on a simulated blocked
// network: every page has WebRTC removed (RTCPeerConnection throws), so the
// only way two browsers can reach each other is the configured room relay.
// By default the relay is the Cloudflare Worker and Durable Object running
// locally in Miniflare (`relays/room-relay-cloudflare/`); `--relay bun` uses
// the Bun container's server instead.
//
// Flows, each timed from the user's action to the visible result:
//   handoff   Builder "Share by QR code", second browser opens the link and
//             receives a saved copy.
//   audience  Presenter starts a participant link, second browser opens it
//             and shows the presenter's current view.
//   coedit    Delegates to scripts/collab-e2e.ts --room-relay --room-relay-url,
//             which already asserts two browsers co-edit with zero
//             RTCPeerConnections.
//
// --mobile: the second browser in every flow (QR receiver, participant,
// co-edit joiner) emulates an iPhone 15 (viewport, touch, mobile user agent).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium, devices, type Browser, type BrowserContext, type Page } from 'playwright';
import { createRoomRelayServer } from '../relays/room-relay/server.mjs';
import { bootWorkerRelay } from '../relays/room-relay-cloudflare/local';
import { createScenario } from '../src/lib/storage';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const flags = process.argv.slice(2);
const option = (name: string) =>
  flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const relayKind = option('--relay') ?? 'worker';
const only = new Set((option('--only') ?? 'handoff,audience,coedit').split(','));
const port = Number(option('--port') ?? 4399);
const mobile = flags.includes('--mobile');
const PHONE = devices['iPhone 15'];
const server = createDevServerHarness({ port });

const timings: Record<string, number> = {};
let browser: Browser | undefined;
let relayUrl = '';
let stopRelay: () => Promise<void> | void = () => undefined;

function log(line: string): void {
  console.log(`[relay-ladder-e2e] ${line}`);
}

async function startRelay(): Promise<void> {
  if (relayKind === 'bun') {
    const relay = createRoomRelayServer({ port: 0, admissionSecret: '' });
    relayUrl = `ws://127.0.0.1:${relay.port}`;
    stopRelay = () => relay.stop(true);
  } else {
    const relay = await bootWorkerRelay();
    relayUrl = relay.wsBase;
    stopRelay = () => relay.stop();
  }
  log(`relay (${relayKind}) at ${relayUrl}`);
}

/** A browser context on a network where WebRTC cannot work and the relay is configured. */
async function blockedNetworkContext(scenario?: ReturnType<typeof createScenario>, phone = false) {
  const ctx = await browser!.newContext(
    phone ? { ...PHONE } : { viewport: { width: 1280, height: 900 } }
  );
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.baseUrl });
  await ctx.route('**/config.json', (route) => route.fulfill({ json: { collab: { relayUrl } } }));
  await ctx.addInitScript(
    ({ scenario }) => {
      const blocked = function () {
        (window as unknown as { __rtcAttempts: number }).__rtcAttempts += 1;
        throw new DOMException('WebRTC is blocked on this network', 'NotSupportedError');
      };
      (window as unknown as { __rtcAttempts: number }).__rtcAttempts = 0;
      Object.defineProperty(window, 'RTCPeerConnection', { value: blocked, configurable: false });
      Object.defineProperty(window, 'webkitRTCPeerConnection', {
        value: blocked,
        configurable: false,
      });
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
      );
      if (scenario) {
        localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
        localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      }
    },
    { scenario }
  );
  return ctx;
}

function watchRelay(page: Page): { used: () => boolean } {
  let used = false;
  page.on('pageerror', (error) => log(`page error: ${error.message}`));
  page.on('websocket', (socket) => {
    if (socket.url().startsWith(relayUrl)) used = true;
  });
  return { used: () => used };
}

async function rtcAttempts(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __rtcAttempts: number }).__rtcAttempts);
}

async function handoff(): Promise<void> {
  const source = createScenario('Relay ladder drill');
  const from = await blockedNetworkContext(source);
  const to = await blockedNetworkContext(undefined, mobile);
  try {
    const sender = await from.newPage();
    const senderRelay = watchRelay(sender);
    await sender.goto(`${server.baseUrl}/builder?id=${source.id}`);
    if (process.env.RELAY_E2E_SHOTS) {
      await sender.waitForTimeout(5000);
      await sender.screenshot({ path: '/tmp/relay-ladder-scratch/sender.png' });
    }
    await sender.getByRole('button', { name: 'Share this scenario' }).click();
    await sender.getByRole('button', { name: /Share by QR code/ }).click();
    await sender.getByText('Waiting for a device').waitFor();
    const link = await sender.getByLabel('QR room link').inputValue();

    const receiver = await to.newPage();
    const receiverRelay = watchRelay(receiver);
    await receiver.goto(link);
    const receive = receiver.getByRole('button', { name: 'Receive copy' });
    await receive.waitFor();
    const started = performance.now();
    await receive.click();
    await receiver.getByRole('heading', { name: 'Saved to My scenarios' }).waitFor();
    await sender.getByText('1 device received a copy', { exact: true }).waitFor();
    timings.handoff = Math.round(performance.now() - started);
    assert(senderRelay.used() && receiverRelay.used(), 'both handoff pages used the relay');
    assert.equal(await rtcAttempts(sender), 0, 'sender attempted no WebRTC');
    assert.equal(await rtcAttempts(receiver), 0, 'receiver attempted no WebRTC');
    log(`handoff: saved on the second browser ${timings.handoff} ms after "Receive copy"`);
  } finally {
    await from.close();
    await to.close();
  }
}

async function audience(): Promise<void> {
  const source = createScenario('Relay ladder audience');
  const hostCtx = await blockedNetworkContext(source);
  const viewerCtx = await blockedNetworkContext(undefined, mobile);
  try {
    const presenter = await hostCtx.newPage();
    const presenterRelay = watchRelay(presenter);
    await presenter.goto(`${server.baseUrl}/presenter?id=${source.id}`, {
      waitUntil: 'networkidle',
    });
    // Participant links share what the same-device participant window has confirmed.
    const popup = hostCtx.waitForEvent('page');
    await presenter
      .getByRole('button', {
        name: /Start presentation and open participant|Reopen presentation and open participant/,
      })
      .click();
    await (await popup).waitForLoadState('domcontentloaded');
    await presenter.getByText('Participant: connected', { exact: true }).waitFor();
    await presenter.locator('[data-open-audience-share]').click();
    const started = performance.now();
    await presenter.getByRole('button', { name: 'Start sharing', exact: true }).click();
    if (process.env.RELAY_E2E_SHOTS) {
      await presenter.waitForTimeout(6000);
      await presenter.screenshot({ path: '/tmp/relay-ladder-scratch/presenter.png' });
      log(
        `presenter status: ${await presenter.locator('[role="dialog"] [role="status"]').allInnerTexts()}`
      );
    }
    await presenter.getByRole('button', { name: 'Copy link', exact: true }).waitFor();
    await presenter.getByRole('button', { name: 'Copy link', exact: true }).click();
    const link = await presenter.evaluate(() => navigator.clipboard.readText());
    assert(link.includes('#'), 'participant link carries its capability in the fragment');

    const viewer = await viewerCtx.newPage();
    const viewerRelay = watchRelay(viewer);
    await viewer.goto(link);
    await viewer.getByRole('heading', { name: 'Participant view' }).waitFor();
    if (process.env.RELAY_E2E_SHOTS) {
      await viewer.waitForTimeout(8000);
      await viewer.screenshot({ path: '/tmp/relay-ladder-scratch/viewer.png' });
      log(`viewer text: ${(await viewer.locator('main, body').first().innerText()).slice(0, 600)}`);
      log(`start node title: ${source.nodes[0]!.data.title}`);
    }
    // "Connected to the current view" is the 'live' state: the presenter's
    // signed view packet crossed the relay and verified. The default Start
    // Scene is not a remote-displayable kind, so the delivered view is the
    // honest "not supported" card rather than slide content.
    await viewer.getByText('Connected to the current view', { exact: true }).waitFor({
      timeout: 20_000,
    });
    await viewer.getByRole('heading', { name: 'Current view unavailable' }).waitFor();
    timings.audience = Math.round(performance.now() - started);
    assert(presenterRelay.used() && viewerRelay.used(), 'both audience pages used the relay');
    assert.equal(await rtcAttempts(presenter), 0, 'presenter attempted no WebRTC');
    assert.equal(await rtcAttempts(viewer), 0, 'participant attempted no WebRTC');
    log(`participant link: current view shown ${timings.audience} ms after "Start sharing"`);
  } finally {
    await hostCtx.close();
    await viewerCtx.close();
  }
}

async function coedit(): Promise<void> {
  const started = performance.now();
  const code = await new Promise<number>((resolve) => {
    const child = spawn(
      'bun',
      [
        'scripts/collab-e2e.ts',
        '--',
        '--room-relay',
        '--room-relay-url',
        relayUrl,
        '--port',
        String(port + 1),
        ...(mobile ? ['--mobile-peer'] : []),
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    child.stdout?.on('data', (d) => process.stdout.write(`[coedit] ${String(d)}`));
    child.stderr?.on('data', (d) => process.stderr.write(`[coedit!] ${String(d)}`));
    child.on('exit', (c) => resolve(c ?? 1));
  });
  timings.coedit = Math.round(performance.now() - started);
  assert.equal(code, 0, 'collab-e2e --room-relay passed against this relay');
  log(`co-edit: collab-e2e passed over the ${relayKind} relay in ${timings.coedit} ms total`);
}

try {
  await startRelay();
  await server.start();
  browser = await chromium.launch({ headless: true });
  if (only.has('handoff')) await handoff();
  if (only.has('audience')) await audience();
  await browser.close();
  browser = undefined;
  server.stop();
  if (only.has('coedit')) await coedit();
  log(
    `PASS ${JSON.stringify({ relay: relayKind, secondSide: mobile ? 'iPhone 15' : 'desktop', timingsMs: timings })}`
  );
} finally {
  await browser?.close();
  server.stop();
  await stopRelay();
}
