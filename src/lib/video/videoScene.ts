/**
 * Video scene model — the interactive-video Mode's data layer (v1).
 * Design intent: mockups/2026-06-13-video-authoring.html — "Place a region, set
 * when it's live, wire it" — grounded in dd-2026-07-07-video-mode-grounding.
 *
 * MODEL: a hotspot IS an `area` Output. Its normalized geometry + live window
 * live in `output.presentations.video.v1`; routing/guards/effects stay on the edge
 * exactly like every other choice — so gating, playLog recording, undo, and the
 * Paths lens all apply to hotspots with zero new machinery. The video itself is
 * `node.data.video` ({ src }). If media or geometry cannot project, the Output
 * degrades to an ordinary choice button (fail-safe).
 *
 * TRUST BOUNDARY (imported/P2P scenarios are untrusted):
 *  - `coerceVideoSrc` allowlists https:// (and root-relative paths) AND the
 *    content-addressed `asset:sha256-…` ref (a LOCAL upload) — no
 *    javascript:/data:/blob:. The player CONSENT-GATES only the REMOTE load (the
 *    img auto-fetch exfil posture: a shared scenario must not ping an attacker's
 *    server just by being opened). A local `asset:` ref plays from IndexedDB
 *    with NO remote fetch, so it needs no consent gate; resolution + the object
 *    URL lifecycle live in ./videoSource (resolveVideoSrc).
 *  - `coerceRegion` validates every number (percent clamped 0–100, sane
 *    live-window); anything malformed → null → that output simply renders as a
 *    normal button below the video. Fail-closed to the boring path.
 */
import type {
  Output,
  ScenarioNode,
  VideoRegionV1,
  VideoWatchRequirementV1,
} from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { parseAssetRef } from '@/lib/assets/assetRef';
import { projectsOnSpatialStage } from '@/lib/spatial/spatialProjection';
import {
  beginSpatialDrag,
  coerceSpatialGeometry,
  extendSpatialDrag,
  finishSpatialDrag,
  type SpatialDragGesture,
} from '@/lib/spatial/spatialGeometry';
import {
  isWatchRequirement,
  watchRequirementPresence,
  WATCH_END_TOLERANCE_S,
  type WatchRequirementPresence,
} from './watchCoverage';

/** Canonical Scenario 3 Video presentation: normalized geometry plus its live window. */
export type VideoRegion = VideoRegionV1;

export const MIN_VIDEO_REGION_SIZE = 0.02;

export interface VideoSceneConfig {
  /** https URL or root-relative path (see coerceVideoSrc). */
  src: string;
  poster?: string;
  /** Seek here (seconds, ≥0) on first ready — provider-agnostic start-at. */
  startAt?: number;
  /**
   * Stop here (seconds, > startAt) — the other edge of the Scene's trim window.
   * Provider-agnostic and non-destructive: the source file is never cut, the
   * Scene simply stops playing at this point. Absent ⇒ play to the end of the
   * file (the pre-trim behaviour, unchanged).
   */
  endAt?: number;
  /**
   * Optional whole-video playback requirement. Present ⇒ this Scene's forward
   * paths and automatic completion stay refused until the trim window has
   * actually been played. Read fail-closed: a malformed value is treated as a
   * PRESENT but INVALID requirement by the caller, never deleted into
   * permissive behaviour.
   */
  requireWatch?: VideoWatchRequirementV1;
}

/**
 * PROVIDER SNIFFING (video-sources v2.5) — recognise a YouTube URL and pull its
 * canonical 11-char video id, fail-closed. Accepts the four public shapes:
 *   - `youtube.com/watch?v=ID`, `youtu.be/ID`
 *   - `youtube.com/shorts/ID`, `youtube(-nocookie).com/embed/ID`
 * The host is matched by EXACT equality or a true dotted subdomain suffix
 * (`.youtube.com`) so lookalikes like `evilyoutube.com` / `youtube.com.evil.com`
 * are rejected; the scheme must be https; the id must match the strict charset
 * `[A-Za-z0-9_-]{11}` in full. Anything off-pattern → null (the caller keeps
 * treating the string as an ordinary URL / rejects it). No network here — pure
 * string work, so the consent gate still fronts every YouTube fetch downstream.
 */
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function isYouTubeHost(host: string): boolean {
  return (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  );
}

export function parseYouTubeUrl(raw: unknown): { videoId: string } | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s.length === 0 || s.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null; // no javascript:/data:/http:
  const host = u.hostname.toLowerCase();

  // youtu.be/<id> — the short-link host carries the id as the first path segment.
  if (host === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0] ?? '';
    return YT_ID.test(id) ? { videoId: id } : null;
  }
  if (!isYouTubeHost(host)) return null;

  // watch?v=<id>
  if (u.pathname === '/watch') {
    const id = u.searchParams.get('v') ?? '';
    return YT_ID.test(id) ? { videoId: id } : null;
  }
  // /shorts/<id>, /embed/<id>, /v/<id>
  const m = u.pathname.match(/^\/(?:shorts|embed|v)\/([^/?#]+)/);
  if (m && YT_ID.test(m[1])) return { videoId: m[1] };
  return null;
}

/** The privacy-mode embed URL for the IFrame API (nocookie host, JS API on). */
export function youTubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${videoId}?enablejsapi=1&playsinline=1`;
}

/**
 * Allowlist a video source. Accepts, else null (fail-closed):
 *   - a content-addressed `asset:sha256-…` ref (a LOCAL upload, resolved at
 *     playback through the asset store — no network, no consent gate);
 *   - a YouTube URL (watch / youtu.be / shorts / embed — see parseYouTubeUrl);
 *     stored RAW (the user's exact URL) so a `.cynario` export stays portable and
 *     the id survives round-trips;
 *   - an `https://` URL;
 *   - a root-relative path (`/media/…`, same-origin).
 * Everything else — `http:`, `javascript:`, `data:`, `blob:`, `//host`,
 * protocol-relative, other schemes — is rejected. The `asset:` check runs first
 * on the trimmed string so a valid ref survives verbatim (it IS canonical).
 */
function hasUrlControlChars(value: string): boolean {
  return [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code <= 31 || code === 127;
  });
}

export function coerceVideoSrc(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (s.length === 0 || s.length > 2048) return null;
  if (parseAssetRef(s)) return s; // canonical local asset ref — resolved later
  if (parseYouTubeUrl(s)) return s; // YouTube URL — kept RAW for portability
  if (s.startsWith('/') && !s.startsWith('//') && !s.includes('\\') && !hasUrlControlChars(s))
    return s; // same-origin asset
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Validate a Scenario 3 Video presentation. Invalid geometry degrades the Output
 * to its ordinary control; reveal remains paint-only and never changes gate logic.
 */
export function coerceRegion(raw: unknown): VideoRegion | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (
    !Object.keys(r).every((key) =>
      ['v', 'geometry', 'start', 'end', 'pause', 'color', 'reveal', 'showLabel'].includes(key)
    ) ||
    r.v !== 1
  ) {
    return null;
  }
  const geometry = coerceSpatialGeometry(r.geometry, MIN_VIDEO_REGION_SIZE);
  const start = typeof r.start === 'number' && Number.isFinite(r.start) ? r.start : null;
  if (!geometry || start === null || start < 0) return null;

  let end: number | null = null;
  if (r.end !== null && r.end !== undefined) {
    end = typeof r.end === 'number' && Number.isFinite(r.end) && r.end > start ? r.end : null;
  }

  return {
    v: 1,
    geometry,
    start,
    end,
    ...(typeof r.pause === 'boolean' ? { pause: r.pause } : {}),
    ...(isPaletteIndex(r.color) ? { color: r.color } : {}),
    ...(r.reveal === 'always' || r.reveal === 'hover' || r.reveal === 'hidden'
      ? { reveal: r.reveal }
      : {}),
    ...(typeof r.showLabel === 'boolean' ? { showLabel: r.showLabel } : {}),
  };
}

/** Read the node's video config through the src allowlist. Invalid → null. */
export function videoConfigFor(node: ScenarioNode | null | undefined): VideoSceneConfig | null {
  const raw = node?.data.video;
  if (!raw) return null;
  const src = coerceVideoSrc(raw.src);
  if (!src) return null;
  const poster =
    typeof raw.poster === 'string' ? (coerceVideoSrc(raw.poster) ?? undefined) : undefined;
  // start-at: a finite number ≥ 0, else dropped (fail-closed — a bad value must
  // never seek to NaN/negative; the video just starts at 0).
  const startAt =
    typeof raw.startAt === 'number' && Number.isFinite(raw.startAt) && raw.startAt >= 0
      ? raw.startAt
      : undefined;
  // end-at: same fail-closed guard, plus it must sit AFTER the start — an end at
  // or before the start would leave the Scene no playable window at all, so a
  // crossed pair drops the end (play to the file end) rather than yielding an
  // empty Scene. Absent/invalid ⇒ undefined ⇒ pre-trim behaviour.
  const endAt =
    typeof raw.endAt === 'number' &&
    Number.isFinite(raw.endAt) &&
    raw.endAt > 0 &&
    raw.endAt > (startAt ?? 0)
      ? raw.endAt
      : undefined;
  // require-watch: carried through ONLY when it validates. A malformed value is
  // deliberately NOT normalized away here — `watchRequirementPresence` reports
  // it as present-but-invalid so the gate can fail closed. Dropping it to
  // `undefined` would silently unlock the Scene, which is the exact failure the
  // gate exists to prevent.
  const requireWatch = isWatchRequirement(raw.requireWatch)
    ? ({ v: 1 } as VideoWatchRequirementV1)
    : undefined;
  return { src, poster, startAt, endAt, requireWatch };
}

/**
 * Does this Scene actually render a video?
 *
 * Mirrors the render-pipeline selector (`pipelineForNode(node).body === 'video'`)
 * without importing it: that registry reaches back into this module through
 * `scene-editor/shared.ts`, so a direct import would be a cycle. The two rules
 * are the registry's own — a persisted Mode names its pipeline, and a legacy node
 * with no Mode is a video Scene exactly when it carries a usable video config
 * (which is what `inferMode` checks).
 */
export function isVideoModeScene(node: ScenarioNode | null | undefined): boolean {
  if (!node) return false;
  const mode = node.data.sceneMode;
  if (typeof mode === 'string' && mode.length > 0) return mode === 'video';
  return videoConfigFor(node) !== null;
}

/**
 * Does this Scene carry a requirement, and does it validate?
 *
 * The requirement is a property of the VIDEO, so it only exists where a video is
 * rendered. Outside video Mode there is nothing on screen to watch, and a gate
 * with nothing to satisfy it is a dead end the learner cannot escape and the
 * author cannot see (the gate control lives in the video-Mode rail). The field is
 * NOT deleted — switching the Mode back to video re-arms it, exactly like the
 * trim window and the regions — it simply does not gate a Scene that shows no
 * video.
 */
export function watchRequirementFor(
  node: ScenarioNode | null | undefined
): WatchRequirementPresence {
  if (!isVideoModeScene(node)) return 'absent';
  return watchRequirementPresence(node?.data.video?.requireWatch);
}

/**
 * The Scene's effective TRIM WINDOW in absolute file seconds — the one place the
 * window is derived, so the stage, the track, the runtime stop and the dead-end
 * check can never disagree about where a Scene begins and ends.
 *
 * `duration` may be 0/unknown before the provider reports a length; the end then
 * stays `null` ("run on") rather than collapsing the window to nothing.
 */
export interface SceneWindow {
  /** Absolute seconds the Scene starts playing (0 when untrimmed). */
  start: number;
  /** Absolute seconds the Scene stops, or null to run to the end of the file. */
  end: number | null;
}

export function sceneWindow(
  config: VideoSceneConfig | null | undefined,
  duration: number
): SceneWindow {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const start = clampStartAt(config?.startAt ?? 0, dur);
  const raw = config?.endAt;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= start) return { start, end: null };
  return { start, end: dur ? Math.min(raw, dur) : raw };
}

/** outputId → validated region, for this node's `area` outputs. */
export function regionsFor(node: ScenarioNode | null | undefined): Map<string, VideoRegion> {
  const out = new Map<string, VideoRegion>();
  if (!node) return out;
  for (const o of getNodeOutputs(node)) {
    if ((o.type ?? 'button') !== 'area') continue;
    const region = coerceRegion(o.presentations?.video);
    if (region) out.set(o.id, region);
  }
  return out;
}

/** Is the region's live window open at playback time `t` (seconds)? */
export function isRegionLive(r: VideoRegion, t: number): boolean {
  return t >= r.start && (r.end === null || t <= r.end);
}

/** Build the canonical presentation patch for a region (single write shape, one place). */
export function regionPresentations(region: VideoRegion, existing?: Output['presentations']) {
  return { ...(existing ?? {}), video: region };
}

/**
 * REGION COLORS (video-polish sprint 1 — foundation). Each region gets a
 * STABLE, distinct colour so it reads as the same object across every surface:
 * the stage border/fill, the when-live strip swatch, and — in sprint 2 — the
 * Paths-lens swatch and the timeline bars. The palette is a fixed set of
 * token-friendly hues (explicit hex so it's usable inline in a `style=` and in
 * the Paths lens without a Tailwind class round-trip); pick deterministically by
 * index so the Nth region on a node always maps to the same hue.
 *
 * NOTE: the colour is a pure presentation concern derived from ORDER — it is
 * NOT persisted on the region, so it never widens the trust surface or the
 * `.cynario` schema. Callers pass the region's index within the node's region
 * list (see regionsFor's insertion order).
 */
export const REGION_COLORS: readonly string[] = [
  '#3b82f6', // blue
  '#f59e0b', // amber
  '#10b981', // emerald
  '#ec4899', // pink
  '#8b5cf6', // violet
  '#ef4444', // red
  '#14b8a6', // teal
  '#eab308', // yellow
];

/** Is `v` a usable palette index (integer, in [0, len))? Fail-closed guard for a
 *  stored `region.color` — anything off-range means "no stored colour, use hash". */
export function isPaletteIndex(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < REGION_COLORS.length;
}

/**
 * Deterministic colour for a region. Given the region's index (its position in
 * the node's region list), returns a stable palette hue, wrapping by modulo so
 * any count is covered. A non-finite/negative index folds to 0 (fail-safe).
 */
export function regionColor(index: number): string {
  if (!Number.isFinite(index) || index < 0) return REGION_COLORS[0];
  return REGION_COLORS[Math.floor(index) % REGION_COLORS.length];
}

/** djb2 string hash → palette slot. The FALLBACK selector when a region carries
 *  no stored colour index (see colorForRegion). Same id → same slot, always. */
function hashIndex(outputId: string): number {
  let hash = 5381;
  for (let i = 0; i < outputId.length; i++) hash = (hash * 33) ^ outputId.charCodeAt(i);
  return Math.abs(hash) % REGION_COLORS.length;
}

/**
 * Stable FALLBACK colour keyed by OUTPUT ID (djb2 hash → slot). Kept as the
 * fallback ONLY: a region with a stored `color` index uses that (collision-aware,
 * assigned at create time); a region WITHOUT one folds its id into a slot here so
 * legacy/imported regions still get a stable hue. The hash collides easily across
 * a handful of ids (the "two regions, same colour" bug), which is exactly why new
 * regions persist a least-used index — see leastUsedColorIndex / colorForRegion.
 */
export function regionColorForId(outputId: string): string {
  return REGION_COLORS[hashIndex(outputId)];
}

/**
 * The palette INDEX a region should display: its stored `color` if valid, else
 * the id-hash slot. One resolver so every surface (stage, timeline, Paths lens,
 * Regions lens) agrees on the hue for a given output.
 */
export function colorIndexFor(outputId: string, storedColor: number | undefined): number {
  return isPaletteIndex(storedColor) ? storedColor : hashIndex(outputId);
}

/**
 * THE cross-surface colour resolver: hex hue for an `area` output. Reads the
 * stored `presentations.video.color` (validated) and falls back to the id hash. Every
 * surface calls this so a region reads as the same object everywhere.
 */
export function colorForRegion(output: Pick<Output, 'id' | 'presentations'>): string {
  const region = coerceRegion(output.presentations?.video);
  return REGION_COLORS[colorIndexFor(output.id, region?.color)];
}

/**
 * COLLISION-AWARE colour pick for a NEW region (bug: hash collides → two regions,
 * same hue). Given the node's CURRENT regions (each with its resolved display
 * index — stored or hash), return the LEAST-USED palette slot; lowest index breaks
 * ties. Persisting this index at create time keeps hues distinct until every slot
 * is taken (then it wraps by usage, still spreading evenly).
 */
export function leastUsedColorIndex(current: readonly { id: string; color?: number }[]): number {
  const counts = new Array<number>(REGION_COLORS.length).fill(0);
  for (const c of current) counts[colorIndexFor(c.id, c.color)]++;
  let best = 0;
  for (let i = 1; i < counts.length; i++) if (counts[i] < counts[best]) best = i;
  return best;
}

/**
 * TIMELINE LAYOUT (video-polish sprint 2 — the region browser). Lay the regions
 * out as horizontal bars on a duration-scaled track, STACKING overlapping ones
 * onto separate rows so no two bars on the same row ever collide. A region's bar
 * spans its live window; an open-ended window (`end: null`) runs to `duration`.
 *
 * Pure + deterministic (sorted by start, then end) so the stacking is testable
 * without a DOM. Greedy interval colouring: walk regions left-to-right, drop each
 * onto the FIRST row whose previous bar has already ended by this bar's start,
 * else open a new row. `rows` is always ≥1 so the track reserves height even when
 * empty. Bars carry the clamped [start,end] (0…duration) the caller renders from.
 */
export interface TimelineBar {
  id: string;
  /** Clamped live-window start (seconds, ≥0). */
  start: number;
  /** Clamped live-window end (seconds, ≤duration; open windows run to duration). */
  end: number;
  /** Stack row this bar sits on (0-based; overlaps push to a fresh row). */
  row: number;
}

export function layoutTimeline(
  regions: readonly { id: string; region: VideoRegion }[],
  duration: number,
  /**
   * The Scene's trim end, when it has one. An OPEN window (`end: null`) means
   * "the rest of this Scene" — and once a Scene can be trimmed, that is the trim
   * end, not the end of the file (dd-2026-08-16). Omitted ⇒ runs to `duration`,
   * the pre-trim behaviour.
   */
  sceneEnd: number | null = null
): { bars: TimelineBar[]; rows: number } {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const openEnd =
    typeof sceneEnd === 'number' && Number.isFinite(sceneEnd) && sceneEnd > 0
      ? dur
        ? Math.min(sceneEnd, dur)
        : sceneEnd
      : dur;
  const items = regions
    .map(({ id, region }) => {
      const start = Math.max(0, Math.min(region.start, dur || region.start));
      const rawEnd = region.end ?? openEnd;
      // Guarantee a non-zero span so a bar is always visible/clickable.
      const end = Math.max(start, dur ? Math.min(rawEnd, dur) : rawEnd);
      return { id, start, end };
    })
    // Sort by start, then end, then ID — a FULLY DETERMINISTIC order independent
    // of selection, drag, or input order, so a region keeps its row no matter what
    // the author clicks (the "selecting a bar reordered the rows" bug). Row
    // assignment below is a pure function of these windows.
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const rowEnds: number[] = [];
  const bars: TimelineBar[] = items.map((it) => {
    let row = rowEnds.findIndex((e) => e <= it.start);
    if (row === -1) {
      row = rowEnds.length;
      rowEnds.push(it.end);
    } else {
      rowEnds[row] = it.end;
    }
    return { ...it, row };
  });

  // NO DRAG-LIFT ROW REASSIGNMENT (fix): the row a bar sits on is a pure function
  // of the region windows and NEVER of which bar is selected/dragged. An earlier
  // version floated the dragged bar onto a fresh lane below the stack — but that
  // made a bar visibly JUMP to a new row the instant the author grabbed it to edit
  // it (owner repro). The selected/dragged bar now floats purely VISUALLY in the
  // view (z-index), leaving every row assignment — its own and its neighbours' —
  // untouched. Overlap during a drag is handled by paint order, not by reflow.
  return { bars, rows: Math.max(1, rowEnds.length) };
}

/**
 * TIMELINE LANE GEOMETRY (video-polish sprint 3.1 — honest lane height). Every
 * lane is a UNIFORM height sized for the FAT (selected) bar plus a gap, so
 * selecting a bar never changes the track/row geometry: the fat bar grows in
 * place, vertically CENTERED in its lane, and can never overflow into — or paint
 * over — a neighbouring lane (the "selected bar covers the bar below" bug). The
 * empty band above/below each bar is the click-to-seek target (the owner's "free
 * space to click"). Because thin↔fat share a lane centre, the swap is a pure
 * in-place grow with no vertical jump. Constants live here (not in the view) so
 * the row-layout tests can pin the geometry.
 */
export const TIMELINE_BAR_FAT_H = 24; // selected bar height (thumb-grabbable edges)
export const TIMELINE_BAR_THIN_H = 12; // unselected bar height
export const TIMELINE_LANE_GAP = 6; // free band between lanes (and above/below)
export const TIMELINE_LANE_H = TIMELINE_BAR_FAT_H + TIMELINE_LANE_GAP; // per-row pitch
export const TIMELINE_TRACK_PAD = 3; // track top/bottom padding

/**
 * Track pixel height for a laid-out timeline — a PURE function of the row count
 * (never of selection), so the track never resizes when a bar is selected.
 */
export function timelineTrackHeight(rows: number): number {
  const r = Number.isFinite(rows) && rows > 0 ? Math.floor(rows) : 1;
  return r * TIMELINE_LANE_H + 2 * TIMELINE_TRACK_PAD;
}

/**
 * Top (px) of a bar of height `barH` in row `row`, centered in its uniform lane.
 * Thin and fat bars share a lane centre, so selecting one grows it in place.
 */
export function timelineBarTop(row: number, barH: number): number {
  const r = Number.isFinite(row) && row >= 0 ? Math.floor(row) : 0;
  return TIMELINE_TRACK_PAD + r * TIMELINE_LANE_H + (TIMELINE_LANE_H - barH) / 2;
}

/**
 * TIMELINE INTERACTION PRIORITY (owner, 2026-08-17 — "some clever ways of
 * handling those issues").
 *
 * The track accumulated draggable furniture one feature at a time — region bars,
 * then a start-at marker, then trim grips — and each addition silently competed
 * with what was already there. Twice in one day that produced the same class of
 * bug: a new control painted over an old one and the old one became ungrabbable.
 * Case-by-case z-index nudges do not converge, so this is the rule.
 *
 * THE INVARIANT — no interactive object may be fully occluded. Everything below
 * is a mechanism for keeping it true.
 *
 * 1. SELECTION CONFERS PRIORITY. A selected object paints and hit-tests above
 *    unselected ones and above Scene-level furniture, because selecting IS the
 *    author naming what they are working on. Deselecting restores the default.
 * 2. YIELDING IS VISIBLE. An object that steps back dims, so a drag that does
 *    not take is explained rather than mysterious.
 * 3. TRANSIENT NEVER SHARES PIXELS WITH SAVED. Scrubbing lives on its own strip
 *    above the track; nothing that merely seeks overlaps anything that persists.
 * 4. INERT MARKS TAKE NO POINTER EVENTS. Playhead, stop marks, hatching and the
 *    trim guide lines are information, not controls.
 * 5. GEOMETRY MUST LEAVE AN ESCAPE BAND. A full-height grip under a full-width
 *    selected bar still has to be reachable somewhere, which is what
 *    `trimGripExposure` guarantees — see below.
 *
 * Default paint order, low to high: hatching → unselected bars → trim grips →
 * inert marks → the selected bar.
 */

/** Smallest band (px) of a full-height trim grip that must stay reachable. */
export const MIN_GRIP_EXPOSURE = 4;

/**
 * How much of a full-height trim grip a bar in `row` leaves exposed, above and
 * below it. A selected bar outranks the grips (rule 1), so if a bar could span
 * the track's whole height the grips would be unreachable for as long as
 * anything was selected. Lane geometry is what prevents that, and this makes the
 * dependency explicit: change the lane maths and the guarding test fails rather
 * than the grip quietly becoming ungrabbable.
 */
export function trimGripExposure(
  rows: number,
  row: number,
  barH: number = TIMELINE_BAR_FAT_H
): { above: number; below: number } {
  const top = timelineBarTop(row, barH);
  const height = timelineTrackHeight(rows);
  return { above: Math.max(0, top), below: Math.max(0, height - (top + barH)) };
}

/** Does the lane geometry keep every trim grip reachable in every row? */
export function gripsStayReachable(rows: number, barH: number = TIMELINE_BAR_FAT_H): boolean {
  const r = Number.isFinite(rows) && rows > 0 ? Math.floor(rows) : 1;
  for (let i = 0; i < r; i += 1) {
    const { above, below } = trimGripExposure(r, i, barH);
    if (Math.max(above, below) < MIN_GRIP_EXPOSURE) return false;
  }
  return true;
}

/**
 * Fallback timeline DURATION until the player reports its own (sprint 2). Before
 * `<video>` metadata / YouTube `getDuration()` lands, scale the track to the
 * furthest region window plus a small tail so every bar is visible and the author
 * can still place/scrub. A closed window uses its `end`; an open one uses `start`.
 * No regions yet → a sane default so the empty track has a scale.
 */
export function fallbackDuration(regions: readonly { region: VideoRegion }[]): number {
  let max = 0;
  for (const { region } of regions) {
    max = Math.max(max, region.end ?? region.start);
  }
  return max > 0 ? max + 30 : 60;
}

/**
 * TIMELINE DRAG MATH (video-polish sprint 3 — draggable bars). Pure px↔seconds
 * mapping + window mutation, exported so the drag interaction in VideoScene stays
 * a thin view over tested arithmetic. Every helper CLAMPS to a valid window — the
 * strip's validation rules stay authoritative, but these never PRODUCE an invalid
 * one (end > start by at least MIN_WINDOW; both edges inside [0, duration]).
 *
 * Drag writes are throttled to pointerup by the caller (a local visual copy during
 * the drag, one `updateRegion` on release — the player-remount lesson), so these
 * are called per pointermove on a stable origin snapshot, not on persisted state.
 */
export const MIN_WINDOW = 0.5; // seconds — the smallest a dragged window may become

const clampN = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Map an absolute pointer X (client coords) to a time on a duration-scaled track.
 * Fail-safe: a zero-width track or non-positive duration → 0. Result clamped to
 * [0, duration] so a pointer dragged past either end pins to the bound.
 */
export function xToSeconds(
  clientX: number,
  trackLeft: number,
  trackWidth: number,
  duration: number
): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(trackLeft)) return 0;
  if (!(trackWidth > 0) || !(duration > 0)) return 0;
  return clampN(((clientX - trackLeft) / trackWidth) * duration, 0, duration);
}

/**
 * MOVE the whole window by `deltaSeconds` (drag the bar BODY): start and end shift
 * together, clamped so neither edge leaves [0, duration] (the span is preserved —
 * the delta is clamped, not the edges independently). An open window (`end: null`)
 * keeps its null end and ONLY the start moves (clamped to [0, duration]).
 */
export function moveWindow(
  region: VideoRegion,
  deltaSeconds: number,
  duration: number
): VideoRegion {
  if (!Number.isFinite(deltaSeconds)) return region; // never emit NaN on a bad px→s
  const dur = duration > 0 ? duration : 0;
  if (region.end === null) {
    const start =
      dur > 0
        ? clampN(region.start + deltaSeconds, 0, dur)
        : Math.max(0, region.start + deltaSeconds);
    return { ...region, start };
  }
  const span = region.end - region.start;
  let d = deltaSeconds;
  d = Math.max(d, -region.start); // start + d ≥ 0
  if (dur > 0) d = Math.min(d, dur - region.end); // end + d ≤ duration
  const start = region.start + d;
  return { ...region, start, end: start + span };
}

/**
 * Drag the START (in) edge to an absolute time, independent of the end. Clamped to
 * [0, end − MIN_WINDOW] so it can never cross (or touch) the end; for an open
 * window it clamps to [0, duration − MIN_WINDOW] (keeping the bar visible).
 */
export function resizeStart(
  region: VideoRegion,
  newStart: number,
  duration: number,
  minWindow: number = MIN_WINDOW
): VideoRegion {
  if (!Number.isFinite(newStart)) return region; // never emit NaN on a bad px→s
  const dur = duration > 0 ? duration : 0;
  const cap = region.end === null ? (dur > 0 ? dur - minWindow : Infinity) : region.end - minWindow;
  const start = clampN(newStart, 0, Math.max(0, cap));
  return { ...region, start };
}

/**
 * Drag the END (out) edge to an absolute time, independent of the start. Clamped to
 * [start + MIN_WINDOW, duration] so it can never cross (or touch) the start. An
 * open window (`end: null`) becomes CONCRETE at the dragged time (grabbing the
 * right edge sets an explicit out-point).
 */
export function resizeEnd(
  region: VideoRegion,
  newEnd: number,
  duration: number,
  minWindow: number = MIN_WINDOW
): VideoRegion {
  if (!Number.isFinite(newEnd)) return region; // never emit NaN on a bad px→s
  const dur = duration > 0 ? duration : region.start + minWindow;
  const end = clampN(newEnd, region.start + minWindow, dur);
  return { ...region, end };
}

/**
 * START-AT drag clamp (video-stage sweep — the timeline start-at marker). Map a
 * dragged marker time onto a valid provider-agnostic start-at: a FINITE second in
 * [0, duration] (or [0, ∞) before the player reports a length). NaN/±Infinity →
 * 0 so a bad px→s never persists a NaN/negative seek (fail-closed, mirrors
 * videoConfigFor's read guard). The marker's px→s already runs through xToSeconds
 * (itself clamped); this is the belt-and-braces gate on the value we persist.
 */
export function roundVideoTime(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.round(seconds * 10) / 10;
}

/**
 * Quantize a newly-created region's start without ever moving it ahead of the
 * paused authoring playhead. Nearest-tenth rounding can turn 1.25s into 1.3s;
 * the fresh region then is not live at 1.25s and its edit control cannot render
 * until playback advances. Timeline edits still use roundVideoTime — only the
 * capture-of-"now" boundary needs to floor to the current tenth.
 */
export function createdRegionStartTime(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.floor(seconds * 10) / 10;
}

export function clampStartAt(seconds: number, duration: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const hi = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.min(seconds, hi);
}

/**
 * END-AT drag clamp — the sibling of clampStartAt for the other trim edge. The
 * end is pinned into `[startAt + MIN_WINDOW, duration]` so a dragged END can
 * never cross (or touch) the START and collapse the Scene to nothing, mirroring
 * how a region's own edge drags are clamped. NaN/±Infinity fail closed to the
 * smallest legal window rather than persisting a bad seek boundary.
 */
export function clampEndAt(seconds: number, duration: number, startAt: number): number {
  const lo = (Number.isFinite(startAt) && startAt > 0 ? startAt : 0) + MIN_WINDOW;
  const hi = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  // NaN is the only truly unorderable input — it fails closed to the smallest
  // legal window. ±Infinity flows through the clamp and pins to an edge, which
  // is what clampStartAt does with it too (drag as far as you like, land inside).
  if (Number.isNaN(seconds)) return Math.min(lo, hi);
  return Math.min(Math.max(seconds, lo), hi);
}

/**
 * KEYBOARD CONTRACT for the timeline sliders (region bar + trim handles).
 * ArrowRight/ArrowUp increase and ArrowLeft/ArrowDown decrease by 0.1s (1s
 * with Shift), per the ARIA slider pattern; Home/End jump to the slider's
 * bounds. Pure: the component applies the result through the same
 * clamp + commit path a pointer drag uses. Any other key → null (not handled).
 */
export const TIMELINE_KEY_STEP = 0.1;
export const TIMELINE_KEY_STEP_LARGE = 1;
export type TimelineKeyIntent =
  | { kind: 'step'; delta: number }
  | { kind: 'bound'; to: 'min' | 'max' };

export function timelineKeyIntent(key: string, shiftKey: boolean): TimelineKeyIntent | null {
  const step = shiftKey ? TIMELINE_KEY_STEP_LARGE : TIMELINE_KEY_STEP;
  if (key === 'ArrowLeft' || key === 'ArrowDown') return { kind: 'step', delta: -step };
  if (key === 'ArrowRight' || key === 'ArrowUp') return { kind: 'step', delta: step };
  if (key === 'Home') return { kind: 'bound', to: 'min' };
  if (key === 'End') return { kind: 'bound', to: 'max' };
  return null;
}

/**
 * DEAD-END CHECK (owner, 2026-08-16 — "just stops, and warn on dead ends").
 * Reaching the Scene end STOPS playback; whatever is live stays on screen and
 * the reader picks. So a Scene dead-ends when playback would halt at the end
 * with NOTHING live — the reader is stuck with no way onward.
 *
 * Two things this deliberately does NOT do:
 *   • it does not care whether a region carries `pause` — EVERY region routes,
 *     so any live region is a way onward;
 *   • it does not treat an open window (`end: null`) as a dead end — an open
 *     window now runs to the TRIM end, so it is always live there.
 *
 * A Scene with no end (`window.end === null`) plays to the end of the file and
 * is out of scope for this check — it is the pre-trim behaviour, unchanged.
 */
export function hasWayOnward(regions: readonly VideoRegion[], window: SceneWindow): boolean {
  if (window.end === null) return true;
  return regions.some((r) => isRegionLive(r, window.end as number) && r.start >= window.start);
}

/** Regions whose live window falls WHOLLY outside the trim — unreachable. */
export function strandedByTrim(
  regions: readonly { id: string; region: VideoRegion }[],
  window: SceneWindow
): string[] {
  const end = window.end;
  if (end === null) return [];
  return regions
    .filter(
      ({ region }) => region.start >= end || (region.end !== null && region.end <= window.start)
    )
    .map(({ id }) => id);
}

/**
 * SCRUB-FLASH GUARD (video-stage sweep). The edit stage shows only LIVE regions
 * while playback runs and ALL regions when the author DELIBERATELY pauses — but a
 * scrub bounces playback through a transient pause/buffer, which would flash every
 * region in for a frame. This pure classifier folds the transient states into
 * "active" so they keep the playing (live-only, dimmed) look: HTML5 `seeking`
 * (between seeking/seeked) and YouTube BUFFERING (player state 3) both count as
 * active alongside true playing. The caller additionally defers the active→idle
 * flip by PAUSE_GRACE_MS so an ultra-brief pause never reaches show-all at all.
 */
export function isPlaybackActive(s: {
  playing?: boolean;
  seeking?: boolean;
  buffering?: boolean;
}): boolean {
  return !!(s.playing || s.seeking || s.buffering);
}

/** Grace (ms) before a paused stage flips to show-all — long enough to swallow a
 *  scrub's transient pause, short enough to feel instant on a deliberate pause. */
export const PAUSE_GRACE_MS = 300;

/** Shared normalized rectangle/lasso gesture used by Image and Video authoring. */
export type DrawGesture = SpatialDragGesture;

export function beginDraw(tool: 'rect' | 'lasso', point: { x: number; y: number }): DrawGesture {
  return beginSpatialDrag(tool, point);
}

export function extendDraw(
  gesture: DrawGesture,
  point: { x: number; y: number },
  lassoMinimumDistance = 0.0075
): DrawGesture {
  return extendSpatialDrag(gesture, point, lassoMinimumDistance);
}

export function finishDraw(gesture: DrawGesture, currentTime: number): VideoRegion | null {
  const geometry = finishSpatialDrag(gesture, MIN_VIDEO_REGION_SIZE);
  if (!geometry) return null;
  return {
    v: 1,
    geometry,
    start: createdRegionStartTime(currentTime),
    end: null,
    pause: false,
  };
}

/**
 * FAIL-SAFE DEGRADATION: a region-carrying `area` output renders as an on-video
 * hotspot ONLY when the stage actually has a playable video. If the video can't
 * render — no valid src, or a local `asset:` blob that's missing on this device
 * (an imported scenario without its bytes) — the region MUST fall back to an
 * ordinary choice button, or the author's wiring becomes a dead end. Callers key
 * both the button-strip suppression AND the hotspot list on this, so the two
 * stay mutually exclusive: playable → hotspot (button suppressed); not playable
 * → button (no hotspot). (v1 keyed suppression on video-mode alone, which hid
 * the choice even when the video was gone — the bug this fixes.)
 */
export function regionRendersAsHotspot(hasPlayableVideo: boolean, hasRegion: boolean): boolean {
  return projectsOnSpatialStage(true, hasPlayableVideo, hasRegion);
}

/**
 * PLAY-BUTTON STEAL FIX (regions round 3). A region live at t=0 can sit directly
 * over the video's native play control; if its hotspot is interactive from the
 * first frame, the click lands on the region <button> instead of play and the
 * video can NEVER start. RULE: in PLAY mode a hotspot only becomes interactive
 * (pointer-events / click) AFTER playback has FIRST started (`hasStarted` — set
 * on the first HTML5 `play`/timeupdate>0 or first YouTube PLAYING state). Before
 * that it renders VISIBLE but inert + dimmed so the native controls underneath
 * are fully clickable. A 0s pause-region still works: the viewer hits play →
 * hasStarted flips true → the pause fires immediately. Edit/view are unaffected
 * (edit selects via corner tags; view never routes), so they are always "on".
 */
export function hotspotsInteractive(mode: 'play' | 'edit' | 'view', hasStarted: boolean): boolean {
  return mode !== 'play' || hasStarted;
}

/**
 * WATCH-GATE DEADLOCK RISK — an authoring-time WARNING, never a blocking error.
 *
 * A watch gate plus hotspots that all close early is NORMALLY fine: a learner in
 * standard play can switch to the Controls layer, seek back, and take the
 * hotspot, because the gate stays met for the rest of the attempt. Raising a
 * blocking error for that shape would be wrong.
 *
 * It only genuinely deadlocks where replay is unavailable — a participant under
 * presenter control, whose Controls toggle is disabled and whose media is inert.
 * That is a RUNTIME condition the author cannot see here, so this returns a risk
 * and the Lens says who it would strand. Everything else fails to `false`:
 *
 *   • no valid requirement        → the gate is not there to strand anyone;
 *   • any ordinary (non-region) output, including an `area` output whose region
 *     failed to validate and therefore degrades to a plain button → escape hatch;
 *   • no outputs at all           → a terminal Scene; gating completion is the point;
 *   • no regions at all           → nothing to be stranded from;
 *   • an open trim window         → the required end is the end of the file, which
 *     is unknown while authoring, and an open region window runs to it anyway.
 *
 * A region whose window is open (`end === null`) runs to the trim end, so it is
 * live at the satisfaction point and clears the risk on its own.
 */
export function watchGateDeadlockRisk(input: {
  requirement: WatchRequirementPresence;
  outputs: readonly Output[];
  regions: ReadonlyMap<string, VideoRegion>;
  window: SceneWindow;
}): boolean {
  const { requirement, outputs, regions, window } = input;
  if (requirement !== 'valid') return false;
  if (outputs.length === 0 || regions.size === 0) return false;
  if (outputs.some((o) => !regions.has(o.id))) return false;
  if (window.end === null) return false;
  const satisfiedAt = window.end - WATCH_END_TOLERANCE_S;
  return [...regions.values()].every((r) => r.end !== null && r.end < satisfiedAt);
}
