/**
 * TIMELINE INTERACTION PRIORITY — the rule, pinned.
 *
 * The track gained draggable furniture one feature at a time and each addition
 * competed with what was already there; twice in one day a new control painted
 * over an old one and made it ungrabbable. These tests exist so the next
 * addition fails loudly instead of quietly stealing someone's pixels.
 *
 * The invariant: no interactive object may be fully occluded.
 */
import { describe, it, expect } from 'vitest';
import {
  trimGripExposure,
  gripsStayReachable,
  timelineTrackHeight,
  timelineBarTop,
  MIN_GRIP_EXPOSURE,
  TIMELINE_BAR_FAT_H,
  TIMELINE_BAR_THIN_H,
} from './videoScene';

describe('rule 5 — lane geometry must leave an escape band', () => {
  it('leaves a reachable band above AND below a selected bar, single row', () => {
    const { above, below } = trimGripExposure(1, 0);
    expect(above).toBeGreaterThanOrEqual(MIN_GRIP_EXPOSURE);
    expect(below).toBeGreaterThanOrEqual(MIN_GRIP_EXPOSURE);
  });

  it('holds for every row of a stacked track', () => {
    for (const rows of [1, 2, 3, 5, 8]) {
      expect(gripsStayReachable(rows)).toBe(true);
    }
  });

  it('is exact, so a lane-geometry change has to be a deliberate decision', () => {
    // 36px track: 3px pad + a 30px lane; the 24px fat bar centres at 6..30.
    expect(timelineTrackHeight(1)).toBe(36);
    expect(timelineBarTop(0, TIMELINE_BAR_FAT_H)).toBe(6);
    expect(trimGripExposure(1, 0)).toEqual({ above: 6, below: 6 });
  });

  it('a thin (unselected) bar leaves even more room — it never outranks a grip anyway', () => {
    const thin = trimGripExposure(1, 0, TIMELINE_BAR_THIN_H);
    const fat = trimGripExposure(1, 0, TIMELINE_BAR_FAT_H);
    expect(thin.above).toBeGreaterThan(fat.above);
    expect(thin.below).toBeGreaterThan(fat.below);
  });

  it('CATCHES the failure it exists to catch: a bar that fills the track', () => {
    // If a future change let a bar span the whole 36px track, a selected bar
    // would occlude the full-height grips completely and they would be
    // unreachable for as long as anything was selected.
    expect(gripsStayReachable(1, timelineTrackHeight(1))).toBe(false);
    const { above, below } = trimGripExposure(1, 0, timelineTrackHeight(1));
    expect(Math.max(above, below)).toBeLessThan(MIN_GRIP_EXPOSURE);
  });
});
