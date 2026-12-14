import type { Scenario } from '@/types/scenario';
import { downloadScenario, duplicateScenario } from '@/lib/storage';
import { clearLog, readLogEntry } from '@/lib/runtime/playLog';
import { remove } from '@/stores/scenarioStore';
import {
  applyProtectedTransferPolicy,
  type ConfirmProtectedTransfer,
  type ProtectedTransferPolicyResult,
} from '@/lib/protectedTransferPolicy';

export type DuplicateScenarioActionResult =
  | { ok: true; scenario: Scenario; destination: string }
  | { ok: false; reason: 'duplicate-failed' };

export type DeleteScenarioActionResult =
  | { ok: true; destination: '/scenarios' }
  | { ok: false; reason: 'delete-failed' };

export type ExportScenarioActionResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'cancelled' | 'provenance-check-failed' | 'confirmation-failed' | 'export-failed';
    };

export type DiscardUnreadableRunActionResult =
  | { ok: true }
  | { ok: false; reason: 'run-not-unreadable' | 'discard-failed' };

/** Duplicate and return the only valid post-success Scenario Home destination. */
export function duplicateScenarioAction(scenario: Scenario): DuplicateScenarioActionResult {
  try {
    const duplicate = duplicateScenario(scenario);
    return {
      ok: true,
      scenario: duplicate,
      destination: `/scenarios/detail?id=${encodeURIComponent(duplicate.id)}`,
    };
  } catch {
    return { ok: false, reason: 'duplicate-failed' };
  }
}

/** Delete through the store so persisted and reactive state move together. */
export function deleteScenarioAction(id: string): DeleteScenarioActionResult {
  try {
    if (!remove(id)) return { ok: false, reason: 'delete-failed' };
    return { ok: true, destination: '/scenarios' };
  } catch {
    return { ok: false, reason: 'delete-failed' };
  }
}

/**
 * Export one Scenario after the shared protected-source decision. This action
 * never exposes the raw download, storage, provenance, or migration exception.
 */
export async function exportScenarioAction(
  scenario: Scenario,
  confirm?: ConfirmProtectedTransfer
): Promise<ExportScenarioActionResult> {
  const policy = await applyProtectedTransferPolicy({
    scenarioId: scenario.id,
    purpose: 'export',
    confirm,
  });
  if (!policy.ok) return policyFailure(policy);

  try {
    const outcome = await downloadScenario(scenario, {
      allowProtectedDisclosure: policy.allowProtectedDisclosure,
    });
    return outcome === 'cancelled' ? { ok: false, reason: 'cancelled' } : { ok: true };
  } catch {
    return { ok: false, reason: 'export-failed' };
  }
}

/** Remove only a run the runtime already classifies as unreadable/refused. */
export function discardUnreadableRunAction(scenarioId: string): DiscardUnreadableRunActionResult {
  try {
    const current = readLogEntry(scenarioId);
    if (current.status !== 'corrupt' && current.status !== 'refused-version') {
      return { ok: false, reason: 'run-not-unreadable' };
    }
    clearLog(scenarioId);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'discard-failed' };
  }
}

function policyFailure(
  result: Extract<ProtectedTransferPolicyResult, { ok: false }>
): ExportScenarioActionResult {
  return { ok: false, reason: result.reason };
}
