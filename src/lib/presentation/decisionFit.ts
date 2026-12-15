import { siteHooks } from '@/lib/telemetry/siteHooks';

/**
 * Decision Fit all: the zoom search shared by the Player and the Builder
 * Preview, so both pick the same scale for the same Scene and screen.
 *
 * The Scene shrinks evenly until it no longer overflows. Below the floor it
 * falls back to normal size and ordinary scrolling.
 */
export const DECISION_FIT_FLOOR = 0.6;

export interface DecisionFitSearch {
  /** Apply a scale and wait for layout. Resolves false when the search is stale. */
  settle: (scale: number) => Promise<boolean>;
  /** Whether the content overflows at the scale last settled. */
  overflows: () => boolean;
  floor?: number;
  steps?: number;
}

/** Runs the search and leaves the chosen scale settled. Returns it, or null when stale. */
export async function searchDecisionFitScale({
  settle,
  overflows,
  floor = DECISION_FIT_FLOOR,
  steps = 7,
}: DecisionFitSearch): Promise<number | null> {
  if (!(await settle(1))) return null;
  if (!overflows()) return 1;
  if (!(await settle(floor))) return null;
  if (overflows()) {
    if (!(await settle(1))) return null;
    // One Scene still overflowed at the floor and had to fall back to scrolling.
    siteHooks?.fitFailed(1);
    return 1;
  }
  let lo = floor;
  let hi = 1;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (!(await settle(mid))) return null;
    if (overflows()) hi = mid;
    else lo = mid;
  }
  const chosen = Math.floor(lo * 100) / 100;
  return (await settle(chosen)) ? chosen : null;
}
