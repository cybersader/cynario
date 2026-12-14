/**
 * History Store for Undo/Redo
 *
 * Manages operation history with support for:
 * - Undo/redo stacks with bounded size
 * - Transactions for composite operations
 * - CRDT-ready operation logging
 */

import { writable, derived, get } from 'svelte/store';
import { v4 as uuidv4 } from 'uuid';
import type { Operation, HistoryState, TransactionOperation } from '@/types/operations';
import { DEFAULT_MAX_HISTORY_SIZE } from '@/types/operations';
import type { HistoryDirection, HistoryPatchOperation } from '@/lib/historyTraversal';
import { makeOppositeHistoryEntry } from '@/lib/historyTraversal';

// ============================================
// History Store State
// ============================================

const initialState: HistoryState = {
  undoStack: [],
  redoStack: [],
  isUndoing: false,
  isRedoing: false,
  maxHistorySize: DEFAULT_MAX_HISTORY_SIZE,
  currentTransaction: null,
};

export const historyStore = writable<HistoryState>(initialState);

/** Brief, shared Builder status-pill message for consumed history entries. */
export const historyNotice = writable<string | null>(null);

let historyNoticeTimer: ReturnType<typeof setTimeout> | undefined;

function showHistoryNotice(message: string): void {
  historyNotice.set(message);
  clearTimeout(historyNoticeTimer);
  historyNoticeTimer = setTimeout(() => historyNotice.set(null), 1800);
}

// ============================================
// Derived Stores
// ============================================

export const canUndo = derived(historyStore, ($history) => $history.undoStack.length > 0);

export const canRedo = derived(historyStore, ($history) => $history.redoStack.length > 0);

export const undoStackSize = derived(historyStore, ($history) => $history.undoStack.length);

export const redoStackSize = derived(historyStore, ($history) => $history.redoStack.length);

export const isProcessingHistory = derived(
  historyStore,
  ($history) => $history.isUndoing || $history.isRedoing
);

// ============================================
// Recording Operations
// ============================================

/**
 * Record an operation to the undo stack.
 * If a transaction is active, adds to transaction instead.
 * Clears redo stack on new operation.
 */
export function recordOperation(op: Operation): void {
  historyStore.update((state) => {
    // Don't record if we're in undo/redo
    if (state.isUndoing || state.isRedoing) {
      return state;
    }

    // If transaction is active, add to transaction
    if (state.currentTransaction) {
      return {
        ...state,
        currentTransaction: {
          ...state.currentTransaction,
          operations: [...state.currentTransaction.operations, op],
        },
      };
    }

    // Add to undo stack, enforce size limit
    const newUndoStack = [...state.undoStack, op];
    while (newUndoStack.length > state.maxHistorySize) {
      newUndoStack.shift(); // Remove oldest
    }

    return {
      ...state,
      undoStack: newUndoStack,
      redoStack: [], // Clear redo on new operation
    };
  });
}

// ============================================
// Transaction Support
// ============================================

/**
 * Start a transaction for batching multiple operations.
 * All operations recorded until commitTransaction() are grouped.
 */
export function startTransaction(label: string): void {
  historyStore.update((state) => {
    if (state.currentTransaction) {
      console.warn('Transaction already in progress:', state.currentTransaction.label);
      return state;
    }
    return {
      ...state,
      currentTransaction: { label, operations: [] },
    };
  });
}

/**
 * Commit the current transaction, adding it to the undo stack.
 */
export function commitTransaction(): void {
  historyStore.update((state) => {
    if (!state.currentTransaction) {
      console.warn('No transaction to commit');
      return state;
    }

    // If transaction has no operations, just clear it
    if (state.currentTransaction.operations.length === 0) {
      return {
        ...state,
        currentTransaction: null,
      };
    }

    // Create transaction operation
    const transaction: TransactionOperation = {
      id: uuidv4(),
      type: 'transaction',
      timestamp: Date.now(),
      scenarioId: state.currentTransaction.operations[0]?.scenarioId || '',
      label: state.currentTransaction.label,
      operations: state.currentTransaction.operations,
    };

    // Add to undo stack
    const newUndoStack = [...state.undoStack, transaction];
    while (newUndoStack.length > state.maxHistorySize) {
      newUndoStack.shift();
    }

    return {
      ...state,
      undoStack: newUndoStack,
      redoStack: [], // Clear redo on new operation
      currentTransaction: null,
    };
  });
}

/**
 * Rollback the current transaction, discarding all operations.
 */
export function rollbackTransaction(): void {
  historyStore.update((state) => ({
    ...state,
    currentTransaction: null,
  }));
}

/**
 * Check if a transaction is in progress.
 */
export function isTransactionActive(): boolean {
  return get(historyStore).currentTransaction !== null;
}

// ============================================
// Undo/Redo Execution
// ============================================

export type HistoryApplyResult =
  | { status: 'applied'; operation: HistoryPatchOperation }
  | { status: 'missing-target' }
  | { status: 'legacy-applied' };

// Callback type for applying operations. Supported collaborative traversals
// return the fresh operation that was actually applied and published.
type OperationApplier = (entry: Operation, direction: HistoryDirection) => HistoryApplyResult;

let operationApplier: OperationApplier | null = null;

/**
 * Register the callback that applies/reverses operations.
 * This is called by the scenarioStore to connect the history system.
 */
export function setOperationApplier(applier: OperationApplier): void {
  operationApplier = applier;
}

/**
 * Undo the last operation.
 * Returns true if an operation was undone.
 */
export function undo(): boolean {
  const state = get(historyStore);

  if (state.undoStack.length === 0) {
    return false;
  }

  if (!operationApplier) {
    console.error('No operation applier registered');
    return false;
  }

  // Get the last operation
  const op = state.undoStack[state.undoStack.length - 1];

  // Set undoing flag
  historyStore.update((s) => ({ ...s, isUndoing: true }));

  try {
    const result = operationApplier(op, 'undo');

    historyStore.update((s) => {
      const undoStack = s.undoStack.slice(0, -1);
      if (result.status === 'missing-target') {
        return { ...s, undoStack, isUndoing: false };
      }
      if (result.status === 'applied') {
        return {
          ...s,
          undoStack,
          redoStack: [...s.redoStack, makeOppositeHistoryEntry(result.operation)],
          isUndoing: false,
        };
      }
      return {
        ...s,
        undoStack,
        redoStack: [...s.redoStack, op],
        isUndoing: false,
      };
    });

    if (result.status === 'missing-target') {
      showHistoryNotice('Undo skipped: that item was deleted.');
    }
    return true;
  } catch (e) {
    console.error('Error during undo:', e);
    historyStore.update((s) => ({ ...s, isUndoing: false }));
    return false;
  }
}

/**
 * Redo the last undone operation.
 * Returns true if an operation was redone.
 */
export function redo(): boolean {
  const state = get(historyStore);

  if (state.redoStack.length === 0) {
    return false;
  }

  if (!operationApplier) {
    console.error('No operation applier registered');
    return false;
  }

  // Get the last undone operation
  const op = state.redoStack[state.redoStack.length - 1];

  // Set redoing flag
  historyStore.update((s) => ({ ...s, isRedoing: true }));

  try {
    const result = operationApplier(op, 'redo');

    historyStore.update((s) => {
      const redoStack = s.redoStack.slice(0, -1);
      if (result.status === 'missing-target') {
        return { ...s, redoStack, isRedoing: false };
      }
      if (result.status === 'applied') {
        return {
          ...s,
          redoStack,
          undoStack: [...s.undoStack, structuredClone(result.operation)],
          isRedoing: false,
        };
      }
      return {
        ...s,
        redoStack,
        undoStack: [...s.undoStack, op],
        isRedoing: false,
      };
    });

    if (result.status === 'missing-target') {
      showHistoryNotice('Redo skipped: that item was deleted.');
    }
    return true;
  } catch (e) {
    console.error('Error during redo:', e);
    historyStore.update((s) => ({ ...s, isRedoing: false }));
    return false;
  }
}

// ============================================
// History Management
// ============================================

/**
 * Clear all history. Called when switching scenarios.
 */
export function clearHistory(): void {
  historyStore.set(initialState);
  historyNotice.set(null);
  clearTimeout(historyNoticeTimer);
  historyNoticeTimer = undefined;
}

/**
 * Set the maximum history size.
 */
export function setMaxHistorySize(size: number): void {
  historyStore.update((state) => {
    const newUndoStack = [...state.undoStack];
    while (newUndoStack.length > size) {
      newUndoStack.shift();
    }
    return {
      ...state,
      maxHistorySize: size,
      undoStack: newUndoStack,
    };
  });
}

/**
 * Get the current history state (for debugging/export).
 */
export function getHistoryState(): HistoryState {
  return get(historyStore);
}

/**
 * Export operation log (for future CRDT sync).
 */
export function exportOperationLog(): Operation[] {
  return get(historyStore).undoStack;
}
