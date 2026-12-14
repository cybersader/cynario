/**
 * Reference scanner — find every place a state name (variable / computed /
 * segment id) is REFERENCED throughout a scenario. Pure functions, no store.
 *
 * Two distinct reference surfaces are walked:
 *
 *  A. MARKUP strings (`node.data.content` / `.title`) — tokenized with the
 *     renderer's own SPLIT regex so the scan sees exactly what would render:
 *       `{{ name }}` / `{{ name | filter }}`          (legacy / remark binding)
 *       `{% if name %}` / `{% unless %}` / `{% elsif %}` (whole-token var)
 *       `{% $name %}` / `{% if $name %}`               (Markdoc `$` sigil)
 *  B. Logic ASTs — every `{var:"a.b"}` / `{var:["a.b", default]}` node, plus
 *     Action write-targets (`{type:'set', var:'x'}`) and `input.var` capture
 *     targets. The dot-path HEAD is the referenced name (`resolveVar` walks
 *     the rest as property traversal).
 *
 * One pass over the scenario (`scanReferences`) powers find-usages
 * (`findReferences`), the Explorer's per-entry counts (`referenceCounts`),
 * the "applies to this scenario / this scene" framing (`usageScope`), and the
 * edit-once rename (`renameStateReferences` — the exact inverse walk, so a
 * rename rewrites precisely the sites the scan reports).
 */
import type { Scenario, ScenarioNode, ScenarioEdge, Output, LogicRule } from '@/types/scenario';
import type { Action, LogicNode } from './types';
import { MAX_DEPTH } from './types';
import { SPLIT } from '../templating/render';
import { stripTagDashes } from '../templating/conditionalTokens';
import { safeEmitFormula } from './formula';

// ============================================================
// Types
// ============================================================

export type ReferenceKind =
  | 'markup' // {{ }} / {% if %} / {% $x %} in a Scene's content or title
  | 'guard' // edge routing guard
  | 'visibility' // edge show/disable condition
  | 'onChoice' // choice effect (action target or value expression)
  | 'onEnter' // scene arrive effect
  | 'onExit' // scene leave effect
  | 'display' // node conditional-display binding
  | 'input' // player-input capture target (output.input.var)
  | 'computed' // another computed value's expression
  | 'segment' // a named condition's AST
  | 'outcomeRule' // an outcome rule's `when`
  | 'variableInitial'; // a variable's initial-value expression

export interface StateReference {
  kind: ReferenceKind;
  /** The Scene this reference belongs to (edge references use the SOURCE Scene). */
  sceneId?: string;
  edgeId?: string;
  outputId?: string;
  /** Owning entry id for scenario-level references (the computed/segment/rule/variable). */
  ownerId?: string;
  /** Short human-readable snippet of the referencing site. */
  snippet: string;
}

export type UsageScope =
  | { kind: 'unused' }
  | { kind: 'scene'; sceneId: string }
  | { kind: 'scenario' };

// ============================================================
// Markup tokens
// ============================================================

const CONDITIONAL_TAGS = new Set(['if', 'unless', 'elsif']);
const IDENT_PATH = /^[A-Za-z_][A-Za-z0-9_.]*$/;
const MARKDOC_VAR = /\$([A-Za-z_][A-Za-z0-9_]*)/g;

/** Head segment of a dot-path (the declared name `resolveVar` starts from). */
function headOf(path: string): string {
  return path.split('.')[0];
}

/**
 * The state name(s) one template token references (usually 0 or 1).
 * Mirrors render.ts (`resolveToken` / the if|unless branch reader) + the
 * Markdoc `$` sigil forms from markupCapabilities.
 */
export function tokenReferences(token: string): string[] {
  if (token.startsWith('{{') && token.endsWith('}}')) {
    // {{ path | filter }} — path is everything before the first pipe.
    let path = token.slice(2, -2).split('|')[0].trim();
    if (path.startsWith('$')) path = path.slice(1); // lenient Markdoc-ish form
    return IDENT_PATH.test(path) ? [headOf(path)] : [];
  }
  if (token.startsWith('{%') && token.endsWith('%}')) {
    // Whitespace-control dashes are stripped exactly as the shared render seam
    // strips them (templating/conditionalTokens.ts), so `{%- if score -%}` is
    // scanned as the reference it now renders as — the scanner cannot drift
    // from the renderer's recognition.
    const { body: tag } = stripTagDashes(token.slice(2, -2));
    const [kw, ...rest] = tag.split(/\s+/);
    if (CONDITIONAL_TAGS.has(kw)) {
      // The engine reads the WHOLE remaining token as one var name;
      // Markdoc prefixes it with `$`.
      let cond = rest.join(' ');
      if (cond.startsWith('$')) cond = cond.slice(1);
      return IDENT_PATH.test(cond) ? [headOf(cond)] : [];
    }
    if (kw?.startsWith('$')) {
      // Markdoc binding: {% $name %}
      const path = kw.slice(1);
      return IDENT_PATH.test(path) ? [headOf(path)] : [];
    }
    // Other tags (e.g. Markdoc attributes): any `$name` occurrences.
    const out: string[] = [];
    for (const m of tag.matchAll(MARKDOC_VAR)) out.push(m[1]);
    return out;
  }
  return [];
}

/** Trim a snippet for display (single line, bounded). */
function clip(s: string, max = 64): string {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

function scanMarkup(
  text: string | undefined,
  visit: (name: string, snippet: string) => void
): void {
  if (!text || (!text.includes('{{') && !text.includes('{%'))) return;
  for (const part of text.split(SPLIT)) {
    if (!part || (!part.startsWith('{{') && !part.startsWith('{%'))) continue;
    for (const name of tokenReferences(part)) visit(name, clip(part));
  }
}

// ============================================================
// Logic ASTs
// ============================================================

/** Visit the head of every `{var}` path inside an AST (proto-safe, depth-capped). */
export function walkAstVarHeads(node: LogicNode, visit: (head: string) => void, depth = 0): void {
  if (depth > MAX_DEPTH) return;
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walkAstVarHeads(child as LogicNode, visit, depth + 1);
    return;
  }
  const rec = node as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length === 1 && keys[0] === 'var') {
    const raw = rec.var;
    const path = Array.isArray(raw) ? raw[0] : raw;
    if (typeof path === 'string' && path) {
      const head = headOf(path);
      if (head) visit(head);
    }
    // {var:["x", default]} — the default is itself an expression.
    if (Array.isArray(raw)) {
      for (const d of raw.slice(1)) walkAstVarHeads(d as LogicNode, visit, depth + 1);
    }
    return;
  }
  for (const value of Object.values(rec)) walkAstVarHeads(value as LogicNode, visit, depth + 1);
}

/** Names one AST site references (deduped — a site is ONE reference). */
function astNames(ast: LogicNode | undefined): string[] {
  if (ast === undefined) return [];
  const seen = new Set<string>();
  walkAstVarHeads(ast, (h) => seen.add(h));
  return [...seen];
}

/** Names one Action references: its write target + its value expressions. */
function actionNames(a: Action): string[] {
  const seen = new Set<string>();
  const rec = a as unknown as Record<string, unknown>;
  if (typeof rec.var === 'string' && rec.var) seen.add(headOf(rec.var));
  for (const key of ['value', 'min', 'max'] as const) {
    if (rec[key] !== undefined) walkAstVarHeads(rec[key] as LogicNode, (h) => seen.add(h));
  }
  return [...seen];
}

// ============================================================
// The single-pass scan
// ============================================================

/**
 * Walk every reference surface once, calling `visit(name, ref)` for each
 * (referenced name, reference site) pair. All query helpers build on this.
 */
export function scanReferences(
  scenario: Scenario,
  visit: (name: string, ref: StateReference) => void
): void {
  const emitAst = (ast: LogicNode | undefined, ref: Omit<StateReference, 'snippet'>): void => {
    if (ast === undefined) return;
    const names = astNames(ast);
    if (names.length === 0) return;
    const snippet = clip(safeEmitFormula(ast));
    for (const name of names) visit(name, { ...ref, snippet });
  };
  const emitActions = (
    actions: Action[] | undefined,
    ref: Omit<StateReference, 'snippet'>
  ): void => {
    if (!actions) return;
    for (const a of actions) {
      const rec = a as unknown as Record<string, unknown>;
      const snippet = clip(`${String(rec.type ?? 'do')} ${String(rec.var ?? '')}`);
      for (const name of actionNames(a)) visit(name, { ...ref, snippet });
    }
  };
  // COMPOSE (Phase 3): a rule LIST (`enter`/`exit`/edge `rules`) carries an
  // ordered stack of WHEN/IF/DO rules — walk each rule's `if` guard AND its
  // `do` actions (same surfaces as the legacy single-rule fields), tagged
  // with the entry's `id` so a reference is traceable to its rule. Phase-2
  // `branches` aren't authored yet, but are walked too so find/rename never
  // silently misses a reference buried inside one.
  const emitRules = (
    rules: LogicRule[] | undefined,
    kind: ReferenceKind,
    base: Omit<StateReference, 'snippet' | 'kind' | 'ownerId'>
  ): void => {
    if (!rules) return;
    for (const rule of rules) {
      emitAst(rule.if, { kind, ...base, ownerId: rule.id });
      emitActions(rule.do, { kind, ...base, ownerId: rule.id });
      for (const branch of rule.branches ?? []) {
        emitAst(branch.if, { kind, ...base, ownerId: rule.id });
        emitActions(branch.do, { kind, ...base, ownerId: rule.id });
      }
    }
  };

  // A. Scenes — markup + node logic + input capture targets
  for (const node of scenario.nodes ?? []) {
    const base = { sceneId: node.id } as const;
    scanMarkup(node.data?.content, (name, snippet) =>
      visit(name, { kind: 'markup', ...base, snippet })
    );
    scanMarkup(node.data?.title, (name, snippet) =>
      visit(name, { kind: 'markup', ...base, snippet })
    );
    emitActions(node.data?.logic?.onEnter, { kind: 'onEnter', ...base });
    emitActions(node.data?.logic?.onExit, { kind: 'onExit', ...base });
    emitRules(node.data?.logic?.enter, 'onEnter', base);
    emitRules(node.data?.logic?.exit, 'onExit', base);
    if (node.data?.logic?.display) {
      for (const [key, expr] of Object.entries(node.data.logic.display)) {
        emitAst(expr, { kind: 'display', ...base, ownerId: key });
      }
    }
    for (const output of node.data?.outputs ?? []) {
      const v = output.input?.var;
      if (v) {
        visit(headOf(v), {
          kind: 'input',
          ...base,
          outputId: output.id,
          snippet: clip(`captures into ${v}`),
        });
      }
    }
  }

  // B. Edges — guard / visibility / onChoice
  for (const edge of scenario.edges ?? []) {
    const base = { sceneId: edge.source, edgeId: edge.id, outputId: edge.sourceHandle } as const;
    const logic = edge.data?.logic;
    if (!logic) continue;
    emitAst(logic.guard, { kind: 'guard', ...base });
    emitAst(logic.visibility?.condition, { kind: 'visibility', ...base });
    emitActions(logic.onChoice, { kind: 'onChoice', ...base });
    emitRules(logic.rules, 'onChoice', base);
  }

  // C. Scenario-level entries
  for (const c of scenario.computed ?? []) emitAst(c.expr, { kind: 'computed', ownerId: c.id });
  for (const seg of scenario.segments ?? []) emitAst(seg.ast, { kind: 'segment', ownerId: seg.id });
  for (const rule of scenario.outcomeRules ?? []) {
    emitAst(rule.when, { kind: 'outcomeRule', ownerId: rule.id });
  }
  for (const v of scenario.variables ?? []) {
    emitAst(v.initial, { kind: 'variableInitial', ownerId: v.id });
  }
}

/** Every reference to `name` throughout the scenario (find-usages). */
export function findReferences(scenario: Scenario, name: string): StateReference[] {
  const out: StateReference[] = [];
  scanReferences(scenario, (n, ref) => {
    if (n === name) out.push(ref);
  });
  return out;
}

/**
 * Reference counts for EVERY name in one pass — compute once per scenario
 * mutation (the Explorer derives from the store), never per row.
 */
export function referenceCounts(scenario: Scenario): Map<string, number> {
  const counts = new Map<string, number>();
  scanReferences(scenario, (n) => counts.set(n, (counts.get(n) ?? 0) + 1));
  return counts;
}

/**
 * Count + scope for EVERY referenced name in one pass — what the Explorer
 * derives per scenario mutation (never per row / per render).
 */
export function usageIndex(scenario: Scenario): Map<string, { count: number; scope: UsageScope }> {
  const acc = new Map<string, { count: number; scenes: Set<string> | 'scenario' }>();
  scanReferences(scenario, (n, ref) => {
    let cur = acc.get(n);
    if (!cur) {
      cur = { count: 0, scenes: new Set<string>() };
      acc.set(n, cur);
    }
    cur.count += 1;
    if (cur.scenes === 'scenario') return;
    if (!ref.sceneId) cur.scenes = 'scenario';
    else cur.scenes.add(ref.sceneId);
  });
  const out = new Map<string, { count: number; scope: UsageScope }>();
  for (const [n, { count, scenes }] of acc) {
    const scope: UsageScope =
      scenes === 'scenario' || scenes.size > 1
        ? { kind: 'scenario' }
        : { kind: 'scene', sceneId: [...scenes][0] };
    out.set(n, { count, scope });
  }
  return out;
}

/**
 * Usage-scope framing for an entry's references: referenced by exactly ONE
 * Scene → "applies to this scene"; anything wider (multiple Scenes, or any
 * scenario-level site) → "applies to this scenario". Storage is always
 * scenario-wide — this frames USAGE, it is not a storage scope.
 */
export function usageScope(refs: StateReference[]): UsageScope {
  if (refs.length === 0) return { kind: 'unused' };
  const scenes = new Set<string>();
  for (const r of refs) {
    if (!r.sceneId) return { kind: 'scenario' };
    scenes.add(r.sceneId);
  }
  const [only] = [...scenes];
  return scenes.size === 1 ? { kind: 'scene', sceneId: only } : { kind: 'scenario' };
}

// ============================================================
// Rename — rewrite every reference (the edit-once contract)
// ============================================================

function renamePath(path: string, from: string, to: string): string {
  const [head, ...rest] = path.split('.');
  if (head !== from) return path;
  return [to, ...rest].join('.');
}

/** Rewrite one template token, mirroring `tokenReferences` exactly. */
export function renameToken(token: string, from: string, to: string): string {
  if (token.startsWith('{{') && token.endsWith('}}')) {
    return token.replace(
      /^(\{\{\s*)(\$?)([A-Za-z_][A-Za-z0-9_.]*)/,
      (m, open: string, sigil: string, path: string) =>
        headOf(path) === from ? `${open}${sigil}${renamePath(path, from, to)}` : m
    );
  }
  if (token.startsWith('{%') && token.endsWith('%}')) {
    const inner = token.slice(2, -2);
    const tag = inner.trim();
    const [kw, ...rest] = tag.split(/\s+/);
    if (CONDITIONAL_TAGS.has(kw)) {
      const cond = rest.join(' ');
      const sigil = cond.startsWith('$') ? '$' : '';
      const path = sigil ? cond.slice(1) : cond;
      if (IDENT_PATH.test(path) && headOf(path) === from) {
        // Preserve the original condition text positionally (same-length split).
        const idx = token.lastIndexOf(cond);
        return `${token.slice(0, idx)}${sigil}${renamePath(path, from, to)}${token.slice(idx + cond.length)}`;
      }
      return token;
    }
    if (kw?.startsWith('$')) {
      const path = kw.slice(1);
      if (IDENT_PATH.test(path) && headOf(path) === from) {
        const idx = token.indexOf(kw);
        return `${token.slice(0, idx)}$${renamePath(path, from, to)}${token.slice(idx + kw.length)}`;
      }
      return token;
    }
    // Other tags: rewrite `$from` occurrences (Markdoc attribute bindings).
    return token.replace(MARKDOC_VAR, (m, name: string) => (name === from ? `$${to}` : m));
  }
  return token;
}

function renameMarkup(text: string | undefined, from: string, to: string): string | undefined {
  if (!text || (!text.includes('{{') && !text.includes('{%'))) return text;
  return text
    .split(SPLIT)
    .map((part) =>
      part && (part.startsWith('{{') || part.startsWith('{%')) ? renameToken(part, from, to) : part
    )
    .join('');
}

/** Deep-rewrite `{var}` heads (and default expressions) inside an AST. */
export function renameAstVars(node: LogicNode, from: string, to: string, depth = 0): LogicNode {
  if (depth > MAX_DEPTH) return node;
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node))
    return node.map((c) => renameAstVars(c as LogicNode, from, to, depth + 1));
  const rec = node as Record<string, LogicNode>;
  const keys = Object.keys(rec);
  if (keys.length === 1 && keys[0] === 'var') {
    const raw = rec.var;
    if (typeof raw === 'string') return { var: renamePath(raw, from, to) };
    if (Array.isArray(raw) && typeof raw[0] === 'string') {
      return {
        var: [
          renamePath(raw[0], from, to),
          ...raw.slice(1).map((d) => renameAstVars(d as LogicNode, from, to, depth + 1)),
        ],
      };
    }
    return node;
  }
  const out: Record<string, LogicNode> = {};
  for (const [k, v] of Object.entries(rec)) out[k] = renameAstVars(v, from, to, depth + 1);
  return out;
}

function renameActions(
  actions: Action[] | undefined,
  from: string,
  to: string
): Action[] | undefined {
  if (!actions) return actions;
  return actions.map((a) => {
    const rec = { ...(a as unknown as Record<string, unknown>) };
    if (typeof rec.var === 'string') rec.var = renamePath(rec.var, from, to);
    for (const key of ['value', 'min', 'max'] as const) {
      if (rec[key] !== undefined) rec[key] = renameAstVars(rec[key] as LogicNode, from, to);
    }
    return rec as unknown as Action;
  });
}

/**
 * Rewrite a COMPOSE rule LIST (`enter`/`exit`/edge `rules`) — the exact
 * inverse of `emitRules` above: each rule's `if` guard and `do` actions, plus
 * (defensively) Phase-2 `branches`, so a rename never leaves a stale
 * reference stranded inside a rule stack.
 */
function renameRules(
  rules: LogicRule[] | undefined,
  from: string,
  to: string
): LogicRule[] | undefined {
  if (!rules) return rules;
  return rules.map((rule) => ({
    ...rule,
    if: rule.if === undefined ? rule.if : renameAstVars(rule.if, from, to),
    do: renameActions(rule.do, from, to),
    branches: rule.branches?.map((b) => ({
      ...b,
      if: b.if === undefined ? b.if : renameAstVars(b.if, from, to),
      do: renameActions(b.do, from, to) ?? b.do,
    })),
  }));
}

/**
 * Return a new scenario with EVERY reference to `from` rewritten to `to`
 * (markup tokens, ASTs, action targets, input captures, scenario-level
 * expressions). Declarations themselves (the variables/computed/segments
 * entries' own ids) are NOT touched — the caller renames the entry.
 * Inverse-exact with itself: rename(rename(s, a, b), b, a) === s wherever the
 * scanner found references, which is what makes the rename operation undoable.
 */
/**
 * Rename a computed value end-to-end: rewrite every reference AND the entry's
 * own id (label follows when it mirrored the id). Pure — shared by the store
 * mutation and the undo/redo executor so apply and inverse stay identical.
 */
export function renameComputedValue(scenario: Scenario, from: string, to: string): Scenario {
  const rewritten = renameStateReferences(scenario, from, to);
  return {
    ...rewritten,
    computed: (rewritten.computed ?? []).map((c) =>
      c.id === from ? { ...c, id: to, label: c.label === from ? to : c.label } : c
    ),
  };
}

/**
 * Rename a plain scenario variable end-to-end: rewrite every reference AND the
 * entry's own id (label follows when it mirrored the id). Pure — shared by the
 * store mutation and the undo/redo executor, mirroring `renameComputedValue`.
 */
export function renameScenarioVariable(scenario: Scenario, from: string, to: string): Scenario {
  const rewritten = renameStateReferences(scenario, from, to);
  return {
    ...rewritten,
    variables: (rewritten.variables ?? []).map((v) =>
      v.id === from ? { ...v, id: to, label: v.label === from ? to : v.label } : v
    ),
  };
}

export function renameStateReferences(scenario: Scenario, from: string, to: string): Scenario {
  if (from === to) return scenario;

  const nodes: ScenarioNode[] = (scenario.nodes ?? []).map((node) => {
    const data = { ...node.data };
    data.content = renameMarkup(data.content, from, to) ?? data.content;
    if (data.title !== undefined) data.title = renameMarkup(data.title, from, to) ?? data.title;
    if (data.logic) {
      const logic = { ...data.logic };
      if (logic.onEnter) logic.onEnter = renameActions(logic.onEnter, from, to);
      if (logic.onExit) logic.onExit = renameActions(logic.onExit, from, to);
      if (logic.enter) logic.enter = renameRules(logic.enter, from, to);
      if (logic.exit) logic.exit = renameRules(logic.exit, from, to);
      if (logic.display) {
        const display: Record<string, LogicNode> = {};
        for (const [k, v] of Object.entries(logic.display)) display[k] = renameAstVars(v, from, to);
        logic.display = display;
      }
      data.logic = logic;
    }
    if (data.outputs) {
      data.outputs = data.outputs.map((o: Output) =>
        o.input?.var ? { ...o, input: { ...o.input, var: renamePath(o.input.var, from, to) } } : o
      );
    }
    return { ...node, data };
  });

  const edges: ScenarioEdge[] = (scenario.edges ?? []).map((edge) => {
    const logic = edge.data?.logic;
    if (!logic) return edge;
    const next = { ...logic };
    if (next.guard !== undefined) next.guard = renameAstVars(next.guard, from, to);
    if (next.visibility) {
      next.visibility = {
        ...next.visibility,
        condition: renameAstVars(next.visibility.condition, from, to),
      };
    }
    if (next.onChoice) next.onChoice = renameActions(next.onChoice, from, to);
    if (next.rules) next.rules = renameRules(next.rules, from, to);
    return { ...edge, data: { ...edge.data, logic: next } };
  });

  return {
    ...scenario,
    nodes,
    edges,
    computed: scenario.computed?.map((c) => ({ ...c, expr: renameAstVars(c.expr, from, to) })),
    segments: scenario.segments?.map((s) => ({ ...s, ast: renameAstVars(s.ast, from, to) })),
    outcomeRules: scenario.outcomeRules?.map((r) =>
      r.when === undefined ? r : { ...r, when: renameAstVars(r.when, from, to) }
    ),
    variables: scenario.variables?.map((v) =>
      v.initial === undefined ? v : { ...v, initial: renameAstVars(v.initial, from, to) }
    ),
  };
}
