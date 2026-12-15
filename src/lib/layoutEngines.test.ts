/**
 * layoutEngines.ts — the dagre/elk registry `handleAutoLayout` and the
 * Settings picker both read from (dd-2026-07-11 canvas-layout §2/§5). Every
 * engine in the registry must honor the same contract regardless of its
 * underlying implementation (dagre sync, elk async):
 *   1. Same node-id set in → out.
 *   2. Finite positions for every node.
 *   3. Direction actually reaches the solve: TB grows along y, LR grows
 *      along x, for BOTH engines identically (an "LR round-trip" — flipping
 *      layoutDirection and re-running produces the flow-appropriate axis
 *      regardless of which engine is selected).
 *   4. `layoutEngineLabels` has one label per registry entry (keeps the
 *      Settings picker from silently missing an option).
 */
import { describe, it, expect } from 'vitest';
import type { Node, Edge } from '@xyflow/svelte';
import { layoutEngines, layoutEngineLabels, type LayoutEngineId } from './layoutEngines';

function node(id: string, overrides: Partial<Node> = {}): Node {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: {},
    measured: { width: 200, height: 120 },
    ...overrides,
  };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

const engineIds = Object.keys(layoutEngines) as LayoutEngineId[];

describe('layoutEngines registry', () => {
  it('registers both dagre and elk', () => {
    expect(engineIds.sort()).toEqual(['dagre', 'elk']);
  });

  it('has a label for every registered engine', () => {
    for (const id of engineIds) {
      expect(typeof layoutEngineLabels[id]).toBe('string');
      expect(layoutEngineLabels[id].length).toBeGreaterThan(0);
    }
  });

  describe.each(engineIds)('%s engine', (id) => {
    const engine = layoutEngines[id];

    it('preserves the node-id set', async () => {
      const nodes = [node('a'), node('b'), node('c')];
      const edges = [edge('a', 'b'), edge('a', 'c')];
      const result = await engine.layout(nodes, edges, { direction: 'TB' });
      expect(result.map((n) => n.id).sort()).toEqual(['a', 'b', 'c']);
    });

    it('keeps the node-only adapter aligned with the rich result seam', async () => {
      const nodes = [node('a'), node('b')];
      const edges = [edge('a', 'b')];

      const richResult = await engine.layoutResult(nodes, edges, { direction: 'LR' });
      const legacyNodes = await engine.layout(nodes, edges, { direction: 'LR' });

      expect(legacyNodes).toEqual(richResult.nodes);
      if (id === 'elk') {
        expect(richResult.edgeRoutes?.[0].edgeId).toBe('a-b');
      } else {
        expect(richResult.edgeRoutes).toBeUndefined();
      }
    });

    it('produces finite positions for every node', async () => {
      const nodes = [node('a'), node('b'), node('c')];
      const edges = [edge('a', 'b'), edge('a', 'c')];
      const result = await engine.layout(nodes, edges, { direction: 'LR' });
      for (const n of result) {
        expect(Number.isFinite(n.position.x)).toBe(true);
        expect(Number.isFinite(n.position.y)).toBe(true);
      }
    });

    it('LR round-trip: flipping direction re-solves along the flow-appropriate axis', async () => {
      const nodes = [node('a'), node('b')];
      const edges = [edge('a', 'b')];

      const tb = await engine.layout(nodes, edges, { direction: 'TB' });
      const lr = await engine.layout(nodes, edges, { direction: 'LR' });

      const tbA = tb.find((n) => n.id === 'a')!;
      const tbB = tb.find((n) => n.id === 'b')!;
      const lrA = lr.find((n) => n.id === 'a')!;
      const lrB = lr.find((n) => n.id === 'b')!;

      expect(tbB.position.y).toBeGreaterThan(tbA.position.y);
      expect(lrB.position.x).toBeGreaterThan(lrA.position.x);
    });
  });
});
