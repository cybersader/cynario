import type { Scenario } from '@/types/scenario';
import {
  readPresentationRunSelection,
  samePresentationRunBinding,
  type PresentationRunSelection,
  type PresenterStorageLike,
} from '@/lib/presentation/presentationCurrent';
import {
  resolveUsablePresentationRun,
  type PresentationRunUnavailableReason,
} from '@/lib/presentation/presenterSession';

export type CurrentPresentationUnidentifiableReason = 'corrupt' | 'refused-version' | 'unavailable';

export type CurrentPresentationProjection =
  | { status: 'none' }
  | {
      status: 'ready';
      selection: PresentationRunSelection;
      selectedAt: string;
      completed: boolean;
    }
  | {
      status: 'needs-attention';
      selection: PresentationRunSelection;
      selectedAt: string;
      reason: PresentationRunUnavailableReason | 'pointer-changed';
    }
  | {
      status: 'unidentifiable';
      reason: CurrentPresentationUnidentifiableReason;
    };

export interface CurrentPresentationReaderOptions {
  storage?: PresenterStorageLike | null;
  resolveRun?: typeof resolveUsablePresentationRun;
}

/**
 * Scenario Home projection for the exact browser-local presentation pointer.
 * A parseable pointer remains selectable even when one of its run sidecars needs
 * attention, so exact-run removal can still use the immutable raw token.
 */
export async function readCurrentPresentation(
  scenario: Scenario,
  options: CurrentPresentationReaderOptions = {}
): Promise<CurrentPresentationProjection> {
  const selected = readPresentationRunSelection(scenario.id, options.storage);
  if (selected.status === 'none') return { status: 'none' };
  if (selected.status !== 'ok') {
    return {
      status: 'unidentifiable',
      reason: selected.status === 'revision-mismatch' ? 'corrupt' : selected.status,
    };
  }

  const resolved = await (options.resolveRun ?? resolveUsablePresentationRun)(scenario);
  const selectedAt = JSON.parse(selected.selection.pointerToken).selectedAt as string;
  if (
    resolved.status === 'usable' &&
    resolved.pointer.runId === selected.selection.runId &&
    samePresentationRunBinding(resolved.binding, selected.selection.binding)
  ) {
    return {
      status: 'ready',
      selection: selected.selection,
      selectedAt,
      completed: resolved.completed,
    };
  }

  return {
    status: 'needs-attention',
    selection: selected.selection,
    selectedAt,
    reason:
      resolved.status === 'usable'
        ? 'pointer-changed'
        : resolved.status === 'none'
          ? 'pointer-changed'
          : resolved.reason,
  };
}
