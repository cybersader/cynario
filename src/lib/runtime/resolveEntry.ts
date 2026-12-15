/**
 * Player entry resolution — the PURE decision that decides what the player does
 * with a saved playthrough on mount, kept out of the component so it can be
 * pinned by unit tests.
 *
 * This is the fix for the contract §4 MUST that the shipped player violated: a
 * saved log whose recorded current position had been DELETED fell through to a
 * fresh session whose first `persist()` destroyed the saved playthrough with no
 * player action. The rule (replay-log-contract §4): "A log whose recorded
 * current position no longer exists in the scenario is stale by definition and
 * MUST route into the same [restart-or-continue] prompt — never a silent fresh
 * start." So node-existence and staleness are checked TOGETHER here, and either
 * one routes into the prompt; nothing mutates the saved log until the player acts.
 *
 * No `v` bump: this changes only WHEN the player is asked, never the log's shape
 * or how a matching log replays — a resumable log still resumes byte-identically.
 */
import type { Scenario } from '../../types/scenario';
import {
  type PlayLog,
  type PlayLogSession,
  type LogReadResult,
  resumeSession,
  undo,
  isLogStale,
} from './playLog';

/**
 * The four entry outcomes (replay-log-contract §4/§5):
 *  - `resume`       — a readable, non-stale log whose position still exists.
 *  - `stale-prompt` — a readable log that is stale OR whose recorded current
 *                     position was deleted; the player is asked restart-or-continue.
 *  - `refused`      — an unreadable log (unknown version / corrupt); surfaced,
 *                     never overwritten until the player acts.
 *  - `fresh`        — nothing to resume (no log, or an empty one); start clean.
 *
 * `resume` and `stale-prompt` carry the log so the caller resumes/prompts without
 * re-reading; NEITHER outcome mutates the log.
 */
export type EntryDecision =
  | { kind: 'resume'; log: PlayLog }
  | { kind: 'stale-prompt'; log: PlayLog }
  | { kind: 'refused'; reason: 'refused-version' | 'corrupt' }
  | { kind: 'fresh' };

/** Does this node id still exist in the (possibly edited) scenario? */
function nodeExists(scenario: Scenario, nodeId: string): boolean {
  return scenario.nodes.some((n) => n.id === nodeId);
}

/**
 * Decide what to do with the saved log for `loaded`, given a `readLogEntry`
 * result. Pure: no storage, no DOM, no mutation of `read`/`loaded`.
 *
 * Order matters and is the whole fix: a deleted recorded position is treated as
 * stale BEFORE any fresh-start path is reachable, so it can never fall through to
 * an overwrite (the pre-fix bug checked node-existence first and dropped a
 * deleted-position log straight into `beginSession`).
 */
export function resolveEntry(read: LogReadResult, loaded: Scenario): EntryDecision {
  if (read.status === 'refused-version' || read.status === 'corrupt') {
    return { kind: 'refused', reason: read.status };
  }
  if (read.status === 'ok' && read.log.steps.length > 0) {
    const saved = read.log;
    const last = saved.steps[saved.steps.length - 1];
    // Either trigger routes into the SAME restart-or-continue prompt (contract
    // §4). A deleted position is "stale by definition"; a bumped `meta.modified`
    // is the ordinary staleness signal. Checked together — deletion is no longer
    // a silent overwrite.
    if (!nodeExists(loaded, last.nodeId) || isLogStale(loaded, saved)) {
      return { kind: 'stale-prompt', log: saved };
    }
    return { kind: 'resume', log: saved };
  }
  return { kind: 'fresh' };
}

/**
 * Resume a stale log the player chose to CONTINUE, landing the vanished-resume-
 * pointer case (owner rec, dd-2026-07-04 §4 Tier-3 #10): when the recorded
 * current position no longer exists, REWIND to the last still-existing step and
 * re-open it as the live position, instead of dead-ending on a null `currentNode`.
 *
 * The rewind reuses the same drop-tail `undo` the Back button uses, so the
 * reconstructed state stays exactly log-consistent (each dropped step's exit
 * effects rewind for free — the log is the source of truth). When the pointer
 * still exists this is a plain resume: the `while` never runs and the log is left
 * byte-identical, so an ordinary Continue is unchanged.
 *
 * Returns `null` when NO recorded step's node survives the edit — there is nowhere
 * coherent to land, and the caller should restart (owner rec: restart-only when
 * the rewind target is ambiguous).
 */
export function resumeRewound(scenario: Scenario, log: PlayLog): PlayLogSession | null {
  let session = resumeSession(scenario, log);
  // Rewind while the current position is a deleted node. `undo` returns the
  // session UNCHANGED when it cannot proceed (non-linear model, or already on the
  // start step) — detect that as no-progress and stop, so this can never spin.
  while (!nodeExists(scenario, session.nodeId)) {
    const before = session.log.steps.length;
    session = undo(scenario, session);
    if (session.log.steps.length === before) break;
  }
  return nodeExists(scenario, session.nodeId) ? session : null;
}
