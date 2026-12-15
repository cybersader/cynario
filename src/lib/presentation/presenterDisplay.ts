import type { DecisionPresentationDensity, DecisionPresentationWidth } from '@/types/scenario';
import { DECISION_PRESENTATION_WIDTH_CAPS } from './presentationStyle';
import { isDecisionPresentationDensity, isDecisionPresentationWidth } from './presentationSettings';

export const PRESENTER_DISPLAY_STORAGE_KEY = 'cynario_presenter_display_v1';

export interface PresenterDisplayV1 {
  v: 1;
  decision?: {
    width?: DecisionPresentationWidth;
    density?: DecisionPresentationDensity;
  };
}

export interface PresenterDisplayPatch {
  width?: DecisionPresentationWidth | null;
  density?: DecisionPresentationDensity | null;
}

export interface PresenterDisplayStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface PresenterDisplayProjection {
  width: DecisionPresentationWidth | null;
  density: DecisionPresentationDensity | null;
  style: string;
}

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

/** Normalize the separate Presenter-tab contract; malformed state is Default. */
export function normalizePresenterDisplay(value: unknown): PresenterDisplayV1 {
  if (!isPlainObject(value) || !hasExactKeys(value, ['v', 'decision']) || value.v !== 1) {
    return { v: 1 };
  }
  if (value.decision === undefined) return { v: 1 };
  if (!isPlainObject(value.decision) || !hasExactKeys(value.decision, ['width', 'density'])) {
    return { v: 1 };
  }

  if (hasOwn(value.decision, 'width') && !isDecisionPresentationWidth(value.decision.width)) {
    return { v: 1 };
  }
  if (hasOwn(value.decision, 'density') && !isDecisionPresentationDensity(value.decision.density)) {
    return { v: 1 };
  }

  const decision: NonNullable<PresenterDisplayV1['decision']> = {};
  if (isDecisionPresentationWidth(value.decision.width)) decision.width = value.decision.width;
  if (isDecisionPresentationDensity(value.decision.density)) {
    decision.density = value.decision.density;
  }
  return decision.width === undefined && decision.density === undefined
    ? { v: 1 }
    : { v: 1, decision };
}

/** Apply one tab-local field change and prune the final Default reset. */
export function applyPresenterDisplayPatch(
  current: unknown,
  patch: PresenterDisplayPatch
): PresenterDisplayV1 {
  const normalized = normalizePresenterDisplay(current);
  const decision: NonNullable<PresenterDisplayV1['decision']> = {
    ...normalized.decision,
  };
  if (hasOwn(patch, 'width')) {
    if (patch.width === null || patch.width === undefined) delete decision.width;
    else if (isDecisionPresentationWidth(patch.width)) decision.width = patch.width;
  }
  if (hasOwn(patch, 'density')) {
    if (patch.density === null || patch.density === undefined) delete decision.density;
    else if (isDecisionPresentationDensity(patch.density)) decision.density = patch.density;
  }
  return decision.width === undefined && decision.density === undefined
    ? { v: 1 }
    : { v: 1, decision };
}

/** Project only fields explicitly overridden in this Presenter tab. */
export function projectPresenterDisplay(value: unknown): PresenterDisplayProjection {
  const normalized = normalizePresenterDisplay(value);
  const width = normalized.decision?.width ?? null;
  const density = normalized.decision?.density ?? null;
  return {
    width,
    density,
    style: [
      width ? `--cy-presentation-track-max:${DECISION_PRESENTATION_WIDTH_CAPS[width]}` : '',
      density
        ? `--cy-presentation-track-pad-block:${density === 'compact' ? '0.875rem' : '1.5rem'};--cy-presentation-section-gap:${density === 'compact' ? '0.75rem' : '1.5rem'}`
        : '',
    ]
      .filter(Boolean)
      .join(';'),
  };
}

/** Read a tab-local Presenter Display value; malformed or unavailable state is Default. */
export function readPresenterDisplay(storage: PresenterDisplayStorage | null): PresenterDisplayV1 {
  if (!storage) return { v: 1 };
  try {
    const raw = storage.getItem(PRESENTER_DISPLAY_STORAGE_KEY);
    return raw === null ? { v: 1 } : normalizePresenterDisplay(JSON.parse(raw));
  } catch {
    return { v: 1 };
  }
}

/** Apply and persist one Presenter-tab-only Display change. Default state is pruned. */
export function updatePresenterDisplay(
  storage: PresenterDisplayStorage | null,
  current: unknown,
  patch: PresenterDisplayPatch
): PresenterDisplayV1 {
  const next = applyPresenterDisplayPatch(current, patch);
  if (!storage) return next;
  try {
    if (next.decision) storage.setItem(PRESENTER_DISPLAY_STORAGE_KEY, JSON.stringify(next));
    else storage.removeItem(PRESENTER_DISPLAY_STORAGE_KEY);
  } catch {
    // The control remains usable for this mount when tab storage is unavailable.
  }
  return next;
}
