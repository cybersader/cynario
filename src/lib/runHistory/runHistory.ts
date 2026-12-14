/**
 * One run history for a Scenario on this device: presented runs (the presentation event log index)
 * and solo Player runs, newest first, each with its outcome when the saved route can be read.
 */
import type { Scenario } from '@/types/scenario';
import { deriveRunFacts, type RunOutcome } from '@/lib/runtime/runFacts';
import type { PlayLog } from '@/lib/runtime/playLog';
import {
  clearPresentationRun,
  listPresentationRuns,
} from '@/lib/presentation/presentationEventLog';
import {
  facilitatedPlayStorageKey,
  inspectSerializedFacilitatedPlay,
  presentationTimerStorageKey,
} from '@/lib/presentation/presenterSession';
import { clearPresentationModeState } from '@/lib/presentation/presenterModeState';
import { facilitationAiLineageStorageKey } from '@/lib/presentation/facilitationLineage';
import { readPresentationRunSelection } from '@/lib/presentation/presentationCurrent';
import { endAndRemoveCurrentPresentation } from '@/lib/presentation/presentationRunLifecycle';
import { withPresentationScenarioLock } from '@/lib/presentation/presentationScenarioLock';
import { deleteRunDetails } from '@/lib/runExport/runDetails';
import { deleteSoloRun, listSoloRuns } from './soloRuns';

export interface RunHistoryEntry {
  readonly kind: 'presented' | 'solo';
  readonly runId: string;
  readonly startedAt: string;
  readonly durationSeconds: number | null;
  /** Null when the saved route cannot be read against this Scenario. */
  readonly outcome: RunOutcome | null;
  readonly steps: number;
  /** Title of the Scene the run stopped on, when it did not reach an ending. */
  readonly stoppedAt: string | null;
  readonly current: boolean;
  readonly href: string;
}

function seconds(from: string, to: string | null | undefined): number | null {
  if (!to) return null;
  const ms = Date.parse(to) - Date.parse(from);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : null;
}

function readPlay(
  scenarioId: string,
  runId: string
): { log: PlayLog | null; updatedAt: string | null } {
  try {
    const raw = localStorage.getItem(facilitatedPlayStorageKey(scenarioId, runId));
    if (!raw) return { log: null, updatedAt: null };
    const inspected = inspectSerializedFacilitatedPlay(raw);
    return inspected.status === 'ok'
      ? { log: inspected.value.playLog, updatedAt: inspected.value.updatedAt }
      : { log: null, updatedAt: null };
  } catch {
    return { log: null, updatedAt: null };
  }
}
const later = (a: string, b: string | null) => (b && Date.parse(b) > Date.parse(a) ? b : a);

function summarize(scenario: Scenario | null, log: PlayLog | null) {
  const facts = scenario && log ? deriveRunFacts(scenario, log) : null;
  const last = log?.steps.at(-1)?.nodeId;
  return {
    outcome: facts?.outcome ?? null,
    steps: log?.steps.length ?? 0,
    stoppedAt:
      facts && !facts.outcome.reached && last
        ? (scenario?.nodes.find((node) => node.id === last)?.data.title ?? null)
        : null,
  };
}

const reviewHref = (params: Record<string, string>) =>
  `/scenarios/review?${new URLSearchParams(params)}`;

export function listRunHistory(scenarioId: string, scenario: Scenario | null): RunHistoryEntry[] {
  const entries: RunHistoryEntry[] = [];
  const selection = readPresentationRunSelection(scenarioId);
  const currentId = selection.status === 'ok' ? selection.selection.runId : null;
  const presented = listPresentationRuns(scenarioId);
  if (presented.status === 'ok') {
    for (const entry of presented.runs) {
      if (entry.status !== 'ok') continue;
      const run = entry.summary;
      if (!run.eventCount) continue;
      const current = run.runId === currentId;
      // The same end as the report: the later of the last event and the last saved step.
      const play = readPlay(scenarioId, run.runId);
      entries.push({
        kind: 'presented',
        runId: run.runId,
        startedAt: run.createdAt,
        durationSeconds: seconds(run.createdAt, later(run.updatedAt, play.updatedAt)),
        ...summarize(scenario, play.log),
        current,
        href: reviewHref({ id: scenarioId, [current ? 'expectedrun' : 'run']: run.runId }),
      });
    }
  }
  for (const run of listSoloRuns(scenarioId)) {
    entries.push({
      kind: 'solo',
      runId: run.runId,
      startedAt: run.startedAt,
      durationSeconds: seconds(run.startedAt, run.playLog.modified),
      ...summarize(scenario, run.playLog),
      current: false,
      href: reviewHref({ id: scenarioId, solo: run.runId }),
    });
  }
  return entries.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

/**
 * Delete one run from this device. A presented run that is still the current presentation goes
 * through the same End and remove path as Scenario Home; any other presented run loses its event
 * log, saved play, Mode state, timer and preparation records. Typed details go with it.
 */
export async function deleteRun(
  scenarioId: string,
  entry: Pick<RunHistoryEntry, 'kind' | 'runId'>
): Promise<boolean> {
  if (entry.kind === 'solo') {
    deleteSoloRun(scenarioId, entry.runId);
    return true;
  }
  const selection = readPresentationRunSelection(scenarioId);
  if (selection.status === 'ok' && selection.selection.runId === entry.runId) {
    const removed = await endAndRemoveCurrentPresentation(selection.selection);
    if (removed.status === 'removed') deleteRunDetails(scenarioId, entry.runId);
    return removed.status === 'removed';
  }
  const locked = await withPresentationScenarioLock(scenarioId, () => {
    for (const key of [
      facilitatedPlayStorageKey(scenarioId, entry.runId),
      presentationTimerStorageKey(scenarioId, entry.runId),
      facilitationAiLineageStorageKey(scenarioId, entry.runId),
    ])
      localStorage.removeItem(key);
    clearPresentationModeState(scenarioId, entry.runId);
    const cleared = clearPresentationRun(scenarioId, entry.runId);
    return cleared.status === 'cleared' || cleared.status === 'none';
  });
  const ok = locked.status === 'ok' && locked.value === true;
  if (ok) deleteRunDetails(scenarioId, entry.runId);
  return ok;
}
