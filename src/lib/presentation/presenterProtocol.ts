import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import {
  isSlidesPosition,
  sameSlidesPosition,
  type SlidesPosition,
} from '@/lib/slides/presenterAdapter';
import { isCanonicalUuidV4 } from '@/types/scenario';

export const PRESENTER_PROTOCOL = 'cynario-presenter/2' as const;
export const PRESENTER_PROTOCOL_MAX_BYTES = 256 * 1024;
export const PRESENTER_PROTOCOL_MAX_HTML_BYTES = 128 * 1024;
export const PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES = 64 * 1024;
export const PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES = 32 * 1024;
export const PRESENTER_PROTOCOL_MAX_AFFORDANCES = 500;
export const PRESENTER_PROTOCOL_MAX_CHOICES = 500;

const MAX_ID_LENGTH = 1_024;
const MAX_LABEL_LENGTH = 4_096;
const MAX_TITLE_LENGTH = 2_048;
const encoder = new TextEncoder();

export type PresenterProtocolType =
  | 'READY'
  | 'CLAIM'
  | 'SNAPSHOT'
  | 'COMMAND'
  | 'ACK'
  | 'HEARTBEAT'
  | 'CLOSED';

export type PresenterCommand =
  | { kind: 'choose'; outputId: string }
  | { kind: 'continue' }
  | { kind: 'back' }
  | { kind: 'slides.navigate'; sceneId: string; target: SlidesPosition }
  | { kind: 'slides.exit'; sceneId: string; outputId: string };

export type PresenterCommandResult =
  | { status: 'confirmed'; projection: PlayerConfirmedProjection }
  | { status: 'rejected'; reason: PresenterCommandRejectionReason };

export type PresenterCommandRejectionReason =
  | 'not-claimed'
  | 'busy'
  | 'stale-base'
  | 'stale-mode-base'
  | 'out-of-order'
  | 'unsupported'
  | 'persistence-failed'
  | 'completed'
  | 'choice-unavailable'
  | 'choice-disabled'
  | 'not-connected'
  | 'continue-unavailable'
  | 'back-unavailable'
  | 'watch-required'
  | 'slides-adapter-unavailable'
  | 'slides-position-invalid'
  | 'slides-position-not-neighbor'
  | 'slides-exit-unavailable'
  | 'protocol-error';

export type ConfirmedPersistenceFailureReason =
  | 'missing'
  | 'refused-version'
  | 'corrupt'
  | 'revision-mismatch'
  | 'invalid-log'
  | 'size-cap'
  | 'write-failed'
  | 'unavailable';

export type ConfirmedSceneMode =
  | 'decision'
  | 'slides'
  | 'quiz'
  | 'video'
  | 'image'
  | 'custom'
  | null;

export interface ConfirmedAffordanceSummary {
  id: string;
  kind: 'choice' | 'input' | 'continue' | 'back' | 'restart';
  label: string;
  enabled: boolean;
}

export interface ConfirmedChoiceSummary {
  outputId: string;
  label: string;
  enabled: boolean;
}

export type SlidesModeAdapterUnavailableReason =
  | 'empty-deck'
  | 'invalid-position'
  | 'visible-non-button-output'
  | 'multiple-visible-buttons';

export interface SlidesModeAdapterExit {
  outputId: string;
  label: string;
  enabled: boolean;
}

export type SlidesModeAdapterProjection =
  | {
      mode: 'slides';
      status: 'available';
      position: SlidesPosition;
      ordinal: number;
      total: number;
      previous: SlidesPosition | null;
      next: SlidesPosition | null;
      currentPreviewHtml: string;
      nextPreviewHtml: string | null;
      currentSpeakerNoteHtml: string | null;
      exit: SlidesModeAdapterExit | null;
    }
  | {
      mode: 'slides';
      status: 'unavailable';
      reason: SlidesModeAdapterUnavailableReason;
    };

export type PresenterModeAdapterProjection = SlidesModeAdapterProjection | null;

export interface PlayerConfirmedProjection {
  facilitatedRevision: number;
  modeStateRevision: number;
  confirmedCommandId: number;
  sceneId: string;
  sceneMode: ConfirmedSceneMode;
  renderedTitle: string;
  renderedBodyHtml: string | null;
  specializedMode: Exclude<ConfirmedSceneMode, 'decision' | null> | null;
  modeAdapter: PresenterModeAdapterProjection;
  completion: {
    percent: number;
    complete: boolean;
  };
  affordances: ConfirmedAffordanceSummary[];
  choices: ConfirmedChoiceSummary[];
  canContinue: boolean;
  canBack: boolean;
  presentationEvents: {
    revision: number;
    count: number;
    incomplete: boolean;
  };
  persistence: {
    status: 'durable' | 'failed';
    reason: ConfirmedPersistenceFailureReason | null;
  };
}

export interface ReadyBody {
  participantInstanceId: string;
}

export interface ClaimBody {
  presenterInstanceId: string;
}

export interface SnapshotBody {
  projection: PlayerConfirmedProjection;
}

export interface CommandBody {
  commandId: number;
  baseRevision: number;
  baseModeStateRevision: number;
  command: PresenterCommand;
}

export interface AckBody {
  commandId: number;
  status: 'accepted' | 'rejected' | 'duplicate';
  reason: PresenterCommandRejectionReason | null;
}

export interface HeartbeatBody {
  sequence: number;
  sentAt: string;
}

export interface ClosedBody {
  reason: 'unload' | 'closed' | 'navigated-away';
}

export interface PresenterProtocolBodies {
  READY: ReadyBody;
  CLAIM: ClaimBody;
  SNAPSHOT: SnapshotBody;
  COMMAND: CommandBody;
  ACK: AckBody;
  HEARTBEAT: HeartbeatBody;
  CLOSED: ClosedBody;
}

export type PresenterProtocolMessage<T extends PresenterProtocolType = PresenterProtocolType> = {
  protocol: typeof PRESENTER_PROTOCOL;
  type: T;
  scenarioId: string;
  runId: string;
  sessionNonce: string;
  body: PresenterProtocolBodies[T];
};

export interface PresenterProtocolBinding {
  scenarioId: string;
  runId: string;
  sessionNonce: string;
}

export type PresenterProtocolInspection =
  | { status: 'ok'; message: PresenterProtocolMessage }
  | { status: 'oversized' | 'corrupt' | 'binding-mismatch' };

export interface PresenterMessageEventLike {
  data: unknown;
  origin: string;
  source: unknown;
}

export type PresenterMessageEventValidation =
  | { status: 'ok'; message: PresenterProtocolMessage }
  | {
      status: 'oversized' | 'corrupt' | 'binding-mismatch' | 'origin-mismatch' | 'source-mismatch';
    };

export interface ParticipantCommandOrderState {
  lastAppliedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  commandInFlight: boolean;
}

export type ParticipantCommandOrderDecision =
  | { status: 'accept' }
  | { status: 'duplicate'; sendSnapshot: true }
  | {
      status: 'reject';
      reason: Extract<
        PresenterCommandRejectionReason,
        'busy' | 'stale-base' | 'stale-mode-base' | 'out-of-order'
      >;
    };

export interface PresenterConfirmationOrderState {
  confirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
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

function validText(value: unknown, maxLength = MAX_ID_LENGTH): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxLength) return false;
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

function nonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function serializedBytes(value: unknown): number | null {
  try {
    const raw = JSON.stringify(value);
    return typeof raw === 'string' ? encoder.encode(raw).byteLength : null;
  } catch {
    return null;
  }
}

function validBoundedHtml(value: unknown, maxBytes: number): value is string {
  return typeof value === 'string' && encoder.encode(value).byteLength <= maxBytes;
}

function validPreviousPosition(current: SlidesPosition, previous: SlidesPosition): boolean {
  if (current.step)
    return (
      previous.horizontal === current.horizontal &&
      previous.vertical === current.vertical &&
      (previous.step ?? 0) === current.step - 1
    );
  return current.vertical > 0
    ? previous.horizontal === current.horizontal && previous.vertical === current.vertical - 1
    : current.horizontal > 0 && previous.horizontal === current.horizontal - 1;
}

function validNextPosition(current: SlidesPosition, next: SlidesPosition): boolean {
  if (next.step)
    return (
      next.horizontal === current.horizontal &&
      next.vertical === current.vertical &&
      next.step === (current.step ?? 0) + 1
    );
  return (
    (next.horizontal === current.horizontal && next.vertical === current.vertical + 1) ||
    (next.horizontal === current.horizontal + 1 && next.vertical === 0)
  );
}

function validCommand(value: unknown): value is PresenterCommand {
  const command = record(value);
  if (!command || typeof command.kind !== 'string') return false;
  if (command.kind === 'choose') {
    return exactKeys(command, ['kind', 'outputId']) && validText(command.outputId);
  }
  if (command.kind === 'slides.navigate') {
    return (
      exactKeys(command, ['kind', 'sceneId', 'target']) &&
      validText(command.sceneId) &&
      isSlidesPosition(command.target)
    );
  }
  if (command.kind === 'slides.exit') {
    return (
      exactKeys(command, ['kind', 'sceneId', 'outputId']) &&
      validText(command.sceneId) &&
      validText(command.outputId)
    );
  }
  return (command.kind === 'continue' || command.kind === 'back') && exactKeys(command, ['kind']);
}

export function isPresenterCommand(value: unknown): value is PresenterCommand {
  return validCommand(value);
}

function validSceneMode(value: unknown): value is ConfirmedSceneMode {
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

function validAffordance(value: unknown): value is ConfirmedAffordanceSummary {
  const affordance = record(value);
  return !!(
    affordance &&
    exactKeys(affordance, ['id', 'kind', 'label', 'enabled']) &&
    validText(affordance.id) &&
    (affordance.kind === 'choice' ||
      affordance.kind === 'input' ||
      affordance.kind === 'continue' ||
      affordance.kind === 'back' ||
      affordance.kind === 'restart') &&
    typeof affordance.label === 'string' &&
    affordance.label.length <= MAX_LABEL_LENGTH &&
    typeof affordance.enabled === 'boolean'
  );
}

function validChoice(value: unknown): value is ConfirmedChoiceSummary {
  const choice = record(value);
  return !!(
    choice &&
    exactKeys(choice, ['outputId', 'label', 'enabled']) &&
    validText(choice.outputId) &&
    typeof choice.label === 'string' &&
    choice.label.length <= MAX_LABEL_LENGTH &&
    typeof choice.enabled === 'boolean'
  );
}

/** A Slides Scene may carry choices only as two or more end-of-deck buttons on the
 * final surface, with no single exit; each choice mirrors exactly one choice affordance. */
function validSlidesEndChoices(projection: PlayerConfirmedProjection): boolean {
  const choiceAffordances = projection.affordances.filter(
    (affordance) => affordance.kind === 'choice'
  );
  if (projection.choices.length === 0) return choiceAffordances.length === 0;
  const adapter = projection.modeAdapter;
  return (
    projection.choices.length >= 2 &&
    choiceAffordances.length === projection.choices.length &&
    adapter?.status === 'available' &&
    adapter.next === null &&
    adapter.exit === null
  );
}

function validSlidesUnavailableReason(value: unknown): value is SlidesModeAdapterUnavailableReason {
  return (
    value === 'empty-deck' ||
    value === 'invalid-position' ||
    value === 'visible-non-button-output' ||
    value === 'multiple-visible-buttons'
  );
}

function validSlidesExit(value: unknown): value is SlidesModeAdapterExit {
  const exit = record(value);
  return !!(
    exit &&
    exactKeys(exit, ['outputId', 'label', 'enabled']) &&
    validText(exit.outputId) &&
    typeof exit.label === 'string' &&
    exit.label.length <= MAX_LABEL_LENGTH &&
    typeof exit.enabled === 'boolean'
  );
}

function validSlidesAdapter(value: unknown): value is SlidesModeAdapterProjection {
  const adapter = record(value);
  if (!adapter || adapter.mode !== 'slides') return false;
  if (adapter.status === 'unavailable') {
    return (
      exactKeys(adapter, ['mode', 'status', 'reason']) &&
      validSlidesUnavailableReason(adapter.reason)
    );
  }
  if (
    adapter.status !== 'available' ||
    !exactKeys(adapter, [
      'mode',
      'status',
      'position',
      'ordinal',
      'total',
      'previous',
      'next',
      'currentPreviewHtml',
      'nextPreviewHtml',
      'currentSpeakerNoteHtml',
      'exit',
    ]) ||
    !isSlidesPosition(adapter.position) ||
    !nonNegativeInteger(adapter.ordinal) ||
    (adapter.ordinal as number) < 1 ||
    !nonNegativeInteger(adapter.total) ||
    (adapter.total as number) < 1 ||
    (adapter.ordinal as number) > (adapter.total as number) ||
    (adapter.previous !== null && !isSlidesPosition(adapter.previous)) ||
    (adapter.next !== null && !isSlidesPosition(adapter.next)) ||
    !validBoundedHtml(adapter.currentPreviewHtml, PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES) ||
    (adapter.nextPreviewHtml !== null &&
      !validBoundedHtml(adapter.nextPreviewHtml, PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES)) ||
    (adapter.currentSpeakerNoteHtml !== null &&
      !validBoundedHtml(adapter.currentSpeakerNoteHtml, PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES)) ||
    (adapter.exit !== null && !validSlidesExit(adapter.exit))
  ) {
    return false;
  }

  const position = adapter.position as SlidesPosition;
  const previous = adapter.previous as SlidesPosition | null;
  const next = adapter.next as SlidesPosition | null;
  const isFirst = adapter.ordinal === 1 && !position.step;
  const isFinal = adapter.ordinal === adapter.total && !next?.step;
  const ordinalIsRealizable =
    position.horizontal === 0
      ? adapter.ordinal === position.vertical + 1
      : position.horizontal === 1 && position.vertical === 0 && !position.step
        ? previous !== null && adapter.ordinal === previous.vertical + 2
        : true;
  return (
    ordinalIsRealizable &&
    (isFirst
      ? previous === null && sameSlidesPosition(position, { horizontal: 0, vertical: 0 })
      : previous !== null) &&
    (isFinal ? next === null : next !== null) &&
    adapter.ordinal >= position.horizontal + position.vertical + 1 &&
    (previous === null ||
      (!sameSlidesPosition(previous, position) &&
        validPreviousPosition(position, previous) &&
        adapter.ordinal >= previous.horizontal + previous.vertical + (position.step ? 1 : 2))) &&
    (next === null ||
      (!sameSlidesPosition(next, position) &&
        validNextPosition(position, next) &&
        adapter.total >= next.horizontal + next.vertical + 1)) &&
    (next === null
      ? adapter.nextPreviewHtml === null
      : typeof adapter.nextPreviewHtml === 'string') &&
    (adapter.exit === null || isFinal)
  );
}

function validPersistenceFailureReason(value: unknown): value is ConfirmedPersistenceFailureReason {
  return (
    value === 'missing' ||
    value === 'refused-version' ||
    value === 'corrupt' ||
    value === 'revision-mismatch' ||
    value === 'invalid-log' ||
    value === 'size-cap' ||
    value === 'write-failed' ||
    value === 'unavailable'
  );
}

function uniqueBy<T>(values: readonly T[], key: (value: T) => string): boolean {
  return new Set(values.map(key)).size === values.length;
}

function validProjection(value: unknown): value is PlayerConfirmedProjection {
  const projection = record(value);
  if (
    !projection ||
    !exactKeys(projection, [
      'facilitatedRevision',
      'modeStateRevision',
      'confirmedCommandId',
      'sceneId',
      'sceneMode',
      'renderedTitle',
      'renderedBodyHtml',
      'specializedMode',
      'modeAdapter',
      'completion',
      'affordances',
      'choices',
      'canContinue',
      'canBack',
      'presentationEvents',
      'persistence',
    ]) ||
    !nonNegativeInteger(projection.facilitatedRevision) ||
    !nonNegativeInteger(projection.modeStateRevision) ||
    !nonNegativeInteger(projection.confirmedCommandId) ||
    !validText(projection.sceneId) ||
    typeof projection.renderedTitle !== 'string' ||
    projection.renderedTitle.length > MAX_TITLE_LENGTH ||
    !validSceneMode(projection.sceneMode) ||
    !validSceneMode(projection.specializedMode) ||
    projection.specializedMode === 'decision' ||
    (projection.renderedBodyHtml !== null && typeof projection.renderedBodyHtml !== 'string') ||
    (typeof projection.renderedBodyHtml === 'string' &&
      encoder.encode(projection.renderedBodyHtml).byteLength > PRESENTER_PROTOCOL_MAX_HTML_BYTES) ||
    !Array.isArray(projection.affordances) ||
    projection.affordances.length > PRESENTER_PROTOCOL_MAX_AFFORDANCES ||
    !projection.affordances.every(validAffordance) ||
    !Array.isArray(projection.choices) ||
    projection.choices.length > PRESENTER_PROTOCOL_MAX_CHOICES ||
    !projection.choices.every(validChoice) ||
    typeof projection.canContinue !== 'boolean' ||
    typeof projection.canBack !== 'boolean'
  ) {
    return false;
  }
  const specializedScene = projection.sceneMode !== null && projection.sceneMode !== 'decision';
  if (
    specializedScene
      ? projection.specializedMode !== projection.sceneMode || projection.renderedBodyHtml !== null
      : projection.specializedMode !== null || typeof projection.renderedBodyHtml !== 'string'
  ) {
    return false;
  }
  const slidesScene = projection.sceneMode === 'slides';
  if (
    slidesScene
      ? !validSlidesAdapter(projection.modeAdapter) ||
        !validSlidesEndChoices(projection as unknown as PlayerConfirmedProjection) ||
        projection.canContinue !== false ||
        projection.affordances.some((affordance) => affordance.kind === 'continue')
      : projection.modeAdapter !== null
  ) {
    return false;
  }
  if (slidesScene) {
    const adapter = projection.modeAdapter as SlidesModeAdapterProjection;
    const backAffordances = projection.affordances.filter(
      (affordance) => affordance.kind === 'back'
    );
    const backPositionAvailable = adapter.status === 'available' && adapter.previous === null;
    if (
      (projection.canBack && !backPositionAvailable) ||
      backAffordances.length > 1 ||
      (backAffordances.length === 1) !== projection.canBack ||
      (projection.canBack && backAffordances[0]?.enabled !== true)
    ) {
      return false;
    }
  }
  if (
    !uniqueBy(projection.affordances, (affordance) => affordance.id) ||
    !uniqueBy(projection.choices, (choice) => choice.outputId) ||
    (projection.sceneMode !== 'decision' &&
      projection.sceneMode !== 'slides' &&
      projection.choices.length > 0)
  ) {
    return false;
  }
  const affordancesById = new Map(
    projection.affordances.map((affordance) => [affordance.id, affordance] as const)
  );
  if (
    !projection.choices.every((choice) => {
      const affordance = affordancesById.get(choice.outputId);
      return (
        affordance?.kind === 'choice' &&
        affordance.label === choice.label &&
        affordance.enabled === choice.enabled
      );
    })
  ) {
    return false;
  }
  const completion = record(projection.completion);
  if (
    !completion ||
    !exactKeys(completion, ['percent', 'complete']) ||
    typeof completion.percent !== 'number' ||
    !Number.isFinite(completion.percent) ||
    completion.percent < 0 ||
    completion.percent > 100 ||
    typeof completion.complete !== 'boolean'
  ) {
    return false;
  }
  const events = record(projection.presentationEvents);
  if (
    !events ||
    !exactKeys(events, ['revision', 'count', 'incomplete']) ||
    !nonNegativeInteger(events.revision) ||
    !nonNegativeInteger(events.count) ||
    typeof events.incomplete !== 'boolean'
  ) {
    return false;
  }
  const persistence = record(projection.persistence);
  return !!(
    persistence &&
    exactKeys(persistence, ['status', 'reason']) &&
    (persistence.status === 'durable' || persistence.status === 'failed') &&
    (persistence.status === 'durable'
      ? persistence.reason === null
      : validPersistenceFailureReason(persistence.reason))
  );
}

export function isPlayerConfirmedProjection(value: unknown): value is PlayerConfirmedProjection {
  return validProjection(value);
}

function validReason(value: unknown): value is PresenterCommandRejectionReason {
  return (
    value === 'not-claimed' ||
    value === 'busy' ||
    value === 'stale-base' ||
    value === 'stale-mode-base' ||
    value === 'out-of-order' ||
    value === 'unsupported' ||
    value === 'persistence-failed' ||
    value === 'completed' ||
    value === 'choice-unavailable' ||
    value === 'choice-disabled' ||
    value === 'not-connected' ||
    value === 'continue-unavailable' ||
    value === 'back-unavailable' ||
    value === 'watch-required' ||
    value === 'slides-adapter-unavailable' ||
    value === 'slides-position-invalid' ||
    value === 'slides-position-not-neighbor' ||
    value === 'slides-exit-unavailable' ||
    value === 'protocol-error'
  );
}

function validBody(type: PresenterProtocolType, value: unknown): boolean {
  const body = record(value);
  if (!body) return false;
  switch (type) {
    case 'READY':
      return (
        exactKeys(body, ['participantInstanceId']) && isCanonicalUuidV4(body.participantInstanceId)
      );
    case 'CLAIM':
      return (
        exactKeys(body, ['presenterInstanceId']) && isCanonicalUuidV4(body.presenterInstanceId)
      );
    case 'SNAPSHOT':
      return exactKeys(body, ['projection']) && validProjection(body.projection);
    case 'COMMAND':
      return (
        exactKeys(body, ['commandId', 'baseRevision', 'baseModeStateRevision', 'command']) &&
        nonNegativeInteger(body.commandId) &&
        (body.commandId as number) > 0 &&
        nonNegativeInteger(body.baseRevision) &&
        nonNegativeInteger(body.baseModeStateRevision) &&
        validCommand(body.command)
      );
    case 'ACK':
      return !!(
        exactKeys(body, ['commandId', 'status', 'reason']) &&
        nonNegativeInteger(body.commandId) &&
        (body.commandId as number) > 0 &&
        (body.status === 'accepted' || body.status === 'rejected' || body.status === 'duplicate') &&
        (body.reason === null || validReason(body.reason)) &&
        (body.status === 'rejected' ? body.reason !== null : body.reason === null)
      );
    case 'HEARTBEAT':
      return (
        exactKeys(body, ['sequence', 'sentAt']) &&
        nonNegativeInteger(body.sequence) &&
        validTimestamp(body.sentAt)
      );
    case 'CLOSED':
      return (
        exactKeys(body, ['reason']) &&
        (body.reason === 'unload' || body.reason === 'closed' || body.reason === 'navigated-away')
      );
  }
}

function isProtocolType(value: unknown): value is PresenterProtocolType {
  return (
    value === 'READY' ||
    value === 'CLAIM' ||
    value === 'SNAPSHOT' ||
    value === 'COMMAND' ||
    value === 'ACK' ||
    value === 'HEARTBEAT' ||
    value === 'CLOSED'
  );
}

export function inspectPresenterProtocolMessage(
  value: unknown,
  expectedBinding?: PresenterProtocolBinding
): PresenterProtocolInspection {
  const bytes = serializedBytes(value);
  if (bytes === null) return { status: 'corrupt' };
  if (bytes > PRESENTER_PROTOCOL_MAX_BYTES) return { status: 'oversized' };
  const message = record(value);
  if (
    !message ||
    !exactKeys(message, ['protocol', 'type', 'scenarioId', 'runId', 'sessionNonce', 'body']) ||
    message.protocol !== PRESENTER_PROTOCOL ||
    !isProtocolType(message.type) ||
    !validText(message.scenarioId) ||
    !isCanonicalUuidV4(message.runId) ||
    !isCanonicalUuidV4(message.sessionNonce) ||
    !validBody(message.type, message.body)
  ) {
    return { status: 'corrupt' };
  }
  if (
    expectedBinding &&
    (message.scenarioId !== expectedBinding.scenarioId ||
      message.runId !== expectedBinding.runId ||
      message.sessionNonce !== expectedBinding.sessionNonce)
  ) {
    return { status: 'binding-mismatch' };
  }
  return { status: 'ok', message: message as unknown as PresenterProtocolMessage };
}

export function validatePresenterMessageEvent(
  event: PresenterMessageEventLike,
  expected: {
    binding: PresenterProtocolBinding;
    origin: string;
    source: unknown;
  }
): PresenterMessageEventValidation {
  const inspected = inspectPresenterProtocolMessage(event.data, expected.binding);
  if (inspected.status !== 'ok') return inspected;
  if (event.origin !== expected.origin) return { status: 'origin-mismatch' };
  if (event.source !== expected.source) return { status: 'source-mismatch' };
  return inspected;
}

export function createPresenterProtocolMessage<T extends PresenterProtocolType>(
  type: T,
  binding: PresenterProtocolBinding,
  body: PresenterProtocolBodies[T]
): PresenterProtocolMessage<T> {
  const candidate = {
    protocol: PRESENTER_PROTOCOL,
    type,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    body,
  } satisfies PresenterProtocolMessage<T>;
  const inspected = inspectPresenterProtocolMessage(candidate, binding);
  if (inspected.status !== 'ok') throw new Error(`Invalid ${type} presenter message.`);
  return candidate;
}

export function serializePresenterProtocolMessage(message: PresenterProtocolMessage): string {
  const inspected = inspectPresenterProtocolMessage(message);
  if (inspected.status !== 'ok') throw new Error('Invalid presenter protocol message.');
  return canonicalJson(jsonValue(message));
}

export function evaluateParticipantCommandOrder(
  command: CommandBody,
  state: ParticipantCommandOrderState
): ParticipantCommandOrderDecision {
  if (command.commandId <= state.lastAppliedCommandId) {
    return { status: 'duplicate', sendSnapshot: true };
  }
  if (state.commandInFlight) return { status: 'reject', reason: 'busy' };
  if (command.commandId !== state.lastAppliedCommandId + 1) {
    return { status: 'reject', reason: 'out-of-order' };
  }
  if (command.baseRevision !== state.facilitatedRevision) {
    return { status: 'reject', reason: 'stale-base' };
  }
  if (command.baseModeStateRevision !== state.modeStateRevision) {
    return { status: 'reject', reason: 'stale-mode-base' };
  }
  return { status: 'accept' };
}

export function nextPresenterCommandId(lastIssuedCommandId: number): number | null {
  return nonNegativeInteger(lastIssuedCommandId) && lastIssuedCommandId < Number.MAX_SAFE_INTEGER
    ? lastIssuedCommandId + 1
    : null;
}

export function snapshotAdvancesConfirmation(
  projection: PlayerConfirmedProjection,
  state: PresenterConfirmationOrderState
): boolean {
  return (
    validProjection(projection) &&
    projection.facilitatedRevision >= state.facilitatedRevision &&
    projection.modeStateRevision >= state.modeStateRevision &&
    projection.confirmedCommandId >= state.confirmedCommandId
  );
}

export function ackMatchesPendingCommand(ack: AckBody, pendingCommandId: number | null): boolean {
  return (
    pendingCommandId !== null &&
    nonNegativeInteger(pendingCommandId) &&
    pendingCommandId > 0 &&
    ack.commandId === pendingCommandId &&
    ((ack.status === 'rejected' && validReason(ack.reason)) ||
      ((ack.status === 'accepted' || ack.status === 'duplicate') && ack.reason === null))
  );
}

export function heartbeatAdvances(sequence: number, lastSequence: number): boolean {
  return (
    nonNegativeInteger(sequence) && nonNegativeInteger(lastSequence) && sequence > lastSequence
  );
}
