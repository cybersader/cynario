import { describe, it, expect } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { NodeUpdateOperation, MetaUpdateOperation, Operation } from '@/types/operations';
import { localOpsSince, reconcileWithSnapshot } from './reconcile';

const base = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'Remote title', created: '2026-01-01', modified: '2026-01-01' },
  nodes: [
    {
      id: 'n1',
      type: 'node',
      position: { x: 0, y: 0 },
      data: { title: 'Node from peer', content: '' },
    },
  ],
  edges: [],
});

function metaOp(overrides: Partial<MetaUpdateOperation> = {}): MetaUpdateOperation {
  return {
    id: 'op-meta',
    type: 'meta:update',
    timestamp: 1000,
    scenarioId: 'scn',
    actorId: 'me',
    seq: 0,
    payload: { updates: { title: 'My offline title' } },
    inverse: { previousState: { title: 'Remote title' } },
    ...overrides,
  };
}

function nodeOp(overrides: Partial<NodeUpdateOperation> = {}): NodeUpdateOperation {
  return {
    id: 'op-node',
    type: 'node:update',
    timestamp: 1001,
    scenarioId: 'scn',
    actorId: 'me',
    seq: 1,
    payload: { nodeId: 'n1', updates: { data: { title: 'My offline node edit', content: '' } } },
    inverse: { nodeId: 'n1', previousState: { data: { title: 'Node from peer', content: '' } } },
    ...overrides,
  };
}

describe('localOpsSince', () => {
  it('keeps only ops by the given actor at/after the cutoff, in seq order', () => {
    const ops: Operation[] = [
      metaOp({ id: 'a', timestamp: 500, seq: 0 }), // before cutoff — excluded
      nodeOp({ id: 'b', timestamp: 1500, seq: 2 }),
      metaOp({ id: 'c', timestamp: 1200, seq: 1 }),
    ];
    const result = localOpsSince(ops, 'me', 1000);
    expect(result.map((op) => op.id)).toEqual(['c', 'b']);
  });

  it('excludes ops from a different actor entirely (never mistaken for our own)', () => {
    const ops: Operation[] = [
      metaOp({ id: 'mine', actorId: 'me', timestamp: 1000 }),
      metaOp({ id: 'theirs', actorId: 'someone-else', timestamp: 1000 }),
    ];
    expect(localOpsSince(ops, 'me', 0).map((op) => op.id)).toEqual(['mine']);
  });

  it('an empty op log (fresh join, nothing recorded yet) yields no ops to replay', () => {
    expect(localOpsSince([], 'me', 0)).toEqual([]);
  });

  it('falls back to array order when `seq` is missing on some ops', () => {
    const ops: Operation[] = [
      metaOp({ id: 'first', seq: undefined, timestamp: 1000 }),
      nodeOp({ id: 'second', seq: undefined, timestamp: 1001 }),
    ];
    expect(localOpsSince(ops, 'me', 0).map((op) => op.id)).toEqual(['first', 'second']);
  });
});

describe('reconcileWithSnapshot', () => {
  it('no ops to replay (fresh join case) — the snapshot passes through unchanged', () => {
    const remote = base();
    expect(reconcileWithSnapshot(remote, [])).toEqual(remote);
  });

  it("replays this peer's own offline edits on top of the fresh snapshot — local edits win the fields they touched", () => {
    const remote = base();
    const merged = reconcileWithSnapshot(remote, [metaOp()]);
    expect(merged.meta.title).toBe('My offline title');
    // Untouched fields still come from the remote snapshot.
    expect(merged.nodes[0].data.title).toBe('Node from peer');
  });

  it('replays MULTIPLE local ops in order — later ops in the list win over earlier ones on the same field', () => {
    const remote = base();
    const merged = reconcileWithSnapshot(remote, [
      metaOp({ payload: { updates: { title: 'first offline edit' } } }),
      metaOp({ id: 'op-meta-2', payload: { updates: { title: 'second offline edit' } } }),
    ]);
    expect(merged.meta.title).toBe('second offline edit');
  });

  it('a local op touching a DIFFERENT field than another local op — both survive, no corruption', () => {
    const remote = base();
    const merged = reconcileWithSnapshot(remote, [metaOp(), nodeOp()]);
    expect(merged.meta.title).toBe('My offline title');
    expect(merged.nodes[0].data.title).toBe('My offline node edit');
    expect(merged.nodes).toHaveLength(1);
  });

  it('a replayed op targeting an entity the remote peer deleted no-ops silently (no crash, no resurrection)', () => {
    const remote = base();
    remote.nodes = []; // the OTHER peer deleted n1 while we were offline
    const merged = reconcileWithSnapshot(remote, [nodeOp()]);
    expect(merged.nodes).toEqual([]);
  });

  it('is pure — never mutates the snapshot or the ops passed in', () => {
    const remote = base();
    const remoteCopy = structuredClone(remote);
    const op = metaOp();
    const opCopy = structuredClone(op);
    reconcileWithSnapshot(remote, [op]);
    expect(remote).toEqual(remoteCopy);
    expect(op).toEqual(opCopy);
  });
});
