/**
 * Engine capability matrix + snippet table for the Scene MarkupToolbar.
 *
 * The toolbar is ENGINE-AWARE: it reads `$settings.markupParser` and shows only
 * what the active backend can ACTUALLY render. This file is the single source of
 * truth for "what each engine does" and "what each button inserts" — derived
 * from the real variant code, NOT aspirations:
 *
 *   - legacy  (src/lib/markup/legacy.ts → renderContent → marked `gfm:true`):
 *       CommonMark + GFM (tables, strikethrough) + `{{ }}` bindings,
 *       `| filters`, and `{% if %}…{% endif %}`. No `[[ ]]`, no callouts, no
 *       placement markers. It is the ONLY engine that passes RAW HTML through —
 *       reduced to the sanitizer's safe subset (`<b>`/`<div class>` survive,
 *       `<script>` does not). GFM task lists parse, but the checkbox is an
 *       `<input>` and the sink's FORBID_TAGS strips it, so `- [ ] x` renders as
 *       a plain list item (`taskLists: true` below only gates the toolbar
 *       button, which is why the flag and this note differ — see the
 *       `taskLists` field doc).
 *   - markdoc (src/lib/markup/markdoc.ts → Markdoc.parse + hand-walked AST):
 *       CommonMark + strikethrough (`s` node) + GFM pipe TABLES (the renderer
 *       walks Markdoc's own `table/thead/tbody/tr/th/td` nodes; column
 *       alignment becomes an `align-left|center|right` CLASS, since the sink
 *       drops `style`) + the whole STATIC_CONSTRUCTS registry (`callout`,
 *       `card`) + the `choice:` / `input:` / `video:stage` PLACEMENT MARKERS —
 *       it is the ONLY engine that renders those. FILTERS exist here too, in
 *       Markdoc's own CALL form — `{% upper($name) %}`, `{% truncate($title, 20) %}` —
 *       routed through the SAME closed `FILTERS` table legacy uses, so a filter
 *       cannot mean two things on two engines; the legacy PIPE form
 *       (`{{ x | upper }}`) is not Markdoc grammar and stays literal text here.
 *       NO task-list checkbox. Bindings use Markdoc syntax `{% $var %}` (NOT
 *       `{{ }}`); conditionals close `{% /if %}`. Raw HTML is NOT rendered — it
 *       is escaped to literal text. An infix comparison
 *       (`{% if $score >= 50 %}`) is rewritten pre-parse into the call form
 *       Markdoc can express and evaluated in the sandbox; anything the shim
 *       still cannot read renders as visible literal text beside its body
 *       (owner's visible-skip policy) rather than blanking the Scene.
 *   - remark  (src/lib/markup/remark.ts → remark-parse + remark-wiki-link, NO
 *       remark-gfm): CommonMark + `[[ ]]` wiki-links + `{{ }}` bindings +
 *       `| filters` + `{% if %}…{% endif %}`. NO tables / strikethrough / task
 *       lists (GFM is not wired up), no callouts, no placement markers. Raw HTML
 *       is dropped entirely (remark-rehype without `allowDangerousHtml`).
 *
 * Conditions are TRUTHINESS ON ONE TOKEN on legacy and remark: they read the
 * whole `{% if … %}` token as a variable PATH, so an infix comparison resolves
 * to `undefined` and the block is silently HIDDEN whether or not the comparison
 * would be true. Only Markdoc evaluates `{% if score >= 50 %}` (pre-parse shim →
 * sandbox), so the portable authoring advice is unchanged: express a complex
 * condition as a named boolean computed value and reference it by name.
 *
 * Snippets carry a `$|` caret marker consumed by CodeMirrorEditor.insert().
 */
import type { MarkupParserId } from '@/lib/markup/parser';

/** What an engine can render. Drives toolbar visibility / disabled state. */
export interface EngineCapabilities {
  /** GFM `~~strike~~`. legacy + markdoc only. */
  strikethrough: boolean;
  /**
   * GFM pipe tables. legacy + markdoc (NOT remark — no remark-gfm).
   * Both emit the same semantic `table/thead/tbody/tr/th/td` structure; they
   * differ only in how column ALIGNMENT is carried (legacy: marked's
   * presentational `align="right"` attribute; markdoc: an `align-right` CLASS,
   * because the sink drops `style` and a class is what the stylesheet targets).
   */
  tables: boolean;
  /**
   * GFM `- [ ] task`. legacy only — and MEASURED, legacy renders it as a PLAIN
   * bullet: marked parses the task item, but the checkbox is an `<input>` and
   * the sanitizer's FORBID_TAGS strips it, so `- [ ] one` comes out
   * `<li> one</li>`. This flag therefore means "the toolbar offers the Task
   * list button", NOT "the reader sees a checkbox". Left `true` deliberately:
   * flipping it removes a shipped toolbar button (owner call) and relaxing
   * FORBID_TAGS widens the sanitizer on untrusted content — neither is a
   * comment's decision to make.
   */
  taskLists: boolean;
  /** Obsidian-style `[[ ]]` wiki-links. remark only. */
  wikiLinks: boolean;
  /** Markdoc `{% callout %}` block. markdoc only. */
  callouts: boolean;
  /**
   * The `[label](choice:ID)` / `[label](input:ID)` / `video:stage` PLACEMENT
   * MARKERS. markdoc only — measured: markdoc emits the id-carrying
   * `<a data-choice-id>` / `<div data-input-id>`, while legacy and remark have
   * no marker construct and degrade the marker to its bare label text
   * (`[Go](choice:o1)` → `<a>Go</a>`, no id, not an affordance) — pinned by the
   * `placed choice marker` rows in src/lib/markup/engineConformance.test.ts.
   *
   * Read-only reporting flag: it does NOT gate the toolbar's "Place in this
   * scene" menu (hiding a shipped placement affordance is an owner call). Its
   * consumer is `placementFeedback.markerVisibility`, so the place-note can
   * name the engine instead of guessing at a conditional.
   */
  placementMarkers: boolean;
  /**
   * Value transforms from the closed `FILTER_NAMES` list. ALL THREE engines now
   * apply them — but not in the same SYNTAX, which is why every emitter must go
   * through `filteredBinding` below instead of baking a pipe. legacy/remark:
   * `{{ score | round }}`. markdoc: `{% round($score) %}` (its grammar has calls,
   * not pipes; a pipe there renders as literal text).
   */
  filters: boolean;
  /** How this engine writes a binding for variable `name` ($| caret if absent). */
  binding: (name?: string) => string;
  /**
   * How this engine writes `name` transformed by `filter` — the ONE emitter for
   * the "Format a value" preset. An empty `filter` degrades to the plain
   * binding. Engine-owned because the two syntaxes are not interchangeable:
   * emitting the legacy pipe on markdoc inserts text markdoc renders literally.
   */
  filteredBinding: (name: string, filter: string) => string;
  /** Engine-correct `if / else` conditional skeleton. */
  conditional: string;
  /**
   * Engine-correct `{% if NAME %}` opener for the inline logic-block builder.
   * Markdoc references variables with a `$` sigil (`{% if $danger %}`); legacy /
   * remark take a bare token (`{% if danger %}`). Single-variable truthiness
   * only — the engine reads the WHOLE token as one var name (no `a > b`: legacy
   * and remark resolve it to `undefined` and hide the block; Markdoc refuses the
   * scene).
   */
  ifOpen: (name: string) => string;
  /** Engine-correct `else` tag (Markdoc self-closes: `{% else /%}`). */
  elseTag: string;
  /** Engine-correct `if` closer (`{% endif %}` vs Markdoc `{% /if %}`). */
  ifClose: string;
}

/**
 * The closed filter list — ONE implementation (`FILTERS` in
 * src/lib/templating/render.ts) that legacy/remark reach through the `| pipe`
 * and markdoc reaches through its CALL form. Names are shared so a filter cannot
 * mean two things on two engines; only the surrounding syntax differs.
 */
export const FILTER_NAMES = [
  'upper',
  'lower',
  'capitalize',
  'round',
  'abs',
  'truncate',
  'default',
] as const;

/** Markdoc `callout` types (rendered as `callout-<type>` — any string is escaped). */
// EXTENSIBILITY SEAM: this registry is the single data source for callout types — future user-defined types slot in here, and every consumer (menu rows, snippets) follows.
export const CALLOUT_TYPES = ['note', 'warning', 'success', 'error'] as const;

const CAPS: Record<MarkupParserId, EngineCapabilities> = {
  legacy: {
    strikethrough: true,
    tables: true,
    // OWNER CALL (2026-08-06): the button is removed because the claim was
    // false. `- [ ] todo` never rendered as a task list — marked emits
    // `<input type="checkbox">` and the sanitizer's FORBID_TAGS strips `input`
    // (correctly: never relax the sanitizer on untrusted content) — so the
    // toolbar inserted markup that silently degraded to a plain bullet. If task
    // lists ever ship for real they need a sanitizer-safe rendering (e.g. an
    // inert marker element), not this flag flipped back.
    taskLists: false,
    wikiLinks: false,
    callouts: false,
    placementMarkers: false,
    filters: true,
    binding: (name) => (name ? `{{ ${name} }}` : '{{ $| }}'),
    filteredBinding: (name, filter) => (filter ? `{{ ${name} | ${filter} }}` : `{{ ${name} }}`),
    conditional: '{% if $| %}\n\n{% else %}\n\n{% endif %}',
    ifOpen: (name) => `{% if ${name} %}`,
    elseTag: '{% else %}',
    ifClose: '{% endif %}',
  },
  markdoc: {
    strikethrough: true,
    // Markdoc's parser always emitted table AST nodes; the hand-walked renderer
    // gained the matching cases (2026-08-08), so the toolbar button is honest
    // now — pinned by src/lib/markup/markdocTables.test.ts.
    tables: true,
    taskLists: false,
    wikiLinks: false,
    callouts: true,
    placementMarkers: true,
    filters: true,
    // Markdoc interpolates `{% $var %}` — `{{ }}` would render as literal text.
    binding: (name) => (name ? `{% $${name} %}` : '{% $$| %}'),
    // Markdoc's own CALL form — `{% round($score) %}`. The legacy pipe is not
    // Markdoc grammar and would be inserted as inert literal text.
    filteredBinding: (name, filter) => (filter ? `{% ${filter}($${name}) %}` : `{% $${name} %}`),
    conditional: '{% if $| %}\n\n{% else /%}\n\n{% /if %}',
    // Markdoc reads a condition variable with the `$` sigil; a bare token is not
    // a variable reference. So the builder emits `{% if $danger %}`.
    ifOpen: (name) => `{% if $${name} %}`,
    elseTag: '{% else /%}',
    ifClose: '{% /if %}',
  },
  remark: {
    strikethrough: false,
    tables: false,
    taskLists: false,
    wikiLinks: true,
    callouts: false,
    placementMarkers: false,
    filters: true,
    binding: (name) => (name ? `{{ ${name} }}` : '{{ $| }}'),
    filteredBinding: (name, filter) => (filter ? `{{ ${name} | ${filter} }}` : `{{ ${name} }}`),
    conditional: '{% if $| %}\n\n{% else %}\n\n{% endif %}',
    ifOpen: (name) => `{% if ${name} %}`,
    elseTag: '{% else %}',
    ifClose: '{% endif %}',
  },
};

/** Resolve capabilities for an engine id (unknown → legacy, mirrors getParser). */
export function capabilitiesFor(id: MarkupParserId): EngineCapabilities {
  return CAPS[id] ?? CAPS.legacy;
}

/** Short, human engine name for honest "not rendered by X" tooltips. */
export const ENGINE_NAME: Record<MarkupParserId, string> = {
  legacy: 'Legacy',
  markdoc: 'Markdoc',
  remark: 'remark',
};

/**
 * CommonMark snippets every engine renders. Centralized so the toolbar stays a
 * thin view. `$|` marks the caret stop for CodeMirrorEditor.insert().
 */
export const COMMON_SNIPPETS = {
  bold: '**$|**',
  italic: '_$|_',
  inlineCode: '`$|`',
  codeFence: '\n```\n$|\n```\n',
  h1: '\n# $|\n',
  h2: '\n## $|\n',
  h3: '\n### $|\n',
  bullet: '\n- $|',
  ordered: '\n1. $|',
  blockquote: '\n> $|',
  hr: '\n\n---\n\n$|',
  link: '[$|](url)',
  image: '![$|](src)',
  slide: '\n\n---\n\n$|',
} as const;

/** GFM / engine-specific snippets, gated by `EngineCapabilities`. */
export const FEATURE_SNIPPETS = {
  strikethrough: '~~$|~~',
  table: '\n| $| | Column |\n| --- | --- |\n| Cell | Cell |\n',
  taskList: '\n- [ ] $|',
  wikiLink: '[[$|]]',
} as const;

/** Markdoc callout snippet for a given type. */
export function calloutSnippet(type: string): string {
  return `{% callout type="${type}" %}\n$|\n{% /callout %}`;
}

// The "Format a value" preset emits through `caps.filteredBinding(name, filter)`.
// The engine-blind `filteredBinding(filter)` / `filteredBindingFor(name, filter)`
// pair that used to live here hard-coded the legacy pipe — safe only while
// markdoc was the one engine WITHOUT filters. It has them now (in call form), so
// an engine-blind emitter would insert text markdoc renders literally; the
// emitter moved onto the capability record where the engine is already known.

/**
 * Engine-correct inline CONDITIONAL logic block for one variable's truthiness,
 * with the caret (`$|`) parked in the body so the author keeps typing the shown
 * text. Single-variable ONLY — the engine reads `name` as one token; complex
 * conditions (`score > 10`) must be authored as a named computed variable and
 * referenced here by name. Reuses the engine's `ifOpen` / `elseTag` / `ifClose`.
 */
export function conditionalBlock(
  caps: EngineCapabilities,
  name: string,
  withElse: boolean
): string {
  const head = `${caps.ifOpen(name)}$|`;
  return withElse ? `${head}${caps.elseTag}${caps.ifClose}` : `${head}${caps.ifClose}`;
}
