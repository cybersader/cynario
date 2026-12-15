import type { AudienceInviteParts } from './types';
import { AUDIENCE_LIMITS } from './types';
import { base64url, decodeHeader, peerValid } from './codec';
import { deriveAudienceTransportSeed, type AudienceCurrentCheck } from './crypto';

export const AUDIENCE_WRAPPER_MAX = 351_087;
export const AUDIENCE_REQUEST_WRAPPER_MAX = 1_471;
export interface AudienceTransportCallbacks {
  message(packet: Uint8Array, peer: string): void;
  joined(peer: string): void;
  left(peer: string): void;
  failed(): void;
}
/**
 * One participant link's connection, over whichever path the deployment
 * selected (with `collab.relayUrl`, the room relay, sealed with the audience
 * key). Interaction (votes, quick polls, quiz answers, Kahoot-style rounds,
 * and Mentimeter-style word clouds, ratings, open questions and Q and A
 * upvotes) is planned to use this same interface unchanged: a participant
 * `send`s a small role 0 packet targeted at the facilitator's peer, under the
 * same encryption, relay rate limit and per-sender budgets, and the
 * facilitator publishes only aggregates inside its signed view. Not built;
 * see `knowledge-base/01-working/2026-11-30-relay-ladder-tracker.md` section 7.
 */
export interface AudienceTransport {
  send(packet: Uint8Array, peer: string, signal?: AbortSignal): Promise<void>;
  leave(): Promise<void>;
}
export type AudienceTransportFactory = (
  parts: AudienceInviteParts,
  callbacks: AudienceTransportCallbacks,
  current: AudienceCurrentCheck
) => Promise<AudienceTransport>;
export function encodeAudienceTransportPacket(packet: Uint8Array): string {
  const header = decodeHeader(packet);
  if (!header) throw new Error('invalid-packet');
  const wrapper = `a1.${base64url(packet)}`;
  if (wrapper.length > (header.role === 0 ? AUDIENCE_REQUEST_WRAPPER_MAX : AUDIENCE_WRAPPER_MAX))
    throw new Error('invalid-packet');
  return wrapper;
}
export function decodeAudienceTransportPacket(value: unknown): Uint8Array | null {
  if (
    typeof value !== 'string' ||
    value.length > AUDIENCE_WRAPPER_MAX ||
    value.length < 106 ||
    !/^a1\.[A-Za-z0-9_-]+$/u.test(value)
  )
    return null;
  const body = value.slice(3);
  if (body.length % 4 === 1) return null;
  const size = Math.floor((body.length * 6) / 8);
  if (size > AUDIENCE_LIMITS.packetBytes) return null;
  try {
    const raw = atob(
      body.replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - (body.length % 4)) % 4)
    );
    const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const header = decodeHeader(bytes);
    if (
      !header ||
      base64url(bytes) !== body ||
      (header.role === 0 && value.length > AUDIENCE_REQUEST_WRAPPER_MAX)
    )
      return null;
    return bytes;
  } catch {
    return null;
  }
}
/** Existing SDK buffers before our callback; these are application caps only. */
export const openAudienceTransport: AudienceTransportFactory = async (
  parts,
  callbacks,
  current
) => {
  const [{ initDeployConfig }, transport, { deriveRoomCredentials }, { reportTransportPath }] =
    await Promise.all([
      import('@/lib/deployConfig'),
      import('@/lib/p2p/collabTransport'),
      import('@/lib/p2p/roomDerivation'),
      import('@/lib/p2p/transportPath'),
    ]);
  if (!current()) throw new Error('invalidated');
  await initDeployConfig();
  if (!current()) throw new Error('invalidated');
  const seed = await deriveAudienceTransportSeed(parts, globalThis.crypto, current);
  if (!current()) throw new Error('invalidated');
  const credentials = await deriveRoomCredentials(seed);
  if (!current()) throw new Error('invalidated');
  // Pin the exact strategy/config once. There is no fallback attempt. With
  // `collab.relayUrl` configured this is the relay, as for co-editing and QR
  // handoff ("Relay always"); the path is reported once the room is ready.
  const path = transport.describeCollabTransport();
  const joinRoom = transport.resolveJoinRoom(credentials.relayKey);
  const config = transport.buildCollabRoomConfig('cynario-audience-v1', credentials.password);
  if (!current()) throw new Error('invalidated');
  const room = joinRoom(config, credentials.roomId, { onJoinError: () => callbacks.failed() });
  let disposed = false;
  let detachHandlers: () => void = () => {};
  const leave = async () => {
    if (disposed) return;
    disposed = true;
    reportTransportPath('audience', null);
    // A throwing setter must not prevent cleanup of the allocated room.
    try {
      detachHandlers();
    } catch {
      /* Continue to room.leave regardless. */
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        room.leave(),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 1_000);
        }),
      ]);
    } catch {
      /* Room cleanup cannot reactivate the session. */
    } finally {
      clearTimeout(timeout);
    }
  };
  try {
    const action = room.makeAction<string>('cynario-aud-v1');
    const onMessage = (value: string, context: { peerId: string }) => {
      if (disposed || !current() || !peerValid(context.peerId)) return;
      const packet = decodeAudienceTransportPacket(value);
      if (packet) callbacks.message(packet, context.peerId);
    };
    const onJoin = (peer: string) => {
      if (!disposed && current() && peerValid(peer)) callbacks.joined(peer);
    };
    const onLeave = (peer: string) => {
      if (!disposed && peerValid(peer)) callbacks.left(peer);
    };
    detachHandlers = () => {
      const detach = [
        () => {
          if (action.onMessage === onMessage) action.onMessage = null;
        },
        () => {
          if (room.onPeerJoin === onJoin) room.onPeerJoin = null;
        },
        () => {
          if (room.onPeerLeave === onLeave) room.onPeerLeave = null;
        },
      ];
      for (const clear of detach) {
        try {
          clear();
        } catch {
          /* Try every owned handler and then leave. */
        }
      }
    };
    // Install cleanup before touching any potentially throwing setter.
    action.onMessage = onMessage;
    room.onPeerJoin = onJoin;
    room.onPeerLeave = onLeave;
    await transport.waitForCollabRoomReady(room, 10_000);
    if (disposed || !current()) throw new Error('invalidated');
    reportTransportPath('audience', path);
    for (const peer of Object.keys(room.getPeers()).slice(0, AUDIENCE_LIMITS.peers)) onJoin(peer);
    return {
      send: async (packet, peer, signal) => {
        if (disposed || signal?.aborted || !current() || !peerValid(peer))
          throw new Error('invalidated');
        const wrapper = encodeAudienceTransportPacket(packet);
        if (disposed || signal?.aborted || !current()) throw new Error('invalidated');
        await action.send(wrapper, { target: peer, signal });
        // This checks our continuation, not bytes already accepted by the SDK.
        if (disposed || signal?.aborted || !current()) throw new Error('invalidated');
      },
      leave,
    };
  } catch {
    await leave();
    throw new Error('connection-failed');
  }
};
