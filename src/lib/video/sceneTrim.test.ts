/**
 * Scene trim window (dd-2026-08-16) — the Scene as a non-destructive window on
 * the source file.
 *
 *   • `endAt` reads fail-closed and must sit AFTER the start, or it is dropped.
 *   • `sceneWindow` is the ONE derivation the stage, track, runtime stop and
 *     dead-end check share, so they can never disagree.
 *   • `clampEndAt` can never collapse the window past MIN_WINDOW.
 *   • An open region window (`end: null`) now runs to the TRIM end, not the end
 *     of the file — the one semantic shift the trim introduces.
 *   • `hasWayOnward` / `strandedByTrim` back the authoring warnings.
 */
import { describe, it, expect } from 'vitest';
import type { ScenarioNode, VideoRegionV1 } from '@/types/scenario';
import {
  videoConfigFor,
  sceneWindow,
  clampEndAt,
  hasWayOnward,
  strandedByTrim,
  layoutTimeline,
  MIN_WINDOW,
} from './videoScene';

const SRC = 'https://example.com/clip.mp4';

function node(video: Record<string, unknown>): ScenarioNode {
  return { id: 'n1', type: 'node', position: { x: 0, y: 0 }, data: { title: 'S', video } } as never;
}
function region(start: number, end: number | null, pause = false): VideoRegionV1 {
  return {
    v: 1,
    geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
    start,
    end,
    ...(pause ? { pause: true } : {}),
  } as VideoRegionV1;
}

// ── reading the field ────────────────────────────────────────────────────────

describe('videoConfigFor — endAt is additive and fail-closed', () => {
  it('reads a valid end', () => {
    expect(videoConfigFor(node({ src: SRC, startAt: 12, endAt: 46 }))?.endAt).toBe(46);
  });

  it('is undefined when absent — an untrimmed Scene plays to the end of the file', () => {
    expect(videoConfigFor(node({ src: SRC }))?.endAt).toBeUndefined();
    expect(videoConfigFor(node({ src: SRC, startAt: 12 }))?.endAt).toBeUndefined();
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['negative', -4],
    ['zero', 0],
    ['a string', '30'],
  ])('drops a %s end rather than trusting it', (_label, value) => {
    expect(videoConfigFor(node({ src: SRC, endAt: value }))?.endAt).toBeUndefined();
  });

  it('drops an end at or before the start — that would leave no playable window', () => {
    expect(videoConfigFor(node({ src: SRC, startAt: 30, endAt: 30 }))?.endAt).toBeUndefined();
    expect(videoConfigFor(node({ src: SRC, startAt: 30, endAt: 12 }))?.endAt).toBeUndefined();
    // …and the start survives, so the Scene degrades to "starts at 30, runs on".
    expect(videoConfigFor(node({ src: SRC, startAt: 30, endAt: 12 }))?.startAt).toBe(30);
  });
});

// ── the shared window ────────────────────────────────────────────────────────

describe('sceneWindow — one derivation everything reads', () => {
  it('returns the trimmed span', () => {
    expect(sceneWindow({ src: SRC, startAt: 12, endAt: 46 }, 90)).toEqual({ start: 12, end: 46 });
  });

  it('an untrimmed Scene has no end — it runs to the end of the file', () => {
    expect(sceneWindow({ src: SRC }, 90)).toEqual({ start: 0, end: null });
    expect(sceneWindow(null, 90)).toEqual({ start: 0, end: null });
  });

  it('clamps an end past the file length down to the duration', () => {
    expect(sceneWindow({ src: SRC, endAt: 500 }, 90).end).toBe(90);
  });

  it('keeps the end open while the duration is still unknown', () => {
    // Before the provider reports a length, collapsing to 0 would blank the Scene.
    expect(sceneWindow({ src: SRC, endAt: 46 }, 0)).toEqual({ start: 0, end: 46 });
  });

  it('drops an end that does not clear the start', () => {
    expect(sceneWindow({ src: SRC, startAt: 40, endAt: 20 }, 90).end).toBeNull();
  });
});

// ── the drag clamp ───────────────────────────────────────────────────────────

describe('clampEndAt — a drag can never collapse the Scene', () => {
  it('keeps the end at least MIN_WINDOW past the start', () => {
    expect(clampEndAt(12, 90, 30)).toBe(30 + MIN_WINDOW);
    expect(clampEndAt(-5, 90, 0)).toBe(MIN_WINDOW);
  });

  it('pins the end inside the duration', () => {
    expect(clampEndAt(500, 90, 0)).toBe(90);
  });

  it('passes a legal value through', () => {
    expect(clampEndAt(46, 90, 12)).toBe(46);
  });

  it('fails closed on a non-finite drag rather than persisting a bad boundary', () => {
    expect(clampEndAt(Number.NaN, 90, 12)).toBe(12 + MIN_WINDOW);
    expect(clampEndAt(Number.POSITIVE_INFINITY, 90, 12)).toBe(90);
  });
});

// ── the one semantic shift ───────────────────────────────────────────────────

describe('layoutTimeline — an open window runs to the TRIM end', () => {
  const regions = [{ id: 'a', region: region(30, null) }];

  it('runs to the file end when the Scene is untrimmed (unchanged)', () => {
    expect(layoutTimeline(regions, 90).bars[0].end).toBe(90);
    expect(layoutTimeline(regions, 90, null).bars[0].end).toBe(90);
  });

  it('runs to the trim end once the Scene has one', () => {
    expect(layoutTimeline(regions, 90, 46).bars[0].end).toBe(46);
  });

  it('never runs past the file even if the trim end somehow exceeds it', () => {
    expect(layoutTimeline(regions, 90, 500).bars[0].end).toBe(90);
  });

  it('leaves a CLOSED window alone — the trim only resolves open ones', () => {
    expect(layoutTimeline([{ id: 'a', region: region(30, 35) }], 90, 46).bars[0].end).toBe(35);
  });
});

// ── the authoring warnings ───────────────────────────────────────────────────

describe('hasWayOnward — a Scene that stops with nothing live strands the reader', () => {
  const win = { start: 12, end: 46 };

  it('is satisfied by a region live at the end', () => {
    expect(hasWayOnward([region(34, null)], win)).toBe(true);
    expect(hasWayOnward([region(34, 50)], win)).toBe(true);
  });

  it('does not care whether the region carries pause — every region routes', () => {
    expect(hasWayOnward([region(34, null, false)], win)).toBe(true);
    expect(hasWayOnward([region(34, null, true)], win)).toBe(true);
  });

  it('is NOT satisfied by a region whose window closes before the end', () => {
    expect(hasWayOnward([region(20, 30)], win)).toBe(false);
  });

  it('is not satisfied by no regions at all', () => {
    expect(hasWayOnward([], win)).toBe(false);
  });

  it('is vacuously true for an untrimmed Scene — that is the pre-trim behaviour', () => {
    expect(hasWayOnward([], { start: 0, end: null })).toBe(true);
  });
});

describe('strandedByTrim — choices the reader can never reach', () => {
  const win = { start: 12, end: 46 };

  it('flags a choice starting after the Scene ends', () => {
    expect(strandedByTrim([{ id: 'late', region: region(60, null) }], win)).toEqual(['late']);
  });

  it('flags a choice whose window closes before the Scene starts', () => {
    expect(strandedByTrim([{ id: 'early', region: region(2, 8) }], win)).toEqual(['early']);
  });

  it('leaves a reachable choice alone', () => {
    expect(strandedByTrim([{ id: 'ok', region: region(20, 30) }], win)).toEqual([]);
    expect(strandedByTrim([{ id: 'open', region: region(20, null) }], win)).toEqual([]);
  });

  it('strands nothing when the Scene is untrimmed', () => {
    expect(
      strandedByTrim([{ id: 'a', region: region(60, null) }], { start: 0, end: null })
    ).toEqual([]);
  });
});
