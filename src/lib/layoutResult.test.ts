import { describe, expect, it } from 'vitest';
import type { Node } from '@xyflow/svelte';
import type { LayoutEdgeRoute, LayoutResult } from './layoutEngines';
import { LatestLayoutRequest, routedEdgeGeometry, validateLayoutResult } from './layoutResult';

function node(id: string, x = 0, y = 0): Node {
  return { id, position: { x, y }, data: {} };
}

function route(edgeId = 'a-b'): LayoutEdgeRoute {
  return {
    edgeId,
    sections: [
      {
        startPoint: { x: 0, y: 10 },
        bendPoints: [
          { x: 40, y: 10 },
          { x: 40, y: 50 },
        ],
        endPoint: { x: 100, y: 50 },
      },
    ],
  };
}

describe('routedEdgeGeometry', () => {
  it('serializes bends in order and places the label at the distance midpoint', () => {
    expect(routedEdgeGeometry(route())).toEqual({
      path: 'M 0 10 L 40 10 L 40 50 L 100 50',
      labelX: 40,
      labelY: 40,
    });
  });

  it('supports disconnected ELK sections and rejects malformed geometry', () => {
    const split = route();
    split.sections.push({
      startPoint: { x: 100, y: 50 },
      endPoint: { x: 120, y: 70 },
    });
    expect(routedEdgeGeometry(split)?.path).toContain('M 100 50 L 120 70');

    const invalid = route();
    invalid.sections[0].bendPoints = [{ x: Number.NaN, y: 20 }];
    expect(routedEdgeGeometry(invalid)).toBeNull();
  });
});

describe('validateLayoutResult', () => {
  it('accepts exact finite nodes and known valid routes', () => {
    const result: LayoutResult = {
      nodes: [node('a'), node('b', 100, 50)],
      edgeRoutes: [route()],
    };
    expect(validateLayoutResult(result, ['a', 'b'], ['a-b'])).toBeNull();
  });

  it('rejects changed node sets, non-finite positions, error diagnostics, and bad routes', () => {
    expect(validateLayoutResult({ nodes: [node('a')] }, ['a', 'b'], [])).toMatch(/node count/i);
    expect(
      validateLayoutResult({ nodes: [node('a', Number.POSITIVE_INFINITY)] }, ['a'], [])
    ).toMatch(/non-finite/i);
    expect(
      validateLayoutResult(
        { nodes: [node('a')], diagnostics: [{ level: 'error', message: 'ELK refused input' }] },
        ['a'],
        []
      )
    ).toBe('ELK refused input');
    expect(
      validateLayoutResult({ nodes: [node('a')], edgeRoutes: [route('unknown')] }, ['a'], [])
    ).toMatch(/unknown edge/i);
  });
});

describe('LatestLayoutRequest', () => {
  it('allows only the newest request and supports explicit invalidation', () => {
    const requests = new LatestLayoutRequest();
    const first = requests.begin();
    const second = requests.begin();
    expect(requests.isCurrent(first)).toBe(false);
    expect(requests.isCurrent(second)).toBe(true);
    requests.invalidate();
    expect(requests.isCurrent(second)).toBe(false);
  });
});
