/**
 * Operation Executor
 *
 * Applies forward and inverse operations to scenarios.
 * Used by the history system for undo/redo.
 */

import {
  getNodeOutputs,
  type Scenario,
  type ScenarioEdge,
  type ComputedValue,
  type ScenarioVariable,
  type EndingStatus,
  type NodeData,
  type ScenarioFacilitationV1,
  type FacilitationSupportDocument,
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT,
  facilitationSupportDocumentAggregateLength,
  facilitationSupportDocumentProblem,
} from '@/types/scenario';
import type {
  Operation,
  NodeAddOperation,
  NodeRemoveOperation,
  NodeUpdateOperation,
  NodeMoveOperation,
  EdgeAddOperation,
  EdgeRemoveOperation,
  OutputAddOperation,
  OutputRemoveOperation,
  OutputUpdateOperation,
  MetaUpdateOperation,
  ComputedAddOperation,
  ComputedRemoveOperation,
  VariableAddOperation,
  VariableRemoveOperation,
  EndingStatusAddOperation,
  EndingStatusRemoveOperation,
  EndingStatusOperationPatch,
  FacilitationDocumentAddOperation,
  FacilitationDocumentUpdateOperation,
  FacilitationDocumentRemoveOperation,
  FacilitationOperationPatch,
  NodeDataOperationPatch,
  PresentationUpdateOperation,
  TransactionOperation,
} from '@/types/operations';
import {
  isNodeAddOperation,
  isNodeRemoveOperation,
  isNodeUpdateOperation,
  isNodeMoveOperation,
  isEdgeAddOperation,
  isEdgeRemoveOperation,
  isEdgeUpdateOperation,
  isOutputAddOperation,
  isOutputRemoveOperation,
  isOutputUpdateOperation,
  isMetaUpdateOperation,
  isScenarioSetStartOperation,
  isPresentationUpdateOperation,
  isComputedAddOperation,
  isComputedUpdateOperation,
  isComputedRemoveOperation,
  isComputedRenameOperation,
  isVariableAddOperation,
  isVariableUpdateOperation,
  isVariableRemoveOperation,
  isVariableRenameOperation,
  isEndingStatusAddOperation,
  isEndingStatusUpdateOperation,
  isEndingStatusRemoveOperation,
  isFacilitationUpdateOperation,
  isFacilitationDocumentAddOperation,
  isFacilitationDocumentUpdateOperation,
  isFacilitationDocumentRemoveOperation,
  isTransactionOperation,
} from '@/types/operations';
import { renameComputedValue, renameScenarioVariable } from '@/lib/logic/references';
import { MAX_ENDING_STATUSES } from '@/lib/endingStatuses';
import { applyPresentationOperationPatch } from '@/lib/presentation/presentationSettings';

/**
 * Clamp a possibly-missing splice index into [0, len]. Legacy ops recorded
 * before index-carrying inverses shipped have `undefined` here; falling back to
 * `len` (append) preserves their historical behavior instead of throwing.
 */
function clampIndex(index: number | undefined, len: number): number {
  if (index === undefined) return len;
  return Math.min(Math.max(index, 0), len);
}

/** Apply a shallow operation patch while treating undefined as restoration of
 * an absent optional key. JSON wire operations cannot carry undefined, but
 * locally-derived inverses need this distinction for byte-exact undo. */
function applyOptionalPatch<T extends object>(base: T, patch: Partial<T>): T {
  const result = { ...base } as T;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete (result as Record<string, unknown>)[key];
    else (result as Record<string, unknown>)[key] = value;
  }
  return result;
}

const PRESENTER_NODE_DATA_KEYS = new Set(['perspectiveContext', 'presenterNotes', 'aiGuidance']);

function applyNodeDataPatch(base: NodeData, patch: NodeDataOperationPatch): NodeData {
  const result = { ...base } as NodeData;
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'presentation' && value && typeof value === 'object') {
      const presentation = applyPresentationOperationPatch(
        base.presentation,
        value as NonNullable<NodeDataOperationPatch['presentation']>
      );
      if (presentation) result.presentation = presentation;
      else delete result.presentation;
    } else if (value === undefined || (value === null && PRESENTER_NODE_DATA_KEYS.has(key))) {
      delete (result as unknown as Record<string, unknown>)[key];
    } else if (value !== null) {
      (result as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

// ============================================
// Apply Forward Operations
// ============================================

/**
 * Apply an operation to a scenario, returning the new scenario state.
 */
export function applyOperation(scenario: Scenario, op: Operation): Scenario {
  if (isTransactionOperation(op)) {
    return applyTransaction(scenario, op, false);
  }

  if (isNodeAddOperation(op)) {
    return applyNodeAdd(scenario, op);
  }

  if (isNodeRemoveOperation(op)) {
    return applyNodeRemove(scenario, op);
  }

  if (isNodeUpdateOperation(op)) {
    return applyNodeUpdate(scenario, op);
  }

  if (isNodeMoveOperation(op)) {
    return applyNodeMove(scenario, op);
  }

  if (isEdgeAddOperation(op)) {
    return applyEdgeAdd(scenario, op);
  }

  if (isEdgeRemoveOperation(op)) {
    return applyEdgeRemove(scenario, op);
  }

  if (isEdgeUpdateOperation(op)) {
    return applyEdgePatch(scenario, op.payload.edgeId, op.payload.updates);
  }

  if (isOutputAddOperation(op)) {
    return applyOutputAdd(scenario, op);
  }

  if (isOutputRemoveOperation(op)) {
    return applyOutputRemove(scenario, op);
  }

  if (isOutputUpdateOperation(op)) {
    return applyOutputUpdate(scenario, op);
  }

  if (isMetaUpdateOperation(op)) {
    return applyMetaUpdate(scenario, op);
  }

  if (isScenarioSetStartOperation(op)) {
    return { ...scenario, startNodeId: op.payload.startNodeId };
  }

  if (isPresentationUpdateOperation(op)) {
    return applyScenarioPresentationUpdate(scenario, op.payload);
  }

  if (isComputedAddOperation(op)) {
    return applyComputedAdd(scenario, op);
  }

  if (isComputedUpdateOperation(op)) {
    return applyComputedPatch(scenario, op.payload.computedId, op.payload.updates);
  }

  if (isComputedRemoveOperation(op)) {
    return applyComputedRemove(scenario, op);
  }

  if (isComputedRenameOperation(op)) {
    return renameComputedValue(scenario, op.payload.from, op.payload.to);
  }

  if (isVariableAddOperation(op)) {
    return applyVariableAdd(scenario, op);
  }

  if (isVariableUpdateOperation(op)) {
    return applyVariablePatch(scenario, op.payload.variableId, op.payload.updates);
  }

  if (isVariableRemoveOperation(op)) {
    return applyVariableRemove(scenario, op);
  }

  if (isVariableRenameOperation(op)) {
    return renameScenarioVariable(scenario, op.payload.from, op.payload.to);
  }

  if (isEndingStatusAddOperation(op)) {
    return applyEndingStatusAdd(scenario, op);
  }

  if (isEndingStatusUpdateOperation(op)) {
    return applyEndingStatusPatch(scenario, op.payload.statusId, op.payload.updates);
  }

  if (isEndingStatusRemoveOperation(op)) {
    return applyEndingStatusRemove(scenario, op);
  }

  if (isFacilitationUpdateOperation(op)) {
    return applyFacilitationPatch(scenario, op.payload.updates);
  }

  if (isFacilitationDocumentAddOperation(op)) {
    return applyFacilitationDocumentAdd(scenario, op);
  }

  if (isFacilitationDocumentUpdateOperation(op)) {
    return applyFacilitationDocumentUpdate(scenario, op);
  }

  if (isFacilitationDocumentRemoveOperation(op)) {
    return applyFacilitationDocumentRemove(scenario, op);
  }

  console.warn('Unknown operation type:', (op as Operation).type);
  return scenario;
}

/**
 * Apply the inverse of an operation (for undo).
 */
export function applyInverseOperation(scenario: Scenario, op: Operation): Scenario {
  if (isTransactionOperation(op)) {
    return applyTransaction(scenario, op, true);
  }

  if (isNodeAddOperation(op)) {
    return reverseNodeAdd(scenario, op);
  }

  if (isNodeRemoveOperation(op)) {
    return reverseNodeRemove(scenario, op);
  }

  if (isNodeUpdateOperation(op)) {
    return reverseNodeUpdate(scenario, op);
  }

  if (isNodeMoveOperation(op)) {
    return reverseNodeMove(scenario, op);
  }

  if (isEdgeAddOperation(op)) {
    return reverseEdgeAdd(scenario, op);
  }

  if (isEdgeRemoveOperation(op)) {
    return reverseEdgeRemove(scenario, op);
  }

  if (isEdgeUpdateOperation(op)) {
    return applyEdgePatch(scenario, op.inverse.edgeId, op.inverse.previousState);
  }

  if (isOutputAddOperation(op)) {
    return reverseOutputAdd(scenario, op);
  }

  if (isOutputRemoveOperation(op)) {
    return reverseOutputRemove(scenario, op);
  }

  if (isOutputUpdateOperation(op)) {
    return reverseOutputUpdate(scenario, op);
  }

  if (isMetaUpdateOperation(op)) {
    return reverseMetaUpdate(scenario, op);
  }

  if (isScenarioSetStartOperation(op)) {
    return { ...scenario, startNodeId: op.inverse.previousStartNodeId };
  }

  if (isPresentationUpdateOperation(op)) {
    const restored = applyScenarioPresentationUpdate(scenario, op.inverse.patch);
    if (!op.inverse.previousPresentationAbsent || restored.settings?.presentation !== undefined) {
      return restored;
    }
    const settings = { ...restored.settings };
    delete settings.presentation;
    if (op.inverse.previousSettingsAbsent && Object.keys(settings).length === 0) {
      const { settings: _drop, ...rest } = restored;
      return rest;
    }
    return { ...restored, settings };
  }

  if (isComputedAddOperation(op)) {
    return reverseComputedAdd(scenario, op);
  }

  if (isComputedUpdateOperation(op)) {
    return applyComputedPatch(scenario, op.inverse.computedId, op.inverse.previousState);
  }

  if (isComputedRemoveOperation(op)) {
    return reverseComputedRemove(scenario, op);
  }

  if (isComputedRenameOperation(op)) {
    return renameComputedValue(scenario, op.inverse.from, op.inverse.to);
  }

  if (isVariableAddOperation(op)) {
    return reverseVariableAdd(scenario, op);
  }

  if (isVariableUpdateOperation(op)) {
    return applyVariablePatch(scenario, op.inverse.variableId, op.inverse.previousState);
  }

  if (isVariableRemoveOperation(op)) {
    return reverseVariableRemove(scenario, op);
  }

  if (isVariableRenameOperation(op)) {
    return renameScenarioVariable(scenario, op.inverse.from, op.inverse.to);
  }

  if (isEndingStatusAddOperation(op)) {
    return reverseEndingStatusAdd(scenario, op);
  }

  if (isEndingStatusUpdateOperation(op)) {
    return applyEndingStatusPatch(scenario, op.inverse.statusId, op.inverse.previousState);
  }

  if (isEndingStatusRemoveOperation(op)) {
    return reverseEndingStatusRemove(scenario, op);
  }

  if (isFacilitationUpdateOperation(op)) {
    const restored = applyFacilitationPatch(scenario, op.inverse.previousState);
    if (!op.inverse.previousFacilitationAbsent && restored.facilitation === undefined) {
      return { ...restored, facilitation: { v: 1 } };
    }
    return restored;
  }

  if (isFacilitationDocumentAddOperation(op)) {
    return reverseFacilitationDocumentAdd(scenario, op);
  }

  if (isFacilitationDocumentUpdateOperation(op)) {
    return applyFacilitationDocumentUpdatePatch(
      scenario,
      op.inverse.documentId,
      op.inverse.previousState
    );
  }

  if (isFacilitationDocumentRemoveOperation(op)) {
    return reverseFacilitationDocumentRemove(scenario, op);
  }

  console.warn('Unknown operation type for inverse:', (op as Operation).type);
  return scenario;
}

// ============================================
// Transaction Handling
// ============================================

function applyTransaction(scenario: Scenario, op: TransactionOperation, isUndo: boolean): Scenario {
  let result = scenario;

  if (isUndo) {
    // Apply inverse operations in reverse order
    for (let i = op.operations.length - 1; i >= 0; i--) {
      result = applyInverseOperation(result, op.operations[i]);
    }
  } else {
    // Apply operations in order
    for (const childOp of op.operations) {
      result = applyOperation(result, childOp);
    }
  }

  return result;
}

// ============================================
// Node Operations
// ============================================

function applyNodeAdd(scenario: Scenario, op: NodeAddOperation): Scenario {
  return {
    ...scenario,
    nodes: [...scenario.nodes, op.payload.node],
  };
}

function reverseNodeAdd(scenario: Scenario, op: NodeAddOperation): Scenario {
  return {
    ...scenario,
    nodes: scenario.nodes.filter((n) => n.id !== op.inverse.nodeId),
  };
}

function applyNodeRemove(scenario: Scenario, op: NodeRemoveOperation): Scenario {
  const nodes = scenario.nodes.filter((n) => n.id !== op.payload.nodeId);
  // Also remove connected edges
  const edges = scenario.edges.filter(
    (e) => e.source !== op.payload.nodeId && e.target !== op.payload.nodeId
  );

  // If the entry node was deleted, reassign startNodeId with the SAME rule as
  // the store's removeNode (prefer a remaining start node, else the first node)
  // so redo replays identically to the original store action.
  let startNodeId = scenario.startNodeId;
  if (startNodeId === op.payload.nodeId) {
    startNodeId = nodes.find((n) => n.type === 'start')?.id ?? nodes[0]?.id;
  }

  return { ...scenario, nodes, edges, startNodeId };
}

function reverseNodeRemove(scenario: Scenario, op: NodeRemoveOperation): Scenario {
  // Restore the node at its original position.
  const nodes = [...scenario.nodes];
  nodes.splice(clampIndex(op.inverse.nodeIndex, nodes.length), 0, op.inverse.node);

  // Restore every connected edge at its ORIGINAL absolute index. These edges can
  // originate from many source nodes (any edge that TARGETED the deleted node),
  // so appending would reshuffle every affected source node's outgoing routing
  // priority. connectedEdges/connectedEdgeIndices are captured in ascending
  // index order; splicing in that order keeps each subsequent index valid.
  const edges = [...scenario.edges];
  const indices = op.inverse.connectedEdgeIndices;
  op.inverse.connectedEdges.forEach((edge, i) => {
    edges.splice(clampIndex(indices?.[i], edges.length), 0, edge);
  });

  return {
    ...scenario,
    nodes,
    edges,
    // Restore the entry pointer if deleting this node had reassigned it. Guarded
    // by key-presence so legacy ops (recorded before this field existed) keep
    // the current startNodeId instead of being wiped to undefined.
    startNodeId:
      'previousStartNodeId' in op.inverse ? op.inverse.previousStartNodeId : scenario.startNodeId,
  };
}

function applyNodeUpdate(scenario: Scenario, op: NodeUpdateOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.payload.nodeId);
  if (nodeIndex === -1) return scenario;

  const updatedNodes = [...scenario.nodes];
  const node = updatedNodes[nodeIndex];

  // Field-level: MERGE the touched data keys (never replace the whole object),
  // so a partial `data` patch keeps sibling keys intact. `data` is destructured
  // out of the spread so it can't widen the node's full `data` type.
  const { data: dataPatch, ...rest } = op.payload.updates;
  const updatedNode = applyOptionalPatch(node, rest);
  updatedNodes[nodeIndex] = dataPatch
    ? { ...updatedNode, data: applyNodeDataPatch(node.data, dataPatch) }
    : updatedNode;

  return { ...scenario, nodes: updatedNodes };
}

function reverseNodeUpdate(scenario: Scenario, op: NodeUpdateOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.inverse.nodeId);
  if (nodeIndex === -1) return scenario;

  const updatedNodes = [...scenario.nodes];
  const node = updatedNodes[nodeIndex];

  // Field-level inverse: merge back only the previously-captured keys.
  const { data: dataPatch, ...rest } = op.inverse.previousState;
  const updatedNode = applyOptionalPatch(node, rest);
  updatedNodes[nodeIndex] = dataPatch
    ? { ...updatedNode, data: applyNodeDataPatch(node.data, dataPatch) }
    : updatedNode;

  return { ...scenario, nodes: updatedNodes };
}

function applyNodeMove(scenario: Scenario, op: NodeMoveOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.payload.nodeId);
  if (nodeIndex === -1) return scenario;

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...updatedNodes[nodeIndex],
    position: op.payload.position,
  };

  return { ...scenario, nodes: updatedNodes };
}

function reverseNodeMove(scenario: Scenario, op: NodeMoveOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.inverse.nodeId);
  if (nodeIndex === -1) return scenario;

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...updatedNodes[nodeIndex],
    position: op.inverse.previousPosition,
  };

  return { ...scenario, nodes: updatedNodes };
}

// ============================================
// Edge Operations
// ============================================

function applyEdgeAdd(scenario: Scenario, op: EdgeAddOperation): Scenario {
  // If there's a replaced edge, remove it first
  let edges = scenario.edges;
  if (op.inverse.replacedEdge) {
    edges = edges.filter((e) => e.id !== op.inverse.replacedEdge!.id);
  }

  return {
    ...scenario,
    edges: [...edges, op.payload.edge],
  };
}

function reverseEdgeAdd(scenario: Scenario, op: EdgeAddOperation): Scenario {
  // Remove the added edge
  const edges = scenario.edges.filter((e) => e.id !== op.inverse.edgeId);

  // Restore the replaced edge at its ORIGINAL position — routing priority is
  // array order (selectAutoEdge first-match), so appending would silently
  // rotate it behind later edges. The added edge was appended at the end, so
  // removing it leaves earlier indices intact and the original index is valid.
  if (op.inverse.replacedEdge) {
    const at = clampIndex(op.inverse.replacedIndex, edges.length);
    edges.splice(at, 0, op.inverse.replacedEdge);
  }

  return { ...scenario, edges };
}

function applyEdgeRemove(scenario: Scenario, op: EdgeRemoveOperation): Scenario {
  return {
    ...scenario,
    edges: scenario.edges.filter((e) => e.id !== op.payload.edgeId),
  };
}

function reverseEdgeRemove(scenario: Scenario, op: EdgeRemoveOperation): Scenario {
  // Splice back at the original index — routing priority is edge array order
  // (selectAutoEdge first-match), so appending would silently rotate a guarded
  // edge behind an unguarded fallback.
  const edges = [...scenario.edges];
  const at = clampIndex(op.inverse.index, edges.length);
  edges.splice(at, 0, op.inverse.edge);
  return { ...scenario, edges };
}

/**
 * Patch an existing edge in place (forward = payload.updates, inverse =
 * previousState of the same keys — so apply→inverse round-trips exactly).
 * Touched keys are replaced wholesale (no deep merge): the store captures the
 * full previous value of each key, so restoration is byte-exact.
 */
function applyEdgePatch(
  scenario: Scenario,
  edgeId: string,
  patch: Partial<Omit<ScenarioEdge, 'id'>>
): Scenario {
  const index = scenario.edges.findIndex((e) => e.id === edgeId);
  if (index === -1) return scenario;
  const updated = [...scenario.edges];
  updated[index] = { ...updated[index], ...patch, id: edgeId };
  return { ...scenario, edges: updated };
}

// ============================================
// Output Operations
// ============================================

function applyOutputAdd(scenario: Scenario, op: OutputAddOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.payload.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  const data: typeof node.data = {
    ...node.data,
    // Preserve effective legacy choices when outputs is still absent. The new
    // canonical outputs array becomes authoritative only after carrying those
    // existing choices forward.
    outputs: [...getNodeOutputs(node), op.payload.output],
  };
  if (op.inverse.previousOutputsAbsent) delete data.choices;

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = { ...node, data };

  return { ...scenario, nodes: updatedNodes };
}

function reverseOutputAdd(scenario: Scenario, op: OutputAddOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.inverse.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  const data: typeof node.data = {
    ...node.data,
    outputs: (node.data.outputs || []).filter((o) => o.id !== op.inverse.outputId),
  };
  if (op.inverse.previousOutputsAbsent) {
    delete data.outputs;
    if (op.inverse.previousLegacyChoices === undefined) delete data.choices;
    else data.choices = op.inverse.previousLegacyChoices;
  }

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = { ...node, data };

  return { ...scenario, nodes: updatedNodes };
}

function applyOutputRemove(scenario: Scenario, op: OutputRemoveOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.payload.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...node,
    data: {
      ...node.data,
      // Filter, then renumber `order` by position — MUST match the store's
      // removeOutput exactly (order === array index) so redo replays identically.
      outputs: (node.data.outputs || [])
        .filter((o) => o.id !== op.payload.outputId)
        .map((o, i) => ({ ...o, order: i })),
    },
  };

  // Also remove edges connected to this output
  const edges = scenario.edges.filter(
    (e) => !(e.source === op.payload.nodeId && e.sourceHandle === op.payload.outputId)
  );

  return { ...scenario, nodes: updatedNodes, edges };
}

function reverseOutputRemove(scenario: Scenario, op: OutputRemoveOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.inverse.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  // Splice the output back at its original position (not the end), then renumber
  // by position — the forward renumbered remaining outputs, so re-deriving
  // order === index round-trips the whole outputs array byte-for-byte.
  const outputs = [...(node.data.outputs || [])];
  outputs.splice(clampIndex(op.inverse.index, outputs.length), 0, op.inverse.output);
  const restoredOutputs = outputs.map((o, i) => ({ ...o, order: i }));

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...node,
    data: {
      ...node.data,
      outputs: restoredOutputs,
    },
  };

  // Restore removed edges
  const edges = [...scenario.edges, ...op.inverse.removedEdges];

  return { ...scenario, nodes: updatedNodes, edges };
}

function applyOutputUpdate(scenario: Scenario, op: OutputUpdateOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.payload.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  const outputIndex = (node.data.outputs || []).findIndex((o) => o.id === op.payload.outputId);
  if (outputIndex === -1) return scenario;

  const updatedOutputs = [...(node.data.outputs || [])];
  updatedOutputs[outputIndex] = { ...updatedOutputs[outputIndex], ...op.payload.updates };

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...node,
    data: {
      ...node.data,
      outputs: updatedOutputs,
    },
  };

  return { ...scenario, nodes: updatedNodes };
}

function reverseOutputUpdate(scenario: Scenario, op: OutputUpdateOperation): Scenario {
  const nodeIndex = scenario.nodes.findIndex((n) => n.id === op.inverse.nodeId);
  if (nodeIndex === -1) return scenario;

  const node = scenario.nodes[nodeIndex];
  const outputIndex = (node.data.outputs || []).findIndex((o) => o.id === op.inverse.outputId);
  if (outputIndex === -1) return scenario;

  const updatedOutputs = [...(node.data.outputs || [])];
  updatedOutputs[outputIndex] = { ...updatedOutputs[outputIndex], ...op.inverse.previousState };

  const updatedNodes = [...scenario.nodes];
  updatedNodes[nodeIndex] = {
    ...node,
    data: {
      ...node.data,
      outputs: updatedOutputs,
    },
  };

  return { ...scenario, nodes: updatedNodes };
}

// ============================================
// Scenario presentation Operations
// ============================================

function applyScenarioPresentationUpdate(
  scenario: Scenario,
  patch: PresentationUpdateOperation['payload']
): Scenario {
  const presentation = applyPresentationOperationPatch(scenario.settings?.presentation, patch);
  const settings = { ...scenario.settings };
  if (presentation) settings.presentation = presentation;
  else delete settings.presentation;
  if (Object.keys(settings).length === 0) {
    const { settings: _drop, ...rest } = scenario;
    return rest;
  }
  return { ...scenario, settings };
}

// ============================================
// Computed-value Operations
// ============================================

function applyComputedAdd(scenario: Scenario, op: ComputedAddOperation): Scenario {
  return {
    ...scenario,
    computed: [...(scenario.computed ?? []), op.payload.computed],
  };
}

function reverseComputedAdd(scenario: Scenario, op: ComputedAddOperation): Scenario {
  return {
    ...scenario,
    computed: (scenario.computed ?? []).filter((c) => c.id !== op.inverse.computedId),
  };
}

function applyComputedPatch(
  scenario: Scenario,
  computedId: string,
  patch: Partial<ComputedValue>
): Scenario {
  const list = scenario.computed ?? [];
  const index = list.findIndex((c) => c.id === computedId);
  if (index === -1) return scenario;
  const updated = [...list];
  updated[index] = { ...updated[index], ...patch, id: computedId };
  return { ...scenario, computed: updated };
}

function applyComputedRemove(scenario: Scenario, op: ComputedRemoveOperation): Scenario {
  return {
    ...scenario,
    computed: (scenario.computed ?? []).filter((c) => c.id !== op.payload.computedId),
  };
}

function reverseComputedRemove(scenario: Scenario, op: ComputedRemoveOperation): Scenario {
  // Restore at the original declared position — computed values layer over the
  // var map IN ORDER, so position is semantically meaningful (chaining).
  const list = [...(scenario.computed ?? [])];
  const at = Math.min(Math.max(op.inverse.index, 0), list.length);
  list.splice(at, 0, op.inverse.computed);
  return { ...scenario, computed: list };
}

// ============================================
// Variable Operations (scenario.variables[])
// ============================================

function applyVariableAdd(scenario: Scenario, op: VariableAddOperation): Scenario {
  return {
    ...scenario,
    variables: [...(scenario.variables ?? []), op.payload.variable],
  };
}

function reverseVariableAdd(scenario: Scenario, op: VariableAddOperation): Scenario {
  return {
    ...scenario,
    variables: (scenario.variables ?? []).filter((v) => v.id !== op.inverse.variableId),
  };
}

/**
 * Patch an existing variable in place (forward = payload.updates, inverse =
 * previousState of the same keys — so apply→inverse round-trips exactly).
 * The id is pinned: renames go through variable:rename, which also rewrites
 * every reference.
 */
function applyVariablePatch(
  scenario: Scenario,
  variableId: string,
  patch: Partial<Omit<ScenarioVariable, 'id'>>
): Scenario {
  const list = scenario.variables ?? [];
  const index = list.findIndex((v) => v.id === variableId);
  if (index === -1) return scenario;
  const updated = [...list];
  updated[index] = { ...updated[index], ...patch, id: variableId };
  return { ...scenario, variables: updated };
}

function applyVariableRemove(scenario: Scenario, op: VariableRemoveOperation): Scenario {
  return {
    ...scenario,
    variables: (scenario.variables ?? []).filter((v) => v.id !== op.payload.variableId),
  };
}

function reverseVariableRemove(scenario: Scenario, op: VariableRemoveOperation): Scenario {
  // Restore at the original declared position so the list round-trips exactly.
  const list = [...(scenario.variables ?? [])];
  const at = Math.min(Math.max(op.inverse.index, 0), list.length);
  list.splice(at, 0, op.inverse.variable);
  return { ...scenario, variables: list };
}

// ============================================
// Ending-status Operations (scenario.statuses[])
// ============================================

function applyEndingStatusAdd(scenario: Scenario, op: EndingStatusAddOperation): Scenario {
  const statuses = scenario.statuses ?? [];
  if (
    statuses.length >= MAX_ENDING_STATUSES ||
    statuses.some((status) => status.id === op.payload.status.id)
  ) {
    return scenario;
  }
  return { ...scenario, statuses: [...statuses, op.payload.status] };
}

function reverseEndingStatusAdd(scenario: Scenario, op: EndingStatusAddOperation): Scenario {
  const statuses = (scenario.statuses ?? []).filter((status) => status.id !== op.inverse.statusId);
  if (!op.inverse.previousStatusesAbsent || statuses.length > 0) return { ...scenario, statuses };
  const { statuses: _drop, ...rest } = scenario;
  return rest;
}

function applyEndingStatusPatch(
  scenario: Scenario,
  statusId: string,
  patch: EndingStatusOperationPatch
): Scenario {
  const list = scenario.statuses ?? [];
  const index = list.findIndex((status) => status.id === statusId);
  if (index === -1) return scenario;

  const current = list[index];
  const { colour, ...rest } = patch;
  const next: EndingStatus = { ...current, ...rest, id: statusId };
  if ('colour' in patch) {
    if (colour === null || colour === undefined) delete next.colour;
    else next.colour = colour;
  }

  const statuses = [...list];
  statuses[index] = next;
  return { ...scenario, statuses };
}

function applyEndingStatusRemove(scenario: Scenario, op: EndingStatusRemoveOperation): Scenario {
  return {
    ...scenario,
    statuses: (scenario.statuses ?? []).filter((status) => status.id !== op.payload.statusId),
  };
}

function reverseEndingStatusRemove(scenario: Scenario, op: EndingStatusRemoveOperation): Scenario {
  if ((scenario.statuses ?? []).some((status) => status.id === op.inverse.status.id))
    return scenario;
  const statuses = [...(scenario.statuses ?? [])];
  statuses.splice(clampIndex(op.inverse.index, statuses.length), 0, op.inverse.status);
  return { ...scenario, statuses };
}

// ============================================
// Facilitation Operations
// ============================================

function setFacilitation(scenario: Scenario, value: ScenarioFacilitationV1): Scenario {
  const facilitation: ScenarioFacilitationV1 = { ...value, v: 1 };
  if (facilitation.supportDocuments?.length === 0) delete facilitation.supportDocuments;
  if (
    facilitation.supportDocuments === undefined &&
    facilitation.runtimeSharingDefault === undefined
  ) {
    const { facilitation: _drop, ...rest } = scenario;
    return rest;
  }
  return { ...scenario, facilitation };
}

function applyFacilitationPatch(scenario: Scenario, patch: FacilitationOperationPatch): Scenario {
  if (!Object.prototype.hasOwnProperty.call(patch, 'runtimeSharingDefault')) return scenario;
  const facilitation: ScenarioFacilitationV1 = {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
  };
  if (patch.runtimeSharingDefault === null || patch.runtimeSharingDefault === undefined) {
    delete facilitation.runtimeSharingDefault;
  } else {
    facilitation.runtimeSharingDefault = patch.runtimeSharingDefault;
  }
  return setFacilitation(scenario, facilitation);
}

function documentsWithinAggregateLimit(documents: FacilitationSupportDocument[]): boolean {
  return (
    facilitationSupportDocumentAggregateLength(documents) <=
    FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH
  );
}

function applyFacilitationDocumentAdd(
  scenario: Scenario,
  op: FacilitationDocumentAddOperation
): Scenario {
  const document = op.payload.document;
  const documents = scenario.facilitation?.supportDocuments ?? [];
  if (
    facilitationSupportDocumentProblem(document) !== null ||
    documents.length >= FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT ||
    documents.some((candidate) => candidate.id === document.id)
  ) {
    return scenario;
  }
  const nextDocuments = [...documents, document];
  if (!documentsWithinAggregateLimit(nextDocuments)) return scenario;
  return setFacilitation(scenario, {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
    supportDocuments: nextDocuments,
  });
}

function reverseFacilitationDocumentAdd(
  scenario: Scenario,
  op: FacilitationDocumentAddOperation
): Scenario {
  const facilitation: ScenarioFacilitationV1 = {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
  };
  const documents = (facilitation.supportDocuments ?? []).filter(
    (document) => document.id !== op.inverse.documentId
  );
  if (op.inverse.previousSupportDocumentsAbsent) delete facilitation.supportDocuments;
  else facilitation.supportDocuments = documents;

  if (
    op.inverse.previousFacilitationAbsent &&
    facilitation.supportDocuments === undefined &&
    facilitation.runtimeSharingDefault === undefined
  ) {
    const { facilitation: _drop, ...rest } = scenario;
    return rest;
  }
  return { ...scenario, facilitation };
}

function applyFacilitationDocumentUpdate(
  scenario: Scenario,
  op: FacilitationDocumentUpdateOperation
): Scenario {
  return applyFacilitationDocumentUpdatePatch(scenario, op.payload.documentId, op.payload.updates);
}

function applyFacilitationDocumentUpdatePatch(
  scenario: Scenario,
  documentId: string,
  patch: FacilitationDocumentUpdateOperation['payload']['updates']
): Scenario {
  const documents = scenario.facilitation?.supportDocuments;
  if (!documents) return scenario;
  const index = documents.findIndex((document) => document.id === documentId);
  if (index === -1) return scenario;

  const next = { ...documents[index], ...patch, id: documentId };
  if (facilitationSupportDocumentProblem(next) !== null) return scenario;
  const updated = [...documents];
  updated[index] = next;
  if (!documentsWithinAggregateLimit(updated)) return scenario;
  return setFacilitation(scenario, {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
    supportDocuments: updated,
  });
}

function applyFacilitationDocumentRemove(
  scenario: Scenario,
  op: FacilitationDocumentRemoveOperation
): Scenario {
  const documents = scenario.facilitation?.supportDocuments;
  if (!documents?.some((document) => document.id === op.payload.documentId)) return scenario;
  return setFacilitation(scenario, {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
    supportDocuments: documents.filter((document) => document.id !== op.payload.documentId),
  });
}

function reverseFacilitationDocumentRemove(
  scenario: Scenario,
  op: FacilitationDocumentRemoveOperation
): Scenario {
  const documents = [...(scenario.facilitation?.supportDocuments ?? [])];
  if (
    documents.length >= FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT ||
    documents.some((document) => document.id === op.inverse.document.id) ||
    facilitationSupportDocumentProblem(op.inverse.document) !== null
  ) {
    return scenario;
  }
  documents.splice(clampIndex(op.inverse.index, documents.length), 0, op.inverse.document);
  if (!documentsWithinAggregateLimit(documents)) return scenario;
  return setFacilitation(scenario, {
    ...(scenario.facilitation ?? { v: 1 }),
    v: 1,
    supportDocuments: documents,
  });
}

// ============================================
// Meta Operations
// ============================================

function applyMetaUpdate(scenario: Scenario, op: MetaUpdateOperation): Scenario {
  return {
    ...scenario,
    meta: { ...scenario.meta, ...op.payload.updates },
  };
}

function reverseMetaUpdate(scenario: Scenario, op: MetaUpdateOperation): Scenario {
  return {
    ...scenario,
    meta: { ...scenario.meta, ...op.inverse.previousState },
  };
}
