import type { OutcomeData, OutcomeRule, Scenario } from '@/types/scenario';
import { resolveEndingStatus } from '@/lib/endingStatuses';
import { getNodeOutputs } from '@/types/scenario';
import { buildContext, resolveOutcome, type RuntimeState } from './playerRuntime';
import { rebuildStateFromLog, type PlayLog } from './playLog';

export interface RuntimeResultSummary {
  state: RuntimeState;
  terminalNodeId: string;
  complete: boolean;
  matchedOutcome: OutcomeRule | null;
  terminalOutcome: OutcomeData | null;
  finalScore: number | null;
}

/** A playthrough ends only when the node has no outputs and no outgoing edge. */
export function isPlayTerminal(scenario: Scenario, nodeId: string): boolean {
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  if (!node || getNodeOutputs(node).length > 0) return false;
  return !scenario.edges.some((edge) => edge.source === nodeId);
}

/** Runtime-authoritative outcome and score projection over an existing state. */
export function summarizeRuntimeResult(
  scenario: Scenario,
  state: RuntimeState,
  nodeId: string
): RuntimeResultSummary {
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  const complete = isPlayTerminal(scenario, nodeId);
  const context = buildContext(scenario, state);
  const matchedOutcome = complete ? resolveOutcome(scenario, context) : null;
  const finalScore =
    typeof context.vars.score === 'number'
      ? context.vars.score
      : node?.data.outcome?.score !== undefined
        ? node.data.outcome.score
        : null;

  // The exported classification must MATCH what the Player renders (review
  // repair, 2026-08-10): presentation resolves an assigned custom status's
  // semanticType, but this projection used to export the raw stored `type` —
  // so redefining a status (neutral → success) changed what the participant
  // saw while the portable result a facilitator received still said Neutral.
  // Same fail-closed rule as presentation: only a VALID statusId overrides;
  // dangling/malformed references keep the outcome's own type.
  const rawOutcome = node?.data.outcome;
  const resolvedStatus = resolveEndingStatus(rawOutcome, scenario.statuses);
  const terminalOutcome = rawOutcome
    ? { ...rawOutcome, ...(resolvedStatus ? { type: resolvedStatus.semanticType } : {}) }
    : null;

  return {
    state,
    terminalNodeId: nodeId,
    complete,
    matchedOutcome,
    terminalOutcome,
    finalScore,
  };
}

/** Rebuild the log, then use the same projection the live player renders. */
export function deriveRuntimeResultSummary(scenario: Scenario, log: PlayLog): RuntimeResultSummary {
  const state = rebuildStateFromLog(scenario, log);
  const nodeId = log.steps[log.steps.length - 1]?.nodeId ?? log.startNodeId;
  return summarizeRuntimeResult(scenario, state, nodeId);
}
