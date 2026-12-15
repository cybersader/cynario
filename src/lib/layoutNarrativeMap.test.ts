import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/svelte';
import {
  applyNarrativeMapLayoutResult,
  hasMeaningfulAuthoredLayout,
  tidyAuthoredLayout,
  tidyHubLanes,
} from './layoutNarrativeMap';

function node(id: string, x: number, y: number, width = 120, height = 80): Node {
  return {
    id,
    type: 'node',
    position: { x, y },
    measured: { width, height },
    data: { title: id, content: '' },
  };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

describe('Narrative Map layout policy', () => {
  it('recognizes meaningful authored structure but not collapsed imports', () => {
    expect(hasMeaningfulAuthoredLayout([node('a', 0, 0), node('b', 300, 0)])).toBe(true);
    expect(hasMeaningfulAuthoredLayout([node('a', 0, 0), node('b', 10, 5)])).toBe(false);
  });

  it('removes overlap while preserving authored rows and within-row order', () => {
    const result = tidyAuthoredLayout([
      node('index', 0, 40, 160),
      node('a1', 180, 0, 220),
      node('a2', 360, 0, 220),
      node('b1', 180, 180, 220),
      node('b2', 360, 180, 220),
    ]);
    const byId = new Map(result.map((item) => [item.id, item]));

    expect(byId.get('index')!.position.x).toBeLessThan(byId.get('a1')!.position.x);
    expect(byId.get('a1')!.position.x).toBeLessThan(byId.get('a2')!.position.x);
    expect(byId.get('b1')!.position.x).toBeLessThan(byId.get('b2')!.position.x);
    expect(byId.get('b1')!.position.y).toBeGreaterThan(byId.get('a1')!.position.y);
    expect(byId.get('a2')!.position.x - byId.get('a1')!.position.x).toBeGreaterThanOrEqual(276);
    expect(byId.get('b1')!.position.y - byId.get('a1')!.position.y).toBeGreaterThanOrEqual(168);
  });

  it('turns a hub plus chained sections into compact semantic lanes', () => {
    const nodes = [
      node('hub', 0, 0),
      node('a1', 0, 0),
      node('a2', 0, 0),
      node('b1', 0, 0),
      node('b2', 0, 0),
      node('c1', 0, 0),
      node('c2', 0, 0),
    ];
    const edges = [
      edge('hub', 'a1'),
      edge('hub', 'b1'),
      edge('hub', 'c1'),
      edge('a1', 'a2'),
      edge('a2', 'b1'),
      edge('b1', 'b2'),
      edge('b2', 'c1'),
      edge('c1', 'c2'),
    ];
    const result = tidyHubLanes(nodes, edges)!;
    const byId = new Map(result.map((item) => [item.id, item.position]));

    expect(byId.get('a1')!.y).toBeLessThan(byId.get('b1')!.y);
    expect(byId.get('b1')!.y).toBeLessThan(byId.get('c1')!.y);
    expect(byId.get('a1')!.x).toBeLessThan(byId.get('a2')!.x);
    expect(byId.get('b1')!.x).toBeLessThan(byId.get('b2')!.x);
    expect(byId.get('c1')!.x).toBeLessThan(byId.get('c2')!.x);
  });

  it('preserves meaningful maps and uses routed ELK placement for collapsed maps', async () => {
    const authored = await applyNarrativeMapLayoutResult(
      [node('a', 0, 0), node('b', 300, 0)],
      [edge('a', 'b')],
      { direction: 'TB' }
    );
    expect(authored.diagnostics?.[0].code).toBe('authored-structure-preserved');
    expect(authored.edgeRoutes).toBeUndefined();

    const collapsed = await applyNarrativeMapLayoutResult(
      [node('a', 0, 0), node('b', 0, 0)],
      [edge('a', 'b')],
      { direction: 'TB' }
    );
    expect(collapsed.nodes[1].position.y).toBeGreaterThan(collapsed.nodes[0].position.y);
    expect(collapsed.edgeRoutes).toHaveLength(1);
  });
});
