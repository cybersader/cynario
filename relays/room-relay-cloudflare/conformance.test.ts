/**
 * Runs the shared room relay conformance suite (`../room-relay/conformance.ts`)
 * against the Cloudflare Worker and Durable Objects in this folder, inside
 * Miniflare (the local workerd runtime that `wrangler dev` uses). No network,
 * no Cloudflare account.
 *
 *   cd relays/room-relay-cloudflare && bun install && bun test conformance.test.ts
 *
 * One Miniflare instance is booted per distinct set of limits and reused,
 * because booting and disposing workerd for every case is slow and flaky under
 * load. Between cases the suite closes its sockets and `stop()` waits until
 * /health reports zero rooms, so counts never leak from one case into the
 * next. Logs are everything workerd wrote to stdout and stderr, which is what
 * the blindness case inspects.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CONFORMANCE_HEALTH_KEY,
  HEALTH_HEADER,
  HEARTBEAT_ACK,
  HEARTBEAT_FRAME,
  defineRoomRelayConformance,
  primeForRelayClose,
  waitOpen,
  waitSweptClose,
} from '../room-relay/conformance';
import {
  LONE_CLOSE_CODE as BUN_LONE_CLOSE_CODE,
  readConfig as readBunConfig,
} from '../room-relay/server.mjs';
import { MAX_RELAY_BLOB_CHARS } from '../../src/lib/p2p/relayCrypto';
import {
  HEARTBEAT_FRAME as CLIENT_HEARTBEAT_FRAME,
  RELAY_HEARTBEAT_INTERVAL_MS,
  RELAY_LONE_CLOSE_CODE,
} from '../../src/lib/p2p/relayTransport';
import { bootWorkerRelay, workerScriptPath as scriptPath } from './local';
import * as worker from './src/config.mjs';

const shared = new Map<string, Promise<Awaited<ReturnType<typeof bootWorkerRelay>>>>();

afterAll(async () => {
  for (const instance of shared.values()) await (await instance).stop();
  shared.clear();
});

async function drained(httpBase: string): Promise<void> {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const res = await fetch(`${httpBase}/health`, {
      headers: { [HEALTH_HEADER]: CONFORMANCE_HEALTH_KEY },
    });
    const body = (await res.json()) as { rooms: number };
    if (body.rooms === 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('relay did not drain between cases');
}

defineRoomRelayConformance({
  name: 'Cloudflare Worker + Durable Object (Miniflare)',
  timeoutMs: 20_000,
  async boot(overrides = {}) {
    const withHealth = { healthSecret: CONFORMANCE_HEALTH_KEY, ...overrides };
    if (!withHealth.healthSecret) {
      // Without the key /health cannot report counts to drain on: use a private instance.
      const own = await bootWorkerRelay(withHealth);
      return own;
    }
    const key = JSON.stringify(withHealth);
    if (!shared.has(key)) shared.set(key, bootWorkerRelay(withHealth));
    const instance = await shared.get(key)!;
    return { ...instance, stop: () => drained(instance.httpBase) };
  },
});

describe('Cloudflare relay: Worker-only rules', () => {
  test('the relay source contains no console call, so nothing per connection is logged', () => {
    const source = readFileSync(scriptPath, 'utf8');
    const configSource = readFileSync(new URL('./src/config.mjs', import.meta.url), 'utf8');
    expect(configSource).not.toMatch(/\bconsole\s*\.|\bstorage\s*\./);
    expect(source).not.toMatch(/\bconsole\s*\./);
    // The alarm clock (setAlarm) is the only storage API allowed: it holds a time, no data.
    expect(source).not.toMatch(
      /\bstorage\s*\.\s*(put|get|delete|deleteAll|list|sql|transaction)\b/
    );
    expect([...source.matchAll(/\bstorage\.(\w+)/g)].map((m) => m[1])).toEqual(['setAlarm']);
  });

  test('default frame cap is about 17 MiB: above the largest sealed blob, close to it, both relays', () => {
    const cap = worker.readConfig({}).maxMessageBytes;
    expect(cap).toBe(readBunConfig({}).maxMessageBytes);
    expect(cap).toBeGreaterThan(MAX_RELAY_BLOB_CHARS + 512);
    expect(cap).toBeLessThan(MAX_RELAY_BLOB_CHARS + 2 * 1024 * 1024);
    const template = readFileSync(
      fileURLToPath(new URL('./wrangler.template.jsonc', import.meta.url)),
      'utf8'
    );
    expect(template).toContain(`"MAX_MESSAGE_BYTES": "${cap}"`);
  });

  test('the client heartbeat matches the relay auto-response and beats well inside the idle timeout', () => {
    expect(CLIENT_HEARTBEAT_FRAME).toBe(worker.HEARTBEAT_FRAME);
    expect(HEARTBEAT_FRAME).toBe(worker.HEARTBEAT_FRAME);
    expect(HEARTBEAT_ACK).toBe(worker.HEARTBEAT_ACK);
    expect(RELAY_HEARTBEAT_INTERVAL_MS * 3).toBeLessThanOrEqual(
      worker.readConfig({}).idleTimeoutMs
    );
  });

  test('idle sweep: silent sockets are closed by the sweep and free the global cap; heartbeats keep a socket', async () => {
    const relay = await bootWorkerRelay(
      { maxTotalConnections: 4, maxConnectionsPerRoom: 3, healthSecret: CONFORMANCE_HEALTH_KEY },
      { IDLE_TIMEOUT_S: '1' }
    );
    const sockets: WebSocket[] = [];
    try {
      const silent: WebSocket[] = [];
      const rooms = ['d1', 'd2'].map((r) => r.repeat(8));
      for (const room of rooms) {
        for (let i = 0; i < 2; i++) {
          const ws = new WebSocket(`${relay.wsBase}/room/${room}`);
          sockets.push(ws);
          await waitOpen(ws);
          if (room === rooms[0] && i === 0) continue; // the kept socket
          // One heartbeat now, then silence past the idle timeout (see primeForRelayClose).
          primeForRelayClose(ws);
          silent.push(ws);
        }
      }
      const kept = sockets[0];
      const beat = setInterval(() => kept.send(HEARTBEAT_FRAME), 200);
      try {
        const victimRoom = 'v'.repeat(32);
        const full = await fetch(`${relay.httpBase}/room/${victimRoom}`, {
          headers: { upgrade: 'websocket' },
        });
        expect(full.status).toBe(503);

        // Sweep both rooms every 250 ms until the silent sockets go, with a
        // generous bound, so a slow runner's late alarm is not a failure.
        const codes = await Promise.all(
          silent.map((ws) =>
            waitSweptClose(relay, ws, rooms).then(({ code, reason }) => `${code} ${reason}`)
          )
        );
        expect(codes).toEqual(Array(3).fill('4001 idle timeout'));
        expect(kept.readyState).toBe(WebSocket.OPEN);

        // The swept slots are back: a new socket in a fresh room is admitted.
        const victim = new WebSocket(`${relay.wsBase}/room/${victimRoom}`);
        sockets.push(victim);
        await waitOpen(victim);
        const counts = await (
          await fetch(`${relay.httpBase}/health`, {
            headers: { [HEALTH_HEADER]: CONFORMANCE_HEALTH_KEY },
          })
        ).json();
        expect(counts).toEqual({ ok: true, rooms: 2, connections: 2 });
      } finally {
        clearInterval(beat);
      }
    } finally {
      for (const ws of sockets) ws.close();
      await relay.stop();
    }
  }, 60_000);

  test('heartbeat-only sockets parked in junk rooms cannot hold the global cap (review probe D)', async () => {
    // One address parks heartbeating sockets in pairs (so the lone sweep does
    // not apply) across junk rooms. The per-address cap stops it short of the
    // global cap, and a different address still gets in. Locally Miniflare
    // takes CF-Connecting-IP from the client; in production Cloudflare sets it.
    const relay = await bootWorkerRelay({
      maxTotalConnections: 4,
      maxConnectionsPerRoom: 2,
      maxConnectionsPerIp: 2,
      healthSecret: CONFORMANCE_HEALTH_KEY,
    });
    const sockets: WebSocket[] = [];
    const openFrom = (ip: string, room: string) =>
      new Promise<boolean>((resolve) => {
        const ws = new WebSocket(`${relay.wsBase}/room/${room}`, {
          headers: { 'cf-connecting-ip': ip },
        } as unknown as string[]);
        sockets.push(ws);
        ws.addEventListener('open', () => resolve(true));
        ws.addEventListener('error', () => resolve(false));
        ws.addEventListener('close', () => resolve(false));
      });
    const beat = setInterval(() => {
      for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(HEARTBEAT_FRAME);
    }, 200);
    try {
      const hog: boolean[] = [];
      for (const r of ['g1', 'g2']) {
        for (let i = 0; i < 2; i++) hog.push(await openFrom('203.0.113.7', r.repeat(8)));
      }
      expect(hog).toEqual([true, true, false, false]);
      expect(await openFrom('198.51.100.9', 'v'.repeat(32))).toBe(true);
    } finally {
      clearInterval(beat);
      for (const ws of sockets) ws.close();
      await relay.stop();
    }
  }, 20_000);

  test('the per-address count is keyed by a salted hash held in memory, never the address', () => {
    const source = readFileSync(scriptPath, 'utf8');
    expect(source).toMatch(/crypto\.getRandomValues\(new Uint8Array\(32\)\)/);
    // The address is read once, at reserve, and handed to the ledger, which hashes it.
    expect([...source.matchAll(/'cf-connecting-ip'/g)]).toHaveLength(1);
    expect(source).not.toMatch(/ip:\s*request\.headers|serializeAttachment\(\{[^}]*\bip\b\s*[,:}]/);
  });

  test('both relays and the client agree on the lone close code and default limits', () => {
    expect(worker.LONE_CLOSE_CODE).toBe(RELAY_LONE_CLOSE_CODE);
    expect(BUN_LONE_CLOSE_CODE).toBe(RELAY_LONE_CLOSE_CODE);
    const cf = worker.readConfig({});
    const bun = readBunConfig({});
    expect(cf.loneTimeoutMs).toBe(180_000);
    expect(bun.loneTimeoutMs).toBe(cf.loneTimeoutMs);
    expect(bun.maxConnectionsPerIp).toBe(cf.maxConnectionsPerIp);
    // The lone timeout outlasts the idle timeout, so a quiet pair is never mistaken for a lone socket.
    expect(cf.loneTimeoutMs).toBeGreaterThan(cf.idleTimeoutMs);
  });

  test('HEALTH_SECRET is never committed in the template', () => {
    const template = readFileSync(
      fileURLToPath(new URL('./wrangler.template.jsonc', import.meta.url)),
      'utf8'
    );
    expect(template).not.toMatch(/"HEALTH_SECRET"\s*:/);
  });

  test('ALLOWED_ORIGINS refuses a socket from another origin and accepts the listed one', async () => {
    const relay = await bootWorkerRelay({}, { ALLOWED_ORIGINS: 'https://app.example.org' });
    try {
      const room = 'r'.repeat(32);
      const denied = await fetch(`${relay.httpBase}/room/${room}`, {
        headers: { origin: 'https://evil.example', upgrade: 'websocket' },
      });
      expect(denied.status).toBe(403);
      const missing = await fetch(`${relay.httpBase}/room/${room}`);
      expect(missing.status).toBe(403);
      // An allowed origin passes the gate; a non-upgrade request then fails the upgrade (400).
      const allowed = await fetch(`${relay.httpBase}/room/${room}`, {
        headers: { origin: 'https://app.example.org' },
      });
      expect(allowed.status).toBe(400);
    } finally {
      await relay.stop();
    }
  }, 20_000);

  test('the committed wrangler template carries no account id, zone id or secret', () => {
    const template = readFileSync(
      fileURLToPath(new URL('./wrangler.template.jsonc', import.meta.url)),
      'utf8'
    );
    expect(template).not.toMatch(/"account_id"\s*:/);
    expect(template).not.toMatch(/"zone_id"\s*:/);
    expect(template).not.toMatch(/"ADMISSION_SECRET"\s*:/);
    expect(template).toMatch(/"observability"\s*:\s*\{\s*"enabled"\s*:\s*false/);
  });
});
