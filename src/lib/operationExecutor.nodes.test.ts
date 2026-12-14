/**
 * P19 — apply/inverse round-trips for the previously-UNTESTED executor classes:
 * node:remove, output:add/remove/update, scenario:setStart, meta:update.
 *
 * These pin the two divergences the Sprint-2 review reproduced:
 *   1. undoing a START-node delete never restored `startNodeId`;
 *   2. output-order renumber diverged store-vs-executor (and did not round-trip).
 *
 * plus P5's aggravator: undoing a node delete must restore EVERY connected edge
 * at its original absolute index — connectedEdges can originate from many source
 * nodes, so appending reshuffles those source nodes' outgoing routing priority.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, Output } from '@/types/scenario';
import type {
  NodeRemoveOperation,
  OutputAddOperation,
  OutputRemoveOperation,
  OutputUpdateOperation,
  ScenarioSetStartOperation,
  MetaUpdateOperation,
} from '@/types/operations';
import { applyOperation, applyInverseOperation } from './operationExecutor';
import { selectAutoEdge } from './runtime/playerRuntime';

const stamp = { id: 'op1', timestamp: 0, scenarioId: 'scn' } as const;

// A scenario whose MIDDLE node (`hub`) is targeted by edges from two DIFFERENT
// source nodes, and which also has its own outgoing edges. Deleting `hub` pulls
// all of them; undo must restore each at its exact array position.
const base = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
  startNodeId: 'start',
  nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, data: { title: 'S', content: '' } },
    { id: 'hub', type: 'node', position: { x: 100, y: 0 }, data: { title: 'H', content: '' } },
    { id: 'a', type: 'node', position: { x: 200, y: 0 }, data: { title: 'A', content: '' } },
    { id: 'b', type: 'node', position: { x: 200, y: 100 }, data: { title: 'B', content: '' } },
  ],
  edges: [
    // a's guarded edge FIRST, then a's edge to hub — a's outgoing priority order
    { id: 'a-guard', source: 'a', target: 'b', data: { logic: { guard: { '>': [{ var: 's' }, 5] } } } },
    { id: 'a-hub', source: 'a', target: 'hub' }, // targets hub (removed on delete)
    { id: 'start-hub', source: 'start', target: 'hub' }, // targets hub, different source
    { id: 'hub-a', source: 'hub', target: 'a' }, // hub's own outgoing
    { id: 'a-b2', source: 'a', target: 'b' }, // a's unguarded fallback, LAST
  ],
  variables: [{ id: 's', label: 's', type: 'number', initial: 0 }],
});

describe('P19/P5: node:remove round-trips (edges, node position, startNodeId)', () => {
  it('undo restores every connected edge at its original absolute index', () => {
    const src = base();
    // hub is nodes[1]; connected edges are a-hub(1), start-hub(2), hub-a(3)
    const op: NodeRemoveOperation = {
      ...stamp,
      type: 'node:remove',
      payload: { nodeId: 'hub' },
      inverse: {
        node: src.nodes[1],
        nodeIndex: 1,
        connectedEdges: [src.edges[1], src.edges[2], src.edges[3]],
        connectedEdgeIndices: [1, 2, 3],
        previousStartNodeId: 'start',
      },
    };

    const s1 = applyOperation(src, op);
    expect(s1.nodes.map((n) => n.id)).toEqual(['start', 'a', 'b']);
    expect(s1.edges.map((e) => e.id)).toEqual(['a-guard', 'a-b2']);

    const s2 = applyInverseOperation(s1, op);
    // byte-for-byte across the WHOLE scenario
    expect(s2).toEqual(base());
    // a's outgoing priority order is intact (guard first, fallback last)
    expect(s2.edges.filter((e) => e.source === 'a').map((e) => e.id)).toEqual([
      'a-guard',
      'a-hub',
      'a-b2',
    ]);
  });

  it("a's routing survives hub's delete+undo (guarded edge still wins)", () => {
    const src = base();
    const op: NodeRemoveOperation = {
      ...stamp,
      type: 'node:remove',
      payload: { nodeId: 'hub' },
      inverse: {
        node: src.nodes[1],
        nodeIndex: 1,
        connectedEdges: [src.edges[1], src.edges[2], src.edges[3]],
        connectedEdgeIndices: [1, 2, 3],
        previousStartNodeId: 'start',
      },
    };
    const restored = applyInverseOperation(applyOperation(src, op), op);
    // s>5 → guard passes → 'b' via a-guard (index 0), not the a-hub/a-b2 fallbacks
    expect(selectAutoEdge(restored, 'a', { vars: { s: 10 } })?.id).toBe('a-guard');
  });

  it('undoing a START-node delete restores startNodeId (the P19 divergence)', () => {
    const src = base();
    // Delete the start node; store rule reassigns startNodeId to next start-or-first.
    const op: NodeRemoveOperation = {
      ...stamp,
      type: 'node:remove',
      payload: { nodeId: 'start' },
      inverse: {
        node: src.nodes[0],
        nodeIndex: 0,
        connectedEdges: [src.edges[2]], // start-hub
        connectedEdgeIndices: [2],
        previousStartNodeId: 'start',
      },
    };

    const s1 = applyOperation(src, op);
    // forward reassigns (no remaining 'start' type → first node 'hub')
    expect(s1.startNodeId).toBe('hub');

    const s2 = applyInverseOperation(s1, op);
    expect(s2.startNodeId).toBe('start');
    expect(s2).toEqual(base());
  });
});

// ---- Output ops -----------------------------------------------------------

const withOutputs = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
  nodes: [
    {
      id: 'n1',
      type: 'node',
      position: { x: 0, y: 0 },
      data: {
        title: 'Q',
        content: '',
        outputs: [
          { id: 'o0', label: 'Zero', order: 0 },
          { id: 'o1', label: 'One', order: 1 },
          { id: 'o2', label: 'Two', order: 2 },
        ],
      },
    },
    { id: 'n2', type: 'node', position: { x: 200, y: 0 }, data: { title: 'B', content: '' } },
  ],
  edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'o1' }],
});

describe('P19: output:* round-trips (order renumber byte-for-byte)', () => {
  it('output:remove renumbers on apply AND restores order byte-for-byte on undo', () => {
    const op: OutputRemoveOperation = {
      ...stamp,
      type: 'output:remove',
      payload: { nodeId: 'n1', outputId: 'o1' },
      inverse: {
        nodeId: 'n1',
        output: { id: 'o1', label: 'One', order: 1 },
        index: 1,
        removedEdges: [withOutputs().edges[0]],
      },
    };

    const s1 = applyOperation(withOutputs(), op);
    // remaining outputs renumbered by position (o2 was order 2 → now 1)
    expect(s1.nodes[0].data.outputs).toEqual([
      { id: 'o0', label: 'Zero', order: 0 },
      { id: 'o2', label: 'Two', order: 1 },
    ]);
    // the output's edge is pulled
    expect(s1.edges).toEqual([]);

    const s2 = applyInverseOperation(s1, op);
    // byte-for-byte: o1 back at index 1 with order 1, o2 back to order 2
    expect(s2).toEqual(withOutputs());
    expect(s2.nodes[0].data.outputs?.map((o) => o.order)).toEqual([0, 1, 2]);
  });

  it('output:add appends; inverse removes', () => {
    const newOut: Output = { id: 'o3', label: 'Three', order: 3 };
    const op: OutputAddOperation = {
      ...stamp,
      type: 'output:add',
      payload: { nodeId: 'n1', output: newOut },
      inverse: { nodeId: 'n1', outputId: 'o3' },
    };
    const s1 = applyOperation(withOutputs(), op);
    expect(s1.nodes[0].data.outputs?.map((o) => o.id)).toEqual(['o0', 'o1', 'o2', 'o3']);
    expect(applyInverseOperation(s1, op)).toEqual(withOutputs());
  });

  it('output:update patches; inverse restores previous state', () => {
    const op: OutputUpdateOperation = {
      ...stamp,
      type: 'output:update',
      payload: { nodeId: 'n1', outputId: 'o1', updates: { label: 'Renamed' } },
      inverse: { nodeId: 'n1', outputId: 'o1', previousState: { label: 'One' } },
    };
    const s1 = applyOperation(withOutputs(), op);
    expect(s1.nodes[0].data.outputs?.[1].label).toBe('Renamed');
    expect(applyInverseOperation(s1, op)).toEqual(withOutputs());
  });
});

// ---- scenario:setStart + meta:update --------------------------------------

describe('P19: scenario:setStart and meta:update round-trips', () => {
  it('scenario:setStart changes the entry point; inverse restores the previous one', () => {
    const op: ScenarioSetStartOperation = {
      ...stamp,
      type: 'scenario:setStart',
      payload: { startNodeId: 'hub' },
      inverse: { previousStartNodeId: 'start' },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.startNodeId).toBe('hub');
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('meta:update merges touched keys; inverse restores previous values', () => {
    const op: MetaUpdateOperation = {
      ...stamp,
      type: 'meta:update',
      payload: { updates: { title: 'New Title' } },
      inverse: { previousState: { title: 'T' } },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.meta.title).toBe('New Title');
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });
});
