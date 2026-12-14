import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import { preflightScorm12Export } from './export';

function scenario(version = '2.1'): Scenario {
  return {
    id: 'scorm-spatial',
    version,
    startNodeId: 'start',
    meta: {
      title: 'SCORM spatial fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: '',
          outputs: [
            {
              id: 'legacy-region',
              type: 'button',
              label: 'Cabinet',
              presentations: {
                image: {
                  v: 1,
                  geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                },
              },
            },
          ],
        } as never,
      },
    ],
    edges: [],
  };
}

describe('SCORM 1.2 Scenario canonicalization', () => {
  it('preflights a valid Scenario 2.1 receipt through the 3.0 migration boundary', async () => {
    const result = await preflightScorm12Export({
      content: { kind: 'scenario', scenario: scenario() },
      scorePolicy: { kind: 'none' },
    });
    expect(result.ok).toBe(true);
    expect(result.fingerprint).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect(result.sceneCount).toBe(1);
  });

  it.each([
    ['future major', scenario('4.0')],
    [
      'malformed current polygon',
      {
        ...scenario('3.0'),
        nodes: [
          {
            ...scenario('3.0').nodes[0],
            data: {
              ...scenario('3.0').nodes[0].data,
              outputs: [
                {
                  id: 'bad',
                  type: 'button',
                  label: 'Bad',
                  presentations: {
                    image: {
                      v: 2,
                      geometry: {
                        kind: 'polygon',
                        points: [
                          { x: 0.1, y: 0.1 },
                          { x: 0.8, y: 0.8 },
                        ],
                      },
                    },
                  },
                },
              ],
            },
          },
        ],
      } as Scenario,
    ],
  ])('refuses %s before package assembly', async (_label, value) => {
    const result = await preflightScorm12Export({
      content: { kind: 'scenario', scenario: value },
      scorePolicy: { kind: 'none' },
    });
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
