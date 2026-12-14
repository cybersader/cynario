/**
 * Free-text formula <-> LogicNode AST bridge for the authoring UI.
 *
 * Authors type expressions as readable formulas (`score >= 30`, `min(hp, 10)`);
 * this module turns that text into our validated AST and back. It is the
 * authoring sugar layer — it NEVER widens the security boundary:
 *
 *  - Parsing is done by jsep (MIT, ~5KB), which ONLY tokenises into an AST and
 *    never evaluates. No `eval` / `Function` / `with` is ever reached.
 *  - jsep's AST is mapped to OUR AST through a strict ALLOW-LIST. Any construct
 *    that is not explicitly allowed (computed member access, unknown operator,
 *    unknown function, assignment, sequence, `this`, unary `+`/`~`, …) throws a
 *    `FormulaError` (fail closed).
 *  - The mapped AST is ALWAYS run through `validateAst` before being returned.
 *    The authoritative security gate stays `validateAst` + the evaluator.
 *
 * `emitFormula` is the inverse: it renders an allow-listed AST back to formula
 * text so existing ASTs round-trip into the field.
 */
import jsep from 'jsep';
import {
  type Json,
  type LogicNode,
  ALLOWED_FNS,
  FORBIDDEN_KEYS,
} from './types';
import { validateAst } from './evaluate';

/** Thrown for any text/AST that is unparseable or not on the allow-list. */
export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

/** Hard cap on raw input length — a cheap guard before jsep ever runs. */
const MAX_FORMULA_LENGTH = 1000;

// ── allow-listed operator mappings (jsep operator string -> our op key) ──────
// `===`/`!==` fold to our `==`/`!=` (the evaluator compares strictly anyway);
// everything not listed here (bitwise, `**`, `??`, shifts, …) fails closed.
const BINARY_OP_MAP: Record<string, string> = {
  '==': '==',
  '===': '==',
  '!=': '!=',
  '!==': '!=',
  '>': '>',
  '>=': '>=',
  '<': '<',
  '<=': '<=',
  '+': '+',
  '-': '-',
  '*': '*',
  '/': '/',
  '%': '%',
};
// jsep emits `&&`/`||` as BinaryExpression; they map to our boolean ops.
const LOGICAL_OP_MAP: Record<string, 'and' | 'or'> = {
  '&&': 'and',
  '||': 'or',
};

type JsepNode = jsep.Expression;

/** A dotted variable path, with every segment checked against FORBIDDEN_KEYS. */
function mapVar(name: string): LogicNode {
  if (FORBIDDEN_KEYS.has(name)) throw new FormulaError(`"${name}" is not allowed`);
  return { var: name };
}

/** Flatten a NON-computed member chain (`a.b.c`) to a dotted var path. */
function memberPath(node: jsep.MemberExpression): string {
  const segs: string[] = [];
  let cur: JsepNode = node;
  while (cur.type === 'MemberExpression') {
    const m = cur as jsep.MemberExpression;
    if (m.computed) throw new FormulaError('computed member access (a[b]) is not allowed');
    const prop = m.property as JsepNode;
    if (prop.type !== 'Identifier') throw new FormulaError('invalid property access');
    const pn = (prop as jsep.Identifier).name;
    if (FORBIDDEN_KEYS.has(pn)) throw new FormulaError(`property "${pn}" is not allowed`);
    segs.unshift(pn);
    cur = m.object as JsepNode;
  }
  if (cur.type !== 'Identifier') throw new FormulaError('invalid property access');
  const head = (cur as jsep.Identifier).name;
  if (FORBIDDEN_KEYS.has(head)) throw new FormulaError(`"${head}" is not allowed`);
  segs.unshift(head);
  return segs.join('.');
}

/** Map one jsep node to our AST via the allow-list; throw on anything else. */
function mapNode(node: JsepNode): LogicNode {
  switch (node.type) {
    case 'Literal': {
      const v = (node as jsep.Literal).value;
      if (v instanceof RegExp) throw new FormulaError('regular expressions are not allowed');
      return v as Json;
    }
    case 'Identifier':
      return mapVar((node as jsep.Identifier).name);
    case 'MemberExpression':
      return { var: memberPath(node as jsep.MemberExpression) };
    case 'UnaryExpression': {
      const u = node as jsep.UnaryExpression;
      if (!u.prefix) throw new FormulaError('postfix operators are not allowed');
      const arg = mapNode(u.argument as JsepNode);
      if (u.operator === '-') return { '-': [arg] };
      if (u.operator === '!') return { '!': [arg] };
      throw new FormulaError(`unary operator "${u.operator}" is not allowed`);
    }
    case 'BinaryExpression': {
      const b = node as jsep.BinaryExpression;
      const left = mapNode(b.left as JsepNode);
      const right = mapNode(b.right as JsepNode);
      const logical = LOGICAL_OP_MAP[b.operator];
      if (logical) return { [logical]: [left, right] };
      const op = BINARY_OP_MAP[b.operator];
      if (!op) throw new FormulaError(`operator "${b.operator}" is not allowed`);
      return { [op]: [left, right] };
    }
    case 'ConditionalExpression': {
      const c = node as jsep.ConditionalExpression;
      return {
        if: [
          mapNode(c.test as JsepNode),
          mapNode(c.consequent as JsepNode),
          mapNode(c.alternate as JsepNode),
        ],
      };
    }
    case 'CallExpression': {
      const call = node as jsep.CallExpression;
      const callee = call.callee as JsepNode;
      if (callee.type !== 'Identifier') {
        throw new FormulaError('only direct function calls (name(...)) are allowed');
      }
      const name = (callee as jsep.Identifier).name;
      if (!ALLOWED_FNS.has(name)) throw new FormulaError(`unknown function "${name}"`);
      return { fn: name, args: call.arguments.map((a) => mapNode(a as JsepNode)) };
    }
    case 'ArrayExpression': {
      const arr = node as jsep.ArrayExpression;
      return arr.elements.map((el) => {
        if (el === null) throw new FormulaError('array holes are not allowed');
        return mapNode(el as JsepNode);
      });
    }
    case 'Compound':
    case 'SequenceExpression':
      throw new FormulaError('multiple expressions are not allowed');
    case 'ThisExpression':
      throw new FormulaError('"this" is not allowed');
    default:
      throw new FormulaError(`${node.type} is not allowed`);
  }
}

/**
 * Parse formula text into a validated LogicNode AST.
 * Throws `FormulaError` for empty / unparseable / non-allow-listed input or if
 * the resulting AST fails `validateAst` (depth/size/op/fn caps).
 */
export function parseFormula(text: string): LogicNode {
  const trimmed = text.trim();
  if (trimmed === '') throw new FormulaError('empty formula');
  if (trimmed.length > MAX_FORMULA_LENGTH) throw new FormulaError('formula is too long');

  let tree: JsepNode;
  try {
    tree = jsep(trimmed);
  } catch (e) {
    throw new FormulaError(`couldn't parse: ${(e as Error).message}`);
  }

  let ast: LogicNode;
  try {
    ast = mapNode(tree);
  } catch (e) {
    if (e instanceof FormulaError) throw e;
    throw new FormulaError("couldn't parse this formula");
  }

  const { ok, errors } = validateAst(ast);
  if (!ok) throw new FormulaError(errors[0] ?? 'invalid expression');
  return ast;
}

/** Non-throwing wrapper for live UI feedback. */
export function tryParseFormula(text: string): { ast?: LogicNode; error?: string } {
  try {
    return { ast: parseFormula(text) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'invalid formula' };
  }
}

// ── emit (AST -> formula text) ───────────────────────────────────────────────

/** Operator keys that need wrapping in parens when nested inside another op. */
const WRAP_OPS = new Set([
  'and',
  'or',
  'not',
  '!',
  '==',
  '!=',
  '>',
  '>=',
  '<',
  '<=',
  '+',
  '-',
  '*',
  '/',
  '%',
  'if',
]);
const INFIX_LABEL: Record<string, string> = {
  and: '&&',
  or: '||',
  '==': '==',
  '!=': '!=',
  '>': '>',
  '>=': '>=',
  '<': '<',
  '<=': '<=',
  '+': '+',
  '-': '-',
  '*': '*',
  '/': '/',
  '%': '%',
};

function isWrapNode(n: LogicNode): boolean {
  if (n === null || typeof n !== 'object' || Array.isArray(n)) return false;
  const keys = Object.keys(n);
  return keys.length === 1 && WRAP_OPS.has(keys[0]);
}

function emitChild(n: LogicNode): string {
  const s = emit(n);
  return isWrapNode(n) ? `(${s})` : s;
}

function emit(n: LogicNode): string {
  if (n === null) return 'null';
  const t = typeof n;
  if (t === 'number' || t === 'boolean') return String(n);
  if (t === 'string') return JSON.stringify(n);
  if (Array.isArray(n)) return `[${n.map(emit).join(', ')}]`;
  if (t !== 'object') throw new FormulaError('cannot render value');

  const obj = n as Record<string, Json>;
  if (Object.prototype.hasOwnProperty.call(obj, 'fn')) {
    const name = obj.fn;
    if (typeof name !== 'string') throw new FormulaError('cannot render function');
    const raw = obj.args;
    const args = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
    return `${name}(${args.map(emit).join(', ')})`;
  }

  const keys = Object.keys(obj);
  if (keys.length !== 1) throw new FormulaError('cannot render expression');
  const op = keys[0];
  const raw = obj[op];
  const args = Array.isArray(raw) ? raw : [raw];

  if (op === 'var') {
    // {var:"a.b"} or {var:["a.b", default]} — render the path (default dropped).
    return String(args[0] ?? '');
  }
  if (op === 'not' || op === '!') return `!${emitChild(args[0])}`;
  if (op === 'if') {
    if (args.length === 3) {
      return `${emitChild(args[0])} ? ${emitChild(args[1])} : ${emitChild(args[2])}`;
    }
    throw new FormulaError('cannot render multi-branch if');
  }
  if (op === '-' && args.length === 1) return `-${emitChild(args[0])}`;
  const label = INFIX_LABEL[op];
  if (label) return args.map(emitChild).join(` ${label} `);

  // ops with no infix formula syntax (between/in/contains/isEmpty/count/…) are
  // never produced as a FormulaField operand; fail closed rather than guess.
  throw new FormulaError(`cannot render "${op}" as a formula`);
}

/** Render an allow-listed AST back to formula text. */
export function emitFormula(ast: LogicNode): string {
  return emit(ast);
}

/** Non-throwing emit for the field; returns '' for empty and falls back to JSON. */
export function safeEmitFormula(ast: LogicNode | undefined): string {
  if (ast === undefined) return '';
  try {
    return emitFormula(ast);
  } catch {
    try {
      return JSON.stringify(ast);
    } catch {
      return '';
    }
  }
}

// ── autocomplete metadata (single source of truth for the field) ─────────────

export interface FnSignature {
  name: string;
  sig: string;
  doc: string;
}

/** Signature hints for the 13 allow-listed functions. */
export const FN_SIGNATURES: FnSignature[] = [
  { name: 'round', sig: 'round(number, places?)', doc: 'round to nearest (or N places)' },
  { name: 'floor', sig: 'floor(number)', doc: 'round down' },
  { name: 'ceil', sig: 'ceil(number)', doc: 'round up' },
  { name: 'abs', sig: 'abs(number)', doc: 'absolute value' },
  { name: 'min', sig: 'min(number, …)', doc: 'smallest value' },
  { name: 'max', sig: 'max(number, …)', doc: 'largest value' },
  { name: 'length', sig: 'length(list | text)', doc: 'count of items / characters' },
  { name: 'upper', sig: 'upper(text)', doc: 'UPPERCASE' },
  { name: 'lower', sig: 'lower(text)', doc: 'lowercase' },
  { name: 'trim', sig: 'trim(text)', doc: 'remove surrounding spaces' },
  { name: 'join', sig: 'join(list, sep?)', doc: 'join a list into text' },
  { name: 'toNumber', sig: 'toNumber(value)', doc: 'coerce to a number' },
  { name: 'toString', sig: 'toString(value)', doc: 'coerce to text' },
];

export const FN_SIG_MAP: Map<string, FnSignature> = new Map(
  FN_SIGNATURES.map((s) => [s.name, s])
);

/** Operator tokens offered as tap-friendly completions. */
export const OPERATOR_TOKENS: { token: string; label: string }[] = [
  { token: '+', label: 'add' },
  { token: '-', label: 'subtract' },
  { token: '*', label: 'multiply' },
  { token: '/', label: 'divide' },
  { token: '%', label: 'remainder' },
  { token: '>', label: 'greater than' },
  { token: '>=', label: 'at least' },
  { token: '<', label: 'less than' },
  { token: '<=', label: 'at most' },
  { token: '==', label: 'equals' },
  { token: '!=', label: 'not equal' },
  { token: '&&', label: 'and' },
  { token: '||', label: 'or' },
];
