/**
 * Persisted playthrough LOG — the load-bearing foundation where the LOG is the
 * SOURCE OF TRUTH for runtime state.
 *
 * The model (see knowledge-base/01-working/dd-2026-06-27-effects-logic-block-system-plan.md §3.6):
 * state is NOT stored separately — it is RECONSTRUCTED from an append-only,
 * ordered list of `LoggedStep`s by replaying every effect through the existing
 * sandboxed evaluator/runtime. Non-deterministic values (an RNG `roll`, a
 * `capture`d input, a future timer read) are computed ONCE on live play and
 * written into that step's payload; replay re-reads the recorded value and
 * NEVER recomputes (record-once). That is what makes reconstruction bit-for-bit
 * deterministic.
 *
 * Locked owner decisions implemented here:
 *  #1 Log storage = LOCAL: persisted to localStorage; never baked into .cynario.
 *  #2 Undo model = per-SCENARIO setting (`settings.undoModel`). `linear`
 *     (truncate the tail) is implemented; the structure is `tree`-capable.
 *  #3 RNG/timer = record-once: values come from a controlled, SEEDED rng on
 *     live play and are stored; the replay path holds no rng at all.
 *
 * This is additive — it drives the SHIPPED runtime (`enterNode`/`chooseOutput`)
 * rather than reimplementing it.
 */
import type { LogicRule, Scenario, Output, UndoModel } from '../../types/scenario';
import {
  getChoice,
  getEdgeRules,
  getEnterRules,
  getExitRules,
  getNodeOutputs,
  getStartNode,
} from '../../types/scenario';
import { canonicalJson, jsonValue } from '../canonicalJson';
import { applyActions, safeEvaluate, truthy } from '../logic/evaluate';
import { captureValueFor } from '../logic/formCapture';
import { FORBIDDEN_KEYS, RESERVED_PREFIX, type Action, type RecordKind } from '../logic/types';
import { safeSetItem } from '../safeStorage';
import {
  type RuntimeState,
  type RecordHooks,
  buildContext,
  initState,
  enterNode,
  chooseOutput,
} from './playerRuntime';

/** Bumped when the persisted log / payload shape changes. Stamped on both. */
export const PLAY_LOG_VERSION = 1;

/** Whether a value was recorded entering a node, or leaving it (undo granularity). */
export type RecordPhase = 'enter' | 'exit';

/** One recorded once-value. The VALUE is stored, not the call that produced it. */
export interface RecordedValue {
  kind: RecordKind; // 'capture' | 'roll' | 'timer'
  value: unknown;
  at: RecordPhase; // 'enter' (onEnter) vs 'exit' (onChoice/onExit/submit)
}

/**
 * A step's recorded values, keyed by effect/capture id (one record set per
 * step), plus the raw submit/event value and a version stamp.
 */
export interface StepPayload {
  v: number; // === PLAY_LOG_VERSION
  records: Record<string, RecordedValue>; // keyed by effect/capture id
  /** Raw event/submit value for the step (player input/RNG/timer source). */
  input?: unknown;
}

/**
 * One logged step: the node visited and, once the step is CLOSED, the choice
 * taken leaving it. The final step is OPEN (no `choice`) — it is the player's
 * current position. `payload` is omitted when nothing was recorded.
 */
export interface LoggedStep {
  nodeId: string;
  choice?: string;
  payload?: StepPayload;
  /**
   * When this step was entered (ISO 8601 UTC). Optional and additive: only solo
   * Player runs that opt in (`startSession({ stampTimes: true })`) write it, and
   * later steps are stamped only when the first one is, so presented, package and
   * test logs keep their exact shape. Replay never reads it; older logs have none.
   */
  at?: string;
}

/** The persisted, append-only playthrough log. */
export interface PlayLog {
  v: number; // === PLAY_LOG_VERSION
  scenarioId: string;
  undoModel: UndoModel;
  /** Session seed for the controlled rng; replay never reads it (record-once). */
  seed: number;
  startNodeId: string;
  steps: LoggedStep[]; // append-only, ordered
  created: string;
  modified: string;
  /**
   * The scenario's `meta.modified` at the moment this log was recorded (or
   * last re-stamped). Replay assumes scenario IMMUTABILITY, but authors edit
   * scenarios — a mismatch means the saved playthrough may desync on replay,
   * so the player surfaces a restart-or-continue choice instead of silently
   * resuming (see `isLogStale`/`restampLog`). Optional: logs recorded before
   * this field existed read as stale (fail toward asking, not toward desync).
   */
  scenarioModified?: string;
}

/** A live driving handle: the log + the reconstructed state + current node. */
export interface PlayLogSession {
  scenarioId: string;
  log: PlayLog;
  state: RuntimeState;
  nodeId: string;
}

// ============================================================
// Controlled, seeded RNG (record-once). No Math.random / Date.now on replay.
// ============================================================

/** mulberry32 — a small, fast, deterministic PRNG seeded by a 32-bit int. */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** rng seeded from `seed`, fast-forwarded past `n` prior draws. Deterministic. */
function advancedRng(seed: number, n: number): () => number {
  const rng = makeRng(seed);
  for (let i = 0; i < n; i++) rng();
  return rng;
}

/** Number of `roll` draws already recorded across the log (rng stream position). */
function countRolls(log: PlayLog): number {
  let n = 0;
  for (const step of log.steps) {
    if (!step.payload) continue;
    for (const r of Object.values(step.payload.records)) if (r.kind === 'roll') n++;
  }
  return n;
}

// ============================================================
// Payload helpers
// ============================================================

function emptyPayload(): StepPayload {
  return { v: PLAY_LOG_VERSION, records: {} };
}

/** Drop an empty payload so logs stay clean and round-trip identically. */
function cleanStep(step: LoggedStep): void {
  const p = step.payload;
  if (p && Object.keys(p.records).length === 0 && p.input === undefined) {
    step.payload = undefined;
  }
}

/** The recorded values of a step as a flat id→value map (for replay re-read). */
function recordsToMap(payload?: StepPayload): Record<string, unknown> {
  // Null prototype: a traveled log can key a record '__proto__' — recorded
  // data must never reach a prototype setter (contract §6: hostile at sink).
  const map: Record<string, unknown> = Object.create(null);
  if (payload) for (const [k, r] of Object.entries(payload.records)) map[k] = r.value;
  return map;
}

/** Build the record-once hooks that stamp into a given step at a given phase. */
function recordHooks(step: LoggedStep, at: RecordPhase, rng: () => number): RecordHooks {
  return {
    rng,
    onRecord: (id, value, kind) => {
      if (!step.payload) step.payload = emptyPayload();
      step.payload.records[id] = { kind, value, at };
    },
  };
}

/** Replay hooks for a step: re-read recorded values, no rng in reach. */
function replayHooks(payload?: StepPayload): RecordHooks {
  return { recorded: recordsToMap(payload) };
}

/** Resolve the Output a recorded choice referred to (fabricate a bare one if gone). */
function findOutput(scenario: Scenario, nodeId: string, outputId: string): Output {
  const node = scenario.nodes.find((n) => n.id === nodeId);
  const found = node ? getNodeOutputs(node).find((o) => o.id === outputId) : undefined;
  return found ?? { id: outputId };
}

interface ExpectedRecordedEvidence {
  kind: Extract<RecordKind, 'capture' | 'roll'>;
  at: RecordPhase;
  captureValue?: unknown;
  rollMin?: number;
  rollMax?: number;
}

interface RecordedEvidenceCollector {
  valid: boolean;
  expected: Map<string, ExpectedRecordedEvidence>;
}

function evaluatorNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : 0;
}

function sameRecordedValue(left: unknown, right: unknown): boolean {
  try {
    return canonicalJson(jsonValue(left)) === canonicalJson(jsonValue(right));
  } catch {
    return false;
  }
}

function validActionTarget(action: Action): boolean {
  return (
    typeof action.var === 'string' &&
    action.var.length > 0 &&
    !FORBIDDEN_KEYS.has(action.var) &&
    !action.var.startsWith(RESERVED_PREFIX)
  );
}

function registerExpectedEvidence(
  collector: RecordedEvidenceCollector,
  key: string,
  evidence: ExpectedRecordedEvidence
): void {
  if (collector.expected.has(key)) {
    collector.valid = false;
    return;
  }
  collector.expected.set(key, evidence);
}

function replayRulesForEvidence(
  scenario: Scenario,
  rules: LogicRule[],
  vars: Record<string, unknown>,
  path: RuntimeState['path'],
  eventValue: unknown,
  records: Record<string, RecordedValue>,
  phase: RecordPhase,
  collector: RecordedEvidenceCollector
): Record<string, unknown> {
  let next = vars;
  const recorded = recordsToMap({ v: PLAY_LOG_VERSION, records });
  for (const rule of rules) {
    if (
      rule.if !== undefined &&
      !truthy(safeEvaluate(rule.if, buildContext(scenario, { vars: next, path }), false))
    ) {
      continue;
    }

    const context = buildContext(scenario, { vars: next, path });
    const actions = rule.do ?? [];
    let actionVars = context.vars;
    for (const action of actions) {
      const actionContext = { vars: actionVars, eventValue, recorded };
      if (validActionTarget(action)) {
        const captureValue =
          action.type === 'capture' ? captureValueFor(eventValue, action.var) : undefined;
        if (action.type === 'capture' && captureValue !== undefined) {
          registerExpectedEvidence(collector, action.var, {
            kind: 'capture',
            at: phase,
            captureValue,
          });
        } else if (action.type === 'roll') {
          const key = action.id ?? action.var;
          const minimum =
            action.min === undefined
              ? 1
              : Math.floor(evaluatorNumber(safeEvaluate(action.min, actionContext)));
          const maximum = Math.max(
            minimum,
            action.max === undefined
              ? 6
              : Math.floor(evaluatorNumber(safeEvaluate(action.max, actionContext)))
          );
          registerExpectedEvidence(collector, key, {
            kind: 'roll',
            at: phase,
            rollMin: minimum,
            rollMax: maximum,
          });
        }
      }
      actionVars = applyActions([action], actionContext);
    }

    const persisted = { ...next };
    for (const action of actions) {
      const key = (action as { var?: unknown }).var;
      if (typeof key === 'string') persisted[key] = actionVars[key];
    }
    next = persisted;
  }
  return next;
}

function validateCollectedEvidence(
  records: Record<string, RecordedValue>,
  collector: RecordedEvidenceCollector
): boolean {
  if (!collector.valid || collector.expected.size !== Object.keys(records).length) return false;
  for (const [key, expected] of collector.expected) {
    const actual = records[key];
    if (!actual || actual.kind !== expected.kind || actual.at !== expected.at) return false;
    if (expected.kind === 'capture') {
      if (!sameRecordedValue(actual.value, expected.captureValue)) return false;
      continue;
    }
    if (
      typeof actual.value !== 'number' ||
      !Number.isInteger(actual.value) ||
      expected.rollMin === undefined ||
      expected.rollMax === undefined ||
      actual.value < expected.rollMin ||
      actual.value > expected.rollMax
    ) {
      return false;
    }
  }
  return true;
}

function validateClosedStepEvidence(
  scenario: Scenario,
  stateBeforeEnter: RuntimeState,
  nodeId: string,
  choiceId: string,
  step: LoggedStep
): boolean {
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return false;
  const records = step.payload?.records ?? {};
  const collector: RecordedEvidenceCollector = { valid: true, expected: new Map() };
  const enteredPath = [...stateBeforeEnter.path, { nodeId }];
  let vars = replayRulesForEvidence(
    scenario,
    getEnterRules(node.data.logic),
    stateBeforeEnter.vars,
    enteredPath,
    undefined,
    records,
    'enter',
    collector
  );
  const exitPath = enteredPath.map((pathStep, index) =>
    index === enteredPath.length - 1
      ? {
          ...pathStep,
          choice: choiceId,
          ...(step.payload?.input !== undefined ? { payload: step.payload.input } : {}),
        }
      : pathStep
  );
  const handleEdge = getChoice(scenario, nodeId, choiceId).edge;
  vars = replayRulesForEvidence(
    scenario,
    getEdgeRules(handleEdge?.data?.logic),
    vars,
    exitPath,
    step.payload?.input,
    records,
    'exit',
    collector
  );
  replayRulesForEvidence(
    scenario,
    getExitRules(node.data.logic),
    vars,
    exitPath,
    step.payload?.input,
    records,
    'exit',
    collector
  );

  return validateCollectedEvidence(records, collector);
}

function validateOpenStepEvidence(
  scenario: Scenario,
  stateBeforeEnter: RuntimeState,
  nodeId: string,
  step: LoggedStep
): boolean {
  if (step.payload?.input !== undefined) return false;
  const node = scenario.nodes.find((candidate) => candidate.id === nodeId);
  if (!node) return false;
  const records = step.payload?.records ?? {};
  const collector: RecordedEvidenceCollector = { valid: true, expected: new Map() };
  const enteredPath = [...stateBeforeEnter.path, { nodeId }];
  replayRulesForEvidence(
    scenario,
    getEnterRules(node.data.logic),
    stateBeforeEnter.vars,
    enteredPath,
    undefined,
    records,
    'enter',
    collector
  );
  return validateCollectedEvidence(records, collector);
}

/**
 * Strict package-resume graph validation. Normal local stale-log recovery remains
 * permissive, but a portable LMS envelope must describe a route the packaged
 * Scenario can actually execute: every closed step names a declared Output and
 * the next logged node is exactly the target selected by that Output.
 */
export function validatePlayLogAgainstScenario(scenario: Scenario, log: PlayLog): boolean {
  if (log.steps[0]?.nodeId !== log.startNodeId) return false;

  let state = initState(scenario);
  for (let index = 0; index < log.steps.length; index += 1) {
    const step = log.steps[index];
    const node = scenario.nodes.find((candidate) => candidate.id === step.nodeId);
    if (!node) return false;

    const hooks = replayHooks(step.payload);
    const stateBeforeEnter = state;
    state = enterNode(scenario, state, step.nodeId, hooks);
    if (step.choice === undefined) {
      return (
        index === log.steps.length - 1 &&
        validateOpenStepEvidence(scenario, stateBeforeEnter, step.nodeId, step)
      );
    }

    const outputs = getNodeOutputs(node);
    const declaredOutput = outputs.find((candidate) => candidate.id === step.choice);
    const syntheticContinue = !declaredOutput && step.choice === 'continue' && outputs.length === 0;
    const output = declaredOutput ?? (syntheticContinue ? { id: 'continue' } : null);
    if (
      !output ||
      !validateClosedStepEvidence(scenario, stateBeforeEnter, step.nodeId, step.choice, step)
    ) {
      return false;
    }
    const result = chooseOutput(scenario, state, step.nodeId, output, step.payload?.input, hooks);
    const next = log.steps[index + 1];
    if (!result.targetId || !next || next.nodeId !== result.targetId) return false;
    state = result.state;
  }

  return false;
}

// ============================================================
// State reconstruction — the log-as-source-of-truth mechanic
// ============================================================

/**
 * Deterministically reconstruct full RuntimeState (vars + path, with implicit
 * `_visits`/`_path` derived downstream) by replaying every step through the
 * SHIPPED runtime, RE-READING each step's recorded values (never re-rolling,
 * never re-prompting). Routing is taken from the log (the recorded next node),
 * not recomputed — the log is the source of truth.
 *
 * Determinism guarantee: replay passes `recorded` (so `roll`/`capture` read the
 * stored value) and passes NO `rng`, so a roll with a recorded value re-reads
 * it and a roll without one is a no-op — there is no path to an uncontrolled
 * source. Same log ⇒ same vars and same path, bit-for-bit.
 */
export function rebuildStateFromLog(scenario: Scenario, log: PlayLog): RuntimeState {
  let state = initState(scenario);
  for (const step of log.steps) {
    const hooks = replayHooks(step.payload);
    // enter the node — onEnter `roll`s re-read their recorded value
    state = enterNode(scenario, state, step.nodeId, hooks);
    if (step.choice !== undefined) {
      const out = findOutput(scenario, step.nodeId, step.choice);
      // eventValue = the recorded raw submit; capture also re-reads via `recorded`
      const res = chooseOutput(scenario, state, step.nodeId, out, step.payload?.input, hooks);
      state = res.state;
    }
  }
  return state;
}

/**
 * Resume a persisted playthrough as a live driving handle: rebuild full state
 * from the saved log (the source of truth) and restore the current-node pointer
 * from the log's last (open) step. No re-roll, no re-prompt — replay re-reads
 * every recorded value. Used by the player on mount when a valid saved log
 * exists for the scenario, so a reload continues exactly where it left off.
 */
export function resumeSession(scenario: Scenario, log: PlayLog): PlayLogSession {
  const state = rebuildStateFromLog(scenario, log);
  const last = log.steps[log.steps.length - 1];
  const nodeId = last?.nodeId ?? log.startNodeId;
  return { scenarioId: log.scenarioId, log, state, nodeId };
}

// ============================================================
// Live recording — drive a playthrough into the log
// ============================================================

/**
 * Begin a recorded playthrough. Enters the start node, recording any onEnter
 * `roll`s once into the first (open) step. `seed`/`undoModel` default from the
 * scenario settings; pass an explicit `seed` for reproducible runs/tests.
 */
export function startSession(
  scenario: Scenario,
  opts?: {
    seed?: number;
    undoModel?: UndoModel;
    startNodeId?: string;
    /**
     * Ephemeral "Test this scene" variable overrides — replace declared initials
     * for THIS session only. Pass an already-sanitized map (see
     * `sanitizeOverrides`); they seed `initState` and are otherwise never stored.
     */
    overrides?: Record<string, unknown>;
    /** Stamp each step with the time it was entered (solo run history). */
    stampTimes?: boolean;
  }
): PlayLogSession {
  const start = getStartNode(scenario);
  // `startNodeId` lets the builder's "Test from here" begin at an arbitrary node
  // (additive/optional — the default path still uses the scenario's start node).
  const startNodeId = opts?.startNodeId ?? start?.id ?? scenario.nodes[0]?.id ?? '';
  // Picking a seed at session start (live) is fine — it is recorded; the replay
  // path never reads it. Default avoids Date.now in tests via explicit opts.seed.
  const seed = (opts?.seed ?? Date.now() & 0xffffffff) >>> 0;
  const undoModel = opts?.undoModel ?? scenario.settings?.undoModel ?? 'linear';
  const now = new Date().toISOString();

  const log: PlayLog = {
    v: PLAY_LOG_VERSION,
    scenarioId: scenario.id,
    undoModel,
    seed,
    startNodeId,
    steps: [],
    created: now,
    modified: now,
    // Stamp WHICH version of the scenario this playthrough was recorded
    // against, so a later edit is detectable instead of silently desyncing.
    scenarioModified: scenario.meta?.modified,
  };

  let state = initState(scenario, opts?.overrides);
  const open: LoggedStep = { nodeId: startNodeId, payload: emptyPayload() };
  if (opts?.stampTimes) open.at = now;
  log.steps.push(open);
  const rng = advancedRng(seed, 0);
  state = enterNode(scenario, state, startNodeId, recordHooks(open, 'enter', rng));
  cleanStep(open);

  return { scenarioId: scenario.id, log, state, nodeId: startNodeId };
}

/**
 * Record a choice from the current (open) step: run onChoice/onExit (capturing
 * `input` and drawing any `roll`s once), CLOSE the step with the choice, then
 * enter the routed target as a new open step (recording its onEnter `roll`s).
 * Returns a new session; the same `PlayLog` object is mutated in place and
 * returned for convenience.
 */
export function recordChoice(
  scenario: Scenario,
  session: PlayLogSession,
  output: Output,
  input?: unknown
): PlayLogSession {
  const { log } = session;
  const open = log.steps[log.steps.length - 1];
  if (!open || open.choice !== undefined) return session; // nothing open to close

  // One rng instance for this transition, positioned past prior draws so the
  // stream is continuous and fully determined by (seed, log).
  const rng = advancedRng(log.seed, countRolls(log));

  if (input !== undefined) {
    if (!open.payload) open.payload = emptyPayload();
    open.payload.input = input;
  }

  const res = chooseOutput(
    scenario,
    session.state,
    session.nodeId,
    output,
    input,
    recordHooks(open, 'exit', rng)
  );
  open.choice = output.id;
  cleanStep(open);

  let state = res.state;
  let nodeId = session.nodeId;
  if (res.targetId) {
    nodeId = res.targetId;
    const next: LoggedStep = { nodeId, payload: emptyPayload() };
    // A log stamps every step or none: follow the first step.
    if (log.steps[0]?.at !== undefined) next.at = new Date().toISOString();
    log.steps.push(next);
    state = enterNode(scenario, state, nodeId, recordHooks(next, 'enter', rng));
    cleanStep(next);
  }

  log.modified = new Date().toISOString();
  return { scenarioId: session.scenarioId, log, state, nodeId };
}

/**
 * Dry-run a choice to see where it ROUTES, without recording it — the
 * connectivity pre-check the player uses to avoid closing a step that leads
 * nowhere (an unwired output → "not connected yet").
 *
 * Critically, it draws from the SAME seeded rng position `recordChoice` will use
 * (`advancedRng(seed, countRolls)`), so a routing `guard` that depends on the
 * edge's own `roll` resolves IDENTICALLY to the real transition — no false
 * "not connected". Desync-safe: the rng is positional and the log is untouched
 * (countRolls unchanged), so the subsequent `recordChoice` redraws the very same
 * values. Any `roll` in the dry-run records into a throwaway step, never the log.
 */
export function probeTarget(
  scenario: Scenario,
  session: PlayLogSession,
  output: Output,
  input?: unknown
): string | null {
  const { log } = session;
  const open = log.steps[log.steps.length - 1];
  if (!open || open.choice !== undefined) return null;
  const rng = advancedRng(log.seed, countRolls(log));
  const scratch: LoggedStep = { nodeId: session.nodeId, payload: emptyPayload() };
  const res = chooseOutput(
    scenario,
    session.state,
    session.nodeId,
    output,
    input,
    recordHooks(scratch, 'exit', rng)
  );
  return res.targetId;
}

/**
 * Go back one step. With the LOCKED `linear` model this TRUNCATES the log tail:
 * drop the current (open) step and re-open the previous one (clear its choice,
 * its exit-phase records, AND its exit-written `input`, keeping onEnter records),
 * then rebuild state from the shortened log — the log is the source of truth, so
 * effects rewind for free.
 *
 * `tree` is reserved: full history would be retained and a back-edge would
 * branch. Not yet implemented — returns the session unchanged so callers can
 * gate the affordance on `log.undoModel`.
 */
export function undo(scenario: Scenario, session: PlayLogSession): PlayLogSession {
  const { log } = session;
  if (log.undoModel !== 'linear') return session; // tree: reserved
  if (log.steps.length <= 1) return session; // on the start node — nothing to undo

  log.steps.pop(); // drop the current open step
  const prev = log.steps[log.steps.length - 1];
  prev.choice = undefined; // re-open it
  if (prev.payload) {
    for (const k of Object.keys(prev.payload.records)) {
      if (prev.payload.records[k].at === 'exit') delete prev.payload.records[k];
    }
    // `input` is an EXIT artifact — written exclusively when the step is closed
    // (`recordChoice`), never on enter. Re-opening the step must drop it too, or
    // a later choice that submits no input inherits this stale value and replay
    // conjures a capture live play never made (`eventValue` = the leaked input).
    // Contract §3: input lives outside `records`, so this is additive — no v bump.
    delete prev.payload.input;
    cleanStep(prev);
  }
  log.modified = new Date().toISOString();

  const state = rebuildStateFromLog(scenario, log);
  return { scenarioId: session.scenarioId, log, state, nodeId: prev.nodeId };
}

// ============================================================
// Persistence (LOCAL only — never baked into .cynario) — decision #1
// ============================================================

function storageKey(scenarioId: string): string {
  return `cynario_playlog_${scenarioId}`;
}

/** Serialize a log to JSON (pure; used by save + testable round-trip). */
export function serializeLog(log: PlayLog): string {
  return JSON.stringify(log);
}

/**
 * The distinguishable result of reading a persisted log (contract §5): a
 * refused version and a corrupt blob are DIFFERENT facts from "nothing saved",
 * and the player must be able to surface them instead of silent-fresh-starting.
 */
export type LogReadResult =
  | { status: 'ok'; log: PlayLog }
  | { status: 'refused-version' } // version-stamped, but a `v` this reader doesn't know
  | { status: 'corrupt' } // present but unparseable / shape-invalid
  | { status: 'none' }; // nothing saved

/** Parse + version-check a serialized log, keeping WHY it failed (contract §5). */
export function inspectSerializedLog(raw: string): LogReadResult {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return { status: 'corrupt' };
    const log = parsed as PlayLog;
    // A well-formed numeric `v` we don't know is a REFUSAL (fail closed, §2/§3);
    // a missing or non-numeric stamp is corruption, not a future version.
    if (typeof log.v === 'number' && log.v !== PLAY_LOG_VERSION) {
      return { status: 'refused-version' };
    }
    if (log.v !== PLAY_LOG_VERSION) return { status: 'corrupt' };
    if (!Array.isArray(log.steps) || typeof log.scenarioId !== 'string') {
      return { status: 'corrupt' };
    }
    // Structural fail-closed (contract §5): a versioned log with malformed
    // steps must refuse HERE — never crash later inside replay (recordsToMap /
    // countRolls assume these shapes).
    for (const step of log.steps) {
      if (!step || typeof step !== 'object' || typeof step.nodeId !== 'string') {
        return { status: 'corrupt' };
      }
      if (step.choice !== undefined && typeof step.choice !== 'string') {
        return { status: 'corrupt' };
      }
      // A malformed optional entry time is dropped, never trusted, and never blocks resume.
      if (step.at !== undefined && !validStepTime(step.at)) delete step.at;
      const payload = step.payload;
      if (payload !== undefined) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
          return { status: 'corrupt' };
        }
        const records: unknown = payload.records;
        if (!records || typeof records !== 'object' || Array.isArray(records)) {
          return { status: 'corrupt' };
        }
        for (const recorded of Object.values(records)) {
          if (!recorded || typeof recorded !== 'object') return { status: 'corrupt' };
        }
      }
    }
    return { status: 'ok', log };
  } catch {
    return { status: 'corrupt' };
  }
}

/** Additional package-resume validation without changing normal local-log compatibility. */
export function inspectSerializedLogStrict(raw: string): LogReadResult {
  const inspected = inspectSerializedLog(raw);
  if (inspected.status !== 'ok') return inspected;
  const log = inspected.log;
  if (
    log.undoModel !== 'linear' ||
    !Number.isInteger(log.seed) ||
    log.seed < 0 ||
    log.seed > 0xffffffff ||
    typeof log.startNodeId !== 'string' ||
    log.startNodeId.length === 0 ||
    log.steps.length === 0 ||
    typeof log.created !== 'string' ||
    !Number.isFinite(Date.parse(log.created)) ||
    typeof log.modified !== 'string' ||
    !Number.isFinite(Date.parse(log.modified)) ||
    Date.parse(log.modified) < Date.parse(log.created) ||
    typeof log.scenarioModified !== 'string' ||
    !Number.isFinite(Date.parse(log.scenarioModified))
  ) {
    return { status: 'corrupt' };
  }
  for (const step of log.steps) {
    if (step.nodeId.length === 0) return { status: 'corrupt' };
    const payload = step.payload;
    if (!payload) continue;
    if (payload.v !== PLAY_LOG_VERSION) return { status: 'corrupt' };
    for (const recorded of Object.values(payload.records)) {
      if (
        (recorded.kind !== 'capture' && recorded.kind !== 'roll' && recorded.kind !== 'timer') ||
        (recorded.at !== 'enter' && recorded.at !== 'exit') ||
        !Object.prototype.hasOwnProperty.call(recorded, 'value') ||
        !isJsonValue(recorded.value)
      ) {
        return { status: 'corrupt' };
      }
    }
    if (payload.input !== undefined && !isJsonValue(payload.input)) return { status: 'corrupt' };
  }
  return inspected;
}

function validStepTime(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 40 &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function isJsonValue(value: unknown, seen = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (!value || typeof value !== 'object') return false;
  if (seen.has(value)) return false;
  seen.add(value);
  const valid = Array.isArray(value)
    ? value.every((entry) => isJsonValue(entry, seen))
    : Object.getPrototypeOf(value) === Object.prototype &&
      Object.values(value as Record<string, unknown>).every((entry) => isJsonValue(entry, seen));
  seen.delete(value);
  return valid;
}

/** Parse + version-check a serialized log. Returns null on mismatch (fail closed). */
export function deserializeLog(raw: string): PlayLog | null {
  const res = inspectSerializedLog(raw);
  return res.status === 'ok' ? res.log : null;
}

/**
 * Persist the log to localStorage. Returns false when the write did not land
 * (quota exceeded, no storage) — callers must not treat play as crashed, but
 * must not pretend the playthrough is safe either.
 */
export function saveLog(log: PlayLog): boolean {
  return safeSetItem(storageKey(log.scenarioId), serializeLog(log));
}

/**
 * Read a persisted log with a DISTINGUISHABLE status (contract §5). Never
 * mutates storage: a refused or corrupt log is left in place so the player can
 * be told about it — and it is only overwritten once the player acts.
 */
export function readLogEntry(scenarioId: string): LogReadResult {
  if (typeof localStorage === 'undefined') return { status: 'none' };
  const raw = localStorage.getItem(storageKey(scenarioId));
  if (raw === null) return { status: 'none' };
  const res = inspectSerializedLog(raw);
  // The key says one Scenario and the record says another, so this log does not
  // belong here. Accepting it would be worse than losing it: `persistLog` keys
  // its write off the log's OWN scenarioId, so the next step would be written
  // to the other Scenario's log while this key sat frozen — every reload
  // resuming the same stale point, and someone else's playthrough quietly
  // taking on this one's progress. Refuse it as corrupt, which leaves the
  // record in place to be reported rather than silently overwritten.
  if (res.status === 'ok' && res.log.scenarioId !== scenarioId) return { status: 'corrupt' };
  return res;
}

/** Load + version-check a persisted log, or null if absent/invalid. */
export function loadLog(scenarioId: string): PlayLog | null {
  const res = readLogEntry(scenarioId);
  return res.status === 'ok' ? res.log : null;
}

/** Remove a persisted log (e.g. on restart, or when its scenario is deleted). */
export function clearLog(scenarioId: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(storageKey(scenarioId));
}

// ============================================================
// Staleness — replay assumes scenario immutability, authors edit scenarios
// ============================================================

/**
 * True when the scenario has been edited since this log was recorded (the
 * `meta.modified` stamp no longer matches). A stale log may replay against a
 * changed graph — nodes/edges/effects the recorded steps refer to may have
 * moved — so the player must ask restart-or-continue rather than silently
 * resuming into a desynced replay. Logs recorded before stamping existed
 * (no `scenarioModified`) read as stale: fail toward asking.
 */
export function isLogStale(scenario: Scenario, log: PlayLog): boolean {
  return log.scenarioModified !== scenario.meta?.modified;
}

/**
 * Accept the drift: re-stamp the log against the CURRENT scenario so the
 * choice is made once, not on every load. The steps are kept as-is — the
 * player chose to continue with the recorded playthrough.
 */
export function restampLog(scenario: Scenario, log: PlayLog): void {
  log.scenarioModified = scenario.meta?.modified;
  log.modified = new Date().toISOString();
}
