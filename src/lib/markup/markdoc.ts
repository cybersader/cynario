/**
 * `markdoc` markup parser — Phase 2 implementation.
 *
 * Markdoc is used for PARSING + STRUCTURE ONLY. We never run Markdoc's own
 * transform/variable/function engine to evaluate a binding or condition — that
 * would be a second, un-audited logic surface on untrusted (P2P/imported)
 * content. Instead we walk the parsed Node AST ourselves and route EVERY
 * `{% $var %}` interpolation and `{% if %}` condition through the allow-listed
 * sandbox handed to us on `ctx` (`ctx.evaluate` / `ctx.truthy`).
 *
 * Security invariants (see parser.ts MarkupContext contract):
 *   1. Library = parse/structure only; logic NEVER touches Markdoc's resolver.
 *      Variables/conditions are converted to our LogicNode and evaluated via
 *      `ctx.evaluate` (the 27-op sandbox, src/lib/logic/evaluate.ts).
 *   2. Every interpolated VALUE is `ctx.escape`d BEFORE it becomes markup
 *      (escape-then-render: a value can never inject a tag/attribute).
 *   3. Node types + tags are ALLOW-LISTED here; unknown tags are dropped
 *      (fail closed). Unknown standard nodes degrade to their children.
 *   4. The FINAL step is `ctx.sanitize(html)` (fail-closed DOMPurify), never
 *      bypassed — the last guard for URLs/attrs the walker emits.
 *
 * Two CLOSED, SEPARATE call allow-lists live here, and neither widens the other:
 *   - `FN_TO_OP` — CONDITION calls, each routed onto an operator the sandbox
 *     already implements (`{% if gte($score, 50) %}`).
 *   - `FILTERS` (imported from templating/render.ts) — VALUE filters in
 *     INTERPOLATION position (`{% upper($name) %}`), the same table legacy
 *     reaches through its `| pipe`. See `interpolateFilter`.
 */
import type { MarkupParser, MarkupContext } from './parser';
import type { LogicNode } from '@/lib/logic/types';
import Markdoc from '@markdoc/markdoc';
import { HAS_INLINE_SVG, isStandaloneSvgBlock } from '@/lib/safeInlineSvg';
import { sanitizeStandaloneSvg } from '@/lib/sanitize';
import { mdtype, isVariable, attrValue, type MdVariable } from './mdValue';
import { STATIC_CONSTRUCTS, STATIC_CONSTRUCT_TAGS } from './constructs';
// The SHARED conditional-token seam (the same one legacy and remark run). It
// runs BEFORE the closer/else/expression shims below, so a whitespace-control
// tag reaches them (and the DoS depth counter) in the plain form they match.
import {
  normalizeConditionalTokens,
  conditionalKeyword,
  looksConditional,
  stripTagDashes,
  REFUSAL_NOTICE_HTML,
} from '@/lib/templating/conditionalTokens';
// The ONE filter allow-list + application policy (src/lib/templating/render.ts).
// It is exported for exactly this: "the markup parser variants (src/lib/markup)
// apply the EXACT same filter set — no A/B drift". We take the TABLE and the
// application policy only; evaluation of the filter's SUBJECT still goes through
// `ctx.evaluate`, and the result still goes through `ctx.escape` (see
// `interpolateFilter`). Nothing here is re-implemented, so `round`'s clamping and
// `truncate`'s ellipsis cannot diverge between legacy and markdoc.
import { FILTERS, applyFilter } from '@/lib/templating/render';

// ---- minimal structural view of the Markdoc parse AST ----
interface MdNode {
  type: string;
  tag?: string;
  attributes: Record<string, unknown>;
  children: MdNode[];
}
interface MdFunction {
  $$mdtype: 'Function';
  name: string;
  parameters: Record<string, unknown>;
}

const isFunction = (v: unknown): v is MdFunction => mdtype(v) === 'Function';

/**
 * Curated TAG allow-list — the security gate. `if`/`else` drive conditionals;
 * the STATIC CONSTRUCT tags (`callout`, `card`, …) come from the co-located
 * render registry (constructs.ts) so adding a construct there widens this
 * allow-list in one place. Anything else is dropped (fail closed).
 */
const ALLOWED_TAGS = new Set(['if', 'else', ...STATIC_CONSTRUCT_TAGS]);

/**
 * Pre-parse DoS guard (untrusted-input). Scene source is UNTRUSTED (P2P/import)
 * and `Markdoc.parse` is the ONLY parser here that goes super-linear: past
 * ~150 nested `{% if %}` tags it hangs for >60s synchronously (a UI-thread DoS;
 * legacy/remark stay O(n) and are immune). We refuse to call `Markdoc.parse`
 * once the source is implausibly large OR carries an implausible number of
 * templating tokens OR nests template tags implausibly deep — all three checks
 * are cheap (O(n) length + two single-pass regex scans) and fail CLOSED
 * (refuse to parse, render a safe notice through the same sink).
 */
// ~100KB of source. A real scene is well under this; anything bigger is hostile
// or a mistake, and refusing keeps the render bounded. (UTF-16 code-unit length
// is <= UTF-8 byte length, so this cap is, if anything, stricter than 100KB.)
const MAX_SOURCE_BYTES = 100_000;
// Max `{%`/`{{` templating tokens. The catastrophic cliff is ~150 nested tags;
// 500 leaves generous headroom for legitimate content while bounding parse work.
const MAX_TEMPLATE_TAGS = 500;
// Max NESTING depth of `{% tag %}…{% /tag %}` pairs. The byte + token caps
// alone still admit ~150–250 *nested* tags — inside both caps yet near the
// parse cliff (seconds of synchronous work). Real content nests a handful of
// levels; 32 is orders above that and far below the cliff.
const MAX_TEMPLATE_DEPTH = 32;

/** Cheap count of templating-token openers (`{%` tags + `{{` interpolations). */
function templateTokenCount(source: string): number {
  const m = source.match(/\{%|\{\{/g);
  return m ? m.length : 0;
}

/**
 * A CALL interpolation (`{% upper($name) %}`) — an identifier immediately
 * followed by `(`. Markdoc reads this shape as a VALUE (a `Function` node in a
 * text node's `content`), never as an opening tag, so it opens no scope. Pinned
 * by measurement: `{% upper() %}` parses to a `text` node whose content is a
 * `Function`, exactly like `{% $x %}` parses to a `Variable`.
 */
const CALL_INTERPOLATION_RE = /^[A-Za-z_][A-Za-z0-9_]*\s*\(/;

/**
 * Cheap single-pass max nesting depth of `{% … %}` tags (engine-aware, same
 * token-regex approach as `templateTokenCount`). An opening tag (`{% if … %}`)
 * increments depth; a closing tag (`{% /if %}`) decrements (clamped at 0 so
 * stray closers can't offset hostile opens); self-closing tags (`{% else /%}`),
 * interpolations (`{% $var %}`, `{% upper($var) %}`), and annotations
 * (`{% #id .class %}`) don't nest. Unclosed opens still count — that's exactly
 * the shape of the DoS input.
 */
function maxTemplateDepth(source: string): number {
  let depth = 0;
  let max = 0;
  const re = /\{%([\s\S]*?)%\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const body = m[1].trim();
    if (body.startsWith('/')) {
      depth = Math.max(0, depth - 1); // closing tag
    } else if (
      /^[A-Za-z]/.test(body) &&
      !body.endsWith('/') &&
      // A filter interpolation starts with a letter and has no closer, so the
      // naive rule counted every one as a PERMANENTLY open tag: 33 filter calls
      // in one Scene tripped MAX_TEMPLATE_DEPTH and refused the whole render.
      // It nests nothing, so it must not count. (The token-count and byte caps
      // still bound how many of them a hostile source can carry.)
      !CALL_INTERPOLATION_RE.test(body)
    ) {
      depth += 1; // opening tag (not self-closing)
      if (depth > max) max = depth;
    }
    // anything else ($var interpolation, #id/.class annotation, self-closing,
    // malformed) opens no scope.
  }
  return max;
}

/**
 * Markdoc condition functions we permit, mapped onto the sandbox's own
 * allow-listed operators. Unmapped functions throw → condition fails closed.
 *
 * The comparison entries (`gt`/`gte`/`lt`/`lte`/`eq`/`ne`) are the landing pads
 * for the infix rewrite below. Markdoc's value grammar has NO infix operators at
 * all — measured, `{% if $a >= 5 %}`, `{% if $a and $b %}` and `{% if not $a %}`
 * are ALL parse errors — but it does parse `name(arg, arg)` CALLS. So the
 * pre-parse shim rewrites the infix form an author actually writes into the call
 * form Markdoc can express, and this table routes the call onto an operator the
 * sandbox (src/lib/logic/evaluate.ts) ALREADY implements. Nothing new becomes
 * executable: the same 27-op evaluator does the evaluating, and this list stays
 * CLOSED — a call to any other name still throws in `toLogicNode` → fails closed.
 */
/**
 * INTERNAL marker call the `{% unless %}` rewrite emits instead of `not(...)`.
 *
 * Markdoc has no `unless`, so the shim rewrites the opening tag to an `if`. If it
 * rewrote to plain `not(X)` the resulting AST would be INDISTINGUISHABLE from an
 * author's `{% if not X %}`, and the one behaviour `unless` needs — fail CLOSED
 * on an unresolvable reference — could not be applied to just the `unless` form.
 * This name carries that provenance through the parse.
 *
 * It is deliberately ABSENT from `FN_TO_OP`: `toLogicNode` therefore THROWS on it
 * anywhere except the one place `evalCondition` handles it (a conditional's
 * primary), so a nested or smuggled `_unless(...)` fails closed to a false
 * condition rather than evaluating to anything.
 */
const UNLESS_FN = '_unless';

const FN_TO_OP: Record<string, string> = {
  equals: '==',
  and: 'and',
  or: 'or',
  not: 'not',
  eq: '==',
  ne: '!=',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
};

// ---- infix conditional shim (untrusted input; every path fails CLOSED) ----

/** Infix operator → the `FN_TO_OP` call name it is rewritten to. */
const INFIX_TO_FN: Record<string, string> = {
  '>=': 'gte',
  '<=': 'lte',
  '==': 'eq',
  '!=': 'ne',
  '>': 'gt',
  '<': 'lt',
};

/**
 * Per-condition character budget. Bounds the (at worst quadratic) lazy scan in
 * `COMPARISON_RE` so a hostile source cannot make the rewrite super-linear:
 * total rewrite work is O(sourceLength x MAX_CONDITION_CHARS), and the source
 * length itself is bounded by MAX_SOURCE_BYTES *before* the shim runs.
 * Real conditions are a few dozen characters; anything longer fails closed.
 */
const MAX_CONDITION_CHARS = 200;

/**
 * A conditional OPENING tag and its raw expression. `[^%]*` cannot cross the
 * `%` of the closing delimiter, so the match is unambiguous and linear (the only
 * backtracking is the optional trailing `/`, handled in code instead). A
 * condition containing a literal `%` therefore never matches — it is left
 * untouched and Markdoc's own error path refuses it (fail closed).
 */
const COND_TAG_RE = /\{%\s*(if|elsif|unless)\s+([^%]*)%\}/g;

/** `not X` prefix — Markdoc has no prefix operator, only the `not(x)` call. */
const NOT_PREFIX_RE = /^not\s+([\s\S]+)$/;

/**
 * Split `LHS <op> RHS` at the FIRST top-level operator. Two-character operators
 * precede their one-character prefixes so `>=` is never read as `>`. Bounded by
 * MAX_CONDITION_CHARS; no nested quantifier, so no catastrophic backtracking.
 */
const COMPARISON_RE = /^([\s\S]+?)\s*(>=|<=|==|!=|>|<)\s*([\s\S]+)$/;

// Operand shapes we can read CONFIDENTLY. Anything else → null → fail closed.
// Every one is anchored with non-overlapping quantifiers (linear).
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/; // Markdoc rejects `.5`, so we require a leading digit
const DQ_STRING_RE = /^"[^"\\]*"$/;
const SQ_STRING_RE = /^'[^'"\\]*'$/;
const IDENT_PATH_RE = /^\$?[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;
/** A single, NON-nested call (`equals($a, 5)`) — passed through verbatim. */
const CALL_RE = /^[A-Za-z_][A-Za-z0-9_]*\([^()]*\)$/;
const LITERAL_KEYWORDS = new Set(['true', 'false', 'null']);

/**
 * Render one operand in Markdoc's value grammar, or `null` when we cannot read
 * it confidently. `null` propagates to "leave the tag alone", which means the
 * existing refuse-on-parse-error guard hides the body — we NEVER guess.
 *
 * A bare identifier gets the `$` sigil (legacy authoring style writes
 * `{% if score >= 50 %}`); a `$`-sigiled path passes through. Strings are
 * re-emitted double-quoted, and the shapes accepted contain no backslash and no
 * `%`, so re-emitting can never break out of the `{% … %}` delimiters. A string
 * operand is only ever COMPARED in the sandbox — it never becomes markup.
 */
function emitOperand(raw: string): string | null {
  const s = raw.trim();
  if (s === '' || s.length > MAX_CONDITION_CHARS) return null;
  if (LITERAL_KEYWORDS.has(s)) return s;
  if (NUMBER_RE.test(s)) return s;
  if (DQ_STRING_RE.test(s)) return s;
  if (SQ_STRING_RE.test(s)) return `"${s.slice(1, -1)}"`;
  if (IDENT_PATH_RE.test(s)) return s.startsWith('$') ? s : `$${s}`;
  if (CALL_RE.test(s)) {
    // Gate the call NAME here, not just downstream. FN_TO_OP still throws for an
    // unknown name in toLogicNode — but by then the tag has parsed, so the body
    // was SILENTLY hidden with no visible cause. Review finding (this wave):
    // `{% if round($score) %}` rendered `<p></p>` — the author's body deleted
    // with no signal — and the filters work made that shape far more likely to be
    // typed, since `round($score)` is now real syntax in interpolation position.
    // Unknown name ⇒ null ⇒ the caller neutralises the tag into visible literal
    // text (the owner's visible-skip policy), same as any unexpressible condition.
    const name = s.slice(0, s.indexOf('('));
    return Object.prototype.hasOwnProperty.call(FN_TO_OP, name) ? s : null;
  }
  return null;
}

/**
 * Normalize one conditional expression into a form Markdoc's grammar accepts:
 *   `score >= 50`      → `gte($score, 50)`
 *   `not reported`     → `not($reported)`
 *   `$flag`            → `$flag`            (already native — unchanged)
 *   `equals($a, 5)`    → `equals($a, 5)`    (already native — unchanged)
 * `negate` is set for an opening `{% unless %}`, whose closer the shim already
 * rewrites to `{% /if %}`. Returns `null` for anything we cannot express, so the
 * caller leaves the tag verbatim and the parse-error guard refuses the render.
 *
 * A negation that SURVIVES from `unless` is emitted as `_unless(X)` rather than
 * `not(X)` so `evalCondition` can apply the fail-closed-on-unresolvable rule to
 * it alone (see UNLESS_FN). `{% unless not X %}` cancels to a plain `X` and is
 * not marked — it no longer negates, so the ordinary fail-closed default holds.
 */
function normalizeConditionExpr(expr: string, negate: boolean): string | null {
  const fromUnless = negate;
  let body = expr.trim();
  if (body === '' || body.length > MAX_CONDITION_CHARS) return null;
  const notMatch = NOT_PREFIX_RE.exec(body);
  if (notMatch) {
    negate = !negate;
    body = notMatch[1].trim();
  }
  let out: string | null;
  const cmp = COMPARISON_RE.exec(body);
  if (cmp) {
    const fn = INFIX_TO_FN[cmp[2]];
    const lhs = emitOperand(cmp[1]);
    const rhs = emitOperand(cmp[3]);
    out = fn && lhs !== null && rhs !== null ? `${fn}(${lhs}, ${rhs})` : null;
  } else {
    out = emitOperand(body);
  }
  if (out === null) return null;
  if (!negate) return out;
  return `${fromUnless ? UNLESS_FN : 'not'}(${out})`;
}

/**
 * Expand `{% elsif %}` into the nested form Markdoc CAN express.
 *
 * Markdoc has no `elsif` tag at all — before this pass, a chain that works on
 * legacy and remark (`{% if A %}X{% elsif B %}Y{% else %}Z{% endif %}`) hit
 * Markdoc as an unknown tag, parse-errored, and refused the whole Scene. The
 * flip blocker was exactly that: a WORKING construct turning into a blank
 * render on the target engine.
 *
 * Each `{% elsif B %}` becomes `{% else /%}{% if B %}` — "otherwise, if B" —
 * and the enclosing `{% /if %}` gains one extra closer per elsif so the nested
 * ifs all close:
 *
 *   {% if A %}X{% elsif B %}Y{% else /%}Z{% /if %}
 *     ⇒ {% if A %}X{% else /%}{% if B %}Y{% else /%}Z{% /if %}{% /if %}
 *
 * Runs AFTER normalizeConditionals (conditions are already call-form, so a tag
 * body can never contain `%`) and BEFORE the DoS caps, so the nesting the
 * expansion introduces is counted by `maxTemplateDepth` like any other nesting.
 * Fail-closed edges: an orphan `{% elsif %}` (no open `{% if %}`) is left
 * verbatim — Markdoc parse-errors it and the existing guard refuses — and an
 * unclosed `{% if %}` at end of input simply never emits the extra closers,
 * which is the same missing-closer parse error an unclosed if produces today.
 * Linear indexOf walk, same discipline as the recognition seam.
 */
function expandElsif(source: string): string {
  if (!source.includes('elsif')) return source;
  let out = '';
  let cursor = 0;
  /** Extra closers owed per currently-open `{% if %}`, innermost last. */
  const pendingClosers: number[] = [];
  for (;;) {
    const open = source.indexOf('{%', cursor);
    if (open === -1) break;
    const close = source.indexOf('%}', open + 2);
    if (close === -1) break;
    const token = source.slice(open, close + 2);
    const body = token.slice(2, -2).trim();
    out += source.slice(cursor, open);
    cursor = close + 2;

    if (/^if\s/.test(body)) {
      pendingClosers.push(0);
      out += token;
    } else if (/^elsif\s/.test(body) && pendingClosers.length > 0) {
      pendingClosers[pendingClosers.length - 1] += 1;
      out += `{% else /%}{% if ${body.slice('elsif'.length).trim()} %}`;
    } else if (body === '/if') {
      const extra = pendingClosers.pop() ?? 0;
      out += '{% /if %}'.repeat(extra + 1);
    } else {
      out += token; // else annotations, constructs, orphan elsif → verbatim
    }
  }
  return out + source.slice(cursor);
}

/** Rewrite every conditional OPENING tag's expression; leave the rest verbatim. */
function normalizeConditionals(source: string): string {
  return source.replace(COND_TAG_RE, (full, kw: string, rawExpr: string) => {
    // A self-closing tag ends `/%}`; keep that shape exactly (`/ %}` is not
    // valid Markdoc) and keep it OUT of the expression we normalize.
    let expr = rawExpr;
    let selfClose = '';
    if (/\/\s*$/.test(expr)) {
      selfClose = '/';
      expr = expr.replace(/\/\s*$/, '');
    }
    // EMPTY condition (`{% if %}`, `{% unless %}`): there is nothing to show
    // the author and nothing to evaluate, so keep markdoc's existing fail-closed
    // answer — but parseably, as a literal `false`, so the SIBLINGS survive
    // instead of the old whole-document refusal. Deliberately unwrapped for
    // `unless` too: negating an author-absent condition into "show" is the GAP 6/7
    // inversion all over again.
    if (expr.trim() === '') {
      return `{% ${kw === 'unless' ? 'if' : kw} false ${selfClose}%}`;
    }
    const out = normalizeConditionExpr(expr, kw === 'unless');
    // UNREADABLE CONDITION (`{% if $a and $b %}` — infix and/or is not in the
    // shim's grammar). The token is MARKED rather than left as a tag: outside
    // code the mark makes `markdocTreeFindings` WITHHOLD the body (owner
    // decision 2026-09-28, WITHHOLD + WARN — the 2026-08-06 visible-skip showed
    // the literal tag AND the gated body); inside a code span or fence the mark
    // is restored so the author's literal token renders as code.
    if (out === null) return markToken(full);
    return `{% ${kw === 'unless' ? 'if' : kw} ${out} ${selfClose}%}`;
  });
}

/**
 * Convert a Markdoc value AST (Variable / Function / primitive) into OUR logic
 * AST, so the sandbox — not Markdoc — evaluates it. Throws on anything outside
 * the allow-list; callers catch and fail closed.
 */
function toLogicNode(v: unknown): LogicNode {
  if (v === null || typeof v !== 'object') return v as LogicNode;
  if (Array.isArray(v)) return v.map(toLogicNode);
  if (isVariable(v)) return { var: v.path.map(String).join('.') };
  if (isFunction(v)) {
    // OWN-KEY lookup only: the function name is AUTHOR-CONTROLLED, so a plain
    // index would resolve inherited members (`constructor`, `toString`, …) to a
    // JS built-in and carry a non-operator into the AST. Own-key + the closed
    // table means an unmapped name always throws here → the condition is false.
    const op = Object.prototype.hasOwnProperty.call(FN_TO_OP, v.name) ? FN_TO_OP[v.name] : '';
    if (!op) throw new Error(`markdoc fn not allow-listed: ${v.name}`);
    const params = v.parameters ?? {};
    const args = Object.keys(params)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => toLogicNode(params[k]));
    return { [op]: args } as LogicNode;
  }
  throw new Error('unsupported markdoc value node');
}

/** Does the source gate content on a condition at all? (Global-free: `test` on a
 *  non-global regex has no lastIndex state to leak between calls.) */
const CONDITIONAL_TOKEN_RE = /\{%\s*(?:if|unless|elsif|else)(?!\p{ID_Continue})/u;

/**
 * Any parse error anywhere in the tree. Markdoc reports a malformed conditional
 * as an `error` node (or an `errors[]` entry on the enclosing node) rather than
 * by throwing, and it keeps the block's body as ordinary content — so this is
 * the only signal that separates "renders as authored" from "silently reveals
 * text the author conditioned away".
 */
function hasParseError(n: MdNode | undefined): boolean {
  if (!n || typeof n !== 'object') return false;
  const node = n as MdNode & { type?: string; errors?: unknown[] };
  if (node.type === 'error') return true;
  if (Array.isArray(node.errors) && node.errors.length > 0) return true;
  const children = (node as { children?: MdNode[] }).children;
  return Array.isArray(children) ? children.some(hasParseError) : false;
}

// ---- WITHHOLD + WARN (owner decision 2026-09-28) ----------------------------
//
// Markdoc prints a tag LITERALLY — and renders the body the tag was meant to
// gate right beside it — whenever an opener fails to become a tag: an
// unreadable condition (`{% if $a and $b %}`), a mis-cased / near-miss /
// non-ASCII keyword the shared seam will not execute, or an invisible
// character hidden in the delimiter (`{<ZWSP>% if`, `{%<ZWSP> if`). Some of
// those shapes even drop the tag text and show ONLY the gated body. The answer
// is the existing fail-closed notice for the whole body (participants see no
// gated text and no tag source) plus an author warning pointing at the tag.
//
// The token rewrites mark a token's braces with two Unicode NONCHARACTERS
// (permanently reserved for internal use, never legitimate authored text)
// instead of HTML entities. After `Markdoc.parse` the tree says where each
// mark landed: in prose → withhold; in a code span or fence → restore the
// author's braces, so a literal `{%` shown AS code keeps rendering as code.

const OPEN_MARK = '﷐';
const CLOSE_MARK = '﷑';
const MARK_RE = /[﷐﷑]/;
const MARK_OPEN_RE = /﷐/g;
const MARK_CLOSE_RE = /﷑/g;

/** Replace a token's braces with marks (never a tag; restorable in code). */
function markToken(token: string): string {
  return token.replace(/\{/g, OPEN_MARK).replace(/\}/g, CLOSE_MARK);
}

/** Undo `markToken` (code/fence content, author-warning token text). */
function restoreMarks(text: string): string {
  return text.replace(MARK_OPEN_RE, '{').replace(MARK_CLOSE_RE, '}');
}

/**
 * Characters with no glyph that Markdoc does NOT treat as whitespace: zero-width
 * space/joiners, BOM, soft hyphen, Hangul fillers (all Default_Ignorable), plus
 * the Braille blank U+2800, which renders as empty space but is an ordinary
 * letter to every parser.
 */
const INVISIBLE_RE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;
/** A tag opener with an invisible character hidden INSIDE `{%`. Never legitimate. */
const HIDDEN_OPENER_RE = /\{[\p{Default_Ignorable_Code_Point}\u2800]+%/u;
/** Stateless (non-global) twin of `INVISIBLE_RE`, for `.test`. */
const HAS_INVISIBLE_RE = /[\p{Default_Ignorable_Code_Point}\u2800]/u;
/**
 * A would-be opener split by whitespace (`{ %`, `{<NBSP>%`, `{<U+3000>%`, …).
 * Markdoc prints it literally. Unlike a hidden character this can appear in
 * honest prose, so it counts only when the text after it is conditional-looking.
 */
const SPACED_OPENER_RE = /\{[\p{Default_Ignorable_Code_Point}\u2800\s]+%/gu;
/** Sticky twin of `SPACED_OPENER_RE` for "is there a split opener AT this offset". */
const SPACED_OPENER_AT_RE = /\{[\p{Default_Ignorable_Code_Point}\u2800\s]+%/uy;

/**
 * Every split opener (`{ %`, `{<ZWSP>%`, …) in a string whose tag would gate or
 * close content. Invisible spacers always count; plain whitespace spacers count
 * only before a conditional-looking body. Linear: one global regex pass plus a
 * bounded indexOf per match.
 */
function splitOpeners(value: string): { token: string; hidden: boolean }[] {
  if (!value.includes('%')) return [];
  const out: { token: string; hidden: boolean }[] = [];
  SPACED_OPENER_RE.lastIndex = 0;
  for (let m = SPACED_OPENER_RE.exec(value); m; m = SPACED_OPENER_RE.exec(value)) {
    const after = m.index + m[0].length;
    const close = value.indexOf('%}', after);
    const lineEnd = value.indexOf('\n', after);
    const end = close !== -1 && (lineEnd === -1 || close < lineEnd) ? close : lineEnd;
    const body = value.slice(after, end === -1 ? undefined : end);
    const hidden = HAS_INVISIBLE_RE.test(m[0]);
    if (hidden || conditionalLooking(body)) {
      out.push({ token: m[0] + body + (end === close && close !== -1 ? '%}' : ''), hidden });
    }
  }
  return out;
}

/**
 * Is this tag body (the text after `{%`) conditional-looking? Invisible
 * characters are dropped first, so `{%<ZWSP> if` and `{% i<ZWSP>f` both count.
 */
function conditionalLooking(body: string): boolean {
  const { body: bare } = stripTagDashes(body.replace(INVISIBLE_RE, '').trim());
  return conditionalKeyword(bare) !== null || looksConditional(bare);
}

/**
 * An UNCLOSED conditional-looking opener (`{% if $x SECRET` with no `%}` after
 * it) is plain text to Markdoc, so the would-be tag prints literally. Mark it
 * like any other unreadable token. Only openers after the LAST `%}` can be
 * unclosed; a backslash-escaped `\{%` is the sanctioned literal and is left
 * alone. Linear: one lastIndexOf, then one indexOf walk.
 */
function markUnclosedOpeners(source: string): string {
  const lastClose = source.lastIndexOf('%}');
  let cursor = lastClose === -1 ? 0 : lastClose + 2;
  let out = '';
  let from = 0;
  for (;;) {
    const open = source.indexOf('{%', cursor);
    if (open === -1) break;
    cursor = open + 2;
    if (open > 0 && source[open - 1] === '\\') continue;
    const lineEnd = source.indexOf('\n', cursor);
    if (!conditionalLooking(source.slice(cursor, lineEnd === -1 ? undefined : lineEnd))) continue;
    out += source.slice(from, open) + OPEN_MARK + '%';
    from = open + 2;
  }
  return from === 0 ? source : out + source.slice(from);
}

/**
 * A CLOSED conditional-looking token that carries an invisible character the
 * seam's keyword read does not see (`{%<ZWSP> if $x %}`: the first "word" is the
 * ZWSP itself). Markdoc turns it into an `error` node that renders nothing while
 * the gated body survives, so mark it like any other token the engine will not
 * execute. Linear indexOf walk.
 */
function markInvisibleConditionals(source: string): string {
  if (!HAS_INVISIBLE_RE.test(source)) return source;
  let out = '';
  let cursor = 0;
  for (;;) {
    const open = source.indexOf('{%', cursor);
    if (open === -1) break;
    const close = source.indexOf('%}', open + 2);
    if (close === -1) break;
    const token = source.slice(open, close + 2);
    const hidden = HAS_INVISIBLE_RE.test(token) && conditionalLooking(token.slice(2, -2));
    out += source.slice(cursor, open) + (hidden ? markToken(token) : token);
    cursor = close + 2;
  }
  return cursor === 0 ? source : out + source.slice(cursor);
}

/** Why a Markdoc tag is withheld / warned about. */
export type MarkdocTagIssueReason =
  /** A conditional tag Markdoc cannot run (e.g. infix `and`/`or`, a mis-cased keyword). */
  | 'unreadable-condition'
  /** An invisible character hidden inside the `{%` delimiter. */
  | 'hidden-character'
  /** A `{% … %}` Markdoc cannot parse as a tag at all. */
  | 'malformed-tag'
  /** A closer (`{% /if %}`) whose opener never became a tag. */
  | 'orphan-closer'
  /** Any other parse error in a Scene that gates content on a condition. */
  | 'parse-error'
  /** A conditional on a text surface (Slides, titles), which cannot evaluate one. */
  | 'text-surface-condition';

/** Conditional tags a Markdoc TEXT surface cannot evaluate (post-normalization names). */
const TEXT_SURFACE_CONDITIONAL_TAGS = new Set(['if', 'else', 'unless', 'elsif']);

interface TreeFinding {
  reason: MarkdocTagIssueReason;
  /** 0-based line in the normalized source (Markdoc's own `lines[0]`). */
  line: number | null;
  /** The offending token text when the tree still carries it. */
  token?: string;
  /** True ⇒ the body withholds regardless of whether the Scene has a conditional. */
  always: boolean;
}

function firstLine(n: { lines?: number[] }): number | null {
  return Array.isArray(n.lines) && typeof n.lines[0] === 'number' ? n.lines[0] : null;
}

/** Every marked token inside a string, restored for display. */
function markedTokens(text: string): string[] {
  const out: string[] = [];
  let cursor = 0;
  for (;;) {
    const open = text.indexOf(OPEN_MARK, cursor);
    if (open === -1) break;
    const close = text.indexOf(CLOSE_MARK, open + 1);
    const end = close === -1 ? text.indexOf('\n', open) : close + 1;
    out.push(restoreMarks(text.slice(open, end === -1 ? undefined : end)).trim());
    cursor = end === -1 ? text.length : end;
  }
  if (out.length === 0 && MARK_RE.test(text)) out.push(restoreMarks(text).trim());
  return out;
}

/**
 * Walk the parse tree ONCE: restore marks inside code spans and fences (their
 * content renders verbatim as code; a fence's parsed children are never
 * rendered, so they are skipped), and collect every place outside code where a
 * tag would print literally or a gate failed to form. Mutates only the
 * throwaway tree `Markdoc.parse` just built.
 */
function markdocTreeFindings(root: MdNode, textSurface = false): TreeFinding[] {
  const findings: TreeFinding[] = [];
  const visit = (n: MdNode | undefined): void => {
    if (!n || typeof n !== 'object') return;
    const node = n as MdNode & { errors?: { id?: string }[]; lines?: number[] };
    if (node.type === 'code' || node.type === 'fence') {
      const content = node.attributes?.content;
      if (typeof content === 'string' && MARK_RE.test(content)) {
        node.attributes.content = restoreMarks(content);
      }
      return;
    }
    const line = firstLine(node);
    // A TEXT surface (Slides, titles) evaluates no conditional, so even a
    // well-formed conditional tag there would print literally beside its body.
    if (textSurface && node.type === 'tag' && TEXT_SURFACE_CONDITIONAL_TAGS.has(node.tag ?? '')) {
      findings.push({ reason: 'text-surface-condition', line, always: true });
    }
    // An `error` node renders as NOTHING (no literal text), so on its own it
    // keeps the original rule: it withholds only in a Scene that gates content
    // on a condition. A conditional-looking token that would error (e.g. a
    // hidden character after `{%`) is already MARKED before parse.
    if (node.type === 'error') {
      findings.push({ reason: 'malformed-tag', line, always: false });
    }
    for (const err of Array.isArray(node.errors) ? node.errors : []) {
      // Only a TAG closer counts: Markdoc also tags a paragraph split by an
      // unclosed inline tag with `missing-opening`, which gates nothing.
      if (err?.id === 'missing-opening' && node.type === 'tag') {
        findings.push({
          reason: 'orphan-closer',
          line,
          token: `{% /${node.tag ?? ''} %}`,
          always: true,
        });
      } else if (node.type !== 'error') {
        findings.push({ reason: 'parse-error', line, always: false });
      }
    }
    for (const value of Object.values(node.attributes ?? {})) {
      if (typeof value !== 'string') continue;
      for (const token of markedTokens(value)) {
        findings.push({ reason: 'unreadable-condition', line, token, always: true });
      }
      for (const split of splitOpeners(value)) {
        findings.push({
          reason: split.hidden ? 'hidden-character' : 'malformed-tag',
          line,
          token: split.token,
          always: true,
        });
      }
    }
    const children = (node as { children?: MdNode[] }).children;
    if (Array.isArray(children)) children.forEach(visit);
  };
  visit(root);
  return findings;
}

type PreparedMarkdoc =
  | { status: 'too-complex' }
  | { status: 'refused' }
  | { status: 'ok'; normalized: string };

/**
 * The pre-parse half of `render`, shared with `markdocTagIssues` so the author
 * warning and the participant withhold read the SAME rewritten source.
 */
function prepareMarkdocSource(source: string): PreparedMarkdoc {
  if (source.length > MAX_SOURCE_BYTES) return { status: 'too-complex' };
  const scan = normalizeConditionalTokens(source, { neutralize: markToken });
  if (!scan.ok) return { status: 'refused' };
  const normalized = markUnclosedOpeners(
    expandElsif(
      normalizeConditionals(
        markInvisibleConditionals(scan.source)
          .replace(/\{%\s*endif\s*%\}/g, '{% /if %}')
          .replace(/\{%\s*endunless\s*%\}/g, '{% /if %}')
          .replace(/\{%\s*else\s*%\}/g, '{% else /%}')
      )
    )
  );
  if (
    normalized.length > MAX_SOURCE_BYTES ||
    templateTokenCount(normalized) > MAX_TEMPLATE_TAGS ||
    maxTemplateDepth(normalized) > MAX_TEMPLATE_DEPTH
  ) {
    return { status: 'too-complex' };
  }
  return { status: 'ok', normalized };
}

/** Does this parsed Scene withhold? One rule for render AND the author warning. */
function withholds(normalized: string, ast: MdNode, findings: TreeFinding[]): boolean {
  if (findings.some((f) => f.always)) return true;
  // FAIL CLOSED ON A MALFORMED CONDITIONAL (the original backstop, unchanged):
  // any parse error in a Scene that gates content on a condition.
  return CONDITIONAL_TOKEN_RE.test(normalized) && hasParseError(ast);
}

/** An author-facing Markdoc tag problem, located in the author's RAW source. */
export interface MarkdocTagIssue {
  reason: MarkdocTagIssueReason;
  /** The offending tag as the author typed it (best effort). */
  token: string;
  /** Character offsets into the raw source ([from, to)). */
  from: number;
  to: number;
  /** 1-based line number, for display. */
  line: number;
}

interface RawToken {
  from: number;
  to: number;
  text: string;
  line: number; // 0-based
}

/** Linear walk of the raw source's `{%…%}` tokens and hidden openers, with lines. */
function rawTokens(source: string): RawToken[] {
  const out: RawToken[] = [];
  const lineAt = (() => {
    const starts = [0];
    for (let i = source.indexOf('\n'); i !== -1; i = source.indexOf('\n', i + 1)) {
      starts.push(i + 1);
    }
    return (offset: number): number => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
  })();
  let cursor = 0;
  for (;;) {
    const open = source.indexOf('{', cursor);
    if (open === -1) break;
    cursor = open + 1;
    let bodyStart: number;
    if (source[open + 1] === '%') {
      bodyStart = open + 2;
    } else {
      SPACED_OPENER_AT_RE.lastIndex = open;
      const split = SPACED_OPENER_AT_RE.exec(source);
      if (!split) continue;
      bodyStart = open + split[0].length;
    }
    const close = source.indexOf('%}', bodyStart);
    const lineEnd = source.indexOf('\n', bodyStart);
    const end = close === -1 ? (lineEnd === -1 ? source.length : lineEnd) : close + 2;
    out.push({ from: open, to: end, text: source.slice(open, end), line: lineAt(open) });
    cursor = end;
  }
  return out;
}

/**
 * Does this single raw token, run through the same prepare step on its own,
 * parse to a Markdoc `error` node? (A lone tag is tiny, so the parse is cheap.)
 */
function tokenIsMalformed(text: string): boolean {
  if (!text.endsWith('%}')) return false;
  const prepared = prepareMarkdocSource(text);
  if (prepared.status !== 'ok') return prepared.status === 'refused';
  try {
    const ast = Markdoc.parse(prepared.normalized) as unknown as MdNode;
    return markdocTreeFindings(ast).some((f) => f.reason === 'malformed-tag');
  } catch {
    return true;
  }
}

/** Does a raw token plausibly explain a finding of this kind? */
function rawTokenFits(tok: RawToken, finding: TreeFinding): boolean {
  const text = tok.text;
  const body = text.startsWith('{%') ? text.slice(2).replace(/%\}$/, '') : '';
  switch (finding.reason) {
    case 'hidden-character':
      return !text.startsWith('{%') || HAS_INVISIBLE_RE.test(text);
    case 'orphan-closer': {
      const bare = stripTagDashes(body.replace(INVISIBLE_RE, '').trim()).body;
      return /^\/[A-Za-z]/.test(bare) || /^end(?:if|unless)$/i.test(bare);
    }
    case 'unreadable-condition':
    case 'text-surface-condition':
      return conditionalLooking(body);
    case 'malformed-tag':
      return !text.startsWith('{%') || HAS_INVISIBLE_RE.test(text) || tokenIsMalformed(text);
    default:
      return true;
  }
}

/**
 * The author warning: every Markdoc tag that makes a body WITHHOLD, located in
 * the raw source so the editor can jump to it. Uses the same prepare → parse →
 * tree-findings path `render` uses, behind the same DoS caps (the live preview
 * already runs this parse on every keystroke). Empty for a Scene that renders.
 */
export function markdocTagIssues(source: string): MarkdocTagIssue[] {
  return tagIssues(source, false);
}

/**
 * The author warning for a Markdoc TEXT surface (a Slides deck, a title): every
 * tag that makes `markdocTextWithholds` blank the surface, located in the raw
 * source. Same path and caps as `markdocTagIssues`, with the text-surface rule.
 */
export function markdocTextTagIssues(source: string): MarkdocTagIssue[] {
  return tagIssues(source, true);
}

function tagIssues(source: string, textSurface: boolean): MarkdocTagIssue[] {
  if (!source || !source.includes('{')) return [];
  const prepared = prepareMarkdocSource(source);
  if (prepared.status === 'too-complex') {
    // The text withhold falls back to its raw scan here; name what it saw.
    if (!textSurface || !rawTextWithholds(source)) return [];
    return rawTokens(source)
      .filter((t) => rawTextWithholds(t.text))
      .slice(0, 50)
      .map((t) => ({
        reason: 'text-surface-condition' as const,
        token: t.text.length > 80 ? `${t.text.slice(0, 77)}...` : t.text,
        from: t.from,
        to: t.to,
        line: t.line + 1,
      }));
  }
  const raws = rawTokens(source);
  const toIssue = (tok: RawToken, reason: MarkdocTagIssueReason): MarkdocTagIssue => ({
    reason,
    token: tok.text.length > 80 ? `${tok.text.slice(0, 77)}...` : tok.text,
    from: tok.from,
    to: tok.to,
    line: tok.line + 1,
  });
  if (prepared.status === 'refused') {
    const bad = raws.find((t) => t.text.endsWith('%}') && !normalizeConditionalTokens(t.text).ok);
    return bad ? [toIssue(bad, 'unreadable-condition')] : [];
  }
  let findings: TreeFinding[];
  let ast: MdNode;
  try {
    ast = Markdoc.parse(prepared.normalized) as unknown as MdNode;
    findings = markdocTreeFindings(ast, textSurface);
  } catch {
    return [];
  }
  if (!withholds(prepared.normalized, ast, findings)) return [];
  const used = new Set<RawToken>();
  const issues: MarkdocTagIssue[] = [];
  for (const finding of findings) {
    // Prefer a token at/after the reported line (Markdoc reports a block's
    // first line): exact text first, then a fitting shape; then anywhere.
    const unused = raws.filter((t) => !used.has(t));
    const onLine = (t: RawToken): boolean => finding.line === null || t.line >= finding.line;
    const exact = (t: RawToken): boolean => finding.token !== undefined && t.text === finding.token;
    const fits = (t: RawToken): boolean => rawTokenFits(t, finding);
    const candidates = [
      unused.find((t) => onLine(t) && exact(t)),
      unused.find((t) => onLine(t) && fits(t)),
      unused.find(exact),
      unused.find(fits),
    ];
    const tok = candidates.find((c): c is RawToken => c !== undefined);
    if (!tok) continue;
    used.add(tok);
    issues.push(toIssue(tok, finding.reason));
  }
  issues.sort((a, b) => a.from - b.from);
  return issues;
}

/**
 * Markdoc TEXT surfaces (titles, Slides) have no conditional evaluation at all:
 * every `{% %}` they cannot resolve is shown verbatim. A conditional-family
 * token there would print the tag AND its gated text, so such a surface must be
 * withheld whole (owner decision 2026-09-28).
 *
 * Code-aware: the text is read by the SAME prepare → Markdoc.parse → tree walk
 * the Scene body uses, so a `{%` inside a code span or fence stays code and
 * never withholds. A text too large for the parse caps falls back to the raw,
 * code-unaware scan (fail closed).
 */
export function markdocTextWithholds(text: string): boolean {
  if (!text || !text.includes('{')) return false;
  if (!text.includes('{%') && !HAS_SPLIT_OPENER_RE.test(text)) return false;
  const prepared = prepareMarkdocSource(text);
  if (prepared.status === 'refused') return true;
  if (prepared.status === 'too-complex') return rawTextWithholds(text);
  try {
    const ast = Markdoc.parse(prepared.normalized) as unknown as MdNode;
    return withholds(prepared.normalized, ast, markdocTreeFindings(ast, true));
  } catch {
    return true;
  }
}

/** Stateless "any split opener at all" pre-check for the text fast path. */
const HAS_SPLIT_OPENER_RE = /\{[\p{Default_Ignorable_Code_Point}\u2800\s]+%/u;

/**
 * The raw, code-UNAWARE text scan (the over-withholding fallback for a text
 * beyond the parse caps). Linear indexOf walk.
 */
function rawTextWithholds(text: string): boolean {
  if (HIDDEN_OPENER_RE.test(text)) return true;
  if (splitOpeners(text).length > 0) return true;
  if (!text.includes('{%')) return false;
  let cursor = 0;
  for (;;) {
    const open = text.indexOf('{%', cursor);
    if (open === -1) return false;
    if (open > 0 && text[open - 1] === '\\') {
      cursor = open + 2;
      continue;
    }
    const close = text.indexOf('%}', open + 2);
    const lineEnd = text.indexOf('\n', open + 2);
    const body = text.slice(
      open + 2,
      close === -1 ? (lineEnd === -1 ? undefined : lineEnd) : close
    );
    if (conditionalLooking(body)) return true;
    if (close !== -1 && !normalizeConditionalTokens(text.slice(open, close + 2)).ok) return true;
    if (close === -1) return false;
    cursor = close + 2;
  }
}

/** Evaluate a `{% if %}` primary through the sandbox. Never throws → false. */
function evalCondition(primary: unknown, ctx: MarkupContext): boolean {
  try {
    // An `{% unless %}` that survived as a negation (marked by the shim).
    // UNRESOLVABLE ≠ FALSY: negating a missing binding would REVEAL the body the
    // author gated away, so the reference must resolve before we negate it. A
    // resolvable-but-falsy binding (`false`/`0`/`''`) still shows — that is what
    // `unless` means. Applies to the whole condition, so `{% unless score >= 50 %}`
    // with no `score` hides too.
    if (isFunction(primary) && primary.name === UNLESS_FN) {
      const params = primary.parameters ?? {};
      const keys = Object.keys(params);
      if (keys.length !== 1) return false; // fail closed: the shim emits exactly one
      const inner = toLogicNode(params[keys[0]]);
      if (!ctx.varsResolve(inner)) return false;
      return !ctx.truthy(ctx.evaluate(inner));
    }
    return ctx.truthy(ctx.evaluate(toLogicNode(primary)));
  } catch {
    return false; // fail closed
  }
}

/** Resolve a `{% $var %}` value through the sandbox → escaped text. */
function interpolate(v: MdVariable, ctx: MarkupContext): string {
  const path = v.path.map(String).join('.');
  const val = ctx.evaluate({ var: path });
  return ctx.escape(val === null || val === undefined ? '' : String(val));
}

// ---- VALUE FILTERS in interpolation position (`{% upper($name) %}`) ----
//
// Markdoc's value grammar has no pipe: `{{ x | upper }}` is legacy grammar and
// stays legacy grammar (fixture migration converts syntax later). Markdoc speaks
// the CALL form its own grammar already parses — `upper($name)`, `round($score)`,
// `truncate($title, 20)`, `default($nick, "friend")` — and this is where those
// calls are honoured.
//
// The allow-list is `FILTERS` (templating/render.ts): a CLOSED table of TRUSTED,
// pure, no-throw functions, deliberately SEPARATE from `FN_TO_OP` (which gates
// CONDITION calls). Neither list leaks into the other's position: `{% upper($a) %}`
// as a condition still throws in `toLogicNode` → false, and `{% equals($a, 5) %}`
// in interpolation position is not a filter → visible-skip. Widening one surface
// never widens the other.
//
// The pipeline for a filter call is exactly the pipeline for a plain binding,
// with one trusted transform inserted in the middle:
//   ctx.evaluate (sandbox)  →  applyFilter (trusted, closed)  →  ctx.escape  →  ctx.sanitize
// The filter never sees the sandbox, never receives markup, and its output is
// escaped BEFORE it becomes markup, so escape-then-render order is preserved.

/**
 * NESTING BOUND: one level of filter-over-{variable | literal}. That is parity
 * with legacy — `{{ x | upper }}` filters a resolved PATH, and a filter argument
 * there is a raw literal (`fp.split(':')`), never an evaluated expression. So a
 * nested call (`upper(lower($n))`) or a `$var` in the ARGUMENT slot
 * (`default($a, $b)`) is deliberately outside the bound and fails closed to the
 * visible-skip echo below — never silently, and never by growing a second
 * expression evaluator on untrusted content.
 */
const MAX_FILTER_ARGS = 2;

/** A filter ARGUMENT must be a plain literal (parity with legacy's `filter:arg`). */
function filterArg(v: unknown): string | null {
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

/** Markdoc `parameters` keys in positional order, or null when not positional. */
function positionalArgs(fn: MdFunction): unknown[] | null {
  const params = fn.parameters ?? {};
  const keys = Object.keys(params);
  if (keys.length === 0 || keys.length > MAX_FILTER_ARGS) return null;
  const args: unknown[] = [];
  for (let i = 0; i < keys.length; i++) {
    // NAMED args (`upper(x: 1)`) never produce the index keys the shim expects —
    // own-key read on the literal index, so a proto-named parameter can't reach a
    // JS built-in either.
    const key = String(i);
    if (!Object.prototype.hasOwnProperty.call(params, key)) return null;
    args.push((params as Record<string, unknown>)[key]);
  }
  return args;
}

/**
 * Apply an allow-listed FILTER call in interpolation position → escaped text,
 * or `null` when this call is not an expressible filter (unknown name, wrong
 * arity, nested call, non-literal argument) so the caller can visible-skip it.
 */
function interpolateFilter(fn: MdFunction, ctx: MarkupContext): string | null {
  // `FILTERS` is a Map, so an author-controlled name (`constructor`, `toString`)
  // can never resolve to an inherited JS member — the same reason the core uses
  // a Map. Unknown name → null → visible-skip (NOT "the unfiltered value": in
  // markdoc there is no pre-filter text to fall back to).
  if (!FILTERS.has(fn.name)) return null;
  const args = positionalArgs(fn);
  if (args === null) return null;

  const subject = args[0];
  let value: unknown;
  if (isVariable(subject)) {
    value = ctx.evaluate({ var: subject.path.map(String).join('.') }); // the sandbox, as always
  } else if (subject !== null && typeof subject === 'object') {
    return null; // nested call / array / anything structural → outside the bound
  } else {
    value = subject; // a literal subject (`upper("ana")`) is harmless and useful
  }

  let arg: string | undefined;
  if (args.length === 2) {
    const a = filterArg(args[1]);
    if (a === null) return null;
    arg = a;
  }
  // The SHARED application policy (throwing filter → the unfiltered value).
  const out = applyFilter(fn.name, value, arg);
  return ctx.escape(out === null || out === undefined ? '' : String(out));
}

// ---- visible-skip for a call we cannot honour ----

/** Recursion + length bounds on the literal echo (untrusted, possibly deep AST). */
const MAX_ECHO_DEPTH = 3;
const MAX_ECHO_CHARS = 120;

/** Re-emit a parsed value node as the source text an author would have typed. */
function echoValue(v: unknown, depth: number): string {
  if (isVariable(v)) return `$${v.path.map(String).join('.')}`;
  if (isFunction(v)) {
    if (depth >= MAX_ECHO_DEPTH) return '…';
    const params = v.parameters ?? {};
    const args = Object.keys(params)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => echoValue((params as Record<string, unknown>)[k], depth + 1));
    return `${v.name}(${args.join(', ')})`;
  }
  if (typeof v === 'string') return `"${v}"`;
  if (v === null) return 'null';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    if (depth >= MAX_ECHO_DEPTH) return '…';
    return `[${v.map((x) => echoValue(x, depth + 1)).join(', ')}]`;
  }
  return '…'; // anything we cannot name is elided, never stringified
}

/**
 * VISIBLE SKIP for a Function in interpolation position that is not an
 * expressible filter — the owner's 2026-08-06 neutralisation policy, applied to
 * the interpolation path.
 *
 * Before this, a Function fell through to `String(content)` and the reader saw
 * `[object Object]`: engine INTERNALS on the page, for every `{% upper($name) %}`
 * an author wrote. The two candidate answers were empty output and visible skip.
 * EMPTY was rejected for the same reason the mis-cased-keyword ruling rejected a
 * silent drop: it deletes text the author wrote with no signal anywhere, and in
 * interpolation position there is no gated body whose silence would be the safer
 * trade — the only hazard here is misleading the author. So the call is echoed as
 * the literal source it came from: the sentence around it survives, the mistake is
 * visible in the preview, and nothing internal is printed. Content is inert either
 * way — the echo is `ctx.escape`d text and reaches `ctx.sanitize` like everything
 * else, so no name, string literal, or path in it can become markup.
 */
function echoCall(fn: MdFunction, ctx: MarkupContext): string {
  let text = echoValue(fn, 0);
  if (text.length > MAX_ECHO_CHARS) text = `${text.slice(0, MAX_ECHO_CHARS)}…`;
  return ctx.escape(`{% ${text} %}`);
}

function renderChildren(n: MdNode, ctx: MarkupContext): string {
  return (n.children ?? []).map((c) => renderNode(c, ctx)).join('');
}

/**
 * GFM pipe-table column alignment → a CLASS.
 *
 * MEASURED: `Markdoc.parse` already emits real `table`/`thead`/`tbody`/`tr`/
 * `th`/`td` NODE types for a pipe table (markdown-it's GFM table rule is on by
 * default), carrying `attributes.align` = `'left' | 'center' | 'right'` from the
 * delimiter row (ABSENT when the column declares no alignment). The renderer
 * simply had no case for them, so every cell fell through `renderNode`'s default
 * and the whole table degraded to one run of concatenated cell text.
 *
 * Alignment cannot be an inline `style` (the sink's FORBID_ATTR drops `style`,
 * correctly — never relax the sanitizer on untrusted content), and we do NOT
 * emit the presentational `align=` attribute legacy's `marked` produces. A class
 * is the one carrier that survives the sink and that the app's stylesheet can
 * target (`Markdown.svelte` styles `.markdown-content` the same way it styles
 * the `callout` construct classes).
 *
 * CLOSED map, own-key lookup: `align` is derived from the delimiter row, never
 * from author-interpolated text, but the value is still untrusted input — so
 * anything outside the three known keywords yields NO class rather than a
 * guessed one (fail closed), and the emitted string is a fixed literal that
 * never concatenates author text into an attribute.
 */
const TABLE_ALIGN_CLASS: Record<string, string> = {
  left: 'align-left',
  center: 'align-center',
  right: 'align-right',
};

/** ` class="align-right"` for an aligned cell, `''` otherwise. */
function alignClassAttr(n: MdNode): string {
  const raw = n.attributes?.align;
  if (typeof raw !== 'string') return '';
  if (!Object.prototype.hasOwnProperty.call(TABLE_ALIGN_CLASS, raw)) return '';
  return ` class="${TABLE_ALIGN_CLASS[raw]}"`;
}

function renderText(n: MdNode, ctx: MarkupContext): string {
  const c = n.attributes?.content;
  if (isVariable(c)) return interpolate(c, ctx);
  // A CALL in interpolation position (`{% upper($name) %}`). Markdoc parses it to
  // a `Function` value; before this branch it fell straight through to
  // `String(c)` and printed `[object Object]` on the page.
  if (isFunction(c)) return interpolateFilter(c, ctx) ?? echoCall(c, ctx);
  return ctx.escape(c === null || c === undefined ? '' : String(c));
}

function renderTag(n: MdNode, ctx: MarkupContext): string {
  const tag = n.tag ?? '';
  if (!ALLOWED_TAGS.has(tag)) return ''; // unknown tag → drop content (fail closed)
  if (tag === 'else') return ''; // handled inside `if`
  if (tag === 'if') return renderIf(n, ctx);
  // Static constructs (callout, card, …) — registry-driven dispatch. The entry
  // owns the (escape-then-emit) render; children are rendered FIRST so the
  // construct only composes safe HTML. Unlisted tags never reach here (dropped
  // above), so a construct render only ever runs for a registered, vetted tag.
  const construct = STATIC_CONSTRUCTS[tag];
  if (construct) return construct.render(n.attributes, renderChildren(n, ctx), ctx);
  return '';
}

function renderIf(n: MdNode, ctx: MarkupContext): string {
  // children are flat: [..then.., {tag:'else'}, ..else..]
  const thenNodes: MdNode[] = [];
  const elseNodes: MdNode[] = [];
  let sawElse = false;
  for (const c of n.children ?? []) {
    if (c.type === 'tag' && c.tag === 'else') {
      sawElse = true;
      continue;
    }
    (sawElse ? elseNodes : thenNodes).push(c);
  }
  const branch = evalCondition(n.attributes?.primary, ctx) ? thenNodes : elseNodes;
  return branch.map((c) => renderNode(c, ctx)).join('');
}

/** Allow-listed Node → HTML. Unknown standard nodes degrade to their children. */
function renderNode(n: MdNode, ctx: MarkupContext): string {
  switch (n.type) {
    case 'document':
    case 'inline':
      return renderChildren(n, ctx);
    case 'text':
      return renderText(n, ctx);
    case 'heading': {
      const lvl = Math.min(6, Math.max(1, Number(n.attributes?.level) || 1));
      return `<h${lvl}>${renderChildren(n, ctx)}</h${lvl}>`;
    }
    case 'paragraph':
      return `<p>${renderChildren(n, ctx)}</p>`;
    case 'strong':
      return `<strong>${renderChildren(n, ctx)}</strong>`;
    case 'em':
      return `<em>${renderChildren(n, ctx)}</em>`;
    case 's':
      return `<del>${renderChildren(n, ctx)}</del>`;
    case 'code':
      return `<code>${ctx.escape(String(n.attributes?.content ?? ''))}</code>`;
    case 'link': {
      const rawHref = attrValue(n.attributes?.href, ctx, '#');
      // Guarded-paths (Design C): a `[label](choice:ID)` PLACEMENT marker. The
      // target/guard live ONLY on the edge — the marker carries no routing, so
      // we NEVER put `choice:…` in an href. Resolve ENGINE-SIDE through the gate
      // resolver (slice 3d), which reflects the output's EDGE GUARD inline:
      //   • 'live'     → the trusted affordance (an <a> — <button> is
      //                  FORBID_TAGS-stripped; navigation resolves player-side by
      //                  data-choice-id → getChoice → the validated edge). The
      //                  ONLY state that carries data-choice-id, so 3c's click
      //                  delegation only ever routes a live choice.
      //   • 'disabled' → shown-but-inert span, NO data-choice-id (a gated path
      //                  that is visible-but-not-yet-available reads as such).
      //   • 'hidden'   → the label as PLAIN PROSE only (gated out, but the
      //                  sentence stays intact and readable).
      //   • null       → unknown/dangling id → inert broken span
      //                  (fail-open-to-inert, never wrong routing).
      // `href="#"` never derives from author input, so `choice:javascript:…`
      // smuggling is impossible.
      const choiceMatch = /^choice:([A-Za-z0-9_-]{1,64})$/.exec(rawHref);
      if (choiceMatch) {
        const id = choiceMatch[1];
        const state = ctx.choiceState?.(id) ?? null;
        if (state === 'live') {
          return `<a href="#" data-choice-id="${ctx.escape(id)}" class="cy-choice">${renderChildren(n, ctx)}</a>`;
        }
        if (state === 'disabled') {
          return `<span class="cy-choice cy-choice-disabled" title="This path isn't available yet">${renderChildren(n, ctx)}</span>`;
        }
        if (state === 'hidden') {
          // gated out: no affordance, no wrapper — the prose sentence survives.
          return renderChildren(n, ctx);
        }
        return `<span class="cy-choice-broken" title="This choice isn't wired up yet">${renderChildren(n, ctx)}</span>`;
      }
      // Input PLACEMENT marker `[label](input:ID)` — the exact sibling of the
      // choice marker (markup-first constructs dd-2026-07-06 §7, Design C model).
      // The marker only RELOCATES where an inspector-authored input renders; the
      // input's type/options/capture-var live in trusted node data, so the marker
      // carries ZERO routing and NEVER touches an href. Resolve ENGINE-SIDE
      // through the SAME `choiceState` resolver (it covers every output incl.
      // inputs): a real output on this node → a sanitize-safe BLOCK PLACEHOLDER
      // the trusted app hydrates with the real input component (data-* survives
      // DOMPurify, exactly like data-choice-id); a dangling/forged id → the inert
      // broken span (fail-closed). The marker's LABEL is NOT rendered in v1 — the
      // output's own label wins; the link text is source-readability only.
      const inputMatch = /^input:([A-Za-z0-9_-]{1,64})$/.exec(rawHref);
      if (inputMatch) {
        const id = inputMatch[1];
        const state = ctx.choiceState?.(id) ?? null;
        if (state) {
          // empty placeholder — the app renders the input component here.
          return `<div class="cy-input-slot" data-input-id="${ctx.escape(id)}"></div>`;
        }
        return `<span class="cy-choice-broken" title="This input isn't wired up yet">${renderChildren(n, ctx)}</span>`;
      }
      // Video-stage PLACEMENT marker `[label](video:stage)` — the singleton sibling
      // of the choice/input markers (Design C, markup-first). It only RELOCATES
      // where the interactive video stage renders within the scene's prose; the
      // stage's source/regions live in trusted node data, so the marker carries
      // ZERO routing and never touches an href. The target is a FIXED keyword
      // (`stage`) — a scene has exactly one stage — resolved to a sanitize-safe
      // BLOCK placeholder the video host mounts the real <VideoScene> into (empty
      // div, data-less, exactly like the input slot). Absent marker = the default
      // (stage leads, prose below), so every saved scenario is byte-identical.
      // The `video:` namespace fails CLOSED: any target other than `stage` is an
      // inert broken span, never a live link. Label is source-readability only
      // (not rendered — the stage carries its own chrome), like the input marker.
      const videoMatch = /^video:([A-Za-z0-9_-]{1,64})$/.exec(rawHref);
      if (videoMatch) {
        if (videoMatch[1] === 'stage') return `<div class="cy-video-stage-slot"></div>`;
        return `<span class="cy-choice-broken" title="This video marker isn't recognized">${renderChildren(n, ctx)}</span>`;
      }
      const href = ctx.escape(rawHref);
      const title = n.attributes?.title
        ? ` title="${ctx.escape(attrValue(n.attributes.title, ctx))}"`
        : '';
      return `<a href="${href}"${title}>${renderChildren(n, ctx)}</a>`;
    }
    case 'image': {
      const src = ctx.escape(attrValue(n.attributes?.src, ctx, ''));
      const alt = ctx.escape(attrValue(n.attributes?.alt, ctx, ''));
      return `<img src="${src}" alt="${alt}" />`;
    }
    case 'list': {
      const tag = n.attributes?.ordered ? 'ol' : 'ul';
      return `<${tag}>${renderChildren(n, ctx)}</${tag}>`;
    }
    case 'item':
      return `<li>${renderChildren(n, ctx)}</li>`;
    case 'blockquote':
      return `<blockquote>${renderChildren(n, ctx)}</blockquote>`;
    // ── GFM pipe tables ────────────────────────────────────────────────────
    // Semantic HTML through the SAME escape-then-render discipline as every
    // other case: a cell emits no text of its own, it only wraps its already-
    // rendered children, so an interpolated `{% $var %}` inside a cell is still
    // `ctx.escape`d by `renderText` and a `[l](choice:id)` marker inside a cell
    // still resolves through `ctx.choiceState` — the cell adds no second path
    // to markup. `thead`/`tbody` are emitted only when Markdoc produced them
    // (a header-only table has no `tbody`), and the final `ctx.sanitize` still
    // gets the last word on every tag and attribute below.
    case 'table':
      return `<table>${renderChildren(n, ctx)}</table>`;
    case 'thead':
      return `<thead>${renderChildren(n, ctx)}</thead>`;
    case 'tbody':
      return `<tbody>${renderChildren(n, ctx)}</tbody>`;
    case 'tr':
      return `<tr>${renderChildren(n, ctx)}</tr>`;
    case 'th':
      return `<th${alignClassAttr(n)}>${renderChildren(n, ctx)}</th>`;
    case 'td':
      return `<td${alignClassAttr(n)}>${renderChildren(n, ctx)}</td>`;
    case 'fence': {
      const lang = n.attributes?.language
        ? ` class="language-${ctx.escape(String(n.attributes.language))}"`
        : '';
      return `<pre><code${lang}>${ctx.escape(String(n.attributes?.content ?? ''))}</code></pre>`;
    }
    case 'comment':
      // The default tokenizer has comments disabled. Only our SVG block tokens
      // use this inert Markdoc leaf type, which carries the token's raw content.
      return sanitizeStandaloneSvg(String(n.attributes.content ?? ''));
    case 'hr':
      return '<hr />';
    case 'softbreak':
      return '\n';
    case 'hardbreak':
      return '<br />\n';
    case 'tag':
      return renderTag(n, ctx);
    default:
      // unknown standard node: keep its content; DOMPurify is the final gate.
      return renderChildren(n, ctx);
  }
}

const svgBlockProbe = new Markdoc.Tokenizer({ html: true });
const markdocTokenizer = new Markdoc.Tokenizer();

/** Use Markdown's block rules to distinguish pasted SVG from a code example.
 * The HTML-aware probe contributes only SVG ranges; ordinary Markdoc parsing
 * still runs with HTML disabled, so no other raw markup gains meaning. */
function parseMarkdocScene(source: string) {
  if (!HAS_INLINE_SVG.test(source)) return Markdoc.parse(source);
  const lines = source.split(/\r\n?|\n/);
  const rewritten: string[] = [];
  const blocks = new Map<number, string>();
  let cursor = 0;
  for (const token of svgBlockProbe.tokenize(source)) {
    if (token.type !== 'html_block' || !token.map || !isStandaloneSvgBlock(token.content)) continue;
    const [start, end] = token.map;
    // This is a standalone block, not an HTML token with list/quote prefixes.
    if (lines.slice(start, end).join('\n').trim() !== token.content.trim()) continue;
    rewritten.push(...lines.slice(cursor, start));
    blocks.set(rewritten.length, token.content);
    rewritten.push('```cynario-inline-svg', '', '```');
    cursor = end;
  }
  if (blocks.size === 0) return Markdoc.parse(source);
  rewritten.push(...lines.slice(cursor));
  const tokens = markdocTokenizer.tokenize(rewritten.join('\n'));
  for (const token of tokens) {
    if (token.type !== 'fence' || token.info !== 'cynario-inline-svg' || !token.map) continue;
    const svg = blocks.get(token.map[0]);
    if (svg && token.map[1] === token.map[0] + 3) {
      token.type = 'comment';
      token.content = svg;
    }
  }
  return Markdoc.parse(tokens);
}

export const markdocParser: MarkupParser = {
  id: 'markdoc',
  render(source, ctx) {
    // Legacy→Markdoc shim (two normalizations at ONE pre-parse seam). Existing
    // content is legacy-authored; Markdoc's native conditional grammar differs in
    // two ways that each SWALLOW trailing content, so we rewrite both before parse.
    //
    //   1. CLOSER. Legacy `{% endif %}` / `{% endunless %}` are NOT Markdoc's
    //      native closer (`{% /if %}`), so `Markdoc.parse` never closes the `if`
    //      and everything after it is absorbed into the (unrendered) else-branch.
    //      → normalize to `{% /if %}`.
    //   2. ELSE. Legacy `{% else %}` is a BARE tag; Markdoc reads a non-self-closing
    //      tag as an OPENING tag and nests ALL following siblings (the else body,
    //      the closer, AND every node after the conditional) as its children — then
    //      `renderIf` drops the un-taken branch, so trailing content vanishes even
    //      when the closer is correct. Markdoc's native form is the SELF-CLOSING
    //      annotation `{% else /%}`, a leaf that splits the branch without nesting.
    //      → normalize a bare `{% else %}` to `{% else /%}`. Already-native
    //      `{% else /%}` (and any `{% else … /%}`) has `/%}` not `%}`, so the
    //      regex's `%\}` never matches it — it passes through untouched.
    //
    // (Cheap string passes; the DoS caps run on the result below.)
    //   3. CONDITION EXPRESSION. Markdoc's value grammar accepts only `$var`,
    //      literals and `name(arg, …)` CALLS — no infix operators whatsoever.
    //      Legacy writes `{% if reported %}` and `{% if score >= 50 %}`; neither
    //      is a Markdoc value, so the whole conditional failed to parse — and
    //      because the body then survives as an ordinary sibling, the "hidden"
    //      branch RENDERED (that leak is now caught by the parse-error guard
    //      below, which turned every comparison into a refusal instead).
    //      `normalizeConditionals` rewrites the forms an author actually writes
    //      into the call form: a bare token gains its `$`, an infix comparison
    //      becomes `gte($score, 50)`, `not X` becomes `not(X)`, and an opening
    //      `{% unless X %}` becomes the marked `_unless(X)` (same negation, plus
    //      the fail-closed-on-unresolvable rule `unless` needs — see UNLESS_FN).
    //      Evaluation still happens ONLY in our sandbox —
    //      FN_TO_OP maps the call onto an operator `evaluate.ts` already has.
    //      Anything the shim cannot read confidently is left VERBATIM, so the
    //      parse-error guard refuses it rather than guessing (fail closed).
    //
    //   0. CONDITIONAL-TOKEN RECOGNITION (shared across all three engines).
    //      `{%- if x -%}` matches none of the shims/guards below — not the
    //      closer replace, not `COND_TAG_RE`, not `CONDITIONAL_TOKEN_RE`, and
    //      not `maxTemplateDepth`'s opening-tag test — so the tag was dropped
    //      as unknown, its GATED BODY rendered, and the dashed form also
    //      slipped past the nesting cap. Normalising first fixes all four at
    //      once; obvious malformed conditional intent refuses here (fail
    //      closed), and a token the seam will not execute is MARKED (see
    //      `markToken`) so the tree check below withholds it.
    // Fail-closed DoS guard BEFORE the (super-linear) Markdoc.parse: raw length
    // first (O(1)), then the full triple guard on the REWRITTEN source (what
    // Markdoc.parse sees). Every notice goes through the SAME sanitize sink so
    // there is never an un-sanitized or thrown path out of render.
    const prepared = prepareMarkdocSource(source);
    if (prepared.status === 'too-complex') {
      return ctx.sanitize('<p class="markup-notice">[content too complex to render]</p>');
    }
    if (prepared.status === 'refused') return ctx.sanitize(REFUSAL_NOTICE_HTML);
    const normalized = prepared.normalized;
    let html = '';
    try {
      const ast = parseMarkdocScene(normalized) as unknown as MdNode;
      // FAIL CLOSED ON A MALFORMED CONDITIONAL.
      //
      // `evalCondition` already fails closed, but only for a condition Markdoc
      // managed to PARSE into an `if` tag. A condition it cannot express never
      // becomes a tag at all: it parses to an `error` node and the body survives
      // as an ordinary sibling, so hidden content RENDERS. Measured: `{% if $n > 5 %}`
      // with n=1 emitted its body, while legacy and remark both hid it.
      //
      // The shim above now EXPRESSES the common cases (comparisons, `not X`, an
      // opening `{% unless X %}`), so this guard is no longer the answer for
      // them — it remains the backstop for everything still outside Markdoc's
      // grammar (e.g. infix `and`/`or`, an operand the shim could not read).
      //
      // A well-formed document produces no error nodes, so refusing the whole
      // render here costs nothing on valid content and never leaks on invalid
      // content. Same notice sink as the DoS guard above.
      // Narrow: a missing-closer-style parse error only risks a LEAK when the
      // source actually gates content on a condition. Ordinary markdown quirks
      // elsewhere in a Scene must still render.
      //
      // WITHHOLD + WARN (2026-09-28): independently of that, any tag that would
      // print LITERALLY outside code — a marked token, a hidden-character
      // opener, an `error` node (a `{% … %}` Markdoc could not parse), or an
      // orphan closer (its opener never became a tag) — withholds the body.
      // `markdocTreeFindings` also restores marked tokens inside code spans and
      // fences, so it must run before `renderNode`.
      if (withholds(normalized, ast, markdocTreeFindings(ast))) {
        return ctx.sanitize(REFUSAL_NOTICE_HTML);
      }
      html = renderNode(ast, ctx);
    } catch {
      html = ''; // parse failure → emit nothing rather than unstructured input
    }
    // FINAL fail-closed sink — never bypassed.
    return ctx.sanitize(html);
  },
};
