import type { ScenarioNode } from '@/types/scenario';

export type PersistedSceneMode = NonNullable<ScenarioNode['data']['sceneMode']>;
export type DecisionControl = 'choice' | 'input';
export type DecisionAffordanceSurface = 'scene-content' | 'standard-affordances';
export type DecisionAffordancePlacement = 'inline' | 'docked' | 'after-content';

/** Already-resolved Player facts; this module evaluates no gates or markup. */
export interface ResolvedDecisionAffordanceFact {
  outputId: string;
  control: DecisionControl;
  visible: boolean;
  enabled: boolean;
  surface: DecisionAffordanceSurface;
  placement: DecisionAffordancePlacement;
}

export interface DecisionShownOutput {
  outputId: string;
  control: DecisionControl;
  enabled: boolean;
  surface: DecisionAffordanceSurface;
  placement: DecisionAffordancePlacement;
}

export interface DecisionShownData {
  sceneId: string;
  sceneMode: 'decision';
  outputs: DecisionShownOutput[];
}

export function persistedSceneMode(node: ScenarioNode): PersistedSceneMode | null {
  return node.data.sceneMode ?? null;
}

/** IDs and participant-surface facts only; never labels, content, or facilitation. */
export function projectDecisionShown(
  node: ScenarioNode,
  facts: readonly ResolvedDecisionAffordanceFact[]
): DecisionShownData | null {
  if (node.data.sceneMode !== 'decision') return null;
  return {
    sceneId: node.id,
    sceneMode: 'decision',
    outputs: facts
      .filter((fact) => fact.visible)
      .map(({ outputId, control, enabled, surface, placement }) => ({
        outputId,
        control,
        enabled,
        surface,
        placement,
      })),
  };
}
