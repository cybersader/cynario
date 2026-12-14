import { describe, expect, it } from 'vitest';
import type { Scenario, ScenarioEdge, ScenarioNode } from '@/types/scenario';
import { buildNarrativeTopology, buildTopology } from './scenarioTopology';

function node(id: string, x: number, y: number, type: ScenarioNode['type'] = 'node'): ScenarioNode {
  return {
    id,
    type,
    position: { x, y },
    data: { title: id, content: '' },
  };
}

function edge(id: string, source: string, target: string): ScenarioEdge {
  return { id, source, target };
}

function scenario(nodes: ScenarioNode[], edges: ScenarioEdge[]): Scenario {
  return {
    id: 'scenario-map',
    version: '2',
    meta: {
      title: 'Narrative Map',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes,
    edges,
  };
}

describe('neutral Scenario Narrative Map geometry', () => {
  it('normalizes meaningful authored positions into the shared responsive viewBox', () => {
    const map = buildTopology(
      scenario(
        [node('start', 100, 100, 'start'), node('branch', 420, 40), node('end', 720, 280)],
        [edge('a', 'start', 'branch'), edge('b', 'branch', 'end')]
      )
    );

    expect(map.source).toBe('authored');
    expect(map.nodes.map(({ id }) => id)).toEqual(['start', 'branch', 'end']);
    expect(map.nodes.every(({ x, y }) => x >= 0 && x <= map.w && y >= 0 && y <= map.h)).toBe(true);
    expect(map.nodes.find(({ id }) => id === 'start')!.x).toBeLessThan(
      map.nodes.find(({ id }) => id === 'end')!.x
    );
  });

  it('falls back deterministically when authored coordinates are collapsed', () => {
    const input = scenario(
      [node('start', 20, 20, 'start'), node('left', 20, 20), node('right', 20, 20)],
      [edge('a', 'start', 'left'), edge('b', 'start', 'right')]
    );

    const first = buildTopology(input);
    const second = buildTopology(structuredClone(input));

    expect(first.source).toBe('derived');
    expect(second).toEqual(first);
    expect(new Set(first.nodes.map(({ x, y }) => `${x}:${y}`)).size).toBe(3);
  });

  it('does not misclassify a forward reconvergence as a loop', () => {
    const map = buildTopology(
      scenario(
        [
          node('start', 0, 80, 'start'),
          node('left', 200, 20),
          node('right', 200, 140),
          node('merge', 420, 80),
        ],
        [
          edge('a', 'start', 'left'),
          edge('b', 'start', 'right'),
          edge('c', 'left', 'merge'),
          edge('d', 'right', 'merge'),
        ]
      )
    );

    expect(map.wires).toHaveLength(4);
    expect(map.wires.every((wire) => !wire.dashed && wire.tone === 'mute')).toBe(true);
  });

  it('falls back to collision-free layering when authored card footprints overlap', () => {
    const map = buildTopology(
      scenario(
        [node('start', 0, 0, 'start'), node('middle', 10, 0), node('end', 1000, 0)],
        [edge('a', 'start', 'middle'), edge('b', 'middle', 'end')]
      ),
      { width: 880, height: 340, nodeWidth: 120, nodeHeight: 58 }
    );

    expect(map.source).toBe('derived');
    for (let first = 0; first < map.nodes.length; first += 1) {
      for (let second = first + 1; second < map.nodes.length; second += 1) {
        const dx = Math.abs(map.nodes[first].x - map.nodes[second].x);
        const dy = Math.abs(map.nodes[first].y - map.nodes[second].y);
        expect(dx >= map.nodeWidth || dy >= map.nodeHeight).toBe(true);
      }
    }
  });

  it('does not present an acyclic once-only edge as a graph loop', () => {
    const once = edge('once', 'start', 'end');
    once.data = { logic: { once: true } };
    const map = buildTopology(
      scenario([node('start', 0, 0, 'start'), node('end', 300, 0)], [once])
    );

    expect(map.wires).toEqual([expect.objectContaining({ dashed: false, tone: 'mute' })]);
  });

  it('marks only genuine strongly connected loop regions as warnings', () => {
    const map = buildTopology(
      scenario(
        [node('start', 0, 80, 'start'), node('one', 200, 40), node('two', 400, 100)],
        [edge('a', 'start', 'one'), edge('b', 'one', 'two'), edge('c', 'two', 'one')]
      )
    );

    expect(map.wires[0]).toMatchObject({ dashed: false, tone: 'mute' });
    expect(map.wires.slice(1).every((wire) => wire.dashed && wire.tone === 'warn')).toBe(true);
  });
});

describe('Narrative Map outline topology', () => {
  it('groups parallel choices and identifies a shortcut detour, a closing loop, and unreachable scenes', () => {
    const start = node('start', 0, 0, 'start');
    start.data.outputs = [
      { id: 'direct-a', type: 'button', label: 'Direct route' },
      { id: 'direct-b', type: 'button', label: 'Skip ahead' },
    ];
    const map = buildNarrativeTopology(
      scenario(
        [start, node('detour', 0, 0), node('rejoin', 0, 0), node('unreachable', 0, 0)],
        [
          { ...edge('a', 'start', 'rejoin'), sourceHandle: 'direct-a' },
          { ...edge('b', 'start', 'rejoin'), sourceHandle: 'direct-b' },
          edge('c', 'start', 'detour'),
          edge('d', 'detour', 'rejoin'),
          edge('e', 'rejoin', 'start'),
          edge('broken', 'start', 'missing'),
        ]
      )
    );

    expect(map.pathCount).toBe(5);
    expect(
      map.paths.find(({ source, target }) => source === 'start' && target === 'rejoin')
    ).toMatchObject({
      count: 2,
      labels: ['Direct route', 'Skip ahead'],
      loop: false,
    });
    expect(map.paths.filter(({ loop }) => loop)).toMatchObject([
      { source: 'rejoin', target: 'start' },
    ]);
    expect(map.scenes.filter(({ optional }) => optional).map(({ id }) => id)).toEqual(['detour']);
    expect(map.chapters.at(-1)).toMatchObject({
      name: 'Unreachable scenes',
      scenes: [{ id: 'unreachable' }],
    });
  });

  it('keeps bypassable branches together and splits a long story only after a chokepoint', () => {
    const ids = [
      'start',
      'left',
      'left-next',
      'right',
      'right-next',
      'merge',
      'next',
      'six',
      'seven',
      'end',
    ];
    const map = buildNarrativeTopology(
      scenario(
        ids.map((id) => node(id, 0, 0, id === 'start' ? 'start' : 'node')),
        [
          edge('a', 'start', 'left'),
          edge('b', 'start', 'right'),
          edge('c', 'left', 'left-next'),
          edge('c2', 'left-next', 'merge'),
          edge('d', 'right', 'right-next'),
          edge('d2', 'right-next', 'merge'),
          edge('e', 'merge', 'next'),
          edge('f', 'next', 'six'),
          edge('g', 'six', 'seven'),
          edge('h', 'seven', 'end'),
        ]
      )
    );

    expect(map.chapters[0].scenes.map(({ id }) => id).sort()).toEqual([
      'left',
      'left-next',
      'merge',
      'right',
      'right-next',
      'start',
    ]);
    expect(map.chapters[1].scenes.map(({ id }) => id)).toEqual(['next', 'six', 'seven', 'end']);
    expect(map.scenes.some(({ optional }) => optional)).toBe(false);
  });
});
