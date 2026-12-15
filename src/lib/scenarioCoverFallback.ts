import type { Scenario, ScenarioNode } from '@/types/scenario';
import { effectiveSceneMode, SCENE_MODE_ORDER, type EffectiveSceneMode } from './sceneModeSummary';

export const COVER_MODE_ORDER = SCENE_MODE_ORDER;

export type CoverMode = EffectiveSceneMode;

export interface ScenarioCoverFallbackDescriptor {
  seed: number;
  signature: string;
  modes: CoverMode[];
  angle: number;
  hueA: number;
  hueB: number;
  accentHue: number;
  saturationA: number;
  saturationB: number;
  accentSaturation: number;
  orbX: number;
  orbY: number;
  ringX: number;
  ringY: number;
}

/**
 * Reduce Scenes to the governed authoring vocabulary used by the editor and
 * Marketplace summaries. This is deliberately presence-only: duplicates do
 * not alter the result, and no labels, counts, rules, or topology contribute.
 */
export function sanitizeCoverModePresence(nodes: unknown): CoverMode[] {
  if (!Array.isArray(nodes)) return [];
  const present = new Set<CoverMode>();
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const data = (node as { data?: unknown }).data;
    if (!data || typeof data !== 'object') continue;
    try {
      present.add(effectiveSceneMode(node as ScenarioNode));
    } catch {
      // A malformed node contributes no decorative Mode cue.
    }
  }
  return COVER_MODE_ORDER.filter((mode) => present.has(mode));
}

/** Stable 32-bit FNV-1a hash over the scenario identity only. */
function identitySeed(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function seededUnit(seed: number, shift: number): number {
  let value = (seed + Math.imul(shift + 1, 0x9e3779b1)) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 0x7feb352d);
  value ^= value >>> 15;
  value = Math.imul(value, 0x846ca68b);
  value ^= value >>> 16;
  return (value >>> 0) / 0xffffffff;
}

const CALM_HUE_PAIRS = [
  [184, 202],
  [192, 210],
  [202, 220],
  [212, 230],
] as const;

/**
 * Build the deterministic app-owned abstract cover. All palette and geometry
 * values derive only from Scenario identity, while sanitized Mode presence is
 * retained as a small spoiler-safe vocabulary cue.
 */
export function scenarioCoverFallbackDescriptor(
  scenario: Pick<Scenario, 'id' | 'nodes'>
): ScenarioCoverFallbackDescriptor {
  const seed = identitySeed(typeof scenario.id === 'string' ? scenario.id : '');
  const modes = sanitizeCoverModePresence(scenario.nodes);
  const paletteIndex = Math.min(
    CALM_HUE_PAIRS.length - 1,
    Math.floor(seededUnit(seed, 0) * CALM_HUE_PAIRS.length)
  );
  const palette = CALM_HUE_PAIRS[paletteIndex];
  const hueDrift = Math.round(seededUnit(seed, 1) * 4) - 2;
  const hueA = palette[0] + hueDrift;
  const hueB = palette[1] + hueDrift;

  return {
    seed,
    signature: `${seed.toString(16).padStart(8, '0')}:${modes.join(',')}`,
    modes,
    angle: Math.round(138 + seededUnit(seed, 2) * 28),
    hueA,
    hueB,
    accentHue: hueB,
    saturationA: Math.round(18 + seededUnit(seed, 3) * 6),
    saturationB: Math.round(24 + seededUnit(seed, 4) * 6),
    accentSaturation: Math.round(18 + seededUnit(seed, 5) * 6),
    orbX: Math.round(24 + seededUnit(seed, 6) * 38),
    orbY: Math.round(18 + seededUnit(seed, 7) * 36),
    ringX: Math.round(48 + seededUnit(seed, 8) * 30),
    ringY: Math.round(38 + seededUnit(seed, 9) * 32),
  };
}
