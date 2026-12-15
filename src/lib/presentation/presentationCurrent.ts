import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { isCanonicalUuidV4 } from '@/types/scenario';
import type { PresentationRunBinding } from './presentationEventLog';

export const PRESENTATION_CURRENT_FORMAT = 'cynario-presentation-current/1' as const;
export const PRESENTATION_CURRENT_VERSION = 1 as const;
export const PRESENTATION_CURRENT_MAX_BYTES = 8 * 1024;

const CURRENT_KEY_PREFIX = 'cynario_presentation_current_';
const MAX_TEXT_LENGTH = 1_024;
const encoder = new TextEncoder();

export interface PresentationCurrentRunV1 {
  format: typeof PRESENTATION_CURRENT_FORMAT;
  v: typeof PRESENTATION_CURRENT_VERSION;
  binding: PresentationRunBinding;
  runId: string;
  selectedAt: string;
}

export interface PresenterStorageLike {
  readonly length: number;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  key(index: number): string | null;
}

export type PresentationCurrentRunReadResult =
  | { status: 'ok'; value: PresentationCurrentRunV1 }
  | { status: 'none' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'revision-mismatch' }
  | { status: 'unavailable' };

/** Immutable destructive-action identity captured from one exact pointer read. */
export interface PresentationRunSelection {
  readonly scenarioId: string;
  readonly runId: string;
  readonly pointerToken: string;
  readonly binding: Readonly<PresentationRunBinding>;
}

export type PresentationRunSelectionReadResult =
  | { status: 'ok'; selection: PresentationRunSelection }
  | Exclude<PresentationCurrentRunReadResult, { status: 'ok'; value: PresentationCurrentRunV1 }>;

export type PresentationOwnedWriteResult =
  | { status: 'written' }
  | { status: 'ownership-lost' }
  | { status: 'write-failed' };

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

export function presentationCurrentRunStorageKey(scenarioId: string): string {
  return `${CURRENT_KEY_PREFIX}${encodeKeyPart(scenarioId)}`;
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

function validFingerprint(value: unknown): value is PresentationRunBinding['contentFingerprint'] {
  return typeof value === 'string' && /^sha256-[0-9a-f]{64}$/.test(value);
}

export function isPresentationRunBinding(value: unknown): value is PresentationRunBinding {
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

export function samePresentationRunBinding(
  left: PresentationRunBinding,
  right: PresentationRunBinding
): boolean {
  return (
    left.scenarioId === right.scenarioId &&
    left.schemaVersion === right.schemaVersion &&
    left.scenarioModified === right.scenarioModified &&
    left.contentFingerprint === right.contentFingerprint
  );
}

function versionStatus(value: unknown): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object) return 'corrupt';
  if (typeof object.format === 'string' && object.format !== PRESENTATION_CURRENT_FORMAT)
    return 'future';
  if (typeof object.v === 'number' && object.v !== PRESENTATION_CURRENT_VERSION) return 'future';
  return object.format === PRESENTATION_CURRENT_FORMAT && object.v === PRESENTATION_CURRENT_VERSION
    ? 'known'
    : 'corrupt';
}

function parseBounded(raw: string): unknown | null {
  if (utf8Bytes(raw) > PRESENTATION_CURRENT_MAX_BYTES) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function validCurrentRun(value: unknown): value is PresentationCurrentRunV1 {
  const pointer = record(value);
  return !!(
    pointer &&
    exactKeys(pointer, ['format', 'v', 'binding', 'runId', 'selectedAt']) &&
    pointer.format === PRESENTATION_CURRENT_FORMAT &&
    pointer.v === PRESENTATION_CURRENT_VERSION &&
    isPresentationRunBinding(pointer.binding) &&
    pointer.binding.scenarioId.length > 0 &&
    isCanonicalUuidV4(pointer.runId) &&
    validTimestamp(pointer.selectedAt)
  );
}

export function serializePresentationCurrentRun(value: PresentationCurrentRunV1): string {
  return canonicalJson(jsonValue(value));
}

export function inspectSerializedPresentationCurrentRun(
  raw: string
): Exclude<
  PresentationCurrentRunReadResult,
  { status: 'none' | 'revision-mismatch' | 'unavailable' }
> {
  const parsed = parseBounded(raw);
  if (parsed === null) return { status: 'corrupt' };
  const status = versionStatus(parsed);
  if (status === 'future') return { status: 'refused-version' };
  return status === 'known' && validCurrentRun(parsed)
    ? { status: 'ok', value: parsed }
    : { status: 'corrupt' };
}

export function readPresentationCurrentRun(
  scenarioId: string,
  expectedBinding?: PresentationRunBinding,
  target: PresenterStorageLike | null = storage()
): PresentationCurrentRunReadResult {
  if (!target) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = target.getItem(presentationCurrentRunStorageKey(scenarioId));
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresentationCurrentRun(raw);
  if (inspected.status !== 'ok') return inspected;
  if (inspected.value.binding.scenarioId !== scenarioId) return { status: 'corrupt' };
  if (expectedBinding && !samePresentationRunBinding(inspected.value.binding, expectedBinding)) {
    return { status: 'revision-mismatch' };
  }
  return inspected;
}

function freezeSelection(
  scenarioId: string,
  pointerToken: string,
  pointer: PresentationCurrentRunV1
): PresentationRunSelection {
  const binding = Object.freeze({ ...pointer.binding });
  return Object.freeze({ scenarioId, runId: pointer.runId, pointerToken, binding });
}

export function inspectPresentationRunSelection(
  scenarioId: string,
  pointerToken: string
): PresentationRunSelectionReadResult {
  const inspected = inspectSerializedPresentationCurrentRun(pointerToken);
  if (inspected.status !== 'ok') return inspected;
  if (inspected.value.binding.scenarioId !== scenarioId) return { status: 'corrupt' };
  return { status: 'ok', selection: freezeSelection(scenarioId, pointerToken, inspected.value) };
}

export function readPresentationRunSelection(
  scenarioId: string,
  target: PresenterStorageLike | null = storage()
): PresentationRunSelectionReadResult {
  if (!target) return { status: 'unavailable' };
  let pointerToken: string | null;
  try {
    pointerToken = target.getItem(presentationCurrentRunStorageKey(scenarioId));
  } catch {
    return { status: 'unavailable' };
  }
  return pointerToken === null
    ? { status: 'none' }
    : inspectPresentationRunSelection(scenarioId, pointerToken);
}

export function presentationRunIsCurrent(
  scenarioId: string,
  runId: string,
  binding: PresentationRunBinding,
  target: PresenterStorageLike | null = storage()
): boolean {
  const current = readPresentationCurrentRun(scenarioId, binding, target);
  return current.status === 'ok' && current.value.runId === runId;
}

/**
 * Guards one exact run-owned write on both sides of the storage mutation. If
 * ownership disappears during the write, only the exact bytes just written are
 * removed so a stale controller cannot recreate a deleted-run record.
 */
export function writePresentationOwnedRecord(
  scenarioId: string,
  runId: string,
  binding: PresentationRunBinding,
  key: string,
  raw: string,
  options: {
    target?: PresenterStorageLike | null;
    write?: (key: string, raw: string) => boolean;
  } = {}
): PresentationOwnedWriteResult {
  const target = options.target === undefined ? storage() : options.target;
  if (!target || !presentationRunIsCurrent(scenarioId, runId, binding, target)) {
    return { status: 'ownership-lost' };
  }

  try {
    if (options.write) {
      if (!options.write(key, raw)) return { status: 'write-failed' };
    } else {
      target.setItem(key, raw);
    }
  } catch {
    return { status: 'write-failed' };
  }

  if (presentationRunIsCurrent(scenarioId, runId, binding, target)) {
    return { status: 'written' };
  }

  try {
    if (target.getItem(key) === raw) target.removeItem(key);
  } catch {
    // Ownership is already lost. Fail closed even if cleanup cannot be proved.
  }
  return { status: 'ownership-lost' };
}
