/**
 * Room relay protocol conformance suite, shared by every relay implementation.
 *
 * The app's `src/lib/p2p/relayTransport.ts` must be able to talk to any relay
 * that passes this file without a single change. Two implementations run it:
 *
 *   relays/room-relay/server.test.ts                 the Bun container (server.mjs)
 *   relays/room-relay-cloudflare/conformance.test.ts the Cloudflare Worker and
 *                                                    Durable Object, in Miniflare
 *
 * Each implementation supplies a `RelayTarget` that boots a fresh instance with
 * tightened limits and returns its base URLs plus everything it logged. The
 * assertions are about observable protocol behaviour only (frames, HTTP status
 * codes, close codes, /health counts, and log blindness), never internals.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { createHmac, randomUUID } from 'node:crypto';
import { createRelayJoinRoom } from '../../src/lib/p2p/relayTransport';

export interface RelayOverrides {
  maxMessageBytes?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
  maxConnectionsPerRoom?: number;
  maxTotalConnections?: number;
  admissionSecret?: string;
  /** Bytes one socket may send per rate window. */
  rateLimitBytes?: number;
  /** Header value that unlocks counts on /health. Targets default it to CONFORMANCE_HEALTH_KEY. */
  healthSecret?: string;
  /** Seconds a socket may stay alone in its room before it is closed with 4002. */
  loneTimeoutS?: number;
  /** Open sockets allowed per client address across all rooms. */
  maxConnectionsPerIp?: number;
}

/** Every target boots with this health secret unless a case overrides it. */
export const CONFORMANCE_HEALTH_KEY = 'conformance-health-key';
export const HEALTH_HEADER = 'x-cynario-health-key';
/** Exact keepalive text and reply; must match relayTransport.ts and both relays. */
export const HEARTBEAT_FRAME = '{"type":"heartbeat"}';
export const HEARTBEAT_ACK = '{"type":"heartbeat-ack"}';

export interface RelayInstance {
  /** ws://host:port */
  wsBase: string;
  /** http://host:port */
  httpBase: string;
  /** Everything this instance wrote to its logs so far. */
  logs(): string;
  stop(): Promise<void> | void;
  /**
   * Run the room's sweep now, as its own timer would (optional). The Worker
   * relay sweeps on every request to a room, so a plain non-upgrade request
   * does it; timer-driven rules (lone, idle) then do not depend on when a
   * loaded runner gets round to firing a Durable Object alarm. The rules
   * themselves are unchanged: a sweep closes only what is past its timeout.
   */
  nudge?(roomId: string): Promise<void>;
}

/**
 * Send one heartbeat, so a socket the relay later closes can finish its close
 * handshake in workerd. Use it on any test socket that is meant to be closed
 * by the relay's sweep while otherwise silent.
 *
 * Why: in workerd (Miniflare 4.20260730, workerd 1.20260730.1), a hibernated
 * Durable Object socket that has never received a frame from its client sends
 * the close frame when the Worker calls `close()`, and the Worker's
 * `webSocketClose` runs, but the connection is never ended. A client that
 * waits for the full close handshake (Node's WebSocket, Bun 1.4 and later,
 * browsers) then sits in CLOSING and never fires `close`. Bun 1.3 fired
 * `close` on the close frame alone, which hid this. One inbound frame of any
 * kind (a message or the runtime-answered heartbeat) before the close is
 * enough. The real client always qualifies: it heartbeats every 30 s, well
 * inside the idle (120 s) and lone (180 s) timeouts. The heartbeat changes no
 * rule under test: it is not a message for the idle sweep after it ages past
 * the timeout, and it never resets the lone clock.
 */
export function primeForRelayClose(ws: WebSocket): void {
  ws.send(HEARTBEAT_FRAME);
}

/**
 * Wait for `ws` to close, nudging `roomId`'s sweep every 250 ms when the
 * instance supports it. Generous upper bound, so a slow runner is not a failure.
 */
export async function waitSweptClose(
  instance: RelayInstance,
  ws: WebSocket,
  roomIds: string[],
  timeoutMs = 30_000
): Promise<{ code: number; reason: string }> {
  const closed = waitClose(ws, timeoutMs);
  let done = false;
  void closed.finally(() => (done = true)).catch(() => {});
  const nudging = (async () => {
    while (!done && instance.nudge) {
      await new Promise((r) => setTimeout(r, 250));
      if (done) break;
      for (const id of roomIds) await instance.nudge(id).catch(() => {});
    }
  })();
  try {
    return await closed;
  } finally {
    done = true;
    await nudging;
  }
}

export interface RelayTarget {
  name: string;
  boot(overrides?: RelayOverrides): Promise<RelayInstance>;
  /** Per-test timeout, for implementations with a slower boot. */
  timeoutMs?: number;
}

function freshRoomId(): string {
  return randomUUID().replace(/-/g, '');
}

export function waitOpen(ws: WebSocket, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for open')), timeoutMs);
    ws.addEventListener('open', () => {
      clearTimeout(t);
      resolve();
    });
    ws.addEventListener('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
  });
}

export function waitMessage(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs = 5000
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for message')), timeoutMs);
    const handler = (event: MessageEvent) => {
      try {
        const msg = JSON.parse(event.data as string);
        if (predicate(msg)) {
          clearTimeout(t);
          ws.removeEventListener('message', handler);
          resolve(msg);
        }
      } catch {
        // not what we are waiting for
      }
    };
    ws.addEventListener('message', handler);
  });
}

function waitClose(ws: WebSocket, timeoutMs = 5000): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timed out waiting for close')), timeoutMs);
    ws.addEventListener('close', (e) => {
      clearTimeout(t);
      resolve({ code: e.code, reason: e.reason });
    });
  });
}

async function health(
  instance: RelayInstance
): Promise<{ ok: boolean; rooms: number; connections: number }> {
  const res = await fetch(`${instance.httpBase}/health`, {
    headers: { [HEALTH_HEADER]: CONFORMANCE_HEALTH_KEY },
  });
  return (await res.json()) as { ok: boolean; rooms: number; connections: number };
}

/** Poll /health until `rooms` matches, so an async bookkeeping hop is not a flake. */
async function expectRooms(
  instance: RelayInstance,
  rooms: number,
  timeoutMs = 3000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = -1;
  while (Date.now() < deadline) {
    last = (await health(instance)).rooms;
    if (last === rooms) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(last).toBe(rooms);
}

/** Poll /health until `connections` matches. */
async function expectConnections(
  instance: RelayInstance,
  connections: number,
  timeoutMs = 3000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = -1;
  while (Date.now() < deadline) {
    last = (await health(instance)).connections;
    if (last === connections) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  expect(last).toBe(connections);
}

/** Open a socket and report whether the relay accepted it (open) or refused it. */
function tryOpen(url: string): Promise<{ ws: WebSocket; ok: boolean }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => resolve({ ws, ok: false }), 5000);
    ws.addEventListener('open', () => {
      clearTimeout(t);
      resolve({ ws, ok: true });
    });
    ws.addEventListener('error', () => {
      clearTimeout(t);
      resolve({ ws, ok: false });
    });
    ws.addEventListener('close', () => {
      clearTimeout(t);
      resolve({ ws, ok: false });
    });
  });
}

/** Open a socket and resolve with it and its welcome frame. */
async function join(instance: RelayInstance, roomId: string, admit?: string) {
  const q = admit ? `?admit=${admit}` : '';
  const ws = new WebSocket(`${instance.wsBase}/room/${roomId}${q}`);
  const welcome = waitMessage(ws, (m) => m.type === 'welcome');
  await waitOpen(ws);
  return { ws, welcome: await welcome };
}

export function defineRoomRelayConformance(target: RelayTarget): void {
  const live: RelayInstance[] = [];
  const sockets: WebSocket[] = [];
  const timeout = target.timeoutMs ?? 5000;

  async function boot(overrides: RelayOverrides = {}): Promise<RelayInstance> {
    const instance = await target.boot(overrides);
    live.push(instance);
    return instance;
  }

  async function open(instance: RelayInstance, roomId: string, admit?: string) {
    const joined = await join(instance, roomId, admit);
    sockets.push(joined.ws);
    return joined;
  }

  afterEach(async () => {
    while (sockets.length) {
      try {
        sockets.pop()?.close();
      } catch {
        // already closed
      }
    }
    while (live.length) await live.pop()?.stop();
  });

  describe(`room relay conformance: ${target.name}`, () => {
    test(
      'health endpoint reports counts only with the health secret header, never room ids',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        await open(relay, room);
        await expectRooms(relay, 1);
        expect(await health(relay)).toEqual({ ok: true, rooms: 1, connections: 1 });

        const bare = await fetch(`${relay.httpBase}/health`);
        expect(bare.status).toBe(200);
        expect(await bare.json()).toEqual({ ok: true });
        const wrong = await fetch(`${relay.httpBase}/health`, {
          headers: { [HEALTH_HEADER]: 'not-the-key' },
        });
        expect(wrong.status).toBe(200);
        expect(await wrong.json()).toEqual({ ok: true });
      },
      timeout
    );

    test(
      'health endpoint with no health secret configured never reports counts',
      async () => {
        const relay = await boot({ healthSecret: '' });
        await open(relay, freshRoomId());
        const res = await fetch(`${relay.httpBase}/health`, {
          headers: { [HEALTH_HEADER]: CONFORMANCE_HEALTH_KEY },
        });
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true });
      },
      timeout
    );

    test(
      'two clients in the same room: welcome lists earlier peers, join is broadcast',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        expect(a.welcome.peers).toEqual([]);
        expect(typeof a.welcome.peerId).toBe('string');

        const joinSeenByA = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        expect(b.welcome.peers).toEqual([a.welcome.peerId]);
        expect((await joinSeenByA).peerId).toBe(b.welcome.peerId as string);

        expect(await health(relay)).toEqual({ ok: true, rooms: 1, connections: 2 });
      },
      timeout
    );

    test(
      'broadcast: a frame without `to` reaches the others with `from` stamped',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const joined = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await joined;

        const received = waitMessage(b.ws, (m) => m.type === 'msg');
        a.ws.send(JSON.stringify({ type: 'msg', blob: 'opaque-ciphertext-abc123' }));
        expect(await received).toEqual({
          type: 'msg',
          blob: 'opaque-ciphertext-abc123',
          from: a.welcome.peerId,
        });
      },
      timeout
    );

    test(
      'targeted: only the named peer receives it, a third peer and the sender do not',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        let j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        j = waitMessage(a.ws, (m) => m.type === 'join');
        const c = await open(relay, room);
        await j;

        let leaked = false;
        for (const s of [b.ws, c.ws]) {
          s.addEventListener('message', (e) => {
            if (JSON.parse(e.data as string).type === 'msg') leaked = true;
          });
        }
        const gotByA = waitMessage(a.ws, (m) => m.type === 'msg');
        b.ws.send(JSON.stringify({ type: 'msg', to: a.welcome.peerId, blob: 'targeted-blob' }));
        expect(await gotByA).toEqual({
          type: 'msg',
          blob: 'targeted-blob',
          from: b.welcome.peerId,
        });
        await new Promise((r) => setTimeout(r, 200));
        expect(leaked).toBe(false);
      },
      timeout
    );

    test(
      'ping and pong are relayed with `from` stamped',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        const got = waitMessage(b.ws, (m) => m.type === 'ping');
        a.ws.send(JSON.stringify({ type: 'ping', to: b.welcome.peerId, nonce: 'n-1' }));
        expect(await got).toEqual({ type: 'ping', nonce: 'n-1', from: a.welcome.peerId });
        const pong = waitMessage(a.ws, (m) => m.type === 'pong');
        b.ws.send(JSON.stringify({ type: 'pong', to: a.welcome.peerId, nonce: 'n-1' }));
        expect(await pong).toEqual({ type: 'pong', nonce: 'n-1', from: b.welcome.peerId });
      },
      timeout
    );

    test(
      'forged control frames (welcome, join, leave) and unknown types are never forwarded',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const victim = await open(relay, room);
        let j = waitMessage(victim.ws, (m) => m.type === 'join');
        const facilitator = await open(relay, room);
        await j;
        j = waitMessage(victim.ws, (m) => m.type === 'join');
        const attacker = await open(relay, room);
        await j;

        const seen: Record<string, unknown>[] = [];
        victim.ws.addEventListener('message', (e) => seen.push(JSON.parse(e.data as string)));
        const facId = facilitator.welcome.peerId;
        attacker.ws.send(JSON.stringify({ type: 'leave', peerId: facId }));
        attacker.ws.send(JSON.stringify({ type: 'join', peerId: 'phantom-peer' }));
        attacker.ws.send(JSON.stringify({ type: 'welcome', peerId: 'x', peers: ['ghost'] }));
        attacker.ws.send(
          JSON.stringify({ type: 'leave', to: victim.welcome.peerId, peerId: facId })
        );
        attacker.ws.send(JSON.stringify({ type: 'anything-else', blob: 'x' }));
        // A real message sent after the forgeries proves the forgeries had their chance to arrive.
        const after = waitMessage(victim.ws, (m) => m.type === 'msg');
        attacker.ws.send(JSON.stringify({ type: 'msg', blob: 'after' }));
        await after;
        await new Promise((r) => setTimeout(r, 100));
        expect(seen).toEqual([{ type: 'msg', blob: 'after', from: attacker.welcome.peerId }]);
        expect(attacker.ws.readyState).toBe(WebSocket.OPEN);
        expect(await health(relay)).toEqual({ ok: true, rooms: 1, connections: 3 });
      },
      timeout
    );

    test(
      'heartbeat: the exact keepalive text is answered and never forwarded',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        let forwarded = false;
        b.ws.addEventListener('message', (e) => {
          if (String(e.data).includes('heartbeat')) forwarded = true;
        });
        const ack = new Promise<string>((resolve) => {
          a.ws.addEventListener('message', (e) => {
            if (e.data === HEARTBEAT_ACK) resolve(e.data as string);
          });
        });
        a.ws.send(HEARTBEAT_FRAME);
        expect(await ack).toBe(HEARTBEAT_ACK);
        await new Promise((r) => setTimeout(r, 150));
        expect(forwarded).toBe(false);
      },
      timeout
    );

    test(
      'leave is broadcast when a peer disconnects',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        const left = waitMessage(a.ws, (m) => m.type === 'leave');
        b.ws.close();
        expect((await left).peerId).toBe(b.welcome.peerId as string);
      },
      timeout
    );

    test(
      'malformed and binary frames are dropped without closing the socket',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        let bad = false;
        b.ws.addEventListener('message', (e) => {
          const m = JSON.parse(e.data as string);
          if (m.type !== 'msg' || m.blob !== 'after') bad = true;
        });
        a.ws.send('not json');
        a.ws.send(JSON.stringify({ no: 'type' }));
        a.ws.send(new Uint8Array([1, 2, 3]));
        const after = waitMessage(b.ws, (m) => m.type === 'msg');
        a.ws.send(JSON.stringify({ type: 'msg', blob: 'after' }));
        expect((await after).blob).toBe('after');
        expect(bad).toBe(false);
        expect(a.ws.readyState).toBe(WebSocket.OPEN);
      },
      timeout
    );

    test(
      'BLINDNESS: relayed blob content never appears in the relay logs',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;

        const SECRET_MARKER = 'TOP-SECRET-INCIDENT-RESPONSE-PLAYBOOK-DO-NOT-LOG-ME';
        const received = waitMessage(b.ws, (m) => m.type === 'msg');
        a.ws.send(JSON.stringify({ type: 'msg', blob: SECRET_MARKER }));
        expect((await received).blob).toBe(SECRET_MARKER);
        a.ws.send('malformed ' + SECRET_MARKER);
        await new Promise((r) => setTimeout(r, 200));
        expect(relay.logs()).not.toContain(SECRET_MARKER);
      },
      timeout
    );

    test(
      'size limit: an oversized frame closes the connection and is never relayed',
      async () => {
        const relay = await boot({ maxMessageBytes: 256 });
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        let relayed = false;
        b.ws.addEventListener('message', (e) => {
          if (JSON.parse(e.data as string).type === 'msg') relayed = true;
        });
        const closed = waitClose(a.ws);
        a.ws.send(JSON.stringify({ type: 'msg', blob: 'x'.repeat(1024) }));
        await closed;
        b.ws.close();
        await expectRooms(relay, 0);
        expect(relayed).toBe(false);
      },
      timeout
    );

    test(
      'per-connection rate limit: a burst past the cap closes the connection (1008)',
      async () => {
        const relay = await boot({ rateLimitMax: 3, rateLimitWindowMs: 10_000 });
        const room = freshRoomId();
        const a = await open(relay, room);
        await open(relay, room);
        const closed = waitClose(a.ws);
        for (let i = 0; i < 6; i++) a.ws.send(JSON.stringify({ type: 'msg', blob: `m${i}` }));
        expect((await closed).code).toBe(1008);
      },
      timeout
    );

    test(
      'byte budget: more bytes than the window allows closes the connection (1008)',
      async () => {
        const relay = await boot({ rateLimitBytes: 2000, rateLimitMax: 100 });
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        let relayed = 0;
        b.ws.addEventListener('message', (e) => {
          if (JSON.parse(e.data as string).type === 'msg') relayed += 1;
        });
        const closed = waitClose(a.ws);
        // Each frame is about 920 bytes: two fit in 2000, the third does not.
        for (let i = 0; i < 4; i++)
          a.ws.send(JSON.stringify({ type: 'msg', blob: 'y'.repeat(900) }));
        expect((await closed).code).toBe(1008);
        await new Promise((r) => setTimeout(r, 100));
        expect(relayed).toBe(2);
      },
      timeout
    );

    test(
      'byte budget counts UTF-8 bytes: multibyte text cannot send three times the budget',
      async () => {
        const relay = await boot({ rateLimitBytes: 2000, rateLimitMax: 100 });
        const room = freshRoomId();
        const a = await open(relay, room);
        const j = waitMessage(a.ws, (m) => m.type === 'join');
        const b = await open(relay, room);
        await j;
        let relayed = 0;
        b.ws.addEventListener('message', (e) => {
          if (JSON.parse(e.data as string).type === 'msg') relayed += 1;
        });
        const closed = waitClose(a.ws);
        // 300 three-byte characters: about 320 UTF-16 units but about 920
        // UTF-8 bytes per frame. Counted in bytes, two fit in 2000 and the
        // third closes the socket; counted in characters, all six would pass.
        const frame = JSON.stringify({ type: 'msg', blob: '\u20ac'.repeat(300) });
        expect(new TextEncoder().encode(frame).byteLength).toBeGreaterThan(900);
        for (let i = 0; i < 6; i++) a.ws.send(frame);
        expect((await closed).code).toBe(1008);
        await new Promise((r) => setTimeout(r, 100));
        expect(relayed).toBe(2);
      },
      timeout
    );

    test(
      'lone socket: alone in its room past the lone timeout it is closed (4002), heartbeats or not',
      async () => {
        const relay = await boot({ loneTimeoutS: 1 });
        const lone = await open(relay, freshRoomId());
        const pairRoom = freshRoomId();
        const p1 = await open(relay, pairRoom);
        const p2 = await open(relay, pairRoom);
        const beat = setInterval(() => {
          for (const s of [lone.ws, p1.ws, p2.ws])
            if (s.readyState === WebSocket.OPEN) s.send(HEARTBEAT_FRAME);
        }, 200);
        try {
          const closed = await waitClose(lone.ws, 6000);
          expect(closed.code).toBe(4002);
          // A room with company keeps its sockets.
          expect(p1.ws.readyState).toBe(WebSocket.OPEN);
          expect(p2.ws.readyState).toBe(WebSocket.OPEN);
          await expectRooms(relay, 1);
        } finally {
          clearInterval(beat);
        }
      },
      Math.max(timeout, 10_000)
    );

    test(
      'lone socket: the clock starts when a socket is left alone, not when it joined',
      async () => {
        const relay = await boot({ loneTimeoutS: 1 });
        const room = freshRoomId();
        const a = await open(relay, room);
        const b = await open(relay, room);
        primeForRelayClose(a.ws);
        await new Promise((r) => setTimeout(r, 1600));
        // A sweep that runs now, well past the lone timeout since joining, keeps a paired socket.
        await relay.nudge?.(room);
        expect(a.ws.readyState).toBe(WebSocket.OPEN);
        const bGone = waitClose(b.ws);
        b.ws.close();
        const started = Date.now();
        await bGone;
        const aClosed = await waitSweptClose(relay, a.ws, [room]);
        expect(aClosed.code).toBe(4002);
        expect(Date.now() - started).toBeGreaterThanOrEqual(900);
      },
      Math.max(timeout, 45_000)
    );

    test(
      'per-address cap: the next connection from the same address is refused (503) in any room',
      async () => {
        const relay = await boot({ maxConnectionsPerIp: 2, maxConnectionsPerRoom: 100 });
        const first = await open(relay, freshRoomId());
        await open(relay, freshRoomId());
        const refused = await fetch(`${relay.httpBase}/room/${freshRoomId()}`, {
          headers: { upgrade: 'websocket' },
        });
        expect(refused.status).toBe(503);
        expect((await health(relay)).connections).toBe(2);
        // Closing one gives the address its slot back.
        const gone = waitClose(first.ws);
        first.ws.close();
        await gone;
        await expectConnections(relay, 1);
        await open(relay, freshRoomId());
      },
      timeout
    );

    test(
      'concurrent burst: 12 simultaneous sockets cannot pass a per-room cap of 2',
      async () => {
        const relay = await boot({ maxConnectionsPerRoom: 2 });
        const room = freshRoomId();
        const results = await Promise.all(
          Array.from({ length: 12 }, () => tryOpen(`${relay.wsBase}/room/${room}`))
        );
        for (const r of results) sockets.push(r.ws);
        await new Promise((r) => setTimeout(r, 200));
        const opened = results.filter((r) => r.ok && r.ws.readyState === WebSocket.OPEN).length;
        expect(opened).toBe(2);
        expect(await health(relay)).toEqual({ ok: true, rooms: 1, connections: 2 });
      },
      timeout
    );

    test(
      'concurrent burst: 12 simultaneous sockets cannot pass a global cap of 3',
      async () => {
        const relay = await boot({ maxTotalConnections: 3, maxConnectionsPerRoom: 100 });
        const room = freshRoomId();
        const other = freshRoomId();
        const results = await Promise.all(
          Array.from({ length: 12 }, (_, i) =>
            tryOpen(`${relay.wsBase}/room/${i % 2 ? room : other}`)
          )
        );
        for (const r of results) sockets.push(r.ws);
        await new Promise((r) => setTimeout(r, 200));
        const opened = results.filter((r) => r.ok && r.ws.readyState === WebSocket.OPEN).length;
        expect(opened).toBe(3);
        expect((await health(relay)).connections).toBe(3);
      },
      timeout
    );

    test(
      'per-room connection cap: an extra connection is refused with 503',
      async () => {
        const relay = await boot({ maxConnectionsPerRoom: 1 });
        const room = freshRoomId();
        await open(relay, room);
        expect((await fetch(`${relay.httpBase}/room/${room}`)).status).toBe(503);
      },
      timeout
    );

    test(
      'global connection cap: a connection to another room is refused with 503 once full',
      async () => {
        const relay = await boot({ maxTotalConnections: 1 });
        await open(relay, freshRoomId());
        expect((await fetch(`${relay.httpBase}/room/${freshRoomId()}`)).status).toBe(503);
      },
      timeout
    );

    test(
      'room GC: the room disappears from /health when the last peer leaves',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const a = await open(relay, room);
        await expectRooms(relay, 1);
        const closed = waitClose(a.ws);
        a.ws.close();
        await closed;
        await expectRooms(relay, 0);
      },
      timeout
    );

    test(
      'bad room id shape is refused with 400 and unknown paths with 404',
      async () => {
        const relay = await boot();
        expect((await fetch(`${relay.httpBase}/room/short`)).status).toBe(400);
        expect((await fetch(`${relay.httpBase}/room/${'a'.repeat(9)}!`)).status).toBe(400);
        expect((await fetch(`${relay.httpBase}/elsewhere`)).status).toBe(404);
      },
      timeout
    );

    test(
      'the shipped client (relayTransport.ts) round-trips sealed messages unchanged',
      async () => {
        const relay = await boot();
        const room = freshRoomId();
        const relayKeyB64 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
          'base64'
        );
        const joinRoom = createRelayJoinRoom({ relayUrl: relay.wsBase, relayKeyB64 });
        const config = { appId: 'conformance' };
        const alice = joinRoom(config, room);
        const bob = joinRoom(config, room);
        try {
          const bobSees = new Promise<string>((resolve) => {
            bob.onPeerJoin = (peer) => resolve(peer);
            alice.onPeerJoin = () => undefined;
          });
          const aliceSays = alice.makeAction<{ hello: string }>('greet');
          const bobHears = bob.makeAction<{ hello: string }>('greet');
          const heard = new Promise<{ data: { hello: string }; from: string }>((resolve) => {
            bobHears.onMessage = (data, ctx) => resolve({ data, from: ctx.peerId });
          });
          await (alice as unknown as { __cynarioReady: Promise<void> }).__cynarioReady;
          await (bob as unknown as { __cynarioReady: Promise<void> }).__cynarioReady;
          const alicePeer = await bobSees;
          await aliceSays.send({ hello: 'SEALED-MARKER-PLAINTEXT' });
          const got = await heard;
          expect(got.data).toEqual({ hello: 'SEALED-MARKER-PLAINTEXT' });
          expect(got.from).toBe(alicePeer);
          expect(relay.logs()).not.toContain('SEALED-MARKER-PLAINTEXT');
        } finally {
          await alice.leave();
          await bob.leave();
        }
      },
      timeout
    );

    test(
      'the shipped client rejoins after a lone close, so a host waiting alone is still reachable',
      async () => {
        const relay = await boot({ loneTimeoutS: 1 });
        const room = freshRoomId();
        const relayKeyB64 = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
          'base64'
        );
        const joinRoom = createRelayJoinRoom({ relayUrl: relay.wsBase, relayKeyB64 });
        const config = { appId: 'conformance' };
        const host = joinRoom(config, room);
        let bob: ReturnType<typeof joinRoom> | null = null;
        try {
          await (host as unknown as { __cynarioReady: Promise<void> }).__cynarioReady;
          // Long enough for the relay to close the lone socket at least once.
          await new Promise((r) => setTimeout(r, 3500));
          const hostHears = host.makeAction<{ hi: string }>('late');
          const heard = new Promise<{ hi: string }>((resolve) => {
            hostHears.onMessage = (data) => resolve(data);
          });
          bob = joinRoom(config, room);
          // The app greets on peer join, so wait for Bob to see the host (it
          // may be mid-rejoin when Bob arrives).
          const bobSeesHost = new Promise<void>((resolve) => {
            bob!.onPeerJoin = () => resolve();
          });
          const bobSays = bob.makeAction<{ hi: string }>('late');
          await (bob as unknown as { __cynarioReady: Promise<void> }).__cynarioReady;
          await bobSeesHost;
          await expectRooms(relay, 1);
          await bobSays.send({ hi: 'still here' });
          expect(
            await Promise.race([
              heard,
              new Promise((_, reject) =>
                setTimeout(() => reject(new Error('host never heard the late joiner')), 4000)
              ),
            ])
          ).toEqual({ hi: 'still here' });
        } finally {
          await host.leave();
          await bob?.leave();
        }
      },
      Math.max(timeout, 15_000)
    );

    describe('optional admission token (a derived HMAC, never the raw secret)', () => {
      test(
        'no token supplied when a secret is configured: refused 403',
        async () => {
          const relay = await boot({ admissionSecret: 'shh-operator-secret' });
          expect((await fetch(`${relay.httpBase}/room/${freshRoomId()}`)).status).toBe(403);
        },
        timeout
      );

      test(
        'wrong token: refused 403',
        async () => {
          const relay = await boot({ admissionSecret: 'shh-operator-secret' });
          const res = await fetch(`${relay.httpBase}/room/${freshRoomId()}?admit=deadbeef`);
          expect(res.status).toBe(403);
        },
        timeout
      );

      test(
        'correct derived token: the upgrade succeeds',
        async () => {
          const secret = 'shh-operator-secret';
          const relay = await boot({ admissionSecret: secret });
          const room = freshRoomId();
          const token = createHmac('sha256', secret).update(room).digest('hex');
          const a = await open(relay, room, token);
          expect(typeof a.welcome.peerId).toBe('string');
        },
        timeout
      );

      test(
        'no secret configured: any client is admitted',
        async () => {
          const relay = await boot();
          const a = await open(relay, freshRoomId());
          expect(typeof a.welcome.peerId).toBe('string');
        },
        timeout
      );
    });
  });
}
