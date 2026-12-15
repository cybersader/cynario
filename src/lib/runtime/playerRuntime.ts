/**
 * Player runtime — the per-node "tick" that turns the scenario data model's
 * logic / state / templating fields into a played experience. Pure and
 * framework-agnostic, so the Svelte player (and any future preview) just drives
 * it. (knowledge-base/01-working/2026-06-17-state-logic-templating-model.md)
 *
 * One-way flow per the runtime model:
 *   enter node → onEnter actions mutate STATE → build read-only CONTEXT
 *   (state + implicit + computed + segments) → gate outputs + template content
 *   (read-only) → choose output → onChoice + onExit mutate STATE → enter target.
 *
 * Untrusted on receipt (P2P): every condition/expression goes through the
 * sandboxed logic interpreter (allow-listed ops, depth/size caps, proto-safe),
 * never `eval`, and always terminates (no iteration ops). The import gate
 * (validateScenario) already rejects disallowed ASTs; the runtime additionally
 * routes ALL reads through `safeEvaluate` so a bad expression yields a
 * fallback instead of throwing mid-play (fail closed, never crash the player).
 */
import type {
  Scenario,
  ScenarioNode,
  ScenarioEdge,
  Output,
  OutcomeRule,
  VarType,
  LogicRule,
} from '../../types/scenario';
import {
  getChoice,
  getNodeOutputs,
  getEnterRules,
  getExitRules,
  getEdgeRules,
} from '../../types/scenario';
import type { EvalContext, LogicNode, Action, RecordKind } from '../logic/types';
import { applyActions, safeEvaluate, truthy } from '../logic/evaluate';
import { deriveImplicitState, type PlayStep } from '../logic/implicitState';

/** The full mutable runtime state: variable store + ordered play history. */
export interface RuntimeState {
  vars: Record<string, unknown>;
  path: PlayStep[];
}

/**
 * Record-once machinery threaded into a node tick. The persisted-log layer
 * (`playLog.ts`) supplies these so `roll`/`capture` either DRAW from the seeded
 * `rng` and stamp the value via `onRecord` (live play), or re-read it from
 * `recorded` (replay). All optional — omitting them gives the plain,
 * pre-existing player behavior (no rolls fire without an rng).
 */
export interface RecordHooks {
  rng?: () => number;
  recorded?: Record<string, unknown>;
  onRecord?: (id: string, value: unknown, kind: RecordKind) => void;
}

/** How a single output should render right now, given current state. */
export interface GateResult {
  visible: boolean;
  enabled: boolean;
  reason?: string;
}

export interface ChoiceResult {
  state: RuntimeState;
  targetId: string | null;
}

function defaultForType(type: VarType): unknown {
  switch (type) {
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'string':
      return '';
    case 'list':
      return [];
    default:
      return null; // enum with no initial
  }
}

/** Never-throws condition check — bad ASTs resolve falsy (fail closed). */
function cond(node: LogicNode, ctx: EvalContext): boolean {
  return truthy(safeEvaluate(node, ctx, false));
}

/**
 * WHEN/IF gate for a scene-lifecycle rule (`enterIf` / `exitIf`). Absent =
 * unconditional; present = must evaluate truthy against the SAME context the
 * rule's DO actions would read. Fail closed: malformed or false → the actions
 * are skipped. Guards are read-only conditions evaluated via `safeEvaluate`
 * (expressions can never draw from the RNG), so replay stays deterministic.
 */
function lifecycleAllowed(
  scenario: Scenario,
  guard: LogicNode | undefined,
  vars: Record<string, unknown>,
  path: PlayStep[]
): boolean {
  if (guard === undefined) return true;
  return cond(guard, buildContext(scenario, { vars, path }));
}

/**
 * Run actions and return the next variable store. Actions READ the full context
 * (state + implicit + computed) but only WRITE back the variables they target —
 * so derived keys (`_visits`, computed values, segments) never leak into and
 * pollute the persistent store. New variables an action introduces are kept.
 *
 * `eventValue` is the recorded input/RNG/time payload for this step, threaded
 * so a `capture` action can write it; it is sourced from the RUN log, never a
 * live source, so replay is deterministic.
 */
function runActions(
  scenario: Scenario,
  actions: Action[] | undefined,
  vars: Record<string, unknown>,
  path: PlayStep[],
  eventValue?: unknown,
  hooks?: RecordHooks
): Record<string, unknown> {
  if (!actions || actions.length === 0) return vars;
  const ctx = buildContext(scenario, { vars, path });
  const result = applyActions(actions, {
    vars: ctx.vars,
    eventValue,
    rng: hooks?.rng,
    recorded: hooks?.recorded,
    onRecord: hooks?.onRecord,
  });
  const next = { ...vars };
  for (const a of actions) {
    const key = (a as { var?: unknown }).var;
    if (typeof key === 'string') next[key] = result[key];
  }
  return next;
}

/**
 * Fold an ordered COMPOSE rule list (one trigger, many rules): each rule whose IF
 * guard passes runs its DO actions, IN ORDER, threading the mutated vars forward
 * so a later rule sees an earlier rule's writes. That cascade-through-memory is
 * the ONLY coupling — no rule invokes another, emits an event, or re-enters — so
 * determinism/replay is unchanged from the single-rule path: guards are read-only
 * (never draw RNG), each DO's `roll`/`capture` keys once by its own record id via
 * `hooks`, and `eventValue` threads to every rule so a `capture` in any rule
 * writes the recorded payload. `branches` (Phase 2) is not folded here — Phase 1
 * runs `do` only. A legacy scenario coerces to a one-element list, so this is a
 * byte-for-byte no-op for it.
 */
function runRules(
  scenario: Scenario,
  rules: LogicRule[],
  vars: Record<string, unknown>,
  path: PlayStep[],
  eventValue?: unknown,
  hooks?: RecordHooks
): Record<string, unknown> {
  let next = vars;
  for (const rule of rules) {
    if (!lifecycleAllowed(scenario, rule.if, next, path)) continue;
    next = runActions(scenario, rule.do, next, path, eventValue, hooks);
  }
  return next;
}

/**
 * Initial variable values from the scenario's declared variables.
 *
 * `overrides` (ephemeral "Test this scene" run) replace a declared variable's
 * initial for THIS session only. They are applied AFTER the declared initials,
 * and ONLY for ids that are actually declared — an override for an unknown id is
 * ignored here (callers pass an already-sanitized map; this is a second, cheap
 * fail-closed guard so a stray key can never introduce a variable).
 */
export function initVars(
  scenario: Scenario,
  overrides?: Record<string, unknown>
): Record<string, unknown> {
  const vars: Record<string, unknown> = {};
  for (const v of scenario.variables ?? []) {
    vars[v.id] =
      overrides && Object.prototype.hasOwnProperty.call(overrides, v.id)
        ? overrides[v.id]
        : v.initial !== undefined
          ? safeEvaluate(v.initial, { vars: {} })
          : defaultForType(v.type);
  }
  return vars;
}

/** Fresh runtime state: initial vars (optionally overridden), empty path. */
export function initState(scenario: Scenario, overrides?: Record<string, unknown>): RuntimeState {
  return { vars: initVars(scenario, overrides), path: [] };
}

/**
 * Read-only evaluation context = variable store + implicit state
 * (`_visits`/`_visited`/`_path`/`_choices`) + computed values + named segments.
 * Recomputed cheaply on every read; computed/segments never mutate the store.
 */
export function buildContext(
  scenario: Scenario,
  state: RuntimeState,
  onComputed?: (id: string, status: import('../logic/evaluate').EvaluationDiagnostic) => void
): EvalContext {
  const implicit = deriveImplicitState(state.path);
  const base: Record<string, unknown> = { ...state.vars, ...implicit };
  // computed values (read-only) layer over base, in declared order
  for (const c of scenario.computed ?? []) {
    base[c.id] = safeEvaluate(c.expr, { vars: base }, null, (status) => onComputed?.(c.id, status));
  }
  // named segments → booleans (LaunchDarkly-style reusable conditions)
  for (const s of scenario.segments ?? []) {
    base[s.id] = cond(s.ast, { vars: base });
  }
  return { vars: base };
}

function nodeById(scenario: Scenario, id: string): ScenarioNode | undefined {
  return scenario.nodes.find((n) => n.id === id);
}

/**
 * Eventless routing: pick the outgoing edge to take on EXIT when no specific
 * Output handle was activated (a Submit, a Continue, or an auto-route). Edges
 * are tried in author (array) order — FIRST-MATCH-WINS: an edge matches if its
 * guard passes, and an edge with NO guard always matches (the default/fallback,
 * conventionally authored last). Returns undefined only when there is no
 * matching edge (e.g. a terminal, or every edge guarded and none passing).
 *
 * Fail closed: a malformed guard resolves falsy (never throws), so it simply
 * doesn't match. Routing priority is the array index — an internal mechanic,
 * never a Builder control.
 */
export function selectAutoEdge(
  scenario: Scenario,
  nodeId: string,
  ctx: EvalContext
): ScenarioEdge | undefined {
  const outgoing = scenario.edges.filter((e) => e.source === nodeId);
  for (const e of outgoing) {
    const guard = e.data?.logic?.guard;
    if (guard === undefined || cond(guard, ctx)) return e;
  }
  return undefined;
}

/** Visibility gating for an output, reading current state (fail closed). */
export function gateOutput(
  scenario: Scenario,
  nodeId: string,
  output: Output,
  state: RuntimeState,
  ctx: EvalContext
): GateResult {
  // exact-handle join only — passthrough edges carry no per-choice gating
  const { logic } = getChoice(scenario, nodeId, output.id);

  // ink-style once-only: this exact choice already taken on a prior visit → hide
  if (logic?.once && state.path.some((s) => s.nodeId === nodeId && s.choice === output.id)) {
    return { visible: false, enabled: false };
  }

  const vis = logic?.visibility;
  if (!vis) return { visible: true, enabled: true };

  const ok = cond(vis.condition, ctx);
  if (vis.gate === 'show') return { visible: ok, enabled: true };
  // 'disable' and 'require' → stay visible but disabled until satisfied
  return { visible: true, enabled: ok, reason: ok ? undefined : vis.reason };
}

/**
 * Enter a node: record the visit, then run its onEnter actions. `hooks` carry
 * the record-once machinery so an onEnter `roll` draws + records (live) or
 * re-reads its value (replay); omitted for plain play.
 */
export function enterNode(
  scenario: Scenario,
  state: RuntimeState,
  nodeId: string,
  hooks?: RecordHooks
): RuntimeState {
  const path: PlayStep[] = [...state.path, { nodeId }];
  const logic = nodeById(scenario, nodeId)?.data.logic;
  // WHEN you arrive: fold the enter-rule stack (each rule's IF gates its DO,
  // fail closed). The visit itself is always recorded (path extended above) even
  // if every rule's guard fails. Legacy enterIf+onEnter coerces to one rule.
  return {
    vars: runRules(scenario, getEnterRules(logic), state.vars, path, undefined, hooks),
    path,
  };
}

/**
 * Choose an output from `nodeId`: record the choice (and any recorded `payload`)
 * on the current turn, run the edge's onChoice then the node's onExit, and
 * resolve the target node id. Does NOT enter the target — the caller decides
 * (so it can snapshot/animate).
 *
 * `payload` is the value recorded ONCE for this step (player input/RNG/timer).
 * It is written into the RUN step and threaded into the onChoice/onExit actions
 * so a `capture` writes it into a declared var; replay re-reads the same payload
 * from the log instead of re-prompting, keeping the path deterministic.
 *
 * Routing: a handle-bound edge (the clicked Output) wins, BUT still respects its
 * own guard if it has one (a guarded clicked edge that fails routes nowhere).
 * Otherwise — a Submit/Continue/auto exit with no handle match — guards are
 * evaluated first-match-wins via `selectAutoEdge`, AFTER state was mutated so
 * the guard reads the just-captured value.
 */
export function chooseOutput(
  scenario: Scenario,
  state: RuntimeState,
  nodeId: string,
  output: Output,
  payload?: unknown,
  hooks?: RecordHooks
): ChoiceResult {
  const path = state.path.map((s, i) =>
    i === state.path.length - 1
      ? { ...s, choice: output.id, ...(payload !== undefined ? { payload } : {}) }
      : s
  );

  const { edge: handleEdge } = getChoice(scenario, nodeId, output.id);

  // Edge-effect rules run only for a handle-bound edge (a Submit/auto exit has
  // none); the exit-rule stack always runs afterward, seeing the edge rules'
  // writes. The payload feeds a `capture` in either stack; `hooks` carry the
  // record-once machinery for `roll`/`capture`. Each rule's IF gates its DO
  // (fail closed); routing below is untouched by any effect-IF. Legacy
  // onChoice / exitIf+onExit each coerce to a one-element list.
  let vars = runRules(
    scenario,
    getEdgeRules(handleEdge?.data?.logic),
    state.vars,
    path,
    payload,
    hooks
  );
  const nodeLogic = nodeById(scenario, nodeId)?.data.logic;
  vars = runRules(scenario, getExitRules(nodeLogic), vars, path, payload, hooks);

  // Resolve the target with state now mutated (guards read the captured value).
  const ctx = buildContext(scenario, { vars, path });
  let target: string | null;
  if (handleEdge) {
    const guard = handleEdge.data?.logic?.guard;
    target = guard === undefined || cond(guard, ctx) ? handleEdge.target : null;
  } else {
    target = selectAutoEdge(scenario, nodeId, ctx)?.target ?? null;
  }

  return { state: { vars, path }, targetId: target };
}

/** First matching outcome rule (ranked; a rule with no `when` is the fallback). */
export function resolveOutcome(scenario: Scenario, ctx: EvalContext): OutcomeRule | null {
  for (const rule of scenario.outcomeRules ?? []) {
    if (rule.when === undefined || cond(rule.when, ctx)) return rule;
  }
  return null;
}

/**
 * Hard cap on eventless hops in a single macrostep (the cascade-cap). A private
 * mechanic that bounds the auto-chase so a cyclic auto-route can never spin
 * forever; combined with the per-step visited-set it guarantees termination.
 * Never surfaced in the Builder.
 */
export const MAX_AUTO_HOPS = 256;

/** Does this node require player input (an interactive output to activate)? */
function needsPlayerInput(scenario: Scenario, nodeId: string): boolean {
  const node = nodeById(scenario, nodeId);
  return node ? getNodeOutputs(node).length > 0 : false;
}

export interface MacrostepResult {
  state: RuntimeState;
  /** Node the player is left on (needs input, or terminal). */
  nodeId: string;
  /** True if the chase hit the hop cap / a cycle and stopped fail-closed. */
  capped: boolean;
}

/**
 * The run-to-completion macrostep: enter `nodeId`, then CHASE eventless edges —
 * a node with no interactive outputs but an outgoing edge auto-routes via
 * `selectAutoEdge` (first-match-wins guard) — until a node that needs player
 * input or a terminal node is reached. Bounded by a per-step visited-set + the
 * `MAX_AUTO_HOPS` cap so it always terminates (fail closed at the cap).
 *
 * NOT record-once capable, and NOT part of the fielded player. This helper
 * threads NO `RecordHooks`, so a `roll`/`capture` in a CHASED node draws and
 * records nothing (a no-op — see evaluate.ts `roll`). It is therefore only
 * pure-and-deterministic for hook-free graphs; it is NOT "replayable" in the
 * record-once sense (it can neither stamp the live draw nor re-read a recorded
 * one), so a graph whose auto-chased nodes roll or capture would replay
 * differently through this path than the shipped one. The fielded player never
 * calls it — it advances one hop at a time through `chooseOutput` (which DOES
 * carry the hooks), treating a passthrough exit as an explicit synthetic
 * Continue. Keep it hook-free-only until/unless a preview or auto-advance
 * feature wires `RecordHooks` through it.
 */
export function advanceMacrostep(
  scenario: Scenario,
  state: RuntimeState,
  nodeId: string
): MacrostepResult {
  let cur = enterNode(scenario, state, nodeId);
  let curId = nodeId;
  const visited = new Set<string>([curId]);

  for (let hops = 0; ; hops++) {
    // Stop: this node needs the player to act, or has no way onward (terminal).
    if (needsPlayerInput(scenario, curId)) return { state: cur, nodeId: curId, capped: false };
    const ctx = buildContext(scenario, cur);
    const edge = selectAutoEdge(scenario, curId, ctx);
    if (!edge) return { state: cur, nodeId: curId, capped: false }; // terminal

    if (hops >= MAX_AUTO_HOPS || visited.has(edge.target)) {
      // cycle or runaway chase → stop fail-closed where we are
      return { state: cur, nodeId: curId, capped: true };
    }

    // Eventless exit: fold the source node's exit-rule stack (no edge rules — no
    // handle), each rule's IF gating its DO fail-closed just like an evented exit.
    const srcLogic = nodeById(scenario, curId)?.data.logic;
    const exited = runRules(scenario, getExitRules(srcLogic), cur.vars, cur.path);
    cur = enterNode(scenario, { vars: exited, path: cur.path }, edge.target);
    curId = edge.target;
    visited.add(curId);
  }
}
