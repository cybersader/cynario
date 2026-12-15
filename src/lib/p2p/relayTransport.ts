/**
 * The BORING RELAY transport — a `JoinRoom`-shaped client for the tiny
 * E2E-encrypted WebSocket room relay in `relays/room-relay/` (the Excalidraw
 * model: see excalidraw-room). Selected INSTEAD OF Trystero/WebRTC entirely
 * when a deploy configures `deployConfig.collab.relayUrl` — see
 * `collabTransport.ts`'s precedence rule for why this wins over the
 * signaling-tracker/public-Nostr P2P path. This is a full swap of the DATA
 * PLANE, not just P2P signaling: every op/snapshot/presence message this
 * session ever sends travels over one plain WebSocket, so there is no
 * ICE/STUN/TURN negotiation at all on this path. That's the whole point — a
 * `wss://` connection on 443 survives virtually every corporate proxy that
 * blocks or breaks WebRTC, with zero user-facing networking decisions.
 *
 * ZERO-KNOWLEDGE: every payload is AES-256-GCM encrypted
 * (`relayCrypto.ts`, `encryptRelayEnvelope`/`decryptRelayEnvelope`) with
 * `relayKey` — HKDF-derived from the share-link key with an `info` label
 * distinct from `roomId`'s and the Trystero `password`'s
 * (`roomDerivation.ts`) — BEFORE this module ever hands a byte to the
 * WebSocket. The relay server never has this key and never sees plaintext;
 * see `relays/room-relay/server.mjs`'s header for exactly what it CAN see
 * (room ids, peer ids it mints itself, sizes, timing, IPs — metadata only).
 *
 * WIRE PROTOCOL (client <-> relay, JSON text frames over one WebSocket —
 * mirrors `relays/room-relay/server.mjs` exactly, read both together):
 *   server -> client  {type:'welcome', peerId, peers: string[]}
 *   server -> clients {type:'join', peerId}                      (someone else joined)
 *   server -> clients {type:'leave', peerId}                     (someone else left)
 *   client -> server  {type:'msg', to?: string, blob: string}     (blob = opaque ciphertext, base64url)
 *   server -> client  {type:'msg', from: string, blob: string}    (relayed, unmodified)
 *   client -> server  {type:'ping', to: string, nonce: string}
 *   server -> client  {type:'pong', to: string, nonce: string, from: string}
 *   client -> server  {"type":"heartbeat"}  (exact text, every 30 s; answered, never forwarded)
 * The relay forwards only `msg`, `ping` and `pong`, by `type`/`to`; it never
 * parses `blob`. `nonce` carries no information beyond round-trip timing, which
 * the relay already observes anyway (it sees every frame's arrival time).
 *
 * TRUST RULE: frames the relay itself writes (`welcome`, `join`, `leave`)
 * never carry `from`; every frame forwarded from a peer always does. So a
 * `welcome`/`join`/`leave` that carries `from` is a peer's forgery and is
 * ignored here, even if a relay were to forward it.
 *
 * SCOPE CUT (stated honestly, matching `Room`'s full media-capable type):
 * this relay carries JSON data only — no audio/video streams/tracks. Cynario
 * doesn't use Trystero's media API today; the stream/track methods below
 * throw a clear error if ever called rather than silently no-op.
 */

import type {
  DataPayload,
  JoinRoom,
  JoinRoomCallbacks,
  JoinRoomConfig,
  MessageAction,
  MessageActionConfig,
  Room,
} from 'trystero';
import {
  importRelayKey,
  encryptRelayEnvelope,
  decryptRelayEnvelope,
  MAX_RELAY_BLOB_CHARS,
} from './relayCrypto';

/** Exact keepalive text. The Cloudflare relay answers it without waking the room. */
export const HEARTBEAT_FRAME = '{"type":"heartbeat"}';
/** Well inside both relays' 120 s idle timeout. */
export const RELAY_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Close code both relays use for a socket that sat alone in its room past the
 * relay's lone timeout (about 3 minutes by default). Heartbeats do not reset
 * that clock, so sockets parked in junk rooms cannot hold the relay's global
 * cap. A host waiting for others to join is still reachable: on this code,
 * with nobody else in the room, the transport quietly opens a new socket.
 */
export const RELAY_LONE_CLOSE_CODE = 4002;
/** Delay before rejoining after a lone close, so a full relay is not hammered. */
const LONE_REJOIN_DELAY_MS = 750;

export interface RelayJoinOptions {
  /** ws:// or wss:// base URL of the room relay (`deployConfig.collab.relayUrl`). */
  relayUrl: string;
  /** Optional shared admission secret — see `deriveAdmissionToken` below. */
  relayToken?: string;
  /** Base64url raw AES-256-GCM key material (`RoomCredentials.relayKey`). */
  relayKeyB64: string;
  /** Preserve frame order across asynchronous decryption for multi-message handoffs. */
  orderedMessages?: boolean;
}

interface ControlFrame {
  type: string;
  [key: string]: unknown;
}

function isControlFrame(v: unknown): v is ControlFrame {
  return (
    !!v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    typeof (v as ControlFrame).type === 'string'
  );
}

/**
 * Derive the admission token a connecting client presents when the relay
 * operator configured `ROOM_RELAY_ADMISSION_SECRET` (`relayToken` in deploy
 * config). This is HMAC-SHA256(secret, roomId), hex-encoded — the RAW secret
 * is never put on the wire, only this per-room derivation, so the relay
 * gains a network access-control gate without ever learning the secret
 * itself (and this value is entirely independent of the content-encryption
 * `relayKey` — a completely different secret, never correlated).
 */
export async function deriveAdmissionToken(secret: string, roomId: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(roomId));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

function buildWsUrl(relayUrl: string, roomId: string, admitToken: string | undefined): string {
  const base = relayUrl.replace(/\/+$/, '');
  const url = new URL(`${base}/room/${encodeURIComponent(roomId)}`);
  if (admitToken) url.searchParams.set('admit', admitToken);
  return url.toString();
}

type ActionEntry = {
  onMessage: ((data: DataPayload, ctx: { peerId: string }) => void | Promise<void>) | null;
};

/** Internal readiness seam consumed by collabTransport/liveSession. Trystero
 * rooms have no equivalent promise because their join call intentionally
 * returns before peer discovery; the WebSocket relay can prove its own socket
 * is open (or failed) before ShareModal exposes an invitation. */
export interface RelayReadyRoom extends Room {
  __cynarioReady?: Promise<void>;
}

/**
 * Build the `JoinRoom`-shaped function for this deploy's relay. Returned as
 * a function (not called immediately) so it slots into
 * `collabTransport.ts`'s `resolveJoinRoom()` exactly like Trystero's own
 * `joinRoom` — same call shape `(config, roomId, callbacks) => Room`.
 */
export function createRelayJoinRoom(opts: RelayJoinOptions): JoinRoom<JoinRoomConfig> {
  return function relayJoinRoom(
    _config: JoinRoomConfig,
    roomId: string,
    callbacks?: JoinRoomCallbacks
  ): Room {
    const actions = new Map<string, ActionEntry>();
    const knownPeers = new Set<string>();
    const pendingPingResolvers = new Map<string, (rtt: number) => void>();
    const outboundQueue: string[] = [];

    let ws: WebSocket | null = null;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let rejoinTimer: ReturnType<typeof setTimeout> | undefined;
    let closedByCaller = false;
    let readySettled = false;
    let resolveReady!: () => void;
    let rejectReady!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    // Some low-level relay tests exercise Room behavior without awaiting the
    // optional readiness seam. Mark rejection observed while preserving the
    // original promise's rejecting behavior for liveSession's await.
    void ready.catch(() => undefined);
    const keyPromise = importRelayKey(opts.relayKeyB64);

    function wsSendRaw(text: string): void {
      if (closedByCaller) return;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(text);
      } else {
        outboundQueue.push(text);
      }
    }

    function flushQueue(): void {
      while (outboundQueue.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
        ws.send(outboundQueue.shift()!);
      }
    }

    async function handleMsgFrame(frame: ControlFrame): Promise<void> {
      const { blob, from } = frame;
      if (typeof blob !== 'string' || typeof from !== 'string') return;
      const key = await keyPromise;
      const decrypted = await decryptRelayEnvelope(key, blob);
      if (!decrypted || typeof decrypted !== 'object' || Array.isArray(decrypted)) return;
      const { a, d } = decrypted as { a?: unknown; d?: unknown };
      if (typeof a !== 'string') return;
      if (closedByCaller) return;
      const action = actions.get(a);
      void action?.onMessage?.(d as DataPayload, { peerId: from });
    }

    let messageQueue = Promise.resolve();
    let pendingMessages = 0;
    let pendingChars = 0;

    function queueMessage(frame: ControlFrame): void {
      if (closedByCaller || typeof frame.blob !== 'string') return;
      const chars = frame.blob.length;
      if (
        chars > MAX_RELAY_BLOB_CHARS ||
        pendingMessages >= 32 ||
        pendingChars + chars > 2 * MAX_RELAY_BLOB_CHARS
      )
        return;
      pendingMessages++;
      pendingChars += chars;
      messageQueue = messageQueue.then(async () => {
        try {
          if (!closedByCaller) await handleMsgFrame(frame);
        } catch {
          // Refuse a malformed frame without stalling later deliveries.
        } finally {
          pendingMessages--;
          pendingChars -= chars;
        }
      });
    }

    function handlePeerJoin(peerId: string): void {
      if (knownPeers.has(peerId)) return;
      knownPeers.add(peerId);
      room.onPeerJoin?.(peerId);
    }

    function handlePeerLeave(peerId: string): void {
      if (!knownPeers.delete(peerId)) return;
      room.onPeerLeave?.(peerId);
    }

    async function connect(): Promise<void> {
      const admitToken = opts.relayToken
        ? await deriveAdmissionToken(opts.relayToken, roomId)
        : undefined;
      if (closedByCaller) return;
      const url = buildWsUrl(opts.relayUrl, roomId, admitToken);
      const socket = new WebSocket(url);
      ws = socket;

      socket.addEventListener('open', () => {
        flushQueue();
        // One heartbeat right away: a hibernated relay socket that never sent a
        // frame may not finish a server-initiated close, so the client would
        // miss the lone-timeout close and never rejoin.
        socket.send(HEARTBEAT_FRAME);
        heartbeat = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) socket.send(HEARTBEAT_FRAME);
        }, RELAY_HEARTBEAT_INTERVAL_MS);
        if (!readySettled) {
          readySettled = true;
          resolveReady();
        }
      });

      socket.addEventListener('message', (event: MessageEvent) => {
        if (typeof event.data !== 'string') return; // this protocol is text-frame-only
        let frame: unknown;
        try {
          frame = JSON.parse(event.data);
        } catch {
          return; // fail closed on a malformed frame — never throw in an event handler
        }
        if (!isControlFrame(frame)) return;
        // Membership frames come from the relay alone and never carry `from`.
        // One that does was forwarded from a peer: a forgery, ignore it.
        const fromPeer = Object.prototype.hasOwnProperty.call(frame, 'from');

        switch (frame.type) {
          case 'welcome': {
            if (fromPeer) break;
            const peers = Array.isArray(frame.peers)
              ? frame.peers.filter((p): p is string => typeof p === 'string')
              : [];
            for (const p of peers) handlePeerJoin(p);
            break;
          }
          case 'join':
            if (!fromPeer && typeof frame.peerId === 'string') handlePeerJoin(frame.peerId);
            break;
          case 'leave':
            if (!fromPeer && typeof frame.peerId === 'string') handlePeerLeave(frame.peerId);
            break;
          case 'msg':
            if (opts.orderedMessages) queueMessage(frame);
            else void handleMsgFrame(frame);
            break;
          case 'pong': {
            const nonce = frame.nonce;
            if (typeof nonce === 'string') {
              const resolve = pendingPingResolvers.get(nonce);
              resolve?.(performance.now());
              pendingPingResolvers.delete(nonce);
            }
            break;
          }
          default:
            break; // unknown frame type — ignore, fail closed rather than guess
        }
      });

      socket.addEventListener('error', () => {
        if (!readySettled) {
          readySettled = true;
          rejectReady(new Error('relay connection failed'));
        }
        callbacks?.onJoinError?.({
          error: 'relay-connection-error',
          appId: _config.appId,
          roomId,
          peerId: '',
        });
      });

      socket.addEventListener('close', (event: CloseEvent) => {
        clearInterval(heartbeat);
        if (!readySettled) {
          readySettled = true;
          rejectReady(new Error('relay closed before becoming ready'));
        }
        if (
          event.code === RELAY_LONE_CLOSE_CODE &&
          !closedByCaller &&
          ws === socket &&
          knownPeers.size === 0
        ) {
          // Alone too long: the relay freed the slot. Rejoin with a fresh
          // socket; nobody else knew the old peer id, so nothing is lost.
          rejoinTimer = setTimeout(() => {
            rejoinTimer = undefined;
            if (!closedByCaller) void connect();
          }, LONE_REJOIN_DELAY_MS);
          return;
        }
        if (opts.orderedMessages && !closedByCaller) {
          for (const peerId of knownPeers) handlePeerLeave(peerId);
        }
      });
    }

    void connect();

    // `Room['makeAction']` is an overloaded signature (message vs request/
    // response actions). This relay only ever implements the message-kind
    // behavior — Cynario's live-session protocol (protocol.ts) never uses
    // Trystero's request/response actions — so the implementation is typed
    // against `MessageActionConfig` alone and cast to the full overloaded
    // shape rather than contorting one function body to satisfy both
    // overload branches structurally.
    function makeMessageAction<T extends DataPayload = DataPayload>(
      namespace: string,
      _actionConfig?: MessageActionConfig<T>
    ): MessageAction<T> {
      const entry: ActionEntry = { onMessage: null };
      actions.set(namespace, entry);
      const action = {
        onReceiveProgress: null,
        send: async (data: T, sendOpts?: { target?: string | string[] | null }) => {
          const key = await keyPromise;
          const blob = await encryptRelayEnvelope(key, { a: namespace, d: data });
          const target = sendOpts?.target;
          const targets = target == null ? [undefined] : Array.isArray(target) ? target : [target];
          for (const t of targets) {
            const frame: ControlFrame = { type: 'msg', blob };
            if (t) frame.to = t;
            wsSendRaw(JSON.stringify(frame));
          }
        },
      } as MessageAction<T>;
      Object.defineProperty(action, 'onMessage', {
        get: () => entry.onMessage,
        set: (fn) => {
          entry.onMessage = fn;
        },
      });
      return action;
    }

    const room: RelayReadyRoom = {
      __cynarioReady: ready,
      makeAction: makeMessageAction as Room['makeAction'],
      ping: (id: string) =>
        new Promise<number>((resolve) => {
          const nonce = crypto.randomUUID();
          const start = performance.now();
          pendingPingResolvers.set(nonce, (end) => resolve(end - start));
          wsSendRaw(JSON.stringify({ type: 'ping', to: id, nonce }));
          setTimeout(() => {
            if (pendingPingResolvers.delete(nonce)) resolve(-1); // timed out — no crash, an honest -1
          }, 5000);
        }),
      leave: async () => {
        closedByCaller = true;
        clearInterval(heartbeat);
        clearTimeout(rejoinTimer);
        try {
          ws?.close(1000, 'left');
        } catch {
          // best-effort — socket may already be closed/defunct
        }
      },
      isPassive: () => false,
      getPeers: () =>
        Object.fromEntries([...knownPeers].map((id) => [id, {} as RTCPeerConnection])),
      addStream: () => {
        throw new Error('relayTransport: media streams are not supported over the boring relay');
      },
      removeStream: () => {},
      addTrack: () => {
        throw new Error('relayTransport: media tracks are not supported over the boring relay');
      },
      removeTrack: () => {},
      replaceTrack: () => {
        throw new Error('relayTransport: media tracks are not supported over the boring relay');
      },
      onPeerJoin: null,
      onPeerLeave: null,
      onPeerStream: null,
      onPeerTrack: null,
    };

    return room;
  };
}
