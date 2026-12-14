/**
 * layout.ts — measured-size dagre feed (dd-2026-07-11 canvas quick wins).
 *
 * Root bug: dagre was told every node is a fixed 280×150 box regardless of its
 * real rendered size, so rank separation was computed against a fiction — tall
 * nodes overlapped their neighbors' ranks, short nodes left dead air. The same
 * `measured` dimensions are what Svelte Flow's MiniMap reads, so the fix also
 * closes the minimap-misalignment bug as a side effect. These tests pin:
 *   1. A node's OWN `measured` size (not the global default) drives both its
 *      rank spacing AND the top-left position correction.
 *   2. Unmeasured nodes (not yet rendered) fall back to the configured default
 *      — same behavior as before this change, so nothing regresses.
 *   3. A taller measured node increases the downstream rank gap versus the
 *      fixed-box baseline (the actual jank this fixes).
 */
import { describe, it, expect } from 'vitest';
import type { Node, Edge } from '@xyflow/svelte';
import { applyDagreLayout } from './layout';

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

describe('applyDagreLayout — measured node sizes', () => {
  it('falls back to the configured default box when a node has no `measured` size', () => {
    const nodes = [node('a'), node('b')];
    const edges = [edge('a', 'b')];

    const laidOut = applyDagreLayout(nodes, edges, { direction: 'TB' });
    const a = laidOut.find((n) => n.id === 'a')!;
    const b = laidOut.find((n) => n.id === 'b')!;

    // Same fixed-box behavior as before the fix: both ranks spaced using the
    // default 280×150 box (ranksep 80) → center-to-center gap of 150 + 80.
    expect(b.position.y - a.position.y).toBeCloseTo(230, 0);
  });

  it("uses a node's own measured width/height to correct its top-left position", () => {
    const nodes = [
      node('wide', { measured: { width: 500, height: 100 } }),
      node('narrow', { measured: { width: 100, height: 100 } }),
    ];
    // No edges — same rank, side by side (nodesep applies).
    const laidOut = applyDagreLayout(nodes, [], { direction: 'TB' });
    const wide = laidOut.find((n) => n.id === 'wide')!;
    const narrow = laidOut.find((n) => n.id === 'narrow')!;

    // Dagre centers each node at its rank position; the top-left x must be
    // offset by THAT node's own half-width, not a shared default.
    // The gap between their right/left edges should be >= nodeSep (50).
    const wideRight = wide.position.x + 500;
    const gap = narrow.position.x - wideRight;
    expect(gap).toBeGreaterThanOrEqual(49); // allow for rounding
  });

  it('grows the downstream rank gap when an upstream node is measured taller than the default', () => {
    const baseline = applyDagreLayout(
      [
        node('a', { measured: { width: 280, height: 150 } }),
        node('b', { measured: { width: 280, height: 150 } }),
      ],
      [edge('a', 'b')],
      { direction: 'TB' }
    );
    const tall = applyDagreLayout(
      [
        node('a', { measured: { width: 280, height: 500 } }),
        node('b', { measured: { width: 280, height: 150 } }),
      ],
      [edge('a', 'b')],
      { direction: 'TB' }
    );

    const baselineGap =
      baseline.find((n) => n.id === 'b')!.position.y -
      baseline.find((n) => n.id === 'a')!.position.y;
    const tallGap =
      tall.find((n) => n.id === 'b')!.position.y - tall.find((n) => n.id === 'a')!.position.y;

    // A taller node 'a' must push 'b' further down than the fixed-box case —
    // this is the actual visible jank (overlapping ranks) the fix removes.
    expect(tallGap).toBeGreaterThan(baselineGap);
  });

  it('is stable when nodes are measured but zero-edge (isolated) — no NaN positions', () => {
    const nodes = [node('solo', { measured: { width: 320, height: 220 } })];
    const laidOut = applyDagreLayout(nodes, [], { direction: 'TB' });
    expect(Number.isFinite(laidOut[0].position.x)).toBe(true);
    expect(Number.isFinite(laidOut[0].position.y)).toBe(true);
  });
});
