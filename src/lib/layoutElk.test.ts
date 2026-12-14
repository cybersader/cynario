/**
 * layoutElk.ts — the elkjs `layered` engine variant (dd-2026-07-11 canvas-layout
 * §2/§5, `layoutEngine: 'elk'`). Pins:
 *   1. Real `measured` node sizes are fed to elk (native — no hand-fed box).
 *   2. Unmeasured nodes fall back to the configured default, same as dagre.
 *   3. TB solves top-to-bottom (y increases downstream); LR solves
 *      left-to-right (x increases downstream) — direction actually reaches
 *      the underlying elk graph, not just the option object.
 *   4. Positions are finite for isolated (zero-edge) nodes — no NaN/undefined
 *      from a node elk didn't place.
 */
import { describe, it, expect } from 'vitest';
import type { Node, Edge } from '@xyflow/svelte';
import { applyElkLayout, applyElkLayoutResult } from './layoutElk';

function node(id: string, overrides: Partial<Node> = {}): Node {
  return {
    id,
    type: 'node',
    position: { x: 0, y: 0 },
    data: {},
    ...overrides,
  };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

describe('applyElkLayout', () => {
  it('returns the input unchanged for an empty node list', async () => {
    const result = await applyElkLayout([], []);
    expect(result).toEqual([]);
  });

  it('solves TB top-to-bottom: a downstream node lands strictly below its source', async () => {
    const nodes = [node('a'), node('b')];
    const edges = [edge('a', 'b')];

    const laidOut = await applyElkLayout(nodes, edges, { direction: 'TB' });
    const a = laidOut.find((n) => n.id === 'a')!;
    const b = laidOut.find((n) => n.id === 'b')!;

    expect(b.position.y).toBeGreaterThan(a.position.y);
  });

  it('solves LR left-to-right: a downstream node lands strictly right of its source', async () => {
    const nodes = [node('a'), node('b')];
    const edges = [edge('a', 'b')];

    const laidOut = await applyElkLayout(nodes, edges, { direction: 'LR' });
    const a = laidOut.find((n) => n.id === 'a')!;
    const b = laidOut.find((n) => n.id === 'b')!;

    expect(b.position.x).toBeGreaterThan(a.position.x);
  });

  it("uses a node's own measured width/height instead of the shared default (no overlap between disparate sizes)", async () => {
    const nodes = [
      node('wide', { measured: { width: 500, height: 100 } }),
      node('narrow', { measured: { width: 100, height: 100 } }),
    ];
    // No edges — two disconnected components; elk is free to place them in
    // either order, but each must occupy its OWN measured footprint (not a
    // shared default box) with no overlap between them.
    const laidOut = await applyElkLayout(nodes, [], { direction: 'TB' });
    const wide = laidOut.find((n) => n.id === 'wide')!;
    const narrow = laidOut.find((n) => n.id === 'narrow')!;

    const wideBox = { left: wide.position.x, right: wide.position.x + 500 };
    const narrowBox = { left: narrow.position.x, right: narrow.position.x + 100 };
    const xOverlaps = wideBox.left < narrowBox.right && narrowBox.left < wideBox.right;

    const wideYBox = { top: wide.position.y, bottom: wide.position.y + 100 };
    const narrowYBox = { top: narrow.position.y, bottom: narrow.position.y + 100 };
    const yOverlaps = wideYBox.top < narrowYBox.bottom && narrowYBox.top < wideYBox.bottom;

    // Non-overlapping in at least one axis proves each node's own size (not
    // a shared default) was used to place it.
    expect(xOverlaps && yOverlaps).toBe(false);
  });

  it('falls back to the configured default box when a node has no `measured` size', async () => {
    const nodes = [node('a'), node('b')];
    const laidOut = await applyElkLayout(nodes, [edge('a', 'b')], {
      direction: 'TB',
      nodeWidth: 280,
      nodeHeight: 150,
      rankSep: 80,
    });
    const a = laidOut.find((n) => n.id === 'a')!;
    const b = laidOut.find((n) => n.id === 'b')!;
    // elk centers within its own layer differently than dagre, but the rank
    // gap must still reflect the fed default height + rankSep, not 0/NaN.
    expect(b.position.y - a.position.y).toBeGreaterThanOrEqual(150);
  });

  it('is stable for isolated (zero-edge) nodes — no NaN/undefined positions', async () => {
    const nodes = [node('solo', { measured: { width: 320, height: 220 } })];
    const laidOut = await applyElkLayout(nodes, [], { direction: 'TB' });
    expect(Number.isFinite(laidOut[0].position.x)).toBe(true);
    expect(Number.isFinite(laidOut[0].position.y)).toBe(true);
  });

  it('preserves every node id from input to output', async () => {
    const nodes = [node('a'), node('b'), node('c')];
    const edges = [edge('a', 'b'), edge('a', 'c')];
    const laidOut = await applyElkLayout(nodes, edges, { direction: 'LR' });
    expect(laidOut.map((n) => n.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('preserves routed edge sections in the rich result', async () => {
    const result = await applyElkLayoutResult([node('a'), node('b')], [edge('a', 'b')], {
      direction: 'LR',
    });

    expect(result.edgeRoutes).toHaveLength(1);
    expect(result.edgeRoutes?.[0].edgeId).toBe('a-b');
    expect(result.edgeRoutes?.[0].sections.length).toBeGreaterThan(0);

    const section = result.edgeRoutes?.[0].sections[0];
    expect(section?.startPoint.x).toBeLessThan(section?.endPoint.x ?? Number.NEGATIVE_INFINITY);
    expect(Number.isFinite(section?.startPoint.y)).toBe(true);
    expect(Number.isFinite(section?.endPoint.y)).toBe(true);
  });

  it('keeps output/source-handle order on the rendered source side', async () => {
    const nodes = [
      node('source', {
        measured: { width: 200, height: 120 },
        data: {
          title: 'Source',
          content: '',
          outputs: [
            { id: 'first', label: 'First', order: 0 },
            { id: 'second', label: 'Second', order: 1 },
          ],
        },
      }),
      node('first-target', { measured: { width: 100, height: 80 } }),
      node('second-target', { measured: { width: 100, height: 80 } }),
    ];
    const edges = [
      { ...edge('source', 'first-target'), id: 'first-edge', sourceHandle: 'first' },
      { ...edge('source', 'second-target'), id: 'second-edge', sourceHandle: 'second' },
    ];

    const leftToRight = await applyElkLayoutResult(nodes, edges, {
      direction: 'LR',
    });
    const lrRoutes = new Map(leftToRight.edgeRoutes?.map((route) => [route.edgeId, route]));
    expect(lrRoutes.get('first-edge')!.sections[0].startPoint.y).toBeLessThan(
      lrRoutes.get('second-edge')!.sections[0].startPoint.y
    );

    const topToBottom = await applyElkLayoutResult(nodes, edges, {
      direction: 'TB',
    });
    const tbRoutes = new Map(topToBottom.edgeRoutes?.map((route) => [route.edgeId, route]));
    expect(tbRoutes.get('first-edge')!.sections[0].startPoint.x).toBeLessThan(
      tbRoutes.get('second-edge')!.sections[0].startPoint.x
    );
  });

  it('returns deterministic nodes and routes for the same input', async () => {
    const nodes = [node('a'), node('b'), node('c')];
    const edges = [edge('a', 'b'), edge('a', 'c')];

    const first = await applyElkLayoutResult(nodes, edges, { direction: 'TB' });
    const second = await applyElkLayoutResult(nodes, edges, { direction: 'TB' });

    expect(second).toEqual(first);
  });

  it('rejects an invalid graph without mutating the input', async () => {
    const nodes = [
      node('a', {
        position: { x: 17, y: 23 },
        data: { title: 'Original' },
      }),
    ];
    const edges = [edge('a', 'missing')];
    const before = structuredClone({ nodes, edges });

    await expect(applyElkLayoutResult(nodes, edges, { direction: 'TB' })).rejects.toThrow(
      'Referenced shape does not exist'
    );
    expect({ nodes, edges }).toEqual(before);
  });
});
