import { describe, expect, it } from 'vitest';
import type { ScenarioNode } from '@/types/scenario';
import {
  persistedSceneMode,
  projectDecisionShown,
  type ResolvedDecisionAffordanceFact,
} from './decisionProjection';

function node(sceneMode?: ScenarioNode['data']['sceneMode']): ScenarioNode {
  return {
    id: 'scene-1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Sensitive title',
      content: 'Sensitive participant prose',
      presenterNotes: 'Sensitive presenter notes',
      ...(sceneMode ? { sceneMode } : {}),
    },
  };
}
const facts: ResolvedDecisionAffordanceFact[] = [
  {
    outputId: 'choice-visible',
    control: 'choice',
    visible: true,
    enabled: false,
    surface: 'scene-content',
    placement: 'inline',
  },
  {
    outputId: 'input-visible',
    control: 'input',
    visible: true,
    enabled: true,
    surface: 'standard-affordances',
    placement: 'after-content',
  },
  {
    outputId: 'hidden',
    control: 'choice',
    visible: false,
    enabled: true,
    surface: 'standard-affordances',
    placement: 'after-content',
  },
];

describe('decision.shown projection', () => {
  it('projects only caller-resolved visible facts for explicit Decision mode', () => {
    expect(projectDecisionShown(node('decision'), facts)).toEqual({
      sceneId: 'scene-1',
      sceneMode: 'decision',
      outputs: [
        {
          outputId: 'choice-visible',
          control: 'choice',
          enabled: false,
          surface: 'scene-content',
          placement: 'inline',
        },
        {
          outputId: 'input-visible',
          control: 'input',
          enabled: true,
          surface: 'standard-affordances',
          placement: 'after-content',
        },
      ],
    });
  });
  it('permits zero visible outputs', () => {
    expect(projectDecisionShown(node('decision'), [])?.outputs).toEqual([]);
  });
  it.each([undefined, 'slides', 'quiz', 'video', 'image', 'custom'] as const)(
    'does not infer Decision behavior from %s',
    (mode) => expect(projectDecisionShown(node(mode), facts)).toBeNull()
  );
  it('reports persisted mode or null without sensitive fields', () => {
    expect(persistedSceneMode(node())).toBeNull();
    expect(persistedSceneMode(node('video'))).toBe('video');
    const raw = JSON.stringify(projectDecisionShown(node('decision'), facts));
    expect(raw).not.toContain('Sensitive');
    expect(raw).not.toContain('label');
    expect(raw).not.toContain('"content":');
  });
});
