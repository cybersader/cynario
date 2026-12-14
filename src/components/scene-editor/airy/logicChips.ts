/**
 * Inline logic-block CHIPS — the CodeMirror 6 decoration layer + the chip-click
 * edit round-trip (R2 of the synthesized editor).
 *
 * Design (owner-approved): design-catalog/3-editor-synthesis.html +
 * dd-2026-06-28-editor-chips-preview-design-outcome.md (A1 + B2 picks) +
 * dd-2026-06-28-logic-block-unification-editor-preview.md. Spiked in
 * chipDecorator.spike.test.ts (verdict: solid — direct decorations, no fallback).
 *
 * The contract:
 *   • SOURCE IS TRUTH — decorations replace tokens VISUALLY with widget chips;
 *     the doc is never mutated by decorating (byte-identical through every edit).
 *   • Reveal-raw-on-cursor (Obsidian Live Preview): any token the cursor or
 *     selection touches falls back to raw text for hand-editing; re-chips on
 *     leave. Touching-INCLUSIVE — a cursor merely adjacent to a chip reveals it
 *     (and undo restores the selection into an edited token, so it re-reveals).
 *   • Engine-aware via the renderer's own SPLIT regex + the same keyword set
 *     `tokenReferences()` reads: legacy/remark `{{ x }}` `{% if x %}…{% endif %}`
 *     vs Markdoc `{% $x %}` `{% if $x %}…{% /if %}`. A token the ACTIVE engine
 *     would not render as logic stays raw (honest — `{{ }}` under Markdoc is
 *     literal text, `{% $x %}` under legacy is a dropped unknown tag).
 *   • Per-tag chips: an if/endif pair is TWO chips (closer = a faint ↩ end-chip
 *     titled with its opener) — nested conditionals stay flat sibling chips,
 *     never boxes-in-boxes.
 *   • B2: the chip face is the LABEL (family/kind-tinted), never a resolved
 *     value; filters stay on the face (`{{ score | round }}` → "score | round").
 *   • Chip click NEVER moves the cursor — it re-derives the token span at click
 *     time (positions captured at build time could be stale through eq() DOM
 *     reuse) and hands `{ from, to, token }` to the host, which opens the
 *     right-panel logic-block builder pre-filled (or falls back to reveal-raw
 *     for tokens the builder can't hold).
 *
 * The pure half (classify / pair-scan / prefill-parse / edit planning) is
 * exported separately so the save-time rewrite is testable without a view and
 * NEVER rewrites blind: `planLogicBlockEdit` re-verifies the clicked token
 * against the live doc and re-derives the if-pair before touching anything.
 */
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  type DecorationSet,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import { SPLIT } from '@/lib/templating/render';
import type { MarkupParserId } from '@/lib/markup/parser';
import { FILTER_NAMES, type EngineCapabilities } from './markupCapabilities';

// ============================================================
// Token scanning — the renderer's own splitter, global flavor
// ============================================================

/** One template token's position + exact source text. */
export interface TokenSpan {
  from: number;
  to: number;
  text: string;
}

/** Global flavor of the renderer's SPLIT — the engine-awareness anchor. */
const TOKEN_RE = new RegExp(SPLIT.source, 'gs');

/** Every `{{ }}` / `{% %}` token in `text`, in document order. */
export function scanTokens(text: string): TokenSpan[] {
  if (!text.includes('{{') && !text.includes('{%')) return [];
  const out: TokenSpan[] = [];
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(text); m; m = TOKEN_RE.exec(text)) {
    out.push({ from: m.index, to: m.index + m[0].length, text: m[0] });
  }
  return out;
}

// ============================================================
// Guarded-paths (Design C) — the inert `[label](choice:id)` marker
// ============================================================
//
// A separate, token-LOCAL regex walk (§4 graft #4: the marker is a markdown
// LINK, not a `{% %}` token, so `scanTokens` won't find it — and, like every
// other chip scan, it must NOT depend on a full-document parse so half-typed
// syntax can never corrupt anything). The marker is INERT in the source: it
// carries only an output id + its label. Target and guard live ONLY on the
// edge — 3b decorates, it never writes routing into markup.

/** One `[label](choice:id)` placement marker's span + its parsed parts. */
export interface ChoiceMarkerSpan {
  from: number;
  to: number;
  /** The link text (CommonMark label — group 1). */
  label: string;
  /** The referenced output id (group 2), charset-capped exactly as the engine. */
  id: string;
  /** The exact source `[label](choice:id)`. */
  text: string;
}

// Mirrors the ENGINE's marker grammar (markdoc.ts:238 — `choice:ID`, id ∈
// `[A-Za-z0-9_-]{1,64}`). Label is any run without an unescaped `]` (a
// CommonMark link-text simplification — good enough for the editor decoration,
// and never load-bearing since the doc is truth).
const CHOICE_MARKER_RE = /\[([^\]\n]*)\]\(choice:([A-Za-z0-9_-]{1,64})\)/g;

/** Every `[label](choice:id)` placement marker in `text`, in document order. */
export function scanChoiceMarkers(text: string): ChoiceMarkerSpan[] {
  if (!text.includes('choice:')) return [];
  const out: ChoiceMarkerSpan[] = [];
  CHOICE_MARKER_RE.lastIndex = 0;
  for (let m = CHOICE_MARKER_RE.exec(text); m; m = CHOICE_MARKER_RE.exec(text)) {
    out.push({ from: m.index, to: m.index + m[0].length, label: m[1], id: m[2], text: m[0] });
  }
  return out;
}

// The INPUT placement marker `[label](input:id)` — the exact sibling of the
// choice marker (markup-first constructs dd-2026-07-06 §7). Same shape, `input:`
// sink; mirrors the engine (markdoc.ts `^input:([A-Za-z0-9_-]{1,64})$`).
const INPUT_MARKER_RE = /\[([^\]\n]*)\]\(input:([A-Za-z0-9_-]{1,64})\)/g;

// The VIDEO STAGE placement marker `[label](video:stage)` — the third sibling of
// the choice/input markers, and the only one that is a SINGLETON: a Scene has one
// stage, so the target is the literal `stage` and nothing else. The `video:`
// namespace fails CLOSED (markdoc.ts does the same) — `video:anything-else` is
// not a stage marker and is left as ordinary text rather than guessed at.
const STAGE_MARKER_RE = /\[([^\]\n]*)\]\(video:stage\)/g;

/** Every `[label](video:stage)` marker in `text`, in document order. */
export function scanStageMarkers(text: string): ChoiceMarkerSpan[] {
  if (!text.includes('video:')) return [];
  const out: ChoiceMarkerSpan[] = [];
  STAGE_MARKER_RE.lastIndex = 0;
  for (let m = STAGE_MARKER_RE.exec(text); m; m = STAGE_MARKER_RE.exec(text)) {
    out.push({ from: m.index, to: m.index + m[0].length, id: 'stage', label: m[1], text: m[0] });
  }
  return out;
}

/** Every `[label](input:id)` placement marker in `text`, in document order. */
export function scanInputMarkers(text: string): ChoiceMarkerSpan[] {
  if (!text.includes('input:')) return [];
  const out: ChoiceMarkerSpan[] = [];
  INPUT_MARKER_RE.lastIndex = 0;
  for (let m = INPUT_MARKER_RE.exec(text); m; m = INPUT_MARKER_RE.exec(text)) {
    out.push({ from: m.index, to: m.index + m[0].length, label: m[1], id: m[2], text: m[0] });
  }
  return out;
}

// ============================================================
// Classification — one token → a chip (or null = stays raw)
// ============================================================

export type ChipKind = 'value' | 'cond' | 'condEnd';

export interface ChipSpec {
  kind: ChipKind;
  /** The chip face (B2: the label, filters preserved, sigils stripped). */
  label: string;
  /** True for `if`/`unless` openers — drives the end-chip "closes:" pairing. */
  opens?: boolean;
}

/** Strip the Markdoc `$` sigil so the face reads like the mockup ("if dangerHigh"). */
function stripSigil(s: string): string {
  return s.startsWith('$') ? s.slice(1) : s;
}

/**
 * A Markdoc FILTER call in interpolation position — `round($score)`, the form
 * `caps.filteredBinding` emits there (Markdoc has calls, not the legacy pipe).
 * Captures the filter name and the variable path. Deliberately the ONE-argument
 * shape only: `truncate($t, 20)` carries an argument the builder's filter picker
 * has no field for, so it stays raw rather than round-tripping lossily.
 */
const MD_FILTER_CALL = /^([A-Za-z_][A-Za-z0-9_]*)\(\s*\$([A-Za-z_][A-Za-z0-9_.]*)\s*\)$/;

/** The filter name + variable of a Markdoc filter call, when it is one. */
function markdocFilterCall(tag: string): { filter: string; path: string } | null {
  const m = MD_FILTER_CALL.exec(tag);
  if (!m || !(FILTER_NAMES as readonly string[]).includes(m[1])) return null;
  return { filter: m[1], path: m[2] };
}

/**
 * Classify ONE renderer token into a chip for the ACTIVE engine, or null to
 * leave it raw. Keyword set mirrors `tokenReferences()` (references.ts) — what
 * the engines actually read. Engine-gated for honesty: a form the active
 * engine renders as literal text / a dropped tag is NOT chipped.
 */
export function classifyToken(token: string, engine: MarkupParserId): ChipSpec | null {
  const markdoc = engine === 'markdoc';
  if (token.startsWith('{{') && token.endsWith('}}')) {
    // legacy/remark binding — filters PRESERVED on the face: "score | round".
    // Markdoc renders `{{ }}` as literal text → stays raw there.
    if (markdoc) return null;
    return { kind: 'value', label: token.slice(2, -2).replace(/\s+/g, ' ').trim() };
  }
  if (token.startsWith('{%') && token.endsWith('%}')) {
    const tag = token.slice(2, -2).trim();
    const [kw = '', ...rest] = tag.split(/\s+/);
    if (markdoc) {
      if (kw === 'if')
        return { kind: 'cond', label: `if ${stripSigil(rest.join(' '))}`.trim(), opens: true };
      if (kw === 'else') return { kind: 'cond', label: 'else' };
      // Chip the closer regardless of dialect: the EDITOR chip shows the
      // author's conditional STRUCTURE, so a legacy `{% endif %}` closer gets a
      // chip under markdoc too (not just the native `{% /if %}`) — else an
      // if/else pair renders chipped while its closer sits raw, reading as broken
      // (the legacy↔markdoc closer-parity gap, surfaced in live testing).
      if (kw === '/if' || kw === 'endif' || kw === 'endunless')
        return { kind: 'condEnd', label: '/if' };
      if (kw.startsWith('$') && rest.length === 0) return { kind: 'value', label: stripSigil(kw) };
      // A FILTER call — markdoc's form of `{{ score | round }}`. It renders here
      // now, so by this function's own honesty rule it must chip here too (the
      // face is the author's own text with the sigil stripped, exactly like the
      // plain `{% $score %}` value chip above).
      const call = markdocFilterCall(tag);
      if (call) return { kind: 'value', label: `${call.filter}(${call.path})` };
      return null; // structural tags ({% callout %}, {% /callout %}) stay raw
    }
    if (kw === 'if' || kw === 'unless')
      return { kind: 'cond', label: `${kw} ${rest.join(' ')}`.trim(), opens: true };
    if (kw === 'elsif') return { kind: 'cond', label: `elsif ${rest.join(' ')}`.trim() };
    if (kw === 'else') return { kind: 'cond', label: 'else' };
    if (kw === 'endif' || kw === 'endunless')
      return { kind: 'condEnd', label: kw.replace(/^end/, '/') };
    return null; // unknown tags are dropped at render → raw here
  }
  return null;
}

// ============================================================
// The extension — widgets + reveal-on-cursor ViewPlugin
// ============================================================

/** A chip was clicked — the token's span + exact text at click time. */
export interface ChipClick {
  from: number;
  to: number;
  token: string;
  /**
   * What the author's gesture ASKED for, already resolved against the Lab
   * setting: open the builder, or reveal the raw text. Resolved in the widget
   * because only it sees the click count; the host just obeys.
   *
   * Optional because a ChipClick is also used as plain span data — `chipEditFor`
   * wants from/to/token and has no business needing an intent — and because an
   * absent one reads as today's behaviour.
   */
  intent?: ChipClickIntent;
}

export type ChipClickIntent = 'builder' | 'raw';

/**
 * What a choice marker resolves to, sourced LIVE from the edge (the one
 * writable home). `null` = dangling (no output for this id on this node) → the
 * chip renders in its broken state. The label is NOT here — the chip face uses
 * the marker's own link text; this carries only what lives on the edge.
 */
export interface ChoiceResolution {
  /** The connected target scene's title, or null when the choice is unconnected. */
  targetTitle: string | null;
  /** The edge carries a visibility condition / guard (drives the lock glyph). */
  guarded: boolean;
}

/** A choice chip was clicked — its span + id + label re-derived at click time. */
export interface ChoiceClick {
  from: number;
  to: number;
  id: string;
  label: string;
  /** The marker was dangling (no matching output) — the host reveals raw. */
  broken: boolean;
}

/**
 * What an `[label](input:id)` marker resolves to, sourced LIVE from the node's
 * input outputs (the one writable home). `null` = dangling (no INPUT output for
 * this id on this node) → the chip renders in its broken state. Carries only the
 * output's own label + element kind for the badge; the chip face uses the
 * marker's own link text.
 */
export interface InputResolution {
  /** The input output's authored label, or null when unlabeled. */
  label: string | null;
  /** The element kind (text/number/enum/multi/boolean) — the badge word. */
  kind: string | null;
}

/** An input chip was clicked — its span + id + label re-derived at click time. */
export interface InputClick {
  from: number;
  to: number;
  id: string;
  label: string;
  /** The marker was dangling (no matching input) — the host reveals raw. */
  broken: boolean;
}

export interface LogicChipsOptions {
  engine: MarkupParserId;
  /** Chip click → the host (opens the right-panel builder / reveals raw). */
  onChipClick?: (_click: ChipClick) => void;
  /**
   * Which reading of a chip click is in force (Lab axis, owner 2026-08-18).
   * Defaults to today's behaviour so an unthreaded host is unchanged.
   */
  clickGesture?: 'builder' | 'raw' | 'dual';
  /**
   * Resolve a `[label](choice:id)` marker's id against the scenario — target
   * title + guarded flag from the edge, or null when the id is dangling. Read
   * LIVE (called during each decoration build) so the chip face reflects the
   * current edge; threaded from SceneSource where the scenario + nodeId live.
   */
  resolveChoice?: (_id: string) => ChoiceResolution | null;
  /**
   * The video-stage marker was clicked — the host brings the stage on screen so
   * the author can edit it there (owner, 2026-08-17). Reaching the stage from
   * the marker that places it beats hunting for the right tab.
   */
  onStageClick?: () => void;
  /** A choice chip was clicked → the host opens the choice inspector (or reveals raw if broken). */
  onChoiceClick?: (_click: ChoiceClick) => void;
  /**
   * Resolve a `[label](input:id)` marker's id against the node's input outputs —
   * label + element kind, or null when the id names no input on this node
   * (dangling → the chip's broken state). Read LIVE during each decoration build.
   */
  resolveInput?: (_id: string) => InputResolution | null;
  /**
   * An input chip was clicked → the host reveals its raw source for hand-editing.
   * (Inputs are authored inline in the Scene's Input section, not a right-rail
   * inspector, so there is no inspector to route to — reveal-raw is the honest
   * fallback, matching a broken choice chip.)
   */
  onInputClick?: (_click: InputClick) => void;
}

class ChipWidget extends WidgetType {
  constructor(
    readonly spec: ChipSpec,
    readonly title: string,
    readonly opts: LogicChipsOptions
  ) {
    super();
  }

  eq(other: ChipWidget): boolean {
    return (
      other.spec.kind === this.spec.kind &&
      other.spec.label === this.spec.label &&
      other.title === this.title &&
      other.opts === this.opts
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span');
    el.className = `cy-chip cy-chip-${this.spec.kind}`;
    // Faint ↩ closer face per the approved mockup; the opener rides its title.
    el.textContent = this.spec.kind === 'condEnd' ? '↩' : this.spec.label;
    el.title = this.title;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', `Logic block: ${this.spec.label}`);
    el.addEventListener('mousedown', (e) => {
      // Don't let the click park the cursor inside the token — that would
      // reveal it raw instead of routing to the builder.
      e.preventDefault();
      e.stopPropagation();
      // Re-derive the token span AT CLICK TIME: eq()-reuse keeps this DOM node
      // alive across doc edits, so any position captured at build time is stale.
      const from = view.posAtDOM(el);
      const token = scanTokens(view.state.doc.toString()).find((t) => t.from === from);
      if (!token) return;
      // `detail` is the click count on mousedown, so the double-click variants
      // work without a second listener racing the first — and without giving up
      // the preventDefault above, which is what stops the cursor parking in the
      // token and revealing it by accident.
      const isDouble = e.detail >= 2;
      const gesture = this.opts.clickGesture ?? 'builder';
      const intent =
        gesture === 'raw'
          ? isDouble
            ? 'builder'
            : 'raw'
          : gesture === 'dual' && isDouble
            ? 'raw'
            : 'builder';
      this.opts.onChipClick?.({ from: token.from, to: token.to, token: token.text, intent });
    });
    return el;
  }

  ignoreEvent(): boolean {
    return true; // the widget's own mousedown handles it
  }
}

/** The resolved face of a choice chip (marker parts + live edge resolution). */
interface ChoiceFace {
  id: string;
  label: string;
  targetTitle: string | null;
  guarded: boolean;
  /** No matching output for the id on this node — inert amber "not wired up". */
  broken: boolean;
}

/**
 * A guarded-path placement chip — the WHOLE `[label](choice:id)` marker as ONE
 * atomic chip (not opener+closer). Face: the label, a `→ Target` badge, and a
 * lock glyph when the edge is guarded (owner reacts to this default live). A
 * dangling marker degrades to an inert amber broken chip (fail-open-to-inert,
 * §4 graft #5). Clicking re-derives its span at click time (eq()-reuse keeps
 * this DOM node alive across edits) and hands the id up to the host, which
 * opens the SAME choice inspector a choice-row click opens.
 */
class ChoiceChipWidget extends WidgetType {
  constructor(
    readonly face: ChoiceFace,
    readonly opts: LogicChipsOptions
  ) {
    super();
  }

  eq(other: ChoiceChipWidget): boolean {
    return (
      other.face.id === this.face.id &&
      other.face.label === this.face.label &&
      other.face.targetTitle === this.face.targetTitle &&
      other.face.guarded === this.face.guarded &&
      other.face.broken === this.face.broken &&
      other.opts === this.opts
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const { label, targetTitle, guarded, broken } = this.face;
    const el = document.createElement('span');
    el.className = `cy-chip cy-chip-choice${broken ? ' cy-chip-choice-broken' : ''}`;
    el.setAttribute('role', 'button');

    const face = document.createElement('span');
    face.className = 'cy-choice-label';
    face.textContent = label || '(choice)';
    el.appendChild(face);

    if (broken) {
      const note = document.createElement('span');
      note.className = 'cy-choice-note';
      note.textContent = 'not wired up';
      el.appendChild(note);
      el.title = "This choice isn't wired up yet: pick an existing choice or remove it";
      el.setAttribute('aria-label', `Broken choice placement: ${label}`);
    } else {
      if (targetTitle) {
        const tgt = document.createElement('span');
        tgt.className = 'cy-choice-target';
        tgt.textContent = `→ ${targetTitle}`;
        el.appendChild(tgt);
      }
      if (guarded) {
        const lock = document.createElement('span');
        lock.className = 'cy-choice-lock';
        lock.textContent = '⚿';
        el.appendChild(lock);
      }
      // The chip is a PREVIEW of the reader's button, not the button: it never
      // navigates. Say so, so the author doesn't read the click as a test-play.
      el.title =
        `Choice: ${label}` +
        (targetTitle ? ` → ${targetTitle}` : ' (not connected)') +
        (guarded ? ', guarded' : '') +
        ". Click to open this choice's settings";
      el.setAttribute('aria-label', `Choice: ${label}. Open this choice's settings`);
    }

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Re-derive the marker span AT CLICK TIME (positions captured at build
      // time go stale through eq() DOM reuse), exactly like ChipWidget.
      const from = view.posAtDOM(el);
      const m = scanChoiceMarkers(view.state.doc.toString()).find((x) => x.from === from);
      if (m)
        this.opts.onChoiceClick?.({ from: m.from, to: m.to, id: m.id, label: m.label, broken });
    });
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * The video-stage placement chip. Unlike the choice and input chips there is
 * nothing to resolve — a Scene has exactly one stage, so the marker is either
 * the stage or it is not a stage marker at all. Clicking it asks the host to
 * bring the stage on screen ON THE AUTHORING RUNG: you follow this link to edit
 * the stage, not to admire it.
 */
class StageChipWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly opts: LogicChipsOptions
  ) {
    super();
  }

  eq(other: StageChipWidget): boolean {
    return other.label === this.label && other.opts === this.opts;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'cy-chip cy-chip-stage';
    el.setAttribute('role', 'button');
    el.title = 'Video stage. Click to edit it on the stage';
    el.setAttribute('aria-label', 'Video stage. Open it for editing');

    const face = document.createElement('span');
    face.className = 'cy-stage-label';
    face.textContent = this.label || 'Video';
    el.appendChild(face);

    // A text triangle rendered cramped against the label and picked up emoji
    // presentation on some platforms (owner, 2026-08-17: "the little arrow next
    // to the word video doesn't look quite right"). An inline SVG sizes and
    // spaces predictably, and matches the stage-tool icons.
    const badge = document.createElement('span');
    badge.className = 'cy-stage-badge';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const tri = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    tri.setAttribute('d', 'M8 5.5v13l11-6.5z');
    svg.appendChild(tri);
    badge.appendChild(svg);
    // A VERB, not a noun (owner, 2026-08-17: "someone clicking that word video
    // and not knowing that it'll go to a new screen might get context
    // confusion"). "stage" names a thing and reads as a label; "open stage"
    // says a click goes somewhere - which at narrow widths it genuinely does,
    // since the stage lives on another tab there.
    const word = document.createElement('span');
    word.textContent = 'open stage';
    badge.appendChild(word);
    el.appendChild(badge);

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.opts.onStageClick?.();
    });
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** The resolved face of an input chip (marker parts + live output resolution). */
interface InputFace {
  id: string;
  label: string;
  /** The input output's own label, shown as a badge alongside the marker text. */
  outputLabel: string | null;
  /** The element kind word (text/number/…) for the badge; null when unknown. */
  kind: string | null;
  /** No matching INPUT output for the id on this node — inert amber "not wired up". */
  broken: boolean;
}

/**
 * An input-placement chip — the WHOLE `[label](input:id)` marker as ONE atomic
 * chip (the sibling of ChoiceChipWidget). Face: the marker's link text + a
 * `⌨ input` badge (the placed input's own label/kind when resolved). A dangling
 * marker degrades to an inert amber broken chip (fail-open-to-inert). Clicking
 * re-derives its span at click time and hands the id up to the host, which
 * reveals the raw marker for hand-editing.
 */
class InputChipWidget extends WidgetType {
  constructor(
    readonly face: InputFace,
    readonly opts: LogicChipsOptions
  ) {
    super();
  }

  eq(other: InputChipWidget): boolean {
    return (
      other.face.id === this.face.id &&
      other.face.label === this.face.label &&
      other.face.outputLabel === this.face.outputLabel &&
      other.face.kind === this.face.kind &&
      other.face.broken === this.face.broken &&
      other.opts === this.opts
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const { label, outputLabel, kind, broken } = this.face;
    const el = document.createElement('span');
    el.className = `cy-chip cy-chip-input${broken ? ' cy-chip-input-broken' : ''}`;
    el.setAttribute('role', 'button');

    const face = document.createElement('span');
    face.className = 'cy-input-label';
    face.textContent = label || '(input)';
    el.appendChild(face);

    if (broken) {
      const note = document.createElement('span');
      note.className = 'cy-input-note';
      note.textContent = 'not wired up';
      el.appendChild(note);
      el.title = "This input isn't wired up yet: add an input to this scene or remove it";
      el.setAttribute('aria-label', `Broken input placement: ${label}`);
    } else {
      const badge = document.createElement('span');
      badge.className = 'cy-input-badge';
      badge.textContent = `⌨ ${outputLabel || kind || 'input'}`;
      el.appendChild(badge);
      el.title = `Input: ${outputLabel || label}${kind ? `, ${kind}` : ''}`;
      el.setAttribute('aria-label', `Input: ${outputLabel || label}`);
    }

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Re-derive the marker span AT CLICK TIME (positions captured at build time
      // go stale through eq() DOM reuse), exactly like ChoiceChipWidget.
      const from = view.posAtDOM(el);
      const m = scanInputMarkers(view.state.doc.toString()).find((x) => x.from === from);
      if (m) this.opts.onInputClick?.({ from: m.from, to: m.to, id: m.id, label: m.label, broken });
    });
    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** Pathological-size guard: beyond this, fail open to plain raw source. */
const MAX_CHIP_DOC = 200_000;

/**
 * Whole-doc scan on every doc/selection change — measured at ~1ms/keystroke on
 * an 800-token doc (spike perf), and whole-doc keeps reveal + end-chip pairing
 * deterministic (visibleRanges can split an if-pair across the fold).
 */
function buildChips(view: EditorView, opts: LogicChipsOptions): DecorationSet {
  const doc = view.state.doc.toString();
  if (doc.length > MAX_CHIP_DOC) return Decoration.none;
  const sel = view.state.selection;
  // Reveal-raw-on-cursor: any selection range TOUCHING a span → raw.
  const touched = (from: number, to: number) =>
    sel.ranges.some((r) => r.to >= from && r.from <= to);

  // Gather BOTH scans (logic-block tokens + choice markers), then emit in
  // document order — RangeSetBuilder requires ascending `from`, and the two
  // scans interleave in prose.
  const pending: { from: number; to: number; deco: Decoration }[] = [];

  const condStack: string[] = [];
  for (const t of scanTokens(doc)) {
    const spec = classifyToken(t.text, opts.engine);
    if (!spec) continue;
    // Pair-track openers so an end-chip can say what it closes (mockup's
    // `title="closes: if hasKey"`). Tracked over ALL tokens, revealed or not.
    let title = spec.label;
    if (spec.opens) condStack.push(spec.label);
    if (spec.kind === 'condEnd') {
      const opener = condStack.pop();
      title = opener ? `closes: ${opener}` : 'closes the conditional';
    }
    if (touched(t.from, t.to)) continue;
    pending.push({
      from: t.from,
      to: t.to,
      deco: Decoration.replace({ widget: new ChipWidget(spec, title, opts) }),
    });
  }

  for (const m of scanChoiceMarkers(doc)) {
    if (touched(m.from, m.to)) continue;
    // Live edge resolution — null id (no output) → the broken/inert face.
    const res = opts.resolveChoice?.(m.id) ?? null;
    const face: ChoiceFace = {
      id: m.id,
      label: m.label,
      targetTitle: res?.targetTitle ?? null,
      guarded: res?.guarded ?? false,
      broken: res === null,
    };
    pending.push({
      from: m.from,
      to: m.to,
      deco: Decoration.replace({ widget: new ChoiceChipWidget(face, opts) }),
    });
  }

  for (const m of scanInputMarkers(doc)) {
    if (touched(m.from, m.to)) continue;
    // Live output resolution — null id (no input output) → the broken/inert face.
    const res = opts.resolveInput?.(m.id) ?? null;
    const face: InputFace = {
      id: m.id,
      label: m.label,
      outputLabel: res?.label ?? null,
      kind: res?.kind ?? null,
      broken: res === null,
    };
    pending.push({
      from: m.from,
      to: m.to,
      deco: Decoration.replace({ widget: new InputChipWidget(face, opts) }),
    });
  }

  for (const m of scanStageMarkers(doc)) {
    if (touched(m.from, m.to)) continue;
    pending.push({
      from: m.from,
      to: m.to,
      deco: Decoration.replace({ widget: new StageChipWidget(m.label, opts) }),
    });
  }

  pending.sort((a, b) => a.from - b.from);
  const b = new RangeSetBuilder<Decoration>();
  let lastTo = -1;
  for (const p of pending) {
    if (p.from < lastTo) continue; // defensive: never let overlapping spans throw
    b.add(p.from, p.to, p.deco);
    lastTo = p.to;
  }
  return b.finish();
}

class ChipPluginValue {
  decorations: DecorationSet;

  constructor(
    view: EditorView,
    readonly opts: LogicChipsOptions
  ) {
    this.decorations = buildChips(view, opts);
  }

  update(u: ViewUpdate): void {
    // selectionSet is REQUIRED for reveal-on-cursor — a MatchDecorator alone
    // only re-runs on doc/viewport changes (spike finding #1).
    if (u.docChanged || u.viewportChanged || u.selectionSet) {
      this.decorations = buildChips(u.view, this.opts);
    }
  }
}

// Kind tints per the approved mockup: value = info, conditional = warning,
// closer = faint dashed warning. Token vars only (tokens.css), never hex.
const chipTheme = EditorView.baseTheme({
  '.cy-chip': {
    display: 'inline-block',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    verticalAlign: 'bottom',
    borderRadius: '6px',
    padding: '0 6px',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '85%',
    cursor: 'pointer',
  },
  '.cy-chip-value': {
    color: 'rgb(var(--info))',
    background: 'rgb(var(--info) / 0.10)',
    border: '1px solid rgb(var(--info) / 0.30)',
  },
  '.cy-chip-value:hover': { background: 'rgb(var(--info) / 0.18)' },
  '.cy-chip-cond': {
    color: 'rgb(var(--warning))',
    background: 'rgb(var(--warning) / 0.08)',
    border: '1px solid rgb(var(--warning) / 0.32)',
  },
  '.cy-chip-cond:hover': { background: 'rgb(var(--warning) / 0.16)' },
  '.cy-chip-condEnd': {
    color: 'rgb(var(--warning))',
    background: 'transparent',
    border: '1px dashed rgb(var(--warning) / 0.28)',
    padding: '0 5px',
  },
  '.cy-chip-condEnd:hover': {
    color: 'rgb(var(--warning))',
    borderColor: 'rgb(var(--warning) / 0.5)',
  },
  // Guarded-path placement chip — the whole `[label](choice:id)` as ONE chip.
  //
  // WYSIWYM (owner, 2026-08-16): a placed choice is previewed in the READER's
  // own button material — the surface + border + shadow the player's choice
  // buttons wear — so the author sees what the choice will look like without it
  // being live. It stays inline (a placed choice sits INSIDE the prose, so a
  // full-width block button would break the line it was placed in); the
  // unplaced siblings get the full-width treatment below the markup. Authoring
  // metadata the reader never sees (`→ Target`, the guard lock) stays faint so
  // the button face reads first.
  '.cy-chip-choice': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    color: 'rgb(var(--fg))',
    background: 'rgb(var(--surface))',
    border: '1px solid rgb(var(--border-strong))',
    borderRadius: '8px',
    padding: '1px 10px',
    boxShadow: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSize: '92%',
  },
  '.cy-chip-choice:hover': {
    borderColor: 'rgb(var(--accent))',
    background: 'rgb(var(--accent) / 0.05)',
  },
  '.cy-chip-choice .cy-choice-label': { fontWeight: '500' },
  '.cy-chip-choice .cy-choice-target': {
    color: 'rgb(var(--fg-faint))',
    fontSize: '88%',
  },
  '.cy-chip-choice .cy-choice-lock': {
    color: 'rgb(var(--fg-faint))',
    fontSize: '88%',
  },
  // Dangling marker (no matching output) — inert amber, fail-open-to-inert.
  '.cy-chip-choice-broken': {
    color: 'rgb(var(--warning))',
    background: 'rgb(var(--warning) / 0.10)',
    border: '1px dashed rgb(var(--warning) / 0.45)',
  },
  '.cy-chip-choice-broken:hover': { background: 'rgb(var(--warning) / 0.16)' },
  '.cy-chip-choice-broken .cy-choice-note': {
    color: 'rgb(var(--warning))',
    fontSize: '85%',
    fontStyle: 'italic',
  },
  // Video-stage chip — the singleton stage marker. Neutral surface like the
  // choice chip (it is a placement, not logic), with a play glyph so it reads as
  // "the media goes here" at a glance.
  '.cy-chip-stage': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    color: 'rgb(var(--fg))',
    background: 'rgb(var(--surface))',
    border: '1px solid rgb(var(--border-strong))',
    borderRadius: '8px',
    padding: '1px 10px',
    boxShadow: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSize: '92%',
  },
  '.cy-chip-stage:hover': {
    borderColor: 'rgb(var(--accent))',
    background: 'rgb(var(--accent) / 0.05)',
  },
  '.cy-chip-stage .cy-stage-label': { fontWeight: '500' },
  '.cy-chip-stage .cy-stage-badge': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    color: 'rgb(var(--fg-faint))',
    fontSize: '86%',
  },
  '.cy-chip-stage .cy-stage-badge svg': {
    width: '9px',
    height: '9px',
    display: 'block',
  },
  // Input-placement chip — the whole `[label](input:id)` as ONE chip. Info-tinted
  // (a capture affordance, distinct from the accent routing choice chip); the
  // link text reads as prose weight, the `⌨ input` badge sits faint.
  '.cy-chip-input': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    color: 'rgb(var(--info))',
    background: 'rgb(var(--info) / 0.10)',
    border: '1px solid rgb(var(--info) / 0.30)',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSize: '90%',
  },
  '.cy-chip-input:hover': { background: 'rgb(var(--info) / 0.18)' },
  '.cy-chip-input .cy-input-label': { fontWeight: '500' },
  '.cy-chip-input .cy-input-badge': {
    color: 'rgb(var(--info))',
    fontSize: '92%',
  },
  // Dangling marker (no matching input output) — inert amber, fail-open-to-inert.
  '.cy-chip-input-broken': {
    color: 'rgb(var(--warning))',
    background: 'rgb(var(--warning) / 0.10)',
    border: '1px dashed rgb(var(--warning) / 0.45)',
  },
  '.cy-chip-input-broken:hover': { background: 'rgb(var(--warning) / 0.16)' },
  '.cy-chip-input-broken .cy-input-note': {
    color: 'rgb(var(--warning))',
    fontSize: '85%',
    fontStyle: 'italic',
  },
});

/**
 * The chips extension. Off = simply don't include it (the host passes `[]`) —
 * the Collapsed ⇄ Full-raw toggle and the Custom-mode raw floor are both one
 * Compartment reconfigure away, and the doc stays byte-identical either way.
 */
export function logicChips(opts: LogicChipsOptions): Extension {
  return [
    ViewPlugin.define((view) => new ChipPluginValue(view, opts), {
      decorations: (v) => v.decorations,
    }),
    chipTheme,
  ];
}

// ============================================================
// Chip-click → builder prefill (the pure parse half)
// ============================================================

/** A parsed, GUI-editable logic block: builder prefill + the span to rewrite. */
export interface LogicBlockEdit {
  kind: 'value' | 'when' | 'format';
  varId: string;
  filter: string;
  /** `when` only — derived from a forward pair-scan (never from one token). */
  withElse: boolean;
  /** The clicked token — re-verified against the live doc before any rewrite. */
  token: TokenSpan;
}

/** What the builder emits on Save in edit mode (the host plans the rewrite). */
export interface LogicBlockSave {
  kind: 'value' | 'when' | 'format';
  varId: string;
  filter: string;
  withElse: boolean;
  /** Raw escape hatch — when set, this exact source replaces the token span. */
  raw?: string;
}

const IDENT_PATH = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** An open `if`/`unless` tag's forward-scanned structure. */
export interface CondPair {
  /** First SAME-DEPTH else tag, if any. */
  elseTag?: TokenSpan;
  /** The matching closer (endif/endunless / Markdoc /if) — absent = unclosed. */
  close?: TokenSpan;
  /** A same-depth elsif exists — structure the thin builder can't hold. */
  hasElsif: boolean;
}

/**
 * Forward pair-scan from an opener's END offset to its matching closer, depth-
 * counted over nested if/unless. Dialect-LENIENT on purpose (both `{% endif %}`
 * and `{% /if %}` close) — the doc is truth, whatever engine wrote it.
 */
export function findCondPair(doc: string, openTo: number): CondPair {
  let depth = 0;
  let elseTag: TokenSpan | undefined;
  let hasElsif = false;
  for (const t of scanTokens(doc)) {
    if (t.from < openTo || !t.text.startsWith('{%')) continue;
    const kw = t.text.slice(2, -2).trim().split(/\s+/)[0] ?? '';
    if (kw === 'if' || kw === 'unless') {
      depth++;
    } else if (kw === 'endif' || kw === 'endunless' || kw === '/if' || kw === '/unless') {
      if (depth === 0) return { elseTag, close: t, hasElsif };
      depth--;
    } else if (depth === 0 && kw === 'else' && !elseTag) {
      elseTag = t;
    } else if (depth === 0 && kw === 'elsif') {
      hasElsif = true;
    }
  }
  return { elseTag, hasElsif };
}

/**
 * Parse a clicked chip's token into builder prefill, or null when the thin
 * builder can't hold it (multi-pipe / filter args / unless / elsif / else /
 * closers / non-ident conditions / dialect mismatch) — the host then falls
 * back to reveal-raw. Mirrors what the builder can EMIT, nothing more.
 */
export function chipEditFor(
  doc: string,
  click: ChipClick,
  engine: MarkupParserId
): LogicBlockEdit | null {
  const token = click.token;
  const span: TokenSpan = { from: click.from, to: click.to, text: token };
  const markdoc = engine === 'markdoc';

  if (token.startsWith('{{') && token.endsWith('}}') && !markdoc) {
    const parts = token
      .slice(2, -2)
      .split('|')
      .map((p) => p.trim());
    const path = parts[0];
    if (!IDENT_PATH.test(path)) return null;
    if (parts.length === 1)
      return { kind: 'value', varId: path, filter: '', withElse: false, token: span };
    if (parts.length === 2 && (FILTER_NAMES as readonly string[]).includes(parts[1])) {
      return { kind: 'format', varId: path, filter: parts[1], withElse: false, token: span };
    }
    return null; // multi-pipe / filter args / unknown filter → raw is the honest editor
  }

  if (token.startsWith('{%') && token.endsWith('%}')) {
    const tag = token.slice(2, -2).trim();
    const [kw = '', ...rest] = tag.split(/\s+/);
    if (markdoc && kw.startsWith('$') && rest.length === 0) {
      const path = kw.slice(1);
      return IDENT_PATH.test(path)
        ? { kind: 'value', varId: path, filter: '', withElse: false, token: span }
        : null;
    }
    if (markdoc) {
      // markdoc's filter form — the round-trip of what `caps.filteredBinding`
      // emits for the "Format a value" preset.
      const call = markdocFilterCall(tag);
      if (call && IDENT_PATH.test(call.path)) {
        return {
          kind: 'format',
          varId: call.path,
          filter: call.filter,
          withElse: false,
          token: span,
        };
      }
    }
    if (kw === 'if') {
      let cond = rest.join(' ');
      const sigil = cond.startsWith('$');
      // The active engine's variable form only: Markdoc reads `$x`, legacy /
      // remark read a bare token — a mismatched form isn't a var reference.
      if (sigil !== markdoc) return null;
      if (sigil) cond = cond.slice(1);
      if (!IDENT_PATH.test(cond)) return null;
      const pair = findCondPair(doc, click.to);
      if (pair.hasElsif) return null;
      return { kind: 'when', varId: cond, filter: '', withElse: !!pair.elseTag, token: span };
    }
    return null; // unless / elsif / else / closers → reveal-raw
  }
  return null;
}

// ============================================================
// Save → the in-place rewrite plan (verified, content-preserving)
// ============================================================

export interface ChipChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * Plan the changes a builder SAVE applies to the live doc, or null to abort
 * with NO change. Semantics:
 *   • The clicked token is re-verified against the doc (it may have been
 *     hand-edited while the builder was open) — mismatch = abort, never a
 *     blind rewrite.
 *   • value/format: the token span is replaced with the engine-correct source.
 *   • when: the OPEN tag is rewritten; the if-pair is re-derived from the
 *     CURRENT doc and touched only if the else-structure changed. Inner
 *     content is never deleted: removing the else branch removes the TAG (an
 *     empty branch also drops its whitespace); the branch's prose joins the
 *     if-branch rather than vanishing.
 *   • raw: the exact text replaces the clicked token's span (per-tag chips —
 *     for an if-pair that is the open tag only).
 */
export function planLogicBlockEdit(
  doc: string,
  edit: LogicBlockEdit,
  save: LogicBlockSave,
  caps: EngineCapabilities
): ChipChange[] | null {
  const { token } = edit;
  if (doc.slice(token.from, token.to) !== token.text) return null;

  if (save.raw !== undefined) {
    if (save.raw === token.text) return [];
    return [{ from: token.from, to: token.to, insert: save.raw }];
  }
  if (!save.varId) return null;

  if (save.kind === 'value' || (save.kind === 'format' && !caps.filters)) {
    return [{ from: token.from, to: token.to, insert: caps.binding(save.varId) }];
  }
  if (save.kind === 'format') {
    return [
      { from: token.from, to: token.to, insert: caps.filteredBinding(save.varId, save.filter) },
    ];
  }

  // when — open-tag rewrite + structural else edits only when they changed.
  const changes: ChipChange[] = [
    { from: token.from, to: token.to, insert: caps.ifOpen(save.varId) },
  ];
  const pair = findCondPair(doc, token.to);
  if (!pair.close || pair.hasElsif) return changes; // structure we can't safely rewrite
  if (save.withElse && !pair.elseTag) {
    changes.push({ from: pair.close.from, to: pair.close.from, insert: caps.elseTag });
  } else if (!save.withElse && pair.elseTag) {
    const between = doc.slice(pair.elseTag.to, pair.close.from);
    const to = between.trim() === '' ? pair.close.from : pair.elseTag.to;
    changes.push({ from: pair.elseTag.from, to, insert: '' });
  }
  return changes;
}
