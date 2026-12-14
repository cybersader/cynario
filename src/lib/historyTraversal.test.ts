import { describe, expect, it } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type { NodeUpdateOperation, Operation } from '@/types/operations';
import {
  isCollaborativeTitleHistoryEntry,
  makeOppositeHistoryEntry,
  prepareHistoryTraversal,
} from './historyTraversal';

const scenario = (title = 'Current'): Scenario => ({
  id: '11111111-1111-4111-8111-111111111111',
  version: '2',
  meta: {
    title: 'Scenario',
    created: '2026-08-01T00:00:00.000Z',
    modified: '2026-08-01T00:00:00.000Z',
  },
  nodes: [
    {
      id: 'node-1',
      type: 'start',
      position: { x: 0, y: 0 },
      data: { title, content: 'Body', outputs: [] },
    },
  ],
  edges: [],
  startNodeId: 'node-1',
});

const titleEntry = (before = 'Before', after = 'After'): NodeUpdateOperation => ({
  id: 'original',
  type: 'node:update',
  timestamp: 1,
  scenarioId: scenario().id,
  actorId: 'actor-a',
  seq: 7,
  payload: { nodeId: 'node-1', updates: { data: { title: after } } },
  inverse: { nodeId: 'node-1', previousState: { data: { title: before } } },
});

describe('Scene-title history traversal', () => {
  it('undo builds a fresh node:update whose inverse captures the current node', () => {
    const entry = titleEntry('T0', 'T1');
    const result = prepareHistoryTraversal(scenario('T9'), entry, 'undo');

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.operation).toMatchObject({
      type: 'node:update',
      scenarioId: scenario().id,
      payload: { nodeId: 'node-1', updates: { data: { title: 'T0' } } },
      inverse: { nodeId: 'node-1', previousState: { data: { title: 'T9' } } },
    });
    expect(result.operation.id).not.toBe(entry.id);
    expect(result.operation.actorId).toBeUndefined();
    expect(result.operation.seq).toBeUndefined();
  });

  it('redo builds a fresh node:update from the redo entry and current node', () => {
    const redoEntry = titleEntry('Undone value', 'Displaced value');
    const result = prepareHistoryTraversal(scenario('Now'), redoEntry, 'redo');

    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.operation.payload.updates).toEqual({ data: { title: 'Displaced value' } });
    expect(result.operation.inverse.previousState).toEqual({ data: { title: 'Now' } });
  });

  it('returns missing-target when a node:update target was deleted', () => {
    const withoutNode = { ...scenario(), nodes: [] };
    expect(prepareHistoryTraversal(withoutNode, titleEntry(), 'undo')).toEqual({
      status: 'missing-target',
    });
  });

  it('makeOppositeHistoryEntry returns an independent object with swapped patches', () => {
    const applied = titleEntry('Current', 'Desired');
    const opposite = makeOppositeHistoryEntry(applied);

    expect(opposite.id).not.toBe(applied.id);
    expect(opposite.payload.updates).toEqual(applied.inverse.previousState);
    expect(opposite.inverse.previousState).toEqual(applied.payload.updates);
    expect(opposite.payload.updates).not.toBe(applied.inverse.previousState);
    expect(opposite.inverse.previousState).not.toBe(applied.payload.updates);
    expect(opposite.actorId).toBeUndefined();
    expect(opposite.seq).toBeUndefined();
  });

  it('narrows collaborative traversal to exact required-string Scene titles', () => {
    const contentUpdate: NodeUpdateOperation = {
      ...titleEntry(),
      payload: { nodeId: 'node-1', updates: { data: { content: 'Changed' } } },
      inverse: { nodeId: 'node-1', previousState: { data: { content: 'Body' } } },
    };
    const mixedUpdate: NodeUpdateOperation = {
      ...titleEntry(),
      payload: {
        nodeId: 'node-1',
        updates: { data: { title: 'After', content: 'Changed' } },
      },
      inverse: {
        nodeId: 'node-1',
        previousState: { data: { title: 'Before', content: 'Body' } },
      },
    };

    expect(isCollaborativeTitleHistoryEntry(titleEntry())).toBe(true);
    expect(isCollaborativeTitleHistoryEntry(contentUpdate)).toBe(false);
    expect(isCollaborativeTitleHistoryEntry(mixedUpdate)).toBe(false);
  });

  it('returns unsupported for structural, transaction, and non-title patch operations', () => {
    const structural: Operation = {
      id: 'add',
      type: 'node:add',
      timestamp: 1,
      scenarioId: scenario().id,
      payload: { node: scenario().nodes[0] },
      inverse: { nodeId: 'node-1' },
    };
    const transaction: Operation = {
      id: 'tx',
      type: 'transaction',
      timestamp: 1,
      scenarioId: scenario().id,
      label: 'Mixed edit',
      operations: [titleEntry()],
    };
    const contentUpdate: NodeUpdateOperation = {
      ...titleEntry(),
      payload: { nodeId: 'node-1', updates: { data: { content: 'Changed' } } },
      inverse: { nodeId: 'node-1', previousState: { data: { content: 'Body' } } },
    };

    expect(prepareHistoryTraversal(scenario(), structural, 'undo')).toEqual({
      status: 'unsupported',
    });
    expect(prepareHistoryTraversal(scenario(), transaction, 'undo')).toEqual({
      status: 'unsupported',
    });
    expect(prepareHistoryTraversal(scenario(), contentUpdate, 'undo')).toEqual({
      status: 'unsupported',
    });
  });
});
