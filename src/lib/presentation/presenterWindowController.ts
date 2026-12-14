import { canonicalJson, jsonValue } from '@/lib/canonicalJson';
import { uuid } from '@/lib/uuid';
import type { SlidesPosition } from '@/lib/slides/presenterAdapter';
import { isCanonicalUuidV4 } from '@/types/scenario';
import {
  ackMatchesPendingCommand,
  createPresenterProtocolMessage,
  heartbeatAdvances,
  isPresenterCommand,
  nextPresenterCommandId,
  snapshotAdvancesConfirmation,
  validatePresenterMessageEvent,
  type ClosedBody,
  type PlayerConfirmedProjection,
  type PresenterCommand,
  type PresenterCommandRejectionReason,
  type PresenterMessageEventLike,
  type PresenterProtocolBinding,
  type PresenterProtocolBodies,
  type PresenterProtocolMessage,
} from './presenterProtocol';
import type { PresenterStorageLike } from './presenterSession';

export const PRESENTER_WINDOW_CHECKPOINT_FORMAT = 'cynario-presenter-window-checkpoint/2' as const;
export const PRESENTER_WINDOW_CHECKPOINT_VERSION = 2 as const;
export const PRESENTER_WINDOW_CHECKPOINT_MAX_BYTES = 8 * 1024;
export const PRESENTER_WINDOW_CHECKPOINT_KEY = 'cynario_presenter_window_checkpoint' as const;

const MAX_SCENARIO_ID_LENGTH = 1_024;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 5_000;
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 15_000;
const MIN_HEARTBEAT_INTERVAL_MS = 1_000;
const MAX_HEARTBEAT_INTERVAL_MS = 60_000;
const encoder = new TextEncoder();

export interface PresenterWindowCheckpointV2 {
  format: typeof PRESENTER_WINDOW_CHECKPOINT_FORMAT;
  v: typeof PRESENTER_WINDOW_CHECKPOINT_VERSION;
  scenarioId: string;
  runId: string;
  sessionNonce: string;
  presenterInstanceId: string;
  lastIssuedCommandId: number;
  confirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  pendingCommandId: number | null;
  updatedAt: string;
}

export type PresenterWindowCheckpointReadResult =
  | { status: 'ok'; checkpoint: PresenterWindowCheckpointV2 }
  | { status: 'none' | 'refused-version' | 'corrupt' | 'binding-mismatch' | 'unavailable' };

export type PresenterConnectionState =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'heartbeat-lost'
  | 'closed'
  | 'navigated-away'
  | 'popup-blocked'
  | 'protocol-error';

export interface PresenterWindowControllerState {
  connection: PresenterConnectionState;
  presenterInstanceId: string | null;
  participantInstanceId: string | null;
  lastIssuedCommandId: number;
  confirmedCommandId: number;
  facilitatedRevision: number;
  modeStateRevision: number;
  pendingCommandId: number | null;
  fullSnapshotReceived: boolean;
  lastParticipantHeartbeatSequence: number;
  pendingAcknowledgement: 'accepted' | 'duplicate' | null;
  lastCommandRejection: PresenterCommandRejectionReason | null;
}

export interface PresenterParticipantWindow {
  readonly closed?: boolean;
  postMessage(message: PresenterProtocolMessage, targetOrigin: string): void;
}

export interface PresenterWindowMessageTarget {
  addEventListener(type: 'message', listener: (event: PresenterMessageEventLike) => void): void;
  removeEventListener(type: 'message', listener: (event: PresenterMessageEventLike) => void): void;
}

export interface PresenterWindowIntervalScheduler {
  setInterval(handler: () => void, delayMs: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface PresenterWindowControllerOptions {
  binding: PresenterProtocolBinding;
  expectedOrigin: string;
  participantWindow: PresenterParticipantWindow | null;
  messageTarget: PresenterWindowMessageTarget;
  checkpointStorage?: PresenterStorageLike | null;
  createPresenterInstanceId?: () => string;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  scheduler?: PresenterWindowIntervalScheduler;
  now?: () => string;
  onStateChange?: (state: PresenterWindowControllerState) => void;
  onProjectionChange?: (projection: PlayerConfirmedProjection) => void;
}

export interface PresenterWindowController {
  start(): boolean;
  stop(reason?: ClosedBody['reason']): void;
  choose(outputId: string): boolean;
  continue(): boolean;
  back(): boolean;
  slidesNavigate(sceneId: string, target: SlidesPosition): boolean;
  slidesExit(sceneId: string, outputId: string): boolean;
  getState(): PresenterWindowControllerState;
  getProjection(): PlayerConfirmedProjection | null;
}

function browserSessionStorage(): PresenterStorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function browserIntervalScheduler(): PresenterWindowIntervalScheduler | null {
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

function versionStatus(value: unknown): 'known' | 'future' | 'corrupt' {
  const object = record(value);
  if (!object || typeof object.format !== 'string' || typeof object.v !== 'number') {
    return 'corrupt';
  }
  return object.format === PRESENTER_WINDOW_CHECKPOINT_FORMAT &&
    object.v === PRESENTER_WINDOW_CHECKPOINT_VERSION
    ? 'known'
    : 'future';
}

function checkpointMatchesBinding(
  checkpoint: PresenterWindowCheckpointV2,
  binding: PresenterProtocolBinding
): boolean {
  return (
    checkpoint.scenarioId === binding.scenarioId &&
    checkpoint.runId === binding.runId &&
    checkpoint.sessionNonce === binding.sessionNonce
  );
}

function validCheckpoint(value: unknown): value is PresenterWindowCheckpointV2 {
  const checkpoint = record(value);
  return !!(
    checkpoint &&
    exactKeys(checkpoint, [
      'format',
      'v',
      'scenarioId',
      'runId',
      'sessionNonce',
      'presenterInstanceId',
      'lastIssuedCommandId',
      'confirmedCommandId',
      'facilitatedRevision',
      'modeStateRevision',
      'pendingCommandId',
      'updatedAt',
    ]) &&
    checkpoint.format === PRESENTER_WINDOW_CHECKPOINT_FORMAT &&
    checkpoint.v === PRESENTER_WINDOW_CHECKPOINT_VERSION &&
    validScenarioId(checkpoint.scenarioId) &&
    isCanonicalUuidV4(checkpoint.runId) &&
    isCanonicalUuidV4(checkpoint.sessionNonce) &&
    isCanonicalUuidV4(checkpoint.presenterInstanceId) &&
    nonNegativeInteger(checkpoint.lastIssuedCommandId) &&
    nonNegativeInteger(checkpoint.confirmedCommandId) &&
    (checkpoint.confirmedCommandId as number) <= (checkpoint.lastIssuedCommandId as number) &&
    nonNegativeInteger(checkpoint.facilitatedRevision) &&
    nonNegativeInteger(checkpoint.modeStateRevision) &&
    (checkpoint.pendingCommandId === null ||
      (nonNegativeInteger(checkpoint.pendingCommandId) &&
        (checkpoint.pendingCommandId as number) > 0 &&
        checkpoint.pendingCommandId === checkpoint.lastIssuedCommandId &&
        (checkpoint.pendingCommandId as number) > (checkpoint.confirmedCommandId as number))) &&
    validTimestamp(checkpoint.updatedAt)
  );
}

export function inspectSerializedPresenterWindowCheckpoint(
  raw: string
): Exclude<
  PresenterWindowCheckpointReadResult,
  { status: 'none' | 'binding-mismatch' | 'unavailable' }
> {
  if (encoder.encode(raw).byteLength > PRESENTER_WINDOW_CHECKPOINT_MAX_BYTES) {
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
  if (status === 'corrupt' || !validCheckpoint(parsed)) return { status: 'corrupt' };
  return { status: 'ok', checkpoint: parsed };
}

export function readPresenterWindowCheckpoint(
  binding: PresenterProtocolBinding,
  target: PresenterStorageLike | null = browserSessionStorage()
): PresenterWindowCheckpointReadResult {
  if (!target) return { status: 'unavailable' };
  let raw: string | null;
  try {
    raw = target.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
  } catch {
    return { status: 'unavailable' };
  }
  if (raw === null) return { status: 'none' };
  const inspected = inspectSerializedPresenterWindowCheckpoint(raw);
  if (inspected.status !== 'ok') return inspected;
  return checkpointMatchesBinding(inspected.checkpoint, binding)
    ? inspected
    : { status: 'binding-mismatch' };
}

export function serializePresenterWindowCheckpoint(
  checkpoint: PresenterWindowCheckpointV2
): string {
  const raw = canonicalJson(jsonValue(checkpoint));
  const inspected = inspectSerializedPresenterWindowCheckpoint(raw);
  if (inspected.status !== 'ok') throw new Error('Invalid presenter window checkpoint.');
  return raw;
}

export function savePresenterWindowCheckpoint(
  checkpoint: PresenterWindowCheckpointV2,
  target: PresenterStorageLike | null = browserSessionStorage()
): boolean {
  if (!target) return false;
  try {
    target.setItem(PRESENTER_WINDOW_CHECKPOINT_KEY, serializePresenterWindowCheckpoint(checkpoint));
    return true;
  } catch {
    return false;
  }
}

export function clearPresenterWindowCheckpoint(
  target: PresenterStorageLike | null = browserSessionStorage()
): boolean {
  if (!target) return false;
  try {
    target.removeItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createPresenterWindowCheckpoint(
  binding: PresenterProtocolBinding,
  presenterInstanceId: string,
  updatedAt: string
): PresenterWindowCheckpointV2 | null {
  const checkpoint: PresenterWindowCheckpointV2 = {
    format: PRESENTER_WINDOW_CHECKPOINT_FORMAT,
    v: PRESENTER_WINDOW_CHECKPOINT_VERSION,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    presenterInstanceId,
    lastIssuedCommandId: 0,
    confirmedCommandId: 0,
    facilitatedRevision: 0,
    modeStateRevision: 0,
    pendingCommandId: null,
    updatedAt,
  };
  return validBinding(binding) && validCheckpoint(checkpoint) ? checkpoint : null;
}

function stateFromCheckpoint(
  checkpoint: PresenterWindowCheckpointV2,
  connection: PresenterConnectionState
): PresenterWindowControllerState {
  return {
    connection,
    presenterInstanceId: checkpoint.presenterInstanceId,
    participantInstanceId: null,
    lastIssuedCommandId: checkpoint.lastIssuedCommandId,
    confirmedCommandId: checkpoint.confirmedCommandId,
    facilitatedRevision: checkpoint.facilitatedRevision,
    modeStateRevision: checkpoint.modeStateRevision,
    pendingCommandId: checkpoint.pendingCommandId,
    fullSnapshotReceived: false,
    lastParticipantHeartbeatSequence: 0,
    pendingAcknowledgement: null,
    lastCommandRejection: null,
  };
}

function checkpointFromState(
  state: PresenterWindowControllerState,
  binding: PresenterProtocolBinding,
  updatedAt: string
): PresenterWindowCheckpointV2 | null {
  if (!state.presenterInstanceId) return null;
  const checkpoint: PresenterWindowCheckpointV2 = {
    format: PRESENTER_WINDOW_CHECKPOINT_FORMAT,
    v: PRESENTER_WINDOW_CHECKPOINT_VERSION,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    presenterInstanceId: state.presenterInstanceId,
    lastIssuedCommandId: state.lastIssuedCommandId,
    confirmedCommandId: state.confirmedCommandId,
    facilitatedRevision: state.facilitatedRevision,
    modeStateRevision: state.modeStateRevision,
    pendingCommandId: state.pendingCommandId,
    updatedAt,
  };
  return validCheckpoint(checkpoint) ? checkpoint : null;
}

function closedState(reason: ClosedBody['reason']): PresenterConnectionState {
  return reason === 'navigated-away' ? 'navigated-away' : 'closed';
}

type PresenterUnloadGate = 'none' | 'await-ready' | 'await-live-activity';

export function createPresenterWindowController(
  options: PresenterWindowControllerOptions
): PresenterWindowController {
  const storage =
    options.checkpointStorage === undefined ? browserSessionStorage() : options.checkpointStorage;
  const scheduler = options.scheduler ?? browserIntervalScheduler();
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? DEFAULT_HEARTBEAT_TIMEOUT_MS;
  const now = options.now ?? (() => new Date().toISOString());
  const createInstanceId = options.createPresenterInstanceId ?? uuid;
  let state: PresenterWindowControllerState = {
    connection: options.participantWindow ? 'connecting' : 'popup-blocked',
    presenterInstanceId: null,
    participantInstanceId: null,
    lastIssuedCommandId: 0,
    confirmedCommandId: 0,
    facilitatedRevision: 0,
    modeStateRevision: 0,
    pendingCommandId: null,
    fullSnapshotReceived: false,
    lastParticipantHeartbeatSequence: 0,
    pendingAcknowledgement: null,
    lastCommandRejection: null,
  };
  let projection: PlayerConfirmedProjection | null = null;
  let started = false;
  let pinned = false;
  let intervalHandle: unknown = null;
  let heartbeatSequence = 0;
  let lastParticipantHeartbeatAt = 0;
  let generation = 0;
  let unloadGate: PresenterUnloadGate = 'none';
  let replacementReadyPendingSnapshot = false;
  let lateUnloadRecoveryArmed = false;

  function notifyState(): void {
    options.onStateChange?.(state);
  }

  function setState(next: PresenterWindowControllerState): void {
    if (next === state) return;
    state = next;
    notifyState();
  }

  function teardown(): void {
    if (!started) return;
    started = false;
    generation += 1;
    options.messageTarget.removeEventListener('message', handleMessage);
    if (intervalHandle !== null && scheduler) {
      scheduler.clearInterval(intervalHandle);
      intervalHandle = null;
    }
  }

  function protocolFailure(): void {
    setState({ ...state, connection: 'protocol-error', fullSnapshotReceived: false });
    teardown();
  }

  function currentTime(): { iso: string; milliseconds: number } | null {
    const iso = now();
    if (!validTimestamp(iso)) return null;
    return { iso, milliseconds: Date.parse(iso) };
  }

  function persist(next: PresenterWindowControllerState, updatedAt: string): boolean {
    const checkpoint = checkpointFromState(next, options.binding, updatedAt);
    return !!checkpoint && savePresenterWindowCheckpoint(checkpoint, storage);
  }

  function participantIsClosed(): boolean | null {
    try {
      return options.participantWindow?.closed === true;
    } catch {
      return null;
    }
  }

  function send<T extends PresenterProtocolMessage['type']>(
    type: T,
    body: PresenterProtocolBodies[T]
  ): boolean {
    if (!started || !options.participantWindow) return false;
    try {
      const message = createPresenterProtocolMessage(
        type,
        options.binding,
        body
      ) as PresenterProtocolMessage;
      options.participantWindow.postMessage(message, options.expectedOrigin);
      return true;
    } catch {
      protocolFailure();
      return false;
    }
  }

  function sendClaim(): boolean {
    return (
      !!state.presenterInstanceId &&
      send('CLAIM', { presenterInstanceId: state.presenterInstanceId })
    );
  }

  function beginReconnect(participantInstanceId: string): void {
    const time = currentTime();
    if (!time) {
      protocolFailure();
      return;
    }
    const newParticipant = state.participantInstanceId !== participantInstanceId;
    const replacementParticipant = pinned && newParticipant;
    lastParticipantHeartbeatAt = time.milliseconds;
    unloadGate = 'none';
    replacementReadyPendingSnapshot = replacementParticipant;
    lateUnloadRecoveryArmed = false;
    setState({
      ...state,
      connection: pinned ? 'reconnecting' : 'connecting',
      participantInstanceId,
      fullSnapshotReceived: false,
      lastParticipantHeartbeatSequence: newParticipant ? 0 : state.lastParticipantHeartbeatSequence,
      pendingAcknowledgement: null,
    });
    pinned = true;
    sendClaim();
  }

  function handleReady(message: PresenterProtocolMessage<'READY'>): void {
    beginReconnect(message.body.participantInstanceId);
  }

  function handleSnapshot(message: PresenterProtocolMessage<'SNAPSHOT'>): void {
    if (unloadGate === 'await-ready') return;
    if (!pinned) {
      protocolFailure();
      return;
    }
    const incoming = message.body.projection;
    const confirmsCurrent = incoming.confirmedCommandId === state.confirmedCommandId;
    const confirmsPending =
      state.pendingCommandId !== null && incoming.confirmedCommandId === state.pendingCommandId;
    if (!confirmsCurrent && !confirmsPending) {
      protocolFailure();
      return;
    }
    if (
      !snapshotAdvancesConfirmation(incoming, {
        confirmedCommandId: state.confirmedCommandId,
        facilitatedRevision: state.facilitatedRevision,
        modeStateRevision: state.modeStateRevision,
      })
    ) {
      protocolFailure();
      return;
    }
    if (
      state.pendingCommandId !== null &&
      confirmsCurrent &&
      (incoming.facilitatedRevision !== state.facilitatedRevision ||
        incoming.modeStateRevision !== state.modeStateRevision)
    ) {
      protocolFailure();
      return;
    }

    const time = currentTime();
    if (!time) {
      protocolFailure();
      return;
    }
    const reconnectSnapshot = !state.fullSnapshotReceived;
    const advancesProjection =
      state.pendingCommandId !== null && confirmsCurrent
        ? false
        : projection === null ||
          reconnectSnapshot ||
          incoming.confirmedCommandId > state.confirmedCommandId ||
          incoming.facilitatedRevision > state.facilitatedRevision ||
          incoming.modeStateRevision > state.modeStateRevision;
    const pendingCommandId = confirmsPending ? null : state.pendingCommandId;
    const next: PresenterWindowControllerState = {
      ...state,
      connection: 'connected',
      confirmedCommandId: incoming.confirmedCommandId,
      facilitatedRevision: incoming.facilitatedRevision,
      modeStateRevision: incoming.modeStateRevision,
      pendingCommandId,
      fullSnapshotReceived: true,
      pendingAcknowledgement: null,
      lastCommandRejection: null,
    };
    if (!persist(next, time.iso)) {
      protocolFailure();
      return;
    }
    unloadGate = 'none';
    if (replacementReadyPendingSnapshot) {
      replacementReadyPendingSnapshot = false;
      lateUnloadRecoveryArmed = true;
    }
    setState(next);
    if (advancesProjection) {
      projection = incoming;
      options.onProjectionChange?.(incoming);
    }
  }

  function handleAck(message: PresenterProtocolMessage<'ACK'>): void {
    if (!pinned || !ackMatchesPendingCommand(message.body, state.pendingCommandId)) return;
    if (message.body.status !== 'rejected') {
      setState({ ...state, pendingAcknowledgement: message.body.status });
      return;
    }
    const time = currentTime();
    if (!time) {
      protocolFailure();
      return;
    }
    const next: PresenterWindowControllerState = {
      ...state,
      pendingCommandId: null,
      pendingAcknowledgement: null,
      lastCommandRejection: message.body.reason,
    };
    if (!persist(next, time.iso)) {
      protocolFailure();
      return;
    }
    setState(next);
  }

  function handleHeartbeat(message: PresenterProtocolMessage<'HEARTBEAT'>): void {
    if (!pinned) {
      protocolFailure();
      return;
    }
    if (!heartbeatAdvances(message.body.sequence, state.lastParticipantHeartbeatSequence)) return;
    const time = currentTime();
    if (!time) {
      protocolFailure();
      return;
    }
    lastParticipantHeartbeatAt = time.milliseconds;
    const reconnecting = state.connection === 'heartbeat-lost';
    const clearsUnloadGate = unloadGate === 'await-live-activity' && state.fullSnapshotReceived;
    if (clearsUnloadGate) unloadGate = 'none';
    setState({
      ...state,
      connection: clearsUnloadGate ? 'connected' : reconnecting ? 'reconnecting' : state.connection,
      fullSnapshotReceived: reconnecting ? false : state.fullSnapshotReceived,
      lastParticipantHeartbeatSequence: message.body.sequence,
    });
    if (reconnecting) sendClaim();
  }

  function handleClosed(message: PresenterProtocolMessage<'CLOSED'>): void {
    if (message.body.reason === 'unload') {
      if (unloadGate === 'none') {
        unloadGate =
          lateUnloadRecoveryArmed && state.connection === 'connected' && state.fullSnapshotReceived
            ? 'await-live-activity'
            : 'await-ready';
        lateUnloadRecoveryArmed = false;
      }
      setState({ ...state, connection: 'reconnecting' });
      return;
    }
    setState({
      ...state,
      connection: closedState(message.body.reason),
      fullSnapshotReceived: false,
    });
    teardown();
  }

  function handleMessage(event: PresenterMessageEventLike): void {
    if (!started || !options.participantWindow) return;
    if (event.origin !== options.expectedOrigin || event.source !== options.participantWindow)
      return;
    const foreign = record(event.data);
    // Only demultiplex the audience namespace; its listener owns payload validation.
    if (
      foreign &&
      !('protocol' in foreign) &&
      Object.hasOwn(foreign, 'format') &&
      foreign.format === 'cynario-audience-local/1'
    )
      return;
    const validated = validatePresenterMessageEvent(event, {
      binding: options.binding,
      origin: options.expectedOrigin,
      source: options.participantWindow,
    });
    if (validated.status === 'binding-mismatch') return;
    if (validated.status !== 'ok') {
      protocolFailure();
      return;
    }
    const message = validated.message;
    switch (message.type) {
      case 'READY':
        handleReady(message as PresenterProtocolMessage<'READY'>);
        return;
      case 'SNAPSHOT':
        handleSnapshot(message as PresenterProtocolMessage<'SNAPSHOT'>);
        return;
      case 'ACK':
        handleAck(message as PresenterProtocolMessage<'ACK'>);
        return;
      case 'HEARTBEAT':
        handleHeartbeat(message as PresenterProtocolMessage<'HEARTBEAT'>);
        return;
      case 'CLOSED':
        handleClosed(message as PresenterProtocolMessage<'CLOSED'>);
        return;
      default:
        protocolFailure();
    }
  }

  function heartbeat(): void {
    if (!started || !pinned) return;
    const closed = participantIsClosed();
    if (closed === null) {
      setState({ ...state, connection: 'navigated-away', fullSnapshotReceived: false });
      teardown();
      return;
    }
    if (closed) {
      setState({ ...state, connection: 'closed', fullSnapshotReceived: false });
      teardown();
      return;
    }
    const time = currentTime();
    if (!time) {
      protocolFailure();
      return;
    }
    if (
      lastParticipantHeartbeatAt > 0 &&
      time.milliseconds - lastParticipantHeartbeatAt >= heartbeatTimeoutMs &&
      state.connection !== 'heartbeat-lost'
    ) {
      setState({ ...state, connection: 'heartbeat-lost', fullSnapshotReceived: false });
      sendClaim();
    }
    heartbeatSequence += 1;
    send('HEARTBEAT', { sequence: heartbeatSequence, sentAt: time.iso });
  }

  function issue(command: PresenterCommand): boolean {
    if (
      !started ||
      !pinned ||
      state.connection !== 'connected' ||
      !state.fullSnapshotReceived ||
      state.pendingCommandId !== null ||
      !projection ||
      !isPresenterCommand(command)
    ) {
      return false;
    }
    const commandId = nextPresenterCommandId(state.lastIssuedCommandId);
    const time = currentTime();
    if (commandId === null || !time) {
      protocolFailure();
      return false;
    }
    const next: PresenterWindowControllerState = {
      ...state,
      lastIssuedCommandId: commandId,
      pendingCommandId: commandId,
      pendingAcknowledgement: null,
      lastCommandRejection: null,
    };
    if (!persist(next, time.iso)) {
      protocolFailure();
      return false;
    }
    setState(next);
    return send('COMMAND', {
      commandId,
      baseRevision: state.facilitatedRevision,
      baseModeStateRevision: state.modeStateRevision,
      command,
    });
  }

  return {
    start(): boolean {
      if (started) return true;
      if (!options.participantWindow) {
        setState({ ...state, connection: 'popup-blocked' });
        return false;
      }
      if (
        !validBinding(options.binding) ||
        !validExpectedOrigin(options.expectedOrigin) ||
        !Number.isSafeInteger(heartbeatIntervalMs) ||
        heartbeatIntervalMs < MIN_HEARTBEAT_INTERVAL_MS ||
        heartbeatIntervalMs > MAX_HEARTBEAT_INTERVAL_MS ||
        !Number.isSafeInteger(heartbeatTimeoutMs) ||
        heartbeatTimeoutMs < heartbeatIntervalMs ||
        heartbeatTimeoutMs > MAX_HEARTBEAT_INTERVAL_MS * 10
      ) {
        protocolFailure();
        return false;
      }
      const closed = participantIsClosed();
      if (closed === null) {
        setState({ ...state, connection: 'navigated-away' });
        return false;
      }
      if (closed) {
        setState({ ...state, connection: 'closed' });
        return false;
      }
      const time = currentTime();
      if (!time) {
        protocolFailure();
        return false;
      }
      const read = readPresenterWindowCheckpoint(options.binding, storage);
      let checkpoint: PresenterWindowCheckpointV2;
      if (read.status === 'ok') {
        if (read.checkpoint.pendingCommandId !== null) {
          protocolFailure();
          return false;
        }
        checkpoint = read.checkpoint;
      } else if (read.status === 'none') {
        const created = createPresenterWindowCheckpoint(
          options.binding,
          createInstanceId(),
          time.iso
        );
        if (!created || !savePresenterWindowCheckpoint(created, storage)) {
          protocolFailure();
          return false;
        }
        checkpoint = created;
      } else {
        protocolFailure();
        return false;
      }
      state = stateFromCheckpoint(checkpoint, 'connecting');
      started = true;
      generation += 1;
      options.messageTarget.addEventListener('message', handleMessage);
      if (scheduler) intervalHandle = scheduler.setInterval(heartbeat, heartbeatIntervalMs);
      notifyState();
      return true;
    },
    stop(reason = 'closed'): void {
      if (!started) return;
      const activeGeneration = generation;
      if (participantIsClosed() === false && activeGeneration === generation) {
        send('CLOSED', { reason });
      }
      setState({ ...state, connection: closedState(reason), fullSnapshotReceived: false });
      teardown();
    },
    choose(outputId: string): boolean {
      return issue({ kind: 'choose', outputId });
    },
    continue(): boolean {
      return issue({ kind: 'continue' });
    },
    back(): boolean {
      return issue({ kind: 'back' });
    },
    slidesNavigate(sceneId, target): boolean {
      return issue({
        kind: 'slides.navigate',
        sceneId,
        target: {
          horizontal: target.horizontal,
          vertical: target.vertical,
          ...(target.step !== undefined ? { step: target.step } : {}),
        },
      });
    },
    slidesExit(sceneId, outputId): boolean {
      return issue({ kind: 'slides.exit', sceneId, outputId });
    },
    getState: () => state,
    getProjection: () => projection,
  };
}
