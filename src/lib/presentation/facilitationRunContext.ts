import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { scenarioContentFingerprint } from '@/lib/learning/contentFingerprint';
import type { EvaluationDiagnostic } from '@/lib/logic/evaluate';
import {
  inspectSerializedLogStrict,
  rebuildStateFromLog,
  validatePlayLogAgainstScenario,
  type PlayLog,
} from '@/lib/runtime/playLog';
import { buildContext } from '@/lib/runtime/playerRuntime';
import { validateScenario } from '@/lib/validateScenario';
import type { Scenario, VarType } from '@/types/scenario';
import type { FacilitationRunCoordinate } from './facilitationContracts';
import {
  inspectSerializedPresentationRun,
  type PresentationEventLog,
} from './presentationEventLog';
import { samePresentationRunBinding } from './presentationCurrent';
import {
  inspectSerializedFacilitatedPlay,
  inspectSerializedPresentationTimer,
  presentationTimerElapsedMs,
  resolveUsablePresentationRun,
  type PresentationTimerV1,
} from './presenterSession';
import {
  inspectSerializedPresentationModeState,
  isPresentationModeStateValidForPlayLog,
} from './presenterModeState';

export type FacilitationJson =
  | null
  | boolean
  | number
  | string
  | FacilitationJson[]
  | { [key: string]: FacilitationJson };
export type FacilitationValue =
  | { status: 'available'; value: FacilitationJson }
  | { status: 'unavailable'; reason: 'evaluation-failed' | 'non-json-value' };
export interface FacilitationContextVariable {
  id: string;
  label: string | null;
  type: VarType | null;
  result: FacilitationValue;
}
export const FACILITATION_CONTEXT_COMPLETENESS = {
  retainedRoute: 'complete-current-retained-play-log',
  shownHistory: 'complete-durable-recorded-events-not-participant-knowledge',
  setup: 'authored-variables-only-no-universal-setup-fields',
  chronology: 'wall-clock-is-not-fictional-timeline',
  omissions: [
    'undo-discarded-choices-and-inputs-unrecoverable',
    'historic-rendered-prose-not-recorded',
    'participant-knowledge-not-observable',
    'prior-advice-not-included',
    'unrecorded-random-input-and-timer-values-unknown',
    'media-not-interpreted',
    'runtime-mode-envelope-not-included',
  ],
} as const;
export interface FacilitationRunContext {
  format: 'cynario-facilitation-run-context/1';
  v: 1;
  capturedAt: string;
  coordinate: FacilitationRunCoordinate;
  retainedPlayLog: PlayLog;
  storedVariables: FacilitationContextVariable[];
  computed: FacilitationContextVariable[];
  shownHistory: PresentationEventLog;
  timer: { recorded: PresentationTimerV1; elapsedMsAtCapture: number };
  completeness: typeof FACILITATION_CONTEXT_COMPLETENESS;
}

function exact(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}
function timestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}
function same(left: unknown, right: unknown): boolean {
  return canonicalJson(jsonValue(left)) === canonicalJson(jsonValue(right));
}
export function isFacilitationJson(
  value: unknown,
  seen = new Set<object>()
): value is FacilitationJson {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  const valid = Array.isArray(value)
    ? Object.keys(value).length === value.length &&
      value.every((entry) => isFacilitationJson(entry, seen))
    : (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null) &&
      Reflect.ownKeys(value).length === Object.keys(value).length &&
      Object.values(value).every((entry) => isFacilitationJson(entry, seen));
  seen.delete(value);
  return valid;
}
function result(value: unknown, diagnostic?: EvaluationDiagnostic): FacilitationValue {
  if (diagnostic === 'evaluation-failed')
    return { status: 'unavailable', reason: 'evaluation-failed' };
  return isFacilitationJson(value)
    ? { status: 'available', value: structuredClone(value) }
    : { status: 'unavailable', reason: 'non-json-value' };
}
function variables(
  scenario: Scenario,
  log: PlayLog
): Pick<FacilitationRunContext, 'storedVariables' | 'computed'> {
  const state = rebuildStateFromLog(scenario, log);
  const diagnostics = new Map<string, EvaluationDiagnostic>();
  const context = buildContext(scenario, state, (id, status) => diagnostics.set(id, status));
  return {
    storedVariables: Object.entries(state.vars).map(([id, value]) => {
      const authored = scenario.variables?.find((entry) => entry.id === id);
      return {
        id,
        label: authored?.label ?? null,
        type: authored?.type ?? null,
        result: result(value),
      };
    }),
    computed: (scenario.computed ?? []).map(({ id, label, type }) => ({
      id,
      label,
      type,
      result: result(context.vars[id], diagnostics.get(id)),
    })),
  };
}
function validVariable(value: unknown): boolean {
  if (
    !exact(value, ['id', 'label', 'type', 'result']) ||
    typeof value.id !== 'string' ||
    !value.id ||
    (value.label !== null && typeof value.label !== 'string') ||
    (value.type !== null &&
      !['number', 'boolean', 'string', 'enum', 'list'].includes(value.type as string))
  )
    return false;
  const entry = value.result;
  return (
    (exact(entry, ['status', 'value']) &&
      entry.status === 'available' &&
      isFacilitationJson(entry.value)) ||
    (exact(entry, ['status', 'reason']) &&
      entry.status === 'unavailable' &&
      (entry.reason === 'evaluation-failed' || entry.reason === 'non-json-value'))
  );
}

function closedPlayLog(log: PlayLog): boolean {
  if (
    !exact(log, [
      'v',
      'scenarioId',
      'undoModel',
      'seed',
      'startNodeId',
      'steps',
      'created',
      'modified',
      'scenarioModified',
    ])
  )
    return false;
  return log.steps.every((step) => {
    if (
      !exact(step, [
        'nodeId',
        ...(step.choice === undefined ? [] : ['choice']),
        ...(step.payload === undefined ? [] : ['payload']),
      ])
    )
      return false;
    if (!step.payload) return true;
    if (
      !exact(step.payload, [
        'v',
        'records',
        ...(Object.hasOwn(step.payload, 'input') ? ['input'] : []),
      ])
    )
      return false;
    return Object.values(step.payload.records).every((entry) =>
      exact(entry, ['kind', 'value', 'at'])
    );
  });
}

/** Closed transfer shape. With canon available, also verify native route and replayed values. */
export function isFacilitationRunContext(
  value: unknown,
  coordinate: FacilitationRunCoordinate,
  scenario?: Scenario
): value is FacilitationRunContext {
  try {
    if (
      !exact(value, [
        'format',
        'v',
        'capturedAt',
        'coordinate',
        'retainedPlayLog',
        'storedVariables',
        'computed',
        'shownHistory',
        'timer',
        'completeness',
      ]) ||
      value.format !== 'cynario-facilitation-run-context/1' ||
      value.v !== 1 ||
      !timestamp(value.capturedAt) ||
      !same(value.coordinate, coordinate) ||
      !same(value.completeness, FACILITATION_CONTEXT_COMPLETENESS) ||
      !Array.isArray(value.storedVariables) ||
      !value.storedVariables.every(validVariable) ||
      !Array.isArray(value.computed) ||
      !value.computed.every(validVariable) ||
      !isFacilitationJson(value.retainedPlayLog) ||
      !exact(value.timer, ['recorded', 'elapsedMsAtCapture'])
    )
      return false;
    for (const entries of [value.storedVariables, value.computed]) {
      if (new Set(entries.map((entry) => entry.id)).size !== entries.length) return false;
    }
    const play = inspectSerializedLogStrict(JSON.stringify(value.retainedPlayLog));
    const shown = inspectSerializedPresentationRun(JSON.stringify(value.shownHistory));
    const timer = inspectSerializedPresentationTimer(JSON.stringify(value.timer.recorded));
    if (
      play.status !== 'ok' ||
      !closedPlayLog(play.log) ||
      shown.status !== 'ok' ||
      timer.status !== 'ok'
    )
      return false;
    if (
      play.log.scenarioId !== coordinate.binding.scenarioId ||
      play.log.scenarioModified !== coordinate.binding.scenarioModified ||
      play.log.steps.at(-1)?.choice !== undefined ||
      play.log.steps.at(-1)?.nodeId !== coordinate.sceneId ||
      shown.log.format !== 'cynario-presentation-events/3' ||
      !samePresentationRunBinding(shown.log.binding, coordinate.binding) ||
      shown.log.run.id !== coordinate.runId ||
      shown.log.run.revision !== coordinate.eventRevision ||
      shown.log.incomplete !== null ||
      (shown.log.events.at(-1)?.seq ?? 0) !== coordinate.eventCursor ||
      shown.log.events.length !== coordinate.eventCursor ||
      timer.value.scenarioId !== coordinate.binding.scenarioId ||
      timer.value.runId !== coordinate.runId ||
      timer.value.revision !== coordinate.timerRevision ||
      value.timer.elapsedMsAtCapture !== presentationTimerElapsedMs(timer.value, value.capturedAt)
    )
      return false;
    if (
      scenario &&
      (!validateScenario(scenario).ok ||
        !validatePlayLogAgainstScenario(scenario, play.log) ||
        !same(variables(scenario, play.log), {
          storedVariables: value.storedVariables,
          computed: value.computed,
        }))
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

export type FacilitationRunContextResult =
  | { status: 'ok'; context: FacilitationRunContext }
  | { status: 'not-ready' | 'unavailable' };

/** Reads only the selected durable facilitated run. Never consults ordinary saved play. */
export async function captureFacilitationRunContext(input: {
  scenario: Scenario;
  coordinate: FacilitationRunCoordinate;
  capturedAt: string;
  resolveRun?: typeof resolveUsablePresentationRun;
}): Promise<FacilitationRunContextResult> {
  try {
    const scenario = structuredClone(input.scenario);
    const coordinate = structuredClone(input.coordinate);
    const capturedAt = input.capturedAt;
    if (!timestamp(capturedAt) || !validateScenario(scenario).ok) return { status: 'not-ready' };
    const resolved = await (input.resolveRun ?? resolveUsablePresentationRun)(scenario);
    if (resolved.status !== 'usable')
      return { status: resolved.status === 'unavailable' ? 'unavailable' : 'not-ready' };
    const run = structuredClone(resolved);
    const log = run.facilitatedPlay.playLog;
    if (
      !log ||
      inspectSerializedFacilitatedPlay(JSON.stringify(run.facilitatedPlay)).status !== 'ok' ||
      inspectSerializedPresentationModeState(JSON.stringify(run.modeState)).status !== 'ok' ||
      !isPresentationModeStateValidForPlayLog(
        scenario,
        coordinate.binding,
        run.modeState.state,
        log
      ) ||
      !samePresentationRunBinding(run.binding, coordinate.binding) ||
      !samePresentationRunBinding(run.pointer.binding, coordinate.binding) ||
      !samePresentationRunBinding(run.facilitatedPlay.binding, coordinate.binding) ||
      run.pointer.runId !== coordinate.runId ||
      run.facilitatedPlay.runId !== coordinate.runId ||
      run.facilitatedPlay.revision !== coordinate.playRevision ||
      run.modeState.revision !== coordinate.modeStateRevision ||
      run.modeState.runId !== coordinate.runId ||
      !samePresentationRunBinding(run.modeState.binding, coordinate.binding) ||
      (await scenarioContentFingerprint(scenario)) !== coordinate.binding.contentFingerprint
    )
      return { status: 'not-ready' };
    const context: FacilitationRunContext = {
      format: 'cynario-facilitation-run-context/1',
      v: 1,
      capturedAt,
      coordinate,
      retainedPlayLog: log,
      ...variables(scenario, log),
      shownHistory: run.eventLog,
      timer: {
        recorded: run.timer,
        elapsedMsAtCapture: presentationTimerElapsedMs(run.timer, capturedAt),
      },
      completeness: structuredClone(FACILITATION_CONTEXT_COMPLETENESS),
    };
    return isFacilitationRunContext(context, coordinate, scenario)
      ? { status: 'ok', context }
      : { status: 'not-ready' };
  } catch {
    return { status: 'not-ready' };
  }
}
