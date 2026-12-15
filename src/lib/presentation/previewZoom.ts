export const PREVIEW_ZOOM_LEVELS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const;

export type PreviewZoomLevel = (typeof PREVIEW_ZOOM_LEVELS)[number];
export type PreviewFitKind = 'document' | 'stage';

export interface PreviewFitInput {
  kind: PreviewFitKind;
  viewportWidth: number;
  viewportHeight: number;
  surfaceWidth: number;
  stageExtentWidth?: number;
  stageExtentHeight?: number;
}

export interface PreviewScrollAnchor {
  scrollLeft: number;
  scrollTop: number;
  viewportX: number;
  viewportY: number;
  oldScale: number;
  newScale: number;
}

export interface PreviewStageVisualAnchor {
  scrollLeft: number;
  scrollTop: number;
  viewportX: number;
  viewportY: number;
  beforeStageX: number;
  beforeStageY: number;
  beforeStageWidth: number;
  beforeStageHeight: number;
  afterStageX: number;
  afterStageY: number;
  afterStageWidth: number;
  afterStageHeight: number;
}

function positiveFinite(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** Step to one of the exact inspection levels, never an interpolated value. */
export function stepPreviewZoom(current: number, direction: -1 | 1): PreviewZoomLevel {
  if (direction > 0) {
    return (
      PREVIEW_ZOOM_LEVELS.find((level) => level > current + Number.EPSILON) ??
      PREVIEW_ZOOM_LEVELS.at(-1)!
    );
  }

  for (let index = PREVIEW_ZOOM_LEVELS.length - 1; index >= 0; index -= 1) {
    const level = PREVIEW_ZOOM_LEVELS[index]!;
    if (level < current - Number.EPSILON) return level;
  }
  return PREVIEW_ZOOM_LEVELS[0];
}

/**
 * Fit never enlarges the Scenario surface. Documents fit width and keep vertical
 * scrolling. Fixed-stage Modes additionally contain the stage extent while
 * leaving prose and affordances below it available to the owning scrollport.
 */
export function computePreviewFitScale(input: PreviewFitInput): number {
  const viewportWidth = positiveFinite(input.viewportWidth);
  const viewportHeight = positiveFinite(input.viewportHeight);
  const surfaceWidth = positiveFinite(input.surfaceWidth);
  if (!viewportWidth || !surfaceWidth) return 1;

  const widthScale = viewportWidth / surfaceWidth;
  if (input.kind === 'document') return Math.min(1, widthScale);

  const stageWidth = positiveFinite(input.stageExtentWidth ?? 0);
  const stageHeight = positiveFinite(input.stageExtentHeight ?? 0);
  if (!stageWidth || !stageHeight || !viewportHeight) return Math.min(1, widthScale);

  return Math.min(1, widthScale, viewportWidth / stageWidth, viewportHeight / stageHeight);
}

/** Keep the same unscaled content point beneath the Preview cursor after zoom. */
export function cursorAnchoredPreviewScroll(anchor: PreviewScrollAnchor): {
  scrollLeft: number;
  scrollTop: number;
} {
  const oldScale = positiveFinite(anchor.oldScale) || 1;
  const newScale = positiveFinite(anchor.newScale) || oldScale;
  const contentX = (Math.max(0, anchor.scrollLeft) + anchor.viewportX) / oldScale;
  const contentY = (Math.max(0, anchor.scrollTop) + anchor.viewportY) / oldScale;
  return {
    scrollLeft: Math.max(0, contentX * newScale - anchor.viewportX),
    scrollTop: Math.max(0, contentY * newScale - anchor.viewportY),
  };
}

/**
 * Slides scales only its trusted deck stage; ThemeScope padding and host navigation
 * remain unscaled. Preserve the cursor's normalized point on that visual stage by
 * applying its measured before/after delta instead of whole-surface scale math.
 */
export function cursorAnchoredPreviewStageScroll(anchor: PreviewStageVisualAnchor): {
  scrollLeft: number;
  scrollTop: number;
} {
  const beforeWidth = positiveFinite(anchor.beforeStageWidth);
  const beforeHeight = positiveFinite(anchor.beforeStageHeight);
  const afterWidth = positiveFinite(anchor.afterStageWidth);
  const afterHeight = positiveFinite(anchor.afterStageHeight);
  if (!beforeWidth || !beforeHeight || !afterWidth || !afterHeight) {
    return {
      scrollLeft: Math.max(0, anchor.scrollLeft),
      scrollTop: Math.max(0, anchor.scrollTop),
    };
  }

  const normalizedX = (anchor.viewportX - anchor.beforeStageX) / beforeWidth;
  const normalizedY = (anchor.viewportY - anchor.beforeStageY) / beforeHeight;
  const afterPointX = anchor.afterStageX + normalizedX * afterWidth;
  const afterPointY = anchor.afterStageY + normalizedY * afterHeight;
  return {
    scrollLeft: Math.max(0, anchor.scrollLeft + afterPointX - anchor.viewportX),
    scrollTop: Math.max(0, anchor.scrollTop + afterPointY - anchor.viewportY),
  };
}
