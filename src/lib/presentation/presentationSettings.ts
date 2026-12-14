import type {
  DecisionPresentationDensity,
  DecisionPresentationPlacement,
  DecisionPresentationV1,
  DecisionPresentationWidth,
  MediaPresentationAspect,
  MediaPresentationFit,
  MediaPresentationHeight,
  MediaPresentationV1,
  ReadingPresentationSpacing,
  ReadingPresentationTextSize,
  ReadingPresentationV1,
  ReadingPresentationWidth,
  ScenarioPresentationByMode,
} from '@/types/scenario';
import { resolveScenarioTheme, type ScenarioTheme } from '@/lib/theme/scenarioTheme';
import type { PresentationOperationPatch } from '@/types/operations';

export type {
  DecisionPresentationOperationPatch,
  ReadingPresentationOperationPatch,
  MediaPresentationOperationPatch,
  PresentationOperationPatch,
  PresentationPatchMode,
} from '@/types/operations';

export const DECISION_PRESENTATION_WIDTHS = ['narrow', 'comfortable', 'wide'] as const;
export const DECISION_PRESENTATION_DENSITIES = ['compact', 'relaxed'] as const;
export const DECISION_PRESENTATION_PLACEMENTS = ['docked', 'after-content'] as const;

export const READING_PRESENTATION_WIDTHS = ['narrow', 'comfortable', 'wide', 'full'] as const;
export const READING_PRESENTATION_TEXT_SIZES = ['compact', 'default', 'large', 'x-large'] as const;
export const READING_PRESENTATION_SPACINGS = ['tight', 'default', 'loose'] as const;

export const MEDIA_PRESENTATION_FITS = ['contain', 'cover'] as const;
export const MEDIA_PRESENTATION_ASPECTS = ['auto', '16:9', '4:3', '1:1'] as const;
export const MEDIA_PRESENTATION_HEIGHTS = ['short', 'default', 'tall', 'fill'] as const;

export const PRODUCT_DECISION_PRESENTATION = {
  width: 'comfortable',
  density: 'relaxed',
  placement: 'after-content',
} as const satisfies Required<Omit<DecisionPresentationV1, 'v'>>;

/**
 * Product reading defaults. `width: 'wide'` is NOT a new opinion — it is the
 * cap `projectPresentationStyle` has always applied to a non-Decision Mode, so
 * an unauthored scenario renders exactly as it did before this vocabulary
 * existed.
 */
export const PRODUCT_READING_PRESENTATION = {
  width: 'wide',
  textSize: 'default',
  spacing: 'default',
} as const satisfies Required<Omit<ReadingPresentationV1, 'v'>>;

/** Product media defaults: never crop, never reserve a box, never cap height. */
export const PRODUCT_MEDIA_PRESENTATION = {
  fit: 'contain',
  aspect: 'auto',
  height: 'default',
} as const satisfies Required<Omit<MediaPresentationV1, 'v'>>;

export type PresentationProvenance =
  | 'product'
  | 'user'
  | 'legacy-theme'
  | 'scenario'
  | 'scene'
  | 'participant';

export interface ResolvedPresentationField<T> {
  value: T;
  source: PresentationProvenance;
}

export interface ResolvedDecisionPresentation {
  mode: 'decision';
  width: ResolvedPresentationField<DecisionPresentationWidth>;
  density: ResolvedPresentationField<DecisionPresentationDensity>;
  placement: ResolvedPresentationField<DecisionPresentationPlacement>;
}

/** Cross-Mode prose resolution. Unlike Decision, it is never null — every Mode has a reading track. */
export interface ResolvedReadingPresentation {
  width: ResolvedPresentationField<ReadingPresentationWidth>;
  textSize: ResolvedPresentationField<ReadingPresentationTextSize>;
  spacing: ResolvedPresentationField<ReadingPresentationSpacing>;
}

export interface ResolvedMediaPresentation {
  fit: ResolvedPresentationField<MediaPresentationFit>;
  aspect: ResolvedPresentationField<MediaPresentationAspect>;
  height: ResolvedPresentationField<MediaPresentationHeight>;
}

/**
 * Slides framing. `fit` keeps 16:9 (Keep shape), `readable` fills the page
 * (Fill page), and `fit-all` picks the largest frame that needs no page scroll
 * and then shrinks the slide content so nothing inside needs scrolling (Fit all).
 */
export type SlidesDisplayLayout = 'readable' | 'fit' | 'fit-all';

export function isSlidesDisplayLayout(value: unknown): value is SlidesDisplayLayout {
  return value === 'readable' || value === 'fit' || value === 'fit-all';
}
export type DecisionChoiceLayout = 'list' | 'cards';

/** Runtime Slides framing when the viewer never chose: the whole 16:9 slide fits the window. */
export const DEFAULT_SLIDES_DISPLAY_LAYOUT: SlidesDisplayLayout = 'fit';

export type ViewerTextSize = 'standard' | 'large' | 'extra-large';
type TextOverride = Exclude<ViewerTextSize, 'standard'>;
function isTextOverride(value: unknown): value is TextOverride {
  return value === 'large' || value === 'extra-large';
}
export type RoomLayout = 'reading' | 'blended' | 'authored';
export const DEFAULT_PLAYER_LAYOUT = 'wide';

export interface ParticipantComfortV1 {
  /** Reading is explicit Standard. Legacy blended is Wide with app slide colors. */
  room?: RoomLayout;
  slideColors?: 'app';
  v: 1;
  enabled: boolean;
  decision?: {
    width?: DecisionPresentationWidth;
    density?: DecisionPresentationDensity;
    textSize?: TextOverride;
    /** Browser-local rendering of unplaced choices; not an authored Mode knob. */
    choiceLayout?: DecisionChoiceLayout;
  };
  /** Viewer-only outer framing; never an authored presentation setting. */
  slides?: { layout?: SlidesDisplayLayout; textSize?: TextOverride };
}

export interface ParticipantComfortPatch {
  decisionTextSize?: ViewerTextSize;
  slidesTextSize?: ViewerTextSize;
  /** Null clears the layout override without changing slide colors. */
  room?: RoomLayout | null;
  slideColors?: 'slide' | 'app';
  width?: DecisionPresentationWidth | null;
  density?: DecisionPresentationDensity | null;
  slidesLayout?: SlidesDisplayLayout | null;
  choiceLayout?: DecisionChoiceLayout | null;
}

export interface ResolvePresentationInput {
  mode: unknown;
  userDefaults?: ScenarioPresentationByMode;
  scenarioDefaults?: ScenarioPresentationByMode;
  sceneOverrides?: ScenarioPresentationByMode;
  legacyTheme?: ScenarioTheme;
  participantComfort?: ParticipantComfortV1;
}

const PRESENTATION_MODE_KEYS = ['decision', 'reading', 'media'] as const;
const DECISION_KEYS = ['v', 'width', 'density', 'placement'] as const;
const READING_KEYS = ['v', 'width', 'textSize', 'spacing'] as const;
const MEDIA_KEYS = ['v', 'fit', 'aspect', 'height'] as const;
const PARTICIPANT_COMFORT_KEYS = [
  'v',
  'enabled',
  'decision',
  'slides',
  'room',
  'slideColors',
] as const;
const PARTICIPANT_DECISION_KEYS = ['width', 'density', 'choiceLayout', 'textSize'] as const;
const PATCH_KEYS = ['width', 'density', 'placement'] as const;
const READING_PATCH_KEYS = ['width', 'textSize', 'spacing'] as const;
const MEDIA_PATCH_KEYS = ['fit', 'aspect', 'height'] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const known = new Set(allowed);
  return Object.keys(value).every((key) => known.has(key));
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function isDecisionPresentationWidth(value: unknown): value is DecisionPresentationWidth {
  return DECISION_PRESENTATION_WIDTHS.includes(value as DecisionPresentationWidth);
}

export function isDecisionPresentationDensity(
  value: unknown
): value is DecisionPresentationDensity {
  return DECISION_PRESENTATION_DENSITIES.includes(value as DecisionPresentationDensity);
}

export function isDecisionPresentationPlacement(
  value: unknown
): value is DecisionPresentationPlacement {
  return DECISION_PRESENTATION_PLACEMENTS.includes(value as DecisionPresentationPlacement);
}

export function isReadingPresentationWidth(value: unknown): value is ReadingPresentationWidth {
  return READING_PRESENTATION_WIDTHS.includes(value as ReadingPresentationWidth);
}

export function isReadingPresentationTextSize(
  value: unknown
): value is ReadingPresentationTextSize {
  return READING_PRESENTATION_TEXT_SIZES.includes(value as ReadingPresentationTextSize);
}

export function isReadingPresentationSpacing(value: unknown): value is ReadingPresentationSpacing {
  return READING_PRESENTATION_SPACINGS.includes(value as ReadingPresentationSpacing);
}

export function isMediaPresentationFit(value: unknown): value is MediaPresentationFit {
  return MEDIA_PRESENTATION_FITS.includes(value as MediaPresentationFit);
}

export function isMediaPresentationAspect(value: unknown): value is MediaPresentationAspect {
  return MEDIA_PRESENTATION_ASPECTS.includes(value as MediaPresentationAspect);
}

export function isMediaPresentationHeight(value: unknown): value is MediaPresentationHeight {
  return MEDIA_PRESENTATION_HEIGHTS.includes(value as MediaPresentationHeight);
}

/** Strict authored-data validation. Unknown aspect keys, keys, versions, and enums are refused. */
export function presentationByModeProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, PRESENTATION_MODE_KEYS)) return 'has an unknown Mode key';

  const decision = value.decision;
  if (decision !== undefined) {
    if (!isPlainObject(decision)) return 'decision must be an object';
    if (!hasExactKeys(decision, DECISION_KEYS)) return 'decision has an unknown key';
    if (decision.v !== 1) return 'decision.v must be 1';
    if (decision.width !== undefined && !isDecisionPresentationWidth(decision.width)) {
      return 'decision.width must be "narrow", "comfortable", or "wide"';
    }
    if (decision.density !== undefined && !isDecisionPresentationDensity(decision.density)) {
      return 'decision.density must be "compact" or "relaxed"';
    }
    if (decision.placement !== undefined && !isDecisionPresentationPlacement(decision.placement)) {
      return 'decision.placement must be "docked" or "after-content"';
    }
  }

  const reading = value.reading;
  if (reading !== undefined) {
    if (!isPlainObject(reading)) return 'reading must be an object';
    if (!hasExactKeys(reading, READING_KEYS)) return 'reading has an unknown key';
    if (reading.v !== 1) return 'reading.v must be 1';
    if (reading.width !== undefined && !isReadingPresentationWidth(reading.width)) {
      return 'reading.width must be "narrow", "comfortable", "wide", or "full"';
    }
    if (reading.textSize !== undefined && !isReadingPresentationTextSize(reading.textSize)) {
      return 'reading.textSize must be "compact", "default", "large", or "x-large"';
    }
    if (reading.spacing !== undefined && !isReadingPresentationSpacing(reading.spacing)) {
      return 'reading.spacing must be "tight", "default", or "loose"';
    }
  }

  const media = value.media;
  if (media !== undefined) {
    if (!isPlainObject(media)) return 'media must be an object';
    if (!hasExactKeys(media, MEDIA_KEYS)) return 'media has an unknown key';
    if (media.v !== 1) return 'media.v must be 1';
    if (media.fit !== undefined && !isMediaPresentationFit(media.fit)) {
      return 'media.fit must be "contain" or "cover"';
    }
    if (media.aspect !== undefined && !isMediaPresentationAspect(media.aspect)) {
      return 'media.aspect must be "auto", "16:9", "4:3", or "1:1"';
    }
    if (media.height !== undefined && !isMediaPresentationHeight(media.height)) {
      return 'media.height must be "short", "default", "tall", or "fill"';
    }
  }

  return null;
}

/**
 * Load/browser normalization. A malformed contract is dropped whole; a valid
 * but empty aspect is pruned so current writers never emit empty containers.
 * Each aspect key is pruned independently — an empty `reading` must not take a
 * populated `decision` down with it.
 */
export function normalizePresentationByMode(
  value: unknown
): ScenarioPresentationByMode | undefined {
  if (presentationByModeProblem(value) !== null || !isPlainObject(value)) return undefined;

  const result: ScenarioPresentationByMode = {};

  const rawDecision = value.decision;
  if (isPlainObject(rawDecision)) {
    const decision: DecisionPresentationV1 = { v: 1 };
    if (isDecisionPresentationWidth(rawDecision.width)) decision.width = rawDecision.width;
    if (isDecisionPresentationDensity(rawDecision.density)) decision.density = rawDecision.density;
    if (isDecisionPresentationPlacement(rawDecision.placement)) {
      decision.placement = rawDecision.placement;
    }
    if (
      decision.width !== undefined ||
      decision.density !== undefined ||
      decision.placement !== undefined
    ) {
      result.decision = decision;
    }
  }

  const rawReading = value.reading;
  if (isPlainObject(rawReading)) {
    const reading: ReadingPresentationV1 = { v: 1 };
    if (isReadingPresentationWidth(rawReading.width)) reading.width = rawReading.width;
    if (isReadingPresentationTextSize(rawReading.textSize)) reading.textSize = rawReading.textSize;
    if (isReadingPresentationSpacing(rawReading.spacing)) reading.spacing = rawReading.spacing;
    if (
      reading.width !== undefined ||
      reading.textSize !== undefined ||
      reading.spacing !== undefined
    ) {
      result.reading = reading;
    }
  }

  const rawMedia = value.media;
  if (isPlainObject(rawMedia)) {
    const media: MediaPresentationV1 = { v: 1 };
    if (isMediaPresentationFit(rawMedia.fit)) media.fit = rawMedia.fit;
    if (isMediaPresentationAspect(rawMedia.aspect)) media.aspect = rawMedia.aspect;
    if (isMediaPresentationHeight(rawMedia.height)) media.height = rawMedia.height;
    if (media.fit !== undefined || media.aspect !== undefined || media.height !== undefined) {
      result.media = media;
    }
  }

  return Object.keys(result).length === 0 ? undefined : result;
}

/** Browser-local author defaults use the same partial Decision vocabulary. */
export function normalizeUserPresentationDefaults(
  value: unknown
): ScenarioPresentationByMode | undefined {
  return normalizePresentationByMode(value);
}

export function participantComfortProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, PARTICIPANT_COMFORT_KEYS)) return 'has an unknown key';
  if (value.v !== 1) return 'v must be 1';
  if (typeof value.enabled !== 'boolean') return 'enabled must be boolean';
  if (value.slideColors !== undefined && value.slideColors !== 'app') return 'invalid slide colors';
  if (
    value.room !== undefined &&
    value.room !== 'reading' &&
    value.room !== 'blended' &&
    value.room !== 'authored'
  ) {
    return 'room must be reading, blended, or authored';
  }
  if (value.slides !== undefined) {
    if (!isPlainObject(value.slides)) return 'slides must be an object';
    if (value.slides.textSize !== undefined && !isTextOverride(value.slides.textSize))
      return 'invalid Slides text size';
    if (!hasExactKeys(value.slides, ['layout', 'textSize'])) return 'slides has an unknown key';
    if (value.slides.layout !== undefined && !isSlidesDisplayLayout(value.slides.layout)) {
      return 'slides.layout must be "readable", "fit", or "fit-all"';
    }
  }
  if (value.decision === undefined) return null;
  if (!isPlainObject(value.decision)) return 'decision must be an object';
  if (value.decision.textSize !== undefined && !isTextOverride(value.decision.textSize))
    return 'invalid Decision text size';
  if (!hasExactKeys(value.decision, PARTICIPANT_DECISION_KEYS)) {
    return 'decision has an unknown key';
  }
  if (value.decision.width !== undefined && !isDecisionPresentationWidth(value.decision.width)) {
    return 'decision.width must be "narrow", "comfortable", or "wide"';
  }
  if (
    value.decision.density !== undefined &&
    !isDecisionPresentationDensity(value.decision.density)
  ) {
    return 'decision.density must be "compact" or "relaxed"';
  }
  if (
    value.decision.choiceLayout !== undefined &&
    value.decision.choiceLayout !== 'list' &&
    value.decision.choiceLayout !== 'cards'
  ) {
    return 'decision.choiceLayout must be "list" or "cards"';
  }
  return null;
}

/** Malformed participant comfort fails closed to disabled and carries no overrides. */
export function normalizeParticipantComfort(value: unknown): ParticipantComfortV1 {
  if (participantComfortProblem(value) !== null || !isPlainObject(value)) {
    return { v: 1, enabled: false };
  }
  const normalized: ParticipantComfortV1 = { v: 1, enabled: value.enabled as boolean };
  if (value.room === 'reading') normalized.room = 'reading';
  else if (value.room === 'blended' || value.room === 'authored') normalized.room = 'authored';
  if (value.slideColors === 'app' || value.room === 'blended') normalized.slideColors = 'app';
  if (isPlainObject(value.slides) && isSlidesDisplayLayout(value.slides.layout)) {
    normalized.slides = { layout: value.slides.layout };
  }
  if (isPlainObject(value.slides) && isTextOverride(value.slides.textSize)) {
    normalized.slides = { ...normalized.slides, textSize: value.slides.textSize };
  }
  if (isPlainObject(value.decision)) {
    const decision: NonNullable<ParticipantComfortV1['decision']> = {};
    if (isTextOverride(value.decision.textSize)) decision.textSize = value.decision.textSize;
    if (isDecisionPresentationWidth(value.decision.width)) decision.width = value.decision.width;
    if (isDecisionPresentationDensity(value.decision.density)) {
      decision.density = value.decision.density;
    }
    if (value.decision.choiceLayout === 'list' || value.decision.choiceLayout === 'cards') {
      decision.choiceLayout = value.decision.choiceLayout;
    }
    if (
      decision.width !== undefined ||
      decision.density !== undefined ||
      decision.choiceLayout !== undefined ||
      decision.textSize !== undefined
    ) {
      normalized.decision = decision;
    }
  }
  return normalized;
}

/**
 * The viewer's effective Slides framing. Fit is the default; only an enabled,
 * explicitly saved choice (normally Readable) changes it.
 */
export function resolveSlidesDisplayLayout(value: unknown): SlidesDisplayLayout {
  const comfort = normalizeParticipantComfort(value);
  return comfort.enabled
    ? (comfort.slides?.layout ?? DEFAULT_SLIDES_DISPLAY_LAYOUT)
    : DEFAULT_SLIDES_DISPLAY_LAYOUT;
}

/** Effective layout for surfaces that offer the ordinary Player View menu. */
export function resolvePlayerLayout(comfort: ParticipantComfortV1): 'standard' | 'wide' {
  return comfort.enabled && comfort.room === 'reading' ? 'standard' : DEFAULT_PLAYER_LAYOUT;
}

/** Stacked choices remain the default unless this browser explicitly opts into Cards. */
export function resolveDecisionChoiceLayout(value: unknown): DecisionChoiceLayout {
  const comfort = normalizeParticipantComfort(value);
  return comfort.enabled ? (comfort.decision?.choiceLayout ?? 'list') : 'list';
}

/**
 * Apply one browser-local participant comfort change. Disabled state is dormant,
 * never a hidden source: the first new override starts from clean Mode objects.
 * Resetting one Mode preserves the other. Removing the final field disables and
 * prunes the overlay; default Fit Slides framing needs no override, while an
 * explicit Readable choice is saved.
 */
export function applyParticipantComfortPatch(
  current: unknown,
  patch: ParticipantComfortPatch
): ParticipantComfortV1 {
  const normalized = normalizeParticipantComfort(current);
  const decision: NonNullable<ParticipantComfortV1['decision']> = normalized.enabled
    ? { ...normalized.decision }
    : {};

  if (hasOwn(patch, 'width')) {
    if (patch.width === null || patch.width === undefined) delete decision.width;
    else if (isDecisionPresentationWidth(patch.width)) decision.width = patch.width;
  }
  if (hasOwn(patch, 'density')) {
    if (patch.density === null || patch.density === undefined) delete decision.density;
    else if (isDecisionPresentationDensity(patch.density)) decision.density = patch.density;
  }

  if (hasOwn(patch, 'choiceLayout')) {
    if (patch.choiceLayout === 'cards') decision.choiceLayout = 'cards';
    else if (patch.choiceLayout === 'list' || patch.choiceLayout == null)
      delete decision.choiceLayout;
  }

  if (isTextOverride(patch.decisionTextSize)) decision.textSize = patch.decisionTextSize;
  else if (patch.decisionTextSize === 'standard') delete decision.textSize;
  const slidesTextSize =
    patch.slidesTextSize ?? (normalized.enabled ? normalized.slides?.textSize : undefined);
  const hasSlidesText = isTextOverride(slidesTextSize);
  const savedSlidesLayout = normalized.enabled ? normalized.slides?.layout : undefined;
  let slidesLayout: 'readable' | 'fit-all' | undefined =
    savedSlidesLayout === 'readable' || savedSlidesLayout === 'fit-all'
      ? savedSlidesLayout
      : undefined;
  if (hasOwn(patch, 'slidesLayout')) {
    if (patch.slidesLayout === 'readable' || patch.slidesLayout === 'fit-all') {
      slidesLayout = patch.slidesLayout;
    } else if (patch.slidesLayout === 'fit' || patch.slidesLayout == null) {
      slidesLayout = undefined;
    }
  }
  const explicitSlidesLayout = slidesLayout !== undefined;
  const hasDecision =
    decision.width !== undefined ||
    decision.density !== undefined ||
    decision.choiceLayout !== undefined ||
    decision.textSize !== undefined;
  const room =
    patch.room === null
      ? undefined
      : (patch.room ?? (normalized.enabled ? normalized.room : undefined));
  const savedRoom = room === 'blended' ? 'authored' : room;
  const slideColors =
    patch.slideColors ??
    (room === 'blended' ? 'app' : normalized.enabled ? normalized.slideColors : undefined);
  return {
    v: 1,
    enabled:
      hasDecision || explicitSlidesLayout || hasSlidesText || !!savedRoom || slideColors === 'app',
    ...(savedRoom ? { room: savedRoom } : {}),
    ...(slideColors === 'app' ? { slideColors } : {}),
    ...(hasDecision ? { decision } : {}),
    ...(explicitSlidesLayout || hasSlidesText
      ? {
          slides: {
            ...(slidesLayout ? { layout: slidesLayout } : {}),
            ...(hasSlidesText ? { textSize: slidesTextSize } : {}),
          },
        }
      : {}),
  };
}

export function decisionPresentationPatchProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, PATCH_KEYS)) return 'has an unknown key';
  if (Object.keys(value).length === 0) return 'must change at least one field';
  if (hasOwn(value, 'width') && value.width !== null && !isDecisionPresentationWidth(value.width)) {
    return 'width must be null, "narrow", "comfortable", or "wide"';
  }
  if (
    hasOwn(value, 'density') &&
    value.density !== null &&
    !isDecisionPresentationDensity(value.density)
  ) {
    return 'density must be null, "compact", or "relaxed"';
  }
  if (
    hasOwn(value, 'placement') &&
    value.placement !== null &&
    !isDecisionPresentationPlacement(value.placement)
  ) {
    return 'placement must be null, "docked", or "after-content"';
  }
  return null;
}

export function readingPresentationPatchProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, READING_PATCH_KEYS)) return 'has an unknown key';
  if (Object.keys(value).length === 0) return 'must change at least one field';
  if (hasOwn(value, 'width') && value.width !== null && !isReadingPresentationWidth(value.width)) {
    return 'width must be null, "narrow", "comfortable", "wide", or "full"';
  }
  if (
    hasOwn(value, 'textSize') &&
    value.textSize !== null &&
    !isReadingPresentationTextSize(value.textSize)
  ) {
    return 'textSize must be null, "compact", "default", "large", or "x-large"';
  }
  if (
    hasOwn(value, 'spacing') &&
    value.spacing !== null &&
    !isReadingPresentationSpacing(value.spacing)
  ) {
    return 'spacing must be null, "tight", "default", or "loose"';
  }
  return null;
}

export function mediaPresentationPatchProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, MEDIA_PATCH_KEYS)) return 'has an unknown key';
  if (Object.keys(value).length === 0) return 'must change at least one field';
  if (hasOwn(value, 'fit') && value.fit !== null && !isMediaPresentationFit(value.fit)) {
    return 'fit must be null, "contain", or "cover"';
  }
  if (
    hasOwn(value, 'aspect') &&
    value.aspect !== null &&
    !isMediaPresentationAspect(value.aspect)
  ) {
    return 'aspect must be null, "auto", "16:9", "4:3", or "1:1"';
  }
  if (
    hasOwn(value, 'height') &&
    value.height !== null &&
    !isMediaPresentationHeight(value.height)
  ) {
    return 'height must be null, "short", "default", "tall", or "fill"';
  }
  return null;
}

export function presentationOperationPatchProblem(value: unknown): string | null {
  if (!isPlainObject(value)) return 'must be an object';
  if (!hasExactKeys(value, ['mode', 'updates'])) return 'has an unknown key';
  if (value.mode === 'decision') return decisionPresentationPatchProblem(value.updates);
  if (value.mode === 'reading') return readingPresentationPatchProblem(value.updates);
  if (value.mode === 'media') return mediaPresentationPatchProblem(value.updates);
  return 'mode must be "decision", "reading", or "media"';
}

/**
 * Apply one field patch to its aspect and prune empty aspect/root containers.
 * Aspects the patch does not name are carried through untouched — a reading
 * patch must never silently erase an authored Decision override.
 */
export function applyPresentationOperationPatch(
  current: ScenarioPresentationByMode | undefined,
  patch: PresentationOperationPatch
): ScenarioPresentationByMode | undefined {
  if (presentationOperationPatchProblem(patch) !== null)
    return normalizePresentationByMode(current);

  const normalized = normalizePresentationByMode(current);
  const result: ScenarioPresentationByMode = { ...normalized };

  if (patch.mode === 'decision') {
    const decision: DecisionPresentationV1 = { ...(normalized?.decision ?? { v: 1 }), v: 1 };
    for (const key of PATCH_KEYS) {
      if (!hasOwn(patch.updates, key)) continue;
      const value = patch.updates[key];
      if (value === null || value === undefined) delete decision[key];
      else (decision as unknown as Record<string, unknown>)[key] = value;
    }
    if (
      decision.width === undefined &&
      decision.density === undefined &&
      decision.placement === undefined
    ) {
      delete result.decision;
    } else {
      result.decision = decision;
    }
  } else if (patch.mode === 'reading') {
    const reading: ReadingPresentationV1 = { ...(normalized?.reading ?? { v: 1 }), v: 1 };
    for (const key of READING_PATCH_KEYS) {
      if (!hasOwn(patch.updates, key)) continue;
      const value = patch.updates[key];
      if (value === null || value === undefined) delete reading[key];
      else (reading as unknown as Record<string, unknown>)[key] = value;
    }
    if (
      reading.width === undefined &&
      reading.textSize === undefined &&
      reading.spacing === undefined
    ) {
      delete result.reading;
    } else {
      result.reading = reading;
    }
  } else {
    const media: MediaPresentationV1 = { ...(normalized?.media ?? { v: 1 }), v: 1 };
    for (const key of MEDIA_PATCH_KEYS) {
      if (!hasOwn(patch.updates, key)) continue;
      const value = patch.updates[key];
      if (value === null || value === undefined) delete media[key];
      else (media as unknown as Record<string, unknown>)[key] = value;
    }
    if (media.fit === undefined && media.aspect === undefined && media.height === undefined) {
      delete result.media;
    } else {
      result.media = media;
    }
  }

  return Object.keys(result).length === 0 ? undefined : result;
}

/**
 * The ONE cascade: scene > scenario > user > product, resolved field by field so
 * provenance copy ("Inherited from …") stays truthful per control. Shared by all
 * three aspects — Decision, Reading and Media resolve identically.
 */
function authoredField<A extends object, T>(
  key: keyof A & string,
  user: A | undefined,
  scenario: A | undefined,
  scene: A | undefined,
  product: T
): ResolvedPresentationField<T> {
  if (scene?.[key] !== undefined) return { value: scene[key] as T, source: 'scene' };
  if (scenario?.[key] !== undefined) return { value: scenario[key] as T, source: 'scenario' };
  if (user?.[key] !== undefined) return { value: user[key] as T, source: 'user' };
  return { value: product, source: 'product' };
}

/**
 * Resolve the cross-Mode reading track. Mode-independent on purpose: every Mode
 * has prose, so this never returns null the way `resolvePresentationForMode`
 * does for a Mode with no Decision vocabulary.
 *
 * Participant comfort does NOT reach here — it stays width/density on Decision
 * only, exactly as before.
 */
export function resolveReadingPresentation(
  input: Omit<ResolvePresentationInput, 'mode' | 'legacyTheme' | 'participantComfort'>
): ResolvedReadingPresentation {
  const user = normalizePresentationByMode(input.userDefaults)?.reading;
  const scenario = normalizePresentationByMode(input.scenarioDefaults)?.reading;
  const scene = normalizePresentationByMode(input.sceneOverrides)?.reading;
  return {
    width: authoredField('width', user, scenario, scene, PRODUCT_READING_PRESENTATION.width),
    textSize: authoredField(
      'textSize',
      user,
      scenario,
      scene,
      PRODUCT_READING_PRESENTATION.textSize
    ),
    spacing: authoredField('spacing', user, scenario, scene, PRODUCT_READING_PRESENTATION.spacing),
  };
}

/** Resolve the cross-Mode media stage. Same cascade, same provenance vocabulary. */
export function resolveMediaPresentation(
  input: Omit<ResolvePresentationInput, 'mode' | 'legacyTheme' | 'participantComfort'>
): ResolvedMediaPresentation {
  const user = normalizePresentationByMode(input.userDefaults)?.media;
  const scenario = normalizePresentationByMode(input.scenarioDefaults)?.media;
  const scene = normalizePresentationByMode(input.sceneOverrides)?.media;
  return {
    fit: authoredField('fit', user, scenario, scene, PRODUCT_MEDIA_PRESENTATION.fit),
    aspect: authoredField('aspect', user, scenario, scene, PRODUCT_MEDIA_PRESENTATION.aspect),
    height: authoredField('height', user, scenario, scene, PRODUCT_MEDIA_PRESENTATION.height),
  };
}

function legacyThemeDensity(
  theme: ScenarioTheme | undefined
): DecisionPresentationDensity | undefined {
  const density = resolveScenarioTheme(theme).density;
  if (density === 'compact') return 'compact';
  if (density === 'cozy' || density === 'comfortable') return 'relaxed';
  return undefined;
}

/**
 * Resolve the active Mode field-by-field. Participant comfort is a separate,
 * final browser-local overlay and can affect width/density only.
 */
export function resolvePresentationForMode(
  input: ResolvePresentationInput
): ResolvedDecisionPresentation | null {
  if (input.mode !== 'decision') return null;

  const user = normalizePresentationByMode(input.userDefaults)?.decision;
  const scenario = normalizePresentationByMode(input.scenarioDefaults)?.decision;
  const scene = normalizePresentationByMode(input.sceneOverrides)?.decision;

  let width: ResolvedPresentationField<DecisionPresentationWidth> = authoredField(
    'width',
    user,
    scenario,
    scene,
    PRODUCT_DECISION_PRESENTATION.width
  );
  let density: ResolvedPresentationField<DecisionPresentationDensity> = authoredField(
    'density',
    user,
    scenario,
    scene,
    PRODUCT_DECISION_PRESENTATION.density
  );
  const placement: ResolvedPresentationField<DecisionPresentationPlacement> = authoredField(
    'placement',
    user,
    scenario,
    scene,
    PRODUCT_DECISION_PRESENTATION.placement
  );

  // Theme density is a legacy fallback only when no explicit presentation layer
  // supplied density. It never overwrites authored or browser-default data.
  if (density.source === 'product') {
    const fallback = legacyThemeDensity(input.legacyTheme);
    if (fallback) density = { value: fallback, source: 'legacy-theme' };
  }

  const comfort = normalizeParticipantComfort(input.participantComfort);
  if (comfort.enabled) {
    if (comfort.decision?.width !== undefined) {
      width = { value: comfort.decision.width, source: 'participant' };
    }
    if (comfort.decision?.density !== undefined) {
      density = { value: comfort.decision.density, source: 'participant' };
    }
  }

  return { mode: 'decision', width, density, placement };
}

// ============================================
// Presets
// ============================================

/**
 * A preset is a WRITE ACTION, not stored state.
 *
 * Applying one stamps these concrete field values into the target layer and is
 * then indistinguishable from having set each control by hand. There is
 * deliberately no `preset` field on the scenario: a stored preset name resolved
 * at render time would let a later product change silently restyle already
 * shipped scenarios, and it would make the existing "Inherited from Scenario
 * default" provenance copy untrue.
 *
 * Three is the whole set. More presets would be a redesign, not tuning.
 */
export type PresentationPresetId = 'reading' | 'balanced' | 'media-focus';

export interface PresentationPreset {
  id: PresentationPresetId;
  label: string;
  blurb: string;
  /** The exact values stamped. Every field is concrete — nothing is left to inherit. */
  stamp: {
    decision: Required<Omit<DecisionPresentationV1, 'v'>>;
    reading: Required<Omit<ReadingPresentationV1, 'v'>>;
    media: Required<Omit<MediaPresentationV1, 'v'>>;
  };
}

export const PRESENTATION_PRESETS: readonly PresentationPreset[] = [
  {
    id: 'reading',
    label: 'Reading',
    blurb: 'Longer prose first: a measured line length, larger type, and a modest media stage.',
    stamp: {
      decision: { width: 'comfortable', density: 'relaxed', placement: 'after-content' },
      reading: { width: 'comfortable', textSize: 'large', spacing: 'loose' },
      media: { fit: 'contain', aspect: 'auto', height: 'short' },
    },
  },
  {
    id: 'balanced',
    label: 'Balanced',
    blurb: 'The product defaults, written out: prose and media share the space evenly.',
    stamp: {
      decision: { width: 'comfortable', density: 'relaxed', placement: 'after-content' },
      reading: { width: 'comfortable', textSize: 'default', spacing: 'default' },
      media: { fit: 'contain', aspect: 'auto', height: 'default' },
    },
  },
  {
    id: 'media-focus',
    label: 'Media focus',
    blurb: 'Video and images lead: a wider track, tighter prose, and a tall uncropped stage.',
    stamp: {
      decision: { width: 'wide', density: 'compact', placement: 'docked' },
      reading: { width: 'wide', textSize: 'default', spacing: 'tight' },
      media: { fit: 'contain', aspect: 'auto', height: 'tall' },
    },
  },
] as const;

export function getPresentationPreset(id: unknown): PresentationPreset | null {
  return PRESENTATION_PRESETS.find((preset) => preset.id === id) ?? null;
}

/**
 * The patches one preset stamp becomes, in aspect order. Expressed as ordinary
 * field patches so a preset travels the SAME operation path, validation and
 * undo entry as a hand-set control — no new operation kind exists for presets.
 */
export function presentationPresetPatches(
  preset: PresentationPreset
): PresentationOperationPatch[] {
  return [
    { mode: 'decision', updates: { ...preset.stamp.decision } },
    { mode: 'reading', updates: { ...preset.stamp.reading } },
    { mode: 'media', updates: { ...preset.stamp.media } },
  ];
}

/** The container a preset produces when applied to `current`. Pure; used by tests and previews. */
export function applyPresentationPreset(
  current: ScenarioPresentationByMode | undefined,
  preset: PresentationPreset
): ScenarioPresentationByMode | undefined {
  return presentationPresetPatches(preset).reduce<ScenarioPresentationByMode | undefined>(
    (acc, patch) => applyPresentationOperationPatch(acc, patch),
    current
  );
}
