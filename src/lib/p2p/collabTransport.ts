/**
 * Self-host relay wiring for the live-collaboration P2P layer — resolves
 * WHICH Trystero strategy + signaling/TURN config `liveSession.ts` should
 * use, driven entirely by the deploy config surface (`deployConfig.ts`).
 * Extracted from `liveSession.ts` so that module's `enterRoom` doesn't have
 * to know deploy-config shape at all — it just calls `resolveJoinRoom()` and
 * `buildCollabRoomConfig()`.
 *
 * WHY TWO TRYSTERO PACKAGES (read this before touching either import below):
 *
 * `trystero`'s plain `"."` export is the **Nostr relay** strategy as of
 * 0.25.2 (`export * from '@trystero-p2p/nostr'` — verified against the
 * installed package, not assumed). The relay this project ships and
 * documents at `relays/signaling-tracker/` is a **WebSocket BitTorrent
 * tracker** — a different wire protocol, served by the `@trystero-p2p/torrent`
 * package, NOT by pointing custom `relayConfig.urls` at the Nostr strategy.
 * (`trystero/torrent` — the old subpath import — is a deprecated shim in
 * 0.25.2 that throws on import; `@trystero-p2p/torrent` is the real thing,
 * pinned to the exact same version as `@trystero-p2p/core`/`nostr`.)
 *
 * This was the actual integration gap the signaling-tracker/turn-server docs
 * flagged ("Not tested: an actual Trystero client pointed at these") — the
 * relay container and the app's default strategy speak different protocols
 * until this module bridges them. The bridge: when a deploy config supplies
 * `collab.trackerUrls`, switch the WHOLE strategy to `@trystero-p2p/torrent`
 * (pointed at those URLs, replacing its own defaults). With no config (the
 * public zero-infra app, unchanged), `resolveJoinRoom()` returns the exact
 * same Nostr `joinRoom` this app has always used — byte-identical behavior,
 * not a new default.
 *
 * PRECEDENCE (the whole rule, stated once — updated for the boring relay,
 * owner architecture call 2026-07-13 "look at Excalidraw… make it as
 * minimal as possible but it still works on corporate NAT"):
 *   - `collab.relayUrl` present → the BORING RELAY wins, full stop. This is
 *     NOT another signaling option alongside Trystero — it REPLACES the
 *     entire transport (data plane included), so no ICE/STUN/TURN
 *     negotiation happens at all on this path. It wins over `trackerUrls`
 *     unconditionally because a plain `wss://` connection on 443 is the one
 *     thing that reliably survives a corporate proxy/firewall — that
 *     reliability is the entire reason it exists as a default, matching the
 *     Excalidraw model this was greenlit from. `collab.turn` is ignored on
 *     this path (there is no ICE to hand TURN candidates to).
 *   - Else `collab.trackerUrls` present & non-empty → strategy = torrent,
 *     `relayConfig.urls` = those URLs, REPLACING Trystero's own tracker
 *     defaults entirely (never merged — `@trystero-p2p/core`'s `getRelays`
 *     helper does `config.relayConfig?.urls || <defaults>`, a full swap).
 *   - Else → strategy = nostr, no `relayConfig` at all → Trystero's public
 *     relay defaults, today's behavior.
 *   - `collab.turn` present (and no `relayUrl`) → its one entry is placed in
 *     `turnConfig`, which `@trystero-p2p/core` ADDS to (never replaces) its
 *     own default STUN servers (`peer.mjs`:
 *     `defaultIceServers.concat(turnConfig ?? [])`) — TURN is an additional
 *     fallback path for hard NATs, not a signaling replacement, so it
 *     applies independently of the tracker/nostr choice above and works
 *     with either strategy.
 *   - No deploy config mounted at all (`getDeployConfig()` → `null`, the
 *     fail-safe default) → identical to "none of the above" — Trystero
 *     public Nostr, byte-identical to today.
 *
 * Why relay-first is the RIGHT default, not just "an" option: Trystero/WebRTC
 * needs a direct or TURN-relayed peer connection to actually move data — on
 * a hard corporate network (symmetric NAT, UDP blocked, TLS-inspecting
 * proxies) that can fail even with a signaling tracker AND a TURN relay
 * configured, because the DATA channel itself is what's blocked, not just
 * discovery. The boring relay sidesteps the whole ICE negotiation — it IS
 * the data channel, carried over the one protocol (plain `wss://` on 443)
 * that already has to work for the rest of the app to load at all. See
 * `docs/p2p-threat-model.md` and the self-hosting "How sharing connects"
 * guide for the honest metadata tradeoff this makes (the relay operator
 * sees room ids/timing/sizes/IPs — never plaintext).
 */

import { joinRoom as joinRoomPublicDefault } from 'trystero';
import { joinRoom as joinRoomSelfHostedTracker } from '@trystero-p2p/torrent';
import type { JoinRoom, JoinRoomConfig, Room } from 'trystero';
import { getDeployConfig, getDeployConfigLoadState } from '@/lib/deployConfig';
import type { RelayReadyRoom } from './relayTransport';
import { CYNARIO_RELAY_RUNG, type RelayRungId } from './relayRungs';
import { parseRelayRequiredFlag } from './relayRequiredFlag';

/**
 * Why live sharing refuses to join on this deploy right now. Every reason is
 * a case where joining would risk the public direct path on a deploy that may
 * have required a private relay, so the honest answer is "not now" with a
 * plain message, never a silent fallback (security review, PR #131).
 */
export type CollabTransportBlockReason =
  | 'config-unavailable'
  | 'relay-url-invalid'
  | 'relay-required'
  | 'relay-not-encrypted';

const BLOCK_MESSAGES: Record<CollabTransportBlockReason, string> = {
  'config-unavailable':
    "Sharing is paused because this site's settings did not load. Check your connection and try again.",
  'relay-url-invalid':
    "Sharing is turned off because this site's relay address is not valid. Ask whoever runs this site to fix it.",
  'relay-required':
    'Sharing is turned off because this site only shares through its own relay, and no relay is set up. Ask whoever runs this site.',
  'relay-not-encrypted':
    "Sharing is turned off because this site's relay address does not use a secure connection (wss://). Ask whoever runs this site to fix it.",
};

export class CollabTransportUnavailableError extends Error {
  readonly reason: CollabTransportBlockReason;
  constructor(reason: CollabTransportBlockReason) {
    super(BLOCK_MESSAGES[reason]);
    this.name = 'CollabTransportUnavailableError';
    this.reason = reason;
  }
}

/** True when a thrown value is the refusal above (also across module copies). */
export function isCollabTransportUnavailable(
  error: unknown
): error is CollabTransportUnavailableError {
  return error instanceof Error && error.name === 'CollabTransportUnavailableError';
}

/**
 * Build-time switch for deploys that must never share directly: set
 * `PUBLIC_CYNARIO_RELAY_REQUIRED=true` (or `1`, any case) when building. With
 * it, live sharing refuses to join unless config.json supplies a valid
 * `collab.relayUrl` over `wss://`. The build fails on an unrecognized value
 * (`relayRequiredFlag.ts`); should one reach runtime anyway, it counts as
 * required.
 */
export function isRelayRequired(): boolean {
  // Written out in full so Vite and Astro inline the value at build time.
  const parsed = parseRelayRequiredFlag(import.meta.env.PUBLIC_CYNARIO_RELAY_REQUIRED);
  return parsed.ok ? parsed.required : true;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * True when `relayUrl` is acceptable for a relay-required deploy: `wss://`
 * always; plain `ws://` only for a loopback relay, or when the page itself is
 * served over plain http (a local or lab setup where wss could not be used
 * anyway). A relay-required deploy on https never accepts plaintext `ws://`.
 */
export function relayUrlSecureEnough(
  relayUrl: string,
  pageProtocol: string | undefined = globalThis.location?.protocol
): boolean {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch {
    return false;
  }
  if (url.protocol === 'wss:') return true;
  if (url.protocol !== 'ws:') return false;
  return pageProtocol === 'http:' || LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
}

/** The reason this deploy must not join right now, or null when it may. */
export function collabTransportBlocker(): CollabTransportBlockReason | null {
  if (getDeployConfigLoadState() === 'failed') return 'config-unavailable';
  const collab = getDeployConfig()?.collab;
  if (collab?.relayUrlRejected) return 'relay-url-invalid';
  if (isRelayRequired()) {
    if (!collab?.relayUrl) return 'relay-required';
    if (!relayUrlSecureEnough(collab.relayUrl)) return 'relay-not-encrypted';
  }
  return null;
}

/** True when this deploy is configured to use the boring relay at all —
 * exposed so `liveSession.ts` knows it must derive/pass a `relayKey`
 * (`roomDerivation.ts`) before calling `resolveJoinRoom`. */
export function isRelayConfigured(): boolean {
  return !!getDeployConfig()?.collab?.relayUrl;
}

/**
 * Which network path a session uses, reported honestly so a status surface can
 * say "Relayed, still encrypted" or "Direct" without guessing. Every consumer
 * (live co-editing, QR handoff, participant links) reports the same shape
 * through `transportPath.ts`.
 *
 *   path 'relay'  every frame goes through a WebSocket relay, sealed with
 *                 AES-256-GCM under a key derived from the URL fragment
 *                 (`sealing: 'app-aes-gcm'`). `rung` names which relay.
 *   path 'direct' WebRTC data channels between browsers (Trystero), protected
 *                 by DTLS and the Trystero password handshake
 *                 (`sealing: 'webrtc-dtls'`). `signaling` names how peers met.
 */
export interface TransportPathInfo {
  path: 'relay' | 'direct';
  rung?: RelayRungId;
  signaling?: 'public-nostr' | 'self-hosted-tracker';
  sealing: 'app-aes-gcm' | 'webrtc-dtls';
}

/**
 * The transport this deploy's configuration selects, without joining anything.
 * `resolveJoinRoom` below follows exactly this decision, so the reported path
 * and the actual path cannot drift apart.
 *
 * "Relay always" (owner, 2026-11-30): when `collab.relayUrl` is configured,
 * every session on the deploy uses the relay, all three consumers alike. The
 * first rung of the relay ladder (`relayRungs.ts`) is Cynario's own relay;
 * later rungs are lazy-loaded and not wired to configuration yet.
 */
export function describeCollabTransport(): TransportPathInfo {
  const collab = getDeployConfig()?.collab;
  if (collab?.relayUrl) return { path: 'relay', rung: 'cynario-relay', sealing: 'app-aes-gcm' };
  return {
    path: 'direct',
    signaling: collab?.trackerUrls?.length ? 'self-hosted-tracker' : 'public-nostr',
    sealing: 'webrtc-dtls',
  };
}

/**
 * Which transport's `joinRoom`-shaped function to call for THIS session,
 * decided fresh each call (not cached) so a config that loads asynchronously
 * after this module first evaluates is still honored the first time a
 * session actually starts.
 *
 * `relayKeyB64` is REQUIRED when `isRelayConfigured()` is true (the caller —
 * `liveSession.ts` — always derives it alongside `roomId`/`password` before
 * calling this, so it is never actually absent in practice). Throwing here
 * rather than silently degrading to an unencrypted or P2P path is a
 * deliberate fail-closed choice: the boring relay must never be reached
 * without its payload-encryption key ready.
 *
 * Throws `CollabTransportUnavailableError` (see `collabTransportBlocker`) when
 * config.json failed to load, named an invalid relay, or the build requires a
 * relay that is not configured. It never falls back to the direct path then.
 */
export function resolveJoinRoom(
  relayKeyB64?: string,
  options?: { orderedMessages?: boolean }
): JoinRoom<JoinRoomConfig> {
  const blocked = collabTransportBlocker();
  if (blocked) throw new CollabTransportUnavailableError(blocked);

  const collab = getDeployConfig()?.collab;
  const selected = describeCollabTransport();

  if (selected.path === 'relay' && collab?.relayUrl) {
    if (!relayKeyB64) {
      throw new Error(
        'resolveJoinRoom: collab.relayUrl is configured but no relayKey was supplied: refusing to join without payload encryption ready.'
      );
    }
    return CYNARIO_RELAY_RUNG.createJoinRoom({
      endpoint: collab.relayUrl,
      admissionSecret: collab.relayToken,
      relayKeyB64,
      orderedMessages: options?.orderedMessages,
    });
  }

  return selected.signaling === 'self-hosted-tracker'
    ? joinRoomSelfHostedTracker
    : joinRoomPublicDefault;
}

/** Await the configured relay's actual WebSocket open before declaring Start
 * successful. Trystero rooms intentionally have no transport-ready promise,
 * so the public/tracker paths preserve their existing synchronous semantics. */
export async function waitForCollabRoomReady(room: Room, timeoutMs = 10_000): Promise<void> {
  const ready = (room as RelayReadyRoom).__cynarioReady;
  if (!ready) return;

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      ready,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new DOMException('relay startup timed out', 'TimeoutError')),
          timeoutMs
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Build the `JoinRoomConfig` for `appId`/`password`, layering in whatever
 * self-host relay config is present. With no `collab` config this returns
 * exactly `{ appId, password }` — the same shape `liveSession.ts` has always
 * passed, so the public path is untouched byte-for-byte.
 */
export function buildCollabRoomConfig(appId: string, password: string): JoinRoomConfig {
  const collab = getDeployConfig()?.collab;
  const config: JoinRoomConfig = { appId, password };

  if (collab?.trackerUrls?.length) {
    config.relayConfig = { urls: collab.trackerUrls };
  }

  if (collab?.turn?.urls?.length) {
    config.turnConfig = [
      {
        urls: collab.turn.urls,
        ...(collab.turn.username ? { username: collab.turn.username } : {}),
        ...(collab.turn.credential ? { credential: collab.turn.credential } : {}),
      },
    ];
  }

  // TEST-ONLY (see DeployConfigCollab.testOnlyIceTransportPolicy) — forces
  // this session's RTCPeerConnections to relay-only ICE candidates. `@trystero
  // -p2p/core`'s peer.mjs spreads `rtcConfig` AFTER its own `iceServers`
  // default, so this only adds `iceTransportPolicy`; it never touches the
  // `iceServers` list built from `turnConfig` above. Exists for
  // `test-rig/`'s TURN-relay proof; never set in a real deploy.
  if (collab?.testOnlyIceTransportPolicy === 'relay') {
    config.rtcConfig = { ...config.rtcConfig, iceTransportPolicy: 'relay' };
  }

  return config;
}
