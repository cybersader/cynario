// bun scripts/qr-handoff-e2e.ts [--port 4398] [--screenshots .scratch-qr/screens]
// Fresh Chromium contexts talk through the real local relay. The sender's
// encrypted offer can be held at the network boundary to show the receive
// state and prove that disconnecting before delivery saves nothing.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createRoomRelayServer } from '../relays/room-relay/server.mjs';
import { buildHandoffInvite } from '../src/lib/liveInvite';
import { createScenario } from '../src/lib/storage';
import { createDevServerHarness } from '../src/lib/testing/devServer';
import { deriveRoomCredentials } from '../src/lib/p2p/roomDerivation';
import {
  decryptRelayEnvelope,
  encryptRelayEnvelope,
  importRelayKey,
} from '../src/lib/p2p/relayCrypto';
import {
  HANDOFF_ACTION,
  HANDOFF_PROTOCOL_VERSION as v,
  MAX_SNAPSHOT_MESSAGE_CHARS,
} from '../src/lib/p2p/protocol';

const flags = process.argv.slice(2);
const option = (name: string) =>
  flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const server = createDevServerHarness({ port: Number(option('--port') ?? 4398) });
const screenshots = option('--screenshots');
const relay = createRoomRelayServer({ port: 0, admissionSecret: '' });
const relayUrl = `ws://127.0.0.1:${relay.port}`;
const source = createScenario('Spot the Phish');
source.nodes[0].data.content = 'A sample for the local room exercise. '.repeat(32);
let browser: Browser | undefined;

async function context(width = 1280): Promise<BrowserContext> {
  const ctx = await browser!.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    colorScheme: 'dark',
  });
  await ctx.route('**/config.json', (route) => route.fulfill({ json: { collab: { relayUrl } } }));
  return ctx;
}

async function screenshot(page: Page, state: string, width: number): Promise<void> {
  if (screenshots) {
    const path = resolve(screenshots);
    await mkdir(path, { recursive: true });
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      `${state}: viewport overflow`
    );
    await page.screenshot({
      path: resolve(path, `${state}-${width}.png`),
      style: '#__pkbar, [data-dev-chrome] { display: none !important; }',
    });
  }
}

async function showSender(ctx: BrowserContext, mobile = false) {
  let releaseOffer: (() => void) | undefined;
  await ctx.routeWebSocket(`${relayUrl}/room/**`, (ws) => {
    const remote = ws.connectToServer();
    ws.onMessage((frame) => {
      if (typeof frame === 'string' && frame.length > 1000 && !releaseOffer) {
        releaseOffer = () => remote.send(frame);
      } else {
        remote.send(frame);
      }
    });
  });
  await ctx.addInitScript(
    ({ scenario, protectedSource }) => {
      localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
      localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
      localStorage.setItem(
        'cynario_settings',
        JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
      );
      if (protectedSource) {
        localStorage.setItem(
          `cynario_scenario_provenance_${scenario.id}`,
          JSON.stringify({
            format: 'scenario-provenance/1',
            classification: 'protected-source',
            scenarioId: scenario.id,
            sourceUrl: 'https://example.invalid/test-catalog.json',
            sourceId: 'fixture-source',
            revision: 'fixture-version',
            originalScenarioId: 'fixture-original',
            importedAt: scenario.meta.created,
            publisher: { status: 'unsigned' },
          })
        );
      }
    },
    { scenario: source, protectedSource: mobile }
  );
  const sender = await ctx.newPage();
  let connected = false;
  sender.on('websocket', (socket) => {
    if (socket.url().startsWith(relayUrl)) connected = true;
  });
  await sender.goto(`${server.baseUrl}/builder?id=${source.id}`);
  if (mobile) await sender.getByRole('button', { name: 'More', exact: true }).click();
  await sender.getByRole('button', { name: 'Share this scenario' }).click();
  await sender.getByRole('button', { name: /Share by QR code/ }).click();
  if (mobile) {
    await sender.getByRole('heading', { name: 'Share this protected-source scenario?' }).waitFor();
    assert.equal(connected, false, 'Protected source prompts before the room opens');
    await sender.getByRole('button', { name: 'Create transferable copy' }).click();
  }
  await sender.getByText('Waiting for a device').waitFor();
  const link = await sender.getByLabel('QR room link').inputValue();
  assert(link.length < 100);
  return {
    sender,
    link,
    release: () => {
      assert(releaseOffer, 'The full offer must be held before it can be released');
      releaseOffer();
    },
  };
}

async function enterReceiver(ctx: BrowserContext, link: string) {
  const page = await ctx.newPage();
  let connected = false;
  page.on('websocket', (socket) => {
    if (socket.url().startsWith(relayUrl)) connected = true;
  });
  await page.goto(link);
  const receive = page.getByRole('button', { name: 'Receive copy' });
  await receive.waitFor();
  assert.equal(new URL(page.url()).hash, '', 'Receiver strips the code before connecting');
  assert.equal(connected, false, 'Opening a link does not connect before the explicit tap');
  await receive.click();
  return page;
}

async function libraryIds(page: Page): Promise<string[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]'));
}

async function normalHandoff(width: number, testClosedCode: boolean) {
  const from = await context(width);
  const to = await context(width);
  try {
    const { sender, link, release } = await showSender(from, width === 390);
    await screenshot(sender, 'sender-waiting', width);
    const receiver = await enterReceiver(to, link);
    await receiver
      .getByRole('heading', { name: "Receiving 'Spot the Phish' from a nearby device" })
      .waitFor();
    assert.deepEqual(await libraryIds(receiver), []);
    await screenshot(receiver, 'receiver-receiving', width);
    // Presence of the metadata on the receiver does not prove the sender's
    // WebSocket hook has received its next frame yet.
    await retryRelease(release);
    await receiver.getByRole('heading', { name: 'Saved to My scenarios' }).waitFor();
    await sender.getByText('1 device received a copy', { exact: true }).waitFor();
    const ids = await libraryIds(receiver);
    assert.equal(ids.length, 1);
    assert.notEqual(ids[0], source.id);
    const savedTitle = await receiver.evaluate(
      (id) => JSON.parse(localStorage.getItem(`cynario_scenario_${id}`)!).meta.title,
      ids[0]
    );
    assert.equal(savedTitle, source.meta.title);
    assert(
      !(
        await receiver.getByRole('link', { name: 'Open in My scenarios' }).getAttribute('href')
      )?.includes('live=')
    );
    await screenshot(sender, 'sender-received', width);
    await screenshot(receiver, 'receiver-saved', width);
    await sender.getByRole('button', { name: 'Close room', exact: true }).click();
    await sender.getByRole('heading', { name: 'QR room closed' }).waitFor();
    if (testClosedCode) {
      const third = await context();
      try {
        const late = await enterReceiver(third, link);
        await late
          .getByText(
            "Couldn't reach the other screen. Nothing was saved. Ask them to send a link or file instead."
          )
          .waitFor({ timeout: 25_000 });
        assert.deepEqual(await libraryIds(late), []);
      } finally {
        await third.close();
      }
    }
  } finally {
    await from.close();
    await to.close();
  }
}

async function retryRelease(release: () => void): Promise<void> {
  for (let i = 0; i < 100; i++) {
    try {
      release();
      return;
    } catch (error) {
      if (i === 99) throw error;
      await new Promise((done) => setTimeout(done, 10));
    }
  }
}

async function interruptedHandoff() {
  const from = await context();
  const to = await context();
  try {
    const { link } = await showSender(from);
    const receiver = await enterReceiver(to, link);
    await receiver.getByRole('heading', { name: /Receiving 'Spot the Phish'/ }).waitFor();
    await from.close();
    await receiver.getByText(/The other screen closed before the copy finished/).waitFor();
    assert.deepEqual(await libraryIds(receiver), []);
  } finally {
    await from.close();
    await to.close();
  }
}

async function refusedOffer(scenarioJson: string, expected: RegExp) {
  const invite = buildHandoffInvite(server.baseUrl);
  const credentials = await deriveRoomCredentials(invite.capability, 'handoff');
  const key = await importRelayKey(credentials.relayKey);
  const to = await context();
  const socket = new WebSocket(`${relayUrl}/room/${credentials.roomId}`);
  try {
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error('Fixture relay connection timed out')), 5000);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          done();
        },
        { once: true }
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          fail(new Error('Fixture relay connection failed'));
        },
        { once: true }
      );
    });
    let sent = false;
    const sendTestOffer = async (event: MessageEvent) => {
      const frame = JSON.parse(event.data);
      if (sent || frame.type !== 'msg') return;
      const payload = (await decryptRelayEnvelope(key, frame.blob)) as {
        a?: string;
        d?: { type?: string };
      } | null;
      if (sent || payload?.a !== HANDOFF_ACTION || payload.d?.type !== 'hello') return;
      sent = true;
      for (const message of [
        { v, type: 'meta', title: 'Test sender', sizeChars: 2 },
        { v, type: 'offer', scenarioJson },
      ]) {
        const blob = await encryptRelayEnvelope(key, { a: HANDOFF_ACTION, d: message });
        socket.send(JSON.stringify({ type: 'msg', to: frame.from, blob }));
      }
    };
    let rejectFixture: (reason: unknown) => void;
    const fixtureFailure = new Promise<never>((_, reject) => {
      rejectFixture = reject;
    });
    socket.addEventListener('message', (event) => {
      void sendTestOffer(event).catch(rejectFixture);
    });
    const receiver = await enterReceiver(to, invite.url);
    await Promise.race([receiver.getByText(expected).waitFor(), fixtureFailure]);
    assert.deepEqual(await libraryIds(receiver), []);
  } finally {
    socket.close();
    await to.close();
  }
}

try {
  await server.start();
  browser = await chromium.launch({ headless: true });
  await normalHandoff(1280, true);
  console.log('Desktop transfer and post-close replay passed.');
  await normalHandoff(390, false);
  console.log('390px transfer passed.');
  await refusedOffer(
    'a'.repeat(MAX_SNAPSHOT_MESSAGE_CHARS + 1),
    /scenario was too large to receive/
  );
  await refusedOffer('{}', /This scenario couldn't be checked/);
  console.log('Over-limit and invalid copies rejected with nothing saved.');
  await interruptedHandoff();
  console.log('Sender disconnect before delivery saved nothing.');
} finally {
  await browser?.close();
  server.stop();
  relay.stop(true);
}
