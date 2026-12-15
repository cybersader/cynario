import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { createIncrementalSha256 } from '@/lib/crypto/incrementalSha256';
import {
  scenarioContentFingerprint,
  type ContentFingerprint,
} from '@/lib/learning/contentFingerprint';
import type { PlayLog } from '@/lib/runtime/playLog';
import { safeSetItem } from '@/lib/safeStorage';
import {
  sameSlidesPosition,
  isSlidesPosition,
  type SlidesPosition,
} from '@/lib/slides/presenterAdapter';
import { isCanonicalUuidV4, type Scenario, type ScenarioNode } from '@/types/scenario';
import { presentationRunIsCurrent, writePresentationOwnedRecord } from './presentationCurrent';
import type { DecisionShownData, PersistedSceneMode } from './decisionProjection';

export const PRESENTATION_EVENT_LOG_FORMAT_V1 = 'cynario-presentation-events/1' as const;
export const PRESENTATION_EVENT_LOG_VERSION_V1 = 1 as const;
export const PRESENTATION_EVENT_LOG_FORMAT_V2 = 'cynario-presentation-events/2' as const;
export const PRESENTATION_EVENT_LOG_VERSION_V2 = 2 as const;
export const PRESENTATION_EVENT_LOG_FORMAT = 'cynario-presentation-events/3' as const;
export const PRESENTATION_EVENT_LOG_VERSION = 3 as const;
export const PRESENTATION_EVENT_INDEX_FORMAT = 'cynario-presentation-events-index/1' as const;
export const PRESENTATION_EVENT_MAX_BYTES = 524_288;
export const PRESENTATION_EVENT_MAX_EVENTS = 2_000;

const RUN_KEY_PREFIX = 'cynario_presentation_events_run_';
const INDEX_KEY_PREFIX = 'cynario_presentation_events_index_';
const MAX_ID_LENGTH = 1_024;
const MAX_DECISION_OUTPUTS = 500;
const textEncoder = new TextEncoder();

export type PresentationIncompleteReason = 'event-cap' | 'size-cap' | 'quota-or-storage';

export interface PresentationRunBinding {
  scenarioId: string;
  schemaVersion: string;
  scenarioModified: string;
  contentFingerprint: ContentFingerprint;
}
export interface PresentationRunHeader {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface PresentationIncompleteMarker {
  reason: PresentationIncompleteReason;
  at: string;
  markerPersisted: boolean;
}
export interface PresentationRouteStep {
  nodeId: string;
  choice: string | null;
}
/** Complete non-sensitive PlayLog route identity used only as a hash preimage. */
export interface PresentationRouteIdentity {
  playCreatedAt: string;
  playSeed: number;
  startNodeId: string;
  route: PresentationRouteStep[];
}
export interface SceneEnteredData {
  sceneId: string;
  sceneMode: PersistedSceneMode | null;
}
export interface SlideShownData {
  sceneId: string;
  sceneMode: 'slides';
  position: SlidesPosition;
}
interface PresentationEventBase {
  seq: number;
  eventId: string;
  occurrence: number;
  occurrenceId: string;
  occurrenceKey: ContentFingerprint;
  occurredAt: string;
}
export interface SceneEnteredEvent extends PresentationEventBase {
  type: 'scene.entered';
  data: SceneEnteredData;
}
export interface DecisionShownEvent extends PresentationEventBase {
  type: 'decision.shown';
  data: DecisionShownData;
}
export interface SlideShownEvent extends PresentationEventBase {
  type: 'slide.shown';
  data: SlideShownData;
}
export type PresentationEventV1 = SceneEnteredEvent | DecisionShownEvent;
export type PresentationEventV2 = PresentationEventV1 | SlideShownEvent;
export type PresentationEvent = PresentationEventV2;
interface PresentationEventLogBase {
  binding: PresentationRunBinding;
  run: PresentationRunHeader;
  incomplete: PresentationIncompleteMarker | null;
}
export interface PresentationEventLogV1 extends PresentationEventLogBase {
  format: typeof PRESENTATION_EVENT_LOG_FORMAT_V1;
  v: typeof PRESENTATION_EVENT_LOG_VERSION_V1;
  events: PresentationEventV1[];
}
export interface PresentationEventLogV2 extends PresentationEventLogBase {
  format: typeof PRESENTATION_EVENT_LOG_FORMAT_V2;
  v: typeof PRESENTATION_EVENT_LOG_VERSION_V2;
  events: PresentationEventV2[];
}
export interface PresentationEventLogV3 extends PresentationEventLogBase {
  format: typeof PRESENTATION_EVENT_LOG_FORMAT;
  v: typeof PRESENTATION_EVENT_LOG_VERSION;
  events: PresentationEventV2[];
}
export type PresentationEventLog =
  | PresentationEventLogV1
  | PresentationEventLogV2
  | PresentationEventLogV3;
export interface PresentationRunIndex {
  format: typeof PRESENTATION_EVENT_INDEX_FORMAT;
  scenarioId: string;
  runIds: string[];
}
export interface PresentationRunSummary {
  runId: string;
  createdAt: string;
  updatedAt: string;
  eventCount: number;
  incomplete: boolean;
}
export type PresentationRunReadResult =
  | { status: 'ok'; log: PresentationEventLog }
  | { status: 'none' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'revision-mismatch' }
  | { status: 'unavailable' };
export type PresentationRunListEntry =
  | { status: 'ok'; summary: PresentationRunSummary }
  | { status: 'none'; runId: string }
  | { status: 'refused-version'; runId: string }
  | { status: 'corrupt'; runId: string };
export type PresentationRunListResult =
  | { status: 'ok'; runs: PresentationRunListEntry[] }
  | { status: 'none'; runs: [] }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'unavailable' };
export type PresentationCreateResult =
  | { status: 'created'; log: PresentationEventLogV3 }
  | { status: 'already-exists'; runId: string }
  | { status: 'index-refused-version' }
  | { status: 'index-corrupt' }
  | { status: 'write-failed' }
  | { status: 'unavailable' };
export interface PresentationCreateOptions {
  runId?: string;
  timestamp?: string;
  write?: PresentationStorageWrite;
}
export interface PresentationOccurrenceCommit {
  route: PresentationRouteIdentity;
  scene: SceneEnteredData;
  decision?: DecisionShownData | null;
  slide?: SlideShownData | null;
  occurredAt?: string;
  forceNextOccurrence?: boolean;
  binding?: PresentationRunBinding;
  signal?: AbortSignal;
}
export interface PresentationSlideCommit {
  route: PresentationRouteIdentity;
  slide: SlideShownData;
  occurredAt?: string;
  binding?: PresentationRunBinding;
  signal?: AbortSignal;
}
export type PresentationCommitResult =
  | { status: 'appended'; appended: number; log: PresentationEventLogV3 }
  | { status: 'deduped'; log: PresentationEventLogV3 }
  | {
      status: 'incomplete';
      reason: PresentationIncompleteReason;
      markerPersisted: boolean;
      log: PresentationEventLogV3;
    }
  | { status: 'revision-mismatch' }
  | { status: 'log-revision-mismatch' }
  | { status: 'refused-version' }
  | { status: 'corrupt' }
  | { status: 'missing' }
  | { status: 'ownership-lost' }
  | { status: 'cancelled' }
  | { status: 'unavailable' };
type PresentationCommitFailure = Exclude<
  PresentationCommitResult,
  { status: 'appended' | 'deduped' | 'incomplete' }
>;
export type PresentationStorageWrite = (key: string, value: string) => boolean;
type PresentationRecorderWrite = (
  key: string,
  value: string
) => 'written' | 'write-failed' | 'ownership-lost';
export interface PresentationEventLimits {
  maxBytes: number;
  maxEvents: number;
}
export interface PresentationRecorderOptions {
  write?: PresentationStorageWrite;
  limits?: Partial<PresentationEventLimits>;
  requireCurrentOwnership?: boolean;
}
export interface PresentationClearOptions {
  write?: PresentationStorageWrite;
}
export type PresentationRunClearResult =
  | { status: 'cleared' }
  | { status: 'none' }
  | { status: 'index-refused-version' }
  | { status: 'index-corrupt' }
  | { status: 'write-failed' }
  | { status: 'unavailable' };
export interface PresentationRecorder {
  readonly binding: PresentationRunBinding;
  readonly runId: string;
  commit(input: PresentationOccurrenceCommit): Promise<PresentationCommitResult>;
  commitSlide(input: PresentationSlideCommit): Promise<PresentationCommitResult>;
  forceNextOccurrence(): void;
  restart(): void;
  snapshot(): PresentationEventLogV3;
}
export type PresentationRecorderOpenResult =
  | { status: 'ok'; recorder: PresentationRecorder }
  | { status: 'invalid-options' }
  | Exclude<PresentationRunReadResult, { status: 'ok'; log: PresentationEventLog }>;

export type PresentationRunIndexInspection =
  | { status: 'ok'; index: PresentationRunIndex }
  | { status: 'refused-version' }
  | { status: 'corrupt' };

type IndexReadResult =
  | PresentationRunIndexInspection
  | { status: 'none' }
  | { status: 'unavailable' };
const DEFAULT_LIMITS = {
  maxBytes: PRESENTATION_EVENT_MAX_BYTES,
  maxEvents: PRESENTATION_EVENT_MAX_EVENTS,
};

function resolveRecorderLimits(
  limits: Partial<PresentationEventLimits> | undefined
): PresentationEventLimits | null {
  const requestedBytes = limits?.maxBytes ?? DEFAULT_LIMITS.maxBytes;
  const requestedEvents = limits?.maxEvents ?? DEFAULT_LIMITS.maxEvents;
  if (
    !Number.isFinite(requestedBytes) ||
    !Number.isInteger(requestedBytes) ||
    requestedBytes <= 0 ||
    !Number.isFinite(requestedEvents) ||
    !Number.isInteger(requestedEvents) ||
    requestedEvents <= 0
  )
    return null;
  return {
    maxBytes: Math.min(requestedBytes, PRESENTATION_EVENT_MAX_BYTES),
    maxEvents: Math.min(requestedEvents, PRESENTATION_EVENT_MAX_EVENTS),
  };
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
function encodeKeyPart(value: string): string {
  return encodeURIComponent(value);
}
export function presentationRunStorageKey(scenarioId: string, runId: string): string {
  return `${RUN_KEY_PREFIX}${encodeKeyPart(scenarioId)}::${encodeKeyPart(runId)}`;
}
export function presentationRunIndexStorageKey(scenarioId: string): string {
  return `${INDEX_KEY_PREFIX}${encodeKeyPart(scenarioId)}`;
}
function scenarioRunKeyPrefix(scenarioId: string): string {
  return `${RUN_KEY_PREFIX}${encodeKeyPart(scenarioId)}::`;
}
function nowIso(): string {
  return new Date().toISOString();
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
function validString(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) return false;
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
function validHash(value: unknown): value is ContentFingerprint {
  return typeof value === 'string' && /^sha256-[0-9a-f]{64}$/.test(value);
}
function validSceneMode(value: unknown): value is PersistedSceneMode | null {
  return (
    value === null ||
    value === 'decision' ||
    value === 'slides' ||
    value === 'quiz' ||
    value === 'video' ||
    value === 'image' ||
    value === 'custom'
  );
}
function validBinding(value: unknown): value is PresentationRunBinding {
  const binding = record(value);
  return !!(
    binding &&
    exactKeys(binding, ['scenarioId', 'schemaVersion', 'scenarioModified', 'contentFingerprint']) &&
    validString(binding.scenarioId) &&
    validString(binding.schemaVersion) &&
    validTimestamp(binding.scenarioModified) &&
    validHash(binding.contentFingerprint)
  );
}
function sameBinding(a: PresentationRunBinding, b: PresentationRunBinding): boolean {
  return (
    a.scenarioId === b.scenarioId &&
    a.schemaVersion === b.schemaVersion &&
    a.scenarioModified === b.scenarioModified &&
    a.contentFingerprint === b.contentFingerprint
  );
}
function validRouteIdentity(value: unknown): value is PresentationRouteIdentity {
  const identity = record(value);
  if (
    !identity ||
    !exactKeys(identity, ['playCreatedAt', 'playSeed', 'startNodeId', 'route']) ||
    !validTimestamp(identity.playCreatedAt) ||
    !Number.isInteger(identity.playSeed) ||
    (identity.playSeed as number) < 0 ||
    (identity.playSeed as number) > 0xffffffff ||
    !validString(identity.startNodeId) ||
    !Array.isArray(identity.route) ||
    identity.route.length === 0 ||
    identity.route.length > PRESENTATION_EVENT_MAX_EVENTS
  )
    return false;
  return identity.route.every((value) => {
    const step = record(value);
    return !!(
      step &&
      exactKeys(step, ['nodeId', 'choice']) &&
      validString(step.nodeId) &&
      (step.choice === null || validString(step.choice))
    );
  });
}
function validSceneData(value: unknown): value is SceneEnteredData {
  const data = record(value);
  return !!(
    data &&
    exactKeys(data, ['sceneId', 'sceneMode']) &&
    validString(data.sceneId) &&
    validSceneMode(data.sceneMode)
  );
}
function validDecisionOutput(value: unknown, allowDocked: boolean): boolean {
  const output = record(value);
  return !!(
    output &&
    exactKeys(output, ['outputId', 'control', 'enabled', 'surface', 'placement']) &&
    validString(output.outputId) &&
    (output.control === 'choice' || output.control === 'input') &&
    typeof output.enabled === 'boolean' &&
    ((output.surface === 'scene-content' && output.placement === 'inline') ||
      (output.surface === 'standard-affordances' && output.placement === 'after-content') ||
      (allowDocked &&
        output.control === 'choice' &&
        output.surface === 'standard-affordances' &&
        output.placement === 'docked'))
  );
}
function validDecisionData(value: unknown, allowDocked: boolean): value is DecisionShownData {
  const data = record(value);
  return !!(
    data &&
    exactKeys(data, ['sceneId', 'sceneMode', 'outputs']) &&
    validString(data.sceneId) &&
    data.sceneMode === 'decision' &&
    Array.isArray(data.outputs) &&
    data.outputs.length <= MAX_DECISION_OUTPUTS &&
    data.outputs.every((output) => validDecisionOutput(output, allowDocked))
  );
}
function validSlideData(value: unknown): value is SlideShownData {
  const data = record(value);
  return !!(
    data &&
    exactKeys(data, ['sceneId', 'sceneMode', 'position']) &&
    validString(data.sceneId) &&
    data.sceneMode === 'slides' &&
    isSlidesPosition(data.position)
  );
}
function validIncomplete(value: unknown): value is PresentationIncompleteMarker | null {
  if (value === null) return true;
  const marker = record(value);
  return !!(
    marker &&
    exactKeys(marker, ['reason', 'at', 'markerPersisted']) &&
    (marker.reason === 'event-cap' ||
      marker.reason === 'size-cap' ||
      marker.reason === 'quota-or-storage') &&
    validTimestamp(marker.at) &&
    typeof marker.markerPersisted === 'boolean'
  );
}
function validEvent(
  value: unknown,
  runId: string,
  expectedSeq: number,
  allowSlide: boolean,
  allowDocked: boolean
): value is PresentationEvent {
  const event = record(value);
  if (
    !event ||
    !exactKeys(event, [
      'seq',
      'eventId',
      'occurrence',
      'occurrenceId',
      'occurrenceKey',
      'occurredAt',
      'type',
      'data',
    ]) ||
    event.seq !== expectedSeq ||
    event.eventId !== `${runId}:${expectedSeq}` ||
    !Number.isInteger(event.occurrence) ||
    (event.occurrence as number) < 1 ||
    event.occurrenceId !== `${runId}:occurrence:${event.occurrence as number}` ||
    !validHash(event.occurrenceKey) ||
    !validTimestamp(event.occurredAt)
  )
    return false;
  if (event.type === 'scene.entered') return validSceneData(event.data);
  if (event.type === 'decision.shown') return validDecisionData(event.data, allowDocked);
  return allowSlide && event.type === 'slide.shown' && validSlideData(event.data);
}
function sameOccurrence(left: PresentationEventBase, right: PresentationEventBase): boolean {
  return (
    left.occurrence === right.occurrence &&
    left.occurrenceId === right.occurrenceId &&
    left.occurrenceKey === right.occurrenceKey
  );
}
function validGroupsV1(events: PresentationEventV1[]): boolean {
  let index = 0;
  let expectedOccurrence = 1;
  while (index < events.length) {
    const first = events[index];
    if (first.type !== 'scene.entered' || first.occurrence !== expectedOccurrence) return false;
    const second = events[index + 1];
    if (second?.occurrence === expectedOccurrence) {
      if (
        second.type !== 'decision.shown' ||
        !sameOccurrence(first, second) ||
        second.occurredAt !== first.occurredAt ||
        first.data.sceneMode !== 'decision' ||
        second.data.sceneId !== first.data.sceneId
      )
        return false;
      index += 2;
    } else index += 1;
    if (events[index]?.occurrence === expectedOccurrence) return false;
    expectedOccurrence += 1;
  }
  return true;
}
function validGroupsV2(events: PresentationEventV2[]): boolean {
  let index = 0;
  let expectedOccurrence = 1;
  while (index < events.length) {
    const entered = events[index];
    if (entered.type !== 'scene.entered' || entered.occurrence !== expectedOccurrence) return false;
    index += 1;
    const group: PresentationEventV2[] = [];
    while (events[index]?.occurrence === expectedOccurrence) {
      group.push(events[index]);
      index += 1;
    }
    if (entered.data.sceneMode === 'decision') {
      const decision = group[0];
      if (
        group.length > 1 ||
        (decision &&
          (decision.type !== 'decision.shown' ||
            !sameOccurrence(entered, decision) ||
            decision.occurredAt !== entered.occurredAt ||
            decision.data.sceneId !== entered.data.sceneId))
      )
        return false;
    } else if (entered.data.sceneMode === 'slides') {
      if (
        group.length === 0 ||
        group.some((event, groupIndex) => {
          if (event.type !== 'slide.shown') return true;
          if (!sameOccurrence(entered, event) || event.data.sceneId !== entered.data.sceneId) {
            return true;
          }
          if (
            groupIndex === 0 &&
            (event.occurredAt !== entered.occurredAt ||
              event.data.position.horizontal !== 0 ||
              event.data.position.vertical !== 0 ||
              !!event.data.position.step)
          ) {
            return true;
          }
          const previous = group[groupIndex - 1];
          return !!(
            previous?.type === 'slide.shown' &&
            sameSlidesPosition(previous.data.position, event.data.position)
          );
        })
      )
        return false;
    } else if (group.length > 0) {
      return false;
    }
    expectedOccurrence += 1;
  }
  return true;
}
function validLogBase(
  log: Record<string, unknown>
): log is Record<'binding' | 'run' | 'events' | 'incomplete', unknown> {
  if (
    !exactKeys(log, ['format', 'v', 'binding', 'run', 'events', 'incomplete']) ||
    !validBinding(log.binding) ||
    !Array.isArray(log.events) ||
    log.events.length > PRESENTATION_EVENT_MAX_EVENTS ||
    !validIncomplete(log.incomplete)
  )
    return false;
  const run = record(log.run);
  return !!(
    run &&
    exactKeys(run, ['id', 'revision', 'createdAt', 'updatedAt']) &&
    isCanonicalUuidV4(run.id) &&
    Number.isSafeInteger(run.revision) &&
    (run.revision as number) >= 0 &&
    validTimestamp(run.createdAt) &&
    validTimestamp(run.updatedAt)
  );
}
function validLogShapeV1(value: unknown): value is PresentationEventLogV1 {
  const log = record(value);
  if (
    !log ||
    log.format !== PRESENTATION_EVENT_LOG_FORMAT_V1 ||
    log.v !== PRESENTATION_EVENT_LOG_VERSION_V1 ||
    !validLogBase(log)
  )
    return false;
  const run = log.run as PresentationRunHeader;
  const events = log.events as PresentationEventV1[];
  return (
    events.every((event, index) => validEvent(event, run.id, index + 1, false, false)) &&
    validGroupsV1(events)
  );
}
function validLogShapeV2(value: unknown): value is PresentationEventLogV2 {
  const log = record(value);
  if (
    !log ||
    log.format !== PRESENTATION_EVENT_LOG_FORMAT_V2 ||
    log.v !== PRESENTATION_EVENT_LOG_VERSION_V2 ||
    !validLogBase(log)
  )
    return false;
  const run = log.run as PresentationRunHeader;
  const events = log.events as PresentationEventV2[];
  return (
    events.every((event, index) => validEvent(event, run.id, index + 1, true, false)) &&
    validGroupsV2(events)
  );
}
function validLogShapeV3(value: unknown): value is PresentationEventLogV3 {
  const log = record(value);
  if (
    !log ||
    log.format !== PRESENTATION_EVENT_LOG_FORMAT ||
    log.v !== PRESENTATION_EVENT_LOG_VERSION ||
    !validLogBase(log)
  )
    return false;
  const run = log.run as PresentationRunHeader;
  const events = log.events as PresentationEventV2[];
  return (
    events.every((event, index) => validEvent(event, run.id, index + 1, true, true)) &&
    validGroupsV2(events)
  );
}
function eventFormatStatus(value: unknown): 'v1' | 'v2' | 'v3' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object || typeof object.format !== 'string') return 'corrupt';
  if (object.format === PRESENTATION_EVENT_LOG_FORMAT_V1) return 'v1';
  if (object.format === PRESENTATION_EVENT_LOG_FORMAT_V2) return 'v2';
  if (object.format === PRESENTATION_EVENT_LOG_FORMAT) return 'v3';
  return 'future';
}
function formatStatus(value: unknown, expected: string): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object || typeof object.format !== 'string') return 'corrupt';
  return object.format === expected ? 'known' : 'future';
}
function utf8Bytes(value: string): number {
  return textEncoder.encode(value).byteLength;
}
export function serializePresentationRun(log: PresentationEventLog): string {
  return canonicalJson(jsonValue(log));
}
function marker(reason: PresentationIncompleteReason, at: string, markerPersisted: boolean) {
  return { reason, at, markerPersisted } satisfies PresentationIncompleteMarker;
}
function hasMarkerReserve(log: PresentationEventLog, maxBytes: number): boolean {
  if (log.incomplete) return utf8Bytes(serializePresentationRun(log)) <= maxBytes;
  return (
    utf8Bytes(
      serializePresentationRun({
        ...log,
        incomplete: marker('quota-or-storage', '9999-12-31T23:59:59.999Z', true),
      })
    ) <= maxBytes
  );
}
export function inspectSerializedPresentationRun(raw: string): PresentationRunReadResult {
  if (utf8Bytes(raw) > PRESENTATION_EVENT_MAX_BYTES) return { status: 'corrupt' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const version = eventFormatStatus(parsed);
  if (version === 'future') return { status: 'refused-version' };
  if (version === 'corrupt') return { status: 'corrupt' };
  if (version === 'v1' && validLogShapeV1(parsed)) {
    return hasMarkerReserve(parsed, PRESENTATION_EVENT_MAX_BYTES)
      ? { status: 'ok', log: parsed }
      : { status: 'corrupt' };
  }
  if (version === 'v2' && validLogShapeV2(parsed)) {
    return hasMarkerReserve(parsed, PRESENTATION_EVENT_MAX_BYTES)
      ? { status: 'ok', log: parsed }
      : { status: 'corrupt' };
  }
  if (version === 'v3' && validLogShapeV3(parsed)) {
    return hasMarkerReserve(parsed, PRESENTATION_EVENT_MAX_BYTES)
      ? { status: 'ok', log: parsed }
      : { status: 'corrupt' };
  }
  return { status: 'corrupt' };
}
function getRaw(key: string): { status: 'ok'; raw: string | null } | { status: 'unavailable' } {
  const target = storage();
  if (!target) return { status: 'unavailable' };
  try {
    return { status: 'ok', raw: target.getItem(key) };
  } catch {
    return { status: 'unavailable' };
  }
}
export function readPresentationRun(
  scenarioId: string,
  runId: string,
  expectedBinding?: PresentationRunBinding
): PresentationRunReadResult {
  const read = getRaw(presentationRunStorageKey(scenarioId, runId));
  if (read.status !== 'ok') return read;
  if (read.raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresentationRun(read.raw);
  if (inspected.status !== 'ok') return inspected;
  if (inspected.log.binding.scenarioId !== scenarioId || inspected.log.run.id !== runId)
    return { status: 'corrupt' };
  if (expectedBinding && !sameBinding(inspected.log.binding, expectedBinding))
    return { status: 'revision-mismatch' };
  return inspected;
}
export function inspectSerializedPresentationRunIndex(raw: string): PresentationRunIndexInspection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'corrupt' };
  }
  const version = formatStatus(parsed, PRESENTATION_EVENT_INDEX_FORMAT);
  if (version === 'future') return { status: 'refused-version' };
  const index = record(parsed);
  if (
    version === 'corrupt' ||
    !index ||
    !exactKeys(index, ['format', 'scenarioId', 'runIds']) ||
    index.format !== PRESENTATION_EVENT_INDEX_FORMAT ||
    !validString(index.scenarioId) ||
    !Array.isArray(index.runIds) ||
    !index.runIds.every(isCanonicalUuidV4) ||
    new Set(index.runIds).size !== index.runIds.length
  )
    return { status: 'corrupt' };
  return { status: 'ok', index: index as unknown as PresentationRunIndex };
}

export function serializePresentationRunIndex(index: PresentationRunIndex): string {
  return canonicalJson(jsonValue(index));
}
function readIndex(scenarioId: string): IndexReadResult {
  const read = getRaw(presentationRunIndexStorageKey(scenarioId));
  if (read.status !== 'ok') return read;
  if (read.raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresentationRunIndex(read.raw);
  return inspected.status === 'ok' && inspected.index.scenarioId !== scenarioId
    ? { status: 'corrupt' }
    : inspected;
}
export function listPresentationRuns(scenarioId: string): PresentationRunListResult {
  const indexed = readIndex(scenarioId);
  if (indexed.status === 'none') return { status: 'none', runs: [] };
  if (indexed.status === 'refused-version') return { status: 'refused-version' };
  if (indexed.status === 'corrupt') return { status: 'corrupt' };
  if (indexed.status === 'unavailable') return { status: 'unavailable' };
  return {
    status: 'ok',
    runs: indexed.index.runIds.map((runId): PresentationRunListEntry => {
      const read = readPresentationRun(scenarioId, runId);
      return read.status === 'ok'
        ? {
            status: 'ok',
            summary: {
              runId,
              createdAt: read.log.run.createdAt,
              updatedAt: read.log.run.updatedAt,
              eventCount: read.log.events.length,
              incomplete: read.log.incomplete !== null,
            },
          }
        : {
            status:
              read.status === 'unavailable' || read.status === 'revision-mismatch'
                ? 'corrupt'
                : read.status,
            runId,
          };
    }),
  };
}
export async function presentationRunBinding(scenario: Scenario): Promise<PresentationRunBinding> {
  return {
    scenarioId: scenario.id,
    schemaVersion: scenario.version,
    scenarioModified: scenario.meta.modified,
    contentFingerprint: await scenarioContentFingerprint(scenario),
  };
}
function removeKey(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // Explicit clear is best effort when storage is unavailable.
  }
}
export async function createPresentationRun(
  scenario: Scenario,
  options: PresentationCreateOptions = {}
): Promise<PresentationCreateResult> {
  const target = storage();
  if (!target) return { status: 'unavailable' };
  let runId: string;
  try {
    runId = options.runId ?? globalThis.crypto.randomUUID();
  } catch {
    return { status: 'write-failed' };
  }
  const timestamp = options.timestamp ?? nowIso();
  if (!isCanonicalUuidV4(runId) || !validTimestamp(timestamp)) return { status: 'write-failed' };
  const key = presentationRunStorageKey(scenario.id, runId);
  try {
    if (target.getItem(key) !== null) return { status: 'already-exists', runId };
  } catch {
    return { status: 'unavailable' };
  }
  const indexed = readIndex(scenario.id);
  if (indexed.status === 'refused-version') return { status: 'index-refused-version' };
  if (indexed.status === 'corrupt') return { status: 'index-corrupt' };
  if (indexed.status === 'unavailable') return { status: 'unavailable' };
  const binding = await presentationRunBinding(scenario);
  if (!validBinding(binding)) return { status: 'write-failed' };
  const log: PresentationEventLogV3 = {
    format: PRESENTATION_EVENT_LOG_FORMAT,
    v: PRESENTATION_EVENT_LOG_VERSION,
    binding,
    run: { id: runId, revision: 0, createdAt: timestamp, updatedAt: timestamp },
    events: [],
    incomplete: null,
  };
  if (!hasMarkerReserve(log, PRESENTATION_EVENT_MAX_BYTES)) return { status: 'write-failed' };
  const write = options.write ?? safeSetItem;
  if (!write(key, serializePresentationRun(log))) return { status: 'write-failed' };
  const index: PresentationRunIndex = {
    format: PRESENTATION_EVENT_INDEX_FORMAT,
    scenarioId: scenario.id,
    runIds: [...(indexed.status === 'ok' ? indexed.index.runIds : []), runId],
  };
  if (!write(presentationRunIndexStorageKey(scenario.id), serializePresentationRunIndex(index))) {
    removeKey(key);
    return { status: 'write-failed' };
  }
  return { status: 'created', log };
}
function clone<T extends PresentationEventLog>(log: T): T {
  return JSON.parse(JSON.stringify(log)) as T;
}
async function hashOccurrence(identity: PresentationRouteIdentity) {
  const hasher = await createIncrementalSha256();
  hasher.update(textEncoder.encode(canonicalJson(jsonValue(identity))));
  return `sha256-${hasher.digestHex()}` as ContentFingerprint;
}
/** Read-only route fingerprint; shares the recorder's exact identity algorithm. */
export function presentationOccurrenceKeyForRoute(
  route: PresentationRouteIdentity
): Promise<ContentFingerprint> {
  return hashOccurrence(route);
}

function makeOccurrenceEvents(
  runId: string,
  input: PresentationOccurrenceCommit,
  occurrenceKey: ContentFingerprint,
  seq: number,
  occurrence: number,
  occurredAt: string
): PresentationEventV2[] | null {
  const lastRoute = input.route.route.at(-1);
  if (
    !validRouteIdentity(input.route) ||
    !validSceneData(input.scene) ||
    lastRoute?.nodeId !== input.scene.sceneId ||
    (input.decision != null && !validDecisionData(input.decision, true)) ||
    (input.slide != null && !validSlideData(input.slide)) ||
    (input.scene.sceneMode === 'slides' && input.slide == null) ||
    (input.decision != null && input.slide != null) ||
    (input.decision &&
      (input.scene.sceneMode !== 'decision' || input.decision.sceneId !== input.scene.sceneId)) ||
    (input.slide &&
      (input.scene.sceneMode !== 'slides' ||
        input.slide.sceneId !== input.scene.sceneId ||
        input.slide.position.horizontal !== 0 ||
        input.slide.position.vertical !== 0 ||
        !!input.slide.position.step))
  )
    return null;
  const base = {
    occurrence,
    occurrenceId: `${runId}:occurrence:${occurrence}`,
    occurrenceKey,
    occurredAt,
  };
  const entered: SceneEnteredEvent = {
    ...base,
    seq,
    eventId: `${runId}:${seq}`,
    type: 'scene.entered',
    data: { ...input.scene },
  };
  if (input.decision) {
    return [
      entered,
      {
        ...base,
        seq: seq + 1,
        eventId: `${runId}:${seq + 1}`,
        type: 'decision.shown',
        data: {
          sceneId: input.decision.sceneId,
          sceneMode: 'decision',
          outputs: input.decision.outputs.map((output) => ({ ...output })),
        },
      },
    ];
  }
  if (input.slide) {
    return [
      entered,
      {
        ...base,
        seq: seq + 1,
        eventId: `${runId}:${seq + 1}`,
        type: 'slide.shown',
        data: {
          sceneId: input.slide.sceneId,
          sceneMode: 'slides',
          position: { ...input.slide.position },
        },
      },
    ];
  }
  return [entered];
}
function nextRevision(revision: number): number | null {
  return Number.isSafeInteger(revision) && revision < Number.MAX_SAFE_INTEGER ? revision + 1 : null;
}
function incompleteResult(
  log: PresentationEventLogV3
): Extract<PresentationCommitResult, { status: 'incomplete' }> {
  const incomplete = log.incomplete!;
  return {
    status: 'incomplete',
    reason: incomplete.reason,
    markerPersisted: incomplete.markerPersisted,
    log: clone(log),
  };
}
function latchIncomplete(
  current: PresentationEventLogV3,
  reason: PresentationIncompleteReason,
  at: string,
  key: string,
  write: PresentationRecorderWrite,
  maxBytes: number
):
  | Extract<PresentationCommitResult, { status: 'incomplete' }>
  | Extract<PresentationCommitResult, { status: 'log-revision-mismatch' | 'ownership-lost' }> {
  if (current.incomplete) return incompleteResult(current);
  const revision = nextRevision(current.run.revision);
  if (revision === null) return { status: 'log-revision-mismatch' };
  const local = clone(current);
  local.run.revision = revision;
  local.run.updatedAt = at;
  local.incomplete = marker(reason, at, false);
  const persisted = clone(local);
  persisted.incomplete!.markerPersisted = true;
  const raw = serializePresentationRun(persisted);
  if (utf8Bytes(raw) <= maxBytes) {
    const result = write(key, raw);
    if (result === 'written') return incompleteResult(persisted);
    if (result === 'ownership-lost') return { status: 'ownership-lost' };
  }
  return incompleteResult(local);
}
function createRecorder(
  initial: PresentationEventLogV3,
  options: PresentationRecorderOptions,
  limits: PresentationEventLimits
): PresentationRecorder {
  let snapshot = clone(initial);
  let forced = false;
  const storageWrite = options.write ?? safeSetItem;
  const key = presentationRunStorageKey(snapshot.binding.scenarioId, snapshot.run.id);
  const write: PresentationRecorderWrite = (recordKey, raw) => {
    if (!options.requireCurrentOwnership) {
      return storageWrite(recordKey, raw) ? 'written' : 'write-failed';
    }
    return writePresentationOwnedRecord(
      snapshot.binding.scenarioId,
      snapshot.run.id,
      snapshot.binding,
      recordKey,
      raw,
      { write: storageWrite }
    ).status;
  };
  const force = () => {
    forced = true;
  };

  function appendEvents(
    events: PresentationEventV2[],
    occurredAt: string,
    consumeForce: boolean
  ): PresentationCommitResult {
    if (
      options.requireCurrentOwnership &&
      !presentationRunIsCurrent(snapshot.binding.scenarioId, snapshot.run.id, snapshot.binding)
    ) {
      return { status: 'ownership-lost' };
    }
    const revision = nextRevision(snapshot.run.revision);
    if (revision === null) return { status: 'log-revision-mismatch' };
    if (snapshot.events.length + events.length > limits.maxEvents) {
      const result = latchIncomplete(
        snapshot,
        'event-cap',
        occurredAt,
        key,
        write,
        limits.maxBytes
      );
      if (result.status === 'incomplete') snapshot = clone(result.log);
      return result;
    }
    const candidate = clone(snapshot);
    candidate.events.push(...events);
    candidate.run.revision = revision;
    candidate.run.updatedAt = occurredAt;
    if (!hasMarkerReserve(candidate, limits.maxBytes)) {
      const result = latchIncomplete(snapshot, 'size-cap', occurredAt, key, write, limits.maxBytes);
      if (result.status === 'incomplete') snapshot = clone(result.log);
      return result;
    }
    const persisted = write(key, serializePresentationRun(candidate));
    if (persisted === 'ownership-lost') return { status: 'ownership-lost' };
    if (persisted === 'write-failed') {
      const result = latchIncomplete(
        snapshot,
        'quota-or-storage',
        occurredAt,
        key,
        write,
        limits.maxBytes
      );
      if (result.status === 'incomplete') snapshot = clone(result.log);
      return result;
    }
    snapshot = candidate;
    if (consumeForce) forced = false;
    return { status: 'appended', appended: events.length, log: clone(snapshot) };
  }

  function currentAfterHash(
    signal: AbortSignal | undefined
  ): { status: 'ok'; log: PresentationEventLogV3 } | PresentationCommitFailure {
    if (signal?.aborted) return { status: 'cancelled' };
    const current = readPresentationRun(
      snapshot.binding.scenarioId,
      snapshot.run.id,
      snapshot.binding
    );
    if (current.status === 'none') return { status: 'missing' };
    if (current.status !== 'ok') return current;
    if (current.log.format !== PRESENTATION_EVENT_LOG_FORMAT) {
      return { status: 'refused-version' };
    }
    if (current.log.run.revision !== snapshot.run.revision) {
      return { status: 'log-revision-mismatch' };
    }
    return { status: 'ok', log: current.log };
  }

  return {
    binding: { ...snapshot.binding },
    runId: snapshot.run.id,
    forceNextOccurrence: force,
    restart: force,
    snapshot: () => clone(snapshot),
    async commit(input) {
      if (input.signal?.aborted) return { status: 'cancelled' };
      if (snapshot.incomplete) return incompleteResult(snapshot);
      if (input.binding && !sameBinding(input.binding, snapshot.binding))
        return { status: 'revision-mismatch' };
      const occurredAt = input.occurredAt ?? nowIso();
      if (!validTimestamp(occurredAt) || !validRouteIdentity(input.route))
        return { status: 'corrupt' };
      const occurrenceKey = await hashOccurrence(input.route);
      const current = currentAfterHash(input.signal);
      if (current.status !== 'ok') return current;
      const occurrence = snapshot.events.at(-1)?.occurrence ?? 0;
      const events = makeOccurrenceEvents(
        snapshot.run.id,
        input,
        occurrenceKey,
        snapshot.events.length + 1,
        occurrence + 1,
        occurredAt
      );
      if (!events) return { status: 'corrupt' };
      const forceThis = forced || input.forceNextOccurrence === true;
      if (!forceThis && snapshot.events.at(-1)?.occurrenceKey === occurrenceKey) {
        return { status: 'deduped', log: clone(snapshot) };
      }
      if (input.signal?.aborted) return { status: 'cancelled' };
      return appendEvents(events, occurredAt, true);
    },
    async commitSlide(input) {
      if (input.signal?.aborted) return { status: 'cancelled' };
      if (snapshot.incomplete) return incompleteResult(snapshot);
      if (input.binding && !sameBinding(input.binding, snapshot.binding))
        return { status: 'revision-mismatch' };
      const occurredAt = input.occurredAt ?? nowIso();
      const lastRoute = input.route.route.at(-1);
      if (
        !validTimestamp(occurredAt) ||
        !validRouteIdentity(input.route) ||
        !validSlideData(input.slide) ||
        lastRoute?.nodeId !== input.slide.sceneId
      )
        return { status: 'corrupt' };
      const occurrenceKey = await hashOccurrence(input.route);
      const current = currentAfterHash(input.signal);
      if (current.status !== 'ok') return current;
      const last = snapshot.events.at(-1);
      if (!last || last.occurrenceKey !== occurrenceKey) return { status: 'corrupt' };
      const entered = snapshot.events.find(
        (event) => event.occurrence === last.occurrence && event.type === 'scene.entered'
      );
      if (
        !entered ||
        entered.type !== 'scene.entered' ||
        entered.data.sceneMode !== 'slides' ||
        entered.data.sceneId !== input.slide.sceneId ||
        !snapshot.events.some(
          (event) => event.occurrence === last.occurrence && event.type === 'slide.shown'
        )
      )
        return { status: 'corrupt' };
      if (
        last.type === 'slide.shown' &&
        sameSlidesPosition(last.data.position, input.slide.position)
      ) {
        return { status: 'deduped', log: clone(snapshot) };
      }
      const event: SlideShownEvent = {
        seq: snapshot.events.length + 1,
        eventId: `${snapshot.run.id}:${snapshot.events.length + 1}`,
        occurrence: last.occurrence,
        occurrenceId: last.occurrenceId,
        occurrenceKey,
        occurredAt,
        type: 'slide.shown',
        data: {
          sceneId: input.slide.sceneId,
          sceneMode: 'slides',
          position: { ...input.slide.position },
        },
      };
      if (input.signal?.aborted) return { status: 'cancelled' };
      return appendEvents([event], occurredAt, false);
    },
  };
}
export async function openPresentationRecorder(
  scenario: Scenario,
  runId: string,
  options: PresentationRecorderOptions = {}
): Promise<PresentationRecorderOpenResult> {
  const limits = resolveRecorderLimits(options.limits);
  if (!limits) return { status: 'invalid-options' };
  const binding = await presentationRunBinding(scenario);
  const read = readPresentationRun(scenario.id, runId, binding);
  if (read.status !== 'ok') return read;
  return read.log.format === PRESENTATION_EVENT_LOG_FORMAT
    ? { status: 'ok', recorder: createRecorder(read.log, options, limits) }
    : { status: 'refused-version' };
}
/** Reads only route identity fields: never payloads, inputs, variables, prose, or labels. */
export function presentationRouteIdentityFromPlayLog(
  log: Pick<PlayLog, 'created' | 'seed' | 'startNodeId' | 'steps'>
): PresentationRouteIdentity | null {
  const identity: PresentationRouteIdentity = {
    playCreatedAt: log.created,
    playSeed: log.seed,
    startNodeId: log.startNodeId,
    route: log.steps.map((step) => ({ nodeId: step.nodeId, choice: step.choice ?? null })),
  };
  return validRouteIdentity(identity) ? identity : null;
}
export function sceneEnteredData(node: ScenarioNode): SceneEnteredData {
  return { sceneId: node.id, sceneMode: node.data.sceneMode ?? null };
}
export function clearPresentationRun(
  scenarioId: string,
  runId: string,
  options: PresentationClearOptions = {}
): PresentationRunClearResult {
  const key = presentationRunStorageKey(scenarioId, runId);
  const body = getRaw(key);
  if (body.status === 'unavailable') return body;

  const indexed = readIndex(scenarioId);
  if (indexed.status === 'refused-version') return { status: 'index-refused-version' };
  if (indexed.status === 'corrupt') return { status: 'index-corrupt' };
  if (indexed.status === 'unavailable') return indexed;

  const isIndexed = indexed.status === 'ok' && indexed.index.runIds.includes(runId);
  if (isIndexed) {
    const updated: PresentationRunIndex = {
      ...indexed.index,
      runIds: indexed.index.runIds.filter((id) => id !== runId),
    };
    const write = options.write ?? safeSetItem;
    if (!write(presentationRunIndexStorageKey(scenarioId), serializePresentationRunIndex(updated)))
      return { status: 'write-failed' };
  }

  if (body.raw === null) return isIndexed ? { status: 'cleared' } : { status: 'none' };
  const target = storage();
  if (!target) return { status: 'unavailable' };
  try {
    target.removeItem(key);
    return { status: 'cleared' };
  } catch {
    return { status: 'unavailable' };
  }
}
export function clearPresentationRuns(scenarioId: string): number {
  const target = storage();
  if (!target) return 0;
  const prefix = scenarioRunKeyPrefix(scenarioId);
  const keys: string[] = [];
  try {
    for (let index = 0; index < target.length; index += 1) {
      const key = target.key(index);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) target.removeItem(key);
    target.removeItem(presentationRunIndexStorageKey(scenarioId));
    return keys.length;
  } catch {
    return 0;
  }
}
