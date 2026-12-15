/**
 * Pure clause<->AST logic for ConditionBuilder.svelte. Extracted so it can be
 * unit-tested without a component harness.
 *
 * A clause is `var op value`. The VALUE side (`a`, and `b` for ranges) is a
 * LogicNode operand — a literal, a `{var}`, or an expression like
 * `{fn:'min',args:[…]}`. Storing the operand as an AST (not a string) is what
 * lets a function-valued operand round-trip through the structured GUI instead
 * of dumping the whole guard into raw-JSON mode.
 */
import type { LogicNode } from '@/lib/logic/types';
import type { ScenarioVariable, VarType } from '@/types/scenario';

export type Join = 'all' | 'any';
export type Clause = { varId: string; op: string; a: LogicNode; b: LogicNode };

/** `val`: how many operands the clause needs ('none' | 'one' | 'range' | 'set'). */
export type OpDef = { op: string; label: string; val: 'none' | 'one' | 'range' | 'set' };

export const OPS: Record<VarType, OpDef[]> = {
  number: [
    { op: '>', label: 'is greater than', val: 'one' },
    { op: '>=', label: 'is at least', val: 'one' },
    { op: '<', label: 'is less than', val: 'one' },
    { op: '<=', label: 'is at most', val: 'one' },
    { op: '==', label: 'equals', val: 'one' },
    { op: '!=', label: 'is not', val: 'one' },
    { op: 'between', label: 'is between', val: 'range' },
  ],
  string: [
    { op: '==', label: 'equals', val: 'one' },
    { op: '!=', label: 'is not', val: 'one' },
    { op: 'in', label: 'is any of', val: 'set' },
    { op: 'contains', label: 'contains', val: 'one' },
    { op: 'isEmpty', label: 'is empty', val: 'none' },
    { op: 'notEmpty', label: 'is not empty', val: 'none' },
  ],
  enum: [
    { op: '==', label: 'is', val: 'one' },
    { op: '!=', label: 'is not', val: 'one' },
    { op: 'in', label: 'is any of', val: 'set' },
  ],
  boolean: [
    { op: 'isTrue', label: 'is on', val: 'none' },
    { op: 'isFalse', label: 'is off', val: 'none' },
  ],
  list: [
    { op: 'contains', label: 'includes', val: 'one' },
    { op: 'countGte', label: 'has at least', val: 'one' },
    { op: 'countGt', label: 'has more than', val: 'one' },
    { op: 'countLt', label: 'has fewer than', val: 'one' },
    { op: 'countEq', label: 'has exactly', val: 'one' },
    { op: 'isEmpty', label: 'is empty', val: 'none' },
    { op: 'notEmpty', label: 'is not empty', val: 'none' },
  ],
};

export const varType = (variables: ScenarioVariable[], id: string): VarType =>
  variables.find((v) => v.id === id)?.type ?? 'number';
export const opsFor = (variables: ScenarioVariable[], id: string): OpDef[] =>
  OPS[varType(variables, id)] ?? OPS.number;
export const opDef = (variables: ScenarioVariable[], id: string, op: string): OpDef | undefined =>
  opsFor(variables, id).find((o) => o.op === op);
export const enumOptions = (variables: ScenarioVariable[], id: string): string[] =>
  variables.find((v) => v.id === id)?.enumValues ?? [];

/** A numeric-literal operand is expected for number vars, counts, and ranges. */
export const numeric = (variables: ScenarioVariable[], id: string, op: string): boolean =>
  varType(variables, id) === 'number' || op.startsWith('count') || op === 'between';

/** Default operand when a clause is created or its variable/op changes. */
export function defaultOperand(variables: ScenarioVariable[], id: string, op: string): LogicNode {
  if (op === 'in') return []; // membership: the operand is a SET of values
  if (varType(variables, id) === 'enum') return enumOptions(variables, id)[0] ?? '';
  return numeric(variables, id, op) ? 0 : '';
}

// ---- AST emit ----
export function clauseToAst(c: Clause): LogicNode {
  const v: LogicNode = { var: c.varId };
  switch (c.op) {
    case 'isEmpty':
      return { isEmpty: [v] };
    case 'notEmpty':
      return { not: [{ isEmpty: [v] }] };
    case 'isTrue':
      return { '==': [v, true] };
    case 'isFalse':
      return { '==': [v, false] };
    case 'between':
      return { between: [v, c.a, c.b] };
    case 'in':
      return { in: [v, Array.isArray(c.a) ? c.a : []] };
    case 'contains':
      return { contains: [v, c.a] };
    case 'countGt':
      return { '>': [{ count: v }, c.a] };
    case 'countGte':
      return { '>=': [{ count: v }, c.a] };
    case 'countLt':
      return { '<': [{ count: v }, c.a] };
    case 'countEq':
      return { '==': [{ count: v }, c.a] };
    default:
      return { [c.op]: [v, c.a] };
  }
}

export function emitGuard(join: Join, cs: Clause[]): LogicNode | undefined {
  const valid = cs.filter((c) => c.varId);
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return clauseToAst(valid[0]);
  return { [join === 'all' ? 'and' : 'or']: valid.map(clauseToAst) };
}

// ---- AST parse (canonical shapes only; null = needs raw mode) ----
const isObj = (n: unknown): n is Record<string, LogicNode> =>
  typeof n === 'object' && n !== null && !Array.isArray(n);
const varOf = (n: unknown): string | null => (isObj(n) && typeof n.var === 'string' ? n.var : null);
const numOf = (n: unknown): LogicNode => (typeof n === 'number' ? n : 0);

export function parseClause(n: LogicNode): Clause | null {
  if (!isObj(n)) return null;
  const key = Object.keys(n)[0];
  const arg = n[key];
  const args = Array.isArray(arg) ? arg : [arg];
  const lhs = args[0];
  const lv = varOf(lhs);

  // Bare read: `{var:x}` used directly IS a truthiness guard ("if x") — the
  // commonest simple condition ("if passed"). Represent it as the is-true
  // clause so it edits visually instead of ejecting to raw JSON; re-emit
  // canonicalises to `{==:[{var},true]}` (semantically identical). The op stays
  // in the boolean vocabulary — a bare read of a non-boolean var is vanishingly
  // rare and mirrors the existing `==true`→isTrue handling (also untyped here).
  if (key === 'var' && typeof n.var === 'string') {
    return { varId: n.var, op: 'isTrue', a: '', b: '' };
  }

  if (key === 'isEmpty' && lv) return { varId: lv, op: 'isEmpty', a: '', b: '' };
  if (key === 'not' && isObj(args[0]) && Object.keys(args[0])[0] === 'isEmpty') {
    const inner = (args[0] as Record<string, LogicNode>).isEmpty;
    const iv = varOf(Array.isArray(inner) ? inner[0] : inner);
    if (iv) return { varId: iv, op: 'notEmpty', a: '', b: '' };
  }
  // Negated bare read: `{not:[{var:x}]}` / `{"!":[{var:x}]}` → is-false (the
  // inverse of the bare-read case above; re-emits as `{==:[{var},false]}`).
  if ((key === 'not' || key === '!') && varOf(args[0])) {
    return { varId: varOf(args[0]) as string, op: 'isFalse', a: '', b: '' };
  }
  if (key === 'between' && lv)
    return { varId: lv, op: 'between', a: numOf(args[1]), b: numOf(args[2]) };
  // membership: `{in:[{var}, [values]]}` — "is any of". The operand is the SET
  // (kept as-is so string/number/enum members all round-trip).
  if (key === 'in' && lv)
    return { varId: lv, op: 'in', a: Array.isArray(args[1]) ? args[1] : [], b: '' };
  // count comparison: {cmp:[{count:{var}}, n]}
  if (['>', '>=', '<', '=='].includes(key) && isObj(lhs) && Object.keys(lhs)[0] === 'count') {
    const cArg = (lhs as Record<string, LogicNode>).count;
    const cv = varOf(Array.isArray(cArg) ? cArg[0] : cArg);
    if (cv) {
      const map: Record<string, string> = {
        '>': 'countGt',
        '>=': 'countGte',
        '<': 'countLt',
        '==': 'countEq',
      };
      return { varId: cv, op: map[key], a: args[1] ?? 0, b: '' };
    }
  }
  if (key === '==' && lv && typeof args[1] === 'boolean')
    return { varId: lv, op: args[1] ? 'isTrue' : 'isFalse', a: '', b: '' };
  // generic comparison — the operand (args[1]) is kept AS AN AST, so a
  // function/expression operand survives the round-trip.
  if (['==', '!=', '>', '>=', '<', '<=', 'contains'].includes(key) && lv)
    return { varId: lv, op: key, a: args[1] ?? '', b: '' };
  return null;
}

export function parseGuard(n: LogicNode | undefined): { join: Join; clauses: Clause[] } | null {
  if (n === undefined || n === null || n === '') return { join: 'all', clauses: [] };
  if (isObj(n) && (Object.keys(n)[0] === 'and' || Object.keys(n)[0] === 'or')) {
    const join: Join = Object.keys(n)[0] === 'and' ? 'all' : 'any';
    const parts = n[Object.keys(n)[0]];
    if (!Array.isArray(parts)) return null;
    const clauses = parts.map(parseClause);
    if (clauses.some((c) => c === null)) return null;
    return { join, clauses: clauses as Clause[] };
  }
  const c = parseClause(n);
  return c ? { join: 'all', clauses: [c] } : null;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Nested AND/OR condition groups (graduated settings.conditionGroups path).
 *
 * The engine (evaluate.ts) already evaluates arbitrarily nested {and:[…]} /
 * {or:[…]} ASTs; the flat all/any model above is the depth-1 special case. This
 * tree model round-trips ANY nesting depth through the GUI: a group is an
 * all/any joiner over children, and a child is either a leaf clause (the same
 * `Clause` the flat builder edits) or another group. Indentation IS the
 * grouping — there are no parentheses in the AST or the UI.
 *
 * emitGroup is deliberately byte-compatible with emitGuard for the depth-1
 * case (0 children → undefined, 1 → the bare clause, N → {and|or:[…]}), so
 * flipping the flag on/off never rewrites a simple guard's emitted AST.
 * ──────────────────────────────────────────────────────────────────────────── */

/** A leaf comparison inside a group (wraps the flat `Clause`). */
export type ClauseNode = { kind: 'clause'; clause: Clause };
/** An all/any joiner over child nodes (clauses and/or nested groups). */
export type GroupNode = { kind: 'group'; join: Join; children: CondNode[] };
/** A node in the condition tree: a leaf clause or a nested group. */
export type CondNode = ClauseNode | GroupNode;

const andOrKey = (n: unknown): 'and' | 'or' | null => {
  if (!isObj(n)) return null;
  const k = Object.keys(n)[0];
  return k === 'and' || k === 'or' ? k : null;
};

/** Parse an AST node into a clause- or group-node; null if unrepresentable. */
export function parseCondNode(n: LogicNode): CondNode | null {
  const k = andOrKey(n);
  if (k) {
    const parts = (n as Record<string, LogicNode>)[k];
    if (!Array.isArray(parts)) return null;
    const children: CondNode[] = [];
    for (const p of parts) {
      const child = parseCondNode(p);
      if (child === null) return null; // one un-parseable branch → bail to raw
      children.push(child);
    }
    return { kind: 'group', join: k === 'and' ? 'all' : 'any', children };
  }
  const c = parseClause(n);
  return c ? { kind: 'clause', clause: c } : null;
}

/**
 * Parse a whole guard into a ROOT group. A bare clause becomes an ALL group
 * with a single child (mirrors parseGuard); an empty guard is an empty ALL
 * group. Returns null only when some branch can't be represented (→ raw mode).
 */
export function parseGroup(n: LogicNode | undefined): GroupNode | null {
  if (n === undefined || n === null || n === '')
    return { kind: 'group', join: 'all', children: [] };
  const node = parseCondNode(n);
  if (node === null) return null;
  return node.kind === 'group' ? node : { kind: 'group', join: 'all', children: [node] };
}

/** Emit a single node; undefined when it contributes nothing (empty/blank). */
export function emitNode(node: CondNode): LogicNode | undefined {
  if (node.kind === 'clause') return node.clause.varId ? clauseToAst(node.clause) : undefined;
  return emitGroup(node);
}

/**
 * Emit a group as nested and/or AST. Byte-compatible with emitGuard for the
 * depth-1 case: empty → undefined, one live child → that child unwrapped,
 * otherwise {and|or:[…]}. Empty subgroups collapse away.
 */
export function emitGroup(g: GroupNode): LogicNode | undefined {
  const parts: LogicNode[] = [];
  for (const child of g.children) {
    const ast = emitNode(child);
    if (ast !== undefined) parts.push(ast);
  }
  if (parts.length === 0) return undefined;
  if (parts.length === 1) return parts[0];
  return { [g.join === 'all' ? 'and' : 'or']: parts };
}

/** A fresh default clause for the first declared variable. */
export function newClause(variables: ScenarioVariable[]): Clause {
  const vid = variables[0]?.id ?? '';
  const op = opsFor(variables, vid)[0].op;
  return { varId: vid, op, a: defaultOperand(variables, vid, op), b: 0 };
}
export const newClauseNode = (variables: ScenarioVariable[]): ClauseNode => ({
  kind: 'clause',
  clause: newClause(variables),
});
/** A fresh nested subgroup — defaults to ANY (OR) (the common OR-within-AND). */
export const newGroupNode = (variables: ScenarioVariable[]): GroupNode => ({
  kind: 'group',
  join: 'any',
  children: [newClauseNode(variables)],
});
