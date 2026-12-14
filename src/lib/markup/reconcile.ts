/**
 * Paste-adoption RECONCILER (S1) — dd-2026-07-09-paste-adoption-design.
 *
 * A PURE scan of candidate scene markup for references that have no writable
 * home yet: `[label](choice:id)` / `[label](input:id)` markers pointing at
 * outputs that don't exist, `{{ x }}` / `{% if x %}` bindings on undeclared
 * variables, and `{% tag %}` constructs that aren't in the trusted registry.
 * The report drives the ONE adoption panel (S2) that creates the missing
 * trusted-side entities so the existing live resolvers stop reporting them
 * dangling. Markup is never rewritten — source is truth.
 *
 * TRUST (§3, made concrete):
 *   • NOTHING executes at scan time — regex tokenization + set-difference only.
 *     No formula eval, no render. The one exception is the Markdoc-only
 *     malformed-tag scan (`markdocTagIssues`): it runs Markdoc.parse (parse
 *     only, never render) behind the same raw/rewritten size and nesting caps
 *     the preview already applies, and only when the Scenario's engine is
 *     Markdoc.
 *   • The marker/id charset is enforced by the shared marker regexes (engine-
 *     mirrored `[A-Za-z0-9_-]{1,64}`) and `IDENT_PATH` in the token scanner, so
 *     anything malformed never scans as a reference → un-adoptable by
 *     construction. A pathological-size doc is refused wholesale (fail closed).
 *   • Malformed Markdoc tags are REPORT-ONLY: the participant sees the neutral
 *     withheld notice, so the author needs to know which tag caused it.
 *   • Unknown constructs are REPORT-ONLY — constructs are a trusted registry
 *     (styled-content decision); the reconciler never proposes adding one.
 *
 * Pure functions, no store, no CodeMirror, no Svelte — unit-testable in
 * isolation and cheap to call live on every keystroke (like `buildChips`).
 */
import type { Scenario, ScenarioNode, VarType } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { placedChoiceMarkers, placedInputMarkers } from './choiceMarkers';
import { STATIC_CONSTRUCT_TAGS } from './constructs';
import { isInputOutput } from '@/components/scene-editor/inputsLogic';
import { tokenReferences } from '@/lib/logic/references';
import { declaredStateIds } from '@/lib/logic/identifiers';
import { RESERVED_PREFIX } from '@/lib/logic/types';
import { SPLIT } from '@/lib/templating/render';
import { markdocTagIssues, markdocTextTagIssues, type MarkdocTagIssue } from './markdoc';
import { pipelineForNode } from '@/components/scene-editor/airy/renderPipeline';
import type { MarkupParserId } from './parser';

// ============================================================
// Report shape
// ============================================================

/** A `[label](choice:id)` marker with no matching output — adopt = create the output. */
export interface DanglingChoice {
  id: string;
  /** The marker's link text — seeds the created output's label. */
  label: string;
  /** How many times this id is PLACED in the markup (≥1). >1 → the panel says so:
   *  one adopted output still serves every placement (S4 dup-marker copy). */
  count: number;
}

/** A `[label](input:id)` marker with no matching INPUT output — adopt = create input + capture. */
export interface DanglingInput {
  id: string;
  label: string;
  /** Placement count (≥1) — surfaced in the panel when >1 (S4 dup-marker copy). */
  count: number;
}

/** A variable referenced in the markup but not declared — adopt = declare with the inferred type. */
export interface UndeclaredVar {
  name: string;
  /** Usage-based inference: conditional → boolean, numeric filter → number, else string. */
  type: VarType;
}

/** A `{% tag %}` that isn't a known construct — REPORT-ONLY (renders as nothing today). */
export interface UnknownConstruct {
  tag: string;
}

export interface SceneReconcileReport {
  danglingChoices: DanglingChoice[];
  danglingInputs: DanglingInput[];
  undeclaredVars: UndeclaredVar[];
  /** Report-only — adding a construct is trusted-registry work, out of scope. */
  unknownConstructs: UnknownConstruct[];
  /**
   * Report-only (Markdoc engine only) — tags Markdoc would print literally, so
   * the participant sees the withheld notice instead of this Scene. Each names
   * the tag text, its source offsets, and a 1-based line.
   */
  malformedTags: MarkdocTagIssue[];
}

/** True when a report carries at least one actionable-or-notable finding. */
export function hasFindings(r: SceneReconcileReport): boolean {
  return (
    r.danglingChoices.length > 0 ||
    r.danglingInputs.length > 0 ||
    r.undeclaredVars.length > 0 ||
    r.unknownConstructs.length > 0 ||
    r.malformedTags.length > 0
  );
}

/** Count of the ADOPTABLE findings (the "N references need wiring" banner number). */
export function adoptableCount(r: SceneReconcileReport): number {
  return r.danglingChoices.length + r.danglingInputs.length + r.undeclaredVars.length;
}

// ============================================================
// Guards + inference constants
// ============================================================

/**
 * Pathological-size guard (untrusted input). Mirrors the chip layer's
 * MAX_CHIP_DOC posture: beyond this we return an empty report rather than walk
 * a hostile doc. Scan work is O(n) regex, but a huge paste has nothing useful
 * to reconcile — fail closed to "no findings".
 */
const MAX_RECONCILE_DOC = 200_000;

/** Conditional tag keywords whose operand is a whole-token boolean var. */
const CONDITIONAL_KEYWORDS = new Set(['if', 'unless', 'elsif']);

/** Numeric filters — a `{{ x | round }}` / `{{ x | abs }}` use infers `number`. */
const NUMERIC_FILTERS = new Set(['round', 'abs']);

/**
 * Structural tag keywords the reconciler must NOT flag as unknown constructs:
 * conditional keywords + their closers (both dialects). The construct registry
 * tags (`callout`, `card`) and their `/tag` closers are handled separately.
 */
const STRUCTURAL_TAG_KEYWORDS = new Set(['if', 'else', 'elsif', 'unless', 'endif', 'endunless']);

/** Every tag name the engine treats as known (constructs + their closers). */
const KNOWN_CONSTRUCT_TAGS = new Set(STATIC_CONSTRUCT_TAGS);

/** The type's zero value — seeds a declared variable's `initial`. */
export function initialForType(type: VarType): number | boolean | string | string[] {
  switch (type) {
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'list':
      return [];
    default:
      return ''; // string / enum
  }
}

// ============================================================
// The scan
// ============================================================

/** Head segment of a dot-path (the declared name a reference resolves from). */
function headOf(path: string): string {
  return path.split('.')[0];
}

/** Split candidate markup into its `{{ }}` / `{% %}` tokens (renderer's own SPLIT). */
function markupTokens(content: string): string[] {
  if (!content || (!content.includes('{{') && !content.includes('{%'))) return [];
  return content.split(SPLIT).filter((p) => p && (p.startsWith('{{') || p.startsWith('{%')));
}

/**
 * Infer a var's type from HOW it is used across the candidate markup. Precedence
 * (owner-resolved Q3, usage-based-where-clear): a conditional use → `boolean`; a
 * numeric-filter use → `number`; otherwise silently `string`. A var used both
 * ways takes the strongest signal (boolean > number), never guesses beyond that.
 */
function inferVarTypes(tokens: string[]): Map<string, VarType> {
  const asBoolean = new Set<string>();
  const asNumber = new Set<string>();
  const seen = new Set<string>();

  for (const token of tokens) {
    // Every head this token references — tokenReferences validates the ident and
    // handles legacy/markdoc/conditional forms incl. the `$` sigil.
    const refs = tokenReferences(token);
    for (const head of refs) seen.add(head);
    if (refs.length === 0) continue;

    if (token.startsWith('{%') && token.endsWith('%}')) {
      const kw = token.slice(2, -2).trim().split(/\s+/)[0];
      // A conditional's operand is read as a boolean.
      if (CONDITIONAL_KEYWORDS.has(kw)) for (const head of refs) asBoolean.add(head);
    } else if (token.startsWith('{{') && token.endsWith('}}')) {
      // `{{ path | filter | … }}` — a numeric filter anywhere in the chain → number.
      const filters = token
        .slice(2, -2)
        .split('|')
        .slice(1)
        .map((f) => f.trim().split(':')[0]);
      if (filters.some((f) => NUMERIC_FILTERS.has(f))) asNumber.add(refs[0]);
    }
  }

  const types = new Map<string, VarType>();
  for (const head of seen) {
    // Precedence: boolean (conditional) > number (numeric filter) > string.
    types.set(head, asBoolean.has(head) ? 'boolean' : asNumber.has(head) ? 'number' : 'string');
  }
  return types;
}

/**
 * First-wins dedup of markers by id (§8 duplicate-marker note — one output per id),
 * carrying the PLACEMENT COUNT so the panel can say "placed N×" (S4 dup-marker
 * copy). The first occurrence's label wins; every later occurrence of the same id
 * only bumps the count (adopting once serves them all).
 */
function dedupMarkers(
  markers: { id: string; label: string }[]
): { id: string; label: string; count: number }[] {
  const byId = new Map<string, { id: string; label: string; count: number }>();
  for (const m of markers) {
    const existing = byId.get(m.id);
    if (existing) existing.count += 1;
    else byId.set(m.id, { id: m.id, label: m.label, count: 1 });
  }
  return [...byId.values()];
}

/**
 * Scan candidate markup for `{% tag %}` openers that aren't a known construct or
 * a structural keyword. Report-only. Skips `$var` interpolations, `#id`/`.class`
 * annotations, self-closing/closer tags, and anything without an alpha tag head.
 */
function scanUnknownConstructs(content: string): UnknownConstruct[] {
  if (!content.includes('{%')) return [];
  const seen = new Set<string>();
  const out: UnknownConstruct[] = [];
  const re = /\{%([\s\S]*?)%\}/g;
  for (let m = re.exec(content); m; m = re.exec(content)) {
    const body = m[1].trim();
    if (!body || body.startsWith('/') || body.startsWith('$')) continue; // closer / interpolation
    if (!/^[A-Za-z]/.test(body)) continue; // #id / .class annotation / malformed
    const tag = body.split(/\s+/)[0];
    if (STRUCTURAL_TAG_KEYWORDS.has(tag)) continue; // conditional keyword
    if (KNOWN_CONSTRUCT_TAGS.has(tag)) continue; // registered construct
    if (seen.has(tag)) continue;
    seen.add(tag);
    out.push({ tag });
  }
  return out;
}

/**
 * Scan candidate scene markup against the current node + scenario, reporting
 * every reference with no writable home. Pure — nothing executes. Empty report
 * on an oversized doc (fail closed).
 */
export function reconcileScene(
  content: string | undefined,
  node: ScenarioNode | undefined,
  scenario: Scenario | undefined,
  engine?: MarkupParserId
): SceneReconcileReport {
  const empty: SceneReconcileReport = {
    danglingChoices: [],
    danglingInputs: [],
    undeclaredVars: [],
    unknownConstructs: [],
    malformedTags: [],
  };
  if (!content || !node || !scenario) return empty;
  if (content.length > MAX_RECONCILE_DOC) return empty; // hostile size → fail closed

  const outputs = getNodeOutputs(node);
  const outputIds = new Set(outputs.map((o) => o.id));
  const inputIds = new Set(outputs.filter((o) => isInputOutput(o)).map((o) => o.id));

  // Dangling choices — a marker whose id names no output at all (matches the
  // live `resolveChoice`: getChoice finds ANY output by id). First-wins dedup.
  const danglingChoices: DanglingChoice[] = dedupMarkers(placedChoiceMarkers(content)).filter(
    (m) => !outputIds.has(m.id)
  );

  // Dangling inputs — a marker whose id names no INPUT output (matches the live
  // `resolveInput`: an output that `isInputOutput`). First-wins dedup.
  const danglingInputs: DanglingInput[] = dedupMarkers(placedInputMarkers(content)).filter(
    (m) => !inputIds.has(m.id)
  );

  // Undeclared vars — referenced heads − declared namespace − implicit state.
  const tokens = markupTokens(content);
  const declared = new Set(declaredStateIds(scenario));
  const types = inferVarTypes(tokens);
  const undeclaredVars: UndeclaredVar[] = [];
  const emitted = new Set<string>();
  for (const [name, type] of types) {
    const head = headOf(name);
    if (!head || head.startsWith(RESERVED_PREFIX)) continue; // engine-maintained implicit state
    if (declared.has(head) || emitted.has(head)) continue;
    emitted.add(head);
    undeclaredVars.push({ name: head, type });
  }

  return {
    danglingChoices,
    danglingInputs,
    undeclaredVars,
    unknownConstructs: scanUnknownConstructs(content),
    // A Slides Scene is read as Markdoc TEXT surfaces (no conditional runs), so
    // it warns with the text-surface rule the participant withhold uses.
    malformedTags:
      engine !== 'markdoc'
        ? []
        : pipelineForNode(node).body === 'slides'
          ? markdocTextTagIssues(content)
          : markdocTagIssues(content),
  };
}
