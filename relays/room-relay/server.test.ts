/**
 * Room-relay server tests: run with `bun test relays/room-relay/server.test.ts`
 * (Bun's own test runner, kept out of vitest's `src/**\/*.test.ts` glob on
 * purpose: this boots real `Bun.serve` instances with real WebSocket clients).
 *
 * The cases live in `conformance.ts` so the exact same suite also runs against
 * the Cloudflare Worker and Durable Object in `relays/room-relay-cloudflare/`.
 * That shared suite is what keeps `src/lib/p2p/relayTransport.ts` working
 * unchanged against either relay: connection and broadcast correctness, size
 * and rate limits, per-room and global caps, room GC, admission tokens, and
 * BLINDNESS (the relayed blob never appears in the relay's logs).
 */
import { spyOn } from 'bun:test';
import { createRoomRelayServer } from './server.mjs';
import { CONFORMANCE_HEALTH_KEY, defineRoomRelayConformance, waitMessage } from './conformance';

defineRoomRelayConformance({
  name: 'Bun container (server.mjs)',
  async boot(overrides = {}) {
    const lines: string[] = [];
    const logSpy = spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    const server = createRoomRelayServer({
      port: 0,
      healthSecret: CONFORMANCE_HEALTH_KEY,
      ...overrides,
    });
    return {
      wsBase: `ws://localhost:${server.port}`,
      httpBase: `http://localhost:${server.port}`,
      logs: () => lines.join('\n'),
      stop() {
        server.stop(true);
        logSpy.mockRestore();
      },
    };
  },
});

import { expect, test } from 'bun:test';

test('Bun relay: logs omit socket addresses, room and peer identifiers and routing data', async () => {
  const logSpy = spyOn(console, 'log').mockImplementation(() => undefined);
  const server = createRoomRelayServer({ port: 0 });
  const room = crypto.randomUUID();
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/room/${room}`);
  try {
    const welcome = await waitMessage(ws, (m) => m.type === 'welcome');
    const received = waitMessage(ws, (m) => m.type === 'msg');
    ws.send(JSON.stringify({ type: 'msg', to: welcome.peerId, blob: 'private-data' }));
    expect((await received).blob).toBe('private-data');
    const closed = new Promise((resolve) => ws.addEventListener('close', resolve));
    ws.close();
    await closed;
    const logged = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).toContain('"connect"');
    expect(logged).toContain('"disconnect"');
    for (const value of [room, String(welcome.peerId), '127.0.0.1', 'private-data']) {
      expect(logged).not.toContain(value);
    }
    expect(logged).not.toMatch(/"(ip|ipKey|roomId|peerId|from|to)":/);
  } finally {
    ws.close();
    server.stop(true);
    logSpy.mockRestore();
  }
});

test('Bun relay: behind a proxy, ROOM_RELAY_CLIENT_IP_HEADER gives each client its own per-address count', async () => {
  const logSpy = spyOn(console, 'log').mockImplementation(() => undefined);
  const server = createRoomRelayServer({
    port: 0,
    maxConnectionsPerIp: 1,
    clientIpHeader: 'x-real-ip',
  });
  const sockets: WebSocket[] = [];
  const openAs = (ip: string) =>
    new Promise<boolean>((resolve) => {
      const ws = new WebSocket(`ws://localhost:${server.port}/room/${crypto.randomUUID()}`, {
        headers: { 'x-real-ip': ip },
      } as unknown as string[]);
      sockets.push(ws);
      ws.addEventListener('open', () => resolve(true));
      ws.addEventListener('error', () => resolve(false));
      ws.addEventListener('close', () => resolve(false));
    });
  try {
    expect(await openAs('203.0.113.7')).toBe(true);
    expect(await openAs('203.0.113.7')).toBe(false);
    expect(await openAs('198.51.100.9')).toBe(true);
    // The address and its hash key never reach the logs.
    const logged = logSpy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(logged).not.toContain('203.0.113.7');
    expect(logged).not.toMatch(/ipKey/);
  } finally {
    for (const ws of sockets) ws.close();
    server.stop(true);
    logSpy.mockRestore();
  }
});
