import { describe, expect, it } from 'vitest';
import {
  PREVIEW_ZOOM_LEVELS,
  computePreviewFitScale,
  cursorAnchoredPreviewScroll,
  cursorAnchoredPreviewStageScroll,
  stepPreviewZoom,
} from './previewZoom';

describe('Preview zoom contract', () => {
  it('uses only the approved manual levels and clamps at both ends', () => {
    expect(PREVIEW_ZOOM_LEVELS).toEqual([0.5, 0.67, 0.8, 1, 1.25, 1.5, 2]);
    expect(stepPreviewZoom(0.5, -1)).toBe(0.5);
    expect(stepPreviewZoom(0.5, 1)).toBe(0.67);
    expect(stepPreviewZoom(0.9, -1)).toBe(0.8);
    expect(stepPreviewZoom(0.9, 1)).toBe(1);
    expect(stepPreviewZoom(2, 1)).toBe(2);
  });

  it('fits document pipelines by width without enlarging or fitting their full height', () => {
    expect(
      computePreviewFitScale({
        kind: 'document',
        viewportWidth: 600,
        viewportHeight: 200,
        surfaceWidth: 1_200,
      })
    ).toBe(0.5);
    expect(
      computePreviewFitScale({
        kind: 'document',
        viewportWidth: 1_200,
        viewportHeight: 100,
        surfaceWidth: 600,
      })
    ).toBe(1);
  });

  it('contains a fixed stage but ignores prose and controls below the stage', () => {
    expect(
      computePreviewFitScale({
        kind: 'stage',
        viewportWidth: 800,
        viewportHeight: 450,
        surfaceWidth: 800,
        stageExtentWidth: 1_000,
        stageExtentHeight: 900,
      })
    ).toBe(0.5);
    expect(
      computePreviewFitScale({
        kind: 'stage',
        viewportWidth: 1_200,
        viewportHeight: 900,
        surfaceWidth: 800,
        stageExtentWidth: 600,
        stageExtentHeight: 400,
      })
    ).toBe(1);
  });

  it('preserves the content point beneath the cursor', () => {
    expect(
      cursorAnchoredPreviewScroll({
        scrollLeft: 200,
        scrollTop: 300,
        viewportX: 100,
        viewportY: 150,
        oldScale: 1,
        newScale: 2,
      })
    ).toEqual({ scrollLeft: 500, scrollTop: 750 });

    expect(
      cursorAnchoredPreviewScroll({
        scrollLeft: 500,
        scrollTop: 750,
        viewportX: 100,
        viewportY: 150,
        oldScale: 2,
        newScale: 1,
      })
    ).toEqual({ scrollLeft: 200, scrollTop: 300 });
  });

  it('preserves a normalized point on a selectively scaled Slides stage', () => {
    expect(
      cursorAnchoredPreviewStageScroll({
        scrollLeft: 120,
        scrollTop: 90,
        viewportX: 300,
        viewportY: 200,
        beforeStageX: 40,
        beforeStageY: 20,
        beforeStageWidth: 800,
        beforeStageHeight: 450,
        afterStageX: 40,
        afterStageY: 20,
        afterStageWidth: 600,
        afterStageHeight: 337.5,
      })
    ).toEqual({ scrollLeft: 55, scrollTop: 45 });
  });
});
