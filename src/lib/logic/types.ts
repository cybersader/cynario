/**
 * Logic AST types — the declarative, JSON-native condition/expression format
 * for scenario logic (gamification). JsonLogic-shaped: a node is a JSON value;
 * an operation is a single-key object `{ op: arg | [args] }`.
 *
 * Design constraints (see knowledge-base/02-learnings/templating-and-logic-landscape):
 * - Declarative + sandboxed: evaluated by our own interpreter, never `eval`.
 * - CEL discipline: no iteration operators → no loops → always terminates.
 * - Untrusted on receipt (P2P): allow-listed ops, depth/size caps, read-only
 *   curated namespace, proto-pollution-safe var resolution.
 */

/** Any JSON value. An AST node is JSON; operators are single-key objects. */
export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** An AST node (alias for clarity at call sites). */
export type LogicNode = Json;

/**
 * Function-dispatch expression node: `{ fn: "<name>", args: [...] }`.
 * The uniform, single validated path for pure transforms (round/upper/join/…).
 * Structurally a `Json` object already, so it needs no union extension; this
 * named shape documents the contract. Dispatch is by an explicit name
 * allow-list (`ALLOWED_FNS`); any unknown name fails closed in the evaluator.
 * INTERNAL — never hand-authored (authors use the GUI; raw view is the escape
 * hatch).
 */
export interface FnExpr {
  fn: string;
  args: LogicNode[];
}

/** Allow-listed pure function names. Anything else is rejected (fail closed). */
export const ALLOWED_FNS = new Set<string>([
  'round',
  'floor',
  'ceil',
  'abs',
  'min',
  'max',
  'length',
  'upper',
  'lower',
  'trim',
  'join',
  'toNumber',
  'toString',
]);

/**
 * The kind of non-deterministic value an effect records ONCE into the
 * playthrough log: a player input (`capture`), an RNG draw (`roll`), or a
 * clock read (`timer`). The recorded VALUE — not the call — is stored, so
 * replay re-reads it instead of re-computing (record-once determinism).
 */
export type RecordKind = 'capture' | 'roll' | 'timer';

/** Evaluation context: the curated, read-only namespace. */
export interface EvalContext {
  /**
   * Variable values + implicit state. Implicit state lives under reserved
   * keys, e.g. `_visits` (Record<nodeId, number>), `_visited`, `_path`,
   * `_choices`. Resolved by dot-path (`_visits.soc_floor`).
   */
  vars: Record<string, unknown>;
  /**
   * The recorded input/RNG/time value for THIS step, read by a `capture`
   * action's `from:'eventValue'` source. Recorded once into the RUN log so
   * replay re-reads the same value instead of re-prompting — keeping the
   * evaluator namespace pure and the playthrough deterministic. Validation /
   * coercion of this untrusted value happens at the input sink (the player),
   * never here.
   */
  eventValue?: unknown;
  /**
   * Controlled, seeded RNG draw source for a `roll` effect during LIVE play.
   * DELIBERATELY absent on the replay path — so reconstruction from the log can
   * never reach an uncontrolled source (no `Math.random`/`Date.now`). A roll
   * only draws from here when it has no recorded value yet.
   */
  rng?: () => number;
  /**
   * Once-recorded values for THIS step, keyed by effect/capture id. Present on
   * REPLAY: `roll`/`capture` re-read their stored value instead of re-drawing,
   * which is what makes rebuild-from-log bit-for-bit deterministic.
   */
  recorded?: Record<string, unknown>;
  /**
   * Sink the log layer wires so a freshly drawn/captured value gets stamped
   * into the step payload exactly once. Called on live play, never on replay.
   */
  onRecord?: (id: string, value: unknown, kind: RecordKind) => void;
}

/** Mutations ("the do"). Value sides are themselves expression ASTs. */
export type Action =
  | { type: 'set'; var: string; value: LogicNode }
  | { type: 'inc'; var: string; value?: LogicNode } // default +1
  | { type: 'dec'; var: string; value?: LogicNode } // default -1
  | { type: 'toggle'; var: string }
  | { type: 'setFlag'; var: string }
  | { type: 'clearFlag'; var: string }
  | { type: 'add'; var: string; value: LogicNode } // append to list
  | { type: 'remove'; var: string; value: LogicNode } // remove from list
  | { type: 'clamp'; var: string; min: LogicNode; max: LogicNode }
  // assign-from-event-payload: the one write whose value comes from OUTSIDE
  // the namespace (player input/RNG/time). Reads ctx.eventValue, recorded once
  // into the RUN so replay is deterministic.
  | { type: 'capture'; var: string; from: 'eventValue' }
  // record-once RNG: draws a controlled, seeded integer in [min,max] (inclusive,
  // default 1..6), writes it into `var`, and records the drawn VALUE into the
  // step payload so replay re-reads it instead of re-rolling. `id` keys the
  // record (defaults to `var`). With no rng and no recorded value it is a no-op
  // (fail closed) — it can never reach an uncontrolled source.
  | { type: 'roll'; var: string; min?: LogicNode; max?: LogicNode; id?: string };

export class LogicError extends Error {}

/** Limits enforced on every AST (untrusted-input safety). */
export const MAX_DEPTH = 64;
export const MAX_NODES = 2000;

/** Allow-listed operators. Anything else is rejected (no `eval`, no iteration). */
export const ALLOWED_OPS = new Set<string>([
  'var',
  '==',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  'and',
  'or',
  'not',
  '!',
  'in',
  'contains',
  'isEmpty',
  'count', // length of a list/string (alias: 'length') — cardinality for multi-select / "N of M"
  'length',
  'between',
  'if',
  '+',
  '-',
  '*',
  '/',
  '%',
  'min',
  'max',
]);

/** Reserved keys rejected during var resolution (proto-pollution guard). */
export const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

/**
 * Prefix marking engine-maintained, author-READ-ONLY keys (`_visits`,
 * `_visited`, `_path`, `_choices`, …). These are projections of the RUN log,
 * folded into the read namespace — an action that tries to write one is
 * rejected so authored state can never clobber implicit state.
 */
export const RESERVED_PREFIX = '_';
