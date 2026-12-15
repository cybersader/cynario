/**
 * Relay ladder rung 3: Tailscale tailcat over DERP. NOT BUILT. This stub fixes the seam.
 *
 * When built, this module (loaded only through `relayRungs.ts`'s dynamic
 * import) would load tailcat's WASM build, derive the tailcat address (its
 * WireGuard key, pre-shared key and relay hint) from the room capability, and
 * carry the same sealed `{a, d}` envelopes as rung 1 over a DERP relay. In a
 * browser tailcat is DERP only today. See the tracker note for library,
 * loading, usage terms and what a DERP operator can observe.
 */
import { RelayRungUnavailableError, type RelayRung } from '../relayRungs';

export const tailcatRung: RelayRung = {
  id: 'tailcat',
  createJoinRoom() {
    throw new RelayRungUnavailableError('tailcat');
  },
};
