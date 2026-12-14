import { describe, expect, it } from 'vitest';
import type { Scenario, ScenarioNode } from '@/types/scenario';
import {
  effectiveSceneMode,
  sanitizeSceneModeSummary,
  SCENE_MODE_ORDER,
  summarizeSceneModes,
} from './sceneModeSummary';

function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: id, content: '', ...data },
  };
}

function scenario(nodes: ScenarioNode[]): Pick<Scenario, 'nodes'> {
  return { nodes };
}

describe('effectiveSceneMode', () => {
  it('keeps governed persisted Modes and maps legacy Basic to Decision', () => {
    expect(effectiveSceneMode(node('decision', { sceneMode: 'decision' }))).toBe('decision');
    expect(effectiveSceneMode(node('slides', { sceneMode: 'slides' }))).toBe('slides');
    expect(effectiveSceneMode(node('quiz', { sceneMode: 'quiz' }))).toBe('quiz');
    expect(effectiveSceneMode(node('video', { sceneMode: 'video' }))).toBe('video');
    expect(effectiveSceneMode(node('image', { sceneMode: 'image' }))).toBe('image');
    expect(effectiveSceneMode(node('custom', { sceneMode: 'custom' }))).toBe('custom');
    expect(effectiveSceneMode(node('basic', { sceneMode: 'basic' as never }))).toBe('decision');
  });

  it('infers missing or unknown Modes in editor precedence order', () => {
    expect(effectiveSceneMode(node('video', { video: { src: 'https://example.com/v.mp4' } }))).toBe(
      'video'
    );
    expect(
      effectiveSceneMode(
        node('image', {
          image: {
            v: 1,
            src: `asset:sha256-${'a'.repeat(64)}`,
            accessibility: { kind: 'decorative' },
          },
        })
      )
    ).toBe('image');
    expect(effectiveSceneMode(node('slides', { contentType: 'slides' }))).toBe('slides');
    expect(
      effectiveSceneMode(
        node('quiz', { outputs: [{ id: 'answer', label: 'A', metadata: { mark: 'correct' } }] })
      )
    ).toBe('quiz');
    expect(effectiveSceneMode(node('default'))).toBe('decision');
    expect(
      effectiveSceneMode(
        node('unknown', {
          sceneMode: 'retired-mode' as never,
          contentType: 'slides',
        })
      )
    ).toBe('slides');
  });
});

describe('summarizeSceneModes', () => {
  it('returns governed order and counts regardless of node order', () => {
    const summary = summarizeSceneModes(
      scenario([
        node('custom', { sceneMode: 'custom' }),
        node('video', { sceneMode: 'video' }),
        node('decision-1', { sceneMode: 'decision' }),
        node('quiz', { sceneMode: 'quiz' }),
        node('slides', { sceneMode: 'slides' }),
        node('decision-2', { sceneMode: 'basic' as never }),
      ])
    );

    expect(SCENE_MODE_ORDER).toEqual(['decision', 'slides', 'quiz', 'video', 'image', 'custom']);
    expect(summary).toEqual({
      kind: 'mixed',
      totalScenes: 6,
      modes: [
        { mode: 'decision', label: 'Decision', count: 2 },
        { mode: 'slides', label: 'Slides', count: 1 },
        { mode: 'quiz', label: 'Quiz', count: 1 },
        { mode: 'video', label: 'Video', count: 1 },
        { mode: 'custom', label: 'Custom', count: 1 },
      ],
      text: 'Decision 2, Slides 1, Quiz 1, Video 1, Custom 1',
    });
  });

  it('distinguishes one Mode from a mixed-mode scenario', () => {
    expect(
      summarizeSceneModes(
        scenario([node('one', { sceneMode: 'decision' }), node('two', { sceneMode: 'decision' })])
      )
    ).toMatchObject({ kind: 'single', totalScenes: 2, text: 'Decision, 2 Scenes' });

    expect(
      summarizeSceneModes(
        scenario([node('one', { sceneMode: 'decision' }), node('two', { sceneMode: 'slides' })])
      )
    ).toMatchObject({ kind: 'mixed', totalScenes: 2, text: 'Decision 1, Slides 1' });
  });

  it('handles an empty scenario explicitly', () => {
    expect(summarizeSceneModes(scenario([]))).toEqual({
      kind: 'empty',
      totalScenes: 0,
      modes: [],
      text: 'No Scenes',
    });
  });
});

describe('sanitizeSceneModeSummary', () => {
  it('recomputes governed labels and order from source-reported counts', () => {
    expect(
      sanitizeSceneModeSummary({
        text: '<script>not trusted</script>',
        modes: [
          { mode: 'video', count: 1, label: 'Anything' },
          { mode: 'decision', count: 2 },
        ],
      })
    ).toEqual({
      kind: 'mixed',
      totalScenes: 3,
      modes: [
        { mode: 'decision', label: 'Decision', count: 2 },
        { mode: 'video', label: 'Video', count: 1 },
      ],
      text: 'Decision 2, Video 1',
    });
  });

  it('rejects unknown, duplicate, or unreasonable mode counts', () => {
    expect(sanitizeSceneModeSummary({ modes: [{ mode: 'unknown', count: 1 }] })).toBeNull();
    expect(
      sanitizeSceneModeSummary({
        modes: [
          { mode: 'video', count: 1 },
          { mode: 'video', count: 2 },
        ],
      })
    ).toBeNull();
    expect(sanitizeSceneModeSummary({ modes: [{ mode: 'video', count: 0 }] })).toBeNull();
  });
});
