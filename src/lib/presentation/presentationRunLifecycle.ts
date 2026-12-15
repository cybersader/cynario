import { isCanonicalUuidV4 } from '@/types/scenario';
import {
  inspectPresentationRunSelection,
  presentationCurrentRunStorageKey,
  samePresentationRunBinding,
  type PresentationRunSelection,
  type PresenterStorageLike,
} from './presentationCurrent';
import {
  inspectSerializedPresentationRunIndex,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  serializePresentationRunIndex,
  type PresentationStorageWrite,
} from './presentationEventLog';
import {
  inspectSerializedPresenterLaunchTicket,
  presenterLaunchTicketStorageKey,
} from './presenterLaunch';
import { presentationModeStateStorageKey } from './presenterModeState';
import { facilitatedPlayStorageKey, presentationTimerStorageKey } from './presenterSession';
import {
  withPresentationScenarioLock,
  type PresentationLockManagerLike,
} from './presentationScenarioLock';
import { facilitationAiLineageStorageKey } from './facilitationLineage';

export {
  FACILITATION_AI_LINEAGE_FORMAT,
  FACILITATION_AI_LINEAGE_MAX_BYTES,
  FACILITATION_AI_LINEAGE_VERSION,
  clearFacilitationAiLineageForScenario,
  facilitationAiLineageStorageKey,
  writeFacilitationAiLineageForCurrentRun,
} from './facilitationLineage';

export const CURRENT_PRESENTATION_LABEL = 'Current presentation' as const;
export const END_AND_REMOVE_LABEL = 'End and remove' as const;

interface StoredValue {
  key: string;
  raw: string | null;
}

interface StorageSnapshot {
  entries: Map<string, string>;
}

export type EndAndRemoveBlockedReason =
  | 'unidentifiable-pointer'
  | 'unsafe-event-index'
  | 'storage-unavailable';

export type EndAndRemoveFailureReason =
  | 'event-index-write-failed'
  | 'record-remove-failed'
  | 'pointer-remove-failed'
  | 'ownership-changed'
  | 'verification-failed';

export type EndAndRemoveResult =
  | {
      status: 'removed';
      runId: string;
      removedRecords: number;
      removedTickets: number;
    }
  | { status: 'already-removed'; runId: string }
  | {
      status: 'changed';
      expectedRunId: string;
      current: PresentationRunSelection;
    }
  | { status: 'blocked'; runId: string; reason: EndAndRemoveBlockedReason }
  | { status: 'failed-rolled-back'; runId: string; reason: EndAndRemoveFailureReason }
  | { status: 'indeterminate'; runId: string; reason: EndAndRemoveFailureReason };

export interface EndAndRemoveOptions {
  storage?: PresenterStorageLike | null;
  write?: PresentationStorageWrite;
  remove?: (key: string) => boolean;
  lockManager?: PresentationLockManagerLike | null;
  signal?: AbortSignal;
}

function browserStorage(): PresenterStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readRaw(
  storage: PresenterStorageLike,
  key: string
): { status: 'ok'; raw: string | null } | { status: 'unavailable' } {
  try {
    return { status: 'ok', raw: storage.getItem(key) };
  } catch {
    return { status: 'unavailable' };
  }
}

function snapshotStorage(storage: PresenterStorageLike): StorageSnapshot | null {
  const entries = new Map<string, string>();
  try {
    const length = storage.length;
    for (let index = 0; index < length; index += 1) {
      const key = storage.key(index);
      if (key === null || entries.has(key)) return null;
      const raw = storage.getItem(key);
      if (raw === null) return null;
      entries.set(key, raw);
    }
  } catch {
    return null;
  }
  return { entries };
}

function selectionMatchesPointer(
  selection: PresentationRunSelection,
  pointerToken: string
): boolean {
  const inspected = inspectPresentationRunSelection(selection.scenarioId, pointerToken);
  return (
    inspected.status === 'ok' &&
    inspected.selection.runId === selection.runId &&
    samePresentationRunBinding(inspected.selection.binding, selection.binding)
  );
}

function validSelection(selection: PresentationRunSelection): boolean {
  try {
    return (
      typeof selection.scenarioId === 'string' &&
      typeof selection.runId === 'string' &&
      typeof selection.pointerToken === 'string' &&
      selection.binding.scenarioId === selection.scenarioId &&
      selectionMatchesPointer(selection, selection.pointerToken)
    );
  } catch {
    return false;
  }
}

type PointerIdentity =
  | { status: 'current' }
  | { status: 'already-removed' }
  | { status: 'changed'; current: PresentationRunSelection }
  | { status: 'unidentifiable' }
  | { status: 'unavailable' };

function identifyPointer(
  storage: PresenterStorageLike,
  selection: PresentationRunSelection
): PointerIdentity {
  const read = readRaw(storage, presentationCurrentRunStorageKey(selection.scenarioId));
  if (read.status !== 'ok') return { status: 'unavailable' };
  if (read.raw === null) return { status: 'already-removed' };
  if (read.raw === selection.pointerToken) {
    return selectionMatchesPointer(selection, read.raw)
      ? { status: 'current' }
      : { status: 'unidentifiable' };
  }
  const inspected = inspectPresentationRunSelection(selection.scenarioId, read.raw);
  return inspected.status === 'ok'
    ? { status: 'changed', current: inspected.selection }
    : { status: 'unidentifiable' };
}

function ticketIdFromExactScenarioKey(key: string, scenarioId: string): string | null {
  const prefix = presenterLaunchTicketStorageKey(scenarioId, '');
  if (!key.startsWith(prefix)) return null;
  const encoded = key.slice(prefix.length);
  let ticketId: string;
  try {
    ticketId = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  return isCanonicalUuidV4(ticketId) &&
    presenterLaunchTicketStorageKey(scenarioId, ticketId) === key
    ? ticketId
    : null;
}

function collectOwnedTickets(
  snapshot: StorageSnapshot,
  selection: PresentationRunSelection
): StoredValue[] {
  const tickets: StoredValue[] = [];
  for (const [key, raw] of snapshot.entries) {
    if (!ticketIdFromExactScenarioKey(key, selection.scenarioId)) continue;
    const inspected = inspectSerializedPresenterLaunchTicket(raw);
    if (
      inspected.status === 'ok' &&
      inspected.ticket.scenarioId === selection.scenarioId &&
      inspected.ticket.runId === selection.runId &&
      samePresentationRunBinding(inspected.ticket.binding, selection.binding)
    ) {
      tickets.push({ key, raw });
    }
  }
  return tickets;
}

function writeExact(
  storage: PresenterStorageLike,
  key: string,
  raw: string,
  write?: PresentationStorageWrite
): boolean {
  try {
    if (write) {
      if (!write(key, raw)) return false;
    } else {
      storage.setItem(key, raw);
    }
    return storage.getItem(key) === raw;
  } catch {
    return false;
  }
}

function removeExact(
  storage: PresenterStorageLike,
  key: string,
  remove?: (key: string) => boolean
): boolean {
  try {
    if (remove) {
      if (!remove(key)) return false;
    } else {
      storage.removeItem(key);
    }
    return storage.getItem(key) === null;
  } catch {
    return false;
  }
}

function restoreApplied(
  storage: PresenterStorageLike,
  applied: readonly string[],
  originals: ReadonlyMap<string, string | null>,
  options: Pick<EndAndRemoveOptions, 'write' | 'remove'>
): boolean {
  let restored = true;
  for (const key of [...new Set(applied)].reverse()) {
    const raw = originals.get(key) ?? null;
    const landed =
      raw === null
        ? removeExact(storage, key, options.remove)
        : writeExact(storage, key, raw, options.write);
    restored = landed && restored;
  }
  if (!restored) return false;
  for (const key of new Set(applied)) {
    const read = readRaw(storage, key);
    if (read.status !== 'ok' || read.raw !== (originals.get(key) ?? null)) return false;
  }
  return true;
}

function failure(
  storage: PresenterStorageLike,
  selection: PresentationRunSelection,
  applied: readonly string[],
  originals: ReadonlyMap<string, string | null>,
  options: Pick<EndAndRemoveOptions, 'write' | 'remove'>,
  initial: StorageSnapshot,
  reason: EndAndRemoveFailureReason
): EndAndRemoveResult {
  const restored = restoreApplied(storage, applied, originals, options);
  const verified = restored && unrelatedPreserved(storage, initial, new Set());
  return verified
    ? { status: 'failed-rolled-back', runId: selection.runId, reason }
    : { status: 'indeterminate', runId: selection.runId, reason };
}

function blocked(
  selection: PresentationRunSelection,
  reason: EndAndRemoveBlockedReason
): EndAndRemoveResult {
  return { status: 'blocked', runId: selection.runId, reason };
}

function exactTargetKeys(selection: PresentationRunSelection): string[] {
  return [
    presentationRunStorageKey(selection.scenarioId, selection.runId),
    facilitatedPlayStorageKey(selection.scenarioId, selection.runId),
    presentationTimerStorageKey(selection.scenarioId, selection.runId),
    presentationModeStateStorageKey(selection.scenarioId, selection.runId),
    facilitationAiLineageStorageKey(selection.scenarioId, selection.runId),
  ];
}

function rawEquals(storage: PresenterStorageLike, key: string, expected: string | null): boolean {
  const read = readRaw(storage, key);
  return read.status === 'ok' && read.raw === expected;
}

function unrelatedPreserved(
  storage: PresenterStorageLike,
  initial: StorageSnapshot,
  mutated: ReadonlySet<string>
): boolean {
  for (const [key, raw] of initial.entries) {
    if (mutated.has(key)) continue;
    const current = readRaw(storage, key);
    if (current.status !== 'ok' || current.raw !== raw) return false;
  }
  return true;
}

function restoreAfterOwnershipChange(
  storage: PresenterStorageLike,
  selection: PresentationRunSelection,
  current: PresentationRunSelection,
  applied: readonly string[],
  originals: ReadonlyMap<string, string | null>,
  options: Pick<EndAndRemoveOptions, 'write' | 'remove'>,
  initial: StorageSnapshot,
  originalRunIds: readonly string[],
  pointerKey: string,
  indexKey: string
): EndAndRemoveResult {
  // A no-Web-Locks Start may select a new run at any point after this removal
  // writes its surviving index, including after the old pointer is removed.
  // Restore only old-run records, never the now-owned pointer, then merge the
  // original index members with any concurrently added members.
  const restoredRecords = restoreApplied(
    storage,
    applied.filter((key) => key !== indexKey && key !== pointerKey),
    originals,
    options
  );
  const concurrentIndexRead = readRaw(storage, indexKey);
  const concurrentIndex =
    concurrentIndexRead.status === 'ok' && concurrentIndexRead.raw !== null
      ? inspectSerializedPresentationRunIndex(concurrentIndexRead.raw)
      : null;
  const originalIds = new Set(originalRunIds);
  const mergedIndexRaw =
    concurrentIndex?.status === 'ok' && concurrentIndex.index.scenarioId === selection.scenarioId
      ? serializePresentationRunIndex({
          ...concurrentIndex.index,
          runIds: [
            ...originalRunIds,
            ...concurrentIndex.index.runIds.filter((runId) => !originalIds.has(runId)),
          ],
        })
      : null;
  const restoredIndex =
    mergedIndexRaw !== null && writeExact(storage, indexKey, mergedIndexRaw, options.write);
  const pointerStillCurrent = identifyPointer(storage, selection);
  const preserved =
    restoredRecords &&
    restoredIndex &&
    pointerStillCurrent.status === 'changed' &&
    pointerStillCurrent.current.pointerToken === current.pointerToken &&
    unrelatedPreserved(storage, initial, new Set<string>([pointerKey, indexKey]));
  return preserved
    ? {
        status: 'changed',
        expectedRunId: selection.runId,
        current,
      }
    : { status: 'indeterminate', runId: selection.runId, reason: 'ownership-changed' };
}

function removeUnlocked(
  selection: PresentationRunSelection,
  storage: PresenterStorageLike,
  options: EndAndRemoveOptions
): EndAndRemoveResult {
  const pointerIdentity = identifyPointer(storage, selection);
  if (pointerIdentity.status === 'unavailable') return blocked(selection, 'storage-unavailable');
  if (pointerIdentity.status === 'already-removed') {
    return { status: 'already-removed', runId: selection.runId };
  }
  if (pointerIdentity.status === 'changed') {
    return { status: 'changed', expectedRunId: selection.runId, current: pointerIdentity.current };
  }
  if (pointerIdentity.status !== 'current') return blocked(selection, 'unidentifiable-pointer');

  const initial = snapshotStorage(storage);
  if (!initial) return blocked(selection, 'storage-unavailable');

  const pointerKey = presentationCurrentRunStorageKey(selection.scenarioId);
  const indexKey = presentationRunIndexStorageKey(selection.scenarioId);
  const indexRaw = initial.entries.get(indexKey) ?? null;
  if (indexRaw === null) return blocked(selection, 'unsafe-event-index');
  const inspectedIndex = inspectSerializedPresentationRunIndex(indexRaw);
  if (
    inspectedIndex.status !== 'ok' ||
    inspectedIndex.index.scenarioId !== selection.scenarioId ||
    !inspectedIndex.index.runIds.includes(selection.runId)
  ) {
    return blocked(selection, 'unsafe-event-index');
  }

  const updatedIndexRaw = serializePresentationRunIndex({
    ...inspectedIndex.index,
    runIds: inspectedIndex.index.runIds.filter((runId) => runId !== selection.runId),
  });
  const targetKeys = exactTargetKeys(selection);
  const tickets = collectOwnedTickets(initial, selection);
  const deletionKeys = [...targetKeys, ...tickets.map((ticket) => ticket.key)];
  const originals = new Map<string, string | null>([
    [indexKey, indexRaw],
    [pointerKey, selection.pointerToken],
    ...targetKeys.map((key): [string, string | null] => [key, initial.entries.get(key) ?? null]),
    ...tickets.map((ticket): [string, string | null] => [ticket.key, ticket.raw]),
  ]);

  // Optimistic no-lock fallback and Web-Lock path share the same last-moment
  // pointer-token/binding comparison before the first mutation.
  const beforeMutation = identifyPointer(storage, selection);
  if (beforeMutation.status === 'unavailable') return blocked(selection, 'storage-unavailable');
  if (beforeMutation.status === 'already-removed') {
    return { status: 'already-removed', runId: selection.runId };
  }
  if (beforeMutation.status === 'changed') {
    return { status: 'changed', expectedRunId: selection.runId, current: beforeMutation.current };
  }
  if (beforeMutation.status !== 'current') return blocked(selection, 'unidentifiable-pointer');

  const applied: string[] = [indexKey];
  if (!writeExact(storage, indexKey, updatedIndexRaw, options.write)) {
    return failure(
      storage,
      selection,
      applied,
      originals,
      options,
      initial,
      'event-index-write-failed'
    );
  }

  for (const key of deletionKeys) {
    applied.push(key);
    if (!removeExact(storage, key, options.remove)) {
      return failure(
        storage,
        selection,
        applied,
        originals,
        options,
        initial,
        'record-remove-failed'
      );
    }
  }

  const ownerBeforePointerRemoval = identifyPointer(storage, selection);
  if (ownerBeforePointerRemoval.status === 'changed') {
    return restoreAfterOwnershipChange(
      storage,
      selection,
      ownerBeforePointerRemoval.current,
      applied,
      originals,
      options,
      initial,
      inspectedIndex.index.runIds,
      pointerKey,
      indexKey
    );
  }
  if (ownerBeforePointerRemoval.status !== 'current') {
    return failure(storage, selection, applied, originals, options, initial, 'ownership-changed');
  }

  applied.push(pointerKey);
  let pointerRemovalRequested = false;
  try {
    if (options.remove) pointerRemovalRequested = options.remove(pointerKey);
    else {
      storage.removeItem(pointerKey);
      pointerRemovalRequested = true;
    }
  } catch {
    pointerRemovalRequested = false;
  }
  if (!pointerRemovalRequested) {
    return failure(
      storage,
      selection,
      applied,
      originals,
      options,
      initial,
      'pointer-remove-failed'
    );
  }

  const ownerAfterPointerRemoval = identifyPointer(storage, selection);
  if (ownerAfterPointerRemoval.status === 'changed') {
    return restoreAfterOwnershipChange(
      storage,
      selection,
      ownerAfterPointerRemoval.current,
      applied,
      originals,
      options,
      initial,
      inspectedIndex.index.runIds,
      pointerKey,
      indexKey
    );
  }
  if (ownerAfterPointerRemoval.status !== 'already-removed') {
    return failure(storage, selection, applied, originals, options, initial, 'ownership-changed');
  }

  const mutated = new Set([indexKey, pointerKey, ...deletionKeys]);
  const indexAfter = readRaw(storage, indexKey);
  const pointerAfter = readRaw(storage, pointerKey);
  const targetsAbsent = deletionKeys.every((key) => rawEquals(storage, key, null));
  const verified =
    indexAfter.status === 'ok' &&
    indexAfter.raw === updatedIndexRaw &&
    pointerAfter.status === 'ok' &&
    pointerAfter.raw === null &&
    targetsAbsent &&
    unrelatedPreserved(storage, initial, mutated);
  if (!verified) {
    return failure(storage, selection, applied, originals, options, initial, 'verification-failed');
  }

  return {
    status: 'removed',
    runId: selection.runId,
    removedRecords: 1 + targetKeys.filter((key) => (originals.get(key) ?? null) !== null).length,
    removedTickets: tickets.length,
  };
}

export async function endAndRemoveCurrentPresentation(
  selection: PresentationRunSelection,
  options: EndAndRemoveOptions = {}
): Promise<EndAndRemoveResult> {
  if (!validSelection(selection)) return blocked(selection, 'unidentifiable-pointer');
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  if (!storage) return blocked(selection, 'storage-unavailable');

  const locked = await withPresentationScenarioLock(
    selection.scenarioId,
    () => removeUnlocked(selection, storage, options),
    { locks: options.lockManager, signal: options.signal }
  );
  return locked.status === 'ok' ? locked.value : blocked(selection, 'storage-unavailable');
}
