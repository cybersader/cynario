/**
 * Relay ladder rung 2: an iroh relay. NOT BUILT. This stub fixes the seam.
 *
 * When built, this module (loaded only through `relayRungs.ts`'s dynamic
 * import) would load a WASM build of iroh, open an endpoint whose key is
 * derived from the room capability, and carry the same sealed `{a, d}`
 * envelopes as rung 1 over iroh's relay. In a browser iroh is relay only (no
 * UDP hole punching), so the gain over rung 1 is a second, independent relay
 * operator, not a better path. See the tracker note for library, loading,
 * usage terms and what an iroh relay can observe.
 */
import { RelayRungUnavailableError, type RelayRung } from '../relayRungs';

export const irohRelayRung: RelayRung = {
  id: 'iroh-relay',
  createJoinRoom() {
    throw new RelayRungUnavailableError('iroh-relay');
  },
};
