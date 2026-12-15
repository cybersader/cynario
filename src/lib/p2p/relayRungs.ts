/**
 * The relay ladder: the relays a session can reach peers through, in the
 * order the owner set on 2026-11-30 ("go try our own relay, then try iroh
 * relay and then try tailscale").
 *
 *   rung 1  cynario-relay  Cynario's own room relay (`relays/room-relay/` as a
 *                          Bun container, or `relays/room-relay-cloudflare/`
 *                          as a Worker with one Durable Object per room).
 *                          Shipped, bundled, selected by `collab.relayUrl`.
 *   rung 2  iroh-relay     An iroh relay reached from a WASM build of iroh.
 *                          Planned only. Lazy-loaded so its WASM never ships
 *                          to a browser that does not need it.
 *   rung 3  tailcat        Tailscale's account-less tailcat over DERP, from a
 *                          WASM build. Planned only, lazy-loaded likewise.
 *
 * Every rung implements the same `RelayRung` interface: given an endpoint and
 * the room's relay key, return a Trystero-shaped `JoinRoom`. The rules that
 * hold for every rung, present and future:
 *
 *   - Payloads are sealed with AES-256-GCM under `relayKeyB64` (derived from
 *     the URL fragment by `roomDerivation.ts`) before they reach the rung's
 *     transport. A rung's own encryption (iroh QUIC, tailcat WireGuard) is a
 *     second layer, never the only one. No rung ever receives the key.
 *   - The same size caps, validators and per-peer budgets apply to what a
 *     rung delivers, because they live above the `JoinRoom` seam.
 *   - A rung is used only when the deployment names it. Nothing falls back to
 *     a third-party relay the operator did not configure.
 *
 * Interaction traffic (votes, polls, quiz rounds, Mentimeter-style audience
 * input) needs nothing new here: it travels as ordinary sealed messages over
 * whichever rung carries the session. See `AudienceTransport`.
 *
 * Only rung 1 is reachable from configuration today. Rungs 2 and 3 exist as
 * stubs so the seam, the lazy-loading boundary and the honest status report
 * are in place before either is built; their design notes are in
 * `knowledge-base/01-working/2026-11-30-relay-ladder-tracker.md`.
 */
import type { JoinRoom, JoinRoomConfig } from 'trystero';
import { createRelayJoinRoom } from './relayTransport';

export type RelayRungId = 'cynario-relay' | 'iroh-relay' | 'tailcat';

export interface RelayRungOptions {
  /** Where this rung connects: a wss:// URL for rung 1, a relay URL or ticket for later rungs. */
  endpoint: string;
  /** Optional operator admission secret. Rung 1 turns it into a per-room HMAC. */
  admissionSecret?: string;
  /** Base64 AES-256-GCM key material from `roomDerivation.ts`. Never sent anywhere. */
  relayKeyB64: string;
  /** Preserve frame order across asynchronous decryption. */
  orderedMessages?: boolean;
}

export interface RelayRung {
  id: RelayRungId;
  createJoinRoom(options: RelayRungOptions): JoinRoom<JoinRoomConfig>;
}

export class RelayRungUnavailableError extends Error {
  constructor(public readonly rung: RelayRungId) {
    super(`Relay rung "${rung}" is planned but not built yet.`);
    this.name = 'RelayRungUnavailableError';
  }
}

/** Rung 1, bundled: the transport already shipped in `relayTransport.ts`. */
export const CYNARIO_RELAY_RUNG: RelayRung = {
  id: 'cynario-relay',
  createJoinRoom: ({ endpoint, admissionSecret, relayKeyB64, orderedMessages }) =>
    createRelayJoinRoom({
      relayUrl: endpoint,
      relayToken: admissionSecret,
      relayKeyB64,
      orderedMessages,
    }),
};

export interface RelayLadderEntry {
  id: RelayRungId;
  /** 'available' rungs can be selected; 'planned' rungs throw when loaded. */
  status: 'available' | 'planned';
  load(): Promise<RelayRung>;
}

/** The ladder in the owner's order. Later rungs load only when asked for. */
export const RELAY_LADDER: readonly RelayLadderEntry[] = [
  { id: 'cynario-relay', status: 'available', load: async () => CYNARIO_RELAY_RUNG },
  {
    id: 'iroh-relay',
    status: 'planned',
    load: async () => (await import('./rungs/irohRelayRung')).irohRelayRung,
  },
  {
    id: 'tailcat',
    status: 'planned',
    load: async () => (await import('./rungs/tailcatRung')).tailcatRung,
  },
];

/** Load one rung by id. Planned rungs reject with `RelayRungUnavailableError`. */
export async function loadRelayRung(id: RelayRungId): Promise<RelayRung> {
  const entry = RELAY_LADDER.find((r) => r.id === id);
  if (!entry) throw new RelayRungUnavailableError(id);
  return entry.load();
}
