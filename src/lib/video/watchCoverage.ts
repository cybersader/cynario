/**
 * WATCH COVERAGE — whole-video playback evidence for an optional Scene gate.
 *
 * What this is: a record of the timeline intervals a provider ACTUALLY REPORTED
 * as played, clipped to the Scene's authored trim window. What it is not: proof
 * of attention, and not an anti-tamper measure.
 *
 * The evidence rule is deliberately narrow. Native media exposes
 * `HTMLMediaElement.played` — a TimeRanges set the user agent itself maintains,
 * which only ever contains intervals the element has actually played. A seek
 * does not fill the interval it jumped over; it starts a NEW range. Re-reading
 * `played` is therefore a safe, idempotent set union, and no step-size,
 * wall-clock, or playback-rate heuristic is needed or used. A cumulative
 * wall-time budget is NOT used anywhere: small forward seeks spaced apart can
 * sit inside such a budget, and a rate change can accumulate an allowance that
 * was never earned.
 *
 * An embedded provider that does not expose played ranges (YouTube) cannot
 * produce this evidence at all. Rather than substitute a heuristic and describe
 * it as whole-video coverage, the requirement is reported `'unsupported'` for
 * that source and the gate FAILS CLOSED. Authoring surfaces say so and point at
 * an uploaded/direct video.
 *
 * All interior arithmetic is in integer CENTISECONDS so merging and comparison
 * are exact. Rounding is always inward (starts round up, ends round down), so a
 * rounding step can only ever shrink a credited interval — never expand it.
 */

import type { BackPolicy, VideoWatchRequirementV1 } from '@/types/scenario';

export type { BackPolicy, VideoWatchRequirementV1 };

/** Stored artifact version. */
export const WATCH_COVERAGE_VERSION = 1;

/**
 * Fixed endpoint sampling tolerance, in seconds, applied ONLY to a trailing gap
 * at the very end of the required window.
 *
 * It exists for one mechanical reason: neither `played` nor any frame callback
 * guarantees a sample that lands exactly on the final frame, so a learner who
 * genuinely watches to the end can finish a few hundredths short. It is a
 * PRODUCT CONSTANT, not an authored field: there is no author-tunable shortcut
 * surface for the gate.
 *
 * It is never a percentage of duration, never applied to an interior gap, and
 * never sufficient on its own (see `satisfiesWatchRequirement`).
 */
export const WATCH_END_TOLERANCE_S = 0.5;

const CS = 100;

/** Provider classes that can and cannot produce played-range evidence. */
export type WatchEvidenceSupport = 'native' | 'unsupported';

/**
 * Only a native media element reports played ranges. `'youtube'` (and any
 * future embedded provider) must be added deliberately, with a real
 * discontinuity contract, before it can be anything but `'unsupported'`.
 */
export function watchEvidenceSupport(kind: string | null | undefined): WatchEvidenceSupport {
  return kind === 'file' ? 'native' : 'unsupported';
}

/** Validate the authored requirement shape fail-closed. */
export function watchRequirementProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'v') return `has unknown key "${key}"`;
  }
  if (record.v !== 1) return 'v must be 1';
  return null;
}

/** Is this a usable requirement object? */
export function isWatchRequirement(value: unknown): value is VideoWatchRequirementV1 {
  return watchRequirementProblem(value) === null && value !== undefined;
}

/**
 * Three-way read of the authored field. `'invalid'` is NOT `'absent'`: a
 * malformed requirement keeps the gate (fail closed) and surfaces an author
 * error, because deleting it would silently unlock the Scene.
 */
export type WatchRequirementPresence = 'absent' | 'valid' | 'invalid';

export function watchRequirementPresence(value: unknown): WatchRequirementPresence {
  if (value === undefined) return 'absent';
  return watchRequirementProblem(value) === null ? 'valid' : 'invalid';
}

/**
 * The gate's resolved state for one Scene.
 *
 * `'unmet'` is NOT the whole blocking condition: `'indeterminate'`,
 * `'unsupported'` and `'invalid'` block too. Use `watchGateBlocks`.
 */
export type WatchGateState =
  | 'absent'
  | 'met'
  | 'unmet'
  | 'indeterminate'
  | 'unsupported'
  | 'invalid';

export function watchGateBlocks(state: WatchGateState): boolean {
  return (
    state === 'unmet' || state === 'indeterminate' || state === 'unsupported' || state === 'invalid'
  );
}

/** Learner-facing explanation for a blocking gate. Never reveals a bypass. */
export function watchGateMessage(state: WatchGateState): string | null {
  switch (state) {
    case 'unmet':
      return 'Watch this video to the end to continue. You can use the video controls to replay any part you missed.';
    case 'indeterminate':
      return 'This video has not reported its length yet, so the required playback cannot be confirmed. Reload the activity, then play the video again.';
    case 'unsupported':
      return 'This Scene requires the whole video to be watched, but this video source cannot report which parts have played. Ask the author to replace it with an uploaded or direct video file.';
    case 'invalid':
      return 'This Scene has an unreadable playback requirement, so it cannot be completed. Ask the author to re-save the Scene.';
    default:
      return null;
  }
}

/**
 * Where a window's END came from.
 *
 *  - `'authored'`: an authored trim end, strictly inside the file.
 *  - `'duration'`: the file's own length — a natural, whole-file end.
 *  - `'unknown'`: no end is known yet (no trim, no reported duration).
 *
 * This is the one fact that tells a completion earned on a 30-second trim apart
 * from a completion earned on a 30-second file, which otherwise store the same
 * window. Without it, removing the trim mid-attempt silently promotes the first
 * into credit for the whole untrimmed source.
 */
export type WatchWindowEndOrigin = 'authored' | 'duration' | 'unknown';

/** The Scene's required interval, in centiseconds. `end: null` ⇒ unknown length. */
export interface WatchWindowCs {
  start: number;
  end: number | null;
  /**
   * Optional provenance for `end`. Absent means "not stated" and is read exactly
   * as `'unknown'`: nothing infers a natural end from its absence.
   */
  endOrigin?: WatchWindowEndOrigin;
}

/**
 * Binary fractions make `9.8 * 100` come out as `980.0000000000001`, which a
 * bare `Math.ceil` reads as 981 — a tenth of a second of coverage silently
 * lost. `CS_EPSILON` absorbs exactly that representation noise and nothing
 * else: one millionth of a centisecond is 10 nanoseconds, eight orders of
 * magnitude below any real media timing resolution, so it can never bridge a
 * gap or extend a credited interval in any way a learner could exploit.
 */
const CS_EPSILON = 1e-6;

/** Round a seconds value inward to centiseconds: a start can only move later. */
function toCsCeil(seconds: number): number {
  return Math.ceil(seconds * CS - CS_EPSILON);
}
/** Round a seconds value inward to centiseconds: an end can only move earlier. */
function toCsFloor(seconds: number): number {
  return Math.floor(seconds * CS + CS_EPSILON);
}

/**
 * Convert the authored window to the integer window the gate measures against.
 * A start rounds UP and an end rounds DOWN, so the required interval can only
 * ever be narrower than the authored one — rounding never manufactures a
 * requirement the learner cannot satisfy, and never widens credit either.
 */
export function watchWindowCs(
  start: number,
  end: number | null | undefined,
  duration: number | null | undefined
): WatchWindowCs {
  const safeStart = Number.isFinite(start) && start > 0 ? toCsCeil(start) : 0;
  const dur =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null;
  const authored = typeof end === 'number' && Number.isFinite(end) && end > 0 ? end : null;
  const resolved = authored !== null ? (dur !== null ? Math.min(authored, dur) : authored) : dur;
  if (resolved === null) return { start: safeStart, end: null };
  const endCs = toCsFloor(resolved);
  return { start: safeStart, end: endCs > safeStart ? endCs : safeStart };
}

/**
 * Which of the two possible sources actually produced this window's end.
 *
 * Mirrors `watchWindowCs`'s own resolution exactly: the authored end wins only
 * while it is strictly inside the file. An authored end at or beyond the file's
 * length resolves to the length, which is a NATURAL end — the learner who plays
 * to there has played the whole file, and no later trim edit can take that away.
 */
export function watchWindowEndOrigin(
  end: number | null | undefined,
  duration: number | null | undefined
): WatchWindowEndOrigin {
  const dur =
    typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : null;
  const authored = typeof end === 'number' && Number.isFinite(end) && end > 0 ? end : null;
  if (authored === null) return dur === null ? 'unknown' : 'duration';
  if (dur !== null && dur <= authored) return 'duration';
  return 'authored';
}

/** `watchWindowCs` with its end provenance attached. */
export function watchWindowWithOrigin(
  start: number,
  end: number | null | undefined,
  duration: number | null | undefined
): WatchWindowCs {
  return { ...watchWindowCs(start, end, duration), endOrigin: watchWindowEndOrigin(end, duration) };
}

/**
 * Flattened, merged, sorted, non-overlapping, non-adjacent interval pairs in
 * centiseconds: `[s0, e0, s1, e1, ...]` with `e(i) < s(i+1)`.
 */
export type WatchSpansCs = readonly number[];

/**
 * Merge raw intervals. ONLY overlapping or exactly contiguous intervals join
 * (`next.start <= current.end`). There is deliberately NO join tolerance: a
 * tolerance of even a fraction of a second fills an unplayed interior interval
 * whenever two credited ranges are separated by a seek, which is precisely the
 * failure this gate exists to prevent.
 */
export function mergeWatchSpans(raw: readonly (readonly [number, number])[]): number[] {
  const pairs = raw
    .filter(([s, e]) => Number.isInteger(s) && Number.isInteger(e) && e > s)
    .slice()
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: number[] = [];
  for (const [s, e] of pairs) {
    const lastEnd = out.length > 0 ? out[out.length - 1] : null;
    if (lastEnd !== null && s <= lastEnd) {
      if (e > lastEnd) out[out.length - 1] = e;
      continue;
    }
    out.push(s, e);
  }
  return out;
}

/** Set union of two merged span sets. Idempotent — re-reading `played` is safe. */
export function unionWatchSpans(a: WatchSpansCs, b: WatchSpansCs): number[] {
  const raw: [number, number][] = [];
  for (let i = 0; i + 1 < a.length; i += 2) raw.push([a[i], a[i + 1]]);
  for (let i = 0; i + 1 < b.length; i += 2) raw.push([b[i], b[i + 1]]);
  return mergeWatchSpans(raw);
}

/** Clip merged spans to a window. Never extends an endpoint. */
export function clipWatchSpans(spans: WatchSpansCs, window: WatchWindowCs): number[] {
  if (window.end === null) return [];
  const raw: [number, number][] = [];
  for (let i = 0; i + 1 < spans.length; i += 2) {
    const s = Math.max(spans[i], window.start);
    const e = Math.min(spans[i + 1], window.end);
    if (e > s) raw.push([s, e]);
  }
  return mergeWatchSpans(raw);
}

/**
 * Read a browser TimeRanges-shaped object into merged centisecond spans,
 * clipped to the window. Each range is rounded INWARD, so a reported range can
 * only shrink. Non-finite or inverted ranges are dropped.
 */
export interface TimeRangesLike {
  readonly length: number;
  start(index: number): number;
  end(index: number): number;
}

export function spansFromTimeRanges(
  ranges: TimeRangesLike | null | undefined,
  window: WatchWindowCs
): number[] {
  if (!ranges || window.end === null) return [];
  const count = Number.isInteger(ranges.length) ? ranges.length : 0;
  const raw: [number, number][] = [];
  for (let index = 0; index < count; index += 1) {
    let start: number;
    let end: number;
    try {
      start = ranges.start(index);
      end = ranges.end(index);
    } catch {
      continue;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const s = Math.max(toCsCeil(start), window.start);
    const e = Math.min(toCsFloor(end), window.end);
    if (e > s) raw.push([s, e]);
  }
  return mergeWatchSpans(raw);
}

/** Total covered centiseconds inside the window. */
export function coveredCs(spans: WatchSpansCs, window: WatchWindowCs): number {
  const clipped = clipWatchSpans(spans, window);
  let total = 0;
  for (let i = 0; i + 1 < clipped.length; i += 2) total += clipped[i + 1] - clipped[i];
  return total;
}

/**
 * The effective trailing tolerance for a window, in centiseconds.
 *
 * `WATCH_END_TOLERANCE_S` is the ceiling and it never grows with duration: a
 * 10-second window and a 2-hour window both get 0.5 s. Below 5 seconds the
 * allowance shrinks with the window — a tenth of it — so the endpoint slack can
 * never become a meaningful share of a short clip. A cap at HALF the window,
 * which is what this used to be, let a 1-second window be satisfied by playing
 * half of it and jumping to the end; a tenth leaves the mechanical purpose
 * (the final frame may not be sampled) and nothing else.
 */
export function trailingToleranceCs(window: WatchWindowCs): number {
  if (window.end === null) return 0;
  const length = window.end - window.start;
  if (length <= 0) return 0;
  return Math.min(Math.round(WATCH_END_TOLERANCE_S * CS), Math.floor(length / 10));
}

/** The gaps inside the window that are NOT covered. */
export function uncoveredWatchGaps(spans: WatchSpansCs, window: WatchWindowCs): [number, number][] {
  if (window.end === null) return [];
  const clipped = clipWatchSpans(spans, window);
  const gaps: [number, number][] = [];
  let cursor = window.start;
  for (let i = 0; i + 1 < clipped.length; i += 2) {
    if (clipped[i] > cursor) gaps.push([cursor, clipped[i]]);
    cursor = Math.max(cursor, clipped[i + 1]);
  }
  if (window.end > cursor) gaps.push([cursor, window.end]);
  return gaps;
}

export interface WatchSatisfaction {
  satisfied: boolean;
  /** Covered centiseconds inside the window. */
  covered: number;
  /** Required centiseconds (the window length). */
  required: number;
  /** Why it is not satisfied, for diagnostics and tests. */
  shortfall: 'none' | 'nothing-played' | 'interior-gap' | 'trailing-gap' | 'unknown-window';
}

/**
 * Whole-window satisfaction. There is no fraction, no percentage, and no
 * configurable partial threshold anywhere in this function.
 *
 * Every one of these must hold:
 *
 *  1. the window length is known and strictly positive;
 *  2. the covered length inside the window is strictly positive — an empty or
 *     very short window is never satisfied without actual playback;
 *  3. every uncovered gap except a single TRAILING one is absent — an interior
 *     gap (what a seek leaves behind) is fatal, with no tolerance at all;
 *  4. any trailing gap is at most `trailingToleranceCs(window)`; and
 *  5. if there is a trailing gap at all, a legitimate reached-end observation
 *     was recorded — so "seek to the last frame and pause" cannot satisfy a
 *     window, and neither can a short clip that was barely touched.
 */
export function satisfiesWatchRequirement(
  spans: WatchSpansCs,
  window: WatchWindowCs,
  reachedEnd: boolean
): WatchSatisfaction {
  if (window.end === null || window.end <= window.start) {
    return { satisfied: false, covered: 0, required: 0, shortfall: 'unknown-window' };
  }
  const required = window.end - window.start;
  const covered = coveredCs(spans, window);
  if (covered <= 0) {
    return { satisfied: false, covered, required, shortfall: 'nothing-played' };
  }
  const gaps = uncoveredWatchGaps(spans, window);
  for (const [, gapEnd] of gaps) {
    if (gapEnd < window.end) {
      return { satisfied: false, covered, required, shortfall: 'interior-gap' };
    }
  }
  const trailing = gaps.find(([, gapEnd]) => gapEnd === window.end);
  if (!trailing) {
    return { satisfied: true, covered, required, shortfall: 'none' };
  }
  const gapLength = trailing[1] - trailing[0];
  if (gapLength > trailingToleranceCs(window) || !reachedEnd) {
    return { satisfied: false, covered, required, shortfall: 'trailing-gap' };
  }
  return { satisfied: true, covered, required, shortfall: 'none' };
}

// ── End-observation provenance ──────────────────────────────────────────────
//
// `reachedEnd` is the ONLY thing that lets the trailing endpoint allowance apply
// at all, so what may set it has to be as narrow as the allowance is small. The
// DOM fires `seeking -> seeked -> ended` for a seek that lands on the last frame
// while playing, which is byte-for-byte the event order of a real finish. The
// difference is not in the events; it is in whether the user agent's own played
// set GREW between the seek settling and the end.
//
// So provenance is anchored to played-range progression, not to a flag being
// cleared on a generic `play` or `timeupdate`: a seek opens an outstanding
// settle, the settle closes only when the element has actually played more of
// the timeline since that seek, and only then may an end be observed. There is
// no threshold here — the quantity compared is the same integer centisecond
// coverage the gate itself measures, and any growth at all closes the settle.
//
// This is a provenance rule, not an anti-tamper measure: it says the browser
// reported playback, never that a human watched it, and it does not pretend to
// survive a tampered client.

export interface EndProvenanceState {
  /** A seek is outstanding: nothing may be observed as a reached end yet. */
  seekPending: boolean;
  /** Covered centiseconds at the moment that seek settled. */
  baselineCs: number;
}

export function initialEndProvenance(): EndProvenanceState {
  return { seekPending: false, baselineCs: 0 };
}

/** Total covered centiseconds in a merged span set. */
export function totalSpanCs(spans: WatchSpansCs): number {
  let total = 0;
  for (let i = 0; i + 1 < spans.length; i += 2) total += spans[i + 1] - spans[i];
  return total;
}

/** A seek began. Every end observation is refused until playback proves itself. */
export function endProvenanceSeekStarted(state: EndProvenanceState): EndProvenanceState {
  return { seekPending: true, baselineCs: state.baselineCs };
}

/**
 * A seek settled. The baseline is taken HERE, not when the seek began, because
 * settling is also when the range the learner just left is finally closed in
 * `played` — counting that closure as progression would clear the settle for
 * free on every scrub.
 */
export function endProvenanceSeekSettled(
  state: EndProvenanceState,
  coveredCs: number
): EndProvenanceState {
  return { seekPending: true, baselineCs: Math.max(0, coveredCs) };
}

/**
 * Playback was observed. The settle closes only if the element is not seeking
 * right now and more of the timeline has been played than when the settle began.
 *
 * A seek that never reports `seeked` leaves a stale baseline rather than a stuck
 * gate: the next genuine playback still exceeds it, which is why no `play`
 * handler needs to clear anything by hand.
 */
export function endProvenancePlaybackObserved(
  state: EndProvenanceState,
  coveredCs: number,
  context: { seeking: boolean }
): EndProvenanceState {
  if (!state.seekPending || context.seeking) return state;
  if (coveredCs <= state.baselineCs) return state;
  return { seekPending: false, baselineCs: coveredCs };
}

/** May an end observed right now be recorded as genuine? */
export function endObservationAllowed(
  state: EndProvenanceState,
  context: { seeking: boolean }
): boolean {
  return !state.seekPending && !context.seeking;
}

/**
 * STABLE AUTHORED SOURCE IDENTITY. Keyed off the authored `src` string alone —
 * including a content-addressed `asset:<hash>` reference — never off the node
 * id and never off the ephemeral blob/object URL, which is recreated on every
 * mount. A source replacement therefore invalidates that Scene's coverage; a
 * remount of the same authored source does not.
 */
export function watchSourceKey(src: string | null | undefined): string {
  return fnv1a32(typeof src === 'string' ? src : '');
}

function fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index) & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    const high = input.charCodeAt(index) >>> 8;
    if (high) {
      hash ^= high;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Per-Scene stored record. `w` is the window the spans were measured against. */
export interface WatchNodeRecord {
  /** Authored source key (see `watchSourceKey`). */
  k: string;
  /** Window start, centiseconds. */
  s: number;
  /** Window end, centiseconds, or null when the length was unknown. */
  e: number | null;
  /** Merged spans, centiseconds. */
  p: number[];
  /** A legitimate reached-end observation occurred for this source + window. */
  r: boolean;
  /**
   * Did `e` come from an AUTHORED trim end rather than the file's own length?
   * `undefined` is "not stated" — a record written before this field existed —
   * and is handled conservatively, never as a natural end.
   */
  t?: boolean;
}

/** Sticky satisfaction earned inside THIS attempt. */
export interface WatchMetRecord {
  k: string;
  s: number;
  e: number | null;
  /** See `WatchNodeRecord.t`. */
  t?: boolean;
}

export interface WatchedCoverageV1 {
  v: 1;
  /** Consistency cross-check only; resets are driven by explicit events. */
  a: string;
  /** nodeId → spans record. */
  n: Record<string, WatchNodeRecord>;
  /** nodeId → sticky met record. */
  m: Record<string, WatchMetRecord>;
}

export function emptyWatchCoverage(attemptKey: string): WatchedCoverageV1 {
  return { v: 1, a: attemptKey, n: {}, m: {} };
}

/**
 * Attempt consistency key. This is a CROSS-CHECK, not a uniqueness guarantee:
 * `created` and `seed` are two reads of the same wall clock in the default
 * path, and a test that passes an explicit seed under a frozen clock collides
 * exactly. Coverage resets are driven by explicit restart and by the host's own
 * `ab-initio` entry; this key only catches an obviously foreign record.
 */
export function watchAttemptKey(created: string, seed: number): string {
  return fnv1a32(`${created}|${seed}`);
}

/**
 * Does a stored record still apply? A source change always invalidates. A
 * WIDENED window invalidates (the extra interval was never played, so keeping
 * the flag would be phantom credit); a NARROWED window keeps the spans, which
 * are then re-evaluated against the smaller window with no invented coverage.
 */
export function watchRecordApplies(
  record: { k: string; s: number; e: number | null },
  sourceKey: string,
  window: WatchWindowCs
): boolean {
  if (record.k !== sourceKey) return false;
  if (record.s !== window.start) return false;
  if (record.e === null || window.end === null) return record.e === window.end;
  return window.end <= record.e;
}

/**
 * One report of provider playback evidence, from the video surface up to the
 * player. The surface reports only what the provider said; the player owns the
 * stored record and the gate.
 *
 * `reason` is the persistence cadence hint, NOT a trust signal: `'progress'`
 * means "more was played, you may batch this", `'settled'` means a lifecycle
 * boundary (pause, ended, trim-end stop, satisfaction flip, Scene exit) where a
 * checkpoint should go out now. Nothing is emitted per frame.
 */
export interface WatchSceneSignal {
  /** The Scene's node id. */
  key: string;
  sourceKey: string;
  support: WatchEvidenceSupport;
  window: WatchWindowCs;
  /** Merged played spans in centiseconds, already clipped to `window`. */
  spans: number[];
  reachedEnd: boolean;
  reason: 'progress' | 'settled';
}

export interface WatchObservation {
  nodeId: string;
  sourceKey: string;
  window: WatchWindowCs;
  /** Merged spans observed from the provider, already clipped to `window`. */
  spans: WatchSpansCs;
  reachedEnd: boolean;
}

export interface WatchApplyResult {
  coverage: WatchedCoverageV1;
  state: WatchGateState;
  satisfaction: WatchSatisfaction;
  changed: boolean;
}

/**
 * Fold a provider observation into the stored coverage and resolve the gate.
 *
 * Union is the only accumulation operation, so re-reading the same `played`
 * set repeatedly cannot inflate anything. Once a Scene is in `m` it stays met
 * for the rest of the attempt (replaying or seeking back to an earlier hotspot
 * is legitimate), unless its source or its window invalidates the record.
 */
export function applyWatchObservation(
  coverage: WatchedCoverageV1,
  observation: WatchObservation
): WatchApplyResult {
  const { nodeId, sourceKey, window } = observation;
  const existingMet = coverage.m[nodeId];
  if (existingMet && watchRecordApplies(existingMet, sourceKey, window)) {
    return {
      coverage,
      state: 'met',
      satisfaction: {
        satisfied: true,
        covered: window.end === null ? 0 : window.end - window.start,
        required: window.end === null ? 0 : window.end - window.start,
        shortfall: 'none',
      },
      changed: false,
    };
  }

  // An unknown window length cannot be measured against, and nothing can accrue
  // into it (`clipWatchSpans` yields nothing), so store no record at all: the
  // gate is indeterminate, which blocks.
  if (window.end === null) {
    return {
      coverage,
      state: 'indeterminate',
      satisfaction: { satisfied: false, covered: 0, required: 0, shortfall: 'unknown-window' },
      changed: false,
    };
  }

  const prior = coverage.n[nodeId];
  const carry = prior && watchRecordApplies(prior, sourceKey, window) ? prior : null;
  const spans = unionWatchSpans(carry?.p ?? [], clipWatchSpans(observation.spans, window));
  const reachedEnd = (carry?.r ?? false) || observation.reachedEnd;
  const satisfaction = satisfiesWatchRequirement(spans, window, reachedEnd);

  // Carry the end's provenance with the record. A trimmed end and a natural end
  // are the same number; only this says which one was required.
  //
  // Three states, not two. A caller that said nothing leaves the field ABSENT
  // rather than claiming a natural end: writing `false` there would launder
  // "unknown" into "the whole file", which is exactly the credit this repair
  // exists to refuse. Every live path states an origin (`watchWindowWithOrigin`).
  const origin = window.endOrigin ?? 'unknown';
  const trimmed = origin === 'unknown' ? undefined : origin === 'authored';
  const nextNode: WatchNodeRecord = {
    k: sourceKey,
    s: window.start,
    e: window.end,
    p: spans,
    r: reachedEnd,
    t: trimmed,
  };
  const nodes = { ...coverage.n };
  const met = { ...coverage.m };
  if (satisfaction.satisfied) {
    // Collapse to the flag: nothing consults the spans again this attempt.
    delete nodes[nodeId];
    met[nodeId] = { k: sourceKey, s: window.start, e: window.end, t: trimmed };
  } else {
    nodes[nodeId] = nextNode;
    delete met[nodeId];
  }

  const next: WatchedCoverageV1 = { ...coverage, n: nodes, m: met };
  const changed = JSON.stringify(next) !== JSON.stringify(coverage);
  return {
    coverage: changed ? next : coverage,
    state: satisfaction.satisfied ? 'met' : 'unmet',
    satisfaction,
    changed,
  };
}

/**
 * Resolve the gate WITHOUT a live provider observation — the resume path, every
 * render before the media reports, a revisit to a Scene already satisfied in
 * this attempt, and a source that never loads at all. An applicable sticky flag
 * is `'met'`; anything else is `'indeterminate'`, because absent evidence must
 * block, not unlock. The first live observation supersedes this answer.
 *
 * `authoredWindow` is the window derived with the duration UNKNOWN
 * (`watchWindowCs(startAt, endAt, null)`), because at this point no provider has
 * said how long the media is. That makes the end comparison an UPPER BOUND,
 * which is the safe direction:
 *
 *  - the authored end bounds the real window end, which is
 *    `min(authored end, duration)`, so a record that covers the authored end
 *    covers the real one too;
 *  - an untrimmed Scene has no authored end. Its real window end is the source's
 *    own duration, and the source key is part of the record, so an unchanged
 *    source has an unchanged duration and the record's own end IS that window.
 *
 * A moved start, a replaced source, an authored end beyond what the record
 * covers, and a met record with no end at all all invalidate, so no interval the
 * learner never played is credited here.
 */
export function resolveStoredWatchGate(
  coverage: WatchedCoverageV1 | null | undefined,
  nodeId: string,
  sourceKey: string,
  authoredWindow: WatchWindowCs
): WatchGateState {
  const met = coverage?.m?.[nodeId];
  if (!met || met.k !== sourceKey || met.s !== authoredWindow.start) return 'indeterminate';
  if (met.e === null) return 'indeterminate';
  if (authoredWindow.end !== null) {
    // Still trimmed. The authored end is an upper bound on the real window end,
    // so a record covering it covers the real one; a widened trim is not covered.
    return authoredWindow.end > met.e ? 'indeterminate' : 'met';
  }
  // NO authored end any more: the required window is now the whole file, whose
  // length no provider has reported yet. Only a record whose own end WAS the
  // file's length can stand in for it. A record earned against an authored trim
  // covers an interval the learner was never asked to leave, so promoting it
  // here would credit the untrimmed remainder nobody played — the exact defect
  // of removing a trim mid-attempt. `undefined` (a record written before this
  // field existed) is not evidence of a natural end and is refused the same way.
  //
  // Refusing here costs nothing the learner earned: this is the pre-metadata
  // answer only, and the first live observation re-measures against the real
  // window and restores a legitimate completion through `watchRecordApplies`.
  if (met.t !== false) return 'indeterminate';
  return 'met';
}

export function isWatchCoverageEmpty(coverage: WatchedCoverageV1 | null | undefined): boolean {
  if (!coverage) return true;
  return Object.keys(coverage.n).length === 0 && Object.keys(coverage.m).length === 0;
}

// ── Compact codec ───────────────────────────────────────────────────────────
//
// The SCORM 1.2 suspend envelope has a hard 4096 ASCII budget that the play log
// already competes for, so coverage gets a deliberately terse encoding rather
// than JSON. Node ids are replaced by their index in `scenario.nodes`, spans are
// delta-encoded, and a satisfied Scene costs only its flag.
//
//   "1t~<attemptKey>~<entry>!<entry>!…"
//   entry := <idx>,<sourceKey>,<startCs>,<endCs|->,<flags>[,<spans>]
//   flags := 1 met | 2 reachedEnd | 4 end came from an authored trim  (bitfield)
//   spans := <offsetFromWindowStartOrPrevEnd>-<length>[+…]
//
// Every field is digits, lowercase hex, or one of `~ ! , - + =`, so the result is
// always ASCII and never needs escaping inside the JSON envelope.
//
// TWO envelope tokens, and the difference is exactly one fact. `1t~` STATES each
// record's end provenance, so a clear bit 4 means "this end was the file's own
// length". `1~` is the older envelope, which stated nothing: bit 4 is not even
// accepted there, and every record it yields carries `t: undefined`, which the
// stored gate reads conservatively rather than as a natural end. A reader that
// collapsed the two would read silence as a natural end and hand a trimmed
// completion credit for the whole file.

const CODEC_PREFIX = '1t~';
/** The pre-provenance envelope. Still decodable; never written again. */
const CODEC_PREFIX_LEGACY = '1~';
/** Hard ceiling on spans kept per Scene, so one pathological Scene cannot eat the budget. */
export const WATCH_MAX_SPANS_PER_NODE = 64;

/**
 * The trim-origin bit for one record.
 *
 * Only an explicitly NATURAL end clears it. An unknown origin — a record decoded
 * from the older envelope and re-emitted — is written as trimmed, because that
 * is the reading every consumer already gives silence: refused on the
 * no-authored-end path, ignored on every other. Writing it as natural would
 * launder "we do not know" into "the learner finished the whole file".
 */
function trimBit(trimmed: boolean | undefined): number {
  return trimmed === false ? 0 : 4;
}

export function encodeWatchCoverage(
  coverage: WatchedCoverageV1 | null | undefined,
  nodeIndexOf: (nodeId: string) => number
): string | null {
  if (isWatchCoverageEmpty(coverage) || !coverage) return null;
  const entries: string[] = [];
  for (const [nodeId, record] of Object.entries(coverage.m)) {
    const index = nodeIndexOf(nodeId);
    if (index < 0) continue;
    entries.push(`${index},${record.k},${record.s},${record.e ?? '-'},${1 | trimBit(record.t)}`);
  }
  for (const [nodeId, record] of Object.entries(coverage.n)) {
    const index = nodeIndexOf(nodeId);
    if (index < 0) continue;
    // Nothing played and no reached-end observation: the record carries no
    // evidence, so spending envelope bytes on it would be pure waste.
    if (record.p.length === 0 && !record.r) continue;
    const flags = (record.r ? 2 : 0) | trimBit(record.t);
    const head = `${index},${record.k},${record.s},${record.e ?? '-'},${flags}`;
    const pairs: string[] = [];
    let cursor = record.s;
    for (let i = 0; i + 1 < record.p.length && pairs.length < WATCH_MAX_SPANS_PER_NODE; i += 2) {
      pairs.push(`${record.p[i] - cursor}-${record.p[i + 1] - record.p[i]}`);
      cursor = record.p[i + 1];
    }
    entries.push(pairs.length > 0 ? `${head},${pairs.join('+')}` : head);
  }
  if (entries.length === 0) return null;
  return `${CODEC_PREFIX}${coverage.a}~${entries.join('!')}`;
}

export type WatchDecodeResult =
  | { ok: true; coverage: WatchedCoverageV1; dropped: number }
  | { ok: false; reason: 'absent' | 'malformed' };

/**
 * Parse a watch string against the live scenario.
 *
 * Every entry is bounds-checked independently. A bad entry is DISCARDED and
 * counted; it never fails the decode, because a corrupt optional telemetry
 * string must not cost the learner a whole attempt. The caller surfaces
 * `dropped > 0` as a warning.
 */
export function decodeWatchCoverage(
  serialized: string | null | undefined,
  nodeIdAt: (index: number) => string | null
): WatchDecodeResult {
  if (typeof serialized !== 'string' || serialized.length === 0) {
    return { ok: false, reason: 'absent' };
  }
  const stated = serialized.startsWith(CODEC_PREFIX);
  const legacy = !stated && serialized.startsWith(CODEC_PREFIX_LEGACY);
  if (!stated && !legacy) return { ok: false, reason: 'malformed' };
  const body = serialized.slice(stated ? CODEC_PREFIX.length : CODEC_PREFIX_LEGACY.length);
  const split = body.indexOf('~');
  if (split <= 0) return { ok: false, reason: 'malformed' };
  const attemptKey = body.slice(0, split);
  if (!/^[0-9a-f]{1,16}$/.test(attemptKey)) return { ok: false, reason: 'malformed' };
  const rest = body.slice(split + 1);
  if (rest.length === 0) return { ok: false, reason: 'malformed' };

  const coverage = emptyWatchCoverage(attemptKey);
  let dropped = 0;
  const seen = new Set<string>();
  for (const entry of rest.split('!')) {
    const parsed = decodeEntry(entry, nodeIdAt, stated);
    if (!parsed || seen.has(parsed.nodeId)) {
      dropped += 1;
      continue;
    }
    seen.add(parsed.nodeId);
    // `undefined` for the legacy envelope: it never stated a provenance, and
    // inventing one here is exactly what the stored gate must not be handed.
    const t = stated ? parsed.trimmed : undefined;
    if (parsed.met) coverage.m[parsed.nodeId] = { k: parsed.k, s: parsed.s, e: parsed.e, t };
    else {
      coverage.n[parsed.nodeId] = {
        k: parsed.k,
        s: parsed.s,
        e: parsed.e,
        p: parsed.spans,
        r: parsed.reachedEnd,
        t,
      };
    }
  }
  return { ok: true, coverage, dropped };
}

/** Largest centisecond value accepted from a decoded string (~ 9.9 hours). */
const MAX_CS = 3_600_000;

function decodeEntry(
  entry: string,
  nodeIdAt: (index: number) => string | null,
  provenanceStated: boolean
): {
  nodeId: string;
  k: string;
  s: number;
  e: number | null;
  met: boolean;
  reachedEnd: boolean;
  trimmed: boolean;
  spans: number[];
} | null {
  const parts = entry.split(',');
  if (parts.length < 5 || parts.length > 6) return null;
  const [rawIndex, k, rawStart, rawEnd, rawFlags, rawSpans] = parts;
  if (!/^[0-9]{1,6}$/.test(rawIndex)) return null;
  if (!/^[0-9a-f]{8}$/.test(k)) return null;
  if (!/^[0-9]{1,8}$/.test(rawStart)) return null;
  if (rawEnd !== '-' && !/^[0-9]{1,8}$/.test(rawEnd)) return null;
  // Bit 4 only exists in the envelope that states provenance; an older envelope
  // carrying it is not an older writer, so it is refused rather than reinterpreted.
  if (!(provenanceStated ? /^[0-7]$/ : /^[0-3]$/).test(rawFlags)) return null;

  const nodeId = nodeIdAt(Number(rawIndex));
  if (!nodeId) return null;
  const s = Number(rawStart);
  const e = rawEnd === '-' ? null : Number(rawEnd);
  if (!Number.isInteger(s) || s < 0 || s > MAX_CS) return null;
  if (e !== null && (!Number.isInteger(e) || e <= s || e > MAX_CS)) return null;

  const flags = Number(rawFlags);
  const met = (flags & 1) === 1;
  const reachedEnd = (flags & 2) === 2;
  const trimmed = (flags & 4) === 4;
  if (met && rawSpans !== undefined) return null;

  const spans: number[] = [];
  if (!met && rawSpans !== undefined) {
    if (rawSpans.length === 0) return null;
    const pairs = rawSpans.split('+');
    if (pairs.length > WATCH_MAX_SPANS_PER_NODE) return null;
    let cursor = s;
    for (const pair of pairs) {
      const match = /^([0-9]{1,8})-([0-9]{1,8})$/.exec(pair);
      if (!match) return null;
      const start = cursor + Number(match[1]);
      const end = start + Number(match[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
      if (end <= start || end > MAX_CS) return null;
      if (e !== null && end > e) return null;
      spans.push(start, end);
      cursor = end;
    }
    const merged = mergeWatchSpans(pairsOf(spans));
    // Delta encoding is monotonic by construction; a string that decodes to
    // overlapping or unordered spans is hostile, not merely stale.
    if (merged.length !== spans.length) return null;
    for (let i = 0; i < spans.length; i += 1) if (merged[i] !== spans[i]) return null;
  }
  return { nodeId, k, s, e, met, reachedEnd, trimmed, spans };
}

function pairsOf(flat: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

// ── Overflow ladder ─────────────────────────────────────────────────────────

export type WatchOverflowStep = 'none' | 'dropped-distant' | 'dropped-current' | 'dropped-all';

export interface WatchFitResult {
  /** The watch string that fits, or null when even the flags do not. */
  watch: string | null;
  step: WatchOverflowStep;
  /** True when the learner must be told some playback may need repeating. */
  warnReplayMayBeNeeded: boolean;
}

/**
 * Fit coverage into `budget` characters.
 *
 * Strictly monotone in the safe direction: every rung makes the gate HARDER or
 * leaves it identical. No rung merges a gap, extends a span, synthesizes an
 * entry, or touches the play log — the log is encoded first and never competes
 * with this optional telemetry.
 *
 * The sticky `met` flags are the last thing dropped, because they are tiny and
 * they are what preserves an attempt the learner already finished.
 */
export function fitWatchCoverage(
  coverage: WatchedCoverageV1 | null | undefined,
  nodeIndexOf: (nodeId: string) => number,
  budget: number,
  currentNodeId: string | null,
  distanceFromCurrent: (nodeId: string) => number
): WatchFitResult {
  const full = encodeWatchCoverage(coverage, nodeIndexOf);
  if (full === null) return { watch: null, step: 'none', warnReplayMayBeNeeded: false };
  if (full.length <= budget) return { watch: full, step: 'none', warnReplayMayBeNeeded: false };
  if (!coverage) return { watch: null, step: 'none', warnReplayMayBeNeeded: false };

  // Rung: drop unsatisfied spans furthest from the current Scene first, keeping
  // the current Scene's spans until last.
  const unsatisfied = Object.keys(coverage.n).sort((a, b) => {
    if (a === currentNodeId) return 1;
    if (b === currentNodeId) return -1;
    return distanceFromCurrent(b) - distanceFromCurrent(a);
  });
  let working = coverage;
  let step: WatchOverflowStep = 'none';
  for (const nodeId of unsatisfied) {
    const n = { ...working.n };
    delete n[nodeId];
    working = { ...working, n };
    step =
      Object.keys(working.n).length === 0
        ? 'dropped-all'
        : nodeId === currentNodeId
          ? 'dropped-current'
          : 'dropped-distant';
    const candidate = encodeWatchCoverage(working, nodeIndexOf);
    if (candidate === null) break;
    if (candidate.length <= budget) {
      return { watch: candidate, step, warnReplayMayBeNeeded: true };
    }
  }

  // Rung: flags only.
  const flagsOnly: WatchedCoverageV1 = { ...working, n: {} };
  const flags = encodeWatchCoverage(flagsOnly, nodeIndexOf);
  if (flags !== null && flags.length <= budget) {
    return { watch: flags, step: 'dropped-all', warnReplayMayBeNeeded: true };
  }
  return { watch: null, step: 'dropped-all', warnReplayMayBeNeeded: true };
}

export const WATCH_COVERAGE_REPLAY_WARNING =
  'Your saved place was kept, but some video playback was not saved and may need repeating.';

// ── Back policy ─────────────────────────────────────────────────────────────

export function coerceBackPolicy(value: unknown): BackPolicy | undefined {
  return value === 'inherit' || value === 'allow' || value === 'deny' ? value : undefined;
}

/**
 * Scene policy governs backward exit FROM this Scene, then the Scenario setting,
 * then the product default — which is `true`, because every scenario authored
 * before this field existed expects Back to work.
 */
export function resolveBackAllowed(
  scenePolicy: BackPolicy | undefined,
  scenarioAllowBack: boolean | undefined
): boolean {
  if (scenePolicy === 'allow') return true;
  if (scenePolicy === 'deny') return false;
  return scenarioAllowBack !== false;
}
