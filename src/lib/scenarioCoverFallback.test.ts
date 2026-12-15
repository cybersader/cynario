import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import {
  sanitizeCoverModePresence,
  scenarioCoverFallbackDescriptor,
} from './scenarioCoverFallback';

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: 'scenario-alpha',
    version: '2.0',
    meta: {
      title: 'Original label',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'one',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'Decision label',
          content: 'Original prose',
          sceneMode: 'decision',
          outputs: [],
        },
      },
      {
        id: 'two',
        type: 'node',
        position: { x: 120, y: 40 },
        data: { title: 'Quiz label', content: 'Question', sceneMode: 'quiz', outputs: [] },
      },
    ],
    edges: [],
    ...overrides,
  };
}

describe('scenario cover fallback descriptor', () => {
  it('returns an identical descriptor for repeated input', () => {
    const input = scenario();

    expect(scenarioCoverFallbackDescriptor(input)).toEqual(scenarioCoverFallbackDescriptor(input));
  });

  it('is invariant to topology, counts, rules, positions, prose, and labels', () => {
    const original = scenario();
    const changed = scenario({
      meta: {
        ...original.meta,
        title: 'Completely different label',
        description: 'Different library copy',
        tags: ['changed'],
      },
      nodes: [
        {
          id: 'renamed-node',
          type: 'outcome',
          position: { x: 999, y: -450 },
          data: {
            title: 'Changed node label',
            content: 'Changed content and topology',
            sceneMode: 'decision',
            outputs: [
              {
                id: 'changed-output',
                label: 'Changed output label',
                metadata: { mark: { score: 1 } },
              },
            ],
          },
        },
        {
          id: 'quiz-copy-a',
          type: 'custom',
          position: { x: 4, y: 8 },
          data: { title: 'A', content: '', sceneMode: 'quiz', outputs: [] },
        },
        {
          id: 'quiz-copy-b',
          type: 'start',
          position: { x: 16, y: 32 },
          data: { title: 'B', content: 'More nodes', sceneMode: 'quiz', outputs: [] },
        },
      ],
      edges: [
        {
          id: 'edge-a',
          source: 'renamed-node',
          target: 'quiz-copy-a',
          data: { logic: { rules: [{ id: 'changed-rule', do: [] }] } },
        },
        { id: 'edge-b', source: 'quiz-copy-a', target: 'quiz-copy-b' },
      ],
      variables: [{ id: 'score', label: 'Renamed rule input', type: 'number', initial: 99 }],
    });

    expect(scenarioCoverFallbackDescriptor(changed)).toEqual(
      scenarioCoverFallbackDescriptor(original)
    );
  });

  it('uses scenario identity as a stable visual cue', () => {
    const alpha = scenarioCoverFallbackDescriptor(scenario({ id: 'scenario-alpha' }));
    const beta = scenarioCoverFallbackDescriptor(scenario({ id: 'scenario-beta' }));

    expect(alpha.seed).not.toBe(beta.seed);
    expect(alpha.signature).not.toBe(beta.signature);
  });

  it('uses governed Mode presence, not Mode counts, as a visual cue', () => {
    const decisionOnly = scenarioCoverFallbackDescriptor(
      scenario({ nodes: [scenario().nodes[0], { ...scenario().nodes[0], id: 'duplicate' }] })
    );
    const mixed = scenarioCoverFallbackDescriptor(scenario());

    expect(decisionOnly.modes).toEqual(['decision']);
    expect(mixed.modes).toEqual(['decision', 'quiz']);
    expect(decisionOnly.signature).not.toBe(mixed.signature);
  });

  it('keeps seeded palette and geometry stable when the same scenario Mode metadata evolves', () => {
    const decisionOnly = scenarioCoverFallbackDescriptor(
      scenario({ nodes: [scenario().nodes[0]] })
    );
    const mixed = scenarioCoverFallbackDescriptor(scenario());
    const visualDescriptor = (descriptor: ReturnType<typeof scenarioCoverFallbackDescriptor>) => {
      const { modes: _modes, signature: _signature, ...visual } = descriptor;
      return visual;
    };

    expect(visualDescriptor(decisionOnly)).toEqual(visualDescriptor(mixed));
  });

  it('keeps generated colors inside the calm low-saturation blue range', () => {
    for (let index = 0; index < 128; index += 1) {
      const descriptor = scenarioCoverFallbackDescriptor(scenario({ id: `scenario-${index}` }));
      const hues = [descriptor.hueA, descriptor.hueB, descriptor.accentHue];
      const saturations = [
        descriptor.saturationA,
        descriptor.saturationB,
        descriptor.accentSaturation,
      ];

      expect(hues.every((hue) => hue >= 180 && hue <= 232)).toBe(true);
      expect(new Set(hues).size).toBeLessThanOrEqual(3);
      expect(Math.max(...hues) - Math.min(...hues)).toBeLessThanOrEqual(28);
      expect(saturations.every((saturation) => saturation >= 16 && saturation <= 34)).toBe(true);
    }
  });

  it('uses the same legacy coercion and shape inference as the editor Mode summary', () => {
    expect(
      sanitizeCoverModePresence([
        { data: { sceneMode: 'video', video: { src: 'ignored' } } },
        { data: { sceneMode: 'basic' } },
        { data: { sceneMode: 'unknown', outputs: [] } },
        { data: { contentType: 'slides', outputs: [] } },
        { data: { sceneMode: 'video' } },
      ])
    ).toEqual(['decision', 'slides', 'video']);
  });
});
