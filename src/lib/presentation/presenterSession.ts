import { sameSlidesPosition } from '@/lib/slides/presenterAdapter';
import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import {
  inspectSerializedLogStrict,
  validatePlayLogAgainstScenario,
  type LogReadResult,
  type PlayLog,
} from '@/lib/runtime/playLog';
import { safeSetItem } from '@/lib/safeStorage';
import { isPlayTerminal } from '@/lib/runtime/resultSummary';
import { uuid } from '@/lib/uuid';
import { isCanonicalUuidV4, type Scenario } from '@/types/scenario';
import {
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_CURRENT_MAX_BYTES,
  PRESENTATION_CURRENT_VERSION,
  isPresentationRunBinding,
  inspectSerializedPresentationCurrentRun,
  presentationCurrentRunStorageKey,
  readPresentationCurrentRun,
  samePresentationRunBinding,
  serializePresentationCurrentRun,
  writePresentationOwnedRecord,
  type PresentationCurrentRunV1,
  type PresenterStorageLike,
} from './presentationCurrent';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  clearPresentationRun,
  createPresentationRun,
  listPresentationRuns,
  openPresentationRecorder,
  presentationRunBinding,
  presentationRunIndexStorageKey,
  presentationRunStorageKey,
  inspectSerializedPresentationRun,
  inspectSerializedPresentationRunIndex,
  presentationRouteIdentityFromPlayLog,
  presentationOccurrenceKeyForRoute,
  sceneEnteredData,
  type PresentationEventLog,
  type PresentationRecorder,
  type PresentationRunBinding,
  type PresentationStorageWrite,
} from './presentationEventLog';
export {
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_CURRENT_MAX_BYTES,
  PRESENTATION_CURRENT_VERSION,
  inspectSerializedPresentationCurrentRun,
  isPresentationRunBinding,
  presentationCurrentRunStorageKey,
  presentationRunIsCurrent,
  readPresentationCurrentRun,
  samePresentationRunBinding,
  serializePresentationCurrentRun,
} from './presentationCurrent';
export type {
  PresentationCurrentRunReadResult,
  PresentationCurrentRunV1,
  PresenterStorageLike,
} from './presentationCurrent';

import {
  withPresentationScenarioLock,
  type PresentationLockManagerLike,
} from './presentationScenarioLock';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_MAX_BYTES,
  PRESENTATION_MODE_STATE_VERSION,
  clearPresentationModeState,
  presentationModeStateScenarioPrefix,
  presentationModeStateStorageKey,
  readPresentationModeState,
  serializePresentationModeState,
  type PresentationModeStateV1,
} from './presenterModeState';

export const FACILITATED_PLAY_FORMAT = 'cynario-facilitated-play/1' as const;
export const FACILITATED_PLAY_VERSION = 1 as const;
export const PRESENTATION_TIMER_FORMAT = 'cynario-presentation-timer/1' as const;
export const PRESENTATION_TIMER_VERSION = 1 as const;

export const FACILITATED_PLAY_MAX_BYTES = 1024 * 1024;
export const PRESENTATION_TIMER_MAX_BYTES = 8 * 1024;
export const PRESENTATION_TIMER_MAX_ACCUMULATED_MS = 365 * 24 * 60 * 60 * 1000;
export const PRESENTATION_TIMER_CHECKPOINT_MS = 30_000;

const PLAY_KEY_PREFIX = 'cynario_facilitated_play_run_';
const TIMER_KEY_PREFIX = 'cynario_presentation_timer_run_';
const MAX_TEXT_LENGTH = 1_024;
const encoder = new TextEncoder();

export interface FacilitatedPlayV1 {
  format: typeof FACILITATED_PLAY_FORMAT;
  v: typeof FACILITATED_PLAY_VERSION;
  binding: PresentationRunBinding;
  runId: string;
  revision: number;
  updatedAt: string;
  playLog: PlayLog | null;
}

export interface PresentationTimerV1 {
  format: typeof PRESENTATION_TIMER_FORMAT;
  v: typeof PRESENTATION_TIMER_VERSION;
  scenarioId: string;
  runId: string;
  revision: number;
  accumulatedMs: number;
  runningSince: string | null;
  updatedAt: string;
}

export type PresenterRecordReadResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'none' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'revision-mismatch' }
  | { status: 'unavailable' };

export type FacilitatedPlayReadResult = PresenterRecordReadResult<FacilitatedPlayV1>;
export type PresentationTimerReadResult = PresenterRecordReadResult<PresentationTimerV1>;

export type PresentationRunUnavailableReason =
  | 'storage-unavailable'
  | 'pointer-refused-version'
  | 'pointer-corrupt'
  | 'pointer-binding-mismatch'
  | 'event-index-missing'
  | 'event-index-refused-version'
  | 'event-index-corrupt'
  | 'event-missing'
  | 'event-refused-version'
  | 'event-corrupt'
  | 'event-binding-mismatch'
  | 'event-incomplete'
  | 'play-missing'
  | 'play-refused-version'
  | 'play-corrupt'
  | 'play-binding-mismatch'
  | 'timer-missing'
  | 'timer-refused-version'
  | 'timer-corrupt'
  | 'timer-binding-mismatch'
  | 'mode-missing'
  | 'mode-refused-version'
  | 'mode-corrupt'
  | 'mode-binding-mismatch';

export type UsablePresentationRunResult =
  | { status: 'none'; binding: PresentationRunBinding }
  | {
      status: 'usable';
      binding: PresentationRunBinding;
      pointer: PresentationCurrentRunV1;
      eventLog: PresentationEventLog;
      facilitatedPlay: FacilitatedPlayV1;
      timer: PresentationTimerV1;
      modeState: PresentationModeStateV1;
      completed: boolean;
    }
  | {
      status: 'unavailable';
      binding: PresentationRunBinding;
      reason: PresentationRunUnavailableReason;
      runId?: string;
    };

export interface CreateFacilitatedPresentationOptions {
  runId?: string;
  timestamp?: string;
  write?: PresentationStorageWrite;
  locks?: PresentationLockManagerLike | null;
  signal?: AbortSignal;
}

export type CreateFacilitatedPresentationResult =
  | {
      status: 'created';
      binding: PresentationRunBinding;
      pointer: PresentationCurrentRunV1;
      eventLog: PresentationEventLog;
      facilitatedPlay: FacilitatedPlayV1;
      timer: PresentationTimerV1;
      modeState: PresentationModeStateV1;
    }
  | {
      status:
        | 'already-exists'
        | 'event-index-refused-version'
        | 'event-index-corrupt'
        | 'write-failed'
        | 'unavailable'
        | 'blocked';
      runId?: string;
    };

export type FacilitatedPersistenceFailureReason =
  | 'missing'
  | 'refused-version'
  | 'corrupt'
  | 'revision-mismatch'
  | 'invalid-log'
  | 'size-cap'
  | 'write-failed'
  | 'unavailable'
  | 'ownership-lost';

export interface FacilitatedPersistenceState {
  status: 'durable' | 'failed';
  revision: number;
  reason: FacilitatedPersistenceFailureReason | null;
}

export interface FacilitatedRunPersistence {
  read(scenarioId: string): LogReadResult;
  save(log: PlayLog): boolean;
  clear(scenarioId: string): void;
  snapshot(): FacilitatedPersistenceState;
}

export type OpenFacilitatedRunPersistenceResult =
  | { status: 'ok'; persistence: FacilitatedRunPersistence }
  | Exclude<FacilitatedPlayReadResult, { status: 'ok'; value: FacilitatedPlayV1 }>;

export type OpenUsablePresentationRunResult =
  | {
      status: 'ok';
      run: Extract<UsablePresentationRunResult, { status: 'usable' }>;
      recorder: PresentationRecorder;
      persistence: FacilitatedRunPersistence;
    }
  | Exclude<UsablePresentationRunResult, { status: 'usable' }>
  | { status: 'recorder-unavailable'; reason: string };

export interface PresentationTimerControllerState {
  status: 'durable' | 'failed';
  timer: PresentationTimerV1;
  reason:
    | 'missing'
    | 'refused-version'
    | 'corrupt'
    | 'revision-mismatch'
    | 'write-failed'
    | 'unavailable'
    | 'ownership-lost'
    | null;
}

export interface PresentationTimerController {
  snapshot(): PresentationTimerControllerState;
  elapsedMs(at?: string): number;
  start(at?: string): boolean;
  pause(at?: string): boolean;
  reset(at?: string): boolean;
  checkpoint(at?: string): boolean;
  unload(at?: string): boolean;
}

function storage(): PresenterStorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function encodeKeyPart(value: string): string {
  return encodeURIComponent(value);
}

export function facilitatedPlayStorageKey(scenarioId: string, runId: string): string {
  return `${PLAY_KEY_PREFIX}${encodeKeyPart(scenarioId)}::${encodeKeyPart(runId)}`;
}

export function presentationTimerStorageKey(scenarioId: string, runId: string): string {
  return `${TIMER_KEY_PREFIX}${encodeKeyPart(scenarioId)}::${encodeKeyPart(runId)}`;
}

function facilitatedPlayPrefix(scenarioId: string): string {
  return `${PLAY_KEY_PREFIX}${encodeKeyPart(scenarioId)}::`;
}

function presentationTimerPrefix(scenarioId: string): string {
  return `${TIMER_KEY_PREFIX}${encodeKeyPart(scenarioId)}::`;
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

function validText(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT_LENGTH)
    return false;
  return !Array.from(value).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function versionStatus(
  value: unknown,
  format: string,
  version: number
): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object) return 'corrupt';
  if (typeof object.format === 'string' && object.format !== format) return 'future';
  if (typeof object.v === 'number' && object.v !== version) return 'future';
  return object.format === format && object.v === version ? 'known' : 'corrupt';
}

function parseBounded(raw: string, maxBytes: number): unknown | null {
  if (utf8Bytes(raw) > maxBytes) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

export function serializeFacilitatedPlay(value: FacilitatedPlayV1): string {
  return canonicalJson(jsonValue(value));
}

export function serializePresentationTimer(value: PresentationTimerV1): string {
  return canonicalJson(jsonValue(value));
}

function validFacilitatedPlayShape(value: unknown): value is FacilitatedPlayV1 {
  const envelope = record(value);
  if (
    !envelope ||
    !exactKeys(envelope, ['format', 'v', 'binding', 'runId', 'revision', 'updatedAt', 'playLog']) ||
    envelope.format !== FACILITATED_PLAY_FORMAT ||
    envelope.v !== FACILITATED_PLAY_VERSION ||
    !isPresentationRunBinding(envelope.binding) ||
    !isCanonicalUuidV4(envelope.runId) ||
    !validNonNegativeInteger(envelope.revision) ||
    !validTimestamp(envelope.updatedAt)
  ) {
    return false;
  }
  if (envelope.playLog === null) return true;
  let raw: string;
  try {
    raw = canonicalJson(jsonValue(envelope.playLog));
  } catch {
    return false;
  }
  return inspectSerializedLogStrict(raw).status === 'ok';
}

export function inspectSerializedFacilitatedPlay(
  raw: string
): Exclude<FacilitatedPlayReadResult, { status: 'none' | 'revision-mismatch' | 'unavailable' }> {
  const parsed = parseBounded(raw, FACILITATED_PLAY_MAX_BYTES);
  if (parsed === null) return { status: 'corrupt' };
  const status = versionStatus(parsed, FACILITATED_PLAY_FORMAT, FACILITATED_PLAY_VERSION);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validFacilitatedPlayShape(parsed)
    ? { status: 'ok', value: parsed }
    : { status: 'corrupt' };
}

function validPresentationTimer(value: unknown): value is PresentationTimerV1 {
  const timer = record(value);
  return !!(
    timer &&
    exactKeys(timer, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'revision',
      'accumulatedMs',
      'runningSince',
      'updatedAt',
    ]) &&
    timer.format === PRESENTATION_TIMER_FORMAT &&
    timer.v === PRESENTATION_TIMER_VERSION &&
    validText(timer.scenarioId) &&
    isCanonicalUuidV4(timer.runId) &&
    validNonNegativeInteger(timer.revision) &&
    validNonNegativeInteger(timer.accumulatedMs) &&
    (timer.accumulatedMs as number) <= PRESENTATION_TIMER_MAX_ACCUMULATED_MS &&
    (timer.runningSince === null || validTimestamp(timer.runningSince)) &&
    validTimestamp(timer.updatedAt)
  );
}

export function inspectSerializedPresentationTimer(
  raw: string
): Exclude<PresentationTimerReadResult, { status: 'none' | 'revision-mismatch' | 'unavailable' }> {
  const parsed = parseBounded(raw, PRESENTATION_TIMER_MAX_BYTES);
  if (parsed === null) return { status: 'corrupt' };
  const status = versionStatus(parsed, PRESENTATION_TIMER_FORMAT, PRESENTATION_TIMER_VERSION);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validPresentationTimer(parsed)
    ? { status: 'ok', value: parsed }
    : { status: 'corrupt' };
}

function rawFrom(
  target: PresenterStorageLike | null,
  key: string
): { status: 'ok'; raw: string | null } | { status: 'unavailable' } {
  if (!target) return { status: 'unavailable' };
  try {
    return { status: 'ok', raw: target.getItem(key) };
  } catch {
    return { status: 'unavailable' };
  }
}

export function readFacilitatedPlay(
  scenarioId: string,
  runId: string,
  expectedBinding?: PresentationRunBinding,
  scenario?: Scenario,
  target: PresenterStorageLike | null = storage()
): FacilitatedPlayReadResult {
  const read = rawFrom(target, facilitatedPlayStorageKey(scenarioId, runId));
  if (read.status !== 'ok') return read;
  if (read.raw === null) return { status: 'none' };
  const inspected = inspectSerializedFacilitatedPlay(read.raw);
  if (inspected.status !== 'ok') return inspected;
  const envelope = inspected.value;
  if (envelope.binding.scenarioId !== scenarioId || envelope.runId !== runId) {
    return { status: 'corrupt' };
  }
  if (expectedBinding && !samePresentationRunBinding(envelope.binding, expectedBinding)) {
    return { status: 'revision-mismatch' };
  }
  if (
    scenario &&
    envelope.playLog &&
    (envelope.playLog.scenarioId !== scenario.id ||
      (expectedBinding !== undefined &&
        envelope.playLog.scenarioModified !== expectedBinding.scenarioModified) ||
      !validatePlayLogAgainstScenario(scenario, envelope.playLog))
  ) {
    return { status: 'corrupt' };
  }
  return inspected;
}

export function readPresentationTimer(
  scenarioId: string,
  runId: string,
  target: PresenterStorageLike | null = storage()
): PresentationTimerReadResult {
  const read = rawFrom(target, presentationTimerStorageKey(scenarioId, runId));
  if (read.status !== 'ok') return read;
  if (read.raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresentationTimer(read.raw);
  if (inspected.status !== 'ok') return inspected;
  return inspected.value.scenarioId === scenarioId && inspected.value.runId === runId
    ? inspected
    : { status: 'revision-mismatch' };
}

function writeRecord(
  key: string,
  raw: string,
  maxBytes: number,
  write: PresentationStorageWrite = safeSetItem
): boolean {
  return utf8Bytes(raw) <= maxBytes && write(key, raw);
}

function removeExact(target: PresenterStorageLike | null, key: string): void {
  try {
    target?.removeItem(key);
  } catch {
    // Explicit cleanup is best effort.
  }
}

function cleanupPartialRun(scenarioId: string, runId: string): void {
  const target = storage();
  removeExact(target, facilitatedPlayStorageKey(scenarioId, runId));
  removeExact(target, presentationTimerStorageKey(scenarioId, runId));
  clearPresentationModeState(scenarioId, runId, target);
  clearPresentationRun(scenarioId, runId);
}

function normalizedTimestamp(value?: string): string | null {
  const timestamp = value ?? new Date().toISOString();
  return validTimestamp(timestamp) ? timestamp : null;
}

async function createFacilitatedPresentationRunUnlocked(
  scenario: Scenario,
  options: CreateFacilitatedPresentationOptions,
  serialized: boolean
): Promise<CreateFacilitatedPresentationResult> {
  const runId = options.runId ?? uuid();
  const timestamp = normalizedTimestamp(options.timestamp);
  if (!isCanonicalUuidV4(runId) || !timestamp) return { status: 'write-failed' };
  const target = storage();
  if (!target) return { status: 'unavailable' };
  const pointerKey = presentationCurrentRunStorageKey(scenario.id);
  const priorPointer = rawFrom(target, pointerKey);
  if (priorPointer.status !== 'ok') return { status: 'unavailable' };
  const write = options.write ?? safeSetItem;

  const event = await createPresentationRun(scenario, { runId, timestamp, write });
  if (event.status !== 'created') {
    if (event.status === 'index-refused-version') return { status: 'event-index-refused-version' };
    if (event.status === 'index-corrupt') return { status: 'event-index-corrupt' };
    return event.status === 'already-exists'
      ? { status: 'already-exists', runId: event.runId }
      : { status: event.status };
  }

  const binding = event.log.binding;
  const facilitatedPlay: FacilitatedPlayV1 = {
    format: FACILITATED_PLAY_FORMAT,
    v: FACILITATED_PLAY_VERSION,
    binding,
    runId,
    revision: 0,
    updatedAt: timestamp,
    playLog: null,
  };
  if (
    !writeRecord(
      facilitatedPlayStorageKey(scenario.id, runId),
      serializeFacilitatedPlay(facilitatedPlay),
      FACILITATED_PLAY_MAX_BYTES,
      write
    )
  ) {
    cleanupPartialRun(scenario.id, runId);
    return { status: 'write-failed' };
  }

  const timer: PresentationTimerV1 = {
    format: PRESENTATION_TIMER_FORMAT,
    v: PRESENTATION_TIMER_VERSION,
    scenarioId: scenario.id,
    runId,
    revision: 0,
    accumulatedMs: 0,
    runningSince: null,
    updatedAt: timestamp,
  };
  if (
    !writeRecord(
      presentationTimerStorageKey(scenario.id, runId),
      serializePresentationTimer(timer),
      PRESENTATION_TIMER_MAX_BYTES,
      write
    )
  ) {
    cleanupPartialRun(scenario.id, runId);
    return { status: 'write-failed' };
  }

  const modeState: PresentationModeStateV1 = {
    format: PRESENTATION_MODE_STATE_FORMAT,
    v: PRESENTATION_MODE_STATE_VERSION,
    binding,
    runId,
    revision: 0,
    updatedAt: timestamp,
    state: null,
  };
  if (
    !writeRecord(
      presentationModeStateStorageKey(scenario.id, runId),
      serializePresentationModeState(modeState),
      PRESENTATION_MODE_STATE_MAX_BYTES,
      write
    )
  ) {
    cleanupPartialRun(scenario.id, runId);
    return { status: 'write-failed' };
  }

  if (!serialized) {
    const currentPointer = rawFrom(target, pointerKey);
    if (currentPointer.status !== 'ok') {
      cleanupPartialRun(scenario.id, runId);
      return { status: 'unavailable' };
    }
    if (currentPointer.raw !== priorPointer.raw) {
      cleanupPartialRun(scenario.id, runId);
      return { status: 'blocked' };
    }
    const indexed = listPresentationRuns(scenario.id);
    if (
      indexed.status !== 'ok' ||
      !indexed.runs.some((entry) => entry.status === 'ok' && entry.summary.runId === runId)
    ) {
      cleanupPartialRun(scenario.id, runId);
      return { status: 'blocked' };
    }
  }

  const pointer: PresentationCurrentRunV1 = {
    format: PRESENTATION_CURRENT_FORMAT,
    v: PRESENTATION_CURRENT_VERSION,
    binding,
    runId,
    selectedAt: timestamp,
  };
  const pointerRaw = serializePresentationCurrentRun(pointer);
  if (
    !writeRecord(
      presentationCurrentRunStorageKey(scenario.id),
      pointerRaw,
      PRESENTATION_CURRENT_MAX_BYTES,
      write
    )
  ) {
    cleanupPartialRun(scenario.id, runId);
    return { status: 'write-failed' };
  }

  if (!serialized) {
    const selected = rawFrom(target, pointerKey);
    const indexed = listPresentationRuns(scenario.id);
    const indexOwnsRun =
      indexed.status === 'ok' &&
      indexed.runs.some((entry) => entry.status === 'ok' && entry.summary.runId === runId);
    if (selected.status !== 'ok' || selected.raw !== pointerRaw || !indexOwnsRun) {
      if (selected.status === 'ok' && selected.raw === pointerRaw) {
        try {
          if (priorPointer.raw === null) target.removeItem(pointerKey);
          else target.setItem(pointerKey, priorPointer.raw);
          if (target.getItem(pointerKey) !== priorPointer.raw)
            throw new Error('pointer restore failed');
        } catch {
          cleanupPartialRun(scenario.id, runId);
          return { status: 'unavailable' };
        }
      }
      cleanupPartialRun(scenario.id, runId);
      return selected.status === 'ok' ? { status: 'blocked' } : { status: 'unavailable' };
    }
  }

  return {
    status: 'created',
    binding,
    pointer,
    eventLog: event.log,
    facilitatedPlay,
    timer,
    modeState,
  };
}

export async function createFacilitatedPresentationRun(
  scenario: Scenario,
  options: CreateFacilitatedPresentationOptions = {}
): Promise<CreateFacilitatedPresentationResult> {
  const locked = await withPresentationScenarioLock(
    scenario.id,
    ({ serialized }) => createFacilitatedPresentationRunUnlocked(scenario, options, serialized),
    { locks: options.locks, signal: options.signal }
  );
  return locked.status === 'ok' ? locked.value : { status: 'blocked' };
}

function completedPlay(scenario: Scenario, playLog: PlayLog | null): boolean {
  if (!playLog) return false;
  const currentId = playLog.steps.at(-1)?.nodeId;
  return !!currentId && isPlayTerminal(scenario, currentId);
}

type ResumeFreshnessCheck = () => PresentationRunUnavailableReason | null;
const resumeFreshness = new WeakMap<object, ResumeFreshnessCheck>();

/** Pin presence and bytes before hashing; these checks never repair the selected run. */
function pinResumeSources(sourceScenario: Scenario): {
  scenario: Scenario;
  source: PresenterStorageLike;
  check: ResumeFreshnessCheck;
} {
  const scenarioToken = JSON.stringify(sourceScenario);
  const scenario = JSON.parse(scenarioToken) as Scenario;
  const target = storage();
  const tokens = new Map<
    string,
    { raw: string | null; reason: PresentationRunUnavailableReason }
  >();
  let unavailable = false;
  const pin = (key: string, reason: PresentationRunUnavailableReason): string | null => {
    const read = rawFrom(target, key);
    if (read.status !== 'ok') {
      unavailable = true;
      return null;
    }
    tokens.set(key, { raw: read.raw, reason });
    return read.raw;
  };
  const pointer = pin(presentationCurrentRunStorageKey(scenario.id), 'pointer-binding-mismatch');
  pin(presentationRunIndexStorageKey(scenario.id), 'event-index-corrupt');
  const selected = pointer === null ? null : inspectSerializedPresentationCurrentRun(pointer);
  if (selected?.status === 'ok') {
    const runId = selected.value.runId;
    pin(presentationRunStorageKey(scenario.id, runId), 'event-corrupt');
    pin(facilitatedPlayStorageKey(scenario.id, runId), 'play-corrupt');
    pin(presentationTimerStorageKey(scenario.id, runId), 'timer-corrupt');
    pin(presentationModeStateStorageKey(scenario.id, runId), 'mode-corrupt');
  }
  const refuseWrite = () => {
    throw new Error('Presentation resume snapshot is read-only.');
  };
  const source = Object.freeze({
    getItem(key: string): string | null {
      const token = tokens.get(key);
      if (unavailable || !token) throw new Error('Presentation resume source is unavailable.');
      return token.raw;
    },
    get length() {
      return tokens.size;
    },
    key(index: number): string | null {
      return [...tokens.keys()][index] ?? null;
    },
    setItem: refuseWrite,
    removeItem: refuseWrite,
    clear: refuseWrite,
  });
  return {
    scenario,
    source,
    check() {
      if (unavailable || !target || storage() !== target) return 'storage-unavailable';
      try {
        if (JSON.stringify(sourceScenario) !== scenarioToken) return 'pointer-binding-mismatch';
      } catch {
        return 'pointer-binding-mismatch';
      }
      for (const [key, token] of tokens) {
        const read = rawFrom(target, key);
        if (read.status !== 'ok') return 'storage-unavailable';
        if (read.raw !== token.raw) return token.reason;
      }
      return null;
    },
  };
}

export async function resolveUsablePresentationRun(
  sourceScenario: Scenario
): Promise<UsablePresentationRunResult> {
  const pinned = pinResumeSources(sourceScenario);
  const scenario = pinned.scenario;
  const binding = await presentationRunBinding(scenario);
  const changedAfterBinding = pinned.check();
  if (changedAfterBinding) {
    return { status: 'unavailable', binding, reason: changedAfterBinding };
  }
  const pointerRaw = pinned.source.getItem(presentationCurrentRunStorageKey(scenario.id));
  const pointer =
    pointerRaw === null
      ? { status: 'none' as const }
      : inspectSerializedPresentationCurrentRun(pointerRaw);
  if (pointer.status === 'none') return { status: 'none', binding };
  if (pointer.status !== 'ok') {
    return {
      status: 'unavailable',
      binding,
      reason: pointer.status === 'refused-version' ? 'pointer-refused-version' : 'pointer-corrupt',
    };
  }
  if (!samePresentationRunBinding(pointer.value.binding, binding)) {
    return { status: 'unavailable', binding, reason: 'pointer-binding-mismatch' };
  }
  const runId = pointer.value.runId;

  const indexRaw = pinned.source.getItem(presentationRunIndexStorageKey(scenario.id));
  if (indexRaw === null) {
    return { status: 'unavailable', binding, runId, reason: 'event-index-missing' };
  }
  const indexed = inspectSerializedPresentationRunIndex(indexRaw);
  if (indexed.status !== 'ok') {
    return {
      status: 'unavailable',
      binding,
      runId,
      reason:
        indexed.status === 'refused-version'
          ? 'event-index-refused-version'
          : 'event-index-corrupt',
    };
  }
  if (indexed.index.scenarioId !== scenario.id) {
    return { status: 'unavailable', binding, runId, reason: 'event-index-corrupt' };
  }
  if (!indexed.index.runIds.includes(runId)) {
    return { status: 'unavailable', binding, runId, reason: 'event-index-missing' };
  }
  const eventRaw = pinned.source.getItem(presentationRunStorageKey(scenario.id, runId));
  const event =
    eventRaw === null ? { status: 'none' as const } : inspectSerializedPresentationRun(eventRaw);
  // The old selected-index eligibility check also required an identifiable, valid body.
  if (
    event.status !== 'ok' ||
    event.log.binding.scenarioId !== scenario.id ||
    event.log.run.id !== runId
  ) {
    return { status: 'unavailable', binding, runId, reason: 'event-index-missing' };
  }
  if (!samePresentationRunBinding(event.log.binding, binding)) {
    return { status: 'unavailable', binding, runId, reason: 'event-binding-mismatch' };
  }
  if (event.log.format !== PRESENTATION_EVENT_LOG_FORMAT) {
    return { status: 'unavailable', binding, runId, reason: 'event-refused-version' };
  }
  if (event.log.incomplete) {
    return { status: 'unavailable', binding, runId, reason: 'event-incomplete' };
  }

  const play = readFacilitatedPlay(scenario.id, runId, binding, scenario, pinned.source);
  if (play.status !== 'ok') {
    const reason =
      play.status === 'none'
        ? 'play-missing'
        : play.status === 'refused-version'
          ? 'play-refused-version'
          : play.status === 'revision-mismatch'
            ? 'play-binding-mismatch'
            : play.status === 'unavailable'
              ? 'storage-unavailable'
              : 'play-corrupt';
    return { status: 'unavailable', binding, runId, reason };
  }

  const timer = readPresentationTimer(scenario.id, runId, pinned.source);
  if (timer.status !== 'ok') {
    const reason =
      timer.status === 'none'
        ? 'timer-missing'
        : timer.status === 'refused-version'
          ? 'timer-refused-version'
          : timer.status === 'revision-mismatch'
            ? 'timer-binding-mismatch'
            : timer.status === 'unavailable'
              ? 'storage-unavailable'
              : 'timer-corrupt';
    return { status: 'unavailable', binding, runId, reason };
  }

  const modeState = readPresentationModeState(
    scenario,
    binding,
    runId,
    play.value.playLog,
    pinned.source
  );
  if (modeState.status !== 'ok') {
    const reason =
      modeState.status === 'none'
        ? 'mode-missing'
        : modeState.status === 'refused-version'
          ? 'mode-refused-version'
          : modeState.status === 'binding-mismatch'
            ? 'mode-binding-mismatch'
            : modeState.status === 'unavailable'
              ? 'storage-unavailable'
              : 'mode-corrupt';
    return { status: 'unavailable', binding, runId, reason };
  }

  const log = play.value.playLog;
  const latest = event.log.events.at(-1);
  const pristine =
    log === null &&
    play.value.revision === 0 &&
    !latest &&
    event.log.run.revision === 0 &&
    modeState.value.state === null &&
    modeState.value.revision === 0;
  if (!pristine) {
    const route = log ? presentationRouteIdentityFromPlayLog(log) : null;
    if (!route || !latest) {
      return { status: 'unavailable', binding, runId, reason: 'event-corrupt' };
    }
    let occurrenceKey: PresentationRunBinding['contentFingerprint'];
    try {
      occurrenceKey = await presentationOccurrenceKeyForRoute(route);
    } catch {
      return { status: 'unavailable', binding, runId, reason: 'event-corrupt' };
    }
    const changedAfterOccurrence = pinned.check();
    if (changedAfterOccurrence) {
      return { status: 'unavailable', binding, runId, reason: changedAfterOccurrence };
    }
    const entered = event.log.events.find(
      (entry) => entry.occurrenceId === latest.occurrenceId && entry.type === 'scene.entered'
    );
    const node = scenario.nodes.find((entry) => entry.id === log!.steps.at(-1)?.nodeId);
    if (
      latest.occurrenceKey !== occurrenceKey ||
      !node ||
      !entered ||
      entered.type !== 'scene.entered' ||
      entered.data.sceneId !== node.id ||
      entered.data.sceneMode !== sceneEnteredData(node).sceneMode
    ) {
      return { status: 'unavailable', binding, runId, reason: 'event-corrupt' };
    }
    if (node.data.sceneMode === 'slides') {
      const savedMode = modeState.value.state;
      if (
        !savedMode ||
        latest.type !== 'slide.shown' ||
        latest.data.sceneId !== savedMode.sceneId ||
        !sameSlidesPosition(latest.data.position, savedMode.position)
      ) {
        return { status: 'unavailable', binding, runId, reason: 'mode-corrupt' };
      }
    }
  }
  const result: Extract<UsablePresentationRunResult, { status: 'usable' }> = {
    status: 'usable',
    binding,
    pointer: pointer.value,
    eventLog: event.log,
    facilitatedPlay: play.value,
    timer: timer.value,
    modeState: modeState.value,
    completed: completedPlay(scenario, log),
  };
  const changedBeforeReturn = pinned.check();
  if (changedBeforeReturn) {
    return { status: 'unavailable', binding, runId, reason: changedBeforeReturn };
  }
  resumeFreshness.set(result, pinned.check);
  return result;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function logIsStrictForScenario(
  scenario: Scenario,
  binding: PresentationRunBinding,
  log: PlayLog
): boolean {
  if (log.scenarioId !== scenario.id || log.scenarioModified !== binding.scenarioModified)
    return false;
  let raw: string;
  try {
    raw = canonicalJson(jsonValue(log));
  } catch {
    return false;
  }
  return (
    inspectSerializedLogStrict(raw).status === 'ok' && validatePlayLogAgainstScenario(scenario, log)
  );
}

function persistenceFailure(
  state: FacilitatedPersistenceState,
  reason: FacilitatedPersistenceFailureReason
): void {
  state.status = 'failed';
  state.reason = reason;
}

export function openFacilitatedRunPersistence(
  scenario: Scenario,
  binding: PresentationRunBinding,
  runId: string,
  options: { write?: PresentationStorageWrite } = {}
): OpenFacilitatedRunPersistenceResult {
  const initial = readFacilitatedPlay(scenario.id, runId, binding, scenario);
  if (initial.status !== 'ok') return initial;
  return createFacilitatedRunPersistence(scenario, binding, runId, initial.value, options);
}

function createFacilitatedRunPersistence(
  scenario: Scenario,
  binding: PresentationRunBinding,
  runId: string,
  initial: FacilitatedPlayV1,
  options: { write?: PresentationStorageWrite }
): Extract<OpenFacilitatedRunPersistenceResult, { status: 'ok' }> {
  const write = options.write ?? safeSetItem;
  const state: FacilitatedPersistenceState = {
    status: 'durable',
    revision: initial.revision,
    reason: null,
  };

  function current(): FacilitatedPlayV1 | null {
    const read = readFacilitatedPlay(scenario.id, runId, binding, scenario);
    if (read.status !== 'ok') {
      persistenceFailure(
        state,
        read.status === 'none'
          ? 'missing'
          : read.status === 'refused-version'
            ? 'refused-version'
            : read.status === 'revision-mismatch'
              ? 'revision-mismatch'
              : read.status === 'unavailable'
                ? 'unavailable'
                : 'corrupt'
      );
      return null;
    }
    if (read.value.revision !== state.revision) {
      persistenceFailure(state, 'revision-mismatch');
      return null;
    }
    return read.value;
  }

  function persist(playLog: PlayLog | null): boolean {
    if (state.status === 'failed') return false;
    const existing = current();
    if (!existing) return false;
    const next: FacilitatedPlayV1 = {
      ...existing,
      revision: existing.revision + 1,
      updatedAt: new Date().toISOString(),
      playLog: playLog ? clone(playLog) : null,
    };
    const raw = serializeFacilitatedPlay(next);
    if (utf8Bytes(raw) > FACILITATED_PLAY_MAX_BYTES) {
      persistenceFailure(state, 'size-cap');
      return false;
    }
    const persisted = writePresentationOwnedRecord(
      scenario.id,
      runId,
      binding,
      facilitatedPlayStorageKey(scenario.id, runId),
      raw,
      { write }
    );
    if (persisted.status !== 'written') {
      persistenceFailure(
        state,
        persisted.status === 'ownership-lost' ? 'ownership-lost' : 'write-failed'
      );
      return false;
    }
    state.revision = next.revision;
    return true;
  }

  const persistence: FacilitatedRunPersistence = {
    read(scenarioId) {
      if (scenarioId !== scenario.id) return { status: 'corrupt' };
      const read = readFacilitatedPlay(scenario.id, runId, binding, scenario);
      if (read.status === 'none') return { status: 'none' };
      if (read.status === 'refused-version') return { status: 'refused-version' };
      if (read.status !== 'ok') return { status: 'corrupt' };
      return read.value.playLog
        ? { status: 'ok', log: clone(read.value.playLog) }
        : { status: 'none' };
    },
    save(log) {
      if (!logIsStrictForScenario(scenario, binding, log)) {
        persistenceFailure(state, 'invalid-log');
        return false;
      }
      return persist(log);
    },
    clear(scenarioId) {
      if (scenarioId !== scenario.id) {
        persistenceFailure(state, 'corrupt');
        return;
      }
      persist(null);
    },
    snapshot: () => clone(state),
  };
  return { status: 'ok', persistence };
}

export async function openUsablePresentationRun(
  scenario: Scenario,
  options: { writePlay?: PresentationStorageWrite; writeEvents?: PresentationStorageWrite } = {}
): Promise<OpenUsablePresentationRunResult> {
  const run = await resolveUsablePresentationRun(scenario);
  if (run.status !== 'usable') return run;
  const check = resumeFreshness.get(run);
  const changedBeforeOpen = check?.() ?? (check ? null : 'event-corrupt');
  if (changedBeforeOpen) {
    return {
      status: 'unavailable',
      binding: run.binding,
      runId: run.pointer.runId,
      reason: changedBeforeOpen,
    };
  }
  const openedRecorder = await openPresentationRecorder(scenario, run.pointer.runId, {
    write: options.writeEvents,
    requireCurrentOwnership: true,
  });
  const changedAfterOpen = check!();
  if (changedAfterOpen) {
    return {
      status: 'unavailable',
      binding: run.binding,
      runId: run.pointer.runId,
      reason: changedAfterOpen,
    };
  }
  if (openedRecorder.status !== 'ok') {
    return { status: 'recorder-unavailable', reason: openedRecorder.status };
  }
  try {
    if (
      canonicalJson(jsonValue(openedRecorder.recorder.snapshot())) !==
      canonicalJson(jsonValue(run.eventLog))
    ) {
      return {
        status: 'unavailable',
        binding: run.binding,
        runId: run.pointer.runId,
        reason: 'event-corrupt',
      };
    }
  } catch {
    return {
      status: 'unavailable',
      binding: run.binding,
      runId: run.pointer.runId,
      reason: 'event-corrupt',
    };
  }
  const openedPersistence = createFacilitatedRunPersistence(
    scenario,
    run.binding,
    run.pointer.runId,
    run.facilitatedPlay,
    { write: options.writePlay }
  );
  const changedBeforeReturn = check!();
  if (changedBeforeReturn) {
    return {
      status: 'unavailable',
      binding: run.binding,
      runId: run.pointer.runId,
      reason: changedBeforeReturn,
    };
  }
  return {
    status: 'ok',
    run,
    recorder: openedRecorder.recorder,
    persistence: openedPersistence.persistence,
  };
}

function timerDelta(timer: PresentationTimerV1, at: string): number {
  if (timer.runningSince === null) return 0;
  const delta = Date.parse(at) - Date.parse(timer.runningSince);
  if (!Number.isFinite(delta)) return 0;
  return Math.max(0, Math.min(delta, PRESENTATION_TIMER_MAX_ACCUMULATED_MS));
}

export function presentationTimerElapsedMs(
  timer: PresentationTimerV1,
  at = new Date().toISOString()
): number {
  if (!validTimestamp(at)) return timer.accumulatedMs;
  return Math.min(
    PRESENTATION_TIMER_MAX_ACCUMULATED_MS,
    timer.accumulatedMs + timerDelta(timer, at)
  );
}

export function openPresentationTimer(
  scenarioId: string,
  runId: string,
  options: { write?: PresentationStorageWrite } = {}
):
  | { status: 'ok'; controller: PresentationTimerController }
  | { status: 'ownership-lost' }
  | Exclude<PresentationTimerReadResult, { status: 'ok'; value: PresentationTimerV1 }> {
  const initial = readPresentationTimer(scenarioId, runId);
  if (initial.status !== 'ok') return initial;
  const owner = readPresentationCurrentRun(scenarioId);
  if (owner.status !== 'ok' || owner.value.runId !== runId) return { status: 'ownership-lost' };
  const ownerBinding = owner.value.binding;
  const write = options.write ?? safeSetItem;
  let state: PresentationTimerControllerState = {
    status: 'durable',
    timer: clone(initial.value),
    reason: null,
  };

  function fail(reason: PresentationTimerControllerState['reason']): false {
    state = { ...state, status: 'failed', reason };
    return false;
  }

  function update(
    at: string,
    transform: (current: PresentationTimerV1) => PresentationTimerV1 | null
  ): boolean {
    if (state.status === 'failed' || !validTimestamp(at)) return false;
    const current = readPresentationTimer(scenarioId, runId);
    if (current.status !== 'ok') {
      return fail(
        current.status === 'none'
          ? 'missing'
          : current.status === 'refused-version'
            ? 'refused-version'
            : current.status === 'revision-mismatch'
              ? 'revision-mismatch'
              : current.status === 'unavailable'
                ? 'unavailable'
                : 'corrupt'
      );
    }
    if (current.value.revision !== state.timer.revision) return fail('revision-mismatch');
    const next = transform(current.value);
    if (!next) return true;
    const raw = serializePresentationTimer(next);
    if (utf8Bytes(raw) > PRESENTATION_TIMER_MAX_BYTES) return fail('write-failed');
    const persisted = writePresentationOwnedRecord(
      scenarioId,
      runId,
      ownerBinding,
      presentationTimerStorageKey(scenarioId, runId),
      raw,
      { write }
    );
    if (persisted.status !== 'written') {
      return fail(persisted.status === 'ownership-lost' ? 'ownership-lost' : 'write-failed');
    }
    state = { status: 'durable', timer: clone(next), reason: null };
    return true;
  }

  const controller: PresentationTimerController = {
    snapshot: () => clone(state),
    elapsedMs: (at) => presentationTimerElapsedMs(state.timer, at),
    start(at = new Date().toISOString()) {
      return update(at, (current) =>
        current.runningSince
          ? null
          : {
              ...current,
              revision: current.revision + 1,
              runningSince: at,
              updatedAt: at,
            }
      );
    },
    pause(at = new Date().toISOString()) {
      return update(at, (current) =>
        current.runningSince === null
          ? null
          : {
              ...current,
              revision: current.revision + 1,
              accumulatedMs: presentationTimerElapsedMs(current, at),
              runningSince: null,
              updatedAt: at,
            }
      );
    },
    reset(at = new Date().toISOString()) {
      return update(at, (current) => ({
        ...current,
        revision: current.revision + 1,
        accumulatedMs: 0,
        runningSince: null,
        updatedAt: at,
      }));
    },
    checkpoint(at = new Date().toISOString()) {
      return update(at, (current) =>
        current.runningSince === null
          ? null
          : {
              ...current,
              revision: current.revision + 1,
              accumulatedMs: presentationTimerElapsedMs(current, at),
              runningSince: at,
              updatedAt: at,
            }
      );
    },
    unload(at = new Date().toISOString()) {
      return controller.checkpoint(at);
    },
  };
  return { status: 'ok', controller };
}

function collectPrefixKeys(target: PresenterStorageLike, prefixes: readonly string[]): string[] {
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key && prefixes.some((prefix) => key.startsWith(prefix))) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

export function clearPresenterSessionSidecars(
  scenarioId: string,
  target: PresenterStorageLike | null = storage()
): number {
  if (!target) return 0;
  const exact = presentationCurrentRunStorageKey(scenarioId);
  const keys = collectPrefixKeys(target, [
    facilitatedPlayPrefix(scenarioId),
    presentationTimerPrefix(scenarioId),
    presentationModeStateScenarioPrefix(scenarioId),
  ]);
  try {
    if (target.getItem(exact) !== null) keys.push(exact);
    for (const key of new Set(keys)) target.removeItem(key);
    return new Set(keys).size;
  } catch {
    return 0;
  }
}

export { listPresentationRuns as listPresentationEventRuns };
