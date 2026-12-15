import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { validatePlayLogAgainstScenario, type PlayLog } from '@/lib/runtime/playLog';
import { safeSetItem } from '@/lib/safeStorage';
import {
  isSlidesPosition,
  isSlidesPositionInDeck,
  sameSlidesPosition,
  type SlidesPosition,
} from '@/lib/slides/presenterAdapter';
import { parseDeck } from '@/lib/slides/parseDeck';
import { isCanonicalUuidV4, type Scenario } from '@/types/scenario';
import { writePresentationOwnedRecord } from './presentationCurrent';
import type { PresentationRunBinding, PresentationStorageWrite } from './presentationEventLog';
import type { PresenterStorageLike } from './presenterSession';

export const PRESENTATION_MODE_STATE_FORMAT = 'cynario-presentation-mode-state/1' as const;
export const PRESENTATION_MODE_STATE_VERSION = 1 as const;
export const PRESENTATION_MODE_STATE_MAX_BYTES = 8 * 1024;

const MODE_STATE_KEY_PREFIX = 'cynario_presentation_mode_state_run_';
const MAX_TEXT_LENGTH = 1_024;
const encoder = new TextEncoder();

export interface PresentationSlidesModeState {
  mode: 'slides';
  sceneId: string;
  position: SlidesPosition;
}

export interface PresentationModeStateV1 {
  format: typeof PRESENTATION_MODE_STATE_FORMAT;
  v: typeof PRESENTATION_MODE_STATE_VERSION;
  binding: PresentationRunBinding;
  runId: string;
  revision: number;
  updatedAt: string;
  state: PresentationSlidesModeState | null;
}

export type PresentationModeStateReadResult =
  | { status: 'ok'; value: PresentationModeStateV1 }
  | { status: 'none' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'binding-mismatch' }
  | { status: 'unavailable' };

export type PresentationModeStateFailureReason =
  | 'missing'
  | 'refused-version'
  | 'corrupt'
  | 'binding-mismatch'
  | 'revision-mismatch'
  | 'invalid-state'
  | 'size-cap'
  | 'write-failed'
  | 'unavailable'
  | 'ownership-lost';

export type PresentationModeStateControllerState =
  | { status: 'durable'; value: PresentationModeStateV1; reason: null }
  | {
      status: 'failed';
      value: PresentationModeStateV1;
      reason: PresentationModeStateFailureReason;
    };

export interface PresentationModeStateController {
  snapshot(): PresentationModeStateControllerState;
  set(state: PresentationSlidesModeState, playLog: PlayLog, at?: string): boolean;
  clear(playLog: PlayLog | null, at?: string): boolean;
}

export type OpenPresentationModeStateControllerResult =
  | { status: 'ok'; controller: PresentationModeStateController }
  | { status: 'invalid-options' }
  | Exclude<PresentationModeStateReadResult, { status: 'ok'; value: PresentationModeStateV1 }>;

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

export function presentationModeStateStorageKey(scenarioId: string, runId: string): string {
  return `${MODE_STATE_KEY_PREFIX}${encodeKeyPart(scenarioId)}::${encodeKeyPart(runId)}`;
}

export function presentationModeStateScenarioPrefix(scenarioId: string): string {
  return `${MODE_STATE_KEY_PREFIX}${encodeKeyPart(scenarioId)}::`;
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
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TEXT_LENGTH) {
    return false;
  }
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

function validNonNegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validFingerprint(value: unknown): value is PresentationRunBinding['contentFingerprint'] {
  return typeof value === 'string' && /^sha256-[0-9a-f]{64}$/.test(value);
}

function validBinding(value: unknown): value is PresentationRunBinding {
  const binding = record(value);
  return !!(
    binding &&
    exactKeys(binding, ['scenarioId', 'schemaVersion', 'scenarioModified', 'contentFingerprint']) &&
    validText(binding.scenarioId) &&
    validText(binding.schemaVersion) &&
    validTimestamp(binding.scenarioModified) &&
    validFingerprint(binding.contentFingerprint)
  );
}

function sameBinding(left: PresentationRunBinding, right: PresentationRunBinding): boolean {
  return (
    left.scenarioId === right.scenarioId &&
    left.schemaVersion === right.schemaVersion &&
    left.scenarioModified === right.scenarioModified &&
    left.contentFingerprint === right.contentFingerprint
  );
}

function validSlidesState(value: unknown): value is PresentationSlidesModeState {
  const state = record(value);
  return !!(
    state &&
    exactKeys(state, ['mode', 'sceneId', 'position']) &&
    state.mode === 'slides' &&
    validText(state.sceneId) &&
    isSlidesPosition(state.position)
  );
}

function validEnvelope(value: unknown): value is PresentationModeStateV1 {
  const envelope = record(value);
  return !!(
    envelope &&
    exactKeys(envelope, ['format', 'v', 'binding', 'runId', 'revision', 'updatedAt', 'state']) &&
    envelope.format === PRESENTATION_MODE_STATE_FORMAT &&
    envelope.v === PRESENTATION_MODE_STATE_VERSION &&
    validBinding(envelope.binding) &&
    isCanonicalUuidV4(envelope.runId) &&
    validNonNegativeSafeInteger(envelope.revision) &&
    validTimestamp(envelope.updatedAt) &&
    (envelope.state === null || validSlidesState(envelope.state))
  );
}

function versionStatus(value: unknown): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object) return 'corrupt';
  if (typeof object.format === 'string' && object.format !== PRESENTATION_MODE_STATE_FORMAT) {
    return 'future';
  }
  if (typeof object.v === 'number' && object.v !== PRESENTATION_MODE_STATE_VERSION) {
    return 'future';
  }
  return object.format === PRESENTATION_MODE_STATE_FORMAT &&
    object.v === PRESENTATION_MODE_STATE_VERSION
    ? 'known'
    : 'corrupt';
}

export function inspectSerializedPresentationModeState(
  raw: string
): Exclude<
  PresentationModeStateReadResult,
  { status: 'none' | 'binding-mismatch' | 'unavailable' }
> {
  if (utf8Bytes(raw) > PRESENTATION_MODE_STATE_MAX_BYTES) return { status: 'corrupt' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const status = versionStatus(parsed);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validEnvelope(parsed)
    ? { status: 'ok', value: parsed }
    : { status: 'corrupt' };
}

export function serializePresentationModeState(value: PresentationModeStateV1): string {
  if (!validEnvelope(value)) throw new Error('Invalid presentation Mode state.');
  return canonicalJson(jsonValue(value));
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

function readBoundRecord(
  scenarioId: string,
  runId: string,
  expectedBinding: PresentationRunBinding,
  target: PresenterStorageLike | null
): PresentationModeStateReadResult {
  const read = rawFrom(target, presentationModeStateStorageKey(scenarioId, runId));
  if (read.status !== 'ok') return read;
  if (read.raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresentationModeState(read.raw);
  if (inspected.status !== 'ok') return inspected;
  if (
    inspected.value.binding.scenarioId !== scenarioId ||
    inspected.value.runId !== runId ||
    !sameBinding(inspected.value.binding, expectedBinding)
  ) {
    return { status: 'binding-mismatch' };
  }
  return inspected;
}

function playLogMatchesScenario(
  scenario: Scenario,
  binding: PresentationRunBinding,
  playLog: PlayLog
): boolean {
  return (
    playLog.scenarioId === scenario.id &&
    playLog.scenarioModified === binding.scenarioModified &&
    validatePlayLogAgainstScenario(scenario, playLog)
  );
}

export function isPresentationModeStateValidForPlayLog(
  scenario: Scenario,
  binding: PresentationRunBinding,
  state: PresentationModeStateV1['state'],
  playLog: PlayLog | null
): boolean {
  if (binding.scenarioId !== scenario.id || binding.schemaVersion !== scenario.version)
    return false;
  if (binding.scenarioModified !== scenario.meta.modified) return false;
  if (playLog && !playLogMatchesScenario(scenario, binding, playLog)) return false;

  const currentSceneId = playLog?.steps.at(-1)?.nodeId ?? null;
  const currentScene = currentSceneId
    ? (scenario.nodes.find((node) => node.id === currentSceneId) ?? null)
    : null;
  if (state === null) return currentScene?.data.sceneMode !== 'slides';
  if (
    !currentScene ||
    currentScene.id !== state.sceneId ||
    currentScene.data.sceneMode !== 'slides'
  ) {
    return false;
  }
  return isSlidesPositionInDeck(parseDeck(currentScene.data.content), state.position);
}

export function readPresentationModeState(
  scenario: Scenario,
  binding: PresentationRunBinding,
  runId: string,
  playLog: PlayLog | null,
  target: PresenterStorageLike | null = storage()
): PresentationModeStateReadResult {
  const read = readBoundRecord(scenario.id, runId, binding, target);
  if (read.status !== 'ok') return read;
  return isPresentationModeStateValidForPlayLog(scenario, binding, read.value.state, playLog)
    ? read
    : { status: 'corrupt' };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sameState(
  left: PresentationModeStateV1['state'],
  right: PresentationModeStateV1['state']
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.mode === right.mode &&
    left.sceneId === right.sceneId &&
    sameSlidesPosition(left.position, right.position)
  );
}

function readFailureReason(
  status: Exclude<PresentationModeStateReadResult['status'], 'ok'>
): PresentationModeStateFailureReason {
  return status === 'none'
    ? 'missing'
    : status === 'refused-version'
      ? 'refused-version'
      : status === 'binding-mismatch'
        ? 'binding-mismatch'
        : status === 'unavailable'
          ? 'unavailable'
          : 'corrupt';
}

/**
 * Opens the participant-owned compare-and-set writer for one exact facilitated run.
 * Presenter surfaces receive confirmed projections only and never call this writer.
 */
export function openPresentationModeStateController(
  scenario: Scenario,
  binding: PresentationRunBinding,
  runId: string,
  playLog: PlayLog | null,
  options: {
    write?: PresentationStorageWrite;
    maxBytes?: number;
    target?: PresenterStorageLike | null;
    requireCurrentOwnership?: boolean;
  } = {}
): OpenPresentationModeStateControllerResult {
  const maxBytes = options.maxBytes ?? PRESENTATION_MODE_STATE_MAX_BYTES;
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    maxBytes > PRESENTATION_MODE_STATE_MAX_BYTES
  ) {
    return { status: 'invalid-options' };
  }
  const target = options.target === undefined ? storage() : options.target;
  const initial = readPresentationModeState(scenario, binding, runId, playLog, target);
  if (initial.status !== 'ok') return initial;
  const write =
    options.write ??
    (options.target === undefined
      ? safeSetItem
      : (key: string, value: string) => {
          if (!target) return false;
          try {
            target.setItem(key, value);
            return true;
          } catch {
            return false;
          }
        });
  let controllerState: PresentationModeStateControllerState = {
    status: 'durable',
    value: clone(initial.value),
    reason: null,
  };

  function fail(reason: PresentationModeStateFailureReason): false {
    controllerState = { ...controllerState, status: 'failed', reason };
    return false;
  }

  function update(
    nextState: PresentationModeStateV1['state'],
    currentPlayLog: PlayLog | null,
    at: string
  ): boolean {
    if (controllerState.status === 'failed') return false;
    if (
      !validTimestamp(at) ||
      (nextState !== null && !validSlidesState(nextState)) ||
      !isPresentationModeStateValidForPlayLog(scenario, binding, nextState, currentPlayLog)
    ) {
      return fail('invalid-state');
    }

    // Read only the bound envelope here. During a Scene transition the durable
    // PlayLog and Mode state necessarily change in separate writes, so validating
    // the old state against the new PlayLog would make the repair write impossible.
    const current = readBoundRecord(scenario.id, runId, binding, target);
    if (current.status !== 'ok') return fail(readFailureReason(current.status));
    if (current.value.revision !== controllerState.value.revision) {
      return fail('revision-mismatch');
    }
    if (sameState(current.value.state, nextState)) return true;
    if (current.value.revision === Number.MAX_SAFE_INTEGER) return fail('revision-mismatch');

    const next: PresentationModeStateV1 = {
      ...current.value,
      revision: current.value.revision + 1,
      updatedAt: at,
      state: nextState === null ? null : clone(nextState),
    };
    const raw = serializePresentationModeState(next);
    if (utf8Bytes(raw) > maxBytes) return fail('size-cap');
    if (options.requireCurrentOwnership) {
      const persisted = writePresentationOwnedRecord(
        scenario.id,
        runId,
        binding,
        presentationModeStateStorageKey(scenario.id, runId),
        raw,
        { target, write }
      );
      if (persisted.status !== 'written') {
        return fail(persisted.status === 'ownership-lost' ? 'ownership-lost' : 'write-failed');
      }
    } else if (!write(presentationModeStateStorageKey(scenario.id, runId), raw)) {
      return fail('write-failed');
    }
    controllerState = { status: 'durable', value: clone(next), reason: null };
    return true;
  }

  const controller: PresentationModeStateController = {
    snapshot: () => clone(controllerState),
    set(state, currentPlayLog, at = new Date().toISOString()) {
      return update(state, currentPlayLog, at);
    },
    clear(currentPlayLog, at = new Date().toISOString()) {
      return update(null, currentPlayLog, at);
    },
  };
  return { status: 'ok', controller };
}

export function clearPresentationModeState(
  scenarioId: string,
  runId: string,
  target: PresenterStorageLike | null = storage()
): boolean {
  if (!target) return false;
  try {
    target.removeItem(presentationModeStateStorageKey(scenarioId, runId));
    return true;
  } catch {
    return false;
  }
}
