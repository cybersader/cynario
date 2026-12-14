/**
 * Finds the same-device Presenter/participant reload handshake in two protocol
 * traces, one per window (used by `scripts/presenter-e2e.ts`).
 *
 * Each window records the messages it RECEIVES: the Presenter receives READY
 * and SNAPSHOT from the participant, the participant receives CLAIM. Order
 * inside one window's trace is exact (its array position). Order across the
 * two windows is not: each window stamps `performance.timeOrigin +
 * performance.now()` from its own renderer clock, coarsened by the browser, so
 * a CLAIM that causally followed a READY can carry an equal or slightly earlier
 * stamp (seen on CI: CLAIM 0.1 microseconds "before" the READY it answered).
 * So READY before SNAPSHOT is checked by position in the Presenter's trace, and
 * the CLAIM only has to fall between them within a small cross-window clock
 * tolerance.
 */

export interface HandshakeTransition {
  at: number;
  receiver: 'presenter' | 'participant';
  type: string;
  scenarioId: string | null;
  runId: string | null;
  sessionNonce: string | null;
  confirmedCommandId: number | null;
}

export interface HandshakeBinding {
  scenarioId: string | null;
  runId: string | null;
  sessionNonce: string | null;
}

/** Cross-window clock tolerance. Far below any real gap between two reloads. */
export const CROSS_WINDOW_CLOCK_TOLERANCE_MS = 50;

export function findReloadHandshake<T extends HandshakeTransition>(
  presenterTrace: readonly T[],
  participantTrace: readonly T[],
  binding: HandshakeBinding,
  confirmedCommandId: number,
  toleranceMs = CROSS_WINDOW_CLOCK_TOLERANCE_MS
): { ready: T; claim: T; snapshot: T } | null {
  const matching = (t: T): boolean =>
    t.scenarioId === binding.scenarioId &&
    t.runId === binding.runId &&
    t.sessionNonce === binding.sessionNonce;
  const atPresenter = presenterTrace.filter((t) => t.receiver === 'presenter' && matching(t));
  const atParticipant = participantTrace.filter((t) => t.receiver === 'participant' && matching(t));
  for (let i = 0; i < atPresenter.length; i++) {
    const ready = atPresenter[i];
    if (ready.type !== 'READY') continue;
    const snapshot = atPresenter
      .slice(i + 1)
      .find((t) => t.type === 'SNAPSHOT' && t.confirmedCommandId === confirmedCommandId);
    if (!snapshot) continue;
    const claim = atParticipant.find(
      (t) =>
        t.type === 'CLAIM' && t.at >= ready.at - toleranceMs && t.at <= snapshot.at + toleranceMs
    );
    if (claim) return { ready, claim, snapshot };
  }
  return null;
}
