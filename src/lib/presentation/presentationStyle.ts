import type {
  ResolvedDecisionPresentation,
  ResolvedMediaPresentation,
  ResolvedReadingPresentation,
} from './presentationSettings';
import type {
  MediaPresentationAspect,
  MediaPresentationFit,
  MediaPresentationHeight,
  ReadingPresentationSpacing,
  ReadingPresentationTextSize,
  ReadingPresentationWidth,
} from '@/types/scenario';

export const DECISION_PRESENTATION_WIDTH_CAPS = {
  narrow: '34rem',
  comfortable: '42rem',
  wide: '54rem',
} as const;

/** The reading track's measure. `full` removes the cap rather than widening it further. */
export const READING_PRESENTATION_WIDTH_CAPS = {
  narrow: '34rem',
  comfortable: '42rem',
  wide: '54rem',
  full: '100%',
} as const;

/**
 * Type scale for the reading track. A multiplier applied to the track's own
 * prose font-size — never `zoom`, never `transform: scale`, never a root
 * font-size reset, so browser zoom and OS text sizing still compose on top.
 */
export const READING_TEXT_SCALES = {
  compact: 0.9375,
  default: 1,
  large: 1.125,
  'x-large': 1.25,
} as const;

/** Line height for the reading track. `default` is Tailwind prose's own 1.75. */
export const READING_LEADINGS = {
  tight: 1.5,
  default: 1.75,
  loose: 1.9,
} as const;

/** Explicit reserved ratios. `auto` reserves nothing and lets the media keep its own. */
export const MEDIA_ASPECT_RATIOS: Record<MediaPresentationAspect, string | null> = {
  auto: null,
  '16:9': '16 / 9',
  '4:3': '4 / 3',
  '1:1': '1 / 1',
};

/**
 * The share of MEASURED available space a media stage may occupy.
 *
 * `default` is `null` on purpose: it emits no cap at all, which is exactly what
 * every scenario authored before this vocabulary existed already does. A number
 * here would be a new opinion applied retroactively.
 */
export const MEDIA_HEIGHT_SHARES: Record<MediaPresentationHeight, number | null> = {
  short: 0.45,
  default: null,
  tall: 0.85,
  fill: 1,
};

export interface PresentationStyleProjection {
  mode: 'decision' | 'other';
  width: 'narrow' | 'comfortable' | 'wide';
  density: 'compact' | 'relaxed';
  placement: 'docked' | 'after-content';
  trackMaxWidth: string;
  trackPaddingBlock: string;
  sectionGap: string;
  controlGap: string;
  /** Resolved cross-Mode values, for data attributes and authoring readback. */
  readingWidth: ReadingPresentationWidth;
  readingTextSize: ReadingPresentationTextSize;
  readingSpacing: ReadingPresentationSpacing;
  mediaFit: MediaPresentationFit;
  mediaAspect: MediaPresentationAspect;
  mediaHeight: MediaPresentationHeight;
  /** Resolved px cap for the media stage, or null when uncapped. */
  mediaMaxHeightPx: number | null;
  style: string;
}

export interface PresentationStyleExtras {
  reading?: ResolvedReadingPresentation | null;
  media?: ResolvedMediaPresentation | null;
  /**
   * Available space for a media stage, in CSS pixels, as measured from the
   * SCROLLPORT the stage sits in — never from the stage itself. Null/0 when
   * nothing has been measured yet (SSR, no ResizeObserver, hidden container),
   * in which case no height cap is emitted and the pre-existing layout stands.
   */
  availableMediaHeightPx?: number | null;
}

/**
 * Convert the resolved presentation contract into the one trusted style vocabulary
 * shared by Player and Preview. Values are closed constants, never authored CSS.
 *
 * Precedence, pinned here rather than left to resolution order: in Decision Mode
 * the track measure comes from the existing `decision.width`, so an authored
 * Decision setting keeps working and the cross-Mode `reading.width` cannot
 * silently restyle it. Every other Mode takes its measure from `reading.width`,
 * whose product default reproduces the cap this function has always applied.
 */
export function projectPresentationStyle(
  resolved: ResolvedDecisionPresentation | null,
  extras?: PresentationStyleExtras
): PresentationStyleProjection {
  const width = resolved?.width.value ?? 'wide';
  const density = resolved?.density.value ?? 'relaxed';
  const placement = resolved?.placement.value ?? 'after-content';

  const readingWidth = extras?.reading?.width.value ?? 'wide';
  const readingTextSize = extras?.reading?.textSize.value ?? 'default';
  const readingSpacing = extras?.reading?.spacing.value ?? 'default';
  const mediaFit = extras?.media?.fit.value ?? 'contain';
  const mediaAspect = extras?.media?.aspect.value ?? 'auto';
  const mediaHeight = extras?.media?.height.value ?? 'default';

  const trackMaxWidth = resolved
    ? DECISION_PRESENTATION_WIDTH_CAPS[width]
    : READING_PRESENTATION_WIDTH_CAPS[readingWidth];
  const trackPaddingBlock = density === 'compact' ? '0.875rem' : '1.5rem';
  const sectionGap = density === 'compact' ? '0.75rem' : '1.5rem';
  const controlGap = density === 'compact' ? '0.5rem' : '0.75rem';

  const share = MEDIA_HEIGHT_SHARES[mediaHeight];
  const available = extras?.availableMediaHeightPx;
  const mediaMaxHeightPx =
    share !== null && typeof available === 'number' && Number.isFinite(available) && available > 0
      ? Math.max(1, Math.round(available * share))
      : null;

  const aspectRatio = MEDIA_ASPECT_RATIOS[mediaAspect];

  const declarations = [
    `--cy-presentation-track-max:${trackMaxWidth}`,
    `--cy-presentation-track-pad-block:${trackPaddingBlock}`,
    `--cy-presentation-section-gap:${sectionGap}`,
    `--cy-presentation-control-gap:${controlGap}`,
    `--cy-presentation-reading-scale:${READING_TEXT_SCALES[readingTextSize]}`,
    `--cy-presentation-reading-leading:${READING_LEADINGS[readingSpacing]}`,
    `--cy-presentation-media-fit:${mediaFit}`,
  ];
  // Emitted only when the author asked for them, so an unauthored scenario
  // carries no media declarations at all and renders exactly as it did before.
  if (aspectRatio !== null) declarations.push(`--cy-presentation-media-aspect:${aspectRatio}`);
  if (mediaMaxHeightPx !== null) {
    declarations.push(`--cy-presentation-media-max-h:${mediaMaxHeightPx}px`);
  }

  return {
    mode: resolved ? 'decision' : 'other',
    width,
    density,
    placement,
    trackMaxWidth,
    trackPaddingBlock,
    sectionGap,
    controlGap,
    readingWidth,
    readingTextSize,
    readingSpacing,
    mediaFit,
    mediaAspect,
    mediaHeight,
    mediaMaxHeightPx,
    style: declarations.join(';'),
  };
}
