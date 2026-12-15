import { v4 as uuidv4 } from 'uuid';
import type { Scenario } from '@/types/scenario';
import type { NodeUpdateOperation, Operation } from '@/types/operations';

/**
 * First collaborative-history slice: the canonical Scene title only.
 *
 * Optional operation fields cannot yet express "unset" over the JSON relay
 * because JSON.stringify drops undefined object properties. Keeping this slice
 * to the required string title avoids claiming wire-safe restoration for fields
 * the transport cannot faithfully represent yet.
 */
export type HistoryPatchOperation = NodeUpdateOperation;
export type HistoryDirection = 'undo' | 'redo';

export type PrepareHistoryTraversalResult =
  | { status: 'ready'; operation: HistoryPatchOperation }
  | { status: 'missing-target' }
  | { status: 'unsupported' };

function titlePatchOf(patch: NodeUpdateOperation['payload']['updates']): { title: string } | null {
  const topLevelKeys = Object.keys(patch);
  if (topLevelKeys.length !== 1 || topLevelKeys[0] !== 'data' || !patch.data) return null;

  const dataKeys = Object.keys(patch.data);
  if (dataKeys.length !== 1 || dataKeys[0] !== 'title') return null;
  return typeof patch.data.title === 'string' ? { title: patch.data.title } : null;
}

/** True only for a wire-safe canonical Scene-title update. */
export function isCollaborativeTitleHistoryEntry(entry: Operation): entry is HistoryPatchOperation {
  if (entry.type !== 'node:update') return false;
  return (
    titlePatchOf(entry.payload.updates) !== null &&
    titlePatchOf(entry.inverse.previousState) !== null
  );
}

/**
 * Build a fresh forward title operation against the Scenario as it exists at
 * traversal time. The stored inverse supplies the desired old title; the new
 * inverse captures the title this traversal actually displaces.
 */
export function prepareHistoryTraversal(
  scenario: Scenario,
  entry: Operation,
  direction: HistoryDirection
): PrepareHistoryTraversalResult {
  if (!isCollaborativeTitleHistoryEntry(entry)) return { status: 'unsupported' };

  const node = scenario.nodes.find((candidate) => candidate.id === entry.payload.nodeId);
  if (!node) return { status: 'missing-target' };

  const desiredPatch =
    direction === 'undo'
      ? titlePatchOf(entry.inverse.previousState)
      : titlePatchOf(entry.payload.updates);
  if (!desiredPatch) return { status: 'unsupported' };

  return {
    status: 'ready',
    operation: {
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: {
        nodeId: entry.payload.nodeId,
        updates: { data: { title: desiredPatch.title } },
      },
      inverse: {
        nodeId: entry.payload.nodeId,
        previousState: { data: { title: node.data.title } },
      },
    },
  };
}

/** Build an unstamped pending traversal entry with independent patch objects. */
export function makeOppositeHistoryEntry(applied: HistoryPatchOperation): HistoryPatchOperation {
  return {
    id: uuidv4(),
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId: applied.scenarioId,
    payload: {
      nodeId: applied.payload.nodeId,
      updates: structuredClone(applied.inverse.previousState),
    },
    inverse: {
      nodeId: applied.payload.nodeId,
      previousState: structuredClone(applied.payload.updates),
    },
  };
}
