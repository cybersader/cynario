/**
 * sceneRows.ts — shared pure logic behind the three mobile Scenes-tab landing
 * variants (dd-2026-07-12 mobile beginning-page design review).
 */
import { describe, it, expect } from 'vitest';
import {
  buildAuthoredRows,
  buildFlowRows,
  buildNodeNeighbors,
  previewLine,
  sceneModeLabel,
} from './sceneRows';
import type { Scenario, ScenarioNode } from '@/types/scenario';

function node(id: string, overrides: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: id, content: `Content for ${id}`, outputs: [], ...overrides },
  };
}

function scenario(
  nodes: ScenarioNode[],
  edges: Scenario['edges'] = [],
  startNodeId?: string
): Scenario {
  return {
    id: 'scn-1',
    version: '2',
    meta: { title: 'Test scenario', created: '', modified: '' },
    nodes,
    edges,
    startNodeId,
  };
}

describe('previewLine', () => {
  it('takes the first non-empty line', () => {
    expect(previewLine('\n\n  Hello there  \nSecond line')).toBe('Hello there');
  });

  it('strips markup tokens and markdown punctuation', () => {
    expect(previewLine('# Heading with *bold* and {{ var }} and {% if x %}')).toBe(
      'Heading with bold and and'
    );
  });

  it('resolves [[wikilinks]] to their display text', () => {
    expect(previewLine('See [[Some Scene|the other scene]] for more')).toBe(
      'See the other scene for more'
    );
  });

  it('truncates long lines with an ellipsis', () => {
    const long = 'x'.repeat(200);
    const result = previewLine(long, 20);
    expect(result.length).toBe(20);
    expect(result.endsWith('…')).toBe(true);
  });

  it('returns empty string for empty/undefined content', () => {
    expect(previewLine(undefined)).toBe('');
    expect(previewLine('   \n  \n ')).toBe('');
  });
});

describe('sceneModeLabel', () => {
  it('labels known modes', () => {
    expect(sceneModeLabel('quiz')).toBe('Quiz');
    expect(sceneModeLabel('video')).toBe('Video');
    expect(sceneModeLabel('image')).toBe('Image');
  });

  it('defaults unset/unknown modes to Decision', () => {
    expect(sceneModeLabel(undefined)).toBe('Decision');
    expect(sceneModeLabel('bogus')).toBe('Decision');
  });
});

describe('buildAuthoredRows', () => {
  it('returns [] for a null scenario', () => {
    expect(buildAuthoredRows(null)).toEqual([]);
  });

  it('preserves the scenario nodes array order', () => {
    const s = scenario([node('c'), node('a'), node('b')], [], 'a');
    const rows = buildAuthoredRows(s);
    expect(rows.map((r) => r.id)).toEqual(['c', 'a', 'b']);
  });

  it('flags the start node and terminal (0-output) nodes', () => {
    const s = scenario(
      [node('start', { outputs: [{ id: 'o1' }] }), node('end', { outputs: [] })],
      [],
      'start'
    );
    const rows = buildAuthoredRows(s);
    expect(rows.find((r) => r.id === 'start')?.isStart).toBe(true);
    expect(rows.find((r) => r.id === 'start')?.terminal).toBe(false);
    expect(rows.find((r) => r.id === 'end')?.terminal).toBe(true);
    expect(rows.find((r) => r.id === 'end')?.pathCount).toBe(0);
  });
});

describe('buildFlowRows', () => {
  it('orders scenes start → branches by BFS depth', () => {
    const s = scenario(
      [node('c'), node('start'), node('a'), node('b')],
      [
        { id: 'e1', source: 'start', target: 'a' },
        { id: 'e2', source: 'start', target: 'b' },
        { id: 'e3', source: 'a', target: 'c' },
      ],
      'start'
    );
    const rows = buildFlowRows(s);
    expect(rows[0].id).toBe('start');
    expect(rows[0].depth).toBe(0);
    // a and b are both depth 1 (order between them not asserted — BFS queue order)
    expect(
      rows
        .filter((r) => r.depth === 1)
        .map((r) => r.id)
        .sort()
    ).toEqual(['a', 'b']);
    expect(rows.find((r) => r.id === 'c')?.depth).toBe(2);
  });

  it('appends scenes unreachable from start with depth -1, nothing dropped', () => {
    const s = scenario([node('start'), node('orphan')], [], 'start');
    const rows = buildFlowRows(s);
    expect(rows.map((r) => r.id)).toEqual(['start', 'orphan']);
    expect(rows.find((r) => r.id === 'orphan')?.depth).toBe(-1);
  });

  it('falls back to the first node as start when startNodeId/type are unset', () => {
    // getStartNode()'s own fallback (first node) — buildFlowRows just BFS's
    // from whatever getStartNode resolves to.
    const s = scenario([node('x'), node('y')], [], undefined);
    const rows = buildFlowRows(s);
    expect(rows.map((r) => r.id)).toEqual(['x', 'y']);
    expect(rows[0].isStart).toBe(true);
  });

  it('returns [] for a scenario with no nodes at all', () => {
    const s = scenario([], [], undefined);
    expect(buildFlowRows(s)).toEqual([]);
  });
});

describe('buildNodeNeighbors', () => {
  it('returns empty neighbors for a null scenario or unknown node', () => {
    expect(buildNodeNeighbors(null, 'x')).toEqual({ incoming: [], outgoing: [] });
    const s = scenario([node('a')], [], 'a');
    expect(buildNodeNeighbors(s, 'missing')).toEqual({ incoming: [], outgoing: [] });
  });

  it('resolves outgoing paths to their connected target, and leaves unconnected ones targetless', () => {
    const s = scenario(
      [
        node('start', {
          outputs: [
            { id: 'o1', label: 'Go on' },
            { id: 'o2', label: 'Escalate' },
          ],
        }),
        node('mid', { sceneMode: 'quiz' }),
      ],
      [{ id: 'e1', source: 'start', target: 'mid', sourceHandle: 'o1' }],
      'start'
    );
    const { outgoing } = buildNodeNeighbors(s, 'start');
    expect(outgoing).toHaveLength(2);
    const connected = outgoing.find((o) => o.outputId === 'o1')!;
    expect(connected.targetId).toBe('mid');
    expect(connected.targetTitle).toBe('mid');
    expect(connected.targetMode).toBe('Quiz');
    const unconnected = outgoing.find((o) => o.outputId === 'o2')!;
    expect(unconnected.targetId).toBeNull();
    expect(unconnected.label).toBe('Escalate');
  });

  it('collects every incoming path from other scenes, including converging branches', () => {
    const s = scenario(
      [
        node('a', { outputs: [{ id: 'oa', label: 'Contain' }] }),
        node('b', { outputs: [{ id: 'ob', label: 'Contain too' }] }),
        node('end', { outputs: [] }),
      ],
      [
        { id: 'e1', source: 'a', target: 'end', sourceHandle: 'oa' },
        { id: 'e2', source: 'b', target: 'end', sourceHandle: 'ob' },
      ],
      'a'
    );
    const { incoming } = buildNodeNeighbors(s, 'end');
    expect(incoming.map((n) => n.sourceId).sort()).toEqual(['a', 'b']);
    expect(incoming.find((n) => n.sourceId === 'a')?.label).toBe('Contain');
  });

  it('a terminal node has no outgoing neighbors', () => {
    const s = scenario([node('end', { outputs: [] })], [], 'end');
    expect(buildNodeNeighbors(s, 'end').outgoing).toEqual([]);
  });
});
