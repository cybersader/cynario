import { describe, expect, it } from 'vitest';
import {
  measureLayoutBounds,
  measureLayoutDisplacement,
  measureLayoutQuality,
  type LayoutEdge,
  type LayoutNode,
} from './layoutQuality';
import { layoutQualityFixtures } from './layoutQualityFixtures';

function node(id: string, x: number, y: number, width = 10, height = 10): LayoutNode {
  return { id, position: { x, y }, width, height };
}

function edge(source: string, target: string, points?: LayoutEdge['points']): LayoutEdge {
  return { id: `${source}-${target}`, source, target, points };
}

describe('layout quality fixtures', () => {
  it('provides deterministic representative graph shapes', () => {
    expect(Object.keys(layoutQualityFixtures)).toEqual([
      'hubPlusLinearPaths',
      'reconvergingDiamond',
      'cycle',
      'disconnectedNodes',
    ]);
    expect(layoutQualityFixtures.hubPlusLinearPaths.nodes).toHaveLength(7);
    expect(layoutQualityFixtures.hubPlusLinearPaths.edges).toHaveLength(6);
    expect(layoutQualityFixtures.reconvergingDiamond.nodes).toHaveLength(4);
    expect(layoutQualityFixtures.reconvergingDiamond.edges).toHaveLength(4);
    expect(layoutQualityFixtures.cycle.nodes).toHaveLength(3);
    expect(layoutQualityFixtures.cycle.edges).toHaveLength(3);
    expect(layoutQualityFixtures.disconnectedNodes.nodes).toHaveLength(3);
    expect(layoutQualityFixtures.disconnectedNodes.edges).toHaveLength(0);
  });

  it.each(Object.entries(layoutQualityFixtures))(
    '%s baseline has finite bounds and no accidental geometry defects',
    (_fixtureId, fixture) => {
      const metrics = measureLayoutQuality(fixture);
      expect(metrics.nodeOverlaps.count).toBe(0);
      expect(metrics.edgeCrossings.count).toBe(0);
      expect(metrics.routeThroughNodes.count).toBe(0);
      expect(Number.isFinite(metrics.bounds.width)).toBe(true);
      expect(Number.isFinite(metrics.bounds.height)).toBe(true);
      expect(metrics.bounds.width).toBeGreaterThan(0);
      expect(metrics.bounds.height).toBeGreaterThan(0);
    }
  );
});

describe('measureLayoutQuality', () => {
  it('counts positive-area node overlaps but not touching boxes', () => {
    const metrics = measureLayoutQuality({
      nodes: [node('a', 0, 0, 100, 100), node('b', 50, 40, 100, 100), node('touch', 100, 0)],
      edges: [],
    });

    expect(metrics.nodeOverlaps.count).toBe(1);
    expect(metrics.nodeOverlaps.totalArea).toBe(3_000);
    expect(metrics.nodeOverlaps.overlaps).toEqual([{ nodeIds: ['a', 'b'], area: 3_000 }]);
  });

  it('counts proper edge segment crossings and excludes shared endpoints', () => {
    const crossing = measureLayoutQuality({
      nodes: [
        node('northwest', 0, 0),
        node('northeast', 100, 0),
        node('southwest', 0, 100),
        node('southeast', 100, 100),
      ],
      edges: [edge('northwest', 'southeast'), edge('northeast', 'southwest')],
    });

    expect(crossing.edgeCrossings.count).toBe(1);
    expect(crossing.edgeCrossings.crossings[0]).toEqual({
      edgeIds: ['northwest-southeast', 'northeast-southwest'],
      segmentIndexes: [0, 0],
      point: { x: 55, y: 55 },
    });

    const sharedEndpoint = measureLayoutQuality({
      nodes: [node('hub', 0, 0), node('left', -100, 100), node('right', 100, 100)],
      edges: [edge('hub', 'left'), edge('hub', 'right')],
    });
    expect(sharedEndpoint.edgeCrossings.count).toBe(0);
  });

  it('counts each explicitly supplied route that passes through a non-endpoint node once', () => {
    const nodes = [
      node('source', -5, 45),
      node('blocker', 90, 40, 20, 20),
      node('target', 195, 45),
    ];
    const routed = measureLayoutQuality({
      nodes,
      edges: [
        edge('source', 'target', [
          { x: 0, y: 50 },
          { x: 100, y: 50 },
          { x: 200, y: 50 },
        ]),
      ],
    });

    expect(routed.routeThroughNodes).toEqual({
      count: 1,
      intersections: [{ edgeId: 'source-target', nodeId: 'blocker' }],
    });

    const withoutSuppliedRoute = measureLayoutQuality({
      nodes,
      edges: [edge('source', 'target')],
    });
    expect(withoutSuppliedRoute.routeThroughNodes.count).toBe(0);
  });
});

describe('measureLayoutBounds', () => {
  it('measures the full rendered bounding box and width-to-height aspect ratio', () => {
    expect(measureLayoutBounds([node('a', -20, 10, 30, 20), node('b', 40, -10, 10, 50)])).toEqual({
      x: -20,
      y: -10,
      width: 70,
      height: 50,
      area: 3_500,
      aspectRatio: 1.4,
    });
  });

  it('returns neutral bounds for an empty layout', () => {
    expect(measureLayoutBounds([])).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      area: 0,
      aspectRatio: null,
    });
  });
});

describe('measureLayoutDisplacement', () => {
  it('matches nodes by ID independent of order and reports additions/removals', () => {
    const displacement = measureLayoutDisplacement(
      [node('a', 0, 0), node('b', 10, 10), node('removed', 30, 30)],
      [node('b', 13, 10), node('added', 50, 50), node('a', 0, 4)]
    );

    expect(displacement.matchedNodeCount).toBe(2);
    expect(displacement.total).toBe(7);
    expect(displacement.mean).toBe(3.5);
    expect(displacement.rootMeanSquare).toBeCloseTo(Math.sqrt(12.5));
    expect(displacement.max).toBe(4);
    expect(displacement.byNodeId).toEqual([
      { nodeId: 'a', dx: 0, dy: 4, distance: 4 },
      { nodeId: 'b', dx: 3, dy: 0, distance: 3 },
    ]);
    expect(displacement.missingFromBefore).toEqual(['added']);
    expect(displacement.missingFromAfter).toEqual(['removed']);
  });

  it('returns zero aggregates when layouts share no node IDs', () => {
    expect(measureLayoutDisplacement([node('before', 0, 0)], [node('after', 10, 10)])).toEqual({
      matchedNodeCount: 0,
      total: 0,
      mean: 0,
      rootMeanSquare: 0,
      max: 0,
      byNodeId: [],
      missingFromBefore: ['after'],
      missingFromAfter: ['before'],
    });
  });
});
