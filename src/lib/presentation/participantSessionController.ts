import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { isCanonicalUuidV4 } from '@/types/scenario';
import {
  createPresenterProtocolMessage,
  evaluateParticipantCommandOrder,
  heartbeatAdvances,
  isPlayerConfirmedProjection,
  validatePresenterMessageEvent,
  type ClosedBody,
  type CommandBody,
  type ParticipantCommandOrderDecision,
  type PlayerConfirmedProjection,
  type PresenterCommand,
  type PresenterCommandRejectionReason,
  type PresenterCommandResult,
  type PresenterMessageEventLike,
  type PresenterProtocolBinding,
  type PresenterProtocolBodies,
  type PresenterProtocolMessage,
} from './presenterProtocol';
import type { PresenterStorageLike } from './presenterSession';

export const PARTICIPANT_COMMAND_CHECKPOINT_FORMAT =
  'cynario-participant-command-checkpoint/2' as const;
export const PARTICIPANT_COMMAND_CHECKPOINT_VERSION = 2 as const;
export const PARTICIPANT_COMMAND_CHECKPOINT_MAX_BYTES = 8 * 1024;
export const PARTICIPANT_COMMAND_CHECKPOINT_KEY = 'cynario_participant_command_checkpoint' as const;

const MAX_SCENARIO_ID_LENGTH = 1_024;
const encoder = new TextEncoder();

export interface ParticipantCommandCheckpointV2 {
  format: typeof PARTICIPANT_COMMAND_CHECKPOINT_FORMAT;
  v: typeof PARTICIPANT_COMMAND_CHECKPOINT_VERSION;
  scenarioId: string;
  runId: string;
  sessionNonce: string;
  lastHandledCommandId: number;
  lastConfirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  runFailed: boolean;
  updatedAt: string;
}

export type ParticipantCommandCheckpointReadResult =
  | { status: 'ok'; checkpoint: ParticipantCommandCheckpointV2 }
  | { status: 'none' | 'refused-version' | 'corrupt' | 'binding-mismatch' | 'unavailable' };

export type ParticipantConnectionState = 'ready' | 'claimed' | 'closed' | 'protocol-error';

export interface ParticipantProtocolState {
  connection: ParticipantConnectionState;
  presenterInstanceId: string | null;
  lastHandledCommandId: number;
  lastConfirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  runFailed: boolean;
  commandInFlight: boolean;
  lastHeartbeatSequence: number;
}

export type ParticipantClaimDecision =
  | { status: 'accepted'; state: ParticipantProtocolState }
  | { status: 'duplicate'; state: ParticipantProtocolState }
  | { status: 'rejected'; state: ParticipantProtocolState };

export type ParticipantCommandBeginDecision =
  | { status: 'accept'; state: ParticipantProtocolState }
  | ({ status: 'duplicate'; sendSnapshot: true } & { state: ParticipantProtocolState })
  | ({
      status: 'reject';
      reason:
        | Extract<ParticipantCommandOrderDecision, { status: 'reject' }>['reason']
        | Extract<PresenterCommandRejectionReason, 'not-claimed' | 'persistence-failed'>;
    } & { state: ParticipantProtocolState });

export type ParticipantCommandConfirmation =
  | {
      status: 'confirmed';
      state: ParticipantProtocolState;
      projection: PlayerConfirmedProjection;
      checkpoint: ParticipantCommandCheckpointV2;
    }
  | { status: 'rejected'; state: ParticipantProtocolState };

function storage(): PresenterStorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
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

function nonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validScenarioId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_SCENARIO_ID_LENGTH &&
    !Array.from(value).some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code <= 0x1f || code === 0x7f;
    })
  );
}

function validBinding(binding: PresenterProtocolBinding): boolean {
  return (
    validScenarioId(binding.scenarioId) &&
    isCanonicalUuidV4(binding.runId) &&
    isCanonicalUuidV4(binding.sessionNonce)
  );
}

function versionStatus(value: unknown): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object || typeof object.format !== 'string' || typeof object.v !== 'number') {
    return 'corrupt';
  }
  return object.format === PARTICIPANT_COMMAND_CHECKPOINT_FORMAT &&
    object.v === PARTICIPANT_COMMAND_CHECKPOINT_VERSION
    ? 'known'
    : 'future';
}

function sameBinding(
  checkpoint: ParticipantCommandCheckpointV2,
  binding: PresenterProtocolBinding
): boolean {
  return (
    checkpoint.scenarioId === binding.scenarioId &&
    checkpoint.runId === binding.runId &&
    checkpoint.sessionNonce === binding.sessionNonce
  );
}

export function inspectSerializedParticipantCommandCheckpoint(
  raw: string
): Exclude<
  ParticipantCommandCheckpointReadResult,
  { status: 'none' | 'binding-mismatch' | 'unavailable' }
> {
  if (encoder.encode(raw).byteLength > PARTICIPANT_COMMAND_CHECKPOINT_MAX_BYTES) {
    return { status: 'corrupt' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: 'corrupt' };
  }
  const status = versionStatus(parsed);
  if (status === 'future') return { status: 'refused-version' };
  if (status === 'corrupt') return { status: 'corrupt' };
  const value = record(parsed)!;
  if (
    !exactKeys(value, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'sessionNonce',
      'lastHandledCommandId',
      'lastConfirmedCommandId',
      'facilitatedRevision',
      'modeStateRevision',
      'runFailed',
      'updatedAt',
    ]) ||
    !validScenarioId(value.scenarioId) ||
    !isCanonicalUuidV4(value.runId) ||
    !isCanonicalUuidV4(value.sessionNonce) ||
    !nonNegativeInteger(value.lastHandledCommandId) ||
    !nonNegativeInteger(value.lastConfirmedCommandId) ||
    (value.lastConfirmedCommandId as number) > (value.lastHandledCommandId as number) ||
    !nonNegativeInteger(value.facilitatedRevision) ||
    !nonNegativeInteger(value.modeStateRevision) ||
    typeof value.runFailed !== 'boolean' ||
    !validTimestamp(value.updatedAt)
  ) {
    return { status: 'corrupt' };
  }
  return { status: 'ok', checkpoint: value as unknown as ParticipantCommandCheckpointV2 };
}

export function readParticipantCommandCheckpoint(
  binding: PresenterProtocolBinding,
  target: PresenterStorageLike | null = storage()
): ParticipantCommandCheckpointReadResult {
  if (!target) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = target.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'none' };
  const inspected = inspectSerializedParticipantCommandCheckpoint(raw);
  if (inspected.status !== 'ok') return inspected;
  return sameBinding(inspected.checkpoint, binding) ? inspected : { status: 'binding-mismatch' };
}

export function serializeParticipantCommandCheckpoint(
  checkpoint: ParticipantCommandCheckpointV2
): string {
  const raw = canonicalJson(jsonValue(checkpoint));
  const inspected = inspectSerializedParticipantCommandCheckpoint(raw);
  if (inspected.status !== 'ok') throw new Error('Invalid participant command checkpoint.');
  return raw;
}

export function saveParticipantCommandCheckpoint(
  checkpoint: ParticipantCommandCheckpointV2,
  target: PresenterStorageLike | null = storage()
): boolean {
  if (!target) return false;
  try {
    const raw = serializeParticipantCommandCheckpoint(checkpoint);
    target.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, raw);
    return true;
  } catch {
    return false;
  }
}

export function clearParticipantCommandCheckpoint(
  target: PresenterStorageLike | null = storage()
): boolean {
  if (!target) return false;
  try {
    target.removeItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createParticipantProtocolState(
  checkpoint?: ParticipantCommandCheckpointV2 | null
): ParticipantProtocolState {
  return {
    connection: 'ready',
    presenterInstanceId: null,
    lastHandledCommandId: checkpoint?.lastHandledCommandId ?? 0,
    lastConfirmedCommandId: checkpoint?.lastConfirmedCommandId ?? 0,
    facilitatedRevision: checkpoint?.facilitatedRevision ?? 0,
    modeStateRevision: checkpoint?.modeStateRevision ?? 0,
    runFailed: checkpoint?.runFailed ?? false,
    commandInFlight: false,
    lastHeartbeatSequence: 0,
  };
}

export function acceptParticipantClaim(
  state: ParticipantProtocolState,
  presenterInstanceId: string
): ParticipantClaimDecision {
  if (state.connection === 'closed' || state.connection === 'protocol-error') {
    return { status: 'rejected', state };
  }
  if (!isCanonicalUuidV4(presenterInstanceId)) {
    return { status: 'rejected', state: { ...state, connection: 'protocol-error' } };
  }
  if (state.presenterInstanceId === presenterInstanceId) {
    return { status: 'duplicate', state };
  }
  if (state.presenterInstanceId !== null) {
    return { status: 'rejected', state: { ...state, connection: 'protocol-error' } };
  }
  return {
    status: 'accepted',
    state: { ...state, connection: 'claimed', presenterInstanceId },
  };
}

export function beginParticipantCommand(
  state: ParticipantProtocolState,
  command: CommandBody
): ParticipantCommandBeginDecision {
  if (state.connection !== 'claimed') {
    return { status: 'reject', reason: 'not-claimed', state };
  }
  if (state.runFailed) {
    return { status: 'reject', reason: 'persistence-failed', state };
  }
  const decision = evaluateParticipantCommandOrder(command, {
    lastAppliedCommandId: state.lastHandledCommandId,
    facilitatedRevision: state.facilitatedRevision,
    modeStateRevision: state.modeStateRevision,
    commandInFlight: state.commandInFlight,
  });
  if (decision.status === 'accept') {
    return { status: 'accept', state: { ...state, commandInFlight: true } };
  }
  return { ...decision, state };
}

export function rejectParticipantCommand(
  state: ParticipantProtocolState,
  commandId: number
): ParticipantProtocolState {
  if (
    !state.commandInFlight ||
    !nonNegativeInteger(commandId) ||
    commandId !== state.lastHandledCommandId + 1
  ) {
    return { ...state, commandInFlight: false, connection: 'protocol-error' };
  }
  return {
    ...state,
    commandInFlight: false,
    lastHandledCommandId: commandId,
  };
}

export function participantCheckpointForState(
  state: ParticipantProtocolState,
  binding: PresenterProtocolBinding,
  updatedAt: string
): ParticipantCommandCheckpointV2 | null {
  if (
    !validBinding(binding) ||
    !validTimestamp(updatedAt) ||
    !nonNegativeInteger(state.lastHandledCommandId) ||
    !nonNegativeInteger(state.lastConfirmedCommandId) ||
    state.lastConfirmedCommandId > state.lastHandledCommandId ||
    !nonNegativeInteger(state.facilitatedRevision) ||
    !nonNegativeInteger(state.modeStateRevision)
  ) {
    return null;
  }
  return {
    format: PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
    v: PARTICIPANT_COMMAND_CHECKPOINT_VERSION,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    lastHandledCommandId: state.lastHandledCommandId,
    lastConfirmedCommandId: state.lastConfirmedCommandId,
    facilitatedRevision: state.facilitatedRevision,
    modeStateRevision: state.modeStateRevision,
    runFailed: state.runFailed,
    updatedAt,
  };
}

export function confirmParticipantCommand(
  state: ParticipantProtocolState,
  binding: PresenterProtocolBinding,
  commandId: number,
  projection: PlayerConfirmedProjection,
  updatedAt: string
): ParticipantCommandConfirmation {
  const normalized: PlayerConfirmedProjection = {
    ...projection,
    confirmedCommandId: commandId,
  };
  if (
    state.connection !== 'claimed' ||
    !state.commandInFlight ||
    !validBinding(binding) ||
    commandId !== state.lastHandledCommandId + 1 ||
    normalized.facilitatedRevision < state.facilitatedRevision ||
    normalized.modeStateRevision < state.modeStateRevision ||
    !validTimestamp(updatedAt) ||
    !isPlayerConfirmedProjection(normalized)
  ) {
    return {
      status: 'rejected',
      state: { ...state, commandInFlight: false, connection: 'protocol-error' },
    };
  }
  const runFailed =
    normalized.persistence.status === 'failed' || normalized.presentationEvents.incomplete;
  const nextState: ParticipantProtocolState = {
    ...state,
    commandInFlight: false,
    lastHandledCommandId: commandId,
    lastConfirmedCommandId: commandId,
    facilitatedRevision: normalized.facilitatedRevision,
    modeStateRevision: normalized.modeStateRevision,
    runFailed,
  };
  const checkpoint = participantCheckpointForState(nextState, binding, updatedAt);
  if (!checkpoint) {
    return {
      status: 'rejected',
      state: { ...nextState, connection: 'protocol-error' },
    };
  }
  return {
    status: 'confirmed',
    state: nextState,
    projection: normalized,
    checkpoint,
  };
}

export function observePresenterHeartbeat(
  state: ParticipantProtocolState,
  sequence: number
): ParticipantProtocolState {
  return heartbeatAdvances(sequence, state.lastHeartbeatSequence)
    ? { ...state, lastHeartbeatSequence: sequence }
    : state;
}

export function closeParticipantProtocol(
  state: ParticipantProtocolState
): ParticipantProtocolState {
  return { ...state, connection: 'closed', commandInFlight: false };
}

export interface ParticipantPresenterWindow {
  readonly closed?: boolean;
  postMessage(message: PresenterProtocolMessage, targetOrigin: string): void;
}

export interface ParticipantMessageTarget {
  addEventListener(type: 'message', listener: (event: PresenterMessageEventLike) => void): void;
  removeEventListener(type: 'message', listener: (event: PresenterMessageEventLike) => void): void;
}

export interface ParticipantIntervalScheduler {
  setInterval(handler: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface ParticipantBrowserControllerOptions {
  binding: PresenterProtocolBinding;
  expectedOrigin: string;
  participantInstanceId: string;
  presenterWindow: ParticipantPresenterWindow;
  messageTarget: ParticipantMessageTarget;
  executeCommand(command: PresenterCommand): Promise<PresenterCommandResult>;
  checkpoint?: ParticipantCommandCheckpointV2 | null;
  checkpointStorage?: PresenterStorageLike | null;
  heartbeatIntervalMs?: number;
  scheduler?: ParticipantIntervalScheduler;
  now?: () => string;
  onClaimed?: () => void;
  onStateChange?: (state: ParticipantProtocolState) => void;
}

export interface ParticipantBrowserController {
  start(): boolean;
  stop(reason?: ClosedBody['reason']): void;
  observeConfirmedProjection(projection: PlayerConfirmedProjection): boolean;
  getState(): ParticipantProtocolState;
  getProjection(): PlayerConfirmedProjection | null;
}

const DEFAULT_HEARTBEAT_INTERVAL_MS = 5_000;
const MIN_HEARTBEAT_INTERVAL_MS = 1_000;
const MAX_HEARTBEAT_INTERVAL_MS = 60_000;

function browserIntervalScheduler(): ParticipantIntervalScheduler | null {
  try {
    if (
      typeof globalThis.setInterval !== 'function' ||
      typeof globalThis.clearInterval !== 'function'
    ) {
      return null;
    }
    return {
      setInterval: (handler, delayMs) => globalThis.setInterval(handler, delayMs),
      clearInterval: (handle) =>
        globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>),
    };
  } catch {
    return null;
  }
}

function validExpectedOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      !url.username &&
      !url.password &&
      url.origin === value &&
      url.pathname === '/' &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

function failedProjection(
  projection: PlayerConfirmedProjection,
  reason: 'unavailable' | 'write-failed' = 'unavailable'
): PlayerConfirmedProjection {
  return {
    ...projection,
    persistence: { status: 'failed', reason },
  };
}

export function createParticipantBrowserController(
  options: ParticipantBrowserControllerOptions
): ParticipantBrowserController {
  let state = createParticipantProtocolState(options.checkpoint);
  let projection: PlayerConfirmedProjection | null = null;
  let started = false;
  let claimed = false;
  let heartbeatSequence = 0;
  let intervalHandle: unknown = null;
  let commandGeneration = 0;
  let deferredDuplicateCommandId: number | null = null;
  const now = options.now ?? (() => new Date().toISOString());
  const scheduler = options.scheduler ?? browserIntervalScheduler();
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;

  function notify(): void {
    options.onStateChange?.(state);
  }

  function setState(next: ParticipantProtocolState): void {
    if (next === state) return;
    state = next;
    notify();
  }

  function protocolFailure(): void {
    setState({ ...state, connection: 'protocol-error', commandInFlight: false, runFailed: true });
  }

  function send<T extends PresenterProtocolMessage['type']>(
    type: T,
    body: PresenterProtocolBodies[T]
  ): boolean {
    try {
      const message = createPresenterProtocolMessage(
        type,
        options.binding,
        body
      ) as PresenterProtocolMessage;
      options.presenterWindow.postMessage(message, options.expectedOrigin);
      return true;
    } catch {
      protocolFailure();
      return false;
    }
  }

  let lastSentSnapshot: string | null = null;
  function sendSnapshot(value: PlayerConfirmedProjection, onlyIfChanged = false): boolean {
    // Audience viewport changes can settle the same player projection again. Compare
    // the full payload: a persistence failure need not advance either revision.
    const snapshot = canonicalJson(jsonValue(value));
    if (onlyIfChanged && snapshot === lastSentSnapshot) return true;
    if (!send('SNAPSHOT', { projection: value })) return false;
    lastSentSnapshot = snapshot;
    return true;
  }

  function flushDeferredDuplicate(): boolean {
    if (
      deferredDuplicateCommandId === null ||
      projection === null ||
      state.connection !== 'claimed'
    ) {
      return false;
    }
    const commandId = deferredDuplicateCommandId;
    deferredDuplicateCommandId = null;
    if (!send('ACK', { commandId, status: 'duplicate', reason: null })) return false;
    return sendSnapshot(projection);
  }

  function saveStateCheckpoint(updatedAt: string): boolean {
    const checkpoint = participantCheckpointForState(state, options.binding, updatedAt);
    return !!checkpoint && saveParticipantCommandCheckpoint(checkpoint, options.checkpointStorage);
  }

  function checkpointRejectedCommand(commandId: number, updatedAt: string): boolean {
    const settled = rejectParticipantCommand(state, commandId);
    setState(settled);
    if (settled.connection === 'protocol-error') return false;
    if (saveStateCheckpoint(updatedAt)) return true;
    setState({ ...state, runFailed: true });
    return false;
  }

  async function handleCommand(command: CommandBody): Promise<void> {
    const begun = beginParticipantCommand(state, command);
    setState(begun.state);
    if (begun.status === 'duplicate') {
      if (!projection) {
        deferredDuplicateCommandId ??= command.commandId;
        return;
      }
      if (!send('ACK', { commandId: command.commandId, status: 'duplicate', reason: null })) return;
      sendSnapshot(projection);
      return;
    }
    if (begun.status === 'reject') {
      send('ACK', {
        commandId: command.commandId,
        status: 'rejected',
        reason: begun.reason,
      });
      return;
    }

    const generation = commandGeneration;
    let result: PresenterCommandResult;
    try {
      result = await options.executeCommand(command.command);
    } catch {
      if (!started || generation !== commandGeneration) return;
      const updatedAt = now();
      checkpointRejectedCommand(command.commandId, updatedAt);
      setState({ ...state, runFailed: true });
      send('ACK', {
        commandId: command.commandId,
        status: 'rejected',
        reason: 'protocol-error',
      });
      return;
    }

    if (!started || generation !== commandGeneration) return;
    const updatedAt = now();
    if (result.status === 'rejected') {
      const saved = checkpointRejectedCommand(command.commandId, updatedAt);
      send('ACK', {
        commandId: command.commandId,
        status: 'rejected',
        reason: saved ? result.reason : 'protocol-error',
      });
      return;
    }

    const confirmed = confirmParticipantCommand(
      state,
      options.binding,
      command.commandId,
      result.projection,
      updatedAt
    );
    if (confirmed.status !== 'confirmed') {
      setState(confirmed.state);
      send('ACK', {
        commandId: command.commandId,
        status: 'rejected',
        reason: 'protocol-error',
      });
      return;
    }

    setState(confirmed.state);
    let nextProjection = confirmed.projection;
    if (!saveParticipantCommandCheckpoint(confirmed.checkpoint, options.checkpointStorage)) {
      setState({ ...state, runFailed: true });
      nextProjection = failedProjection(nextProjection);
    }
    projection = nextProjection;
    if (!send('ACK', { commandId: command.commandId, status: 'accepted', reason: null })) return;
    sendSnapshot(nextProjection);
  }

  function handleMessage(event: PresenterMessageEventLike): void {
    if (event.origin !== options.expectedOrigin || event.source !== options.presenterWindow) return;
    const foreign = record(event.data);
    // Only demultiplex the audience namespace; its listener owns payload validation.
    if (
      foreign &&
      !('protocol' in foreign) &&
      Object.hasOwn(foreign, 'format') &&
      foreign.format === 'cynario-audience-request/1'
    )
      return;
    const validated = validatePresenterMessageEvent(event, {
      binding: options.binding,
      origin: options.expectedOrigin,
      source: options.presenterWindow,
    });
    if (validated.status === 'binding-mismatch') return;
    if (validated.status !== 'ok') {
      if (validated.status !== 'origin-mismatch' && validated.status !== 'source-mismatch') {
        protocolFailure();
      }
      return;
    }

    const message = validated.message;
    switch (message.type) {
      case 'CLAIM': {
        const decision = acceptParticipantClaim(
          state,
          (message as PresenterProtocolMessage<'CLAIM'>).body.presenterInstanceId
        );
        setState(decision.state);
        if (decision.status === 'accepted') {
          claimed = true;
          options.onClaimed?.();
        }
        if (decision.status === 'rejected') return;
        if (projection) sendSnapshot(projection);
        return;
      }
      case 'COMMAND':
        void handleCommand((message as PresenterProtocolMessage<'COMMAND'>).body);
        return;
      case 'HEARTBEAT':
        if (!claimed) return;
        setState(
          observePresenterHeartbeat(
            state,
            (message as PresenterProtocolMessage<'HEARTBEAT'>).body.sequence
          )
        );
        return;
      case 'CLOSED':
        setState(closeParticipantProtocol(state));
        teardown(false);
        return;
      default:
        protocolFailure();
    }
  }

  function heartbeat(): void {
    if (!started) return;
    if (options.presenterWindow.closed) {
      setState(closeParticipantProtocol(state));
      teardown(false);
      return;
    }
    heartbeatSequence += 1;
    send('HEARTBEAT', { sequence: heartbeatSequence, sentAt: now() });
  }

  function teardown(sendClosed: boolean, reason: ClosedBody['reason'] = 'closed'): void {
    if (!started) return;
    started = false;
    commandGeneration += 1;
    deferredDuplicateCommandId = null;
    options.messageTarget.removeEventListener('message', handleMessage);
    if (intervalHandle !== null && scheduler) {
      scheduler.clearInterval(intervalHandle);
      intervalHandle = null;
    }
    if (sendClosed && !options.presenterWindow.closed) {
      send('CLOSED', { reason });
    }
  }

  return {
    start(): boolean {
      if (started) return true;
      if (
        !validBinding(options.binding) ||
        !validExpectedOrigin(options.expectedOrigin) ||
        !isCanonicalUuidV4(options.participantInstanceId) ||
        !Number.isSafeInteger(heartbeatIntervalMs) ||
        heartbeatIntervalMs < MIN_HEARTBEAT_INTERVAL_MS ||
        heartbeatIntervalMs > MAX_HEARTBEAT_INTERVAL_MS
      ) {
        protocolFailure();
        return false;
      }
      started = true;
      options.messageTarget.addEventListener('message', handleMessage);
      if (!send('READY', { participantInstanceId: options.participantInstanceId })) {
        teardown(false);
        return false;
      }
      if (scheduler) {
        intervalHandle = scheduler.setInterval(heartbeat, heartbeatIntervalMs);
      }
      notify();
      return true;
    },
    stop(reason = 'closed'): void {
      if (!started) return;
      setState(closeParticipantProtocol(state));
      teardown(true, reason);
    },
    observeConfirmedProjection(value): boolean {
      if (!started || state.commandInFlight || !isPlayerConfirmedProjection(value)) return false;
      const normalized: PlayerConfirmedProjection = {
        ...value,
        confirmedCommandId: state.lastConfirmedCommandId,
      };
      if (
        !isPlayerConfirmedProjection(normalized) ||
        normalized.facilitatedRevision < state.facilitatedRevision ||
        normalized.modeStateRevision < state.modeStateRevision
      ) {
        protocolFailure();
        return false;
      }
      let nextProjection =
        state.runFailed &&
        normalized.persistence.status !== 'failed' &&
        !normalized.presentationEvents.incomplete
          ? failedProjection(normalized)
          : normalized;
      const runFailed =
        state.runFailed ||
        nextProjection.persistence.status === 'failed' ||
        nextProjection.presentationEvents.incomplete;
      setState({
        ...state,
        facilitatedRevision: nextProjection.facilitatedRevision,
        modeStateRevision: nextProjection.modeStateRevision,
        runFailed,
      });
      if (!saveStateCheckpoint(now())) {
        setState({ ...state, runFailed: true });
        nextProjection = failedProjection(normalized);
      }
      projection = nextProjection;
      if (deferredDuplicateCommandId !== null) return flushDeferredDuplicate();
      return state.connection === 'claimed' ? sendSnapshot(nextProjection, true) : true;
    },
    getState: () => state,
    getProjection: () => projection,
  };
}
