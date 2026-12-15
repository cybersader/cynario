/**
 * Promise-based confirmation dialog service.
 *
 * Any component can `await confirmAction({...})` to get a themed confirm modal
 * instead of the native window.confirm(). A single <ConfirmDialog /> (rendered
 * once near the app root) renders whatever is in `activeConfirm`.
 */

import { confirmAction } from '@/lib/confirmation';
import { isWarningDismissed } from './settingsStore';

export {
  activeConfirm,
  confirmAction,
  type ConfirmRequest,
  type ActiveConfirm,
} from '@/lib/confirmation';

/**
 * Delete-node confirm that honors the "don't ask again" preference. Returns true
 * immediately (no dialog) once the user has dismissed the warning.
 */
export function confirmDeleteNode(count = 1): Promise<boolean> {
  if (isWarningDismissed('deleteNodeWarning')) return Promise.resolve(true);
  return confirmAction({
    title: count > 1 ? `Delete ${count} nodes?` : 'Delete this node?',
    message: 'Its connected paths are removed too. You can undo this.',
    confirmLabel: 'Delete',
    danger: true,
    dontAskAgainKey: 'deleteNodeWarning',
  });
}
