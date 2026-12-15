import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import {
  applyProtectedTransferPolicy,
  inspectProtectedTransferPolicy,
  type ConfirmProtectedTransfer,
} from '@/lib/protectedTransferPolicy';
import { isCanonicalUuidV4, type Scenario } from '@/types/scenario';
import {
  isPresentationRunBinding,
  presentationRunIsCurrent,
  samePresentationRunBinding,
  type PresenterStorageLike,
} from './presentationCurrent';
import type { PresentationRunBinding, PresentationStorageWrite } from './presentationEventLog';
import {
  inspectFacilitationTransferPackage,
  isFacilitationDigest,
  isFacilitationRunCoordinate,
  sameFacilitationRunCoordinate,
  type FacilitationDigest,
  type FacilitationRunCoordinate,
  type FacilitationTransferPackage,
} from './facilitationContracts';
import { resolveUsablePresentationRun } from './presenterSession';

export const FACILITATION_AI_LINEAGE_FORMAT = 'cynario-facilitation-ai-lineage/1' as const;
export const FACILITATION_AI_LINEAGE_VERSION = 1 as const;
export const FACILITATION_AI_LINEAGE_MAX_BYTES = 16 * 1024;

const AI_LINEAGE_KEY_PREFIX = 'cynario_facilitation_ai_lineage_run_';
const encoder = new TextEncoder();

export type FacilitationAiLineageStatus = 'prepared' | 'transferred';

export interface FacilitationAiPreparedTransferV1 {
  kind: 'base' | 'update';
  digest: FacilitationDigest;
  updateSequence: number;
  parentDigest: FacilitationDigest | null;
  eventCursor: number;
  preparedAt: string;
}

export interface FacilitationAiLineageV1 {
  format: typeof FACILITATION_AI_LINEAGE_FORMAT;
  v: typeof FACILITATION_AI_LINEAGE_VERSION;
  binding: PresentationRunBinding;
  runId: string;
  revision: number;
  packId: string;
  baseDigest: FacilitationDigest;
  lastUpdateSequence: number;
  lastUpdateDigest: FacilitationDigest | null;
  lastExportedEventSequence: number;
  status: FacilitationAiLineageStatus;
  prepared: FacilitationAiPreparedTransferV1 | null;
  lastTransferredAt: string | null;
  updatedAt: string;
}

export type FacilitationAiLineageReadResult =
  | { status: 'ok'; value: FacilitationAiLineageV1; raw: string }
  | { status: 'none' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'binding-mismatch' }
  | { status: 'unavailable' };

export type FacilitationAiLineageWriteResult =
  | { status: 'written'; value: FacilitationAiLineageV1; raw: string }
  | { status: 'invalid' }
  | { status: 'conflict' }
  | { status: 'ownership-lost' }
  | { status: 'write-failed' };

export type FacilitationCoordinateReadResult =
  | { status: 'ok'; coordinate: FacilitationRunCoordinate }
  | { status: 'not-ready' | 'unavailable' };

export type FacilitationTransferResult =
  | { status: 'transferred'; lineage: FacilitationAiLineageV1; raw: string }
  | {
      status:
        | 'invalid-package'
        | 'lineage-missing'
        | 'lineage-refused-version'
        | 'lineage-corrupt'
        | 'lineage-mismatch'
        | 'lineage-conflict'
        | 'stale-coordinate'
        | 'provenance-check-failed'
        | 'confirmation-failed'
        | 'cancelled'
        | 'transfer-failed'
        | 'transferred-unrecorded'
        | 'ownership-lost'
        | 'unavailable';
      transferred?: true;
    };

function storage(): PresenterStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function utf8Bytes(value: string): number {
  return encoder.encode(value).byteLength;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validPrepared(value: unknown): value is FacilitationAiPreparedTransferV1 {
  const prepared = record(value);
  return !!(
    prepared &&
    exactKeys(prepared, [
      'kind',
      'digest',
      'updateSequence',
      'parentDigest',
      'eventCursor',
      'preparedAt',
    ]) &&
    (prepared.kind === 'base' || prepared.kind === 'update') &&
    isFacilitationDigest(prepared.digest) &&
    validNonNegativeInteger(prepared.updateSequence) &&
    (prepared.parentDigest === null || isFacilitationDigest(prepared.parentDigest)) &&
    validNonNegativeInteger(prepared.eventCursor) &&
    validTimestamp(prepared.preparedAt)
  );
}

function validLineageRelationships(lineage: FacilitationAiLineageV1): boolean {
  if ((lineage.lastUpdateSequence === 0) !== (lineage.lastUpdateDigest === null)) return false;
  if (lineage.status === 'prepared') {
    if (!lineage.prepared) return false;
    if (lineage.prepared.kind === 'base') {
      return (
        lineage.revision === 0 &&
        lineage.prepared.updateSequence === 0 &&
        lineage.prepared.parentDigest === null &&
        lineage.prepared.digest === lineage.baseDigest &&
        lineage.lastUpdateSequence === 0 &&
        lineage.lastUpdateDigest === null &&
        lineage.lastExportedEventSequence === 0 &&
        lineage.lastTransferredAt === null &&
        lineage.updatedAt === lineage.prepared.preparedAt
      );
    }
    return (
      lineage.lastTransferredAt !== null &&
      lineage.prepared.updateSequence === lineage.lastUpdateSequence + 1 &&
      lineage.prepared.parentDigest === (lineage.lastUpdateDigest ?? lineage.baseDigest) &&
      lineage.prepared.eventCursor >= lineage.lastExportedEventSequence &&
      lineage.updatedAt === lineage.prepared.preparedAt
    );
  }
  return (
    lineage.revision > 0 &&
    lineage.lastUpdateSequence <= lineage.revision &&
    lineage.prepared === null &&
    lineage.lastTransferredAt !== null &&
    lineage.updatedAt === lineage.lastTransferredAt
  );
}

export function isFacilitationAiLineage(value: unknown): value is FacilitationAiLineageV1 {
  const lineage = record(value);
  if (
    !lineage ||
    !exactKeys(lineage, [
      'format',
      'v',
      'binding',
      'runId',
      'revision',
      'packId',
      'baseDigest',
      'lastUpdateSequence',
      'lastUpdateDigest',
      'lastExportedEventSequence',
      'status',
      'prepared',
      'lastTransferredAt',
      'updatedAt',
    ]) ||
    lineage.format !== FACILITATION_AI_LINEAGE_FORMAT ||
    lineage.v !== FACILITATION_AI_LINEAGE_VERSION ||
    !isPresentationRunBinding(lineage.binding) ||
    !isCanonicalUuidV4(lineage.runId) ||
    !validNonNegativeInteger(lineage.revision) ||
    !isCanonicalUuidV4(lineage.packId) ||
    !isFacilitationDigest(lineage.baseDigest) ||
    !validNonNegativeInteger(lineage.lastUpdateSequence) ||
    (lineage.lastUpdateDigest !== null && !isFacilitationDigest(lineage.lastUpdateDigest)) ||
    !validNonNegativeInteger(lineage.lastExportedEventSequence) ||
    (lineage.status !== 'prepared' && lineage.status !== 'transferred') ||
    (lineage.prepared !== null && !validPrepared(lineage.prepared)) ||
    (lineage.lastTransferredAt !== null && !validTimestamp(lineage.lastTransferredAt)) ||
    !validTimestamp(lineage.updatedAt)
  ) {
    return false;
  }
  return validLineageRelationships(lineage as unknown as FacilitationAiLineageV1);
}

function versionStatus(value: unknown): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object) return 'corrupt';
  if (typeof object.format === 'string' && object.format !== FACILITATION_AI_LINEAGE_FORMAT) {
    return 'future';
  }
  if (typeof object.v === 'number' && object.v !== FACILITATION_AI_LINEAGE_VERSION) return 'future';
  return object.format === FACILITATION_AI_LINEAGE_FORMAT &&
    object.v === FACILITATION_AI_LINEAGE_VERSION
    ? 'known'
    : 'corrupt';
}

export function facilitationAiLineageStorageKey(scenarioId: string, runId: string): string {
  return `${AI_LINEAGE_KEY_PREFIX}${scenarioId}::${runId}`;
}

function lineageKeyMatchesScenario(key: string, scenarioId: string): boolean {
  if (!key.startsWith(AI_LINEAGE_KEY_PREFIX)) return false;
  const identity = key.slice(AI_LINEAGE_KEY_PREFIX.length);
  const separator = identity.lastIndexOf('::');
  if (separator < 0) return false;
  return (
    identity.slice(0, separator) === scenarioId && isCanonicalUuidV4(identity.slice(separator + 2))
  );
}

export function clearFacilitationAiLineageForScenario(
  scenarioId: string,
  target: PresenterStorageLike | null = storage()
): number {
  if (!target) return 0;
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key && lineageKeyMatchesScenario(key, scenarioId)) keys.push(key);
    }
    for (const key of keys) target.removeItem(key);
    return keys.length;
  } catch {
    return 0;
  }
}

export function serializeFacilitationAiLineage(value: FacilitationAiLineageV1): string {
  if (!isFacilitationAiLineage(value)) throw new Error('Invalid facilitation AI lineage.');
  const raw = canonicalJson(jsonValue(value));
  if (utf8Bytes(raw) > FACILITATION_AI_LINEAGE_MAX_BYTES) {
    throw new Error('Facilitation AI lineage exceeds its size cap.');
  }
  return raw;
}

export function inspectSerializedFacilitationAiLineage(
  raw: string
): Exclude<
  FacilitationAiLineageReadResult,
  { status: 'none' | 'binding-mismatch' | 'unavailable' }
> {
  if (utf8Bytes(raw) > FACILITATION_AI_LINEAGE_MAX_BYTES) return { status: 'corrupt' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const status = versionStatus(parsed);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && isFacilitationAiLineage(parsed)
    ? { status: 'ok', value: parsed, raw }
    : { status: 'corrupt' };
}

export function readFacilitationAiLineage(
  scenarioId: string,
  runId: string,
  binding: PresentationRunBinding,
  target: PresenterStorageLike | null = storage()
): FacilitationAiLineageReadResult {
  if (!target) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = target.getItem(facilitationAiLineageStorageKey(scenarioId, runId));
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'none' };
  const inspected = inspectSerializedFacilitationAiLineage(raw);
  if (inspected.status !== 'ok') return inspected;
  return inspected.value.runId === runId &&
    inspected.value.binding.scenarioId === scenarioId &&
    samePresentationRunBinding(inspected.value.binding, binding)
    ? inspected
    : { status: 'binding-mismatch' };
}

function restoreExpected(
  target: PresenterStorageLike,
  key: string,
  expectedRaw: string | null,
  writtenRaw: string
): void {
  try {
    if (target.getItem(key) !== writtenRaw) return;
    if (expectedRaw === null) target.removeItem(key);
    else target.setItem(key, expectedRaw);
  } catch {
    // Ownership/CAS has already failed; preserve fail-closed status.
  }
}

function compareAndSetLineage(
  value: FacilitationAiLineageV1,
  expectedRaw: string | null,
  options: { target?: PresenterStorageLike | null; write?: PresentationStorageWrite } = {}
): FacilitationAiLineageWriteResult {
  if (!isFacilitationAiLineage(value)) return { status: 'invalid' };
  const target = options.target === undefined ? storage() : options.target;
  if (!target) return { status: 'write-failed' };
  const key = facilitationAiLineageStorageKey(value.binding.scenarioId, value.runId);
  let current: string | null;
  try {
    current = target.getItem(key);
  } catch {
    return { status: 'write-failed' };
  }
  if (current !== expectedRaw) return { status: 'conflict' };
  if (!presentationRunIsCurrent(value.binding.scenarioId, value.runId, value.binding, target)) {
    return { status: 'ownership-lost' };
  }

  let raw: string;
  try {
    raw = serializeFacilitationAiLineage(value);
    if (options.write) {
      if (!options.write(key, raw)) return { status: 'write-failed' };
    } else {
      target.setItem(key, raw);
    }
  } catch {
    return { status: 'write-failed' };
  }

  if (!presentationRunIsCurrent(value.binding.scenarioId, value.runId, value.binding, target)) {
    restoreExpected(target, key, expectedRaw, raw);
    return { status: 'ownership-lost' };
  }
  try {
    if (target.getItem(key) !== raw) return { status: 'conflict' };
  } catch {
    return { status: 'write-failed' };
  }
  return { status: 'written', value, raw };
}

function packageCoordinatesMatchLineage(
  value: FacilitationAiLineageV1,
  packageValue: FacilitationTransferPackage
): boolean {
  const prepared = value.prepared;
  if (!prepared || value.status !== 'prepared') return false;
  if (
    value.packId !== packageValue.manifest.packId ||
    prepared.kind !== packageValue.kind ||
    prepared.digest !== packageValue.manifest.combinedDigest ||
    prepared.eventCursor !== packageValue.manifest.coordinate.eventCursor
  ) {
    return false;
  }
  if (packageValue.kind === 'base') {
    return (
      prepared.updateSequence === 0 &&
      prepared.parentDigest === null &&
      value.baseDigest === prepared.digest
    );
  }
  return (
    value.baseDigest === packageValue.manifest.baseDigest &&
    prepared.updateSequence === packageValue.manifest.updateSequence &&
    prepared.parentDigest === packageValue.manifest.parentDigest
  );
}

export function prepareFacilitationAiLineage(
  packageValue: FacilitationTransferPackage,
  options: {
    expectedRaw: string | null;
    preparedAt?: string;
    target?: PresenterStorageLike | null;
    write?: PresentationStorageWrite;
  }
): FacilitationAiLineageWriteResult {
  const preparedAt = options.preparedAt ?? packageValue.manifest.createdAt;
  if (
    !validTimestamp(preparedAt) ||
    !isFacilitationRunCoordinate(packageValue.manifest.coordinate)
  ) {
    return { status: 'invalid' };
  }
  const coordinate = packageValue.manifest.coordinate;
  if (packageValue.kind === 'base') {
    if (options.expectedRaw !== null) return { status: 'conflict' };
    return compareAndSetLineage(
      {
        format: FACILITATION_AI_LINEAGE_FORMAT,
        v: FACILITATION_AI_LINEAGE_VERSION,
        binding: structuredClone(coordinate.binding),
        runId: coordinate.runId,
        revision: 0,
        packId: packageValue.manifest.packId,
        baseDigest: packageValue.manifest.combinedDigest,
        lastUpdateSequence: 0,
        lastUpdateDigest: null,
        lastExportedEventSequence: 0,
        status: 'prepared',
        prepared: {
          kind: 'base',
          digest: packageValue.manifest.combinedDigest,
          updateSequence: 0,
          parentDigest: null,
          eventCursor: coordinate.eventCursor,
          preparedAt,
        },
        lastTransferredAt: null,
        updatedAt: preparedAt,
      },
      null,
      options
    );
  }

  if (options.expectedRaw === null) return { status: 'conflict' };
  const inspected = inspectSerializedFacilitationAiLineage(options.expectedRaw);
  if (inspected.status !== 'ok') return { status: 'invalid' };
  const prior = inspected.value;
  if (
    prior.status !== 'transferred' ||
    !samePresentationRunBinding(prior.binding, coordinate.binding) ||
    prior.runId !== coordinate.runId ||
    prior.packId !== packageValue.manifest.packId ||
    prior.baseDigest !== packageValue.manifest.baseDigest ||
    packageValue.manifest.updateSequence !== prior.lastUpdateSequence + 1 ||
    packageValue.manifest.parentDigest !== (prior.lastUpdateDigest ?? prior.baseDigest) ||
    packageValue.manifest.priorEventCursor !== prior.lastExportedEventSequence ||
    coordinate.eventCursor < prior.lastExportedEventSequence
  ) {
    return { status: 'invalid' };
  }
  return compareAndSetLineage(
    {
      ...prior,
      revision: prior.revision + 1,
      status: 'prepared',
      prepared: {
        kind: 'update',
        digest: packageValue.manifest.combinedDigest,
        updateSequence: packageValue.manifest.updateSequence,
        parentDigest: packageValue.manifest.parentDigest,
        eventCursor: coordinate.eventCursor,
        preparedAt,
      },
      updatedAt: preparedAt,
    },
    options.expectedRaw,
    options
  );
}

export function markFacilitationAiLineageTransferred(
  expectedPreparedRaw: string,
  transferredAt: string,
  options: { target?: PresenterStorageLike | null; write?: PresentationStorageWrite } = {}
): FacilitationAiLineageWriteResult {
  if (!validTimestamp(transferredAt)) return { status: 'invalid' };
  const inspected = inspectSerializedFacilitationAiLineage(expectedPreparedRaw);
  if (
    inspected.status !== 'ok' ||
    inspected.value.status !== 'prepared' ||
    !inspected.value.prepared
  ) {
    return { status: 'invalid' };
  }
  const prior = inspected.value;
  const prepared = prior.prepared!;
  const next: FacilitationAiLineageV1 = {
    ...prior,
    revision: prior.revision + 1,
    lastUpdateSequence:
      prepared.kind === 'update' ? prepared.updateSequence : prior.lastUpdateSequence,
    lastUpdateDigest: prepared.kind === 'update' ? prepared.digest : prior.lastUpdateDigest,
    lastExportedEventSequence: prepared.eventCursor,
    status: 'transferred',
    prepared: null,
    lastTransferredAt: transferredAt,
    updatedAt: transferredAt,
  };
  return compareAndSetLineage(next, expectedPreparedRaw, options);
}

export function writeFacilitationAiLineageForCurrentRun(
  input: {
    scenarioId: string;
    runId: string;
    binding: PresentationRunBinding;
    raw: string;
  },
  options: {
    /** @deprecated Use target; retained for the lifecycle compatibility seam. */
    storage?: PresenterStorageLike | null;
    target?: PresenterStorageLike | null;
    write?: PresentationStorageWrite;
  } = {}
):
  | Exclude<FacilitationAiLineageWriteResult, { status: 'conflict'; value?: never; raw?: never }>
  | { status: 'conflict' } {
  const inspected = inspectSerializedFacilitationAiLineage(input.raw);
  if (
    inspected.status !== 'ok' ||
    inspected.value.runId !== input.runId ||
    inspected.value.binding.scenarioId !== input.scenarioId ||
    !samePresentationRunBinding(inspected.value.binding, input.binding)
  ) {
    return { status: 'invalid' };
  }
  const target =
    options.target !== undefined
      ? options.target
      : options.storage !== undefined
        ? options.storage
        : storage();
  if (!target) return { status: 'write-failed' };
  let expectedRaw: string | null;
  try {
    expectedRaw = target.getItem(facilitationAiLineageStorageKey(input.scenarioId, input.runId));
  } catch {
    return { status: 'write-failed' };
  }
  if (expectedRaw !== null) {
    const existing = inspectSerializedFacilitationAiLineage(expectedRaw);
    if (
      existing.status !== 'ok' ||
      existing.value.runId !== input.runId ||
      !samePresentationRunBinding(existing.value.binding, input.binding)
    ) {
      return { status: 'invalid' };
    }
  }
  return compareAndSetLineage(inspected.value, expectedRaw, { target, write: options.write });
}

export async function resolveFacilitationRunCoordinate(
  scenario: Scenario
): Promise<FacilitationCoordinateReadResult> {
  const resolved = await resolveUsablePresentationRun(scenario);
  if (resolved.status !== 'usable') {
    return { status: resolved.status === 'unavailable' ? 'unavailable' : 'not-ready' };
  }
  const sceneId = resolved.facilitatedPlay.playLog?.steps.at(-1)?.nodeId;
  if (!sceneId) return { status: 'not-ready' };
  return {
    status: 'ok',
    coordinate: {
      binding: structuredClone(resolved.binding),
      runId: resolved.pointer.runId,
      sceneId,
      playRevision: resolved.facilitatedPlay.revision,
      modeStateRevision: resolved.modeState.revision,
      timerRevision: resolved.timer.revision,
      eventRevision: resolved.eventLog.run.revision,
      eventCursor: resolved.eventLog.events.at(-1)?.seq ?? 0,
    },
  };
}

export async function transferPreparedFacilitation(input: {
  scenario: Scenario;
  packageValue: FacilitationTransferPackage;
  expectedPreparedRaw: string;
  confirmProtected?: ConfirmProtectedTransfer;
  /** Live synchronous consent to this exact v2 payload, checked again at the transfer boundary. */
  confirmRunContext?: (packageValue: FacilitationTransferPackage) => boolean;
  /** Live connection/projection/pending-command gate, independent of prepared navigation lock. */
  isReady?: () => boolean;
  transfer(copyText: string): boolean | Promise<boolean>;
  transferredAt?: string;
  target?: PresenterStorageLike | null;
  write?: PresentationStorageWrite;
  resolveCoordinate?: (
    scenario: Scenario
  ) => FacilitationCoordinateReadResult | Promise<FacilitationCoordinateReadResult>;
}): Promise<FacilitationTransferResult> {
  let packageSnapshot: FacilitationTransferPackage;
  let scenarioSnapshot: Scenario;
  try {
    scenarioSnapshot = structuredClone(input.scenario);
    packageSnapshot = structuredClone(input.packageValue);
  } catch {
    return { status: 'invalid-package' };
  }
  const packageInspection = await inspectFacilitationTransferPackage(packageSnapshot);
  if (packageInspection.status !== 'ok') return { status: 'invalid-package' };
  const coordinate = packageInspection.value.manifest.coordinate;
  const target = input.target === undefined ? storage() : input.target;
  if (!target) return { status: 'unavailable' };
  const lineage = readFacilitationAiLineage(
    coordinate.binding.scenarioId,
    coordinate.runId,
    coordinate.binding,
    target
  );
  if (lineage.status === 'none') return { status: 'lineage-missing' };
  if (lineage.status === 'refused-version') return { status: 'lineage-refused-version' };
  if (lineage.status === 'corrupt') return { status: 'lineage-corrupt' };
  if (lineage.status === 'binding-mismatch') return { status: 'lineage-mismatch' };
  if (lineage.status === 'unavailable') return { status: 'unavailable' };
  if (
    lineage.raw !== input.expectedPreparedRaw ||
    !packageCoordinatesMatchLineage(lineage.value, packageInspection.value)
  ) {
    return { status: 'lineage-conflict' };
  }

  const resolveCoordinate = input.resolveCoordinate ?? resolveFacilitationRunCoordinate;
  const resolved = await resolveCoordinate(scenarioSnapshot);
  if (resolved.status !== 'ok') {
    return { status: resolved.status === 'unavailable' ? 'unavailable' : 'stale-coordinate' };
  }
  if (!sameFacilitationRunCoordinate(resolved.coordinate, coordinate)) {
    return { status: 'stale-coordinate' };
  }

  if (packageInspection.value.v === 2) {
    try {
      if (input.confirmRunContext?.(packageInspection.value) !== true)
        return { status: 'confirmation-failed' };
    } catch {
      return { status: 'confirmation-failed' };
    }
  }
  const policy = await applyProtectedTransferPolicy({
    scenarioId: coordinate.binding.scenarioId,
    purpose: 'ai-facilitation',
    confirm: input.confirmProtected,
  });
  if (!policy.ok) return { status: policy.reason };
  let protectedDisclosureConfirmed = policy.protectedSource;

  // Protected confirmation is asynchronous. Re-read the exact run immediately
  // before the transfer so confirmation cannot authorize stale coordinates.
  const transferCoordinate = await resolveCoordinate(scenarioSnapshot);
  if (
    transferCoordinate.status !== 'ok' ||
    !sameFacilitationRunCoordinate(transferCoordinate.coordinate, coordinate)
  ) {
    return {
      status: transferCoordinate.status === 'unavailable' ? 'unavailable' : 'stale-coordinate',
    };
  }

  const finalPolicyInspection = inspectProtectedTransferPolicy(coordinate.binding.scenarioId);
  if (!finalPolicyInspection.ok) return { status: finalPolicyInspection.reason };
  if (finalPolicyInspection.protectedSource && !policy.protectedSource) {
    const elevatedPolicy = await applyProtectedTransferPolicy({
      scenarioId: coordinate.binding.scenarioId,
      purpose: 'ai-facilitation',
      confirm: input.confirmProtected,
      requireProtectedDisclosure: true,
    });
    if (!elevatedPolicy.ok) return { status: elevatedPolicy.reason };
    protectedDisclosureConfirmed = true;
    const confirmedCoordinate = await resolveCoordinate(scenarioSnapshot);
    if (
      confirmedCoordinate.status !== 'ok' ||
      !sameFacilitationRunCoordinate(confirmedCoordinate.coordinate, coordinate)
    ) {
      return {
        status: confirmedCoordinate.status === 'unavailable' ? 'unavailable' : 'stale-coordinate',
      };
    }
  }

  // An elevated confirmation can itself yield to another tab. Make provenance
  // the final synchronous decision before plaintext leaves this browser.
  const transferPolicyInspection = inspectProtectedTransferPolicy(coordinate.binding.scenarioId);
  if (!transferPolicyInspection.ok) return { status: transferPolicyInspection.reason };
  if (transferPolicyInspection.protectedSource && !protectedDisclosureConfirmed) {
    return { status: 'confirmation-failed' };
  }

  if (input.isReady && !input.isReady()) return { status: 'stale-coordinate' };
  const finalLineage = readFacilitationAiLineage(
    coordinate.binding.scenarioId,
    coordinate.runId,
    coordinate.binding,
    target
  );
  if (finalLineage.status !== 'ok' || finalLineage.raw !== input.expectedPreparedRaw)
    return { status: 'lineage-conflict' };
  // No await between this live per-payload decision and invoking copy/manual acknowledgement.
  // A prior protected-source confirmation cannot authorize consent withdrawn while waiting.
  if (packageInspection.value.v === 2) {
    try {
      if (input.confirmRunContext?.(packageInspection.value) !== true)
        return { status: 'confirmation-failed' };
    } catch {
      return { status: 'confirmation-failed' };
    }
  }
  let transferred: boolean;
  try {
    transferred = await input.transfer(packageInspection.value.copyText);
  } catch {
    transferred = false;
  }
  if (!transferred) return { status: 'transfer-failed' };

  const marked = markFacilitationAiLineageTransferred(
    input.expectedPreparedRaw,
    input.transferredAt ?? new Date().toISOString(),
    { target, write: input.write }
  );
  if (marked.status === 'written') {
    return { status: 'transferred', lineage: marked.value, raw: marked.raw };
  }
  if (marked.status === 'ownership-lost') return { status: 'ownership-lost', transferred: true };
  return { status: 'transferred-unrecorded', transferred: true };
}
