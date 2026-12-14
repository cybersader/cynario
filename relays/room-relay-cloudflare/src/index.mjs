/**
 * Cynario room relay on Cloudflare: a Worker plus one Durable Object per room.
 *
 * This is the hosted twin of `relays/room-relay/server.mjs` (the Bun container
 * for self-hosters). It speaks the SAME wire protocol byte for byte, so the app's
 * `src/lib/p2p/relayTransport.ts` talks to either without any change:
 *
 *   server -> client  {type:'welcome', peerId, peers: string[]}
 *   server -> clients {type:'join', peerId}
 *   server -> clients {type:'leave', peerId}
 *   client -> server  {type:'msg'|'ping'|'pong', to?: string, ...rest}
 *   server -> client  {...rest, type, from: <sender peerId>}   (`to` stripped)
 *   client -> server  {"type":"heartbeat"}   (exact text, answered {"type":"heartbeat-ack"})
 *
 * Only `msg`, `ping` and `pong` are forwarded. Every other type is dropped, so
 * a peer can never inject a frame that looks like a server control frame
 * (`welcome`, `join`, `leave`). Server frames never carry `from`; forwarded
 * peer frames always do, and the client relies on that difference too.
 *
 * A frame without `to` is broadcast to every OTHER socket in the room; a frame
 * with `to` goes to that one peer only. The relay never reads `blob` (the
 * AES-256-GCM ciphertext the client sealed with a key derived from the URL
 * fragment). It has no key, so it cannot decrypt anything.
 *
 * WHAT IT CAN SEE: opaque room ids, peer ids it mints, frame sizes, timing,
 * and (Cloudflare, as the network) client addresses. It never logs any of
 * these: this file contains no `console` call at all (the conformance test
 * asserts that), and the wrangler template keeps Workers logs off.
 *
 * LIMITS, fail closed, each set by a wrangler var with the same default as the
 * Bun server:
 *   MAX_MESSAGE_BYTES (17 MiB)        oversized frame closes the socket (1009)
 *   RATE_LIMIT_MAX / RATE_LIMIT_WINDOW_MS (60 per 10 s)
 *                                     a burst past the cap closes it (1008)
 *   RATE_LIMIT_BYTES (64 MiB per window)
 *                                     more bytes than this closes it (1008)
 *   MAX_CONNECTIONS_PER_ROOM (16)     extra upgrade refused with HTTP 503
 *   MAX_TOTAL_CONNECTIONS (500)       across all rooms, HTTP 503
 *   ADMISSION_SECRET (unset)          optional HMAC-SHA256(secret, roomId) gate
 * Worker-only additions (no Bun equivalent, documented in the README):
 *   ALLOWED_ORIGINS (unset)           comma list; when set, other Origins get 403
 *   MAX_CONNECTION_AGE_S (43200)      sockets older than this are closed
 *   IDLE_TIMEOUT_S (120)              sockets silent this long are closed
 *   LONE_TIMEOUT_S (180)              a socket alone in its room this long is
 *                                     closed (4002); heartbeats do not reset it.
 *                                     The app reconnects on 4002, so a host
 *                                     waiting for others is not lost
 *   MAX_CONNECTIONS_PER_IP (64)       open sockets per client address, across
 *                                     all rooms, counted in the ledger; 0 = off
 *   HEALTH_SECRET (unset, a secret)   /health shows counts only with this header
 *
 * STORAGE: none. Rooms live only in Durable Object memory and the sockets the
 * runtime holds for them. The WebSocket Hibernation API lets an idle room sleep
 * without billing duration; per-socket bookkeeping rides in the socket's
 * attachment (peer id, timestamps, rate window), never in storage. The only
 * storage API used is the alarm clock (`setAlarm`), which holds a time and no
 * data; it wakes the room to close idle and aged sockets.
 *
 * ADMISSION RACES: a room object can run several `fetch` calls at once while
 * each awaits the ledger, so the room counts in-flight admissions in
 * `this.pending`, synchronously, before it awaits anything. The ledger only
 * ever increments on admit and decrements on close, so a stale count can never
 * overwrite a fresh one.
 *
 * GLOBAL CAP: Durable Objects are isolated per room, so the total connection
 * count lives in one `RelayLedger` object, in memory only. It costs one call
 * per connect and one per disconnect. While its room has no admission in
 * flight, each idle alarm also re-states the room's open count, so a count
 * lost to a crashed room heals instead of leaking. If the ledger itself is
 * evicted it restarts from zero and relearns sizes from those alarms. The cap
 * is a cost guard, not the security boundary; the security boundary is the
 * encryption above.
 *
 * PER-IP CAP: a Durable Object sees only its own room, so a per-room count
 * cannot stop one address spreading sockets across many junk rooms. The cap
 * therefore lives in the same ledger. The room passes the client address
 * (Cloudflare's `CF-Connecting-IP`) on the reserve call only; the ledger keys
 * its count by HMAC-SHA256 of the address under a random salt it generates in
 * memory when it starts, and hands that opaque key back for the socket's
 * attachment. The raw address is never stored, persisted or logged, and the
 * key is useless after the ledger restarts (a new salt). Trade-offs: people
 * behind one NAT (a classroom) share one count, hence the generous default;
 * after a ledger restart, sockets admitted earlier still count under their old
 * key until they close, so one address can briefly hold up to twice the cap.
 */

import { DurableObject } from 'cloudflare:workers';
import {
  FORWARDED_TYPES,
  HEALTH_HEADER,
  HEARTBEAT_ACK,
  HEARTBEAT_FRAME,
  LONE_CLOSE_CODE,
  frameBytes,
  readConfig,
  sweepIntervalMs,
} from './config.mjs';

/** Close code for a socket swept for silence (application range, so clients can tell it apart). */
const IDLE_CLOSE_CODE = 4001;

/** Same shape rule as server.mjs: opaque, URL-safe, bounded. */
const ROOM_ID_RE = /^[A-Za-z0-9_-]{8,256}$/;

function text(body, status) {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

const encoder = new TextEncoder();

function hex(buf) {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** HMAC-SHA256(secret, roomId), hex. Matches server.mjs and relayTransport.ts. */
async function deriveAdmissionToken(secretValue, roomId) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretValue),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(roomId)));
}

function constantTimeEqual(a, b) {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  if (x.length !== y.length) return false;
  if (typeof crypto.subtle.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(x, y);
  }
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function admissionTokenValid(config, roomId, provided) {
  if (!config.admissionSecret) return true; // opt-in gate, as in server.mjs
  if (typeof provided !== 'string' || !provided) return false;
  const expected = await deriveAdmissionToken(config.admissionSecret, roomId);
  return constantTimeEqual(provided, expected);
}

/** Parse `/room/<id>` the same way server.mjs does. Returns the id, or a Response to send. */
function parseRoomPath(pathname) {
  const match = /^\/room\/([^/]+)$/.exec(pathname);
  if (!match) return { error: text('not found', 404) };
  let roomId;
  try {
    roomId = decodeURIComponent(match[1]);
  } catch {
    return { error: text('bad room id', 400) };
  }
  if (!ROOM_ID_RE.test(roomId)) return { error: text('bad room id', 400) };
  return { roomId };
}

function ledgerStub(env) {
  return env.LEDGER.get(env.LEDGER.idFromName('global'));
}

export default {
  /**
   * The stateless front door. Everything here is a pure function of the
   * request: path shape, optional Origin allow list, optional admission
   * token. Accepted requests are handed to the room's own object.
   */
  async fetch(request, env) {
    const url = new URL(request.url);
    const config = readConfig(env);

    if (url.pathname === '/health') {
      // Public liveness only. Counts are operator data: they need the
      // HEALTH_SECRET header, and the ledger is not touched otherwise.
      const provided = request.headers.get(HEALTH_HEADER);
      if (config.healthSecret && provided && constantTimeEqual(provided, config.healthSecret)) {
        const counts = await ledgerStub(env).health();
        return Response.json({ ok: true, rooms: counts.rooms, connections: counts.connections });
      }
      return Response.json({ ok: true });
    }

    if (url.pathname === '/') {
      return text('cynario room-relay: connect a client to /room/<roomId>\n', 200);
    }

    const parsed = parseRoomPath(url.pathname);
    if (parsed.error) return parsed.error;
    const { roomId } = parsed;

    if (!(await admissionTokenValid(config, roomId, url.searchParams.get('admit')))) {
      return text('admission denied', 403);
    }

    if (config.allowedOrigins) {
      const origin = request.headers.get('origin');
      if (!origin || !config.allowedOrigins.includes(origin)) {
        return text('origin not allowed', 403);
      }
    }

    const room = env.ROOMS.get(env.ROOMS.idFromName(roomId));
    return room.fetch(request);
  },
};

/**
 * One object per room id. Holds that room's sockets through the Hibernation
 * API and routes frames between them. Holds nothing else.
 */
export class RoomRelay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.config = readConfig(env);
    this.roomId = null;
    /** Admissions between the capacity check and acceptWebSocket. In memory, synchronous. */
    this.pending = 0;
    /** One stub, so calls to the ledger from this room arrive in the order they were made. */
    this.ledger = ledgerStub(env);
    this.alarmScheduled = false;
    // Keepalives are answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(HEARTBEAT_FRAME, HEARTBEAT_ACK));
  }

  /** Open sockets in this room, excluding one that is on its way out. */
  openSockets(exclude) {
    return this.ctx.getWebSockets().filter((s) => {
      if (s === exclude || s.readyState !== WebSocket.OPEN) return false;
      const data = s.deserializeAttachment();
      return !!data && !data.closed;
    });
  }

  peerIdOf(ws) {
    return ws.deserializeAttachment()?.peerId;
  }

  learnRoomId() {
    if (this.roomId) return this.roomId;
    for (const s of this.ctx.getWebSockets()) {
      const id = s.deserializeAttachment()?.roomId;
      if (id) return (this.roomId = id);
    }
    return null;
  }

  send(ws, payload) {
    try {
      ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
    } catch {
      // A socket that died mid-send is cleaned up by its own close event.
    }
  }

  broadcast(excludePeerId, payload) {
    const textPayload = JSON.stringify(payload);
    for (const peer of this.openSockets()) {
      if (this.peerIdOf(peer) === excludePeerId) continue;
      this.send(peer, textPayload);
    }
  }

  sendTo(targetPeerId, payload) {
    const [peer] = this.ctx.getWebSockets(targetPeerId);
    if (peer && peer.readyState === WebSocket.OPEN) this.send(peer, payload);
  }

  async release(ipKey) {
    if (!this.roomId) return;
    try {
      await this.ledger.release(this.roomId, ipKey ?? null);
    } catch {
      // The ledger is a cost guard. A failed release heals at the next idle alarm.
    }
  }

  /** Last time this socket sent anything, including runtime-answered heartbeats. */
  lastActivity(ws, data) {
    let last = data.lastSeen ?? data.joinedAt;
    try {
      const auto = this.ctx.getWebSocketAutoResponseTimestamp(ws);
      if (auto) last = Math.max(last, auto.getTime());
    } catch {
      // not supported here: fall back to the attachment's own timestamp
    }
    return last;
  }

  /** Mark when the room's only socket became alone (or clear it), in its attachment so it survives hibernation. */
  markAlone(sockets, now) {
    for (const s of sockets) {
      const data = s.deserializeAttachment();
      if (!data) continue;
      const want = sockets.length === 1 ? (data.aloneSince ?? now) : null;
      if ((data.aloneSince ?? null) === want) continue;
      data.aloneSince = want;
      try {
        s.serializeAttachment(data);
      } catch {
        // socket going away
      }
    }
  }

  /** Close sockets that are older than the age cap, silent past the idle timeout, or alone too long. */
  async sweep(now) {
    const closing = [];
    const open = this.openSockets();
    for (const s of open) {
      const data = s.deserializeAttachment();
      if (!data) continue;
      if (this.config.maxConnectionAgeMs && now - data.joinedAt > this.config.maxConnectionAgeMs) {
        closing.push(this.closeSocket(s, 1000, 'connection age limit'));
      } else if (
        this.config.loneTimeoutMs &&
        open.length === 1 &&
        typeof data.aloneSince === 'number' &&
        now - data.aloneSince > this.config.loneTimeoutMs
      ) {
        // Heartbeats keep a socket from looking dead, not from holding a slot
        // in a room nobody else is in.
        closing.push(this.closeSocket(s, LONE_CLOSE_CODE, 'alone in room'));
      } else if (
        this.config.idleTimeoutMs &&
        now - this.lastActivity(s, data) > this.config.idleTimeoutMs
      ) {
        closing.push(this.closeSocket(s, IDLE_CLOSE_CODE, 'idle timeout'));
      }
    }
    await Promise.all(closing);
  }

  async scheduleSweep() {
    if (this.alarmScheduled) return;
    this.alarmScheduled = true;
    try {
      await this.ctx.storage.setAlarm(Date.now() + sweepIntervalMs(this.config));
    } catch {
      this.alarmScheduled = false;
    }
  }

  async alarm() {
    this.alarmScheduled = false;
    this.learnRoomId();
    await this.sweep(Date.now());
    const open = this.openSockets();
    if (this.roomId && this.pending === 0) {
      try {
        // Re-state the absolute count only while nothing is in flight here, so
        // it cannot race this room's own reserve calls.
        await this.ledger.sync(
          this.roomId,
          open.map((s) => s.deserializeAttachment()?.ipKey ?? null)
        );
      } catch {
        // retried at the next alarm
      }
    }
    if (open.length > 0) await this.scheduleSweep();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const parsed = parseRoomPath(url.pathname);
    if (parsed.error) return parsed.error;
    this.roomId = parsed.roomId;
    const now = Date.now();
    await this.sweep(now);

    // Count in-flight admissions synchronously, before any await, so
    // concurrent upgrades cannot all pass this check.
    if (this.openSockets().length + this.pending >= this.config.maxConnectionsPerRoom) {
      return text('room at capacity', 503);
    }
    this.pending += 1;
    let accepted = false;
    try {
      let reserved = null;
      try {
        reserved = await this.ledger.reserve(
          this.roomId,
          this.config.maxTotalConnections,
          request.headers.get('cf-connecting-ip') ?? '',
          this.config.maxConnectionsPerIp
        );
      } catch {
        reserved = null; // fail closed when the ledger cannot be reached
      }
      if (!reserved || !reserved.ok) {
        return text(reserved?.reason === 'ip' ? 'too many connections' : 'relay at capacity', 503);
      }
      const ipKey = reserved.ipKey;

      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        await this.release(ipKey);
        return text('upgrade failed', 400);
      }

      const peerId = crypto.randomUUID();
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [peerId]);
      server.serializeAttachment({
        peerId,
        roomId: this.roomId,
        joinedAt: now,
        lastSeen: now,
        rateWindowStart: now,
        rateCount: 0,
        rateBytes: 0,
        ipKey,
        aloneSince: null,
      });
      accepted = true;

      // Peers read after accepting, so anyone admitted while we waited is listed.
      const peers = this.openSockets(server)
        .map((s) => this.peerIdOf(s))
        .filter(Boolean);
      this.send(server, { type: 'welcome', peerId, peers });
      this.broadcast(peerId, { type: 'join', peerId });
      this.markAlone(this.openSockets(), now);
      this.pending -= 1;
      await this.scheduleSweep();
      return new Response(null, { status: 101, webSocket: client });
    } finally {
      if (!accepted) this.pending -= 1;
    }
  }

  closeWith(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      // already closing
    }
  }

  async webSocketMessage(ws, raw) {
    const data = ws.deserializeAttachment();
    if (!data || data.closed) return;
    this.learnRoomId();
    const now = Date.now();

    // Size first: server.mjs gets this from Bun's maxPayloadLength, which
    // refuses the frame before any handler runs. Never relay an oversized frame.
    // Exact UTF-8 bytes (as Bun counts them), so multibyte text is charged in
    // full against both the frame cap and the byte budget.
    const size = frameBytes(raw, this.config.maxMessageBytes);
    if (size > this.config.maxMessageBytes) {
      this.closeWith(ws, 1009, 'message too big');
      return;
    }

    // Per-connection fixed window on frames AND bytes, fail closed: drop the
    // abuser, do not throttle silently.
    if (now - data.rateWindowStart > this.config.rateLimitWindowMs) {
      data.rateWindowStart = now;
      data.rateCount = 0;
      data.rateBytes = 0;
    }
    data.rateCount += 1;
    data.rateBytes = (data.rateBytes ?? 0) + size;
    data.lastSeen = now;
    ws.serializeAttachment(data);
    if (data.rateCount > this.config.rateLimitMax) {
      this.closeWith(ws, 1008, 'rate limit exceeded');
      return;
    }
    if (data.rateBytes > this.config.rateLimitBytes) {
      this.closeWith(ws, 1008, 'byte budget exceeded');
      return;
    }

    if (typeof raw !== 'string') return; // text frames only, as in server.mjs

    let frame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return; // fail closed on malformed JSON
    }
    if (!frame || typeof frame !== 'object' || typeof frame.type !== 'string') return;
    // Only peer data types travel. A forged welcome/join/leave is dropped here.
    if (!FORWARDED_TYPES.has(frame.type)) return;

    // Strip `to`, stamp `from`, route. `blob` is forwarded untouched and never read.
    const { to, ...rest } = frame;
    const outbound = { ...rest, from: data.peerId };
    if (typeof to === 'string') this.sendTo(to, outbound);
    else this.broadcast(data.peerId, outbound);
  }

  async webSocketClose(ws, code, reason) {
    await this.closeSocket(ws, code, reason);
  }

  async webSocketError(ws) {
    await this.closeSocket(ws, 1011, 'error');
  }

  /** Mark closed, finish the close handshake, tell the others, release the slot. Once per socket. */
  async closeSocket(ws, code, reason) {
    const data = ws.deserializeAttachment();
    if (!data || data.closed) return;
    data.closed = true;
    try {
      ws.serializeAttachment(data);
    } catch {
      // socket may already be gone
    }
    if (!this.roomId) this.roomId = data.roomId;
    // Complete the close handshake. 1005/1006 are reserved and cannot be sent.
    const safe = code === 1005 || code === 1006 || !code ? 1000 : code;
    this.closeWith(ws, safe, typeof reason === 'string' ? reason.slice(0, 120) : '');
    const rest = this.openSockets(ws);
    if (rest.length > 0) {
      this.broadcast(data.peerId, { type: 'leave', peerId: data.peerId });
      this.markAlone(rest, Date.now());
    }
    await this.release(data.ipKey);
  }
}

/**
 * One global object that counts connections per room, in memory only, to
 * enforce MAX_TOTAL_CONNECTIONS and answer /health for an operator. It never
 * sees a frame. Counts move by increment on admit and decrement on close.
 */
export class RelayLedger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    /** roomId -> { count, at, ips: Map<ipKey, n> } */
    this.rooms = new Map();
    /** Running sum of every room's count, so admission is O(1). */
    this.sum = 0;
    /** ipKey -> open sockets across all rooms. Keys are salted hashes, never addresses. */
    this.perIp = new Map();
    this.config = readConfig(env);
    /** Per-instance salt, in memory only: never stored, so keys cannot be reversed or linked across restarts. */
    this.saltKey = crypto.subtle.importKey(
      'raw',
      crypto.getRandomValues(new Uint8Array(32)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
  }

  async ipKeyFor(ip) {
    const mac = await crypto.subtle.sign(
      'HMAC',
      await this.saltKey,
      encoder.encode(ip || 'unknown')
    );
    return hex(mac).slice(0, 32);
  }

  /** An entry no room has re-stated for this long belonged to a room that vanished. */
  ttlMs() {
    return Math.max(10 * 60 * 1000, 10 * sweepIntervalMs(this.config));
  }

  bumpIp(ipKey, delta) {
    if (!ipKey) return;
    const next = (this.perIp.get(ipKey) ?? 0) + delta;
    if (next > 0) this.perIp.set(ipKey, next);
    else this.perIp.delete(ipKey);
  }

  /** Replace a room's whole entry: its count and which keys hold its sockets. */
  setRoom(roomId, ips, now) {
    const prev = this.rooms.get(roomId);
    if (prev) {
      this.sum -= prev.count;
      for (const [k, n] of prev.ips) this.bumpIp(k, -n);
    }
    let count = 0;
    for (const n of ips.values()) count += n;
    if (count > 0) {
      this.rooms.set(roomId, { count, at: now, ips });
      this.sum += count;
      for (const [k, n] of ips) this.bumpIp(k, n);
    } else {
      this.rooms.delete(roomId);
    }
  }

  prune(now) {
    const ttl = this.ttlMs();
    for (const [id, entry] of this.rooms) {
      if (now - entry.at > ttl) this.setRoom(id, new Map(), now);
    }
  }

  /**
   * Reserve one slot for `roomId` from client address `ip`. Returns
   * `{ ok: true, ipKey }` or `{ ok: false, reason: 'total' | 'ip' }`.
   * Never writes a count the caller computed.
   */
  async reserve(roomId, maxTotal, ip, maxPerIp) {
    // Hash first: everything after the await below runs without yielding, so
    // the checks and the increment cannot interleave with another reserve.
    const ipKey = await this.ipKeyFor(ip);
    const now = Date.now();
    if (this.sum >= maxTotal) {
      this.prune(now);
      if (this.sum >= maxTotal) return { ok: false, reason: 'total' };
    }
    if (maxPerIp && (this.perIp.get(ipKey) ?? 0) >= maxPerIp) {
      this.prune(now);
      if ((this.perIp.get(ipKey) ?? 0) >= maxPerIp) return { ok: false, reason: 'ip' };
    }
    const entry = this.rooms.get(roomId);
    const ips = new Map(entry?.ips ?? []);
    ips.set(ipKey, (ips.get(ipKey) ?? 0) + 1);
    this.setRoom(roomId, ips, now);
    return { ok: true, ipKey };
  }

  /** Give back one slot when a socket closes or an admission is abandoned. */
  release(roomId, ipKey) {
    const entry = this.rooms.get(roomId);
    if (!entry) return;
    const ips = new Map(entry.ips);
    const k = ipKey && ips.has(ipKey) ? ipKey : ips.keys().next().value;
    if (k === undefined) return;
    const n = (ips.get(k) ?? 0) - 1;
    if (n > 0) ips.set(k, n);
    else ips.delete(k);
    this.setRoom(roomId, ips, Date.now());
  }

  /** Absolute state from a room with no admission in flight (its idle alarm): one key per open socket. */
  sync(roomId, ipKeys) {
    const ips = new Map();
    for (const k of Array.isArray(ipKeys) ? ipKeys : []) {
      const key = typeof k === 'string' && k ? k : 'unkeyed';
      ips.set(key, (ips.get(key) ?? 0) + 1);
    }
    this.setRoom(roomId, ips, Date.now());
  }

  health() {
    this.prune(Date.now());
    return { rooms: this.rooms.size, connections: this.sum };
  }
}
