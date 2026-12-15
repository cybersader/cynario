/**
 * Svelte store for scenario state management
 * With operation logging for undo/redo and future CRDT support
 */

import { prepareScenarioForBuilderSave } from '@/lib/markup/builderSaveBaseline';
import { uuid } from '@/lib/uuid';
import { writable, derived, get } from 'svelte/store';
import { v4 as uuidv4 } from 'uuid';
import type {
  Scenario,
  ScenarioNode,
  ScenarioEdge,
  Output,
  Position,
  ScenarioVariable,
  ComputedValue,
  ScenarioSettings,
  EndingStatus,
  FacilitationSupportDocument,
} from '@/types/scenario';
import {
  FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH,
  FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT,
  facilitationSupportDocumentAggregateLength,
  facilitationSupportDocumentPatchProblem,
  facilitationSupportDocumentProblem,
  getChoice,
  getNodeOutputs,
  getStartNode as getStartNodeUtil,
  isFacilitationRuntimeSharingDefault,
} from '@/types/scenario';
import {
  saveScenario,
  getScenario,
  getScenarios,
  deleteScenario,
  createScenario,
} from '@/lib/storage';
import { scheduleOrphanAssetPrune } from '@/lib/assets/assetGc';
import {
  historyStore,
  recordOperation,
  setOperationApplier,
  clearHistory,
  startTransaction,
  commitTransaction,
  isTransactionActive,
} from './historyStore';
import { isCollaborativeTitleHistoryEntry, prepareHistoryTraversal } from '@/lib/historyTraversal';
import type {
  Operation,
  NodeAddOperation,
  NodeRemoveOperation,
  NodeUpdateOperation,
  NodeMoveOperation,
  EdgeAddOperation,
  EdgeRemoveOperation,
  EdgeUpdateOperation,
  OutputAddOperation,
  OutputRemoveOperation,
  OutputUpdateOperation,
  MetaUpdateOperation,
  ScenarioSetStartOperation,
  ComputedAddOperation,
  ComputedUpdateOperation,
  ComputedRemoveOperation,
  ComputedRenameOperation,
  VariableAddOperation,
  VariableUpdateOperation,
  VariableRemoveOperation,
  VariableRenameOperation,
  EndingStatusAddOperation,
  EndingStatusUpdateOperation,
  EndingStatusRemoveOperation,
  EndingStatusOperationPatch,
  FacilitationUpdateOperation,
  FacilitationDocumentAddOperation,
  FacilitationDocumentUpdateOperation,
  FacilitationDocumentRemoveOperation,
  FacilitationOperationPatch,
  FacilitationSupportDocumentOperationPatch,
  NodeDataOperationPatch,
  DecisionPresentationOperationPatch,
  PresentationOperationPatch,
  PresentationPatchMode,
  PresentationUpdateOperation,
  TransactionOperation,
} from '@/types/operations';
import { applyOperation, applyInverseOperation } from '@/lib/operationExecutor';
import { blocksScenarioChangeCommit, liveSessionStatus } from '@/lib/p2p/liveSessionState';
import type {
  ScenarioChangeCommitResult,
  ScenarioChangePreflightSuccess,
} from '@/types/scenarioChange';
import { renameComputedValue, renameScenarioVariable } from '@/lib/logic/references';
import { validateStateId } from '@/lib/logic/identifiers';
import type { LogicNode } from '@/lib/logic/types';
import * as textCrdt from '@/lib/p2p/textCrdt';
import { settings } from './settingsStore';
import {
  addInput,
  adoptInput,
  uniqueInputVar,
  type InputSeed,
} from '@/components/scene-editor/inputsLogic';
import {
  initialForType,
  type DanglingChoice,
  type DanglingInput,
  type UndeclaredVar,
} from '@/lib/markup/reconcile';
import {
  buildChoiceMarker,
  buildInputMarker,
  insertMarkerAt,
  rewriteMarkerLabels,
  firstMarkerLabel,
  remapPlacedMarkerIds,
} from '@/lib/markup/choiceMarkers';
import {
  applyEndingStatusPatch,
  MAX_ENDING_STATUSES,
  normalizeEndingStatus,
  type EndingStatusPatch,
} from '@/lib/endingStatuses';
import {
  decisionPresentationPatchProblem,
  readingPresentationPatchProblem,
  mediaPresentationPatchProblem,
  normalizePresentationByMode,
  presentationPresetPatches,
  type PresentationPreset,
} from '@/lib/presentation/presentationSettings';

/**
 * Current active scenario being edited
 */
export const currentScenario = writable<Scenario | null>(null);

/**
 * List of all saved scenarios
 */
export const scenarios = writable<Scenario[]>([]);

/**
 * Whether the current scenario has unsaved changes
 */
export const hasUnsavedChanges = writable<boolean>(false);

/**
 * Selected node ID in the editor
 */
export const selectedNodeId = writable<string | null>(null);

/**
 * Derived: Get the selected node object
 */
export const selectedNode = derived([currentScenario, selectedNodeId], ([$scenario, $nodeId]) => {
  if (!$scenario || !$nodeId) return null;
  return $scenario.nodes.find((n) => n.id === $nodeId) ?? null;
});

/**
 * Derived: Get all nodes indexed by ID for quick lookup
 */
export const nodesById = derived(currentScenario, ($scenario) => {
  if (!$scenario) return new Map<string, ScenarioNode>();
  return new Map($scenario.nodes.map((n) => [n.id, n]));
});

/**
 * Derived: Get edges grouped by source node
 */
export const edgesBySource = derived(currentScenario, ($scenario) => {
  if (!$scenario) return new Map<string, ScenarioEdge[]>();
  const map = new Map<string, ScenarioEdge[]>();
  for (const edge of $scenario.edges) {
    const existing = map.get(edge.source) || [];
    existing.push(edge);
    map.set(edge.source, existing);
  }
  return map;
});

// ============================================
// Operation Applier Registration
// ============================================

/**
 * Helper to check if we should record operations.
 * Returns false during undo/redo to prevent recursive recording.
 */
function shouldRecordOperation(): boolean {
  const state = get(historyStore);
  return !state.isUndoing && !state.isRedoing;
}

/**
 * Get current scenario ID (for operation tagging)
 */
function getScenarioId(): string {
  return get(currentScenario)?.id || '';
}

/**
 * Per-session actor identity + monotonic sequence for op-log merge hygiene.
 *
 * Stamping, history recording, and publication are deliberately separate.
 * Ordinary edits use stampAndRecord; a supported collaborative title traversal
 * uses stampAndBroadcast so its compensation is a fresh wire operation without
 * becoming a second user action in the local undo stack.
 */
const ACTOR_ID = uuid();
let actorSeq = 0;

/** This session's actor id — the SAME value stamped onto every locally-
 * authored op (stampAndRecord below). A live-collaboration layer uses this to
 * tag its own presence and to recognize/ignore any op that ever echoes back
 * with our own actorId (defense-in-depth loop guard; see liveSession.ts). */
export function getActorId(): string {
  return ACTOR_ID;
}

/**
 * Listeners notified with every locally-authored forward wire operation.
 * Ordinary edits are stamped+recorded; supported Scene-title undo/redo emits a
 * fresh stamped compensation without recording an extra history action.
 * Deferred history families remain local-only during traversal.
 */
type LocalOperationListener = (op: Operation) => void;
const localOperationListeners = new Set<LocalOperationListener>();

/** Subscribe to locally-authored ops as they're recorded. Returns an
 * unsubscribe function. */
export function onLocalOperation(listener: LocalOperationListener): () => void {
  localOperationListeners.add(listener);
  return () => localOperationListeners.delete(listener);
}

function stampLocalOperation<T extends Operation>(op: T): T {
  op.actorId = ACTOR_ID;
  op.seq = actorSeq++;
  return op;
}

function publishLocalOperation(op: Operation): void {
  for (const listener of localOperationListeners) listener(op);
}

function stampAndRecord<T extends Operation>(op: T): T {
  const stamped = stampLocalOperation(op);
  recordOperation(stamped);
  publishLocalOperation(stamped);
  return stamped;
}

function stampAndBroadcast<T extends Operation>(op: T): T {
  const stamped = stampLocalOperation(op);
  publishLocalOperation(stamped);
  return stamped;
}

/**
 * Register the operation applier for undo/redo.
 *
 * Solo traversal remains on the legacy path byte-for-byte. While a live
 * operation subscriber exists, canonical Scene-title updates instead become a
 * fresh current-state-aware forward operation and use the normal publication
 * path. Every other history family remains legacy local-only for this slice.
 */
setOperationApplier((entry, direction) => {
  const collaborativeTitleTraversal =
    localOperationListeners.size > 0 && isCollaborativeTitleHistoryEntry(entry);
  const scenario = get(currentScenario);

  if (collaborativeTitleTraversal) {
    if (!scenario) return { status: 'missing-target' };
    const prepared = prepareHistoryTraversal(scenario, entry, direction);
    if (prepared.status === 'missing-target') return prepared;
    if (prepared.status === 'ready') {
      currentScenario.set(applyOperation(scenario, prepared.operation));
      hasUnsavedChanges.set(true);
      return { status: 'applied', operation: stampAndBroadcast(prepared.operation) };
    }
  }

  if (scenario) {
    const newScenario =
      direction === 'undo'
        ? applyInverseOperation(scenario, entry)
        : applyOperation(scenario, entry);
    currentScenario.set(newScenario);
    hasUnsavedChanges.set(true);
  }
  return { status: 'legacy-applied' };
});

/**
 * Apply an operation that originated on a REMOTE peer (live collaboration)
 * through the exact same forward-apply reducer local edits use
 * (`applyOperation`) — there is no second code path. Deliberately does NOT
 * call `stampAndRecord`, `stampAndBroadcast`, or `recordOperation`: a remote
 * op never enters this device's own undo stack and can never itself trigger a
 * rebroadcast. That is the loop-prevention guarantee by construction, with
 * the transport's origin-id check retained as defense in depth.
 *
 * Returns false (and applies nothing) if no scenario is currently open —
 * the caller (liveSession.ts) has already validated the op's shape+semantics
 * against the CURRENTLY open scenario id before ever reaching here
 * (validators.ts `validateIncomingOp`), so this should not normally happen.
 */
export function applyRemoteOperation(op: Operation): boolean {
  const scenario = get(currentScenario);
  if (!scenario) return false;
  const newScenario = applyOperation(scenario, op);
  currentScenario.set(newScenario);
  hasUnsavedChanges.set(true);
  return true;
}

// ============================================
// Scene-prose CRDT (dd-2026-07-13-concurrent-editing.md, settings.collabTextCrdt)
// ============================================
//
// `content` is the ONE field carved out of the op-log's LWW model. While the
// flag is on, a content edit is applied to a per-node Yjs doc
// (`lib/p2p/textCrdt.ts`) instead of being recorded as a `node:update` op —
// the CRDT doc IS the sync/undo substrate for this field now, so recording a
// competing op-log entry for the SAME field would just reintroduce the LWW
// clobber this whole spike exists to avoid. Every other `updateNodeData` call
// (title, sceneMode, everything else) is completely untouched.

/**
 * Route a Scene's prose edit through the CRDT wrapper when
 * `settings.collabTextCrdt` is on; otherwise delegates straight to the
 * ordinary `updateNodeData` LWW path — byte-identical behavior to before this
 * flag existed. This is the ONLY thing callers (SceneSource.svelte,
 * ContentEditorModal.svelte) need to know about.
 */
export function updateNodeProse(nodeId: string, nextContent: string): void {
  if (!get(settings).collabTextCrdt) {
    updateNodeData(nodeId, { content: nextContent });
    return;
  }
  const scenario = get(currentScenario);
  if (!scenario) return;
  const node = scenario.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  const seed = node.data.content ?? '';
  const changed = textCrdt.applyLocalProseEdit(nodeId, nextContent, seed);
  if (!changed) return;
  setNodeContentFromCrdt(nodeId, nextContent);
}

/**
 * Mirror a CRDT-derived prose text into `currentScenario` — used for LOCAL
 * edits, remote CRDT updates, and snapshot bootstrap alike. Deliberately does
 * NOT call `stampAndRecord`: this field's sync/undo now lives entirely in the
 * Yjs doc (see the section header above), so writing an op here would be a
 * second, competing source of truth for the same field.
 */
export function setNodeContentFromCrdt(nodeId: string, content: string): void {
  currentScenario.update((s) => {
    if (!s) return s;
    const idx = s.nodes.findIndex((n) => n.id === nodeId);
    if (idx === -1 || (s.nodes[idx].data.content ?? '') === content) return s;
    const nodes = [...s.nodes];
    nodes[idx] = { ...nodes[idx], data: { ...nodes[idx].data, content } };
    return { ...s, nodes };
  });
  hasUnsavedChanges.set(true);
}

/**
 * Local-only prose undo/redo (Yjs UndoManager, scoped to this device's own
 * edits — see `textCrdt.ts`). Independent of the app's global op-log
 * undo/redo (historyStore) — a follow-up increment is wiring these into the
 * Scene editor's own keyboard handling while a CRDT-mode field has focus;
 * this spike ships the underlying mechanism, unit-tested, not yet bound to a
 * keyboard shortcut (documented cut, see the design doc).
 */
export function undoNodeProse(nodeId: string): boolean {
  const text = textCrdt.undoProseEdit(nodeId);
  if (text === null) return false;
  setNodeContentFromCrdt(nodeId, text);
  return true;
}

export function redoNodeProse(nodeId: string): boolean {
  const text = textCrdt.redoProseEdit(nodeId);
  if (text === null) return false;
  setNodeContentFromCrdt(nodeId, text);
  return true;
}

export function canUndoNodeProse(nodeId: string): boolean {
  return textCrdt.canUndoProse(nodeId);
}

export function canRedoNodeProse(nodeId: string): boolean {
  return textCrdt.canRedoProse(nodeId);
}

// ============================================
// Scenario Loading & Saving
// ============================================

/**
 * Load all scenarios from localStorage
 */
export function loadScenarios(): void {
  scenarios.set(getScenarios());
}

/**
 * Load a specific scenario by ID
 */
export function loadScenario(id: string): boolean {
  const scenario = getScenario(id);
  if (scenario) {
    clearHistory(); // Clear undo/redo history when switching scenarios
    currentScenario.set(scenario);
    hasUnsavedChanges.set(false);
    return true;
  }
  return false;
}

/**
 * Create and load a new scenario
 */
export function newScenario(title?: string): Scenario {
  clearHistory(); // Clear undo/redo history for new scenario
  const scenario = createScenario(title);
  currentScenario.set(scenario);
  hasUnsavedChanges.set(true);
  return scenario;
}

/**
 * Save the current scenario. Returns whether the write actually landed —
 * a quota-exceeded localStorage failure must surface, not silently stop
 * persisting edits. On failure, unsaved-changes stays true (honest state).
 */
export function save(): boolean {
  const scenario = get(currentScenario);
  if (!scenario) return true; // nothing to save

  // Builder-authored saves declare the active browser engine once at the single
  // store save seam — but ONLY when the scenario is not already stamped. Review
  // finding (2026-08-08, measured): the unconditional stamp meant opening a
  // Markdoc-declared scenario with the browser on legacy and saving silently
  // rewrote the declaration to legacy WITHOUT converting the content, so its
  // bindings rendered blank afterwards — defeating the field's whole purpose
  // (a shared file rendering the same for every viewer). An existing valid
  // declaration is the file's rendering contract; changing it is a deliberate
  // authoring act, not a side effect of save. The browser value is also
  // NORMALISED: localStorage is not a trusted source, and a corrupt
  // `markupParser` was measured stamping `engine: "__proto__"` into a file that
  // then failed its own import gate. Unknown browser value ⇒ no stamp at all
  // (absence is the honest pre-field state), never a guessed engine.
  const authored = prepareScenarioForBuilderSave(scenario, get(settings).markupParser);
  const { scenario: saved, persisted } = saveScenario(authored);
  if (persisted) {
    currentScenario.set(saved);
    hasUnsavedChanges.set(false);
    loadScenarios();
  }
  return persisted;
}

function operationCommitProjection(op: Operation): unknown {
  const { id: _id, timestamp: _timestamp, actorId: _actorId, seq: _seq, ...rest } = op;
  if (op.type !== 'transaction') return rest;
  return {
    ...rest,
    operations: op.operations.map(operationCommitProjection),
  };
}

function exactJsonMatches(left: unknown, right: unknown): boolean {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

/**
 * Persist and publish one already-preflighted Scenario-change batch.
 *
 * The successful preview is a receipt, not a trusted internal operation bundle.
 * This seam recompiles its retained wire batch against a synchronous snapshot of
 * the current Scenario, rechecks the preview projection, writes storage first,
 * then records exactly one locally-stamped transaction.
 */
export async function commitScenarioChanges(
  preflight: ScenarioChangePreflightSuccess
): Promise<ScenarioChangeCommitResult> {
  if (
    !preflight ||
    preflight.ok !== true ||
    !preflight.batch ||
    !preflight.target ||
    preflight.transaction?.type !== 'transaction' ||
    !preflight.resultScenario ||
    typeof preflight.resultFingerprint !== 'string'
  ) {
    return {
      ok: false,
      code: 'invalid-preflight-result',
      message: 'The Scenario change preview is not a successful preflight result.',
    };
  }

  if (blocksScenarioChangeCommit(get(liveSessionStatus))) {
    return {
      ok: false,
      code: 'live-session-active',
      message: 'AI changes cannot be applied while a live collaboration session is active.',
    };
  }

  const history = get(historyStore);
  if (history.isUndoing || history.isRedoing || history.currentTransaction) {
    return {
      ok: false,
      code: 'history-busy',
      message: 'Finish the current undo, redo, or transaction before applying AI changes.',
    };
  }

  const base = get(currentScenario);
  if (!base) {
    return {
      ok: false,
      code: 'no-open-scenario',
      message: 'Open the target Scenario in Builder before applying AI changes.',
    };
  }

  let baseSnapshot: Scenario;
  try {
    baseSnapshot = structuredClone(base);
  } catch {
    return {
      ok: false,
      code: 'invalid-preflight-result',
      message: 'The open Scenario could not be snapshotted for commit.',
    };
  }

  let verified: ScenarioChangePreflightSuccess;
  let canonicalBaseline: Scenario;
  let canonicalResult: Scenario;
  let committedResultFingerprint: string;
  const browserEngine = get(settings).markupParser;
  try {
    // Scenario-change parsing, schema validation, and compilation are optional
    // Builder machinery. Keep them outside ordinary store hydration and load the
    // boundary only when a reviewed batch is actually being committed.
    const [{ preflightScenarioChanges }, { scenarioChangeTargetFingerprint }] = await Promise.all([
      import('@/lib/scenarioChanges/preflight'),
      import('@/lib/scenarioChanges/targetFingerprint'),
    ]);
    const result = await preflightScenarioChanges(baseSnapshot, preflight.batch, {
      reviewedBaseFingerprint: preflight.reviewedBaseFingerprint,
      browserEngine,
    });
    if (!result.ok) {
      if (result.code === 'target-scenario-mismatch' || result.code === 'target-schema-mismatch') {
        return {
          ok: false,
          code: 'target-scenario-mismatch',
          message: 'The Scenario change preview belongs to a different Scenario or schema version.',
        };
      }
      if (result.code === 'stale-base-fingerprint') {
        return {
          ok: false,
          code: 'stale-base-fingerprint',
          message: 'The open Scenario changed after this AI-change preview was prepared.',
          currentFingerprint: result.currentFingerprint,
        };
      }
      return {
        ok: false,
        code: 'invalid-preflight-result',
        message: `The Scenario change batch no longer passes preflight: ${result.message}`,
      };
    }
    verified = result;

    const previewFingerprint = await scenarioChangeTargetFingerprint(
      preflight.resultScenario,
      browserEngine
    );
    const sameTarget =
      preflight.target.scenarioId === verified.target.scenarioId &&
      preflight.target.schemaVersion === verified.target.schemaVersion &&
      preflight.target.baseFingerprint === verified.target.baseFingerprint;
    const sameTransaction = exactJsonMatches(
      operationCommitProjection(preflight.transaction),
      operationCommitProjection(verified.transaction)
    );
    const sameReviewProjection =
      exactJsonMatches(preflight.orderedChanges, verified.orderedChanges) &&
      exactJsonMatches(preflight.preview, verified.preview) &&
      exactJsonMatches(preflight.resultScenario, verified.resultScenario);
    if (
      !sameTarget ||
      previewFingerprint !== preflight.resultFingerprint ||
      verified.resultFingerprint !== preflight.resultFingerprint ||
      !sameTransaction ||
      !sameReviewProjection
    ) {
      return {
        ok: false,
        code: 'invalid-preflight-result',
        message: 'The Scenario change preview no longer matches its verified wire batch.',
      };
    }

    // Apply the ordinary Builder save projection only after the retained wire
    // batch and its human-reviewed preview have been reverified. For an imported
    // or otherwise unstamped Scenario this establishes one canonical baseline at
    // Apply time. Undo returns to that baseline, an intervening autosave is then
    // content-idempotent, and redo can restore the exact committed result and its
    // fingerprint instead of inheriting a post-undo markup stamp.
    canonicalBaseline = prepareScenarioForBuilderSave(baseSnapshot, browserEngine);
    canonicalResult = prepareScenarioForBuilderSave(verified.resultScenario, browserEngine);
    committedResultFingerprint = await scenarioChangeTargetFingerprint(
      canonicalResult,
      browserEngine
    );
  } catch {
    return {
      ok: false,
      code: 'invalid-preflight-result',
      message: 'The Scenario change result could not be verified for commit.',
    };
  }

  // Prepare every clone and random identifier before persistence. Once the body
  // write lands, publication must not cross another avoidable throwing boundary
  // that could leave storage ahead of the visible store/history transaction.
  let preparedTransaction: TransactionOperation;
  let modifiedOperationId: string;
  let transactionId: string;
  let publicationTimestamp: number;
  try {
    preparedTransaction = structuredClone(verified.transaction);
    modifiedOperationId = uuidv4();
    transactionId = uuidv4();
    publicationTimestamp = Date.now();
  } catch {
    return {
      ok: false,
      code: 'invalid-preflight-result',
      message: 'The Scenario change transaction could not be prepared for commit.',
    };
  }

  // Every await above is an interleaving point. Check both identity and exact
  // bytes so an in-place mutation cannot evade the ordinary immutable-reference
  // race check, then cross the synchronous persistence boundary immediately.
  const latestHistory = get(historyStore);
  const latestScenario = get(currentScenario);
  if (
    latestScenario !== base ||
    !exactJsonMatches(base, baseSnapshot) ||
    (!base.settings?.markup && get(settings).markupParser !== browserEngine)
  ) {
    return {
      ok: false,
      code: 'stale-base-fingerprint',
      message: 'The open Scenario changed while the AI changes were being confirmed.',
    };
  }
  if (blocksScenarioChangeCommit(get(liveSessionStatus))) {
    return {
      ok: false,
      code: 'live-session-active',
      message: 'AI changes cannot be applied while a live collaboration session is active.',
    };
  }
  if (
    latestHistory !== history ||
    latestHistory.isUndoing ||
    latestHistory.isRedoing ||
    latestHistory.currentTransaction
  ) {
    return {
      ok: false,
      code: 'history-busy',
      message: 'History changed while the AI changes were being confirmed. Preview them again.',
    };
  }

  // Another tab can replace the same Scenario body without changing this tab's
  // in-memory store. Re-read the exact persisted baseline at the last synchronous
  // chokepoint before save so this commit never overwrites newer same-id bytes.
  const latestPersistedScenario = getScenario(baseSnapshot.id);
  if (!latestPersistedScenario || !exactJsonMatches(latestPersistedScenario, baseSnapshot)) {
    return {
      ok: false,
      code: 'stale-base-fingerprint',
      message: 'The saved Scenario changed while the AI changes were being confirmed.',
    };
  }

  let saved: Scenario;
  try {
    const persistence = saveScenario(canonicalResult);
    if (!persistence.persisted) {
      return {
        ok: false,
        code: 'persistence-failed',
        message: 'The Scenario changes could not be saved. Nothing was applied.',
      };
    }
    saved = persistence.scenario;
  } catch {
    return {
      ok: false,
      code: 'persistence-failed',
      message: 'The Scenario changes could not be saved. Nothing was applied.',
    };
  }

  // saveScenario changes only meta.modified on a current canonical Scenario.
  // Fold that local persistence stamp into the same history transaction so one
  // undo restores the canonical pre-Apply baseline and one redo restores the
  // exact saved result, timestamps included.
  const operations = preparedTransaction.operations;
  if (saved.meta.modified !== canonicalBaseline.meta.modified) {
    const modifiedOperation: MetaUpdateOperation = {
      id: modifiedOperationId,
      type: 'meta:update',
      timestamp: publicationTimestamp,
      scenarioId: canonicalBaseline.id,
      payload: { updates: { modified: saved.meta.modified } },
      inverse: { previousState: { modified: canonicalBaseline.meta.modified } },
    };
    operations.push(modifiedOperation);
  }
  const transaction: TransactionOperation = {
    ...preparedTransaction,
    id: transactionId,
    timestamp: publicationTimestamp,
    scenarioId: canonicalBaseline.id,
    operations,
  };

  currentScenario.set(saved);
  const stamped = stampAndRecord(transaction);
  loadScenarios();
  hasUnsavedChanges.set(false);

  return {
    ok: true,
    scenario: saved,
    resultFingerprint: committedResultFingerprint,
    transactionId: stamped.id,
  };
}

/**
 * Delete a scenario by ID. Store state changes only after persistence confirms
 * the delete landed; a failed index write must leave the visible library and
 * active editor state untouched so the user can retry honestly.
 */
export function remove(id: string): boolean {
  if (!deleteScenario(id)) return false;

  loadScenarios();

  // Reclaim media the deleted Scenario was the last user of. Deleting is
  // explicitly un-undoable ("You can't undo this - export it first"), which is
  // what makes this safe; removing an image INSIDE the editor is one Ctrl+Z
  // away and is deliberately not collected. Coalesced, so bulk delete sweeps
  // once at the end rather than per Scenario, and fire-and-forget, so failing
  // to reclaim space can never make the delete itself look failed.
  scheduleOrphanAssetPrune(() => get(scenarios));

  // Clear current if it was deleted
  const current = get(currentScenario);
  if (current?.id === id) {
    currentScenario.set(null);
    hasUnsavedChanges.set(false);
  }
  return true;
}

/**
 * Update a node in the current scenario
 */
export function updateNode(nodeId: string, updates: Partial<Omit<ScenarioNode, 'data'>>): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  const node = scenario.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  // Capture previous state for undo
  const previousState: Partial<Omit<ScenarioNode, 'data'>> = {};
  for (const key of Object.keys(updates) as (keyof Omit<ScenarioNode, 'data'>)[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(node[key]);
  }

  currentScenario.update((s) => {
    if (!s) return s;

    const nodeIndex = s.nodes.findIndex((n) => n.id === nodeId);
    if (nodeIndex === -1) return s;

    const updatedNodes = [...s.nodes];
    updatedNodes[nodeIndex] = { ...updatedNodes[nodeIndex], ...updates };

    return { ...s, nodes: updatedNodes };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: NodeUpdateOperation = {
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { nodeId, updates },
      inverse: { nodeId, previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Update node data (nested, field-level update helper).
 *
 * Records ONLY the caller's touched data keys — not the whole data object. The
 * executor's nested data merge (operationExecutor applyNodeUpdate) handles the
 * apply, and the inverse restores just the touched keys. This keeps the op
 * field-level intent-preserving instead of whole-object LWW, so a future merge
 * won't clobber concurrent edits to sibling data keys. (Do NOT route through
 * updateNode: its per-top-level-key inverse would capture the FULL data object.)
 */
export function updateNodeData(
  nodeId: string,
  dataUpdates: Omit<Partial<ScenarioNode['data']>, 'presentation'>
): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  const node = scenario.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  const ops = nodeDataOperations(scenario.id, node, dataUpdates);
  currentScenario.set(ops.reduce(applyOperation, scenario));
  if (shouldRecordOperation()) {
    stampAndRecord(
      ops.length === 1
        ? ops[0]
        : {
            id: uuidv4(),
            type: 'transaction',
            timestamp: Date.now(),
            scenarioId: scenario.id,
            label: 'Edit content',
            operations: ops,
          }
    );
  }
  hasUnsavedChanges.set(true);
}

function nodeDataOperations(
  scenarioId: string,
  node: ScenarioNode,
  dataUpdates: Omit<Partial<ScenarioNode['data']>, 'presentation'>
): Array<NodeUpdateOperation | OutputUpdateOperation> {
  const nodeId = node.id;
  // Capture previous values for ONLY the keys this update touches. Presenter
  // fields use null, not undefined, as their serialization-safe delete sentinel.
  const presenterKeys = new Set(['perspectiveContext', 'presenterNotes', 'aiGuidance']);
  const operationUpdates: NodeDataOperationPatch = { ...dataUpdates };
  const previousData: NodeDataOperationPatch = {};
  for (const key of Object.keys(dataUpdates) as (keyof Omit<
    ScenarioNode['data'],
    'presentation'
  >)[]) {
    const previous = structuredClone(node.data[key]);
    if (presenterKeys.has(key)) {
      (operationUpdates as Record<string, unknown>)[key] = dataUpdates[key] ?? null;
      (previousData as Record<string, unknown>)[key] = previous ?? null;
    } else {
      (previousData as Record<string, unknown>)[key] = previous;
    }
  }

  const nodeOp: NodeUpdateOperation = {
    id: uuidv4(),
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId,
    payload: { nodeId, updates: { data: operationUpdates } },
    inverse: { nodeId, previousState: { data: previousData } },
  };

  // Label MIRRORING (direction B): when the markup content changes, a placement
  // marker whose [label] the author edited must sync its OUTPUT's label back (the
  // box) — the reverse of direction A (updateOutput). We compare the FIRST marker
  // label per output before/after: a label that actually CHANGED (and is non-empty)
  // updates the output, folded into ONE transaction with the content write so a
  // lone undo reverses both. Loop-safe: these are raw output:update ops (they set
  // the field only — they do NOT re-run direction A's marker rewrite), and the
  // content the author typed is left exactly as-is. Never blanks a box (empty
  // marker label → skipped) and never fires on unrelated content edits (drift-gated).
  const contentInUpdate = 'content' in dataUpdates;
  const oldContent = node.data.content ?? '';
  const newContent =
    (dataUpdates.content as string | undefined) !== undefined
      ? (dataUpdates.content as string)
      : oldContent;

  const ops: Array<NodeUpdateOperation | OutputUpdateOperation> = [nodeOp];
  if (contentInUpdate && newContent !== oldContent) {
    for (const o of node.data.outputs ?? []) {
      const before = firstMarkerLabel(oldContent, o.id);
      const after = firstMarkerLabel(newContent, o.id);
      const cleaned = after?.trim() ?? '';
      if (after !== null && cleaned && after !== before && cleaned !== o.label) {
        ops.push({
          id: uuidv4(),
          type: 'output:update',
          timestamp: Date.now(),
          scenarioId,
          payload: { nodeId, outputId: o.id, updates: { label: cleaned } },
          inverse: { nodeId, outputId: o.id, previousState: { label: o.label } },
        });
      }
    }
  }
  return ops;
}

/** Commit only the exact source snapshots the author approved, as one history step. */
export function replaceScenarioSource(
  scenarioId: string,
  edits: readonly { sceneId: string; before: string; after: string }[]
): boolean {
  const scenario = get(currentScenario);
  if (
    scenario?.id !== scenarioId ||
    !edits.length ||
    !shouldRecordOperation() ||
    isTransactionActive() ||
    get(settings).collabTextCrdt
  )
    return false;

  const byId = new Map(edits.map((edit) => [edit.sceneId, edit]));
  if (byId.size !== edits.length) return false;
  const groups: Array<Array<NodeUpdateOperation | OutputUpdateOperation>> = [];
  const nodes: ScenarioNode[] = [];
  for (const node of scenario.nodes) {
    const edit = byId.get(node.id);
    if (!edit) {
      nodes.push(node);
      continue;
    }
    if ((node.data.content ?? '') !== edit.before || edit.before === edit.after) return false;
    const ops = nodeDataOperations(scenarioId, node, { content: edit.after });
    // These operations touch a single node. Fold just that node to avoid copying
    // the Scenario's entire node array for every matching Scene.
    nodes.push(ops.reduce(applyOperation, { ...scenario, nodes: [node] }).nodes[0]);
    groups.push(ops);
  }
  if (groups.length !== edits.length) return false;

  // Publish the same bounded per-scene ops that ordinary prose edits publish.
  // The enclosing history transaction is local, not a potentially huge P2P envelope.
  startTransaction('Replace in Scenario source');
  try {
    currentScenario.set({ ...scenario, nodes });
    for (const ops of groups) {
      stampAndRecord(
        ops.length === 1
          ? ops[0]
          : {
              id: uuidv4(),
              type: 'transaction',
              timestamp: Date.now(),
              scenarioId,
              label: 'Edit content',
              operations: ops,
            }
      );
    }
    hasUnsavedChanges.set(true);
  } finally {
    commitTransaction();
  }
  return true;
}

/**
 * Move many nodes at once as ONE undoable step (auto-layout, multi-drag).
 *
 * Auto-layout used to dispatch a separate update per node, so undoing it took
 * N undos. This records a single `transaction` of `node:move` ops (one per
 * node whose position actually changed), so one undo restores every
 * pre-layout position and one redo re-applies the layout.
 */
export function moveNodes(
  moves: { nodeId: string; position: Position }[],
  label = 'Move nodes'
): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  // Build node:move ops only for nodes that exist and actually move.
  const ops: NodeMoveOperation[] = [];
  for (const { nodeId, position } of moves) {
    const node = scenario.nodes.find((n) => n.id === nodeId);
    if (!node) continue;
    if (node.position.x === position.x && node.position.y === position.y) continue;
    ops.push({
      id: uuidv4(),
      type: 'node:move',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, position: { ...position } },
      inverse: { nodeId, previousPosition: { ...node.position } },
    });
  }
  if (ops.length === 0) return;

  const byId = new Map(ops.map((o) => [o.payload.nodeId, o.payload.position]));
  currentScenario.update((s) => {
    if (!s) return s;
    return {
      ...s,
      nodes: s.nodes.map((n) => {
        const next = byId.get(n.id);
        return next ? { ...n, position: next } : n;
      }),
    };
  });

  if (shouldRecordOperation()) {
    if (ops.length === 1) {
      stampAndRecord(ops[0]);
    } else {
      const transaction: TransactionOperation = {
        id: uuidv4(),
        type: 'transaction',
        timestamp: Date.now(),
        scenarioId: scenario.id,
        label,
        operations: ops,
      };
      stampAndRecord(transaction);
    }
  }

  hasUnsavedChanges.set(true);
}

/**
 * Add a node to the current scenario
 */
export function addNode(node: ScenarioNode): void {
  currentScenario.update((scenario) => {
    if (!scenario) return scenario;
    return { ...scenario, nodes: [...scenario.nodes, node] };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: NodeAddOperation = {
      id: uuidv4(),
      type: 'node:add',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { node },
      inverse: { nodeId: node.id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Duplicate one Scene as a disconnected, undoable node:add. Content, outputs,
 * node lifecycle rules, style, and mode-specific data are deep-cloned. Every
 * cloned entity id is fresh, and inline choice/input markers are rewritten to
 * those fresh output ids (or stripped to inert label text when dangling).
 */
export function duplicateNode(nodeId: string): ScenarioNode | null {
  const scenario = get(currentScenario);
  const original = scenario?.nodes.find((node) => node.id === nodeId);
  if (!original) return null;

  const data = structuredClone(original.data);
  const outputIds = new Map<string, string>();
  data.outputs = getNodeOutputs(original).map((output) => {
    const id = uuidv4();
    // Preserve the runtime's first-match-wins rule even if imported data carried
    // duplicate output ids: a marker must resolve to the same logical output.
    if (!outputIds.has(output.id)) outputIds.set(output.id, id);
    return { ...structuredClone(output), id };
  });
  delete data.choices;
  data.content = remapPlacedMarkerIds(data.content ?? '', outputIds);
  data.title = `${data.title || 'Node'} (copy)`;

  for (const rules of [data.logic?.enter, data.logic?.exit]) {
    for (const rule of rules ?? []) {
      rule.id = uuidv4();
      for (const branch of rule.branches ?? []) branch.id = uuidv4();
    }
  }

  const copy: ScenarioNode = {
    ...structuredClone(original),
    id: uuidv4(),
    type: original.type === 'start' ? 'node' : original.type,
    position: { x: original.position.x + 50, y: original.position.y + 50 },
    data,
  };
  addNode(copy);
  return copy;
}

/**
 * Remove a node from the current scenario
 */
export function removeNode(nodeId: string): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  // Don't remove if it's the only node
  if (scenario.nodes.length <= 1) return;

  const nodeIndex = scenario.nodes.findIndex((n) => n.id === nodeId);
  const node = scenario.nodes[nodeIndex];
  if (!node) return;

  // Capture connected edges + their absolute positions before removal. Routing
  // priority IS edge array order (selectAutoEdge first-match), and these edges
  // can originate from many source nodes (any edge that targeted this node), so
  // undo must splice each back at its exact index — not append.
  const connectedEdges: ScenarioEdge[] = [];
  const connectedEdgeIndices: number[] = [];
  scenario.edges.forEach((e, i) => {
    if (e.source === nodeId || e.target === nodeId) {
      connectedEdges.push(e);
      connectedEdgeIndices.push(i);
    }
  });
  const previousStartNodeId = scenario.startNodeId;

  currentScenario.update((s) => {
    if (!s) return s;

    // Remove node and any connected edges
    const updatedScenario = {
      ...s,
      nodes: s.nodes.filter((n) => n.id !== nodeId),
      edges: s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    };

    // Update startNodeId if we removed the start node
    if (s.startNodeId === nodeId) {
      const startNode = updatedScenario.nodes.find((n) => n.type === 'start');
      updatedScenario.startNodeId = startNode?.id || updatedScenario.nodes[0]?.id;
    }

    return updatedScenario;
  });

  // Record operation for undo/redo (stores node + edges for restoration)
  if (shouldRecordOperation()) {
    const op: NodeRemoveOperation = {
      id: uuidv4(),
      type: 'node:remove',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { nodeId },
      inverse: { node, nodeIndex, connectedEdges, connectedEdgeIndices, previousStartNodeId },
    };
    stampAndRecord(op);
  }

  // Clear selection if deleted node was selected
  if (get(selectedNodeId) === nodeId) {
    selectedNodeId.set(null);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Add an edge to the current scenario
 * If the sourceHandle already has a connection, it will be replaced (one output -> one target)
 */
export function addEdge(edge: ScenarioEdge): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  // Find any existing edge from the same sourceHandle (will be replaced). Capture
  // its absolute index so undo can splice it back at its original routing position.
  const replacedIndex = scenario.edges.findIndex(
    (e) => e.source === edge.source && e.sourceHandle === edge.sourceHandle
  );
  const replacedEdge = replacedIndex === -1 ? undefined : scenario.edges[replacedIndex];

  // Prevent duplicate edges (same source + target + handle)
  const exists = scenario.edges.some(
    (e) =>
      e.source === edge.source && e.target === edge.target && e.sourceHandle === edge.sourceHandle
  );
  if (exists) return;

  currentScenario.update((s) => {
    if (!s) return s;

    // Remove any existing edge from the same sourceHandle (one output -> one target)
    const filteredEdges = s.edges.filter(
      (e) => !(e.source === edge.source && e.sourceHandle === edge.sourceHandle)
    );

    return { ...s, edges: [...filteredEdges, edge] };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: EdgeAddOperation = {
      id: uuidv4(),
      type: 'edge:add',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { edge },
      inverse: {
        edgeId: edge.id,
        replacedEdge,
        replacedIndex: replacedIndex === -1 ? undefined : replacedIndex,
      },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Update an EXISTING edge in place (guard / effects / label / style edits).
 *
 * This is the ONLY correct persist path for edge-level logic editing:
 * `addEdge` dedups on source+target+sourceHandle, so calling it with an
 * existing edge plus new `data` is a silent no-op (the historical data-loss
 * bug in the IF/DO editors). Undo-able via the edge:update operation.
 */
export function updateEdge(edgeId: string, updates: Partial<Omit<ScenarioEdge, 'id'>>): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  const edge = scenario.edges.find((e) => e.id === edgeId);
  if (!edge) return;

  // Capture previous state of the touched keys for undo
  const previousState: Partial<Omit<ScenarioEdge, 'id'>> = {};
  for (const key of Object.keys(updates) as (keyof Omit<ScenarioEdge, 'id'>)[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(edge[key]);
  }

  currentScenario.update((s) => {
    if (!s) return s;

    const edgeIndex = s.edges.findIndex((e) => e.id === edgeId);
    if (edgeIndex === -1) return s;

    const updatedEdges = [...s.edges];
    updatedEdges[edgeIndex] = { ...updatedEdges[edgeIndex], ...updates, id: edgeId };

    return { ...s, edges: updatedEdges };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: EdgeUpdateOperation = {
      id: uuidv4(),
      type: 'edge:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { edgeId, updates },
      inverse: { edgeId, previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Remove an edge from the current scenario
 */
export function removeEdge(edgeId: string): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  // Capture the edge + its absolute position before removal. Routing priority is
  // edge array order (selectAutoEdge first-match), so undo splices it back here.
  const index = scenario.edges.findIndex((e) => e.id === edgeId);
  const edge = scenario.edges[index];
  if (!edge) return;

  currentScenario.update((s) => {
    if (!s) return s;
    return { ...s, edges: s.edges.filter((e) => e.id !== edgeId) };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: EdgeRemoveOperation = {
      id: uuidv4(),
      type: 'edge:remove',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { edgeId },
      inverse: { edge, index },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Update meta information
 */
export function updateMeta(updates: Partial<Scenario['meta']>): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  // Capture previous state for undo
  const previousState: Partial<Scenario['meta']> = {};
  for (const key of Object.keys(updates) as (keyof Scenario['meta'])[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(scenario.meta[key]);
  }

  currentScenario.update((s) => {
    if (!s) return s;
    return { ...s, meta: { ...s.meta, ...updates } };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: MetaUpdateOperation = {
      id: uuidv4(),
      type: 'meta:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { updates },
      inverse: { previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Update scenario-level settings (shallow merge). Slice-1 scope for the theme
 * picker: marks the scenario dirty but is NOT yet undo-tracked — there is no
 * `settings:update` operation. Wiring settings into the undo log is a logged
 * follow-up; theme is low-stakes and the picker reflects the live store value.
 */
export function updateSettings(updates: Partial<ScenarioSettings>): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  currentScenario.update((s) => {
    if (!s) return s;
    return { ...s, settings: { ...s.settings, ...updates } };
  });

  hasUnsavedChanges.set(true);
}

/**
 * Make a node the scenario's entry point (sets startNodeId).
 * Undo-able via the scenario:setStart operation.
 */
export function setStartNode(nodeId: string): void {
  const scenario = get(currentScenario);
  if (!scenario) return;
  if (!scenario.nodes.some((n) => n.id === nodeId)) return;
  if (scenario.startNodeId === nodeId) return;

  const previousStartNodeId = scenario.startNodeId;

  currentScenario.update((s) => {
    if (!s) return s;
    return { ...s, startNodeId: nodeId };
  });

  if (shouldRecordOperation()) {
    const op: ScenarioSetStartOperation = {
      id: uuidv4(),
      type: 'scenario:setStart',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { startNodeId: nodeId },
      inverse: { previousStartNodeId },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

// ============================================
// Output management
// ============================================

/**
 * Add an output to a node
 */
export function addOutput(nodeId: string, output?: Partial<Output>): Output {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  const currentOutputs = node?.data.outputs || [];

  const newOutput: Output = {
    id: uuidv4(),
    type: 'button',
    label: output?.label || 'New Choice',
    order: currentOutputs.length,
    ...output,
  };

  currentScenario.update((s) => {
    if (!s) return s;

    const nodeIndex = s.nodes.findIndex((n) => n.id === nodeId);
    if (nodeIndex === -1) return s;

    const n = s.nodes[nodeIndex];
    const outputs = n.data.outputs || [];

    const updatedNodes = [...s.nodes];
    updatedNodes[nodeIndex] = {
      ...n,
      data: {
        ...n.data,
        outputs: [...outputs, newOutput],
      },
    };

    return { ...s, nodes: updatedNodes };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: OutputAddOperation = {
      id: uuidv4(),
      type: 'output:add',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { nodeId, output: newOutput },
      inverse: { nodeId, outputId: newOutput.id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return newOutput;
}

/**
 * Add a routing choice AND place its `[label](choice:id)` marker in the Scene
 * content as ONE undoable step (the box + its placement, together — dd-2026-07-09
 * core-model fix). Mints the output like `addOutput`, then folds the output:add
 * and the content node:update into a single TransactionOperation (moveNodes /
 * adoptFindings precedent) so a lone Ctrl+Z reverses BOTH.
 *
 * `placement.content` is the LIVE editor doc (may be ahead of the debounced
 * store commit) — it is the base the marker is spliced into, and the node:update
 * inverse restores exactly it. `placement.at` is the caret when the editor is
 * focused, else null → the marker appends on a new line at the END (never the
 * doc-start the old stale-caret insert produced).
 *
 * FAIL-CLOSED: with no live scenario/node the output shape is still returned but
 * nothing is recorded (no home to write into).
 */
export function addPlacedChoice(
  nodeId: string,
  output: Partial<Output> | undefined,
  placement: { content: string; at: number | null },
  label = 'Add path'
): Output {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  const currentOutputs = node?.data.outputs || [];

  const newOutput: Output = {
    id: uuidv4(),
    type: 'button',
    label: output?.label || 'New Choice',
    order: currentOutputs.length,
    ...output,
  };

  if (!scenario || !node) return newOutput; // fail-closed: no home to place into

  const marker = buildChoiceMarker(newOutput.id, newOutput.label);
  const newContent = insertMarkerAt(placement.content, marker, placement.at);

  const ops: Operation[] = [
    {
      id: uuidv4(),
      type: 'output:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, output: newOutput },
      inverse: { nodeId, outputId: newOutput.id },
    } as OutputAddOperation,
    {
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, updates: { data: { content: newContent } } },
      inverse: { nodeId, previousState: { data: { content: placement.content } } },
    } as NodeUpdateOperation,
  ];

  // Fold the child ops to the final state so the recorded transaction reproduces
  // it exactly on redo (adoptFindings pattern — no live/op-log divergence).
  let next = scenario;
  for (const op of ops) next = applyOperation(next, op);
  currentScenario.set(next);

  if (shouldRecordOperation()) {
    const transaction: TransactionOperation = {
      id: uuidv4(),
      type: 'transaction',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      label,
      operations: ops,
    };
    stampAndRecord(transaction);
  }

  hasUnsavedChanges.set(true);
  return newOutput;
}

/**
 * Place an EXISTING output's `[label](choice:id)` marker into the Scene content
 * as ONE undoable node:update (no output:add — the box already exists). The
 * shared placement route for the Paths-lens per-box "Place" control and the
 * MarkupToolbar "Place choice" menu, so there is ONE insertion path, not two.
 * Same caret-vs-append rules as `addPlacedChoice`; the inverse restores the
 * pre-insert live content.
 */
export function placeChoiceMarker(
  nodeId: string,
  outputId: string,
  label: string | undefined,
  placement: { content: string; at: number | null }
): void {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  if (!scenario || !node) return; // fail-closed

  const marker = buildChoiceMarker(outputId, label);
  const newContent = insertMarkerAt(placement.content, marker, placement.at);

  const op: NodeUpdateOperation = {
    id: uuidv4(),
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { nodeId, updates: { data: { content: newContent } } },
    inverse: { nodeId, previousState: { data: { content: placement.content } } },
  };

  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
}

/**
 * Place an EXISTING input output's `[label](input:id)` marker into the Scene
 * content as ONE undoable node:update — the exact sibling of `placeChoiceMarker`
 * (the `input:` sink). Routing an input placement through the store (rather than
 * a debounced editor insert) makes it atomic + undoable AND lets the surface fire
 * the same place-feedback (editor flash / honest-preview fallback) the moment the
 * content commits. Same caret-vs-append rules; the inverse restores pre-insert
 * content.
 */
export function placeInputMarker(
  nodeId: string,
  outputId: string,
  label: string | undefined,
  placement: { content: string; at: number | null }
): void {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  if (!scenario || !node) return; // fail-closed

  const marker = buildInputMarker(outputId, label);
  const newContent = insertMarkerAt(placement.content, marker, placement.at);

  const op: NodeUpdateOperation = {
    id: uuidv4(),
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { nodeId, updates: { data: { content: newContent } } },
    inverse: { nodeId, previousState: { data: { content: placement.content } } },
  };

  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
}

/**
 * Add a CAPTURE (player-input) AND place its `[label](input:id)` marker in the
 * Scene content as ONE undoable step — the capture sibling of `addPlacedChoice`
 * (SLICE-3, the capture split). Mints the input Output + its capture-onExit
 * wiring (via `addInput`, the same lockstep the runtime replays), then folds the
 * output:add and a single content+logic node:update into one TransactionOperation
 * so a lone Ctrl+Z reverses BOTH the box and its placement.
 *
 * Same caret-vs-append placement rules as `addPlacedChoice`; the node:update
 * inverse restores the pre-place content AND the pre-wire logic together.
 *
 * FAIL-CLOSED: with no live scenario/node the output shape is still returned but
 * nothing is recorded (no home to write into).
 */
export function addPlacedInput(
  nodeId: string,
  placement: { content: string; at: number | null },
  label = 'Add capture',
  seed?: InputSeed
): Output {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  const currentOutputs = node?.data.outputs ?? [];
  const currentOnExit = node?.data.logic?.onExit ?? [];

  // addInput mints the input Output AND the matching capture Action in lockstep.
  // An optional `seed` mints a non-text capture (the "Multiple choice" one-click
  // seeds an enum with starter options) — still one output:add + one node:update.
  const edit = addInput(currentOutputs, currentOnExit, seed);
  const newOutput = edit.outputs[edit.outputs.length - 1];

  if (!scenario || !node) return newOutput; // fail-closed: no home to place into

  const marker = buildInputMarker(newOutput.id, newOutput.label);
  const newContent = insertMarkerAt(placement.content, marker, placement.at);
  const prevLogic = node.data.logic;

  const ops: Operation[] = [
    {
      id: uuidv4(),
      type: 'output:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, output: newOutput },
      inverse: { nodeId, outputId: newOutput.id },
    } as OutputAddOperation,
    {
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: {
        nodeId,
        updates: {
          data: { content: newContent, logic: { ...(prevLogic ?? {}), onExit: edit.onExit } },
        },
      },
      inverse: {
        nodeId,
        previousState: {
          data: {
            content: placement.content,
            logic: prevLogic ? structuredClone(prevLogic) : undefined,
          },
        },
      },
    } as NodeUpdateOperation,
  ];

  // Fold the child ops to the final state so the recorded transaction reproduces
  // it exactly on redo (addPlacedChoice / adoptFindings pattern).
  let next = scenario;
  for (const op of ops) next = applyOperation(next, op);
  currentScenario.set(next);

  if (shouldRecordOperation()) {
    const transaction: TransactionOperation = {
      id: uuidv4(),
      type: 'transaction',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      label,
      operations: ops,
    };
    stampAndRecord(transaction);
  }

  hasUnsavedChanges.set(true);
  return newOutput;
}

/**
 * Paste-adoption (dd-2026-07-09 §2/§4) — create the trusted-side homes for
 * referenced-but-missing entities the reconciler found, so the live resolvers
 * stop reporting them dangling. Markup is NEVER rewritten (source is truth); we
 * only create entities:
 *   • dangling choice → the Output ONLY (id + label from the marker; type
 *     `button`). NO edge — routing/guard live only on the edge (graph-as-truth);
 *     the output lands in the honest "unconnected choice" state, author draws the
 *     edge on the canvas / Paths lens / Goes-to row.
 *   • dangling input → an input Output honoring the marker id + its capture
 *     wiring into a freshly-minted `inputN` var (owner-resolved Q1: auto-mint,
 *     zero friction; rename later).
 *   • undeclared var → declare it with the reconciler's inferred type + zero
 *     initial (owner-resolved Q3: default string silently, boolean/number where
 *     usage is clear).
 *
 * EXPLICIT, never silent (§3): only ever called from the adoption panel gesture.
 * FAIL-CLOSED: an id/name that already exists is skipped (idempotent — a per-item
 * accept after Accept-all can't double-create). ALL accepted adoptions land as
 * ONE undoable unit — a TransactionOperation (moveNodes precedent) so a single
 * Ctrl+Z reverses the whole adoption; a lone finding records as its bare op.
 */
export function adoptFindings(
  nodeId: string,
  sel: { choices?: DanglingChoice[]; inputs?: DanglingInput[]; vars?: UndeclaredVar[] },
  label = 'Adopt references'
): void {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((n) => n.id === nodeId);
  if (!scenario || !node) return;

  const choices = sel.choices ?? [];
  const inputs = sel.inputs ?? [];
  const vars = sel.vars ?? [];

  const ops: Operation[] = [];
  let accOutputs: Output[] = [...(node.data.outputs ?? [])];
  let onExit = [...(node.data.logic?.onExit ?? [])];
  let onExitTouched = false;
  const varTaken = (id: string): boolean =>
    (scenario.variables ?? []).some((x) => x.id === id) ||
    (scenario.computed ?? []).some((c) => c.id === id) ||
    ops.some((o) => o.type === 'variable:add' && o.payload.variable.id === id);

  // Dangling choices → the Output only (no edge).
  for (const c of choices) {
    if (accOutputs.some((o) => o.id === c.id)) continue; // already exists → skip
    const output: Output = {
      id: c.id,
      type: 'button',
      label: c.label || 'New Choice',
      order: accOutputs.length,
    };
    accOutputs = [...accOutputs, output];
    ops.push({
      id: uuidv4(),
      type: 'output:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, output },
      inverse: { nodeId, outputId: output.id },
    });
  }

  // Dangling inputs → input Output + capture wiring (auto-minted var).
  for (const inp of inputs) {
    if (accOutputs.some((o) => o.id === inp.id)) continue;
    const varName = uniqueInputVar(accOutputs);
    const edit = adoptInput(accOutputs, onExit, { id: inp.id, label: inp.label, var: varName });
    const output = edit.outputs[edit.outputs.length - 1];
    accOutputs = edit.outputs;
    onExit = edit.onExit;
    onExitTouched = true;
    ops.push({
      id: uuidv4(),
      type: 'output:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, output },
      inverse: { nodeId, outputId: output.id },
    });
  }

  // Undeclared vars → declare with the inferred type + zero initial.
  for (const v of vars) {
    if (varTaken(v.name)) continue;
    const variable: ScenarioVariable = {
      id: v.name,
      label: v.name,
      type: v.type,
      initial: initialForType(v.type) as LogicNode,
    };
    ops.push({
      id: uuidv4(),
      type: 'variable:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { variable },
      inverse: { variableId: variable.id },
    });
  }

  // The capture wiring — ONE node:update folding every adopted input's capture
  // into the Scene's onExit (the record-once log path the runtime replays).
  if (onExitTouched) {
    const prevLogic = node.data.logic;
    ops.push({
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { nodeId, updates: { data: { logic: { ...(prevLogic ?? {}), onExit } } } },
      inverse: {
        nodeId,
        previousState: { data: { logic: prevLogic ? structuredClone(prevLogic) : undefined } },
      },
    });
  }

  if (ops.length === 0) return; // nothing new to create (all already existed)

  // Fold the child ops to the final state so the recorded ops reproduce it
  // exactly on redo (no divergence between the live mutation and the op-log).
  let next = scenario;
  for (const op of ops) next = applyOperation(next, op);
  currentScenario.set(next);

  if (shouldRecordOperation()) {
    if (ops.length === 1) {
      stampAndRecord(ops[0]);
    } else {
      const transaction: TransactionOperation = {
        id: uuidv4(),
        type: 'transaction',
        timestamp: Date.now(),
        scenarioId: scenario.id,
        label,
        operations: ops,
      };
      stampAndRecord(transaction);
    }
  }

  hasUnsavedChanges.set(true);
}

/**
 * Update an output on a node
 */
export function updateOutput(nodeId: string, outputId: string, updates: Partial<Output>): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  const node = scenario.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  const output = (node.data.outputs || []).find((o) => o.id === outputId);
  if (!output) return;

  // Capture previous state for undo
  const previousState: Partial<Output> = {};
  for (const key of Object.keys(updates) as (keyof Output)[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(output[key]);
  }

  const outputOp: OutputUpdateOperation = {
    id: uuidv4(),
    type: 'output:update',
    timestamp: Date.now(),
    scenarioId: getScenarioId(),
    payload: { nodeId, outputId, updates },
    inverse: { nodeId, outputId, previousState },
  };

  // Label MIRRORING (direction A): a rename here rewrites the output's placed
  // marker label(s) in the SAME node's content, folded into ONE transaction so a
  // lone Ctrl+Z reverses the label AND its mirrored markers together (one user
  // action = one undo step). No marker for this id → rewriteMarkerLabels is a
  // no-op → the byte-identical single-op path below runs (no content churn).
  const oldContent = node.data.content ?? '';
  const newContent =
    updates.label !== undefined
      ? rewriteMarkerLabels(oldContent, outputId, updates.label)
      : oldContent;

  if (newContent !== oldContent) {
    const contentOp: NodeUpdateOperation = {
      id: uuidv4(),
      type: 'node:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { nodeId, updates: { data: { content: newContent } } },
      inverse: { nodeId, previousState: { data: { content: oldContent } } },
    };
    const ops: Operation[] = [outputOp, contentOp];
    let next = scenario;
    for (const op of ops) next = applyOperation(next, op);
    currentScenario.set(next);
    if (shouldRecordOperation()) {
      const transaction: TransactionOperation = {
        id: uuidv4(),
        type: 'transaction',
        timestamp: Date.now(),
        scenarioId: scenario.id,
        label: 'Rename path',
        operations: ops,
      };
      stampAndRecord(transaction);
    }
    hasUnsavedChanges.set(true);
    return;
  }

  currentScenario.update((s) => {
    if (!s) return s;

    const nodeIndex = s.nodes.findIndex((n) => n.id === nodeId);
    if (nodeIndex === -1) return s;

    const n = s.nodes[nodeIndex];
    const outputs = n.data.outputs || [];
    const outputIndex = outputs.findIndex((o) => o.id === outputId);
    if (outputIndex === -1) return s;

    const updatedOutputs = [...outputs];
    updatedOutputs[outputIndex] = { ...updatedOutputs[outputIndex], ...updates };

    const updatedNodes = [...s.nodes];
    updatedNodes[nodeIndex] = {
      ...n,
      data: {
        ...n.data,
        outputs: updatedOutputs,
      },
    };

    return { ...s, nodes: updatedNodes };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    stampAndRecord(outputOp);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Remove an output from a node
 */
export function removeOutput(nodeId: string, outputId: string): void {
  const scenario = get(currentScenario);
  if (!scenario) return;

  const node = scenario.nodes.find((n) => n.id === nodeId);
  if (!node) return;

  const index = (node.data.outputs || []).findIndex((o) => o.id === outputId);
  const output = (node.data.outputs || [])[index];
  if (!output) return;

  // Capture edges that will be removed
  const removedEdges = scenario.edges.filter(
    (e) => e.source === nodeId && e.sourceHandle === outputId
  );

  currentScenario.update((s) => {
    if (!s) return s;

    const nodeIndex = s.nodes.findIndex((n) => n.id === nodeId);
    if (nodeIndex === -1) return s;

    const n = s.nodes[nodeIndex];
    const outputs = (n.data.outputs || []).filter((o) => o.id !== outputId);

    // Reorder remaining outputs
    const reorderedOutputs = outputs.map((o, i) => ({ ...o, order: i }));

    const updatedNodes = [...s.nodes];
    updatedNodes[nodeIndex] = {
      ...n,
      data: {
        ...n.data,
        outputs: reorderedOutputs,
      },
    };

    // Also remove any edges that used this output
    const updatedEdges = s.edges.filter(
      (e) => !(e.source === nodeId && e.sourceHandle === outputId)
    );

    return { ...s, nodes: updatedNodes, edges: updatedEdges };
  });

  // Record operation for undo/redo
  if (shouldRecordOperation()) {
    const op: OutputRemoveOperation = {
      id: uuidv4(),
      type: 'output:remove',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { nodeId, outputId },
      inverse: { nodeId, output, index, removedEdges },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

// ============================================
// Connection helpers
// ============================================

/**
 * Connect an output to a target node
 */
export function connectOutput(
  sourceNodeId: string,
  outputId: string,
  targetNodeId: string
): ScenarioEdge | null {
  const scenario = get(currentScenario);
  if (!scenario) return null;

  // Check if edge already exists
  if (getChoice(scenario, sourceNodeId, outputId).edge) return null;

  const edge: ScenarioEdge = {
    id: uuidv4(),
    source: sourceNodeId,
    target: targetNodeId,
    sourceHandle: outputId,
  };

  addEdge(edge);
  return edge;
}

/**
 * Get the target node for an output
 */
export function getOutputTarget(nodeId: string, outputId: string): ScenarioNode | null {
  const scenario = get(currentScenario);
  if (!scenario) return null;

  const edge = getChoice(scenario, nodeId, outputId).edge;
  if (!edge) return null;

  return scenario.nodes.find((n) => n.id === edge.target) ?? null;
}

/**
 * Get all nodes that connect to a target node
 */
export function getIncomingNodes(targetNodeId: string): ScenarioNode[] {
  const scenario = get(currentScenario);
  if (!scenario) return [];

  const incomingEdges = scenario.edges.filter((e) => e.target === targetNodeId);
  return incomingEdges
    .map((e) => scenario.nodes.find((n) => n.id === e.source))
    .filter((n): n is ScenarioNode => n !== undefined);
}

// ============================================
// Reusable ending statuses (scenario.statuses[])
// ============================================

/** Add one validated scenario-level status definition. Undo-safe and sync-ready. */
export function addEndingStatus(input: Omit<EndingStatus, 'id'>): EndingStatus | null {
  const scenario = get(currentScenario);
  if (!scenario || (scenario.statuses?.length ?? 0) >= MAX_ENDING_STATUSES) return null;

  let id = uuidv4();
  while ((scenario.statuses ?? []).some((status) => status.id === id)) id = uuidv4();
  const status = normalizeEndingStatus({ id, ...input });
  if (!status) return null;

  const previousStatusesAbsent = scenario.statuses === undefined;
  currentScenario.update((s) => (s ? { ...s, statuses: [...(s.statuses ?? []), status] } : s));

  if (shouldRecordOperation()) {
    const op: EndingStatusAddOperation = {
      id: uuidv4(),
      type: 'status:add',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { status },
      inverse: { statusId: status.id, previousStatusesAbsent },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return status;
}

/** Update name, semantic meaning, or colour without ever permitting an id rename. */
export function updateEndingStatus(id: string, updates: EndingStatusPatch): boolean {
  const scenario = get(currentScenario);
  const existing = scenario?.statuses?.find((status) => status.id === id);
  if (!scenario || !existing) return false;

  const next = applyEndingStatusPatch(existing, updates);
  if (!next) return false;

  const payloadUpdates: EndingStatusOperationPatch = {};
  const previousState: EndingStatusOperationPatch = {};
  for (const key of Object.keys(updates) as (keyof EndingStatusPatch)[]) {
    if (key === 'colour') {
      payloadUpdates.colour = next.colour ?? null;
      previousState.colour = existing.colour ?? null;
    } else if (key === 'name') {
      payloadUpdates.name = next.name;
      previousState.name = existing.name;
    } else if (key === 'semanticType') {
      payloadUpdates.semanticType = next.semanticType;
      previousState.semanticType = existing.semanticType;
    }
  }

  const changed = Object.keys(payloadUpdates).some((key) => {
    const k = key as keyof EndingStatusOperationPatch;
    return payloadUpdates[k] !== previousState[k];
  });
  if (!changed) return true;

  currentScenario.update((s) => {
    if (!s) return s;
    const statuses = s.statuses ?? [];
    const index = statuses.findIndex((status) => status.id === id);
    if (index === -1) return s;
    const updated = [...statuses];
    updated[index] = next;
    return { ...s, statuses: updated };
  });

  if (shouldRecordOperation()) {
    const op: EndingStatusUpdateOperation = {
      id: uuidv4(),
      type: 'status:update',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { statusId: id, updates: payloadUpdates },
      inverse: { statusId: id, previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return true;
}

/** Remove a reusable definition. Existing statusId references fail closed to outcome.type. */
export function removeEndingStatus(id: string): boolean {
  const scenario = get(currentScenario);
  const statuses = scenario?.statuses ?? [];
  const index = statuses.findIndex((status) => status.id === id);
  if (!scenario || index === -1) return false;
  const status = statuses[index];

  currentScenario.update((s) =>
    s ? { ...s, statuses: (s.statuses ?? []).filter((candidate) => candidate.id !== id) } : s
  );

  if (shouldRecordOperation()) {
    const op: EndingStatusRemoveOperation = {
      id: uuidv4(),
      type: 'status:remove',
      timestamp: Date.now(),
      scenarioId: scenario.id,
      payload: { statusId: id },
      inverse: { status, index },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return true;
}

// ============================================
// Per-Mode Player presentation
// ============================================

/** The authored aspect object a patch of this mode addresses. */
function authoredAspect(
  current: ReturnType<typeof normalizePresentationByMode>,
  mode: PresentationPatchMode
): Record<string, unknown> | undefined {
  return current?.[mode] as Record<string, unknown> | undefined;
}

function presentationPatchProblem(patch: PresentationOperationPatch): string | null {
  if (patch.mode === 'decision') return decisionPresentationPatchProblem(patch.updates);
  if (patch.mode === 'reading') return readingPresentationPatchProblem(patch.updates);
  if (patch.mode === 'media') return mediaPresentationPatchProblem(patch.updates);
  return 'unknown presentation mode';
}

/**
 * The patch that puts the touched fields back. Null is the inverse of a field
 * that was previously unset, which is how a reset returns a control to the next
 * source in the cascade.
 */
function inversePresentationPatch(
  current: ReturnType<typeof normalizePresentationByMode>,
  patch: PresentationOperationPatch
): PresentationOperationPatch {
  const aspect = authoredAspect(current, patch.mode);
  const previous: Record<string, unknown> = {};
  for (const key of Object.keys(patch.updates)) {
    previous[key] = aspect?.[key] ?? null;
  }
  return { mode: patch.mode, updates: previous } as PresentationOperationPatch;
}

function presentationPatchChanges(
  current: ReturnType<typeof normalizePresentationByMode>,
  patch: PresentationOperationPatch
): boolean {
  const aspect = authoredAspect(current, patch.mode);
  const updates = patch.updates as Record<string, unknown>;
  return Object.keys(updates).some((key) => (aspect?.[key] ?? null) !== (updates[key] ?? null));
}

export function updateScenarioPresentation(
  mode: PresentationPatchMode,
  updates: DecisionPresentationOperationPatch | Record<string, unknown>
): boolean {
  const scenario = get(currentScenario);
  const patch = { mode, updates } as PresentationOperationPatch;
  if (!scenario || presentationPatchProblem(patch) !== null) return false;

  const current = normalizePresentationByMode(scenario.settings?.presentation);
  if (!presentationPatchChanges(current, patch)) return true;
  const op: PresentationUpdateOperation = {
    id: uuidv4(),
    type: 'presentation:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: patch,
    inverse: {
      patch: inversePresentationPatch(current, patch),
      previousSettingsAbsent: scenario.settings === undefined,
      previousPresentationAbsent: scenario.settings?.presentation === undefined,
    },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return true;
}

export function updateScenePresentation(
  nodeId: string,
  mode: PresentationPatchMode,
  updates: DecisionPresentationOperationPatch | Record<string, unknown>
): boolean {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((candidate) => candidate.id === nodeId);
  const patch = { mode, updates } as PresentationOperationPatch;
  if (!scenario || !node || presentationPatchProblem(patch) !== null) return false;

  const current = normalizePresentationByMode(node.data.presentation);
  if (!presentationPatchChanges(current, patch)) return true;
  const inversePatch = inversePresentationPatch(current, patch);
  const op: NodeUpdateOperation = {
    id: uuidv4(),
    type: 'node:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { nodeId, updates: { data: { presentation: patch } } },
    inverse: { nodeId, previousState: { data: { presentation: inversePatch } } },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return true;
}

/**
 * Stamp a preset's concrete values onto the Scenario defaults.
 *
 * It is three ordinary field patches — the same operation kind, validation and
 * executor path a hand-set control uses — wrapped in ONE transaction so the
 * author undoes "apply Reading" in a single step rather than three. No preset
 * identifier is written anywhere: once stamped, the result is indistinguishable
 * from having set each control by hand, which is what keeps a later product
 * change from silently restyling an already shipped scenario.
 *
 * Returns false when nothing was applied (no scenario, or a nested transaction
 * is already open and this one must not interleave with it).
 */
export function applyScenarioPresentationPreset(preset: PresentationPreset): boolean {
  const scenario = get(currentScenario);
  if (!scenario) return false;

  const patches = presentationPresetPatches(preset);
  const grouped = shouldRecordOperation() && !isTransactionActive();
  if (grouped) startTransaction(`Apply ${preset.label} presentation preset`);
  try {
    for (const patch of patches) {
      updateScenarioPresentation(patch.mode, patch.updates as Record<string, unknown>);
    }
  } finally {
    if (grouped) commitTransaction();
  }
  return true;
}

// ============================================
// Presenter facilitation support
// ============================================

export function updateFacilitation(updates: FacilitationOperationPatch): boolean {
  const scenario = get(currentScenario);
  if (!scenario || !Object.prototype.hasOwnProperty.call(updates, 'runtimeSharingDefault')) {
    return false;
  }
  const next = updates.runtimeSharingDefault;
  if (next !== null && next !== undefined && !isFacilitationRuntimeSharingDefault(next)) {
    return false;
  }

  const previous = scenario.facilitation?.runtimeSharingDefault ?? null;
  const normalized = next ?? null;
  if (previous === normalized) return true;

  const op: FacilitationUpdateOperation = {
    id: uuidv4(),
    type: 'facilitation:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { updates: { runtimeSharingDefault: normalized } },
    inverse: {
      previousState: { runtimeSharingDefault: previous },
      previousFacilitationAbsent: scenario.facilitation === undefined,
    },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return true;
}

export function addFacilitationDocument(
  input: Omit<FacilitationSupportDocument, 'id'>
): FacilitationSupportDocument | null {
  const scenario = get(currentScenario);
  const documents = scenario?.facilitation?.supportDocuments ?? [];
  if (!scenario || documents.length >= FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT) return null;

  let id = uuidv4();
  while (documents.some((document) => document.id === id)) id = uuidv4();
  const document: FacilitationSupportDocument = { id, ...input };
  if (facilitationSupportDocumentProblem(document) !== null) return null;
  if (
    facilitationSupportDocumentAggregateLength([...documents, document]) >
    FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH
  ) {
    return null;
  }

  const op: FacilitationDocumentAddOperation = {
    id: uuidv4(),
    type: 'facilitation-document:add',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { document },
    inverse: {
      documentId: document.id,
      previousFacilitationAbsent: scenario.facilitation === undefined,
      previousSupportDocumentsAbsent: scenario.facilitation?.supportDocuments === undefined,
    },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return document;
}

export function updateFacilitationDocument(
  id: string,
  updates: FacilitationSupportDocumentOperationPatch
): boolean {
  const scenario = get(currentScenario);
  const documents = scenario?.facilitation?.supportDocuments;
  const index = documents?.findIndex((document) => document.id === id) ?? -1;
  if (!scenario || !documents || index === -1) return false;
  if (facilitationSupportDocumentPatchProblem(updates) !== null) return false;

  const existing = documents[index];
  const next = { ...existing, ...updates, id };
  if (facilitationSupportDocumentProblem(next) !== null) return false;
  const nextDocuments = [...documents];
  nextDocuments[index] = next;
  if (
    facilitationSupportDocumentAggregateLength(nextDocuments) >
    FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH
  ) {
    return false;
  }

  const previousState: FacilitationSupportDocumentOperationPatch = {};
  for (const key of Object.keys(updates) as (keyof FacilitationSupportDocumentOperationPatch)[]) {
    previousState[key] = existing[key];
  }
  const changed = Object.keys(updates).some(
    (key) =>
      updates[key as keyof typeof updates] !== previousState[key as keyof typeof previousState]
  );
  if (!changed) return true;

  const op: FacilitationDocumentUpdateOperation = {
    id: uuidv4(),
    type: 'facilitation-document:update',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { documentId: id, updates },
    inverse: { documentId: id, previousState },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return true;
}

export function removeFacilitationDocument(id: string): boolean {
  const scenario = get(currentScenario);
  const documents = scenario?.facilitation?.supportDocuments ?? [];
  const index = documents.findIndex((document) => document.id === id);
  if (!scenario || index === -1) return false;

  const op: FacilitationDocumentRemoveOperation = {
    id: uuidv4(),
    type: 'facilitation-document:remove',
    timestamp: Date.now(),
    scenarioId: scenario.id,
    payload: { documentId: id },
    inverse: { document: documents[index], index },
  };
  currentScenario.set(applyOperation(scenario, op));
  if (shouldRecordOperation()) stampAndRecord(op);
  hasUnsavedChanges.set(true);
  return true;
}

// ============================================
// Scenario variables (global state declarations)
// ============================================
// Variable CRUD is fully op-logged (variable:add/update/remove/rename), so
// every edit undoes like node/edge/output/computed edits do. RENAME is special:
// it rewrites references scenario-wide (markup + logic ASTs) as ONE operation.

/** Add a scenario variable; auto-generates a unique identifier if none given. Undo-safe. */
export function addVariable(v?: Partial<ScenarioVariable>): ScenarioVariable {
  const scenario = get(currentScenario);
  const existing = scenario?.variables ?? [];
  // Uniqueness across the flat runtime namespace — a computed value with the
  // same id would shadow the variable (buildContext layers computed after).
  const taken = (candidate: string) =>
    existing.some((x) => x.id === candidate) ||
    (scenario?.computed ?? []).some((c) => c.id === candidate);

  let n = existing.length + 1;
  let id = v?.id ?? `var${n}`;
  while (taken(id)) {
    n += 1;
    id = `var${n}`;
  }

  const variable: ScenarioVariable = {
    type: 'number',
    initial: 0,
    ...v,
    id,
    label: v?.label ?? id,
  };

  currentScenario.update((s) => (s ? { ...s, variables: [...(s.variables ?? []), variable] } : s));

  if (shouldRecordOperation()) {
    const op: VariableAddOperation = {
      id: uuidv4(),
      type: 'variable:add',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { variable },
      inverse: { variableId: id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return variable;
}

/** Update a scenario variable's label/type/initial/… (never its id — see renameVariable). */
export function updateVariable(id: string, updates: Partial<Omit<ScenarioVariable, 'id'>>): void {
  const scenario = get(currentScenario);
  const existing = (scenario?.variables ?? []).find((v) => v.id === id);
  if (!existing) return;

  // Capture previous state of the touched keys for undo
  const previousState: Partial<Omit<ScenarioVariable, 'id'>> = {};
  for (const key of Object.keys(updates) as (keyof Omit<ScenarioVariable, 'id'>)[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(existing[key]);
  }

  currentScenario.update((s) => {
    if (!s) return s;
    const vars = s.variables ?? [];
    const i = vars.findIndex((v) => v.id === id);
    if (i === -1) return s;
    const updated = [...vars];
    updated[i] = { ...updated[i], ...updates, id };
    return { ...s, variables: updated };
  });

  if (shouldRecordOperation()) {
    const op: VariableUpdateOperation = {
      id: uuidv4(),
      type: 'variable:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { variableId: id, updates },
      inverse: { variableId: id, previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Rename a scenario variable AND rewrite every reference to it (markup +
 * logic ASTs) as one undoable operation — same edit-once contract as
 * `renameComputed` (a bare id update would orphan every `{{ score }}` site).
 * Fails closed (returns false) when the new id is invalid or already taken.
 */
export function renameVariable(id: string, nextId: string): boolean {
  const scenario = get(currentScenario);
  if (!scenario || !(scenario.variables ?? []).some((v) => v.id === id)) return false;
  if (nextId === id) return true;
  if (validateStateId(nextId, scenario, id) !== null) return false;

  currentScenario.update((s) => (s ? renameScenarioVariable(s, id, nextId) : s));

  if (shouldRecordOperation()) {
    const op: VariableRenameOperation = {
      id: uuidv4(),
      type: 'variable:rename',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { from: id, to: nextId },
      inverse: { from: nextId, to: id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return true;
}

/** Remove a scenario variable by id (restores at its declared position on undo). */
export function removeVariable(id: string): void {
  const scenario = get(currentScenario);
  const list = scenario?.variables ?? [];
  const index = list.findIndex((v) => v.id === id);
  if (index === -1) return;
  const variable = list[index];

  currentScenario.update((s) =>
    s ? { ...s, variables: (s.variables ?? []).filter((v) => v.id !== id) } : s
  );

  if (shouldRecordOperation()) {
    const op: VariableRemoveOperation = {
      id: uuidv4(),
      type: 'variable:remove',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { variableId: id },
      inverse: { variable, index },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

// ============================================
// Computed values (named logic blocks — scenario.computed[])
// ============================================
// Computed mutations are recorded as operations (same as variables above), so
// add/edit/remove/rename all undo.

/**
 * Add a computed value. Generates a unique, reference-safe id when none (or an
 * invalid/taken one) is given. Undo-safe.
 */
export function addComputed(c?: Partial<ComputedValue>): ComputedValue {
  const scenario = get(currentScenario);
  const ns = {
    variables: scenario?.variables,
    computed: scenario?.computed,
    segments: scenario?.segments,
  };

  let id = c?.id && validateStateId(c.id, ns) === null ? c.id : '';
  if (!id) {
    let n = (scenario?.computed?.length ?? 0) + 1;
    id = `computed${n}`;
    while (validateStateId(id, ns) !== null) {
      n += 1;
      id = `computed${n}`;
    }
  }

  const computed: ComputedValue = {
    type: 'boolean',
    expr: false,
    ...c,
    id,
    label: c?.label ?? id,
  };

  currentScenario.update((s) => (s ? { ...s, computed: [...(s.computed ?? []), computed] } : s));

  if (shouldRecordOperation()) {
    const op: ComputedAddOperation = {
      id: uuidv4(),
      type: 'computed:add',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { computed },
      inverse: { computedId: id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return computed;
}

/** Update a computed value's label/type/expr (never its id — see renameComputed). */
export function updateComputed(id: string, updates: Partial<Omit<ComputedValue, 'id'>>): void {
  const scenario = get(currentScenario);
  const existing = scenario?.computed?.find((c) => c.id === id);
  if (!existing) return;

  // Capture previous state of the touched keys for undo
  const previousState: Partial<Omit<ComputedValue, 'id'>> = {};
  for (const key of Object.keys(updates) as (keyof Omit<ComputedValue, 'id'>)[]) {
    (previousState as Record<string, unknown>)[key] = structuredClone(existing[key]);
  }

  currentScenario.update((s) => {
    if (!s) return s;
    const list = s.computed ?? [];
    const i = list.findIndex((c) => c.id === id);
    if (i === -1) return s;
    const updated = [...list];
    updated[i] = { ...updated[i], ...updates, id };
    return { ...s, computed: updated };
  });

  if (shouldRecordOperation()) {
    const op: ComputedUpdateOperation = {
      id: uuidv4(),
      type: 'computed:update',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { computedId: id, updates },
      inverse: { computedId: id, previousState },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/** Remove a computed value by id (restores at its declared position on undo). */
export function removeComputed(id: string): void {
  const scenario = get(currentScenario);
  const list = scenario?.computed ?? [];
  const index = list.findIndex((c) => c.id === id);
  if (index === -1) return;
  const computed = list[index];

  currentScenario.update((s) =>
    s ? { ...s, computed: (s.computed ?? []).filter((c) => c.id !== id) } : s
  );

  if (shouldRecordOperation()) {
    const op: ComputedRemoveOperation = {
      id: uuidv4(),
      type: 'computed:remove',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { computedId: id },
      inverse: { computed, index },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
}

/**
 * Rename a computed value AND rewrite every reference to it (markup + logic
 * ASTs) as one undoable operation — the edit-once-use-everywhere contract.
 * Fails closed (returns false) when the new id is invalid or already taken.
 */
export function renameComputed(id: string, nextId: string): boolean {
  const scenario = get(currentScenario);
  if (!scenario || !scenario.computed?.some((c) => c.id === id)) return false;
  if (nextId === id) return true;
  if (validateStateId(nextId, scenario, id) !== null) return false;

  currentScenario.update((s) => (s ? renameComputedValue(s, id, nextId) : s));

  if (shouldRecordOperation()) {
    const op: ComputedRenameOperation = {
      id: uuidv4(),
      type: 'computed:rename',
      timestamp: Date.now(),
      scenarioId: getScenarioId(),
      payload: { from: id, to: nextId },
      inverse: { from: nextId, to: id },
    };
    stampAndRecord(op);
  }

  hasUnsavedChanges.set(true);
  return true;
}

// Re-export utility functions
export { getNodeOutputs, getStartNodeUtil as getStartNode };
