/**
 * Lens remediation — the plain-language "how to reveal it" sentence for an R4
 * why-verdict, DERIVED (never baked) from the verdict's falsy operands. Pure +
 * unit-tested, mirroring lensTrace's presentation-only stance: the sentence is
 * recomputed per state and differs per verdict, so it is DATA, not a static
 * legend (the declutter reconciliation).
 *
 * The R4 HYBRID renders this at rest, in neutral tokens — so a novice meets the
 * remediation without clicking (the "dead data" the R4 review flagged). See
 * knowledge-base/01-working/dd-2026-07-03-r4-lens-presentation-options.md §4
 * (the lensRemediation spec) + the hybrid recommendation §5.
 */
import type { LogicNode, Json } from '@/lib/logic/types';
import type { LensVerdict, TraceInput } from '@/lib/runtime/lensTrace';

/** Comparison operator → the plain word used in "set X <word> N". */
const OP_WORD: Record<string, string> = {
  '>': 'above',
  '>=': 'at least',
  '<': 'below',
  '<=': 'at most',
  '==': 'to',
  '=': 'to',
};

function opOf(node: LogicNode): string | null {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return null;
  const keys = Object.keys(node);
  return keys.length === 1 ? keys[0] : null;
}
function argsOf(node: LogicNode, op: string): LogicNode[] {
  const raw = (node as Record<string, Json>)[op];
  return Array.isArray(raw) ? raw : [raw];
}
function asVar(node: LogicNode): string | null {
  if (opOf(node) !== 'var') return null;
  const raw = (node as Record<string, Json>).var;
  const path = Array.isArray(raw) ? raw[0] : raw;
  return typeof path === 'string' ? path : null;
}
const isLiteral = (v: LogicNode): boolean =>
  v === null ||
  typeof v !== 'object' ||
  (typeof v === 'object' &&
    !('var' in (v as object)) &&
    !Array.isArray(v) &&
    Object.keys(v as object).length === 0);

/** Plain rendering of a literal operand inside a sentence (bool → on/off). */
function plainValue(v: LogicNode): string {
  if (v === true) return 'on';
  if (v === false) return 'off';
  if (typeof v === 'string') return v;
  return String(v);
}

/**
 * The imperative fix for ONE falsy operand: "set score above 10", "turn passed
 * on", "turn locked off", "set severity to one of High, Critical". Null when the
 * operand's shape isn't mappable (caller falls soft to "change <expr>").
 */
function actionPhrase(input: TraceInput): string | null {
  const node = input.node;
  const op = opOf(node);
  if (op === null) return null;

  // bare boolean read `{var}` (false) → turn it on
  if (op === 'var') {
    const v = asVar(node);
    return v ? `turn ${v} on` : null;
  }
  const args = argsOf(node, op);
  // negation `{not|!:[{var}]}` deciding → turn the inner var off
  if (op === 'not' || op === '!') {
    const v = asVar(args[0]);
    return v ? `turn ${v} off` : null;
  }
  const lhs = asVar(args[0]);
  if (!lhs) return null; // LHS isn't a bare var (expression LHS) — unmappable
  // `{==:[{var}, bool]}` → on/off
  if (op === '==' && typeof args[1] === 'boolean') {
    return `turn ${lhs} ${args[1] ? 'on' : 'off'}`;
  }
  // scalar comparison against a literal → set X <word> N
  if (OP_WORD[op] !== undefined && typeof args[1] !== 'object') {
    return `set ${lhs} ${OP_WORD[op]} ${plainValue(args[1])}`;
  }
  // membership `{in:[{var}, [values]]}` → set X to one of …
  if (op === 'in' && Array.isArray(args[1])) {
    const vals = (args[1] as LogicNode[]).filter(isLiteral).map(plainValue);
    if (!vals.length) return null;
    return `set ${lhs} to ${vals.length === 1 ? vals[0] : `one of ${vals.join(', ')}`}`;
  }
  return null;
}

/** The verdict-appropriate tail: reveal a hidden choice, enable a disabled one, take a branch. */
function tailFor(v: LensVerdict): string {
  if (v.kind === 'branch') return 'to take this branch';
  if (!v.visible) return 'to reveal it';
  return 'to enable it';
}

const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The remediation sentence for a verdict, or null when nothing is blocked (a
 * visible/enabled/taken thing needs no fix). A disabled choice with an author
 * `reason` returns the reason verbatim (honest, no synthesised fix). Otherwise
 * it synthesises from the FIRST falsy operand (an AND's first blocker; for an
 * OR, fixing any one suffices, so the first is a correct single step), falling
 * soft to "Change <expr> …" when the operand shape isn't mappable.
 */
export function remediationFor(v: LensVerdict): string | null {
  const blocked = v.kind === 'branch' ? !v.enabled : !v.visible || !v.enabled;
  if (!blocked) return null;
  // a disabled choice with an author reason: the reason IS the remediation.
  if (v.kind === 'choice' && v.visible && !v.enabled && v.reason) return v.reason;

  const tail = tailFor(v);
  const decided = (v.inputs ?? []).find((i) => !i.truthy);
  if (!decided) {
    return v.condition ? `Change ${v.condition} ${tail}.` : null;
  }
  const phrase = actionPhrase(decided);
  return phrase ? `${cap(phrase)} ${tail}.` : `Change ${decided.expr} ${tail}.`;
}
