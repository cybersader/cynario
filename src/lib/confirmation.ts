/** Shared confirmation state without authoring settings or storage initialization. */
import { get, writable } from 'svelte/store';

export interface ConfirmRequest {
  title: string;
  message?: string;
  /**
   * Optional explicit change list for conversion-style confirmations. `hides` is
   * content set aside while the target is active and restored on switching back;
   * `removes` is real, unrecoverable loss only. Empty sections are omitted.
   */
  diff?: {
    keeps: readonly string[];
    hides?: readonly string[];
    removes?: readonly string[];
  };
  /** Generic Enter is disabled; focused buttons retain native keyboard activation. */
  explicitActivation?: boolean;
  /** Scrollable, plain-text evidence (never rendered as HTML). */
  details?: readonly string[];
  confirmLabel?: string;
  cancelLabel?: string;
  /** Style the confirm button as destructive (and disable Enter-to-confirm). */
  danger?: boolean;
  /** If set, show a "Don't ask again" checkbox for this remembered warning. */
  dontAskAgainKey?: 'connectionMoveWarning' | 'deleteNodeWarning';
}

export interface ActiveConfirm extends ConfirmRequest {
  resolve: (ok: boolean) => void;
  /** Focus target restored after the dialog closes, when it still exists. */
  returnFocus: HTMLElement | null;
}

export const activeConfirm = writable<ActiveConfirm | null>(null);

/** Generic confirm. Resolves true if confirmed, false if cancelled/dismissed. */
export function confirmAction(
  req: ConfirmRequest,
  returnFocus?: HTMLElement | null
): Promise<boolean> {
  // Never replace another caller's unresolved confirmation. Competing work cancels.
  if (get(activeConfirm)) return Promise.resolve(false);
  const capturedFocus =
    returnFocus === undefined && typeof document !== 'undefined'
      ? document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
      : (returnFocus ?? null);
  return new Promise((resolve) => {
    activeConfirm.set({ ...req, resolve, returnFocus: capturedFocus });
  });
}
