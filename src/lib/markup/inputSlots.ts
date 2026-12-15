/**
 * Input-placement SLOT splitting — the render-side half of the `[label](input:ID)`
 * marker (markup-first constructs dd-2026-07-06 §7, Design C model).
 *
 * The markdoc engine resolves a valid input marker to a sanitize-safe BLOCK
 * placeholder — `<div class="cy-input-slot" data-input-id="ID"></div>` (empty;
 * data-* survives DOMPurify). The app must render the REAL input component at
 * that spot rather than mount into sanitized `{@html}`, so the player + preview
 * split the already-sanitized HTML on the exact placeholder into an ordered list
 * of segments and render each: `html` segments through the existing Markdown
 * sink, `input` segments through the shared single-input component.
 *
 * The regex is STRICT on purpose: the engine emits the exact shape and the id
 * charset is capped `[A-Za-z0-9_-]{1,64}` (mirrors markdoc.ts + choiceMarkers.ts),
 * so nothing an author types can widen it. Content with NO placeholder fast-paths
 * to a single html segment (byte-identical to the pre-marker single render).
 */

/**
 * One ordered piece of rendered content: a run of HTML, an input to mount, or the
 * interactive VIDEO STAGE mount point (the `[label](video:stage)` placement marker,
 * a singleton per scene — see markdoc.ts). The host mounts `<VideoScene>` at the
 * `stage` segment; in a non-video scene it renders nothing (inert, fail-safe).
 */
export type ContentSegment =
  | { kind: 'html'; html: string }
  | { kind: 'input'; id: string }
  | { kind: 'stage' };

// Mirrors the ENGINE placeholder (markdoc.ts: `<div class="cy-input-slot"
// data-input-id="ID"></div>`, id ∈ [A-Za-z0-9_-]{1,64}), as it serializes AFTER
// the DOMPurify sink (attribute order = source order: class then data-input-id).
const INPUT_SLOT_RE = /<div class="cy-input-slot" data-input-id="([A-Za-z0-9_-]{1,64})"><\/div>/g;

// The video-stage placeholder (markdoc.ts: `<div class="cy-video-stage-slot">
// </div>`), post-DOMPurify. No id — the stage is a scene singleton (`video:stage`).
const VIDEO_STAGE_SLOT_RE = /<div class="cy-video-stage-slot"><\/div>/g;

// Combined single-pass matcher: an input slot (group 1 = id) OR the video-stage
// slot (group 1 undefined). One walk keeps the segments in document order across
// both placeholder kinds.
const CONTENT_SLOT_RE = new RegExp(`${INPUT_SLOT_RE.source}|${VIDEO_STAGE_SLOT_RE.source}`, 'g');

/** Cheap presence check — the fast-path gate (no split when there are no slots). */
export function hasInputSlots(html: string): boolean {
  return html.includes('cy-input-slot');
}

/** Cheap presence check for the video-stage placement marker. */
export function hasVideoStageSlot(html: string): boolean {
  return html.includes('cy-video-stage-slot');
}

/** True when the content carries ANY slot (input or video-stage) — the split gate. */
export function hasContentSlots(html: string): boolean {
  return hasInputSlots(html) || hasVideoStageSlot(html);
}

/**
 * Split sanitized HTML into ordered html / input segments on the exact input-slot
 * placeholders. No placeholder → a single html segment (the fast path).
 */
export function splitInputSlots(html: string): ContentSegment[] {
  if (!hasInputSlots(html)) return [{ kind: 'html', html }];
  const out: ContentSegment[] = [];
  let last = 0;
  INPUT_SLOT_RE.lastIndex = 0;
  for (let m = INPUT_SLOT_RE.exec(html); m; m = INPUT_SLOT_RE.exec(html)) {
    if (m.index > last) out.push({ kind: 'html', html: html.slice(last, m.index) });
    out.push({ kind: 'input', id: m[1] });
    last = m.index + m[0].length;
  }
  if (last < html.length) out.push({ kind: 'html', html: html.slice(last) });
  return out;
}

/**
 * Split sanitized HTML into ordered html / input / stage segments on BOTH slot
 * placeholders — the superset splitter the render hosts use (player + preview).
 * No placeholder → a single html segment (byte-identical fast path).
 *
 * FIRST-MARKER-WINS for the video stage: a scene has exactly one stage, so only
 * the FIRST `cy-video-stage-slot` becomes a `stage` mount point; any later
 * duplicate is dropped (rendered as nothing) so the player never double-mounts.
 */
export function splitContentSlots(html: string): ContentSegment[] {
  if (!hasContentSlots(html)) return [{ kind: 'html', html }];
  const out: ContentSegment[] = [];
  let last = 0;
  let stageEmitted = false;
  CONTENT_SLOT_RE.lastIndex = 0;
  for (let m = CONTENT_SLOT_RE.exec(html); m; m = CONTENT_SLOT_RE.exec(html)) {
    if (m.index > last) out.push({ kind: 'html', html: html.slice(last, m.index) });
    if (m[1] !== undefined) {
      out.push({ kind: 'input', id: m[1] });
    } else if (!stageEmitted) {
      out.push({ kind: 'stage' });
      stageEmitted = true;
    }
    last = m.index + m[0].length;
  }
  if (last < html.length) out.push({ kind: 'html', html: html.slice(last) });
  return out;
}
