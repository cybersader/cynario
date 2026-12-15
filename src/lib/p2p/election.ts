/**
 * Deterministic snapshot-responder election (dd-2026-07-12 §7 — resilience).
 *
 * §5 shipped a session where late-joiner catch-up came from ONE fixed peer
 * (whoever clicked "Start live session") — a single point of failure named
 * honestly in that section's own header. Fixing it means MULTIPLE peers can
 * legitimately hold complete state (`hasCompleteState` in `liveSession.ts`)
 * and be eligible to serve a newcomer. Left uncoordinated, every eligible
 * peer would send its own multi-megabyte snapshot the instant someone joins.
 * Election picks exactly one sender per join event.
 *
 * THE RULE: among the peers currently known to be "ready" (holding complete
 * state), the lexicographically-lowest peer id — Trystero's `selfId`, an
 * opaque random string, not a sequence number — is the responder. Every
 * ready peer can compute this identically and independently the moment it
 * observes the same join event, with no coordination round-trip: Trystero
 * fires `onPeerJoin` for a new peer on every already-connected peer's own
 * room object at effectively the same time, so the SAME input set (modulo
 * gossip lag — see below) produces the SAME winner everywhere.
 *
 * THIS IS AN OPTIMIZATION, NOT A CORRECTNESS REQUIREMENT. The joiner already
 * accepts only the FIRST valid snapshot it receives (see `liveSession.ts`'s
 * snapshot handler) — if presence gossip hasn't fully propagated yet and two
 * ready peers both believe they're the lone candidate, both send, and the
 * joiner harmlessly discards the second, redundant payload. Election exists
 * to make that the rare case, not the common one — never to guarantee it
 * never happens.
 */

/**
 * The elected responder's peer id, or `null` if there is no eligible
 * candidate (nobody is currently known to hold complete state). The joining
 * peer itself is never a candidate for its own catch-up.
 */
export function electSnapshotResponder(
  readyPeerIds: readonly string[],
  joiningPeerId: string
): string | null {
  const candidates = readyPeerIds.filter((id) => id !== joiningPeerId);
  if (candidates.length === 0) return null;
  // Plain string comparison — `selfId`s are fixed-length lowercase hex/alnum
  // (see `genId` in @trystero-p2p/core), so default sort ordering already
  // matches simple lexicographic comparison; no locale-aware compare needed
  // or wanted (must be identical across every peer's JS engine/locale).
  return candidates.reduce((lowest, id) => (id < lowest ? id : lowest));
}

/** Whether `selfId` is the elected responder for `joiningPeerId`, given the
 * currently-known set of ready peer ids (which should include `selfId`
 * itself if this peer believes it holds complete state — the caller decides
 * that, this function only compares whatever list it's handed). */
export function isElectedResponder(
  selfId: string,
  readyPeerIds: readonly string[],
  joiningPeerId: string
): boolean {
  return electSnapshotResponder(readyPeerIds, joiningPeerId) === selfId;
}
