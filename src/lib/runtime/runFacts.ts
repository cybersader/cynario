/**
 * Labelled facts about one played run, derived only from the saved PlayLog and the matching
 * Scenario: the value each variable held before and after every step, what was typed, picked or
 * rolled at each step (with the author's labels), the final variables and the outcome.
 *
 * Every value is replayed through the shipped runtime with the log's recorded values (never
 * re-rolled), the same way `rebuildStateFromLog` does, so the facts agree with what the Player and
 * Presenter showed. Values that are not plain JSON are reported as `null` with a reason, never
 * stringified.
 */
import { getNodeOutputs, type Output, type Scenario, type VarType } from '@/types/scenario';
import { outcomePresentation } from '@/lib/outcomePresentation';
import type { RecordKind } from '@/lib/logic/types';
import {
  chooseOutput,
  enterNode,
  initState,
  type RecordHooks,
  type RuntimeState,
} from './playerRuntime';
import type { LoggedStep, PlayLog, StepPayload } from './playLog';
import { summarizeRuntimeResult } from './resultSummary';

export type RunJson = null | boolean | number | string | RunJson[] | { [key: string]: RunJson };

/** A value as exported: plain JSON, or null with the reason it could not be shown. */
export type RunValue =
  | { readonly ok: true; readonly value: RunJson }
  | { readonly ok: false; readonly reason: 'not-json' };

export type RunAnswerKind = 'typed' | 'picked' | 'roll' | 'timer' | 'captured';

export interface RunAnswer {
  /** Record key in the saved PlayLog (the variable id, or the roll id). */
  readonly id: string;
  /** Author's label: the variable label, else the option label, else the id. */
  readonly label: string;
  /** Declared variable the value was written into, when there is one. */
  readonly variable: string | null;
  readonly kind: RunAnswerKind;
  readonly value: RunValue;
}

export interface RunVariableChange {
  readonly id: string;
  readonly label: string | null;
  readonly type: VarType | null;
  readonly before: RunValue;
  readonly after: RunValue;
}

export interface RunVariable {
  readonly id: string;
  readonly label: string | null;
  readonly type: VarType | null;
  readonly description: string | null;
  readonly initial: RunValue;
  readonly final: RunValue;
  readonly changed: boolean;
}

export interface RunStepFacts {
  readonly nodeId: string;
  /** Runtime state just after entering this step (what the Scene rendered against). */
  readonly entered: RuntimeState;
  readonly choice: string | null;
  readonly answers: readonly RunAnswer[];
  readonly changes: readonly RunVariableChange[];
}

export interface RunOutcome {
  /** True only when the saved route ends on a Scene with no way forward. */
  readonly reached: boolean;
  readonly endingSceneId: string | null;
  /** The words the room saw: the matched outcome rule's ending, else "Scenario complete". */
  readonly label: string | null;
  /** Status name, for example "Successful outcome" or an authored status. */
  readonly status: string | null;
  readonly statusType: 'success' | 'failure' | 'neutral' | 'unspecified' | null;
  readonly score: number | null;
  readonly scoreBand: string | null;
  readonly feedback: string | null;
}

export interface RunFacts {
  readonly steps: readonly RunStepFacts[];
  readonly variables: readonly RunVariable[];
  readonly outcome: RunOutcome;
}

function isJson(value: unknown, seen = new Set<object>()): value is RunJson {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  const ok = Array.isArray(value)
    ? value.every((entry) => isJson(entry, seen))
    : (Object.getPrototypeOf(value) === Object.prototype ||
        Object.getPrototypeOf(value) === null) &&
      Object.values(value).every((entry) => isJson(entry, seen));
  seen.delete(value);
  return ok;
}

export function runValue(value: unknown): RunValue {
  if (value === undefined) return { ok: true, value: null };
  return isJson(value)
    ? { ok: true, value: JSON.parse(JSON.stringify(value)) as RunJson }
    : { ok: false, reason: 'not-json' };
}

function same(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

function replayHooks(payload?: StepPayload): RecordHooks {
  const recorded: Record<string, unknown> = Object.create(null);
  if (payload)
    for (const [key, entry] of Object.entries(payload.records)) recorded[key] = entry.value;
  return { recorded };
}

function findOutput(scenario: Scenario, nodeId: string, outputId: string): Output {
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  return (
    (node ? getNodeOutputs(node).find((output) => output.id === outputId) : undefined) ?? {
      id: outputId,
    }
  );
}

/** The variable a roll with this record id writes into, searched in this Scene's logic and edges. */
function rollTarget(scenario: Scenario, nodeId: string, key: string): string | null {
  const roots: unknown[] = [scenario.nodes.find((node) => node.id === nodeId)?.data.logic];
  for (const edge of scenario.edges) if (edge.source === nodeId) roots.push(edge.data?.logic);
  let found: string | null = null;
  const walk = (value: unknown, depth: number): void => {
    if (found || depth > 32 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (
      record.type === 'roll' &&
      typeof record.var === 'string' &&
      (record.id ?? record.var) === key
    ) {
      found = record.var;
      return;
    }
    for (const entry of Object.values(record)) walk(entry, depth + 1);
  };
  for (const root of roots) walk(root, 0);
  return found;
}

const PICKED = new Set(['enum', 'multi', 'boolean']);

function answerKind(kind: RecordKind, output: Output | null): RunAnswerKind {
  if (kind === 'roll') return 'roll';
  if (kind === 'timer') return 'timer';
  if (!output?.type) return 'captured';
  return PICKED.has(output.type) ? 'picked' : 'typed';
}

/** Labelled answers recorded at one step: typed, picked, rolled or timed values. */
export function stepAnswers(scenario: Scenario, step: LoggedStep): RunAnswer[] {
  const payload = step.payload;
  if (!payload) return [];
  const output = step.choice ? findOutput(scenario, step.nodeId, step.choice) : null;
  const declared = (id: string) => scenario.variables?.find((variable) => variable.id === id);
  const answers: RunAnswer[] = Object.entries(payload.records).map(([key, entry]) => {
    const variableId =
      entry.kind === 'roll' ? (rollTarget(scenario, step.nodeId, key) ?? key) : key;
    const variable = declared(variableId);
    return {
      id: key,
      label: variable?.label || output?.label || key,
      variable: variable ? variable.id : null,
      kind: answerKind(entry.kind, output),
      value: runValue(entry.value),
    };
  });
  // A raw submit that no capture recorded (for example an input with no declared variable) is
  // still something the participant typed: report it under the option label.
  const captured = answers.some((answer) => answer.kind !== 'roll' && answer.kind !== 'timer');
  if (payload.input !== undefined && !captured)
    answers.push({
      id: 'input',
      label: output?.label || 'Answer',
      variable: null,
      kind: output?.type && PICKED.has(output.type) ? 'picked' : 'typed',
      value: runValue(payload.input),
    });
  return answers;
}

function changes(
  scenario: Scenario,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): RunVariableChange[] {
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return ids.flatMap((id) => {
    if (same(before[id], after[id])) return [];
    const declared = scenario.variables?.find((variable) => variable.id === id);
    return [
      {
        id,
        label: declared?.label ?? null,
        type: declared?.type ?? null,
        before: runValue(before[id]),
        after: runValue(after[id]),
      },
    ];
  });
}

/**
 * Replay the saved log and report, for each step, what was recorded and which variables changed
 * between entering the Scene and leaving it. Returns null when the log does not replay.
 */
export function deriveRunFacts(scenario: Scenario, log: PlayLog): RunFacts | null {
  try {
    const initial = initState(scenario);
    let state: RuntimeState = initial;
    const steps: RunStepFacts[] = log.steps.map((step) => {
      const before = state.vars;
      const hooks = replayHooks(step.payload);
      state = enterNode(scenario, state, step.nodeId, hooks);
      const entered = state;
      if (step.choice !== undefined) {
        const output = findOutput(scenario, step.nodeId, step.choice);
        state = chooseOutput(
          scenario,
          state,
          step.nodeId,
          output,
          step.payload?.input,
          hooks
        ).state;
      }
      return {
        nodeId: step.nodeId,
        entered,
        choice: step.choice ?? null,
        answers: stepAnswers(scenario, step),
        changes: changes(scenario, before, state.vars),
      };
    });
    const variables: RunVariable[] = (scenario.variables ?? []).map((variable) => ({
      id: variable.id,
      label: variable.label || null,
      type: variable.type,
      description: variable.description?.trim() ? variable.description : null,
      initial: runValue(initial.vars[variable.id]),
      final: runValue(state.vars[variable.id]),
      changed: !same(initial.vars[variable.id], state.vars[variable.id]),
    }));
    const lastNode = log.steps.at(-1)?.nodeId ?? log.startNodeId;
    const summary = summarizeRuntimeResult(scenario, state, lastNode);
    let outcome: RunOutcome = {
      reached: false,
      endingSceneId: null,
      label: null,
      status: null,
      statusType: null,
      score: null,
      scoreBand: null,
      feedback: null,
    };
    if (summary.complete) {
      const shown = outcomePresentation({
        matchedOutcome: summary.matchedOutcome,
        terminalOutcome: summary.terminalOutcome,
        statuses: scenario.statuses,
        finalScore: summary.finalScore,
      });
      outcome = {
        reached: true,
        endingSceneId: lastNode,
        label: shown.heading,
        status: shown.label,
        statusType: shown.type,
        score: shown.score,
        scoreBand: shown.scoreBand,
        feedback: shown.feedback,
      };
    }
    return { steps, variables, outcome };
  } catch {
    return null;
  }
}

/** Readable form of a value for a report or a spreadsheet cell. */
export function runValueText(value: RunValue): string {
  if (!value.ok) return 'Not shown (not a plain value)';
  const inner = value.value;
  if (inner === null) return 'None';
  if (typeof inner === 'boolean') return inner ? 'Yes' : 'No';
  if (typeof inner === 'number' || typeof inner === 'string') return String(inner);
  if (Array.isArray(inner) && inner.every((entry) => typeof entry !== 'object' || entry === null))
    return inner.map((entry) => (entry === null ? 'None' : String(entry))).join(', ');
  return JSON.stringify(inner);
}

const TYPE_LABELS: Readonly<Record<VarType, string>> = {
  number: 'Number',
  boolean: 'Yes or no',
  string: 'Text',
  enum: 'One of a list',
  list: 'List',
};
export function runVariableTypeText(type: VarType | null): string {
  return type ? TYPE_LABELS[type] : 'Not declared';
}
