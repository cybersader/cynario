import { resolveEndingStatus } from '@/lib/endingStatuses';
import { readLogEntry } from '@/lib/runtime/playLog';
import { resolveEntry } from '@/lib/runtime/resolveEntry';
import { deriveRuntimeResultSummary } from '@/lib/runtime/resultSummary';
import type { Scenario } from '@/types/scenario';

export type CurrentRunStatus = 'none' | 'in-progress' | 'complete' | 'stale' | 'unreadable';
export type CurrentRunActionLabel = 'Play' | 'Resume' | 'View result' | 'Start over';

export interface CurrentRunScene {
  id: string;
  title: string | null;
}

export interface CurrentRunOutcome {
  label: string;
  type: 'success' | 'failure' | 'neutral';
}

/** Privacy-minimized projection of the one persisted current run. */
export interface CurrentRunProjection {
  status: CurrentRunStatus;
  startedAt: string | null;
  lastActivityAt: string | null;
  stepCount: number;
  currentScene: CurrentRunScene | null;
  outcome: CurrentRunOutcome | null;
  score: number | null;
  actionLabel: CurrentRunActionLabel;
}

function safeTimestamp(value: unknown): string | null {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
}

function sceneProjection(scenario: Scenario, nodeId: string | undefined): CurrentRunScene | null {
  if (!nodeId) return null;
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  return { id: nodeId, title: node?.data.title?.trim() || null };
}

function emptyProjection(
  status: CurrentRunStatus,
  actionLabel: CurrentRunActionLabel
): CurrentRunProjection {
  return {
    status,
    startedAt: null,
    lastActivityAt: null,
    stepCount: 0,
    currentScene: null,
    outcome: null,
    score: null,
    actionLabel,
  };
}

/**
 * Read and classify the single local play log without leaking replay internals.
 * RuntimeState, the PlayLog, captured inputs, variables, RNG records, and timers
 * never cross this module's return boundary.
 */
export function readCurrentRun(scenario: Scenario): CurrentRunProjection {
  let read: ReturnType<typeof readLogEntry>;
  try {
    read = readLogEntry(scenario.id);
  } catch {
    return emptyProjection('unreadable', 'Start over');
  }

  const decision = resolveEntry(read, scenario);
  if (decision.kind === 'fresh') return emptyProjection('none', 'Play');
  if (decision.kind === 'refused') return emptyProjection('unreadable', 'Start over');

  const log = decision.log;
  const currentNodeId = log.steps[log.steps.length - 1]?.nodeId ?? log.startNodeId;
  const base = {
    startedAt: safeTimestamp(log.created),
    lastActivityAt: safeTimestamp(log.modified),
    stepCount: log.steps.length,
    currentScene: sceneProjection(scenario, currentNodeId),
  };

  if (decision.kind === 'stale-prompt') {
    return {
      status: 'stale',
      ...base,
      outcome: null,
      score: null,
      actionLabel: 'Resume',
    };
  }

  try {
    const runtime = deriveRuntimeResultSummary(scenario, log);
    if (!runtime.complete) {
      return {
        status: 'in-progress',
        ...base,
        outcome: null,
        score: null,
        actionLabel: 'Resume',
      };
    }

    const status = resolveEndingStatus(runtime.terminalOutcome, scenario.statuses);
    const terminalTitle = scenario.nodes.find((node) => node.id === runtime.terminalNodeId)?.data
      .title;
    const type = status?.semanticType ?? runtime.terminalOutcome?.type ?? 'neutral';
    return {
      status: 'complete',
      ...base,
      outcome: {
        label:
          runtime.matchedOutcome?.ending ||
          status?.name ||
          terminalTitle?.trim() ||
          (type === 'success' ? 'Success' : type === 'failure' ? 'Failure' : 'Complete'),
        type,
      },
      score: runtime.finalScore,
      actionLabel: 'View result',
    };
  } catch {
    return {
      status: 'unreadable',
      ...base,
      outcome: null,
      score: null,
      actionLabel: 'Start over',
    };
  }
}
