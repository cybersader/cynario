/**
 * Inline markdown LIVE PREVIEW — the CodeMirror 6 decoration layer that renders
 * markdown/Markdoc constructs in place so an inserted construct reads as the
 * thing it becomes, not as raw code (R2.5). Sibling to logicChips.ts: same
 * whole-doc scan, same reveal-raw-on-cursor contract, same decorations-only
 * discipline. The two compose — chips render logic tokens, this renders prose.
 *
 * Design (owner-approved, folded into the R2 build plan): Obsidian Live Preview.
 *
 * The contract (mirrors logicChips exactly):
 *   • SOURCE IS TRUTH — decorations restyle text VISUALLY; the doc is never
 *     mutated by decorating (byte-identical through every edit / undo / the
 *     on-off Compartment flip). Off = the extension is simply `[]`.
 *   • Reveal-raw-on-cursor (touching-INCLUSIVE): any construct the cursor or a
 *     selection range touches falls back to plain raw for hand-editing and
 *     re-renders on leave. Two grains, matching how Obsidian actually behaves:
 *       – HEADINGS keep their size/weight while the cursor is on the line (you
 *         edit a heading AS a heading); only the `#` marker un-fades to full
 *         weight so it is plainly editable. CALLOUT boxes stay tinted while you
 *         edit inside; only the `{% callout %}` / `{% /callout %}` tag lines
 *         un-fade. This is the "structural chrome stays, code markers reveal"
 *         grain — a box that vanished mid-edit would flicker (janky).
 *       – EMPHASIS (bold / italic / strike / inline-code) reveals WHOLE: the
 *         styling and the faded markers both drop to plain raw when the
 *         selection touches the span (a short inline run, no reflow to fear).
 *   • Engine-aware / honest: strikethrough decorates only where the ACTIVE
 *     engine renders GFM `~~` (legacy + Markdoc, not remark); callouts decorate
 *     only under the engine whose renderer emits `.callout` (Markdoc). A
 *     construct the active engine would render as literal text stays raw.
 *   • Markers are FADED, never hidden — no width changes, so nothing reflows and
 *     the caret never jumps a hidden gap. Fenced code blocks are left untouched
 *     (their `#` / `*` are literal), tracked by a whole-doc fence scan.
 *
 * WYSIWYM slice 1 (owner-decided 2026-08-15, dd-2026-08-15-wysiwym-boundary)
 * added LINKS, BLOCKQUOTE, THEMATIC BREAK, and LISTS to the headings/emphasis/
 * code/callouts already here. Two notes on those:
 *   • LISTS are safe in this layer precisely BECAUSE of the fade rule above.
 *     Hiding a bullet would move the text origin and leave a gap for the caret;
 *     dimming it changes nothing about the document's geometry, so editing a
 *     list behaves exactly like editing raw source. The hanging indent is a line
 *     decoration; ordered markers keep full opacity because the number is
 *     content, not syntax.
 *   • LINKS deliberately exclude `choice:` / `input:` / `video:` destinations.
 *     logicChips already replaces those whole ranges with interactive widgets,
 *     and two decorators claiming one range makes which-widget-wins a
 *     precedence accident. Images stay raw — they are slice 2.
 *
 * The per-line inline scanner is exported pure so the fiddly precedence
 * (code > bold/strike > italic, underscore only at word boundaries so
 * `snake_case` variables never italicize) is testable without a view.
 */
import { type Extension, type Range } from '@codemirror/state';
import {
  EditorView,
  Decoration,
  type DecorationSet,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from '@codemirror/view';
import type { MarkupParserId } from '@/lib/markup/parser';
import { capabilitiesFor, CALLOUT_TYPES, type EngineCapabilities } from './markupCapabilities';
import { ThumbnailCache } from './imageThumbnails';

// ============================================================
// Inline scanning — one line → its emphasis spans (pure)
// ============================================================

export type InlineKind = 'strong' | 'em' | 'strike' | 'code';

/**
 * One inline LINK on a line, in ABSOLUTE doc offsets.
 *
 * Slice-1 addition. Placement markers (`[label](choice:id)`, `[label](input:id)`)
 * are deliberately NOT links here: `logicChips` already replaces those whole
 * ranges with interactive widgets, and two decorators claiming one range makes
 * which-widget-wins a precedence accident. Images (`![alt](src)`) are slice 2.
 */
export interface LinkSpan {
  /** Full `[label](url)` span — the reveal-on-cursor region. */
  from: number;
  to: number;
  /** `[`, `](url)` — the scaffolding to fade. */
  markers: [number, number][];
  /** The label range to restyle as a link. */
  content: [number, number];
}

/** Destinations owned by logicChips rather than by prose. */
const RESERVED_LINK_TARGET = /^(?:choice|input|video):/i;

/** `[label](destination)` — no nesting, single line, not an image. */
const LINK_RE = /(!?)\[([^\]\n]*)\]\(([^)\s\n]*)\)/g;

/**
 * Inline links on ONE line, at absolute offsets (`base` = the line's start).
 *
 * Exported pure so the exclusions — images, and the placement-marker
 * destinations owned by `logicChips` — are testable without a view.
 */
export function scanLinks(line: string, base: number): LinkSpan[] {
  if (!line.includes('](')) return [];
  const spans: LinkSpan[] = [];
  LINK_RE.lastIndex = 0;
  for (let m = LINK_RE.exec(line); m; m = LINK_RE.exec(line)) {
    const [full, bang, label, dest] = m;
    if (bang) continue; // an image is slice 2
    if (RESERVED_LINK_TARGET.test(dest)) continue; // logicChips owns this range
    if (!label) continue; // nothing to show in place of the scaffolding
    const from = base + m.index;
    const to = from + full.length;
    const labelFrom = from + 1;
    const labelTo = labelFrom + label.length;
    spans.push({
      from,
      to,
      markers: [
        [from, labelFrom],
        [labelTo, to],
      ],
      content: [labelFrom, labelTo],
    });
  }
  return spans;
}

/**
 * One inline IMAGE on a line, in ABSOLUTE doc offsets.
 *
 * Slice 2. This renders the image's ALT TEXT as an image affordance — it does
 * NOT decode and display the picture, deliberately:
 *   • a Cynario image is an `asset:sha256-…` ref resolved ASYNCHRONOUSLY from
 *     IndexedDB through the passive-raster trust boundary, which a synchronous
 *     decoration builder cannot do, and which would put a second decode of
 *     untrusted bytes on a surface that does not have one today;
 *   • a remote `https://…` source would be FETCHED the moment the editor
 *     rendered it, which is exactly what Cynario's remote-video consent gate
 *     exists to prevent.
 * Both are owner calls, recorded in dd-2026-08-15-wysiwym-boundary §10.
 */
export interface ImageSpan {
  /** Full `![alt](src)` span — the reveal-on-cursor region. */
  from: number;
  to: number;
  /** `![`, `](src)` — the scaffolding to fade. */
  markers: [number, number][];
  /** The alt-text range to mark as an image. */
  content: [number, number];
  /** The raw source, surfaced on hover so it stays inspectable. */
  src: string;
  /** The alt text itself — reused as the thumbnail's accessible name. */
  alt: string;
}

/**
 * Inline images on ONE line, at absolute offsets (`base` = the line's start).
 *
 * Exported pure, mirroring `scanLinks`. An image with no alt text is skipped:
 * there would be nothing to show in place of the scaffolding, and an unlabelled
 * image is an accessibility problem the editor should not disguise.
 */
export function scanImages(line: string, base: number): ImageSpan[] {
  if (!line.includes('](')) return [];
  const spans: ImageSpan[] = [];
  LINK_RE.lastIndex = 0;
  for (let m = LINK_RE.exec(line); m; m = LINK_RE.exec(line)) {
    const [full, bang, alt, src] = m;
    if (!bang) continue; // a plain link is slice 1
    if (RESERVED_LINK_TARGET.test(src)) continue; // logicChips owns these
    if (!alt) continue; // nothing to render, and alt-less images stay visible
    const from = base + m.index;
    const to = from + full.length;
    const altFrom = from + 2; // past `![`
    const altTo = altFrom + alt.length;
    spans.push({
      from,
      to,
      markers: [
        [from, altFrom],
        [altTo, to],
      ],
      content: [altFrom, altTo],
      src,
      alt,
    });
  }
  return spans;
}

/** One emphasis run on a line, in ABSOLUTE doc offsets. */
export interface InlineSpan {
  kind: InlineKind;
  /** Full span incl. markers — the reveal-on-cursor region. */
  from: number;
  to: number;
  /** Marker ranges to fade (the `**`, `_`, `~~`, `` ` ``). */
  markers: [number, number][];
  /** The inner content range to restyle (bold / italic / …). */
  content: [number, number];
}

/**
 * Emphasis runs on ONE line, at absolute offsets (`base` = the line's start).
 * Precedence is enforced by scan order + a claimed-interval guard: inline code
 * wins (its contents are literal), then bold, then strike, then italic — so the
 * `*` inside `**bold**` never re-matches as italic. Underscore emphasis is
 * word-boundaried (`(?<![\w])` / `(?![\w])`) so `danger_high` stays raw.
 */
export function scanInline(line: string, base: number, caps: EngineCapabilities): InlineSpan[] {
  if (!/[*_~`]/.test(line)) return [];
  const spans: InlineSpan[] = [];
  const claimed: [number, number][] = [];
  const overlaps = (from: number, to: number) => claimed.some(([a, b]) => from < b && to > a);

  const run = (re: RegExp, mk: number, kind: InlineKind) => {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const from = base + m.index;
      const to = from + m[0].length;
      if (overlaps(from, to)) continue;
      claimed.push([from, to]);
      spans.push({
        kind,
        from,
        to,
        markers: [
          [from, from + mk],
          [to - mk, to],
        ],
        content: [from + mk, to - mk],
      });
    }
  };

  // Code first — its inner `*` / `_` are literal, so it claims the region up front.
  run(/`([^`\n]+)`/g, 1, 'code');
  run(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, 2, 'strong');
  run(/(?<![\w])__(?=\S)([^_\n]+?)(?<=\S)__(?![\w])/g, 2, 'strong');
  if (caps.strikethrough) run(/~~(?=\S)([^~\n]+?)(?<=\S)~~/g, 2, 'strike');
  run(/\*(?=\S)([^*\n]+?)(?<=\S)\*/g, 1, 'em');
  run(/(?<![\w])_(?=\S)([^_\n]+?)(?<=\S)_(?![\w])/g, 1, 'em');

  return spans.sort((a, b) => a.from - b.from);
}

// ============================================================
// Callout regions — closed {% callout %} … {% /callout %} pairs
// ============================================================

const CALLOUT_OPEN = /^\s*\{%\s*callout\b([^%]*)%\}\s*$/;
const CALLOUT_CLOSE = /^\s*\{%\s*\/callout\s*%\}\s*$/;
const CALLOUT_TYPE = /type\s*=\s*["']([^"']*)["']/;

interface CalloutLine {
  /** 'open' / 'close' fade the tag line; 'body' just rides the tint. */
  role: 'open' | 'close' | 'body';
  /** '' when the type is unknown → the neutral base box (extensibility seam). */
  typeClass: string;
  first: boolean;
  last: boolean;
}

/**
 * Map of 1-based line number → its callout role, for CLOSED pairs only. An
 * unclosed `{% callout %}` decorates nothing (no runaway tint down the doc).
 * Nesting is not modeled — the first close ends the region (the renderer flattens
 * the same way). Markdoc-only: the caller gates on `caps.callouts`.
 */
export function findCallouts(lineTexts: string[]): Map<number, CalloutLine> {
  const out = new Map<number, CalloutLine>();
  for (let i = 0; i < lineTexts.length; i++) {
    const open = CALLOUT_OPEN.exec(lineTexts[i]);
    if (!open) continue;
    let close = -1;
    for (let j = i + 1; j < lineTexts.length; j++) {
      if (CALLOUT_CLOSE.test(lineTexts[j])) {
        close = j;
        break;
      }
      if (CALLOUT_OPEN.test(lineTexts[j])) break; // a new open before a close = unclosed
    }
    if (close < 0) continue;
    const type = (CALLOUT_TYPE.exec(open[1])?.[1] ?? '').trim();
    const typeClass = (CALLOUT_TYPES as readonly string[]).includes(type)
      ? `cy-md-callout-${type}`
      : '';
    for (let k = i; k <= close; k++) {
      out.set(k + 1, {
        role: k === i ? 'open' : k === close ? 'close' : 'body',
        typeClass,
        first: k === i,
        last: k === close,
      });
    }
    i = close; // resume past this region
  }
  return out;
}

// ============================================================
// The extension — line + mark decorations, reveal-on-cursor
// ============================================================

export interface MarkdownPreviewOptions {
  engine: MarkupParserId;
  /**
   * Scope key for remembered remote-image consent. Without it a remote image
   * never loads — the gate fails closed rather than guessing a scope.
   */
  scenarioId?: string | null;
  /** Turn inline image thumbnails off (they are on by default). */
  thumbnails?: boolean;
}

/**
 * The inline thumbnail, or the gate that stands in for one.
 *
 * Rendered as a NON-REPLACING widget after the construct, so the author's
 * `![alt](src)` stays fully visible and every caret offset is unchanged — the
 * same "nothing is hidden" discipline the rest of this layer keeps. The picture
 * is additional information, not a substitute for the source.
 */
class ThumbWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string
  ) {
    super();
  }

  eq(other: ThumbWidget): boolean {
    return other.url === this.url && other.alt === this.alt;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cy-md-thumb';
    const img = document.createElement('img');
    img.src = this.url;
    img.alt = this.alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    wrap.appendChild(img);
    return wrap;
  }

  /** Decorative: the alt text beside it already carries the meaning. */
  ignoreEvent(): boolean {
    return true;
  }
}

/** "Load image" — the remote gate, worded like the video one. */
class ConsentWidget extends WidgetType {
  constructor(
    readonly host: string,
    readonly onApprove: (_host: string) => void
  ) {
    super();
  }

  eq(other: ConsentWidget): boolean {
    return other.host === this.host && other.onApprove === this.onApprove;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cy-md-thumb-gate';
    btn.textContent = `Load image from ${this.host}`;
    btn.title = `Nothing has been requested from ${this.host}. Loading it tells that server you opened this Scene.`;
    btn.addEventListener('mousedown', (e) => {
      // Don't let the click park the caret in the construct — that would reveal
      // it raw instead of running the gate.
      e.preventDefault();
      e.stopPropagation();
      this.onApprove(this.host);
    });
    return btn;
  }

  ignoreEvent(): boolean {
    return false;
  }
}

/** Pathological-size guard: beyond this, fail open to plain raw source. */
const MAX_PREVIEW_DOC = 200_000;

const ATX_HEADING = /^(#{1,6})(\s|$)/;
const FENCE = /^\s*(```|~~~)/;

/** `>` / `>>` quote prefix, including the space CommonMark allows after it. */
const BLOCKQUOTE = /^(\s*)((?:>\s?)+)/;
/**
 * A thematic break is three or more of ONE marker, optionally spaced. `---` is
 * only a rule on a line of its own — after text it is a Setext underline, and at
 * the top of a file it may be front matter, so the whole-line anchor matters.
 */
const THEMATIC_BREAK = /^\s{0,3}(?:(?:-\s*){3,}|(?:_\s*){3,}|(?:\*\s*){3,})$/;
/** `-` / `*` / `+` bullet, or `1.` / `1)` ordered marker, plus its space. */
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)/;

/** Does this line contain anything the preview could possibly decorate? */
const PREVIEW_CANDIDATE = /[#*_~`>[\]-]|\{%|^\s{0,3}\d{1,9}[.)]\s/m;

/**
 * Whole-doc rebuild on every doc/selection change (~logicChips perf profile).
 * Whole-doc keeps reveal deterministic and lets the multiline callout scan see
 * both ends of a region even when one is scrolled out of the viewport.
 */
function buildPreview(
  view: EditorView,
  opts: MarkdownPreviewOptions,
  thumbs: ThumbnailCache | null,
  approveHost: (_host: string) => void
): DecorationSet {
  const doc = view.state.doc;
  if (doc.length > MAX_PREVIEW_DOC) return Decoration.none;
  const text = doc.toString();
  if (!PREVIEW_CANDIDATE.test(text)) return Decoration.none;

  const caps = capabilitiesFor(opts.engine);
  const sel = view.state.selection;
  const touches = (from: number, to: number) =>
    sel.ranges.some((r) => r.to >= from && r.from <= to);

  const decos: Range<Decoration>[] = [];
  const fade = Decoration.mark({ class: 'cy-md-marker' });

  const lineTexts: string[] = [];
  for (let i = 1; i <= doc.lines; i++) lineTexts.push(doc.line(i).text);
  const callouts = caps.callouts ? findCallouts(lineTexts) : new Map<number, CalloutLine>();

  let inFence = false;
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const t = line.text;

    // Fenced code is literal — toggle on the fence lines, decorate nothing inside.
    if (FENCE.test(t)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    // ── callout tint (line-level box) — always on; tag lines fade + reveal ──
    const co = callouts.get(i);
    if (co) {
      const cls = [
        'cy-md-callout',
        co.typeClass,
        co.first ? 'cy-md-callout-first' : '',
        co.last ? 'cy-md-callout-last' : '',
      ]
        .filter(Boolean)
        .join(' ');
      decos.push(Decoration.line({ class: cls }).range(line.from));
      if (co.role !== 'body') {
        // The `{% callout %}` / `{% /callout %}` tag itself is the "code" — fade
        // it, but reveal on cursor so it stays hand-editable.
        if (line.to > line.from && !touches(line.from, line.to)) {
          decos.push(fade.range(line.from, line.to));
        }
        continue; // a tag line is never also a heading / emphasis host
      }
      // body lines fall through so headings + emphasis render inside the box
    }

    // ── thematic break — the whole line IS the marker ──
    // Checked before the quote/list prefixes, since `---` and `***` would
    // otherwise read as a bullet followed by more markers.
    if (THEMATIC_BREAK.test(t) && t.trim().length >= 3) {
      decos.push(Decoration.line({ class: 'cy-md-hr' }).range(line.from));
      if (!touches(line.from, line.to)) decos.push(fade.range(line.from, line.to));
      continue;
    }

    // ── blockquote — the bar stays while you edit; only `>` reveals ──
    // Structural chrome, same grain as headings and callouts: a box that
    // vanished mid-edit would flicker.
    let contentFrom = line.from;
    const bq = BLOCKQUOTE.exec(t);
    if (bq) {
      decos.push(Decoration.line({ class: 'cy-md-quote' }).range(line.from));
      const markFrom = line.from + bq[1].length;
      const markTo = markFrom + bq[2].length;
      if (!touches(line.from, line.to) && markTo > markFrom) {
        decos.push(fade.range(markFrom, markTo));
      }
      contentFrom = markTo;
    }

    // ── list items — hanging indent + a faded bullet ──
    // Parsed AFTER the quote prefix so `> - item` is both. The marker is FADED,
    // never hidden: hiding it would move the text origin and put a gap the caret
    // has to jump, which is exactly the nested-list hazard we refuse to ship.
    // Ordered markers keep full opacity — the number is content, not syntax.
    const li = LIST_ITEM.exec(t.slice(contentFrom - line.from));
    if (li) {
      decos.push(Decoration.line({ class: 'cy-md-li' }).range(line.from));
      const bullet = li[2];
      if (/^[-*+]$/.test(bullet) && !touches(line.from, line.to)) {
        const markFrom = contentFrom + li[1].length;
        decos.push(fade.range(markFrom, markFrom + bullet.length));
      }
    }

    // ── headings — size/weight always; the `#` marker fades, reveal on line ──
    const hm = ATX_HEADING.exec(t);
    if (hm) {
      decos.push(Decoration.line({ class: `cy-md-h${hm[1].length}` }).range(line.from));
      if (!touches(line.from, line.to)) {
        decos.push(fade.range(line.from, line.from + hm[1].length));
      }
    }

    // ── emphasis — reveal WHOLE (styling + markers) on touch ──
    for (const s of scanInline(t, line.from, caps)) {
      if (touches(s.from, s.to)) continue;
      decos.push(Decoration.mark({ class: `cy-md-${s.kind}` }).range(s.content[0], s.content[1]));
      for (const [mf, mt] of s.markers) decos.push(fade.range(mf, mt));
    }

    // ── links — reveal WHOLE on touch, like emphasis (a short inline run) ──
    for (const l of scanLinks(t, line.from)) {
      if (touches(l.from, l.to)) continue;
      decos.push(Decoration.mark({ class: 'cy-md-link' }).range(l.content[0], l.content[1]));
      for (const [mf, mt] of l.markers) decos.push(fade.range(mf, mt));
    }

    // ── images — alt text as the affordance, plus the picture beside it ──
    // The thumbnail is structural chrome, not syntax: it stays while the caret
    // is in the construct (same grain as a heading keeping its size), so only
    // the scaffolding un-fades.
    for (const img of scanImages(t, line.from)) {
      const state = thumbs?.get(img.src) ?? { kind: 'skip' as const };
      if (state.kind === 'ready') {
        decos.push(
          Decoration.widget({ widget: new ThumbWidget(state.url, img.alt), side: 1 }).range(img.to)
        );
      } else if (state.kind === 'needs-consent' && thumbs) {
        decos.push(
          Decoration.widget({
            widget: new ConsentWidget(state.host, approveHost),
            side: 1,
          }).range(img.to)
        );
      }

      if (touches(img.from, img.to)) continue;
      decos.push(
        Decoration.mark({
          class: 'cy-md-image',
          attributes: { title: `Image: ${img.src}` },
        }).range(img.content[0], img.content[1])
      );
      for (const [mf, mt] of img.markers) decos.push(fade.range(mf, mt));
    }
  }

  return Decoration.set(decos, true);
}

class PreviewPluginValue {
  decorations: DecorationSet;
  #thumbs: ThumbnailCache | null;

  constructor(
    readonly view: EditorView,
    readonly opts: MarkdownPreviewOptions
  ) {
    // Thumbnails are on unless a host opts out. The cache is per-editor: it owns
    // the object URLs it creates and revokes them in destroy().
    this.#thumbs =
      opts.thumbnails === false
        ? null
        : new ThumbnailCache({
            scenarioId: opts.scenarioId ?? null,
            // A resolution landed (or a host was approved) — rebuild so the
            // picture appears. Deferred out of the current update cycle.
            onResolved: () => queueMicrotask(() => this.#rebuild()),
          });
    this.decorations = this.#build();
  }

  #approveHost = (host: string): void => {
    this.#thumbs?.approveHost(host);
  };

  #build(): DecorationSet {
    return buildPreview(this.view, this.opts, this.#thumbs, this.#approveHost);
  }

  #rebuild(): void {
    this.decorations = this.#build();
    // Nudge CodeMirror to re-read the decoration set; no document change.
    this.view.dispatch({});
  }

  update(u: ViewUpdate): void {
    // selectionSet is REQUIRED for reveal-on-cursor (same as logicChips).
    if (u.docChanged || u.viewportChanged || u.selectionSet) {
      this.decorations = this.#build();
    }
  }

  destroy(): void {
    this.#thumbs?.dispose();
    this.#thumbs = null;
  }
}

// Calm/airy per the design system: faded markers (not hidden), one weight step
// per heading level, one accent-free tint per callout type reusing the same
// semantic tokens as Markdown.svelte's `.callout`. Token vars only, never hex.
const previewTheme = EditorView.baseTheme({
  '.cy-md-marker': { opacity: '0.4' },
  '.cy-md-strong': { fontWeight: '700' },
  '.cy-md-em': { fontStyle: 'italic' },
  '.cy-md-strike': { textDecoration: 'line-through', opacity: '0.7' },
  '.cy-md-code': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.9em',
    background: 'rgb(var(--fg) / 0.06)',
    borderRadius: '4px',
    padding: '0 4px',
  },
  '.cy-md-link': {
    color: 'rgb(var(--accent))',
    textDecoration: 'underline',
    textUnderlineOffset: '2px',
  },
  // Image alt text — deliberately NOT link-blue: this is a picture that is not
  // being shown, and reading as a link would be a lie about what clicking does.
  '.cy-md-image': {
    color: 'rgb(var(--fg-muted))',
    textDecoration: 'underline dotted',
    textUnderlineOffset: '2px',
    cursor: 'help',
  },
  // The inline thumbnail. A FIXED height keeps the line's growth predictable —
  // an image of unknown proportions must not be free to resize the editor.
  '.cy-md-thumb': {
    display: 'inline-flex',
    verticalAlign: 'middle',
    marginLeft: '0.4em',
    padding: '2px',
    border: '1px solid rgb(var(--border))',
    borderRadius: '4px',
    background: 'rgb(var(--fg) / 0.03)',
  },
  '.cy-md-thumb img': {
    display: 'block',
    height: '38px',
    width: 'auto',
    maxWidth: '160px',
    objectFit: 'contain',
    borderRadius: '2px',
  },
  // The remote gate. Reads as an action, not as content.
  '.cy-md-thumb-gate': {
    marginLeft: '0.4em',
    verticalAlign: 'middle',
    font: 'inherit',
    fontSize: '0.78em',
    lineHeight: '1.4',
    padding: '0.1em 0.5em',
    borderRadius: '4px',
    border: '1px solid rgb(var(--border))',
    background: 'rgb(var(--surface))',
    color: 'rgb(var(--fg-muted))',
    cursor: 'pointer',
  },
  '.cy-md-thumb-gate:hover': {
    color: 'rgb(var(--fg))',
    borderColor: 'rgb(var(--border-strong))',
  },
  // Blockquote — the same left-bar language as a callout, one step quieter.
  '.cy-md-quote': {
    borderLeft: '3px solid rgb(var(--fg) / 0.20)',
    paddingLeft: '0.75em',
    color: 'rgb(var(--fg-muted))',
  },
  // A rule drawn UNDER the line: no height change, so nothing reflows when the
  // caret enters and the markers un-fade.
  '.cy-md-hr': {
    borderBottom: '1px solid rgb(var(--border))',
  },
  // Hanging indent only — the marker keeps its width (it is faded, not hidden),
  // so wrapped text lines up under the content without moving any character.
  '.cy-md-li': {
    paddingLeft: '1.2em',
    textIndent: '-1.2em',
  },
  '.cy-md-h1': { fontSize: '1.7em', fontWeight: '700', lineHeight: '1.3' },
  '.cy-md-h2': { fontSize: '1.45em', fontWeight: '700', lineHeight: '1.3' },
  '.cy-md-h3': { fontSize: '1.25em', fontWeight: '600', lineHeight: '1.35' },
  '.cy-md-h4': { fontSize: '1.1em', fontWeight: '600' },
  '.cy-md-h5': { fontSize: '1em', fontWeight: '600' },
  '.cy-md-h6': { fontSize: '0.9em', fontWeight: '600', color: 'rgb(var(--fg-muted))' },
  // Callout box — per-line bg + a solid left bar stacks into one continuous
  // block; first/last round the corners and add the vertical padding.
  '.cy-md-callout': {
    background: 'rgb(var(--fg) / 0.05)',
    borderLeft: '3px solid rgb(var(--fg) / 0.30)',
    paddingLeft: '0.75em',
  },
  '.cy-md-callout-note': {
    background: 'rgb(var(--info) / 0.08)',
    borderLeftColor: 'rgb(var(--info))',
  },
  '.cy-md-callout-warning': {
    background: 'rgb(var(--warning) / 0.08)',
    borderLeftColor: 'rgb(var(--warning))',
  },
  '.cy-md-callout-success': {
    background: 'rgb(var(--success) / 0.08)',
    borderLeftColor: 'rgb(var(--success))',
  },
  '.cy-md-callout-error': {
    background: 'rgb(var(--failure) / 0.08)',
    borderLeftColor: 'rgb(var(--failure))',
  },
  '.cy-md-callout-first': {
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px',
    paddingTop: '0.3em',
    marginTop: '0.4em',
  },
  '.cy-md-callout-last': {
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
    paddingBottom: '0.3em',
    marginBottom: '0.4em',
  },
});

/**
 * The live-preview extension. Off = simply don't include it (the host passes
 * `[]`) — one Compartment reconfigure away, the doc byte-identical either way.
 * Composes WITH logicChips: both decorate the same source without conflict
 * (chips replace logic tokens, this restyles the prose around them).
 */
export function markdownPreview(opts: MarkdownPreviewOptions): Extension {
  return [
    ViewPlugin.define((view) => new PreviewPluginValue(view, opts), {
      decorations: (v) => v.decorations,
    }),
    previewTheme,
  ];
}
