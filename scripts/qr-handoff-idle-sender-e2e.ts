// bun scripts/qr-handoff-idle-sender-e2e.ts [--port 4399] [--idle-seconds 65]
//
// Regression for the 2026-11-30 QR handoff report: on the public (no
// config.json) path the receiver failed with "Couldn't reach the other screen"
// whenever the sender's QR room had been open for more than about a minute.
//
// Cause: Trystero 0.25.x pre-built a pool of WebRTC offers when the room
// opened. An offer older than its 57 s TTL was ICE-restarted on use, and the
// restarted offer went out with no candidates while its trickled candidates
// were dropped, so the answer arrived but the connection never left "new".
// Trystero 0.26 builds offers on demand. This script keeps that from coming
// back: it holds the sender's room open past the old TTL, then receives.
//
// No public relay is contacted. Every wss:// socket the pages open is served
// by an in-process Nostr relay stub, so the run is deterministic and offline.
// The stub only forwards the already-encrypted signaling events it is given,
// the same position a public relay is in; the scenario itself still travels
// over the end-to-end encrypted WebRTC data channel.
import assert from 'node:assert/strict';
import { chromium, type Browser, type BrowserContext, type WebSocketRoute } from 'playwright';
import { createScenario } from '../src/lib/storage';
import { createDevServerHarness } from '../src/lib/testing/devServer';

const flags = process.argv.slice(2);
const option = (name: string) =>
  flags.includes(name) ? flags[flags.indexOf(name) + 1] : undefined;
const server = createDevServerHarness({ port: Number(option('--port') ?? 4399) });
const idleMs = Number(option('--idle-seconds') ?? 65) * 1000;
const source = createScenario('Harbor Ferry Drill');
source.nodes[0].data.content = 'A fictional ferry operator rehearses a ticketing outage.';
let browser: Browser | undefined;

type Filter = { kinds?: number[]; [tag: `#${string}`]: string[] | undefined };
type NostrEvent = { id: string; kind: number; tags: string[][] };
interface Subscription {
  socket: WebSocketRoute;
  id: string;
  filters: Filter[];
}

/** One in-memory relay per URL, shared by every page in the run. */
const relays = new Map<string, Set<Subscription>>();

function matches(filter: Filter, event: NostrEvent): boolean {
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  for (const [key, values] of Object.entries(filter)) {
    if (!key.startsWith('#') || !Array.isArray(values)) continue;
    const name = key.slice(1);
    if (!event.tags.some(([tag, value]) => tag === name && values.includes(value))) return false;
  }
  return true;
}

function serveRelay(socket: WebSocketRoute): void {
  const url = socket.url();
  const subscriptions = relays.get(url) ?? new Set<Subscription>();
  relays.set(url, subscriptions);
  const own = new Map<string, Subscription>();
  socket.onMessage((frame) => {
    let message: unknown;
    try {
      message = JSON.parse(String(frame));
    } catch {
      return;
    }
    if (!Array.isArray(message)) return;
    const [type, ...rest] = message as [string, ...unknown[]];
    if (type === 'REQ') {
      const [id, ...filters] = rest as [string, ...Filter[]];
      const previous = own.get(id);
      if (previous) subscriptions.delete(previous);
      const subscription = { socket, id, filters };
      own.set(id, subscription);
      subscriptions.add(subscription);
      socket.send(JSON.stringify(['EOSE', id]));
    } else if (type === 'CLOSE') {
      const subscription = own.get(rest[0] as string);
      if (subscription) subscriptions.delete(subscription);
      own.delete(rest[0] as string);
    } else if (type === 'EVENT') {
      const event = rest[0] as NostrEvent;
      socket.send(JSON.stringify(['OK', event.id, true, '']));
      for (const subscription of subscriptions) {
        if (subscription.filters.some((filter) => matches(filter, event))) {
          subscription.socket.send(JSON.stringify(['EVENT', subscription.id, event]));
        }
      }
    }
  });
  socket.onClose(() => {
    for (const subscription of own.values()) subscriptions.delete(subscription);
    own.clear();
  });
}

async function context(): Promise<BrowserContext> {
  const ctx = await browser!.newContext({ viewport: { width: 1280, height: 900 } });
  // Public-site shape: no deploy config, so the default Trystero path runs.
  await ctx.route('**/config.json', (route) => route.fulfill({ status: 404, body: '' }));
  await ctx.routeWebSocket(/^wss:\/\//, serveRelay);
  return ctx;
}

async function openSender(ctx: BrowserContext): Promise<string> {
  await ctx.addInitScript((scenario) => {
    localStorage.setItem('cynario_scenario_index', JSON.stringify([scenario.id]));
    localStorage.setItem(`cynario_scenario_${scenario.id}`, JSON.stringify(scenario));
    localStorage.setItem(
      'cynario_settings',
      JSON.stringify({ seenTours: { 'builder-first-run': 999 } })
    );
  }, source);
  const sender = await ctx.newPage();
  sender.on('pageerror', (error) => console.error('[sender pageerror]', error.message));
  await sender.goto(`${server.baseUrl}/builder?id=${source.id}`);
  await sender.getByRole('button', { name: 'Share this scenario' }).click();
  await sender.getByRole('button', { name: /Share by QR code/ }).click();
  await sender.getByText('Waiting for a device').waitFor();
  return sender.getByLabel('QR room link').inputValue();
}

async function receive(link: string): Promise<void> {
  const ctx = await context();
  try {
    const page = await ctx.newPage();
    await page.goto(link);
    await page.getByRole('button', { name: 'Receive copy' }).click();
    const outcome = await Promise.race([
      page
        .getByRole('heading', { name: 'Saved to My scenarios' })
        .waitFor({ timeout: 30_000 })
        .then(() => 'saved'),
      page
        .getByRole('heading', { name: 'No copy received' })
        .waitFor({ timeout: 30_000 })
        .then(() => 'failed'),
    ]);
    assert.equal(
      outcome,
      'saved',
      'A receiver must connect to a sender whose room has been open a while'
    );
    const ids: string[] = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('cynario_scenario_index') ?? '[]')
    );
    assert.equal(ids.length, 1);
    assert.notEqual(ids[0], source.id);
  } finally {
    await ctx.close();
  }
}

let senderContext: BrowserContext | undefined;
try {
  await server.start();
  browser = await chromium.launch({ headless: true });
  senderContext = await context();
  const link = await openSender(senderContext);
  console.log(`Sender room open. Holding it idle for ${idleMs / 1000}s.`);
  await new Promise((resolve) => setTimeout(resolve, idleMs));
  // Two receivers in a row: the old failure depended on which side's offer
  // won the race, so one lucky pass would not prove much.
  await receive(link);
  console.log('First receiver saved a copy from an idle sender.');
  await receive(link);
  console.log('Second receiver saved a copy from the same idle sender.');
} finally {
  await senderContext?.close();
  await browser?.close();
  server.stop();
}
