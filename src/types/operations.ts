/**
 * Operation Types for Undo/Redo and Future CRDT Support
 *
 * Design: Operation Log Pattern
 * - Each operation is serializable JSON (CRDT-compatible)
 * - Stores both forward (payload) and reverse (inverse) data
 * - Transactions wrap composite operations
 */

import type {
  ScenarioNode,
  ScenarioEdge,
  ScenarioMeta,
  Output,
  Position,
  ComputedValue,
  ScenarioVariable,
  EndingStatus,
  NodeData,
  FacilitationRuntimeSharingDefault,
  FacilitationSupportDocument,
  DecisionPresentationWidth,
  DecisionPresentationDensity,
  DecisionPresentationPlacement,
  ReadingPresentationWidth,
  ReadingPresentationTextSize,
  ReadingPresentationSpacing,
  MediaPresentationFit,
  MediaPresentationAspect,
  MediaPresentationHeight,
} from './scenario';

// ============================================
// Operation Type Enum
// ============================================

export type OperationType =
  | 'node:add'
  | 'node:remove'
  | 'node:update'
  | 'node:move'
  | 'edge:add'
  | 'edge:remove'
  | 'edge:update'
  | 'output:add'
  | 'output:remove'
  | 'output:update'
  | 'meta:update'
  | 'scenario:setStart'
  | 'computed:add'
  | 'computed:update'
  | 'computed:remove'
  | 'computed:rename'
  | 'variable:add'
  | 'variable:update'
  | 'variable:remove'
  | 'variable:rename'
  | 'status:add'
  | 'status:update'
  | 'status:remove'
  | 'presentation:update'
  | 'facilitation:update'
  | 'facilitation-document:add'
  | 'facilitation-document:update'
  | 'facilitation-document:remove'
  | 'transaction'; // Composite operation wrapper

// ============================================
// Base Operation Interface
// ============================================

export interface BaseOperation {
  id: string; // UUID for operation
  type: OperationType;
  timestamp: number; // For CRDT ordering (logical clock in future)
  scenarioId: string; // Which scenario this applies to
  actorId?: string; // Per-session author id (crypto.randomUUID) — who created this op
  seq?: number; // Monotonic per-actor counter — causal order across concurrent streams
  // actorId/seq are OPTIONAL and stamped at a single record chokepoint in
  // scenarioStore (see stampAndRecord/stampAndBroadcast). Optional so typed op
  // literals in tests and older in-memory ops still type-check; supported live
  // title traversal creates a fresh stamped wire operation instead of mutating
  // the pending history entry.
}

// ============================================
// Node Operations
// ============================================

export interface NodeAddOperation extends BaseOperation {
  type: 'node:add';
  payload: {
    node: ScenarioNode;
  };
  inverse: {
    nodeId: string;
  };
}

export interface NodeRemoveOperation extends BaseOperation {
  type: 'node:remove';
  payload: {
    nodeId: string;
  };
  inverse: {
    node: ScenarioNode;
    /** Original position in nodes[] — restored by splice so nodes[] round-trips. */
    nodeIndex: number;
    connectedEdges: ScenarioEdge[]; // Edges that were also removed (ascending original-index order)
    /**
     * Parallel to connectedEdges: each removed edge's original absolute index in
     * edges[]. Routing priority IS edge array order (selectAutoEdge first-match),
     * and connectedEdges can originate from MANY source nodes (any edge that
     * targeted the deleted node), so undo must splice each back at its exact
     * position — appending would silently rotate every affected source node's
     * outgoing priority.
     */
    connectedEdgeIndices: number[];
    /** startNodeId before removal — restored if the deleted node was the entry point. */
    previousStartNodeId: string | undefined;
  };
}

export type DecisionPresentationOperationPatch = {
  width?: DecisionPresentationWidth | null;
  density?: DecisionPresentationDensity | null;
  placement?: DecisionPresentationPlacement | null;
};

export type ReadingPresentationOperationPatch = {
  width?: ReadingPresentationWidth | null;
  textSize?: ReadingPresentationTextSize | null;
  spacing?: ReadingPresentationSpacing | null;
};

export type MediaPresentationOperationPatch = {
  fit?: MediaPresentationFit | null;
  aspect?: MediaPresentationAspect | null;
  height?: MediaPresentationHeight | null;
};

/**
 * Field-level presentation patch. Null removes one inherited override.
 *
 * The `mode` discriminant and `ScenarioPresentationByMode`'s key set must widen
 * together: a patch whose mode the container cannot hold would be accepted by
 * the executor and then dropped, which reads as data loss.
 */
export type PresentationOperationPatch =
  | { mode: 'decision'; updates: DecisionPresentationOperationPatch }
  | { mode: 'reading'; updates: ReadingPresentationOperationPatch }
  | { mode: 'media'; updates: MediaPresentationOperationPatch };

/** Every aspect key a presentation patch may address. */
export type PresentationPatchMode = PresentationOperationPatch['mode'];

export type NodeDataOperationPatch = Omit<
  Partial<NodeData>,
  'perspectiveContext' | 'presenterNotes' | 'aiGuidance' | 'presentation'
> & {
  /** Null is a JSON-safe deletion sentinel scoped only to Presenter fields. */
  perspectiveContext?: string | null;
  presenterNotes?: string | null;
  aiGuidance?: string | null;
  /** Deep field patch; empty Mode/root containers are pruned by the executor. */
  presentation?: PresentationOperationPatch;
};

export interface NodeUpdateOperation extends BaseOperation {
  type: 'node:update';
  payload: {
    nodeId: string;
    // `data` is field-level (Partial): updateNodeData records only the touched
    // keys and the executor MERGES them (applyNodeUpdate), so the op stays
    // intent-preserving instead of whole-object LWW.
    updates: Partial<Omit<ScenarioNode, 'data'>> & { data?: NodeDataOperationPatch };
  };
  inverse: {
    nodeId: string;
    previousState: Partial<Omit<ScenarioNode, 'data'>> & { data?: NodeDataOperationPatch };
  };
}

export interface NodeMoveOperation extends BaseOperation {
  type: 'node:move';
  payload: {
    nodeId: string;
    position: Position;
  };
  inverse: {
    nodeId: string;
    previousPosition: Position;
  };
}

// ============================================
// Edge Operations
// ============================================

export interface EdgeAddOperation extends BaseOperation {
  type: 'edge:add';
  payload: {
    edge: ScenarioEdge;
  };
  inverse: {
    edgeId: string;
    replacedEdge?: ScenarioEdge; // If this replaced an existing edge from same sourceHandle
    /** Original absolute index of replacedEdge in edges[] — spliced back so routing order round-trips. */
    replacedIndex?: number;
  };
}

export interface EdgeRemoveOperation extends BaseOperation {
  type: 'edge:remove';
  payload: {
    edgeId: string;
  };
  inverse: {
    edge: ScenarioEdge;
    /**
     * Original absolute index in edges[]. Routing priority IS array order
     * (selectAutoEdge first-match), so undo must splice the edge back at its
     * exact position — appending would rotate a guarded edge behind an
     * unguarded fallback.
     */
    index: number;
  };
}

/**
 * Update an EXISTING edge in place (guard / effects / label / style edits).
 * This is the persist path for edge-level IF/DO editing — `edge:add` dedups on
 * source+target+handle, so re-adding an existing edge with new data is a
 * silent no-op and must never be used as an update.
 */
export interface EdgeUpdateOperation extends BaseOperation {
  type: 'edge:update';
  payload: {
    edgeId: string;
    updates: Partial<Omit<ScenarioEdge, 'id'>>;
  };
  inverse: {
    edgeId: string;
    previousState: Partial<Omit<ScenarioEdge, 'id'>>;
  };
}

// ============================================
// Output Operations (paths/branches on nodes)
// ============================================

export interface OutputAddOperation extends BaseOperation {
  type: 'output:add';
  payload: {
    nodeId: string;
    output: Output;
  };
  inverse: {
    nodeId: string;
    outputId: string;
    /** Restore an absent canonical outputs field instead of inventing outputs: []. */
    previousOutputsAbsent?: boolean;
    /** Restore legacy choices consumed while canonicalizing an outputs-absent node. */
    previousLegacyChoices?: ScenarioNode['data']['choices'];
  };
}

export interface OutputRemoveOperation extends BaseOperation {
  type: 'output:remove';
  payload: {
    nodeId: string;
    outputId: string;
  };
  inverse: {
    nodeId: string;
    output: Output;
    /** Original position in the node's outputs[] — spliced back (not appended) so order round-trips. */
    index: number;
    removedEdges: ScenarioEdge[]; // Edges connected to this output
  };
}

export interface OutputUpdateOperation extends BaseOperation {
  type: 'output:update';
  payload: {
    nodeId: string;
    outputId: string;
    updates: Partial<Output>;
  };
  inverse: {
    nodeId: string;
    outputId: string;
    previousState: Partial<Output>;
  };
}

// ============================================
// Meta Operations
// ============================================

export interface MetaUpdateOperation extends BaseOperation {
  type: 'meta:update';
  payload: {
    updates: Partial<ScenarioMeta>;
  };
  inverse: {
    previousState: Partial<ScenarioMeta>;
  };
}

/**
 * Change the scenario's entry point (startNodeId).
 */
export interface ScenarioSetStartOperation extends BaseOperation {
  type: 'scenario:setStart';
  payload: {
    startNodeId: string;
  };
  inverse: {
    previousStartNodeId: string | undefined;
  };
}

/** Undoable Scenario-level per-Mode presentation defaults patch. */
export interface PresentationUpdateOperation extends BaseOperation {
  type: 'presentation:update';
  payload: PresentationOperationPatch;
  inverse: {
    patch: PresentationOperationPatch;
    previousSettingsAbsent: boolean;
    previousPresentationAbsent: boolean;
  };
}

// ============================================
// Computed-value Operations (scenario.computed[])
// ============================================

export interface ComputedAddOperation extends BaseOperation {
  type: 'computed:add';
  payload: {
    computed: ComputedValue;
  };
  inverse: {
    computedId: string;
  };
}

export interface ComputedUpdateOperation extends BaseOperation {
  type: 'computed:update';
  payload: {
    computedId: string;
    updates: Partial<Omit<ComputedValue, 'id'>>;
  };
  inverse: {
    computedId: string;
    previousState: Partial<Omit<ComputedValue, 'id'>>;
  };
}

export interface ComputedRemoveOperation extends BaseOperation {
  type: 'computed:remove';
  payload: {
    computedId: string;
  };
  inverse: {
    computed: ComputedValue;
    /** Declared position — order matters (computed layer in declared order). */
    index: number;
  };
}

/**
 * Rename a computed value's id AND rewrite every reference to it (markup
 * tokens + logic ASTs) — the edit-once-use-everywhere contract as ONE
 * undoable operation. The inverse is simply the reverse rename.
 */
export interface ComputedRenameOperation extends BaseOperation {
  type: 'computed:rename';
  payload: {
    from: string;
    to: string;
  };
  inverse: {
    from: string;
    to: string;
  };
}

// ============================================
// Variable Operations (scenario.variables[])
// ============================================

export interface VariableAddOperation extends BaseOperation {
  type: 'variable:add';
  payload: {
    variable: ScenarioVariable;
  };
  inverse: {
    variableId: string;
  };
}

export interface VariableUpdateOperation extends BaseOperation {
  type: 'variable:update';
  payload: {
    variableId: string;
    updates: Partial<Omit<ScenarioVariable, 'id'>>;
  };
  inverse: {
    variableId: string;
    previousState: Partial<Omit<ScenarioVariable, 'id'>>;
  };
}

export interface VariableRemoveOperation extends BaseOperation {
  type: 'variable:remove';
  payload: {
    variableId: string;
  };
  inverse: {
    variable: ScenarioVariable;
    /** Declared position — restored exactly so the variables list round-trips. */
    index: number;
  };
}

/**
 * Rename a plain variable's id AND rewrite every reference to it — the same
 * edit-once contract as computed:rename, as ONE undoable operation (a bare
 * rename would orphan `{{ score }}` sites). Inverse is the reverse rename.
 */
export interface VariableRenameOperation extends BaseOperation {
  type: 'variable:rename';
  payload: {
    from: string;
    to: string;
  };
  inverse: {
    from: string;
    to: string;
  };
}

// ============================================
// Ending-status Operations (scenario.statuses[])
// ============================================

/** Serializable patch shape: null removes the optional colour key. */
export type EndingStatusOperationPatch = Partial<Omit<EndingStatus, 'id' | 'colour'>> & {
  colour?: string | null;
};

export interface EndingStatusAddOperation extends BaseOperation {
  type: 'status:add';
  payload: {
    status: EndingStatus;
  };
  inverse: {
    statusId: string;
    /** Restores an absent legacy statuses field instead of inventing an empty array. */
    previousStatusesAbsent: boolean;
  };
}

export interface EndingStatusUpdateOperation extends BaseOperation {
  type: 'status:update';
  payload: {
    statusId: string;
    updates: EndingStatusOperationPatch;
  };
  inverse: {
    statusId: string;
    previousState: EndingStatusOperationPatch;
  };
}

export interface EndingStatusRemoveOperation extends BaseOperation {
  type: 'status:remove';
  payload: {
    statusId: string;
  };
  inverse: {
    status: EndingStatus;
    index: number;
  };
}

// ============================================
// Facilitation Operations (scenario.facilitation)
// ============================================

/** Serializable field patch: null restores the absent default. */
export interface FacilitationOperationPatch {
  runtimeSharingDefault?: FacilitationRuntimeSharingDefault | null;
}

export type FacilitationSupportDocumentOperationPatch = Partial<
  Omit<FacilitationSupportDocument, 'id'>
>;

export interface FacilitationUpdateOperation extends BaseOperation {
  type: 'facilitation:update';
  payload: { updates: FacilitationOperationPatch };
  inverse: {
    previousState: FacilitationOperationPatch;
    previousFacilitationAbsent: boolean;
  };
}

export interface FacilitationDocumentAddOperation extends BaseOperation {
  type: 'facilitation-document:add';
  payload: { document: FacilitationSupportDocument };
  inverse: {
    documentId: string;
    previousFacilitationAbsent: boolean;
    previousSupportDocumentsAbsent: boolean;
  };
}

export interface FacilitationDocumentUpdateOperation extends BaseOperation {
  type: 'facilitation-document:update';
  payload: {
    documentId: string;
    updates: FacilitationSupportDocumentOperationPatch;
  };
  inverse: {
    documentId: string;
    previousState: FacilitationSupportDocumentOperationPatch;
  };
}

export interface FacilitationDocumentRemoveOperation extends BaseOperation {
  type: 'facilitation-document:remove';
  payload: { documentId: string };
  inverse: {
    document: FacilitationSupportDocument;
    index: number;
  };
}

// ============================================
// Transaction (Composite Operation)
// ============================================

/**
 * Transaction wraps multiple related operations into a single undoable unit.
 * Example: Deleting a node also deletes its connected edges - this should
 * undo as a single action.
 */
export interface TransactionOperation extends BaseOperation {
  type: 'transaction';
  label: string; // Human-readable description (e.g., "Delete node")
  operations: Operation[]; // Child operations (applied in order, reversed in reverse order)
}

// ============================================
// Union Type
// ============================================

export type Operation =
  | NodeAddOperation
  | NodeRemoveOperation
  | NodeUpdateOperation
  | NodeMoveOperation
  | EdgeAddOperation
  | EdgeRemoveOperation
  | EdgeUpdateOperation
  | OutputAddOperation
  | OutputRemoveOperation
  | OutputUpdateOperation
  | MetaUpdateOperation
  | ScenarioSetStartOperation
  | PresentationUpdateOperation
  | ComputedAddOperation
  | ComputedUpdateOperation
  | ComputedRemoveOperation
  | ComputedRenameOperation
  | VariableAddOperation
  | VariableUpdateOperation
  | VariableRemoveOperation
  | VariableRenameOperation
  | EndingStatusAddOperation
  | EndingStatusUpdateOperation
  | EndingStatusRemoveOperation
  | FacilitationUpdateOperation
  | FacilitationDocumentAddOperation
  | FacilitationDocumentUpdateOperation
  | FacilitationDocumentRemoveOperation
  | TransactionOperation;

// ============================================
// Type Guards
// ============================================

export function isNodeAddOperation(op: Operation): op is NodeAddOperation {
  return op.type === 'node:add';
}

export function isNodeRemoveOperation(op: Operation): op is NodeRemoveOperation {
  return op.type === 'node:remove';
}

export function isNodeUpdateOperation(op: Operation): op is NodeUpdateOperation {
  return op.type === 'node:update';
}

export function isNodeMoveOperation(op: Operation): op is NodeMoveOperation {
  return op.type === 'node:move';
}

export function isEdgeAddOperation(op: Operation): op is EdgeAddOperation {
  return op.type === 'edge:add';
}

export function isEdgeRemoveOperation(op: Operation): op is EdgeRemoveOperation {
  return op.type === 'edge:remove';
}

export function isEdgeUpdateOperation(op: Operation): op is EdgeUpdateOperation {
  return op.type === 'edge:update';
}

export function isOutputAddOperation(op: Operation): op is OutputAddOperation {
  return op.type === 'output:add';
}

export function isOutputRemoveOperation(op: Operation): op is OutputRemoveOperation {
  return op.type === 'output:remove';
}

export function isOutputUpdateOperation(op: Operation): op is OutputUpdateOperation {
  return op.type === 'output:update';
}

export function isMetaUpdateOperation(op: Operation): op is MetaUpdateOperation {
  return op.type === 'meta:update';
}

export function isScenarioSetStartOperation(op: Operation): op is ScenarioSetStartOperation {
  return op.type === 'scenario:setStart';
}

export function isPresentationUpdateOperation(op: Operation): op is PresentationUpdateOperation {
  return op.type === 'presentation:update';
}

export function isComputedAddOperation(op: Operation): op is ComputedAddOperation {
  return op.type === 'computed:add';
}

export function isComputedUpdateOperation(op: Operation): op is ComputedUpdateOperation {
  return op.type === 'computed:update';
}

export function isComputedRemoveOperation(op: Operation): op is ComputedRemoveOperation {
  return op.type === 'computed:remove';
}

export function isComputedRenameOperation(op: Operation): op is ComputedRenameOperation {
  return op.type === 'computed:rename';
}

export function isVariableAddOperation(op: Operation): op is VariableAddOperation {
  return op.type === 'variable:add';
}

export function isVariableUpdateOperation(op: Operation): op is VariableUpdateOperation {
  return op.type === 'variable:update';
}

export function isVariableRemoveOperation(op: Operation): op is VariableRemoveOperation {
  return op.type === 'variable:remove';
}

export function isVariableRenameOperation(op: Operation): op is VariableRenameOperation {
  return op.type === 'variable:rename';
}

export function isEndingStatusAddOperation(op: Operation): op is EndingStatusAddOperation {
  return op.type === 'status:add';
}

export function isEndingStatusUpdateOperation(op: Operation): op is EndingStatusUpdateOperation {
  return op.type === 'status:update';
}

export function isEndingStatusRemoveOperation(op: Operation): op is EndingStatusRemoveOperation {
  return op.type === 'status:remove';
}

export function isFacilitationUpdateOperation(op: Operation): op is FacilitationUpdateOperation {
  return op.type === 'facilitation:update';
}

export function isFacilitationDocumentAddOperation(
  op: Operation
): op is FacilitationDocumentAddOperation {
  return op.type === 'facilitation-document:add';
}

export function isFacilitationDocumentUpdateOperation(
  op: Operation
): op is FacilitationDocumentUpdateOperation {
  return op.type === 'facilitation-document:update';
}

export function isFacilitationDocumentRemoveOperation(
  op: Operation
): op is FacilitationDocumentRemoveOperation {
  return op.type === 'facilitation-document:remove';
}

export function isTransactionOperation(op: Operation): op is TransactionOperation {
  return op.type === 'transaction';
}

// ============================================
// Utility Types
// ============================================

/**
 * History state for the undo/redo system
 */
export interface HistoryState {
  undoStack: Operation[];
  redoStack: Operation[];
  isUndoing: boolean;
  isRedoing: boolean;
  maxHistorySize: number;
  currentTransaction: {
    label: string;
    operations: Operation[];
  } | null;
}

/**
 * Default history configuration
 */
export const DEFAULT_MAX_HISTORY_SIZE = 100;
