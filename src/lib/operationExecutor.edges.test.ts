/**
 * Edge operations — apply/inverse round-trips through the undo executor.
 *
 * Focus: edge:update, the persist path for edge-level IF/DO editing. The
 * historical data-loss bug was calling addEdge with an existing edge plus new
 * `data` — addEdge dedups on source+target+sourceHandle, so the edit silently
 * vanished. edge:update patches the edge in place and must round-trip exactly
 * (apply → inverse === original) so guard/effects edits are undoable.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, EdgeData, ScenarioEdge } from '@/types/scenario';
import type {
  EdgeUpdateOperation,
  EdgeRemoveOperation,
  EdgeAddOperation,
} from '@/types/operations';
import { applyOperation, applyInverseOperation } from './operationExecutor';
import { selectAutoEdge } from './runtime/playerRuntime';

const base = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
  nodes: [
    { id: 'n1', type: 'node', position: { x: 0, y: 0 }, data: { title: 'A', content: '' } },
    { id: 'n2', type: 'node', position: { x: 200, y: 0 }, data: { title: 'B', content: '' } },
  ],
  edges: [
    {
      id: 'e1',
      source: 'n1',
      target: 'n2',
      sourceHandle: 'out1',
      data: { logic: { guard: { '>': [{ var: 'score' }, 5] } } },
    },
    { id: 'e2', source: 'n2', target: 'n1' }, // no data at all
  ],
  variables: [{ id: 'score', label: 'score', type: 'number', initial: 0 }],
});

const stamp = { id: 'op1', timestamp: 0, scenarioId: 'scn' } as const;

describe('edge:update round-trips through the executor', () => {
  it('patches an edge guard in place; inverse restores the previous data exactly', () => {
    const nextData: EdgeData = {
      logic: {
        guard: { '>': [{ var: 'score' }, 99] },
        onChoice: [{ type: 'inc', var: 'score', value: 1 }],
      },
    };
    const op: EdgeUpdateOperation = {
      ...stamp,
      type: 'edge:update',
      payload: { edgeId: 'e1', updates: { data: nextData } },
      inverse: { edgeId: 'e1', previousState: { data: base().edges[0].data } },
    };

    const s1 = applyOperation(base(), op);
    expect(s1.edges[0].data).toEqual(nextData);
    // other edges untouched, no edge added or removed
    expect(s1.edges.length).toBe(2);
    expect(s1.edges[1]).toEqual(base().edges[1]);

    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('adds data to an edge that had none; inverse strips it back off', () => {
    const op: EdgeUpdateOperation = {
      ...stamp,
      type: 'edge:update',
      payload: { edgeId: 'e2', updates: { data: { logic: { onChoice: [] } } } },
      inverse: { edgeId: 'e2', previousState: { data: undefined } },
    };

    const s1 = applyOperation(base(), op);
    expect(s1.edges[1].data).toEqual({ logic: { onChoice: [] } });
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('never rewrites the edge id, even if the patch smuggles one in', () => {
    const op: EdgeUpdateOperation = {
      ...stamp,
      type: 'edge:update',
      payload: {
        edgeId: 'e1',
        updates: { id: 'evil', data: { label: 'renamed' } } as Partial<
          Omit<Scenario['edges'][number], 'id'>
        >,
      },
      inverse: { edgeId: 'e1', previousState: { data: base().edges[0].data } },
    };

    const s1 = applyOperation(base(), op);
    expect(s1.edges[0].id).toBe('e1');
    expect(s1.edges[0].data).toEqual({ label: 'renamed' });
  });

  it('is a no-op (returns the scenario unchanged) for an unknown edge id', () => {
    const op: EdgeUpdateOperation = {
      ...stamp,
      type: 'edge:update',
      payload: { edgeId: 'missing', updates: { data: { label: 'x' } } },
      inverse: { edgeId: 'missing', previousState: { data: undefined } },
    };

    const before = base();
    expect(applyOperation(before, op)).toEqual(base());
    expect(applyInverseOperation(before, op)).toEqual(base());
  });
});

/**
 * P5 — undo/redo MUST restore edge ARRAY POSITION. Routing priority IS edge
 * array order: selectAutoEdge is first-match over the outgoing edges of a source
 * node, and an unguarded edge always matches. So an append-on-undo silently
 * rotates a guarded edge behind an unguarded fallback and changes routing.
 *
 * The scenario below authors, for source `n1`, a GUARDED edge (score>5 → win)
 * FIRST and an UNGUARDED fallback (→ lose) LAST — the conventional order. A
 * correct undo must preserve exactly that order.
 */
const guarded = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
  nodes: [
    { id: 'n1', type: 'node', position: { x: 0, y: 0 }, data: { title: 'A', content: '' } },
    { id: 'win', type: 'node', position: { x: 200, y: 0 }, data: { title: 'W', content: '' } },
    { id: 'lose', type: 'node', position: { x: 200, y: 100 }, data: { title: 'L', content: '' } },
  ],
  edges: [
    // n1's GUARDED edge, authored first (higher priority)
    {
      id: 'e-guard',
      source: 'n1',
      target: 'win',
      data: { logic: { guard: { '>': [{ var: 'score' }, 5] } } },
    },
    // an unrelated edge from another source, interleaved to prove absolute-index restore
    { id: 'e-other', source: 'lose', target: 'n1' },
    // n1's UNGUARDED fallback, authored last (lowest priority)
    { id: 'e-fallback', source: 'n1', target: 'lose' },
  ],
  variables: [{ id: 'score', label: 'score', type: 'number', initial: 0 }],
});

const passingCtx = { vars: { score: 10 } };

describe('P5: edge:remove restores array position (routing priority) on undo', () => {
  it('splices the removed edge back at its original index — not the end', () => {
    const op: EdgeRemoveOperation = {
      ...stamp,
      type: 'edge:remove',
      payload: { edgeId: 'e-guard' },
      inverse: { edge: guarded().edges[0], index: 0 },
    };

    const s1 = applyOperation(guarded(), op);
    expect(s1.edges.map((e) => e.id)).toEqual(['e-other', 'e-fallback']);

    const s2 = applyInverseOperation(s1, op);
    // byte-for-byte: whole edges array identical, guarded edge back in front
    expect(s2).toEqual(guarded());
    expect(s2.edges.map((e) => e.id)).toEqual(['e-guard', 'e-other', 'e-fallback']);
  });

  it('routing is preserved after delete+undo (guarded wins, not the fallback)', () => {
    // Before: guard passes → routes to `win`
    expect(selectAutoEdge(guarded(), 'n1', passingCtx)?.target).toBe('win');

    const op: EdgeRemoveOperation = {
      ...stamp,
      type: 'edge:remove',
      payload: { edgeId: 'e-guard' },
      inverse: { edge: guarded().edges[0], index: 0 },
    };
    const restored = applyInverseOperation(applyOperation(guarded(), op), op);

    // The append bug would leave [e-fallback, e-guard] → fallback (unguarded)
    // matches first → routes to `lose`. Splice-back keeps `win`.
    expect(selectAutoEdge(restored, 'n1', passingCtx)?.target).toBe('win');
  });
});

describe('P5: edge:add (replaced) restores the replaced edge at its original index', () => {
  it('undoing a handle re-point splices the prior edge back in place', () => {
    // Re-point n1's guarded output at `lose` — replaces e-guard (same source, no
    // sourceHandle here → matched by source alone in the store; the op carries
    // the replaced edge + its index).
    const newEdge: ScenarioEdge = { id: 'e-new', source: 'n1', target: 'lose' };
    const op: EdgeAddOperation = {
      ...stamp,
      type: 'edge:add',
      payload: { edge: newEdge },
      inverse: { edgeId: 'e-new', replacedEdge: guarded().edges[0], replacedIndex: 0 },
    };

    const s1 = applyOperation(guarded(), op);
    // forward: replaced edge removed, new edge appended at end
    expect(s1.edges.map((e) => e.id)).toEqual(['e-other', 'e-fallback', 'e-new']);

    const s2 = applyInverseOperation(s1, op);
    expect(s2).toEqual(guarded());
    expect(s2.edges.map((e) => e.id)).toEqual(['e-guard', 'e-other', 'e-fallback']);
  });
});
