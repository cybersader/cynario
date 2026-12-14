/**
 * Lens trace — the READ-ONLY, edit-time "why you see this" narrator for the
 * airy Scene editor's state-aware preview (R4, opt-in behind `settings.
 * lensPreview`). Given a scenario, a node, and the edit-time context (variable
 * INITIALS via `buildContext`), it computes, per choice/branch, a Visibility
 * verdict plus a short human trace of WHY a branch is hidden — e.g.
 *   `dangerHigh = score > 10 AND passed → false → hidden`.
 *
 * Design constraints (see knowledge-base/01-working/
 * dd-2026-06-28-editor-concept-exploration-outcome.md — GLASS's Lens was the
 * judge panel's unanimous best idea):
 *  - REUSE the engine, don't reimplement it. Verdicts come from `gateOutput`;
 *    every value comes from `safeEvaluate` against the SAME context the player
 *    would build. No new evaluation semantics.
 *  - EDIT-TIME HONESTY. The context is `initState` (declared initials) — this
 *    is "at start", NOT a live playthrough. It cannot account for mid-play
 *    state (visits, captured input, rolls); callers must label it as such.
 *  - Pure + deterministic + read-only: never mutates the scenario or state.
 *
 * Rendering (AST → human text) is a presentation concern, kept distinct from
 * evaluation: `describeCondition` reuses `emitFormula` for leaves/comparisons
 * and only overrides the boolean connectives (`and`→AND, `or`→OR, `not`→not)
 * so the trace reads as prose, not code.
 */
import type { Scenario, ScenarioNode } from '../../types/scenario';
import { getChoice, getNodeOutputs } from '../../types/scenario';
import type { Json, LogicNode, EvalContext } from '../logic/types';
import { safeEvaluate, truthy } from '../logic/evaluate';
import { safeEmitFormula } from '../logic/formula';
import { initState, buildContext, gateOutput, type RuntimeState } from './playerRuntime';

// ── value / AST rendering helpers (presentation only) ────────────────────────

/** Human-facing render of a resolved value (numbers plain, strings quoted). */
export function displayLogicValue(v: unknown): string {
  if (v === true) return 'true';
  if (v === false) return 'false';
  if (v === null || v === undefined) return 'None';
  if (typeof v === 'string') return v === '' ? '""' : `"${v}"`;
  if (Array.isArray(v)) return `[${v.length}]`;
  return String(v);
}

/** The single operator key of an AST op-node (`{op: arg}`), else null. */
function opOf(node: LogicNode): string | null {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return null;
  const keys = Object.keys(node);
  return keys.length === 1 ? keys[0] : null;
}

function operandsOf(node: LogicNode, op: string): LogicNode[] {
  const raw = (node as Record<string, Json>)[op];
  return Array.isArray(raw) ? raw : [raw];
}

/** If `node` is a bare `{var: "name"}` reference, its name; else null. */
function asVarName(node: LogicNode): string | null {
  if (opOf(node) !== 'var') return null;
  const raw = (node as Record<string, Json>).var;
  const path = Array.isArray(raw) ? raw[0] : raw;
  return typeof path === 'string' ? path : null;
}

/**
 * Bare variable/computed names read anywhere inside an operand AST (dedup, in
 * first-seen order) — the click-targets a remediation row deep-links to the
 * Explorer. A trivial recursive walk; a dotted path collapses to its root.
 */
function varsIn(node: LogicNode): string[] {
  const out: string[] = [];
  const walk = (n: LogicNode) => {
    const v = asVarName(n);
    if (v) {
      if (!out.includes(v)) out.push(v);
      return;
    }
    if (Array.isArray(n)) {
      n.forEach((a) => walk(a as LogicNode));
    } else if (n && typeof n === 'object') {
      for (const k of Object.keys(n)) {
        const arg = (n as Record<string, Json>)[k];
        (Array.isArray(arg) ? arg : [arg]).forEach((a) => walk(a as LogicNode));
      }
    }
  };
  walk(node);
  return out;
}

/**
 * Render a condition AST as prose. Reuses `emitFormula` for the hard parts
 * (comparisons, arithmetic, fn calls, literals, var names) and only rewrites
 * the boolean connectives into words, so `{and:[{'>':[…]},{var:'passed'}]}`
 * reads as `score > 10 AND passed` instead of `score > 10 && passed`.
 */
export function describeCondition(node: LogicNode): string {
  const op = opOf(node);
  if (op === 'and') return operandsOf(node, 'and').map(wrap).join(' AND ');
  if (op === 'or') return operandsOf(node, 'or').map(wrap).join(' OR ');
  if (op === 'not' || op === '!') return `not ${wrap(operandsOf(node, op)[0])}`;
  return safeEmitFormula(node);
}

/** Parenthesize a nested boolean group so precedence reads unambiguously. */
function wrap(node: LogicNode): string {
  const op = opOf(node);
  const s = describeCondition(node);
  return op === 'and' || op === 'or' ? `(${s})` : s;
}

/**
 * The condition text for a trace, expanding a bare computed-var reference ONE
 * HOP into its definition (the mockup's `dangerHigh = score > 10 AND passed`).
 */
function conditionText(scenario: Scenario, condition: LogicNode): string {
  const name = asVarName(condition);
  if (name) {
    const c = scenario.computed?.find((x) => x.id === name);
    if (c) return `${name} = ${describeCondition(c.expr)}`;
  }
  return describeCondition(condition);
}

/**
 * The per-operand breakdown rows (the Lens' `reads→` list): the top-level
 * AND/OR operands of the condition — expanded one hop through a computed var —
 * each rendered + resolved against the edit-time context. A non-boolean
 * condition yields a single row.
 */
function conditionInputs(scenario: Scenario, condition: LogicNode, ctx: EvalContext): TraceInput[] {
  const name = asVarName(condition);
  const expr = name ? scenario.computed?.find((x) => x.id === name)?.expr : undefined;
  const target = expr ?? condition;
  const op = opOf(target);
  const ops = op === 'and' || op === 'or' ? operandsOf(target, op) : [target];
  return ops.map((o) => {
    const value = safeEvaluate(o, ctx);
    return {
      expr: describeCondition(o),
      value,
      display: displayLogicValue(value),
      truthy: truthy(value),
      vars: varsIn(o),
      node: o,
    };
  });
}

// ── public shapes ────────────────────────────────────────────────────────────

/** One resolved value in the state strip (an edit-time INITIAL). */
export interface StateCell {
  id: string;
  label: string;
  value: unknown;
  /** Formatted value ("7", "true", "\"hi\""). */
  display: string;
  /** True for a computed value (∑) vs a plain variable. */
  computed: boolean;
}

/** The edit-time state snapshot backing the strip + the Explorer state list. */
export interface StateSnapshot {
  cells: StateCell[];
}

/** One resolved operand line in a why-trace (the Lens `reads→` rows). */
export interface TraceInput {
  /** Rendered expression, e.g. "score > 10" or "passed". */
  expr: string;
  value: unknown;
  display: string;
  truthy: boolean;
  /** Bare var/computed names read by this operand — remediation click-targets. */
  vars: string[];
  /** The raw operand AST — lets `lensRemediation` synthesise a plain fix. */
  node: LogicNode;
}

/** Visibility verdict + why for one choice (output) or branch (guarded edge). */
export interface LensVerdict {
  /** Output id (choice) or edge id (branch). */
  id: string;
  kind: 'choice' | 'branch';
  label: string;
  /** As `gateOutput` sees it (a branch is always "visible" — routing, not UI). */
  visible: boolean;
  /** For a branch, whether the guard would route (i.e. the branch is taken). */
  enabled: boolean;
  /** Author-supplied reason (a `disable`/`require` gate). */
  reason?: string;
  /** Resolved condition text; present when there is a visibility/guard. */
  condition?: string;
  conditionValue?: boolean;
  /** Operand-by-operand breakdown (may be empty for an ungated choice). */
  inputs: TraceInput[];
  /** The one-line human WHY — present ONLY when hidden / disabled / not taken. */
  why?: string;
}

export interface LensResult {
  state: StateSnapshot;
  verdicts: LensVerdict[];
}

// ── the snapshot + trace ─────────────────────────────────────────────────────

/**
 * Edit-time state snapshot: every declared variable then every computed value,
 * resolved against the scenario's INITIAL state (`initState`). Reuses the
 * player's `buildContext`, so computed/segment values are exactly what the
 * engine would compute at start.
 */
export function buildStateSnapshot(
  scenario: Scenario,
  state: RuntimeState = initState(scenario)
): StateSnapshot {
  const ctx = buildContext(scenario, state);
  const cells: StateCell[] = [];
  for (const v of scenario.variables ?? []) {
    const value = ctx.vars[v.id];
    cells.push({
      id: v.id,
      label: v.label || v.id,
      value,
      display: displayLogicValue(value),
      computed: false,
    });
  }
  for (const c of scenario.computed ?? []) {
    const value = ctx.vars[c.id];
    cells.push({
      id: c.id,
      label: c.label || c.id,
      value,
      display: displayLogicValue(value),
      computed: true,
    });
  }
  return { cells };
}

/**
 * Compute the edit-time Lens for a node: the state snapshot + a verdict per
 * choice (output, visibility-gated) and per branch (a guarded eventless edge).
 * Verdicts come straight from `gateOutput`/`safeEvaluate` — this function only
 * renders the WHY, it never re-decides visibility.
 */
export function lensTraceForNode(
  scenario: Scenario,
  node: ScenarioNode,
  state: RuntimeState = initState(scenario)
): LensResult {
  const ctx = buildContext(scenario, state);
  const stateSnap = buildStateSnapshot(scenario, state);
  const verdicts: LensVerdict[] = [];

  // ── choices — outputs, gated by the handle-bound edge's `visibility` ──
  const outputs = getNodeOutputs(node);
  const handleIds = new Set(outputs.map((o) => o.id));
  for (const output of outputs) {
    const { logic } = getChoice(scenario, node.id, output.id);
    const gr = gateOutput(scenario, node.id, output, state, ctx);
    const verdict: LensVerdict = {
      id: output.id,
      kind: 'choice',
      label: output.label?.trim() || 'this choice',
      visible: gr.visible,
      enabled: gr.enabled,
      inputs: [],
    };

    if (logic?.visibility) {
      const cond = logic.visibility.condition;
      verdict.condition = conditionText(scenario, cond);
      verdict.conditionValue = truthy(safeEvaluate(cond, ctx));
      verdict.inputs = conditionInputs(scenario, cond, ctx);
      verdict.reason = gr.reason;
      if (!gr.visible) {
        verdict.why = `${verdict.condition} → ${displayLogicValue(verdict.conditionValue)} → hidden`;
      } else if (!gr.enabled) {
        const tail = gr.reason ? `: ${gr.reason}` : '';
        verdict.why = `${verdict.condition} → ${displayLogicValue(verdict.conditionValue)} → disabled${tail}`;
      }
    } else if (logic?.once && !gr.visible) {
      // Only reachable once a prior visit exists in `state.path`; at start it
      // never fires, but stay honest if a caller passes a mid-play state.
      verdict.why = 'Hidden after it is taken once: already used on this path.';
    }

    verdicts.push(verdict);
  }

  // ── branches — guarded EVENTLESS edges (not bound to a visible choice) ──
  for (const e of scenario.edges) {
    const guard = e.data?.logic?.guard;
    if (e.source !== node.id || guard === undefined) continue;
    if (e.sourceHandle && handleIds.has(e.sourceHandle)) continue; // it's a choice
    const val = truthy(safeEvaluate(guard, ctx));
    const targetTitle = scenario.nodes.find((n) => n.id === e.target)?.data.title || e.target;
    const condition = conditionText(scenario, guard);
    verdicts.push({
      id: e.id,
      kind: 'branch',
      label: `→ ${targetTitle}`,
      visible: true,
      enabled: val,
      condition,
      conditionValue: val,
      inputs: conditionInputs(scenario, guard, ctx),
      why: val ? undefined : `${condition} → ${displayLogicValue(val)} → branch not taken`,
    });
  }

  return { state: stateSnap, verdicts };
}
