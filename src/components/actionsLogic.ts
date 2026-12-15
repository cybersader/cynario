/**
 * Pure verb<->Action logic for ActionsEditor.svelte. Extracted (like
 * conditionLogic.ts) so verb metadata, emit, and round-trip are unit-testable
 * without a component harness.
 *
 * An Action IS the canonical AST the engine executes (see lib/logic/types.ts).
 * This module owns the EDITOR'S view of those actions: the friendly verb table,
 * pill-vs-card classification, constructing a well-formed Action per verb,
 * switching verbs while preserving operands, reordering, and rendering a
 * one-line sentence for the numbered pill.
 *
 * Scope: the 10 author-facing verbs (set/inc/dec/toggle/setFlag/clearFlag +
 * add/remove/clamp/roll). `capture` is intentionally absent — it ships as the
 * capture-as-verb gesture in Slice B2, not as a hand-pickable verb here.
 */
import { uuid } from '@/lib/uuid';
import type { Action, LogicNode } from '@/lib/logic/types';
import type { ScenarioVariable } from '@/types/scenario';
import { safeEmitFormula } from '@/lib/logic/formula';

/** How many value slots a verb carries (drives pill vs form-card). */
export type VerbShape = 'none' | 'value' | 'range';

export interface VerbDef {
  type: Action['type'];
  /** Friendly label shown in the verb picker. */
  label: string;
  shape: VerbShape;
  /**
   * Multi-field verbs ([min,max]) expand into a small form-card; single-field
   * verbs stay one-line pills even while editing. `card === (shape==='range')`
   * today, but kept explicit so a future single-field card stays expressible.
   */
  card: boolean;
}

/** The author-facing verbs, in pill run-order menu order. `capture` excluded. */
export const VERBS: VerbDef[] = [
  { type: 'set', label: 'set to', shape: 'value', card: false },
  { type: 'inc', label: 'add', shape: 'value', card: false },
  { type: 'dec', label: 'subtract', shape: 'value', card: false },
  { type: 'add', label: 'add to list', shape: 'value', card: false },
  { type: 'remove', label: 'remove from list', shape: 'value', card: false },
  { type: 'toggle', label: 'toggle', shape: 'none', card: false },
  { type: 'setFlag', label: 'turn on', shape: 'none', card: false },
  { type: 'clearFlag', label: 'turn off', shape: 'none', card: false },
  { type: 'clamp', label: 'clamp', shape: 'range', card: true },
  { type: 'roll', label: 'roll', shape: 'range', card: true },
];

const VERB_MAP: Map<Action['type'], VerbDef> = new Map(VERBS.map((v) => [v.type, v]));

export const verbDef = (type: Action['type']): VerbDef | undefined => VERB_MAP.get(type);
export const verbLabel = (type: Action['type']): string => VERB_MAP.get(type)?.label ?? type;
export const verbShape = (type: Action['type']): VerbShape => VERB_MAP.get(type)?.shape ?? 'value';
/** Multi-field verbs render as a form-card on expand; everything else is a pill. */
export const isCard = (type: Action['type']): boolean => VERB_MAP.get(type)?.card ?? false;
export const needsValue = (type: Action['type']): boolean => verbShape(type) === 'value';

export const varType = (
  variables: ScenarioVariable[],
  id: string
): ScenarioVariable['type'] | undefined => variables.find((v) => v.id === id)?.type;

/** A numeric operand is expected for number vars and the arithmetic verbs. */
export function numericOperand(
  variables: ScenarioVariable[],
  type: Action['type'],
  varId: string
): boolean {
  if (type === 'inc' || type === 'dec' || type === 'clamp' || type === 'roll') return true;
  return varType(variables, varId) === 'number';
}

/** Type-appropriate empty operand for a freshly created / re-typed action. */
export function defaultValueFor(variables: ScenarioVariable[], varId: string): LogicNode {
  return varType(variables, varId) === 'string' ? '' : 0;
}

/**
 * Mint a unique record key for a record-once effect (`roll`; `capture` once it
 * ships as a hand-pickable verb). The engine keys a step's record map by the
 * effect's `id`, falling back to `var` for legacy id-less effects (see
 * evaluate.ts `applyActions`). Assigning a fresh id at authoring time is what
 * makes two rolls in one scene addressable as DISTINCT records — without it
 * they collide on `var`, the later draw overwrites the earlier, and the seeded
 * RNG stream position desyncs on replay (replay-log-contract.md §2). Stable
 * once assigned: changeVar/changeValue/changeRange preserve it via spread.
 */
const newRecordId = (): string => `rec-${uuid()}`;

/** Construct a well-formed Action for `type` over `varId` (exact AST shapes). */
export function makeAction(
  variables: ScenarioVariable[],
  type: Action['type'],
  varId: string
): Action {
  switch (verbShape(type)) {
    case 'none':
      return { type, var: varId } as Action;
    case 'range':
      // clamp/roll: [min,max] expression operands. roll defaults to a 1..6 die
      // and gets a unique record key (roll is record-once — see newRecordId).
      return {
        type,
        var: varId,
        min: type === 'roll' ? 1 : 0,
        max: type === 'roll' ? 6 : 0,
        ...(type === 'roll' ? { id: newRecordId() } : {}),
      } as Action;
    default:
      return { type, var: varId, value: defaultValueFor(variables, varId) } as Action;
  }
}

/** First-var default effect for the "+ effect" affordance. */
export function newAction(variables: ScenarioVariable[]): Action {
  return makeAction(variables, 'inc', variables[0]?.id ?? '');
}

/**
 * Switch an action's verb, preserving the variable and any compatible operand.
 * value<->value carries `value`; range<->range carries `min`/`max`; crossing
 * shapes seeds fresh defaults so the emitted AST is always well-formed.
 */
export function changeVerb(variables: ScenarioVariable[], a: Action, type: Action['type']): Action {
  const v = a.var;
  switch (verbShape(type)) {
    case 'none':
      return { type, var: v } as Action;
    case 'range': {
      const min = 'min' in a ? (a as { min: LogicNode }).min : type === 'roll' ? 1 : 0;
      const max = 'max' in a ? (a as { max: LogicNode }).max : type === 'roll' ? 6 : 0;
      // Switching TO roll mints a fresh record key (preserving an existing one
      // if `a` was already a roll); clamp is deterministic and carries none, so
      // it is never propagated onto a clamp.
      if (type === 'roll') {
        const prior = (a as { id?: unknown }).id;
        const id = typeof prior === 'string' && prior.length > 0 ? prior : newRecordId();
        return { type, var: v, min, max, id } as Action;
      }
      return { type, var: v, min, max } as Action;
    }
    default: {
      const value =
        'value' in a && (a as { value?: LogicNode }).value !== undefined
          ? (a as { value: LogicNode }).value
          : defaultValueFor(variables, v);
      return { type, var: v, value } as Action;
    }
  }
}

/** Change only the target variable, keeping the verb + operands. */
export function changeVar(a: Action, varId: string): Action {
  return { ...a, var: varId } as Action;
}

/** Replace the single value operand (from a FormulaField), falling back safe. */
export function changeValue(
  variables: ScenarioVariable[],
  a: Action,
  ast: LogicNode | undefined
): Action {
  const value = ast ?? (numericOperand(variables, a.type, a.var) ? 0 : '');
  return { ...a, value } as Action;
}

/**
 * Replace a range operand (`min` or `max`) for clamp/roll. Clearing the field
 * leaves it UNSET (undefined) — never coerced to 0. `roll` min/max are optional
 * (the engine falls back to its default range), and `clamp` no-ops fail-closed
 * on a non-number bound; coercing a cleared field to 0 would silently lock a
 * roll to [1,1] or clamp toward 0.
 */
export function changeRange(a: Action, which: 'min' | 'max', ast: LogicNode | undefined): Action {
  return { ...a, [which]: ast } as Action;
}

/** Immutable reorder used by drag + the mobile up/down fallback. */
export function move<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items;
  }
  const next = [...items];
  const [m] = next.splice(from, 1);
  next.splice(to, 0, m);
  return next;
}

/** Render an operand for the pill sentence (formula text; with a label for an unset value). */
function operandText(v: LogicNode | undefined): string {
  const s = safeEmitFormula(v);
  return s === '' ? 'None' : s;
}

/**
 * One-line sentence for the numbered pill, e.g. "add 1 to score" or
 * "roll 1-6 -> loot". Pure prose; the engine never reads this.
 */
export function summarize(a: Action): string {
  const v = a.var || '(unnamed variable)';
  switch (a.type) {
    case 'set':
      return `set ${v} to ${operandText(a.value)}`;
    case 'inc':
      return `add ${operandText(a.value)} to ${v}`;
    case 'dec':
      return `subtract ${operandText(a.value)} from ${v}`;
    case 'add':
      return `add ${operandText(a.value)} to list ${v}`;
    case 'remove':
      return `remove ${operandText(a.value)} from list ${v}`;
    case 'toggle':
      return `toggle ${v}`;
    case 'setFlag':
      return `turn on ${v}`;
    case 'clearFlag':
      return `turn off ${v}`;
    case 'clamp':
      return `clamp ${v} between ${operandText(a.min)} and ${operandText(a.max)}`;
    case 'roll':
      return `roll ${operandText(a.min)} to ${operandText(a.max)} → ${v}`;
    default:
      return v;
  }
}
