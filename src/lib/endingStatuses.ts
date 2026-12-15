import { REGION_COLORS } from '@/lib/video/videoScene';
import type { EndingStatus, OutcomeData } from '@/types/scenario';

export const ENDING_STATUS_NAME_MAX_LENGTH = 80;
export const ENDING_STATUS_ID_MAX_LENGTH = 100;
export const MAX_ENDING_STATUSES = 256;

const ENDING_STATUS_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const HEX_COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

export interface EndingStatusPatch {
  name?: string;
  semanticType?: EndingStatus['semanticType'];
  /** `null` explicitly removes the optional colour and survives JSON operation transport. */
  colour?: string | null;
}

/**
 * Reuse the established eight-colour region palette rather than introducing a
 * second categorical colour language. Status meaning never depends on hue:
 * the authored name and semantic icon remain visible in every presentation.
 */
export const ENDING_STATUS_PALETTE = [
  { value: REGION_COLORS[0], label: 'Blue' },
  { value: REGION_COLORS[1], label: 'Amber' },
  { value: REGION_COLORS[2], label: 'Emerald' },
  { value: REGION_COLORS[3], label: 'Pink' },
  { value: REGION_COLORS[4], label: 'Violet' },
  { value: REGION_COLORS[5], label: 'Red' },
  { value: REGION_COLORS[6], label: 'Teal' },
  { value: REGION_COLORS[7], label: 'Yellow' },
] as const;

export function isEndingStatusId(value: unknown): value is string {
  return typeof value === 'string' && ENDING_STATUS_ID_PATTERN.test(value);
}

export function isEndingStatusColour(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOUR_PATTERN.test(value);
}

export function isEndingStatusSemanticType(value: unknown): value is EndingStatus['semanticType'] {
  return value === 'success' || value === 'failure' || value === 'neutral';
}

export function endingStatusProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'must be an object';
  }

  const status = value as Record<string, unknown>;
  const allowedKeys = new Set(['id', 'name', 'semanticType', 'colour']);
  for (const key of Object.keys(status)) {
    if (!allowedKeys.has(key)) return `has unknown key "${key}"`;
  }

  if (!isEndingStatusId(status.id)) {
    return `id must be 1-${ENDING_STATUS_ID_MAX_LENGTH} letters, numbers, hyphens, or underscores`;
  }
  if (
    typeof status.name !== 'string' ||
    status.name.trim().length === 0 ||
    status.name.length > ENDING_STATUS_NAME_MAX_LENGTH
  ) {
    return `name must be 1-${ENDING_STATUS_NAME_MAX_LENGTH} characters`;
  }
  if (!isEndingStatusSemanticType(status.semanticType)) {
    return 'semanticType must be "success", "failure", or "neutral"';
  }
  if (status.colour !== undefined && !isEndingStatusColour(status.colour)) {
    return 'colour must be a six-digit hex colour such as #0d9488';
  }
  return null;
}

export function endingStatusPatchProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return 'must be an object';
  }

  const patch = value as Record<string, unknown>;
  const keys = Object.keys(patch);
  if (keys.length === 0) return 'must change at least one field';
  const allowedKeys = new Set(['name', 'semanticType', 'colour']);
  for (const key of keys) {
    if (!allowedKeys.has(key)) return `has unknown key "${key}"`;
  }

  if (
    'name' in patch &&
    (typeof patch.name !== 'string' ||
      patch.name.trim().length === 0 ||
      patch.name.length > ENDING_STATUS_NAME_MAX_LENGTH)
  ) {
    return `name must be 1-${ENDING_STATUS_NAME_MAX_LENGTH} characters`;
  }
  if ('semanticType' in patch && !isEndingStatusSemanticType(patch.semanticType)) {
    return 'semanticType must be "success", "failure", or "neutral"';
  }
  if ('colour' in patch && patch.colour !== null && !isEndingStatusColour(patch.colour)) {
    return 'colour must be null or a six-digit hex colour such as #0d9488';
  }
  return null;
}

export function normalizeEndingStatus(value: EndingStatus): EndingStatus | null {
  const normalized: EndingStatus = {
    id: value.id,
    name: value.name.trim(),
    semanticType: value.semanticType,
    ...(value.colour === undefined ? {} : { colour: value.colour.toLowerCase() }),
  };
  return endingStatusProblem(normalized) === null ? normalized : null;
}

/** Apply a serializable field patch. `colour:null` removes the optional key. */
export function applyEndingStatusPatch(
  status: EndingStatus,
  patch: EndingStatusPatch
): EndingStatus | null {
  if (endingStatusPatchProblem(patch) !== null) return null;
  const candidate: EndingStatus = {
    ...status,
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.semanticType === undefined ? {} : { semanticType: patch.semanticType }),
    id: status.id,
  };
  if ('colour' in patch) {
    if (patch.colour === null || patch.colour === undefined) delete candidate.colour;
    else candidate.colour = patch.colour;
  }
  return normalizeEndingStatus(candidate);
}

/** Resolve only a complete, valid definition. Missing or malformed references fail closed. */
export function resolveEndingStatus(
  outcome: OutcomeData | null | undefined,
  statuses: readonly EndingStatus[] | null | undefined
): EndingStatus | null {
  if (!outcome?.statusId || !Array.isArray(statuses)) return null;
  const status = statuses.find(
    (candidate) =>
      candidate !== null && typeof candidate === 'object' && candidate.id === outcome.statusId
  );
  if (!status) return null;
  return normalizeEndingStatus(status);
}
