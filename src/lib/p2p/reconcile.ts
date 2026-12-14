/**
 * Rejoin reconciliation (dd-2026-07-12 §7 — resilience).
 *
 * Merges a freshly-received peer snapshot (post-reconnect catch-up) with
 * whatever THIS peer did locally while it was unreachable. This is NOT a new
 * consistency model — it is the project's existing, honestly-documented
 * last-writer-wins-per-field op log (see `liveSession.ts`'s module header)
 * applied to ops whose delivery was merely DELAYED by a transport outage,
 * not lost:
 *
 *   1. The freshly-received snapshot becomes the base. It already reflects
 *      everything every OTHER peer did while this peer was unreachable —
 *      their ops converged into their own state, and the snapshot IS that
 *      state.
 *   2. This peer's own ops recorded since it lost the connection (its own
 *      undo-stack entries, already timestamped + sequenced — see
 *      `historyStore.exportOperationLog`) are replayed ON TOP, through the
 *      exact same forward-apply reducer (`applyOperation`) a live remote op
 *      already uses. Whatever field those ops touch, the replayed value
 *      wins — not because it's "more correct," but because this is the same
 *      "last op applied to a field wins" rule the whole session already
 *      runs under, just resolved locally instead of over the wire.
 *   3. The CALLER (`liveSession.ts`) separately rebroadcasts these same ops
 *      so every other peer converges to include them too — the identical
 *      `OpMessage` wire path a live edit already uses, nothing new.
 *
 * HONEST LIMITS (state these plainly if this module is ever touched again):
 *   - If another peer deleted an entity while this peer was offline, and
 *     this peer edited that SAME entity locally, the replayed op silently
 *     no-ops against the merged base (the same no-op-on-missing-id guard
 *     `applyOperation` already uses for every remote op) — no resurrection,
 *     no conflict UI, no crash.
 *   - The reconnecting peer's own edits always win the fields IT touched
 *     during the outage, regardless of another peer's wall-clock edit time
 *     to that same field — a deliberate, simple tiebreak (last APPLIED, not
 *     last WRITTEN), not a vector-clock/CRDT true-chronological merge.
 *   - A snapshot is a point-in-time capture, not a live feed: a third peer's
 *     edit landing on the sender between capture and delivery isn't
 *     reflected here — the next real-time op corrects it within normal sync
 *     latency, same as any snapshot-based catch-up already accepted in §5.
 */

import type { Operation } from '@/types/operations';
import type { Scenario } from '@/types/scenario';
import { applyOperation } from '@/lib/operationExecutor';

/**
 * Every op in `allLocalOps` (typically `historyStore.exportOperationLog()`)
 * that was authored by `actorId` at or after `sinceTimestampMs`, in original
 * recorded order (by `seq`, falling back to array order for ops missing a
 * `seq`). Pure — no store access — so this is trivially unit-testable
 * against hand-built op fixtures.
 */
export function localOpsSince(
  allLocalOps: readonly Operation[],
  actorId: string,
  sinceTimestampMs: number
): Operation[] {
  return allLocalOps
    .map((op, index) => ({ op, index }))
    .filter(({ op }) => op.actorId === actorId && op.timestamp >= sinceTimestampMs)
    .sort((a, b) => (a.op.seq ?? a.index) - (b.op.seq ?? b.index))
    .map(({ op }) => op);
}

/**
 * Merge a freshly-received peer snapshot with this peer's own not-yet-
 * delivered local ops (see module header for the full rationale). Pure and
 * total — never throws; `applyOperation`'s existing guards make a mismatched
 * op a silent no-op, not a crash, so a hostile/stale op in `opsToReplay`
 * degrades safely.
 */
export function reconcileWithSnapshot(
  remoteSnapshot: Scenario,
  opsToReplay: readonly Operation[]
): Scenario {
  let merged = remoteSnapshot;
  for (const op of opsToReplay) {
    merged = applyOperation(merged, op);
  }
  return merged;
}
