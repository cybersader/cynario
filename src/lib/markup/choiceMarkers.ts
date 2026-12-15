/**
 * Guarded-paths (Design C) — which output ids a scene's content PLACES inline.
 *
 * A `[label](choice:id)` marker in the prose is a PLACEMENT of one of the node's
 * choices at a specific spot in the narrative (§0 placement lens). `placedChoiceIds`
 * returns the set of output ids referenced by such markers in `content`. Two
 * consumers read it — the player and the preview — to SUPPRESS the duplicate
 * button for a placed choice: a placed choice appears ONLY inline, an unplaced
 * one appears ONLY as a button.
 *
 * Because the set is derived LIVE from the content on every render, deleting the
 * marker makes the output reappear as a button automatically — "demote on delete"
 * falls out for free, with NO reconcile write and NO persisted `source.kind`.
 * That is a deliberate prototype simplification vs the design's persisted-source
 * model (dd-2026-07-03 §262–274): correctness is derived, never stored.
 *
 * Home rationale: the marker grammar is a MARKUP concern — it mirrors the engine
 * (markdoc.ts: `choice:ID`, id ∈ [A-Za-z0-9_-]{1,64}) and the editor scan
 * (logicChips.ts `scanChoiceMarkers`). It lives in a markup util rather than
 * types/scenario.ts (not a data-model shape) or logicChips.ts (whose CodeMirror
 * imports would be dragged into the player/preview bundle). This module is pure
 * regex — no CodeMirror, no Svelte — so both surfaces import it cheaply.
 */

/** One placement marker's referenced id + its link-text label. */
export interface PlacedMarker {
  /** The referenced output id (charset-capped exactly as the engine). */
  id: string;
  /** The CommonMark link text — what the paste-adoption panel shows / seeds the created label from. */
  label: string;
}

// Mirrors the ENGINE marker grammar (markdoc.ts `^choice:([A-Za-z0-9_-]{1,64})$`)
// and the editor scan (logicChips.ts CHOICE_MARKER_RE). Label (group 1) = any run
// without an unescaped `]` (CommonMark link-text simplification). Global so we can
// walk every marker in the content.
const CHOICE_MARKER_RE = /\[([^\]\n]*)\]\(choice:([A-Za-z0-9_-]{1,64})\)/g;

/**
 * Every `[label](choice:id)` placement marker in `content`, in document order —
 * the pure, CodeMirror-free sibling of `logicChips.scanChoiceMarkers`. The
 * paste-adoption reconciler reads the LABEL (to seed a created output's label);
 * `placedChoiceIds` derives its id-set from this one scan (single-sourced regex).
 */
export function placedChoiceMarkers(content: string): PlacedMarker[] {
  const out: PlacedMarker[] = [];
  if (!content || !content.includes('choice:')) return out;
  CHOICE_MARKER_RE.lastIndex = 0;
  for (let m = CHOICE_MARKER_RE.exec(content); m; m = CHOICE_MARKER_RE.exec(content)) {
    out.push({ label: m[1], id: m[2] });
  }
  return out;
}

/** The set of output ids placed inline via a `[label](choice:id)` marker in `content`. */
export function placedChoiceIds(content: string): Set<string> {
  return new Set(placedChoiceMarkers(content).map((m) => m.id));
}

/**
 * Build the inert `[label](choice:id)` placement marker for an output. The baked
 * link-text is the output's own label, sanitized of link-breaking chars (the
 * exact clean MarkupToolbar's "Place choice" used) so the marker always parses.
 * Single-sourced here so the toolbar, the Paths lens, and the store's
 * add-path-and-place transaction all emit byte-identical markers.
 */
export function buildChoiceMarker(id: string, label: string | undefined): string {
  const clean = (label ?? '').replace(/[[\]\n]/g, '').trim() || 'choice';
  return `[${clean}](choice:${id})`;
}

/**
 * Place a marker into `content` and return the new content — the pure core the
 * add-path-and-place / place-existing store ops share.
 *   • `at` a valid offset → insert exactly there (the caret, when the editor is
 *     focused). No selection-range replace: the marker lands beside the caret.
 *   • `at` null / out of range → append on a sensible new line at the END, after
 *     a blank line when there's prior prose (NEVER silently at doc-start).
 */
export function insertMarkerAt(content: string, marker: string, at: number | null): string {
  if (at != null && at >= 0 && at <= content.length) {
    return content.slice(0, at) + marker + content.slice(at);
  }
  const base = content.replace(/\s+$/, '');
  return base ? `${base}\n\n${marker}\n` : `${marker}\n`;
}

/** One occurrence of a placement marker for a specific id — its char span + baked label. */
export interface MarkerOccurrence {
  /** Start offset of the whole `[label](choice:id)` marker in `content`. */
  from: number;
  /** End offset (exclusive). */
  to: number;
  /** The CommonMark link text baked at THIS spot (may differ from the output's label). */
  label: string;
}

/**
 * Every `[label](choice:id)` occurrence of ONE output id in `content`, in
 * document order, with char spans + the baked link-text label. Powers the
 * "show me where this is clickable" affordance: the scoped choice card's quoted
 * label reveals + flashes each placement, and repeated clicks cycle through the
 * occurrences (an id CAN be placed multiple times). The label is returned
 * per-occurrence so the card can surface a MISMATCH honestly (the marker's baked
 * text ≠ the output's own label) without auto-mirroring anything.
 *
 * Pure regex, no CodeMirror — the sibling of `choiceMarkerOccurrences`'s span-
 * carrying cousin in logicChips.ts, but importable by the inspector cheaply.
 */
export function choiceMarkerOccurrences(content: string, id: string): MarkerOccurrence[] {
  const out: MarkerOccurrence[] = [];
  if (!content || !id || !content.includes('choice:')) return out;
  CHOICE_MARKER_RE.lastIndex = 0;
  for (let m = CHOICE_MARKER_RE.exec(content); m; m = CHOICE_MARKER_RE.exec(content)) {
    if (m[2] !== id) continue;
    out.push({ from: m.index, to: m.index + m[0].length, label: m[1] });
  }
  return out;
}

// The INPUT placement marker `[label](input:ID)` — the exact sibling of the
// choice marker (markup-first constructs dd-2026-07-06 §7). Mirrors the ENGINE
// grammar (markdoc.ts `^input:([A-Za-z0-9_-]{1,64})$`) and the editor scan
// (logicChips.ts INPUT_MARKER_RE). Same shape as CHOICE_MARKER_RE, `input:` sink.
const INPUT_MARKER_RE = /\[([^\]\n]*)\]\(input:([A-Za-z0-9_-]{1,64})\)/g;

/**
 * Every `[label](input:id)` placement marker in `content`, in document order —
 * the pure sibling of `logicChips.scanInputMarkers`. Same role as
 * `placedChoiceMarkers` for the input sink; `placedInputIds` derives from it.
 */
export function placedInputMarkers(content: string): PlacedMarker[] {
  const out: PlacedMarker[] = [];
  if (!content || !content.includes('input:')) return out;
  INPUT_MARKER_RE.lastIndex = 0;
  for (let m = INPUT_MARKER_RE.exec(content); m; m = INPUT_MARKER_RE.exec(content)) {
    out.push({ label: m[1], id: m[2] });
  }
  return out;
}

/**
 * The set of output ids placed inline via a `[label](input:id)` marker in
 * `content`. Its consumers (player + preview) SUPPRESS the placed input from the
 * affordance strip so it renders ONLY at the marker; derived live, so deleting
 * the marker restores the strip input for free (demote-on-delete, like choices).
 */
export function placedInputIds(content: string): Set<string> {
  return new Set(placedInputMarkers(content).map((m) => m.id));
}

/**
 * Build the inert `[label](input:id)` placement marker for an input output —
 * the exact sibling of `buildChoiceMarker` (the `input:` sink). Single-sourced
 * here so the toolbar and the store's place transaction emit byte-identical
 * markers. The link-text falls back to `answer` (matching the toolbar's prior
 * inline builder) so the marker always parses.
 */
export function buildInputMarker(id: string, label: string | undefined): string {
  const clean = (label ?? '').replace(/[[\]\n]/g, '').trim() || 'answer';
  return `[${clean}](input:${id})`;
}

/**
 * Rewrite placement markers while cloning a Scene. Markers whose output was
 * cloned receive that output's fresh id; dangling/foreign markers lose their
 * active target and become plain label text. A clone must never keep routing
 * through an output owned by the original Scene.
 */
export function remapPlacedMarkerIds(
  content: string,
  outputIds: ReadonlyMap<string, string>
): string {
  if (!content || (!content.includes('choice:') && !content.includes('input:'))) return content;

  CHOICE_MARKER_RE.lastIndex = 0;
  INPUT_MARKER_RE.lastIndex = 0;
  return content
    .replace(CHOICE_MARKER_RE, (_marker, label: string, oldId: string) => {
      const nextId = outputIds.get(oldId);
      return nextId ? `[${label}](choice:${nextId})` : label;
    })
    .replace(INPUT_MARKER_RE, (_marker, label: string, oldId: string) => {
      const nextId = outputIds.get(oldId);
      return nextId ? `[${label}](input:${nextId})` : label;
    });
}

/**
 * Every `[label](input:id)` occurrence of ONE input id in `content`, in document
 * order, with char spans — the input sibling of `choiceMarkerOccurrences`. Powers
 * the editor "scroll to + flash the placed marker" affordance for inputs exactly
 * as the choice scan does for choices.
 */
export function inputMarkerOccurrences(content: string, id: string): MarkerOccurrence[] {
  const out: MarkerOccurrence[] = [];
  if (!content || !id || !content.includes('input:')) return out;
  INPUT_MARKER_RE.lastIndex = 0;
  for (let m = INPUT_MARKER_RE.exec(content); m; m = INPUT_MARKER_RE.exec(content)) {
    if (m[2] !== id) continue;
    out.push({ from: m.index, to: m.index + m[0].length, label: m[1] });
  }
  return out;
}

// ── Label MIRRORING (two-way, A3 wave-A) ─────────────────────────────────────
// The placed marker's [label] and its output's `label` are TWO views of one name.
// The store keeps them in sync: a lens rename rewrites the marker(s) here; a markup
// label edit syncs the output label back. Both sinks (choice:/input:) are covered
// so one output kind never needs a bespoke path.

/** Escape the regex metachars an output id COULD carry (charset is [A-Za-z0-9_-],
 *  so only `-` is meaningful, but escape defensively — cheap belt-and-braces). */
function escId(id: string): string {
  return id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
}

/**
 * Rewrite the [label] text of EVERY `[..](choice:id)` / `[..](input:id)` marker
 * that targets `id`, to the output's new label — the lens-rename → markup half of
 * the mirror. The sink and id are preserved; only the link text changes, single-
 * sourced through the same builders (so the cleaned/fallback label is byte-
 * identical to a freshly placed marker). Returns `content` UNCHANGED when there is
 * no marker for `id` (the common case: the fast path stays a no-op).
 */
export function rewriteMarkerLabels(
  content: string,
  id: string,
  newLabel: string | undefined
): string {
  if (!content || !id) return content;
  const e = escId(id);
  let out = content;
  if (content.includes('choice:'))
    out = out.replace(new RegExp(`\\[[^\\]\\n]*\\]\\(choice:(${e})\\)`, 'g'), (_m, gid: string) =>
      buildChoiceMarker(gid, newLabel)
    );
  if (out.includes('input:'))
    out = out.replace(new RegExp(`\\[[^\\]\\n]*\\]\\(input:(${e})\\)`, 'g'), (_m, gid: string) =>
      buildInputMarker(gid, newLabel)
    );
  return out;
}

/**
 * The link-text label baked at the FIRST placement marker (either sink) for `id`,
 * in document order — the markup-edit → output half of the mirror reads this to
 * detect a label change. `null` when `id` has no placement (nothing to sync from).
 * First-occurrence wins: a scene rarely places one output twice, and a single
 * deterministic source keeps the sync loop-free.
 */
export function firstMarkerLabel(content: string, id: string): string | null {
  if (!content || !id) return null;
  const choice = choiceMarkerOccurrences(content, id);
  if (choice.length) return choice[0].label;
  const input = inputMarkerOccurrences(content, id);
  if (input.length) return input[0].label;
  return null;
}

/**
 * `content` with placement markers reduced to just their link text, for surfaces
 * that show a PREVIEW of a Scene rather than rendering it — the canvas card, and
 * anywhere else that would otherwise print raw source.
 *
 * Owner report (2026-08-05): a canvas card read
 * `[New path](choice:5d648b90-a556-4ebe-ac69-e91a19b2d857)` because it printed
 * `data.content` verbatim. A preview is not a renderer, so this deliberately does
 * not parse Markdown or resolve variables — it only strips the two placement
 * grammars this module already owns, so the syntax stays single-sourced.
 */
export function markerPlainText(content: string): string {
  if (!content) return '';
  CHOICE_MARKER_RE.lastIndex = 0;
  INPUT_MARKER_RE.lastIndex = 0;
  return content
    .replace(CHOICE_MARKER_RE, (_match, label: string) => label)
    .replace(INPUT_MARKER_RE, (_match, label: string) => label);
}
