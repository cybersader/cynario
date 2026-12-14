#!/usr/bin/env bun
/**
 * Cynario — the BORING RELAY: a tiny, self-hostable WebSocket room relay for
 * live collaboration (the Excalidraw model — see excalidraw-room). This is
 * the whole server. On purpose.
 *
 * WHAT IT DOES: clients open a WebSocket to `/room/<roomId>`; every message
 * one client sends is relayed verbatim (broadcast to the room, or to one
 * target peer if the client asked for that) to the OTHER clients in that
 * same room. Nothing is stored. Nothing is parsed except a tiny routing
 * envelope (`{type, to?}`) — the actual content lives inside an opaque
 * `blob` field this server NEVER decodes, NEVER decrypts, and NEVER logs.
 *
 * WHAT IT CANNOT SEE (the zero-knowledge property): the client
 * (`src/lib/p2p/relayTransport.ts`) AES-256-GCM-encrypts every payload with
 * a key that is HKDF-derived from the share link and NEVER sent here
 * (`src/lib/p2p/roomDerivation.ts`'s `relayKey`) before it ever reaches this
 * process. This server has no decryption capability of any kind — there is
 * no key on this box to steal, misconfigure, or subpoena into producing
 * plaintext.
 *
 * WHAT IT CAN SEE (told to you honestly, not hidden): room ids (opaque,
 * HKDF-derived, unguessable — never a human-readable scenario name),
 * per-connection peer ids it mints itself, message sizes, connection
 * timing, and the connecting IP address. That is genuine metadata exposure
 * — a relay operator watching this box learns "these N addresses were in a
 * room together for M minutes, exchanging messages of these sizes," even
 * though the content is opaque. See docs/p2p-threat-model.md and the
 * self-hosting "How sharing connects" guide for the full honest statement.
 *
 * LIMITS (fail closed, all overridable by env var — see `readConfig` below):
 *   - `maxPayloadLength` (Bun's own websocket option) caps a single frame at
 *     ROOM_RELAY_MAX_MESSAGE_BYTES — Bun itself refuses/closes on an
 *     oversized frame before this file's code ever runs.
 *   - A per-connection sliding-window rate limit
 *     (ROOM_RELAY_RATE_LIMIT_MAX msgs / ROOM_RELAY_RATE_LIMIT_WINDOW_MS)
 *     and a byte budget over the same window (ROOM_RELAY_RATE_LIMIT_BYTES)
 *     close abusive connections (code 1008, policy violation).
 *   - A per-room connection cap (ROOM_RELAY_MAX_CONNECTIONS_PER_ROOM) and a
 *     global connection cap (ROOM_RELAY_MAX_TOTAL_CONNECTIONS) refuse NEW
 *     connections once hit (the upgrade is simply declined — a normal HTTP
 *     503, not a crash). A slot is reserved at upgrade time, before Bun
 *     calls `open`, so a burst of simultaneous upgrades cannot overshoot.
 *   - Only `msg`, `ping` and `pong` frames are forwarded. Anything else is
 *     dropped, so a peer can never inject a frame that looks like a server
 *     control frame (`welcome`, `join`, `leave`); those never carry `from`.
 *   - `idleTimeout` (ROOM_RELAY_IDLE_TIMEOUT_S) auto-closes a connection
 *     Bun hasn't heard from in that long — dead sockets stop haunting a room.
 *   - Lone sockets (ROOM_RELAY_LONE_TIMEOUT_S, default 180): a socket
 *     alone in its room that long is closed with 4002, heartbeats or not, so
 *     sockets parked in junk rooms cannot hold the global cap. The app
 *     reconnects on 4002, so a host waiting for others is not lost.
 *   - Per-address cap (ROOM_RELAY_MAX_CONNECTIONS_PER_IP, default 64): open
 *     sockets per client address across all rooms. Counted in memory under
 *     HMAC-SHA256(random per-process salt, address); the count key is never
 *     logged or written anywhere. Behind a reverse proxy every client shares
 *     the proxy's address unless ROOM_RELAY_CLIENT_IP_HEADER names the header
 *     the proxy sets (only set it when the proxy overwrites that header).
 *   - Room GC: a room's connection set is deleted the instant it empties.
 *     There is no persisted room list, no database, nothing to garbage
 *     collect later — the room simply stops existing.
 *
 * OPTIONAL ADMISSION (ROOM_RELAY_ADMISSION_SECRET): if set, a connecting
 * client must supply `?admit=<hex>` where `hex` is
 * HMAC-SHA256(secret, roomId) — a DERIVED token, never the raw secret,
 * proving the client was configured with the same operator-distributed
 * secret without ever putting that secret on the wire. This is a network
 * access-control gate, layered ABOVE the content-encryption key above — it
 * is deliberately a completely separate secret, so admission and
 * confidentiality never share a value the relay could correlate.
 *
 * Run: `bun relays/room-relay/server.mjs` (or the Dockerfile/compose here).
 * Health: `GET /health` → `{ok:true}`. Counts (`rooms`, `connections`, never
 * room ids) are added only when the request carries the
 * `x-cynario-health-key` header matching ROOM_RELAY_HEALTH_SECRET.
 *
 * TESTABILITY: everything below is wrapped in `createRoomRelayServer()`,
 * which only actually calls `Bun.serve` when invoked — importing this module
 * does nothing by itself. The bottom of the file calls it automatically only
 * when this file is the process entry point (`import.meta.main`), so
 * `server.test.ts` can import `createRoomRelayServer` directly, boot several
 * independent instances on ephemeral ports with tightened limits, and tear
 * them down — without ever touching the CLI entry point.
 */

import { createHmac, timingSafeEqual, randomUUID, randomBytes } from 'node:crypto';

/** A room id must be opaque, URL-safe, and bounded — matches the shape
 * `roomDerivation.ts` produces (32 hex chars) while staying generic enough
 * for any HKDF/base64url-shaped id a future caller derives. */
const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,256}$/;

/** The only client frame types forwarded. Matches the Cloudflare relay. */
const FORWARDED_TYPES = new Set(['msg', 'ping', 'pong']);

/** Exact text of the client keepalive and its reply. Matches relayTransport.ts. */
export const HEARTBEAT_FRAME = '{"type":"heartbeat"}';
export const HEARTBEAT_ACK = '{"type":"heartbeat-ack"}';

/** Header that unlocks counts on /health when a health secret is set. */
export const HEALTH_HEADER = 'x-cynario-health-key';

/** Close code for a socket left alone in its room past the lone timeout. Matches the Cloudflare relay and relayTransport.ts. */
export const LONE_CLOSE_CODE = 4002;

/** How long an upgrade's reserved slot waits for Bun's `open` before it is released. */
const RESERVATION_TIMEOUT_MS = 10_000;

/** Resolve one config value: explicit override > env var > default. */
export function readConfig(overrides) {
  const num = (key, envKey, fallback) =>
    overrides?.[key] !== undefined
      ? Number(overrides[key])
      : Number(process.env[envKey] ?? fallback);
  return {
    port: num('port', 'PORT', 8787),
    // 17 MiB: the largest sealed blob the client will send (MAX_RELAY_BLOB_CHARS,
    // about 16 MiB) plus its small JSON envelope.
    maxMessageBytes: num('maxMessageBytes', 'ROOM_RELAY_MAX_MESSAGE_BYTES', 17 * 1024 * 1024),
    maxConnectionsPerRoom: num('maxConnectionsPerRoom', 'ROOM_RELAY_MAX_CONNECTIONS_PER_ROOM', 16),
    maxTotalConnections: num('maxTotalConnections', 'ROOM_RELAY_MAX_TOTAL_CONNECTIONS', 500),
    rateLimitMax: num('rateLimitMax', 'ROOM_RELAY_RATE_LIMIT_MAX', 60),
    rateLimitWindowMs: num('rateLimitWindowMs', 'ROOM_RELAY_RATE_LIMIT_WINDOW_MS', 10_000),
    rateLimitBytes: num('rateLimitBytes', 'ROOM_RELAY_RATE_LIMIT_BYTES', 64 * 1024 * 1024),
    idleTimeoutS: num('idleTimeoutS', 'ROOM_RELAY_IDLE_TIMEOUT_S', 120),
    // A socket alone in its room this long is closed (4002); heartbeats do not reset it. 0 = off.
    loneTimeoutMs: num('loneTimeoutS', 'ROOM_RELAY_LONE_TIMEOUT_S', 180) * 1000,
    // Open sockets per client address across all rooms. 0 = off.
    maxConnectionsPerIp: num('maxConnectionsPerIp', 'ROOM_RELAY_MAX_CONNECTIONS_PER_IP', 64),
    // Header carrying the client address when a reverse proxy sits in front
    // (for example x-real-ip). Unset: the socket's own peer address.
    clientIpHeader:
      overrides?.clientIpHeader !== undefined
        ? overrides.clientIpHeader || null
        : process.env.ROOM_RELAY_CLIENT_IP_HEADER?.trim().toLowerCase() || null,
    admissionSecret:
      overrides?.admissionSecret !== undefined
        ? overrides.admissionSecret || null
        : process.env.ROOM_RELAY_ADMISSION_SECRET?.trim() || null,
    healthSecret:
      overrides?.healthSecret !== undefined
        ? overrides.healthSecret || null
        : process.env.ROOM_RELAY_HEALTH_SECRET?.trim() || null,
  };
}

/**
 * Build + start one room-relay instance. Returns the live `Bun.Server`
 * (`.stop()`/`.port` etc. all work normally) plus `.roomCount()` for test
 * introspection — a thin extra, not a second source of truth (it just reads
 * the same `rooms` Map `/health` reads).
 */
export function createRoomRelayServer(overrides = {}) {
  const config = readConfig(overrides);

  /** roomId -> Set<ServerWebSocket> — deleted the instant it empties. This
   * Map, plus each socket's small `.data` bag, IS the entire persistence
   * layer: nothing here is ever written to disk. */
  const rooms = new Map();
  /** Every admitted connection, counted from the moment its upgrade is accepted. */
  let totalConnections = 0;
  /** roomId -> upgrades accepted but not yet opened. */
  const reservedByRoom = new Map();
  /** HMAC(salt, address) -> open or reserved sockets. Salt lives only in this process. */
  const ipSalt = randomBytes(32);
  const perIp = new Map();
  /** roomId -> time its only socket became alone. */
  const aloneSince = new Map();

  function ipKeyFor(address) {
    return createHmac('sha256', ipSalt)
      .update(String(address || 'unknown'))
      .digest('hex')
      .slice(0, 32);
  }

  function bumpIp(ipKey, delta) {
    const next = (perIp.get(ipKey) ?? 0) + delta;
    if (next > 0) perIp.set(ipKey, next);
    else perIp.delete(ipKey);
  }

  function noteRoomSize(roomId, now = Date.now()) {
    const size = rooms.get(roomId)?.size ?? 0;
    if (size === 1) {
      if (!aloneSince.has(roomId)) aloneSince.set(roomId, now);
    } else {
      aloneSince.delete(roomId);
    }
  }

  // Sweep lone sockets. unref'd so it never keeps the process (or a test) alive.
  const loneSweep = config.loneTimeoutMs
    ? setInterval(
        () => {
          const now = Date.now();
          for (const [roomId, since] of aloneSince) {
            if (now - since <= config.loneTimeoutMs) continue;
            aloneSince.delete(roomId);
            for (const ws of rooms.get(roomId) ?? []) ws.close(LONE_CLOSE_CODE, 'alone in room');
          }
        },
        Math.max(100, Math.min(30_000, Math.floor(config.loneTimeoutMs / 4)))
      )
    : null;
  loneSweep?.unref?.();

  function reservedIn(roomId) {
    return reservedByRoom.get(roomId) ?? 0;
  }

  /** Take one slot for an upgrade. Released by `open` (moved into the room) or by timeout. */
  function reserve(roomId, ipKey) {
    totalConnections += 1;
    bumpIp(ipKey, 1);
    reservedByRoom.set(roomId, reservedIn(roomId) + 1);
    const reservation = { roomId, ipKey, settled: false, timer: null };
    reservation.timer = setTimeout(
      () => settleReservation(reservation, true),
      RESERVATION_TIMEOUT_MS
    );
    reservation.timer.unref?.();
    return reservation;
  }

  function settleReservation(reservation, releaseSlot) {
    if (reservation.settled) return;
    reservation.settled = true;
    clearTimeout(reservation.timer);
    const left = reservedIn(reservation.roomId) - 1;
    if (left > 0) reservedByRoom.set(reservation.roomId, left);
    else reservedByRoom.delete(reservation.roomId);
    if (releaseSlot) {
      totalConnections -= 1;
      bumpIp(reservation.ipKey, -1);
    }
  }

  function healthKeyValid(provided) {
    if (!config.healthSecret || typeof provided !== 'string' || !provided) return false;
    const a = Buffer.from(provided);
    const b = Buffer.from(config.healthSecret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function log(event, fields) {
    // Only fixed events and operational counts. No client, room or peer identifiers.
    console.log(JSON.stringify({ t: Date.now(), event, ...fields }));
  }

  function deriveAdmissionToken(secret, roomId) {
    return createHmac('sha256', secret).update(roomId).digest('hex');
  }

  function admissionTokenValid(roomId, providedHex) {
    if (!config.admissionSecret) return true; // admission gate is opt-in
    if (typeof providedHex !== 'string' || !providedHex) return false;
    const expected = deriveAdmissionToken(config.admissionSecret, roomId);
    const a = Buffer.from(providedHex);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    try {
      return timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  function roomSockets(roomId) {
    return rooms.get(roomId) ?? new Set();
  }

  function broadcast(roomId, excludePeerId, payload) {
    const text = JSON.stringify(payload);
    for (const peer of roomSockets(roomId)) {
      if (peer.data.peerId === excludePeerId) continue;
      peer.send(text);
    }
  }

  function sendTo(roomId, targetPeerId, payload) {
    for (const peer of roomSockets(roomId)) {
      if (peer.data.peerId === targetPeerId) {
        peer.send(JSON.stringify(payload));
        return true;
      }
    }
    return false;
  }

  const server = Bun.serve({
    port: config.port,
    fetch(req, srv) {
      const url = new URL(req.url);

      if (url.pathname === '/health') {
        // Public liveness only. Counts are operator data behind the health secret.
        if (!healthKeyValid(req.headers.get(HEALTH_HEADER))) return Response.json({ ok: true });
        let connections = 0;
        for (const set of rooms.values()) connections += set.size;
        return Response.json({ ok: true, rooms: rooms.size, connections });
      }

      if (url.pathname === '/') {
        return new Response('cynario room-relay: connect a client to /room/<roomId>\n', {
          headers: { 'content-type': 'text/plain' },
        });
      }

      const roomMatch = /^\/room\/([^/]+)$/.exec(url.pathname);
      if (!roomMatch) return new Response('not found', { status: 404 });

      const roomId = decodeURIComponent(roomMatch[1]);
      if (!ROOM_ID_RE.test(roomId)) {
        return new Response('bad room id', { status: 400 });
      }

      if (!admissionTokenValid(roomId, url.searchParams.get('admit'))) {
        return new Response('admission denied', { status: 403 });
      }

      if (totalConnections >= config.maxTotalConnections) {
        return new Response('relay at capacity', { status: 503 });
      }
      if (roomSockets(roomId).size + reservedIn(roomId) >= config.maxConnectionsPerRoom) {
        return new Response('room at capacity', { status: 503 });
      }

      const peerId = randomUUID();
      const ip = srv.requestIP(req)?.address ?? 'unknown';
      const clientAddress =
        (config.clientIpHeader && req.headers.get(config.clientIpHeader)?.split(',')[0].trim()) ||
        ip;
      const ipKey = ipKeyFor(clientAddress);
      if (config.maxConnectionsPerIp && (perIp.get(ipKey) ?? 0) >= config.maxConnectionsPerIp) {
        return new Response('too many connections', { status: 503 });
      }
      // Reserve before upgrading: Bun calls `open` later, and every upgrade
      // accepted in between must already count against all caps.
      const reservation = reserve(roomId, ipKey);
      const upgraded = srv.upgrade(req, {
        data: {
          roomId,
          peerId,
          reservation,
          rateWindowStart: Date.now(),
          rateCount: 0,
          rateBytes: 0,
        },
      });
      if (!upgraded) {
        settleReservation(reservation, true);
        return new Response('upgrade failed', { status: 400 });
      }
      return undefined; // Bun handles the response for a successful upgrade
    },
    websocket: {
      // Bun refuses/closes any frame larger than this BEFORE `message()` runs —
      // the primary size-limit enforcement, not hand-rolled byte counting.
      maxPayloadLength: config.maxMessageBytes,
      // Let a full-sized sealed message and its routing envelope queue, but
      // disconnect a stalled reader rather than keep accumulating messages.
      backpressureLimit: config.maxMessageBytes + 1024,
      closeOnBackpressureLimit: true,
      idleTimeout: Math.min(config.idleTimeoutS, 960), // Bun's own ceiling
      perMessageDeflate: false, // predictable, boring; ciphertext doesn't compress anyway

      open(ws) {
        const { roomId, peerId, reservation } = ws.data;
        if (reservation.settled) {
          // The reservation timed out first and its slot was already given back.
          ws.close(1013, 'admission expired');
          return;
        }
        settleReservation(reservation, false); // the slot now belongs to this socket
        ws.data.opened = true;
        if (!rooms.has(roomId)) rooms.set(roomId, new Set());
        const set = rooms.get(roomId);
        const existingPeers = [...set].map((s) => s.data.peerId);
        set.add(ws);
        noteRoomSize(roomId);

        log('connect', { totalConnections });

        ws.send(JSON.stringify({ type: 'welcome', peerId, peers: existingPeers }));
        broadcast(roomId, peerId, { type: 'join', peerId });
      },

      message(ws, raw) {
        const { roomId, peerId } = ws.data;

        // Rate limit — sliding-ish fixed window per connection. Fail closed:
        // an abusive connection is dropped, not merely throttled silently.
        const now = Date.now();
        if (now - ws.data.rateWindowStart > config.rateLimitWindowMs) {
          ws.data.rateWindowStart = now;
          ws.data.rateCount = 0;
          ws.data.rateBytes = 0;
        }
        ws.data.rateCount += 1;
        ws.data.rateBytes += typeof raw === 'string' ? Buffer.byteLength(raw) : raw.byteLength;
        if (ws.data.rateCount > config.rateLimitMax) {
          log('rate-limit-exceeded', { count: ws.data.rateCount });
          ws.close(1008, 'rate limit exceeded');
          return;
        }
        if (ws.data.rateBytes > config.rateLimitBytes) {
          log('byte-budget-exceeded', { bytes: ws.data.rateBytes });
          ws.close(1008, 'byte budget exceeded');
          return;
        }

        // Keepalive: answered here, never forwarded. The Cloudflare relay
        // answers the same exact text without waking the room.
        if (raw === HEARTBEAT_FRAME) {
          ws.send(HEARTBEAT_ACK);
          return;
        }

        // Only text (JSON) frames are a valid client message on this protocol.
        if (typeof raw !== 'string') {
          log('rejected-binary-frame');
          return;
        }

        let frame;
        try {
          frame = JSON.parse(raw);
        } catch {
          log('rejected-malformed-json');
          return; // fail closed — never crash on a hostile/buggy client
        }
        if (!frame || typeof frame !== 'object' || typeof frame.type !== 'string') {
          log('rejected-malformed-frame');
          return;
        }
        // Only peer data types travel. A forged welcome/join/leave is dropped here.
        if (!FORWARDED_TYPES.has(frame.type)) {
          log('rejected-frame-type');
          return;
        }

        // Generic relay: strip `to`, stamp `from`, route. `blob` (if present)
        // travels completely untouched and is NEVER logged/parsed further —
        // this is the whole zero-knowledge guarantee, enforced by simply
        // never reading that field for anything but forwarding it.
        const { to, ...rest } = frame;
        const outbound = { ...rest, from: peerId };

        if (typeof to === 'string') {
          sendTo(roomId, to, outbound);
        } else {
          broadcast(roomId, peerId, outbound);
        }
      },

      close(ws) {
        const { roomId, peerId } = ws.data;
        if (!ws.data.opened) return; // never admitted, or already released on timeout
        const set = rooms.get(roomId);
        if (set) {
          set.delete(ws);
          totalConnections -= 1;
          bumpIp(ws.data.reservation.ipKey, -1);
          if (set.size === 0) {
            rooms.delete(roomId); // room GC — nothing left to persist or clean later
          } else {
            broadcast(roomId, peerId, { type: 'leave', peerId });
          }
          noteRoomSize(roomId);
        }
        log('disconnect', { totalConnections });
      },
    },
  });

  log('listening', { port: server.port, admission: !!config.admissionSecret });

  const stop = server.stop.bind(server);
  server.stop = (...args) => {
    if (loneSweep) clearInterval(loneSweep);
    return stop(...args);
  };
  server.roomCount = () => rooms.size;
  server.totalConnections = () => totalConnections;
  return server;
}

if (import.meta.main) {
  createRoomRelayServer();
}
