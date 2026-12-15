/**
 * Implicit state — the "free" variables every scenario has without the author
 * declaring anything, derived from a playthrough (ink read-counts idea).
 * Merged into the eval context so conditions can reference e.g. `_visits.soc`,
 * `_visited.soc`, `_choices.intro`.
 */

export interface PlayStep {
  /** node visited at this step */
  nodeId: string;
  /** output/edge id chosen when leaving this node (if any) */
  choice?: string;
  /**
   * The value recorded once when leaving this node — player input (free
   * text/number), an RNG draw, or an elapsed timer. Recorded into the RUN so
   * replay re-reads it instead of re-prompting, keeping the playthrough
   * deterministic. Consumed by a `capture` action via `ctx.eventValue`.
   */
  payload?: unknown;
}

export interface ImplicitState {
  _visits: Record<string, number>; // visit count per node
  _visited: Record<string, boolean>; // visited at least once
  _path: string[]; // ordered node ids visited
  _choices: Record<string, string>; // most recent choice taken at each node
}

/** Derive implicit state from an ordered play history. Pure. */
export function deriveImplicitState(steps: PlayStep[]): ImplicitState {
  const _visits: Record<string, number> = {};
  const _visited: Record<string, boolean> = {};
  const _path: string[] = [];
  const _choices: Record<string, string> = {};

  for (const step of steps) {
    _visits[step.nodeId] = (_visits[step.nodeId] ?? 0) + 1;
    _visited[step.nodeId] = true;
    _path.push(step.nodeId);
    if (step.choice !== undefined) _choices[step.nodeId] = step.choice;
  }

  return { _visits, _visited, _path, _choices };
}

/** Convenience: is this the first time the player is on `nodeId`? */
export function isFirstVisit(state: ImplicitState, nodeId: string): boolean {
  return (state._visits[nodeId] ?? 0) <= 1;
}
