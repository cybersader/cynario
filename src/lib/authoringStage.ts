/**
 * Pure sizing for an aspect-preserving AUTHORING STAGE — the fitted, fixed-ratio
 * box an authoring surface renders its media into (the Video Mode stage, the
 * Slides Mode deck). Fit mode keeps the complete stage inside the measured
 * preview viewport; expanded mode is the deliberate escape hatch that restores
 * the rail's full content width.
 *
 * This is the ONE fitting mechanism. It started life as the Video stage's
 * `computeVideoAuthoringStageSize` and was lifted here (mode-neutral) so Slides
 * fits the same way instead of growing a second, divergent mechanism.
 * `src/lib/video/authoringLayout.ts` re-exports it under its original
 * video-flavoured names, so the Video call sites are untouched.
 */

/** Standard 16:9 fallback when a caller has no usable ratio of its own. */
export const DEFAULT_STAGE_ASPECT_RATIO = 16 / 9;

/** Keeps a very wide preview rail from making the default authoring stage huge. */
export const AUTHORING_FIT_MAX_WIDTH = 960;

export type AuthoringStageMode = 'fit' | 'expanded';

export interface AuthoringStageLayoutInput {
  contentWidth: number;
  viewportHeight: number;
  chromeHeight: number;
  aspectRatio?: number;
  mode?: AuthoringStageMode;
}

export interface AuthoringStageSize {
  width: number;
  height: number;
}

const MAX_SAFE_LAYOUT_DIMENSION = Number.MAX_SAFE_INTEGER;

function safeDimension(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(value, MAX_SAFE_LAYOUT_DIMENSION);
}

function safeAspectRatio(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : DEFAULT_STAGE_ASPECT_RATIO;
}

/**
 * Compute an aspect-preserving authoring-stage size without reading the DOM.
 *
 * `fit` uses the smaller of the available content width, the fit-mode maximum,
 * and the width implied by the remaining viewport height. `expanded` removes
 * both fit constraints and uses the full content width, allowing the owning
 * scrollport to expose a deliberately larger stage.
 */
export function computeAuthoringStageSize({
  contentWidth,
  viewportHeight,
  chromeHeight,
  aspectRatio,
  mode = 'fit',
}: AuthoringStageLayoutInput): AuthoringStageSize {
  const content = safeDimension(contentWidth);
  const ratio = safeAspectRatio(aspectRatio);

  if (content === 0) return { width: 0, height: 0 };

  if (mode === 'expanded') {
    const expandedHeight = content / ratio;
    if (Number.isFinite(expandedHeight) && expandedHeight <= MAX_SAFE_LAYOUT_DIMENSION) {
      return { width: content, height: expandedHeight };
    }

    // An extreme but finite portrait ratio can overflow division. Scale the
    // same aspect-preserving box down to a finite ceiling instead of emitting ∞.
    const height = MAX_SAFE_LAYOUT_DIMENSION;
    return { width: Math.min(content, height * ratio), height };
  }

  const viewport = safeDimension(viewportHeight);
  const chrome = safeDimension(chromeHeight);
  const availableHeight = Math.max(0, viewport - chrome);
  const widthLimit = Math.min(content, AUTHORING_FIT_MAX_WIDTH);
  const width = Math.min(widthLimit, availableHeight * ratio);

  if (!Number.isFinite(width) || width <= 0) return { width: 0, height: 0 };
  return { width, height: width / ratio };
}

/**
 * Measure authoring controls whose wrapping depends on the fitted stage width.
 * The reserve only grows within one observation cycle so width/height feedback
 * converges; callers restart the cycle when available width or chrome structure
 * changes, allowing the reserve to shrink again after responsive unwrapping.
 */
export function observeConvergentChromeHeight(
  element: HTMLElement,
  onHeight: (height: number) => void,
  initialHeight = 64
): () => void {
  let reserve = initialHeight;
  const measure = () => {
    const measured = Math.ceil(element.getBoundingClientRect().height);
    reserve = Math.max(reserve, measured);
    onHeight(reserve);
  };

  measure();
  if (typeof ResizeObserver === 'undefined') return () => {};
  const observer = new ResizeObserver(measure);
  observer.observe(element);
  return () => observer.disconnect();
}
