/**
 * The authoring VOCABULARY for the Reading and Media presentation aspects —
 * the one place each option's learner-facing label lives, so the Scene rail and
 * Scenario Settings cannot drift apart or disagree about what `x-large` is
 * called.
 *
 * Values are the stored ones. Nothing here is persisted: a preset stamps
 * concrete field values through ordinary patches, so no mutable identifier from
 * this file ever reaches a `.cynario` file.
 */
import {
  MEDIA_PRESENTATION_ASPECTS,
  MEDIA_PRESENTATION_FITS,
  MEDIA_PRESENTATION_HEIGHTS,
  READING_PRESENTATION_SPACINGS,
  READING_PRESENTATION_TEXT_SIZES,
  READING_PRESENTATION_WIDTHS,
} from './presentationSettings';

export interface PresentationOption {
  value: string;
  label: string;
}

function options(values: readonly string[], labels: Record<string, string>): PresentationOption[] {
  return values.map((value) => ({ value, label: labels[value] ?? value }));
}

export const READING_WIDTH_OPTIONS = options(READING_PRESENTATION_WIDTHS, {
  narrow: 'Narrow',
  comfortable: 'Comfortable',
  wide: 'Wide',
  full: 'Full',
});

export const READING_TEXT_SIZE_OPTIONS = options(READING_PRESENTATION_TEXT_SIZES, {
  compact: 'Compact',
  default: 'Default',
  large: 'Large',
  'x-large': 'X large',
});

export const READING_SPACING_OPTIONS = options(READING_PRESENTATION_SPACINGS, {
  tight: 'Tight',
  default: 'Default',
  loose: 'Loose',
});

export const MEDIA_FIT_OPTIONS = options(MEDIA_PRESENTATION_FITS, {
  contain: 'Whole frame',
  cover: 'Fill and crop',
});

export const MEDIA_ASPECT_OPTIONS = options(MEDIA_PRESENTATION_ASPECTS, {
  auto: 'Source',
  '16:9': '16:9',
  '4:3': '4:3',
  '1:1': 'Square',
});

export const MEDIA_HEIGHT_OPTIONS = options(MEDIA_PRESENTATION_HEIGHTS, {
  short: 'Short',
  default: 'Default',
  tall: 'Tall',
  fill: 'Fill',
});

export interface PresentationAspectFieldSpec {
  field: string;
  label: string;
  options: readonly PresentationOption[];
}

/** One rendered control: a spec plus the resolved value and its provenance copy. */
export interface PresentationAspectField extends PresentationAspectFieldSpec {
  value: string;
  /** true when THIS level authored the field, so the reset affordance shows. */
  overridden?: boolean;
  inheritedNote?: string;
  resetCopy?: string;
  disabled?: boolean;
}

/** Reading: how the prose track reads. Separate from the media stage on purpose. */
export const READING_FIELD_SPECS: readonly PresentationAspectFieldSpec[] = [
  { field: 'width', label: 'Reading width', options: READING_WIDTH_OPTIONS },
  { field: 'textSize', label: 'Text size', options: READING_TEXT_SIZE_OPTIONS },
  { field: 'spacing', label: 'Line spacing', options: READING_SPACING_OPTIONS },
] as const;

/** Media: how a video or image stage is sized. Never crops unless asked to. */
export const MEDIA_FIELD_SPECS: readonly PresentationAspectFieldSpec[] = [
  { field: 'fit', label: 'Media framing', options: MEDIA_FIT_OPTIONS },
  { field: 'aspect', label: 'Media shape', options: MEDIA_ASPECT_OPTIONS },
  { field: 'height', label: 'Media height', options: MEDIA_HEIGHT_OPTIONS },
] as const;

/** Human label for a stored value, for "Reset to Scenario default: Comfortable". */
export function presentationOptionLabel(
  specs: readonly PresentationAspectFieldSpec[],
  field: string,
  value: string
): string {
  const spec = specs.find((candidate) => candidate.field === field);
  return spec?.options.find((option) => option.value === value)?.label ?? value;
}
