import type { Scenario, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { videoConfigFor } from '@/lib/video/videoScene';
import { imageConfigFor } from '@/lib/image/imageScene';

/** Governed Marketplace display order, matching the author-facing Mode registry. */
export const SCENE_MODE_ORDER = ['decision', 'slides', 'quiz', 'video', 'image', 'custom'] as const;

export type EffectiveSceneMode = (typeof SCENE_MODE_ORDER)[number];

const SCENE_MODE_LABELS: Record<EffectiveSceneMode, string> = {
  decision: 'Decision',
  slides: 'Slides',
  quiz: 'Quiz',
  video: 'Video',
  image: 'Image',
  custom: 'Custom',
};

export interface SceneModeCount {
  mode: EffectiveSceneMode;
  label: string;
  count: number;
}

export interface SceneModeSummary {
  kind: 'empty' | 'single' | 'mixed';
  totalScenes: number;
  modes: SceneModeCount[];
  /** Compact card-ready text; `kind` supplies the singular/plural heading. */
  text: string;
}

function inferredSceneMode(node: ScenarioNode): EffectiveSceneMode {
  if (videoConfigFor(node)) return 'video';
  if (imageConfigFor(node)) return 'image';
  if (node.data.contentType === 'slides') return 'slides';
  if (getNodeOutputs(node).some((output) => output.metadata?.mark != null)) return 'quiz';
  return 'decision';
}

/**
 * Resolve a Scene's effective authoring Mode without mutating imported content.
 * Legacy Basic is the retired linear form of Decision. Missing or unknown values
 * use the same shape inference as the editor: Video, then Image, Slides, then Quiz,
 * otherwise Decision.
 */
export function effectiveSceneMode(node: ScenarioNode): EffectiveSceneMode {
  const stored = (node.data as { sceneMode?: unknown }).sceneMode;
  if (stored === 'basic') return 'decision';
  if (SCENE_MODE_ORDER.some((mode) => mode === stored)) return stored as EffectiveSceneMode;
  return inferredSceneMode(node);
}

function summaryFromCounts(counts: Map<EffectiveSceneMode, number>): SceneModeSummary {
  const modes = SCENE_MODE_ORDER.flatMap((mode) => {
    const count = counts.get(mode);
    return count ? [{ mode, label: SCENE_MODE_LABELS[mode], count }] : [];
  });

  if (modes.length === 0) {
    return { kind: 'empty', totalScenes: 0, modes, text: 'No Scenes' };
  }

  if (modes.length === 1) {
    const only = modes[0];
    return {
      kind: 'single',
      totalScenes: only.count,
      modes,
      text: only.count === 1 ? only.label : `${only.label}, ${only.count} Scenes`,
    };
  }

  return {
    kind: 'mixed',
    totalScenes: modes.reduce((total, item) => total + item.count, 0),
    modes,
    text: modes.map(({ label, count }) => `${label} ${count}`).join(', '),
  };
}

/** Derive stable Mode counts and a single-versus-mixed summary for a scenario. */
export function summarizeSceneModes(scenario: Pick<Scenario, 'nodes'>): SceneModeSummary {
  const counts = new Map<EffectiveSceneMode, number>();
  for (const node of scenario.nodes) {
    const mode = effectiveSceneMode(node);
    counts.set(mode, (counts.get(mode) ?? 0) + 1);
  }
  return summaryFromCounts(counts);
}

/**
 * Clamp source-reported summary metadata into the governed vocabulary. Display
 * labels/text are always recomputed locally; a remote index cannot inject copy.
 */
export function sanitizeSceneModeSummary(value: unknown): SceneModeSummary | null {
  if (!value || typeof value !== 'object') return null;
  const modes = (value as { modes?: unknown }).modes;
  if (!Array.isArray(modes) || modes.length > SCENE_MODE_ORDER.length) return null;

  const counts = new Map<EffectiveSceneMode, number>();
  for (const item of modes) {
    if (!item || typeof item !== 'object') return null;
    const mode = (item as { mode?: unknown }).mode;
    const count = (item as { count?: unknown }).count;
    if (!SCENE_MODE_ORDER.some((candidate) => candidate === mode)) return null;
    if (!Number.isSafeInteger(count) || (count as number) <= 0 || (count as number) > 10_000) {
      return null;
    }
    const typedMode = mode as EffectiveSceneMode;
    if (counts.has(typedMode)) return null;
    counts.set(typedMode, count as number);
  }
  return summaryFromCounts(counts);
}
