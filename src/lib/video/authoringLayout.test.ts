import { describe, expect, it } from 'vitest';
import {
  computeVideoAuthoringStageSize,
  DEFAULT_VIDEO_ASPECT_RATIO,
  VIDEO_AUTHORING_FIT_MAX_WIDTH,
} from './authoringLayout';

describe('computeVideoAuthoringStageSize', () => {
  it('returns the largest 16:9 stage that fits the content width', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 800,
        viewportHeight: 700,
        chromeHeight: 100,
      })
    ).toEqual({ width: 800, height: 450 });
  });

  it('reserves chrome before fitting the stage to the viewport height', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 1_200,
        viewportHeight: 600,
        chromeHeight: 150,
      })
    ).toEqual({ width: 800, height: 450 });
  });

  it('caps fit mode so a very wide rail cannot produce an oversized stage', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 2_000,
        viewportHeight: 2_000,
        chromeHeight: 0,
      })
    ).toEqual({
      width: VIDEO_AUTHORING_FIT_MAX_WIDTH,
      height: VIDEO_AUTHORING_FIT_MAX_WIDTH / DEFAULT_VIDEO_ASPECT_RATIO,
    });
  });

  it('expanded mode restores the full content width', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 2_000,
        viewportHeight: 600,
        chromeHeight: 150,
        mode: 'expanded',
      })
    ).toEqual({ width: 2_000, height: 1_125 });
  });

  it('supports portrait aspect ratios while still respecting the available height', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 800,
        viewportHeight: 700,
        chromeHeight: 100,
        aspectRatio: 9 / 16,
      })
    ).toEqual({ width: 337.5, height: 600 });
  });

  it('falls back to 16:9 for invalid aspect ratios', () => {
    for (const aspectRatio of [0, -1, NaN, Infinity, -Infinity]) {
      expect(
        computeVideoAuthoringStageSize({
          contentWidth: 800,
          viewportHeight: 700,
          chromeHeight: 100,
          aspectRatio,
        })
      ).toEqual({ width: 800, height: 450 });
    }
  });

  it('collapses to zero when no usable fitted space remains', () => {
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: -100,
        viewportHeight: 600,
        chromeHeight: 100,
      })
    ).toEqual({ width: 0, height: 0 });
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 800,
        viewportHeight: 100,
        chromeHeight: 150,
      })
    ).toEqual({ width: 0, height: 0 });
    expect(
      computeVideoAuthoringStageSize({
        contentWidth: 800,
        viewportHeight: NaN,
        chromeHeight: 0,
      })
    ).toEqual({ width: 0, height: 0 });
  });

  it('never emits negative or non-finite dimensions for extreme inputs', () => {
    const cases = [
      computeVideoAuthoringStageSize({
        contentWidth: Number.MAX_VALUE,
        viewportHeight: Number.MAX_VALUE,
        chromeHeight: -Number.MAX_VALUE,
        aspectRatio: Number.MAX_VALUE,
      }),
      computeVideoAuthoringStageSize({
        contentWidth: Number.MAX_VALUE,
        viewportHeight: Number.MAX_VALUE,
        chromeHeight: 0,
        aspectRatio: Number.MIN_VALUE,
        mode: 'expanded',
      }),
      computeVideoAuthoringStageSize({
        contentWidth: Infinity,
        viewportHeight: Infinity,
        chromeHeight: Infinity,
        mode: 'expanded',
      }),
    ];

    for (const size of cases) {
      expect(Number.isFinite(size.width)).toBe(true);
      expect(Number.isFinite(size.height)).toBe(true);
      expect(size.width).toBeGreaterThanOrEqual(0);
      expect(size.height).toBeGreaterThanOrEqual(0);
    }
  });
});
