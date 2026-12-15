/**
 * Browser-local View settings cascade for the ordinary Player.
 *
 * Levels, least to most specific: All scenes, Scene type (Slide scenes or
 * Decision scenes), This Scene (scenario id plus scene id). The effective
 * value is the one set at the most specific level. Nothing here is ever
 * written into scenario data or sent over the wire.
 */
import {
  isSlidesDisplayLayout,
  normalizeParticipantComfort,
  type SlidesDisplayLayout,
  type ViewerTextSize,
} from './presentationSettings';

export type ViewSceneType = 'slides' | 'decision';
export type ViewLevel = 'all' | 'type' | 'scene';
export type DecisionFit = 'normal' | 'fit-all';

export interface ViewValues {
  textSize?: ViewerTextSize;
  slideColors?: 'slide' | 'app';
  slideSize?: SlidesDisplayLayout;
  decisionSize?: DecisionFit;
  /**
   * Choice button text size on a Slides Scene that ends in choices. Only set at
   * This Scene; otherwise those buttons follow the Decision scenes Text size.
   */
  choiceTextSize?: ViewerTextSize;
}
export type ViewKey = keyof ViewValues;

export interface ViewSceneEntry extends ViewValues {
  /** Last write time, used to prune the oldest entries. */
  at: number;
}

export interface ViewCascadeV1 {
  v: 1;
  all?: ViewValues;
  slides?: ViewValues;
  decision?: ViewValues;
  /** Keyed by `sceneKey(scenarioId, sceneId)`. */
  scenes?: Record<string, ViewSceneEntry>;
}

export const VIEW_SCENE_CAP = 200;

export const VIEW_DEFAULTS: Required<ViewValues> = {
  textSize: 'standard',
  slideColors: 'slide',
  slideSize: 'fit',
  decisionSize: 'normal',
  choiceTextSize: 'standard',
};

const VALIDATORS: { [K in ViewKey]: (v: unknown) => v is ViewValues[K] } = {
  textSize: (v): v is ViewerTextSize => v === 'standard' || v === 'large' || v === 'extra-large',
  slideColors: (v): v is 'slide' | 'app' => v === 'slide' || v === 'app',
  slideSize: (v): v is SlidesDisplayLayout => isSlidesDisplayLayout(v),
  decisionSize: (v): v is DecisionFit => v === 'normal' || v === 'fit-all',
  choiceTextSize: (v): v is ViewerTextSize =>
    v === 'standard' || v === 'large' || v === 'extra-large',
};
const KEYS = Object.keys(VALIDATORS) as ViewKey[];

export function sceneKey(scenarioId: string, sceneId: string): string {
  return `${scenarioId}\u0000${sceneId}`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function normalizeValues(v: unknown): ViewValues | undefined {
  if (!isObject(v)) return undefined;
  const out: ViewValues = {};
  for (const key of KEYS) {
    if (VALIDATORS[key](v[key])) (out as Record<string, unknown>)[key] = v[key];
  }
  return Object.keys(out).length ? out : undefined;
}

export function pruneScenes(
  scenes: Record<string, ViewSceneEntry>,
  cap = VIEW_SCENE_CAP
): Record<string, ViewSceneEntry> {
  const entries = Object.entries(scenes);
  if (entries.length <= cap) return scenes;
  entries.sort((a, b) => b[1].at - a[1].at);
  return Object.fromEntries(entries.slice(0, cap));
}

/** Malformed input drops to an empty cascade; unknown values are ignored. */
export function normalizeViewCascade(value: unknown): ViewCascadeV1 {
  const out: ViewCascadeV1 = { v: 1 };
  if (!isObject(value) || value.v !== 1) return out;
  for (const level of ['all', 'slides', 'decision'] as const) {
    const values = normalizeValues(value[level]);
    if (values) out[level] = values;
  }
  if (isObject(value.scenes)) {
    const scenes: Record<string, ViewSceneEntry> = {};
    for (const [key, raw] of Object.entries(value.scenes)) {
      const values = normalizeValues(raw);
      if (!values || !isObject(raw)) continue;
      const at = typeof raw.at === 'number' && Number.isFinite(raw.at) ? raw.at : 0;
      scenes[key] = { ...values, at };
    }
    if (Object.keys(scenes).length) out.scenes = pruneScenes(scenes);
  }
  return out;
}

/**
 * One-time migration from the older per-type comfort values. Per-type Text
 * size moves to the type level, or to All scenes when both types agree. Slide
 * colors and Slide size only ever applied to slides and were shared by every
 * slide, so they move to All scenes.
 */
export function migrateComfortToViewCascade(comfortValue: unknown): ViewCascadeV1 {
  const comfort = normalizeParticipantComfort(comfortValue);
  const out: ViewCascadeV1 = { v: 1 };
  if (!comfort.enabled) return out;
  const all: ViewValues = {};
  const slides = comfort.slides?.textSize;
  const decision = comfort.decision?.textSize;
  if (slides && slides === decision) all.textSize = slides;
  else {
    if (slides) out.slides = { textSize: slides };
    if (decision) out.decision = { textSize: decision };
  }
  if (comfort.slideColors === 'app') all.slideColors = 'app';
  if (comfort.slides?.layout && comfort.slides.layout !== 'fit') {
    all.slideSize = comfort.slides.layout;
  }
  if (Object.keys(all).length) out.all = all;
  return out;
}

export interface ViewTarget {
  type: ViewSceneType | null;
  /** `sceneKey(...)` for the Scene on screen, if any. */
  scene: string | null;
}

function levelValues(
  cascade: ViewCascadeV1,
  level: ViewLevel,
  target: ViewTarget
): ViewValues | undefined {
  if (level === 'all') return cascade.all;
  if (level === 'type') return target.type ? cascade[target.type] : undefined;
  return target.scene ? cascade.scenes?.[target.scene] : undefined;
}

const ORDER: ViewLevel[] = ['all', 'type', 'scene'];

export interface ResolvedViewValue<K extends ViewKey> {
  value: NonNullable<ViewValues[K]>;
  /** Level the value came from, or null for the built-in default. */
  source: ViewLevel | null;
}

/** Effective value for `target`, considering levels down to `upTo` (inclusive). */
export function resolveViewValue<K extends ViewKey>(
  cascade: ViewCascadeV1,
  key: K,
  target: ViewTarget,
  upTo: ViewLevel = 'scene'
): ResolvedViewValue<K> {
  const last = ORDER.indexOf(upTo);
  for (let i = last; i >= 0; i--) {
    const value = levelValues(cascade, ORDER[i], target)?.[key];
    if (value !== undefined)
      return { value: value as NonNullable<ViewValues[K]>, source: ORDER[i] };
  }
  return { value: VIEW_DEFAULTS[key] as NonNullable<ViewValues[K]>, source: null };
}

/** Most specific level below `level` that overrides `key` for `target`. */
export function overrideBelow(
  cascade: ViewCascadeV1,
  key: ViewKey,
  target: ViewTarget,
  level: ViewLevel
): ViewLevel | null {
  for (let i = ORDER.length - 1; i > ORDER.indexOf(level); i--) {
    if (levelValues(cascade, ORDER[i], target)?.[key] !== undefined) return ORDER[i];
  }
  return null;
}

/** Whether `key` is set at exactly `level` for `target`. */
export function isSetAt(
  cascade: ViewCascadeV1,
  key: ViewKey,
  target: ViewTarget,
  level: ViewLevel
): boolean {
  return levelValues(cascade, level, target)?.[key] !== undefined;
}

/**
 * Write (or with `value === undefined`, clear) one key at one level. At All
 * scenes, writing the built-in default clears the key. Empty levels are pruned
 * and the Scene map is capped.
 */
export function setViewValue<K extends ViewKey>(
  current: unknown,
  key: K,
  value: ViewValues[K] | undefined,
  level: ViewLevel,
  target: ViewTarget,
  now = Date.now()
): ViewCascadeV1 {
  const cascade = normalizeViewCascade(current);
  const next: ViewCascadeV1 = { ...cascade };
  const write = (values: ViewValues | undefined): ViewValues | undefined => {
    const copy: ViewValues = { ...values };
    if (value === undefined || (level === 'all' && value === VIEW_DEFAULTS[key])) delete copy[key];
    else copy[key] = value;
    return Object.keys(copy).length ? copy : undefined;
  };
  if (level === 'all') {
    const all = write(cascade.all);
    if (all) next.all = all;
    else delete next.all;
  } else if (level === 'type') {
    if (!target.type) return cascade;
    const values = write(cascade[target.type]);
    if (values) next[target.type] = values;
    else delete next[target.type];
  } else {
    if (!target.scene) return cascade;
    const scenes = { ...cascade.scenes };
    const { at: _at, ...existing } = scenes[target.scene] ?? { at: 0 };
    const values = write(existing);
    if (values) scenes[target.scene] = { ...values, at: now };
    else delete scenes[target.scene];
    const pruned = pruneScenes(scenes);
    if (Object.keys(pruned).length) next.scenes = pruned;
    else delete next.scenes;
  }
  return next;
}

/**
 * Text size for choice buttons on a Slides Scene that ends in choices: This
 * Scene's choice size when set, else the effective Decision scenes Text size
 * (Decision scenes, then All scenes). `upTo` limits the levels considered, as
 * in `resolveViewValue`.
 */
export function resolveChoiceTextSize(
  cascade: ViewCascadeV1,
  scene: string | null,
  upTo: ViewLevel = 'scene'
): ResolvedViewValue<'textSize'> {
  if (upTo === 'scene' && scene) {
    const own = cascade.scenes?.[scene]?.choiceTextSize;
    if (own !== undefined) return { value: own, source: 'scene' };
  }
  return resolveViewValue(cascade, 'textSize', { type: 'decision', scene: null }, upTo === 'all' ? 'all' : 'type');
}
