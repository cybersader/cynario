import { describe, expect, it, vi } from 'vitest';
import {
  createPresenterProtocolMessage,
  type ClosedBody,
  type PlayerConfirmedProjection,
  type PresenterMessageEventLike,
  type PresenterProtocolBinding,
  type PresenterProtocolMessage,
} from './presenterProtocol';
import {
  PRESENTER_WINDOW_CHECKPOINT_FORMAT,
  PRESENTER_WINDOW_CHECKPOINT_KEY,
  clearPresenterWindowCheckpoint,
  createPresenterWindowController,
  inspectSerializedPresenterWindowCheckpoint,
  readPresenterWindowCheckpoint,
  savePresenterWindowCheckpoint,
  serializePresenterWindowCheckpoint,
  type PresenterParticipantWindow,
  type PresenterWindowCheckpointV2,
  type PresenterWindowIntervalScheduler,
  type PresenterWindowMessageTarget,
} from './presenterWindowController';
import type { PresenterStorageLike } from './presenterSession';

const ORIGIN = 'https://cynar.io';
const INITIAL_TIME = '2026-08-28T22:00:00.000Z';
const binding: PresenterProtocolBinding = {
  scenarioId: 'presenter-window-controller',
  runId: '11111111-1111-4111-8111-111111111111',
  sessionNonce: '22222222-2222-4222-8222-222222222222',
};
const freshBinding: PresenterProtocolBinding = {
  scenarioId: binding.scenarioId,
  runId: '77777777-7777-4777-8777-777777777777',
  sessionNonce: '88888888-8888-4888-8888-888888888888',
};
const PRESENTER_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_PRESENTER_ID = '44444444-4444-4444-8444-444444444444';
const PARTICIPANT_ID = '55555555-5555-4555-8555-555555555555';
const RELOADED_PARTICIPANT_ID = '66666666-6666-4666-8666-666666666666';

class MemoryStorage implements PresenterStorageLike {
  readonly values = new Map<string, string>();
  get length(): number {
    return this.values.size;
  }
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    this.values.delete(key);
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
}

class FakeParticipantWindow implements PresenterParticipantWindow {
  closed = false;
  readonly sent: Array<{ message: PresenterProtocolMessage; targetOrigin: string }> = [];
  postMessage(message: PresenterProtocolMessage, targetOrigin: string): void {
    this.sent.push({ message, targetOrigin });
  }
}

class FakeMessageTarget implements PresenterWindowMessageTarget {
  listener: ((event: PresenterMessageEventLike) => void) | null = null;
  addEventListener(_type: 'message', listener: (event: PresenterMessageEventLike) => void): void {
    this.listener = listener;
  }
  removeEventListener(
    _type: 'message',
    listener: (event: PresenterMessageEventLike) => void
  ): void {
    if (this.listener === listener) this.listener = null;
  }
  emit(data: unknown, origin: string, source: unknown): void {
    this.listener?.({ data, origin, source });
  }
}

class FakeScheduler implements PresenterWindowIntervalScheduler {
  handler: (() => void) | null = null;
  cleared = false;
  setInterval(handler: () => void): unknown {
    this.handler = handler;
    return 1;
  }
  clearInterval(): void {
    this.cleared = true;
    this.handler = null;
  }
  tick(): void {
    this.handler?.();
  }
}

function checkpoint(overrides: Partial<PresenterWindowCheckpointV2> = {}) {
  return {
    format: PRESENTER_WINDOW_CHECKPOINT_FORMAT,
    v: 2 as const,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    presenterInstanceId: PRESENTER_ID,
    lastIssuedCommandId: 4,
    confirmedCommandId: 4,
    facilitatedRevision: 8,
    modeStateRevision: 3,
    pendingCommandId: null,
    updatedAt: INITIAL_TIME,
    ...overrides,
  } satisfies PresenterWindowCheckpointV2;
}

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 8,
    modeStateRevision: 3,
    confirmedCommandId: 4,
    sceneId: 'scene-1',
    sceneMode: 'decision',
    renderedTitle: 'Confirmed participant surface',
    renderedBodyHtml: '<p>Confirmed content</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 25, complete: false },
    affordances: [{ id: 'out-1', kind: 'choice', label: 'Respond', enabled: true }],
    choices: [{ outputId: 'out-1', label: 'Respond', enabled: true }],
    canContinue: false,
    canBack: true,
    presentationEvents: { revision: 2, count: 3, incomplete: false },
    persistence: { status: 'durable', reason: null },
    ...overrides,
  };
}

function ready(
  target: FakeMessageTarget,
  participant: FakeParticipantWindow,
  participantInstanceId = PARTICIPANT_ID
): void {
  target.emit(
    createPresenterProtocolMessage('READY', binding, { participantInstanceId }),
    ORIGIN,
    participant
  );
}

function snapshot(
  target: FakeMessageTarget,
  participant: FakeParticipantWindow,
  value = projection()
): void {
  target.emit(
    createPresenterProtocolMessage('SNAPSHOT', binding, { projection: value }),
    ORIGIN,
    participant
  );
}

function closed(
  target: FakeMessageTarget,
  participant: FakeParticipantWindow,
  reason: ClosedBody['reason']
): void {
  target.emit(createPresenterProtocolMessage('CLOSED', binding, { reason }), ORIGIN, participant);
}

function connectedController(
  options: {
    storage?: MemoryStorage;
    participant?: FakeParticipantWindow;
    target?: FakeMessageTarget;
    scheduler?: FakeScheduler;
    now?: () => string;
    onProjectionChange?: (value: PlayerConfirmedProjection) => void;
  } = {}
) {
  const storage = options.storage ?? new MemoryStorage();
  const participant = options.participant ?? new FakeParticipantWindow();
  const target = options.target ?? new FakeMessageTarget();
  const scheduler = options.scheduler ?? new FakeScheduler();
  if (storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY) === null) {
    savePresenterWindowCheckpoint(checkpoint(), storage);
  }
  const controller = createPresenterWindowController({
    binding,
    expectedOrigin: ORIGIN,
    participantWindow: participant,
    messageTarget: target,
    checkpointStorage: storage,
    scheduler,
    now: options.now ?? (() => INITIAL_TIME),
    createPresenterInstanceId: () => OTHER_PRESENTER_ID,
    onProjectionChange: options.onProjectionChange,
  });
  expect(controller.start()).toBe(true);
  ready(target, participant);
  snapshot(target, participant);
  expect(controller.getState().connection).toBe('connected');
  return { controller, storage, participant, target, scheduler };
}

describe('presenter window checkpoint', () => {
  it('round-trips exact canonical state and preserves future, corrupt, and mismatched bytes', () => {
    const storage = new MemoryStorage();
    const value = checkpoint();
    expect(savePresenterWindowCheckpoint(value, storage)).toBe(true);
    expect(readPresenterWindowCheckpoint(binding, storage)).toEqual({
      status: 'ok',
      checkpoint: value,
    });
    expect(JSON.parse(serializePresenterWindowCheckpoint(value))).toEqual(value);
    expect(
      Object.keys(JSON.parse(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)!)).sort()
    ).toEqual(Object.keys(value).sort());

    const legacy = JSON.stringify({
      ...value,
      format: 'cynario-presenter-window-checkpoint/1',
      v: 1,
      modeStateRevision: undefined,
    });
    storage.setItem(PRESENTER_WINDOW_CHECKPOINT_KEY, legacy);
    expect(readPresenterWindowCheckpoint(binding, storage)).toEqual({
      status: 'refused-version',
    });
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(legacy);

    const future = JSON.stringify({
      ...value,
      format: 'cynario-presenter-window-checkpoint/3',
      v: 3,
    });
    storage.setItem(PRESENTER_WINDOW_CHECKPOINT_KEY, future);
    expect(readPresenterWindowCheckpoint(binding, storage)).toEqual({
      status: 'refused-version',
    });
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(future);

    const corrupt = JSON.stringify({ ...value, unexpected: true });
    storage.setItem(PRESENTER_WINDOW_CHECKPOINT_KEY, corrupt);
    expect(readPresenterWindowCheckpoint(binding, storage)).toEqual({ status: 'corrupt' });
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(corrupt);

    const mismatched = JSON.stringify({ ...value, scenarioId: 'other-scenario' });
    storage.setItem(PRESENTER_WINDOW_CHECKPOINT_KEY, mismatched);
    expect(readPresenterWindowCheckpoint(binding, storage)).toEqual({
      status: 'binding-mismatch',
    });
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(mismatched);
  });

  it('rejects extra keys, invalid counters, noncanonical ids, oversized records, and writes', () => {
    expect(
      inspectSerializedPresenterWindowCheckpoint(JSON.stringify({ ...checkpoint(), extra: true }))
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresenterWindowCheckpoint(
        JSON.stringify(checkpoint({ confirmedCommandId: 5 }))
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresenterWindowCheckpoint(
        JSON.stringify(checkpoint({ pendingCommandId: 3 }))
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresenterWindowCheckpoint(
        JSON.stringify(checkpoint({ presenterInstanceId: 'not-a-uuid' }))
      )
    ).toEqual({ status: 'corrupt' });
    expect(
      inspectSerializedPresenterWindowCheckpoint(
        JSON.stringify({ ...checkpoint(), format: 2, v: 2 })
      )
    ).toEqual({ status: 'corrupt' });
    expect(inspectSerializedPresenterWindowCheckpoint('x'.repeat(9_000))).toEqual({
      status: 'corrupt',
    });

    const unavailable = new MemoryStorage();
    unavailable.setItem = () => {
      throw new Error('synthetic storage failure');
    };
    expect(savePresenterWindowCheckpoint(checkpoint(), unavailable)).toBe(false);
    expect(clearPresenterWindowCheckpoint(null)).toBe(false);
  });

  it('creates one presenter instance id and reuses it across reload for the exact binding', () => {
    const storage = new MemoryStorage();
    const firstParticipant = new FakeParticipantWindow();
    const firstTarget = new FakeMessageTarget();
    const first = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: firstParticipant,
      messageTarget: firstTarget,
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
    });
    expect(first.start()).toBe(true);
    expect(readPresenterWindowCheckpoint(binding, storage)).toMatchObject({
      status: 'ok',
      checkpoint: { presenterInstanceId: PRESENTER_ID },
    });
    first.stop();

    const secondParticipant = new FakeParticipantWindow();
    const secondTarget = new FakeMessageTarget();
    const createSecondId = vi.fn(() => OTHER_PRESENTER_ID);
    const second = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: secondParticipant,
      messageTarget: secondTarget,
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => INITIAL_TIME,
      createPresenterInstanceId: createSecondId,
    });
    expect(second.start()).toBe(true);
    ready(secondTarget, secondParticipant);
    expect(createSecondId).not.toHaveBeenCalled();
    expect(secondParticipant.sent.at(-1)).toMatchObject({
      targetOrigin: ORIGIN,
      message: { type: 'CLAIM', body: { presenterInstanceId: PRESENTER_ID } },
    });
  });
});

describe('presenter audience namespace coexistence', () => {
  async function audienceMessages() {
    const { makeAudienceLocalMessage } = await import('./audience/bridge');
    const { PRESENTER_PROTOCOL_MAX_BYTES } = await import('./presenterProtocol');
    const coordinates: Parameters<typeof makeAudienceLocalMessage>[0] = {
      ...binding,
      binding: {
        scenarioId: binding.scenarioId,
        schemaVersion: '3',
        scenarioModified: INITIAL_TIME,
        contentFingerprint: `sha256-${'a'.repeat(64)}`,
      },
    };
    const invalidated = makeAudienceLocalMessage(coordinates, {
      generation: 1,
      event: 'invalidated',
    });
    const confirmed = makeAudienceLocalMessage(coordinates, {
      generation: 1,
      event: 'confirmed',
      view: {
        version: 1,
        kind: 'decision',
        sceneTitle: 'Audience surface',
        bodyHtml: '<p>Current audience content</p>',
        choices: [{ label: 'Respond', availability: 'available' }],
      },
    });
    return [
      invalidated,
      confirmed,
      { ...confirmed, oversized: 'x'.repeat(PRESENTER_PROTOCOL_MAX_BYTES + 1) },
    ];
  }

  it('ignores local views before READY and while connected or pending, then completes a native command', async () => {
    const messages = await audienceMessages();
    const storage = new MemoryStorage();
    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const stateChanges = vi.fn();
    const projectionChanges = vi.fn();
    const controller = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler,
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
      onStateChange: stateChanges,
      onProjectionChange: projectionChanges,
    });
    expect(controller.start()).toBe(true);
    const assertIgnored = () => {
      const state = controller.getState();
      const view = controller.getProjection();
      const stored = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
      const listener = target.listener;
      const timer = scheduler.handler;
      const sent = participant.sent.length;
      const notifications = stateChanges.mock.calls.length;
      const projections = projectionChanges.mock.calls.length;
      for (const message of messages) {
        target.emit(message, ORIGIN, participant);
        expect(controller.getState()).toBe(state);
        expect(controller.getProjection()).toBe(view);
        expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(stored);
        expect(target.listener).toBe(listener);
        expect(scheduler.handler).toBe(timer);
        expect(scheduler.cleared).toBe(false);
        expect(participant.sent).toHaveLength(sent);
        expect(stateChanges).toHaveBeenCalledTimes(notifications);
        expect(projectionChanges).toHaveBeenCalledTimes(projections);
      }
    };
    try {
      assertIgnored();
      ready(target, participant);
      snapshot(target, participant, projection({ confirmedCommandId: 0 }));
      expect(controller.getState().connection).toBe('connected');
      assertIgnored();
      expect(controller.choose('out-1')).toBe(true);
      expect(participant.sent.at(-1)).toMatchObject({
        targetOrigin: ORIGIN,
        message: {
          type: 'COMMAND',
          body: { commandId: 1, command: { kind: 'choose', outputId: 'out-1' } },
        },
      });
      assertIgnored();
      target.emit(
        createPresenterProtocolMessage('ACK', binding, {
          commandId: 1,
          status: 'accepted',
          reason: null,
        }),
        ORIGIN,
        participant
      );
      expect(controller.getState().pendingCommandId).toBe(1);
      const confirmed = projection({ facilitatedRevision: 9, confirmedCommandId: 1 });
      snapshot(target, participant, confirmed);
      expect(controller.getState()).toMatchObject({
        connection: 'connected',
        confirmedCommandId: 1,
        pendingCommandId: null,
        fullSnapshotReceived: true,
        facilitatedRevision: 9,
      });
      expect(controller.getProjection()).toBe(confirmed);
      expect(readPresenterWindowCheckpoint(binding, storage)).toMatchObject({
        status: 'ok',
        checkpoint: { confirmedCommandId: 1, pendingCommandId: null },
      });
      expect(controller.back()).toBe(true);
    } finally {
      controller.stop();
    }
  });

  it('does not serialize foreign payloads or count them as native heartbeat activity', async () => {
    const [message] = await audienceMessages();
    let milliseconds = Date.parse(INITIAL_TIME);
    const setup = connectedController({ now: () => new Date(milliseconds).toISOString() });
    const serialize = vi.fn(() => {
      throw new Error('unexpected foreign serialization');
    });
    try {
      milliseconds += 14_999;
      setup.target.emit({ ...message, toJSON: serialize }, ORIGIN, setup.participant);
      expect(serialize).not.toHaveBeenCalled();
      expect(setup.controller.getState().connection).toBe('connected');
      milliseconds += 1;
      setup.scheduler.tick();
      expect(setup.controller.getState().connection).toBe('heartbeat-lost');
    } finally {
      setup.controller.stop();
    }
  });

  it.each([
    'malformed-native',
    'oversized-native',
    'native-unknown-version',
    'mixed-native',
    'protocol-undefined',
    'protocol-null',
    'inherited-protocol',
    'hidden-protocol',
    'wrong-direction',
    'audience-unknown-version',
    'inherited-format',
    'array-format',
    'null',
  ])('retains fail-closed handling for %s after exact window and origin checks', async (kind) => {
    const { PRESENTER_PROTOCOL_MAX_BYTES } = await import('./presenterProtocol');
    const native = createPresenterProtocolMessage('READY', binding, {
      participantInstanceId: PARTICIPANT_ID,
    });
    const format = 'cynario-audience-local/1';
    const cases: Record<string, unknown> = {
      'malformed-native': { ...native, body: { unexpected: true } },
      'oversized-native': {
        ...native,
        body: { participantInstanceId: 'x'.repeat(PRESENTER_PROTOCOL_MAX_BYTES + 1) },
      },
      'native-unknown-version': { ...native, protocol: 'cynario-presenter/999' },
      'mixed-native': { ...native, format },
      'protocol-undefined': { format, protocol: undefined },
      'protocol-null': { format, protocol: null },
      'inherited-protocol': Object.assign(Object.create({ protocol: native.protocol }), { format }),
      'hidden-protocol': Object.defineProperty({ format }, 'protocol', { value: undefined }),
      'wrong-direction': { format: 'cynario-audience-request/1' },
      'audience-unknown-version': { format: 'cynario-audience-local/2' },
      'inherited-format': Object.create({ format }),
      'array-format': Object.assign([], { format }),
      null: null,
    };
    const { controller, storage, participant, target, scheduler } = connectedController();
    try {
      const state = controller.getState();
      const stored = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
      target.emit(cases[kind], 'https://wrong.example', participant);
      target.emit(cases[kind], ORIGIN, {});
      expect(controller.getState()).toBe(state);
      target.emit(cases[kind], ORIGIN, participant);
      expect(controller.getState().connection).toBe('protocol-error');
      expect(controller.continue()).toBe(false);
      expect(target.listener).toBeNull();
      expect(scheduler.cleared).toBe(true);
      expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(stored);
    } finally {
      controller.stop();
    }
  });
});

describe('presenter browser controller', () => {
  it('reports popup blocking and prechecks origin and source before validating READY', () => {
    const popup = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: null,
      messageTarget: new FakeMessageTarget(),
      checkpointStorage: new MemoryStorage(),
      scheduler: new FakeScheduler(),
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
    });
    expect(popup.start()).toBe(false);
    expect(popup.getState().connection).toBe('popup-blocked');

    const storage = new MemoryStorage();
    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const controller = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
    });
    expect(controller.start()).toBe(true);

    target.emit('x'.repeat(300_000), 'https://wrong.example', participant);
    target.emit({ malformed: true }, ORIGIN, {});
    target.emit(
      createPresenterProtocolMessage('READY', binding, { participantInstanceId: PARTICIPANT_ID }),
      'https://wrong.example',
      participant
    );
    expect(controller.getState()).toMatchObject({
      connection: 'connecting',
      participantInstanceId: null,
    });
    expect(participant.sent).toEqual([]);

    ready(target, participant);
    expect(controller.getState()).toMatchObject({
      connection: 'connecting',
      participantInstanceId: PARTICIPANT_ID,
      fullSnapshotReceived: false,
    });
    expect(participant.sent).toMatchObject([
      {
        targetOrigin: ORIGIN,
        message: { type: 'CLAIM', body: { presenterInstanceId: PRESENTER_ID } },
      },
    ]);
  });

  it('ignores a stale old-session unload from the trusted reused window before the fresh handshake', () => {
    const storage = new MemoryStorage();
    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const projectionChanges = vi.fn();
    const controller = createPresenterWindowController({
      binding: freshBinding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler,
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
      onProjectionChange: projectionChanges,
    });
    expect(controller.start()).toBe(true);
    const initialState = controller.getState();
    const initialCheckpoint = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    const initialListener = target.listener;

    target.emit(
      createPresenterProtocolMessage('CLOSED', binding, { reason: 'unload' }),
      ORIGIN,
      participant
    );

    expect(controller.getState()).toBe(initialState);
    expect(controller.getState()).toMatchObject({
      connection: 'connecting',
      lastIssuedCommandId: 0,
      confirmedCommandId: 0,
      facilitatedRevision: 0,
      pendingCommandId: null,
      fullSnapshotReceived: false,
    });
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(initialCheckpoint);
    expect(target.listener).toBe(initialListener);
    expect(scheduler.cleared).toBe(false);
    expect(participant.sent).toEqual([]);
    expect(controller.continue()).toBe(false);

    target.emit(
      createPresenterProtocolMessage('READY', freshBinding, {
        participantInstanceId: PARTICIPANT_ID,
      }),
      ORIGIN,
      participant
    );
    expect(participant.sent).toMatchObject([
      {
        targetOrigin: ORIGIN,
        message: {
          type: 'CLAIM',
          runId: freshBinding.runId,
          sessionNonce: freshBinding.sessionNonce,
          body: { presenterInstanceId: PRESENTER_ID },
        },
      },
    ]);
    const freshProjection = projection({
      facilitatedRevision: 6,
      confirmedCommandId: 0,
      renderedTitle: 'Fresh run authority',
    });
    target.emit(
      createPresenterProtocolMessage('SNAPSHOT', freshBinding, {
        projection: freshProjection,
      }),
      ORIGIN,
      participant
    );

    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      lastIssuedCommandId: 0,
      confirmedCommandId: 0,
      facilitatedRevision: 6,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
    expect(controller.getProjection()).toBe(freshProjection);
    expect(projectionChanges).toHaveBeenCalledTimes(1);
    expect(readPresenterWindowCheckpoint(freshBinding, storage)).toMatchObject({
      status: 'ok',
      checkpoint: {
        lastIssuedCommandId: 0,
        confirmedCommandId: 0,
        facilitatedRevision: 6,
        pendingCommandId: null,
      },
    });
  });

  it('keeps reload command gates unchanged across stale old-binding participant traffic', () => {
    const storage = new MemoryStorage();
    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const controller = createPresenterWindowController({
      binding: freshBinding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler,
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
    });
    expect(controller.start()).toBe(true);
    target.emit(
      createPresenterProtocolMessage('READY', freshBinding, {
        participantInstanceId: PARTICIPANT_ID,
      }),
      ORIGIN,
      participant
    );
    const freshProjection = projection({ facilitatedRevision: 6, confirmedCommandId: 0 });
    target.emit(
      createPresenterProtocolMessage('SNAPSHOT', freshBinding, {
        projection: freshProjection,
      }),
      ORIGIN,
      participant
    );
    target.emit(
      createPresenterProtocolMessage('CLOSED', freshBinding, { reason: 'unload' }),
      ORIGIN,
      participant
    );
    expect(controller.getState().connection).toBe('reconnecting');
    expect(controller.continue()).toBe(false);

    const gatedState = controller.getState();
    const gatedProjection = controller.getProjection();
    const gatedCheckpoint = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    const gatedListener = target.listener;
    const sentBeforeStaleTraffic = participant.sent.length;
    const staleMessages: PresenterProtocolMessage[] = [
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 99,
        sentAt: INITIAL_TIME,
      }),
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 1,
        status: 'accepted',
        reason: null,
      }),
      createPresenterProtocolMessage('SNAPSHOT', binding, { projection: projection() }),
      createPresenterProtocolMessage('READY', binding, {
        participantInstanceId: RELOADED_PARTICIPANT_ID,
      }),
      createPresenterProtocolMessage('CLOSED', binding, { reason: 'unload' }),
      createPresenterProtocolMessage('COMMAND', binding, {
        commandId: 1,
        baseRevision: 8,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      }),
    ];
    for (const staleMessage of staleMessages) {
      target.emit(staleMessage, ORIGIN, participant);
      expect(controller.getState()).toBe(gatedState);
      expect(controller.getProjection()).toBe(gatedProjection);
      expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(gatedCheckpoint);
      expect(target.listener).toBe(gatedListener);
      expect(scheduler.cleared).toBe(false);
      expect(participant.sent).toHaveLength(sentBeforeStaleTraffic);
      expect(controller.continue()).toBe(false);
    }

    target.emit(
      createPresenterProtocolMessage('READY', freshBinding, {
        participantInstanceId: RELOADED_PARTICIPANT_ID,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      lastIssuedCommandId: 0,
      confirmedCommandId: 0,
      pendingCommandId: null,
      fullSnapshotReceived: false,
    });
    target.emit(
      createPresenterProtocolMessage('SNAPSHOT', freshBinding, {
        projection: freshProjection,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      lastIssuedCommandId: 0,
      confirmedCommandId: 0,
      facilitatedRevision: 6,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
  });

  it('fails closed on trusted malformed current-binding traffic without touching preserved bytes', () => {
    const storage = new MemoryStorage();
    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const controller = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler,
      now: () => INITIAL_TIME,
      createPresenterInstanceId: () => PRESENTER_ID,
    });
    controller.start();
    const stored = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    const malformed = {
      ...createPresenterProtocolMessage('READY', binding, {
        participantInstanceId: PARTICIPANT_ID,
      }),
      body: { participantInstanceId: PARTICIPANT_ID, unexpected: true },
    };
    target.emit(malformed, ORIGIN, participant);
    expect(controller.getState().connection).toBe('protocol-error');
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(stored);
  });

  it('pins after READY, requires a full snapshot, and gates a same-source reconnect', () => {
    const projectionChanges = vi.fn();
    const { controller, participant, target } = connectedController({
      onProjectionChange: projectionChanges,
    });
    const confirmed = controller.getProjection();
    expect(confirmed?.renderedTitle).toBe('Confirmed participant surface');
    expect(projectionChanges).toHaveBeenCalledTimes(1);

    ready(target, participant, RELOADED_PARTICIPANT_ID);
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      fullSnapshotReceived: false,
    });
    expect(controller.continue()).toBe(false);
    expect(controller.getProjection()).toBe(confirmed);
    expect(participant.sent.at(-1)).toMatchObject({
      message: { type: 'CLAIM', body: { presenterInstanceId: PRESENTER_ID } },
    });

    snapshot(target, participant, projection({ renderedTitle: 'Authoritative reconnect surface' }));
    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      fullSnapshotReceived: true,
    });
    expect(controller.getProjection()?.renderedTitle).toBe('Authoritative reconnect surface');
    expect(controller.getProjection()).not.toBe(confirmed);
    expect(projectionChanges).toHaveBeenCalledTimes(2);
  });

  it('gates commands on unload before allocating command 5 and restores after READY plus SNAPSHOT', () => {
    const projectionChanges = vi.fn();
    const { controller, storage, participant, target, scheduler } = connectedController({
      onProjectionChange: projectionChanges,
    });
    const confirmed = controller.getProjection();
    const storedBeforeUnload = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    participant.sent.length = 0;

    closed(target, participant, 'unload');
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      confirmedCommandId: 4,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
    expect(controller.continue()).toBe(false);
    expect(controller.getState().lastIssuedCommandId).toBe(4);
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(storedBeforeUnload);
    expect(participant.sent.filter(({ message }) => message.type === 'COMMAND')).toEqual([]);
    expect(controller.getProjection()).toBe(confirmed);
    expect(target.listener).not.toBeNull();
    expect(scheduler.cleared).toBe(false);

    snapshot(
      target,
      participant,
      projection({ renderedTitle: 'Snapshot must wait for replacement READY' })
    );
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      confirmedCommandId: 4,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
    expect(controller.getProjection()).toBe(confirmed);
    expect(projectionChanges).toHaveBeenCalledTimes(1);
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(storedBeforeUnload);
    expect(controller.continue()).toBe(false);
    expect(controller.getState().lastIssuedCommandId).toBe(4);

    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 1,
        sentAt: INITIAL_TIME,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState().connection).toBe('reconnecting');
    expect(controller.continue()).toBe(false);

    ready(target, participant, RELOADED_PARTICIPANT_ID);
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      pendingCommandId: null,
      fullSnapshotReceived: false,
      lastParticipantHeartbeatSequence: 0,
    });
    expect(participant.sent.at(-1)).toMatchObject({
      message: { type: 'CLAIM', body: { presenterInstanceId: PRESENTER_ID } },
    });

    const replacementProjection = projection();
    snapshot(target, participant, replacementProjection);
    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      confirmedCommandId: 4,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
    expect(controller.getProjection()).toBe(replacementProjection);
    expect(projectionChanges).toHaveBeenCalledTimes(2);
    expect(controller.continue()).toBe(true);
    expect(participant.sent.at(-1)).toMatchObject({
      message: { type: 'COMMAND', body: { commandId: 5, baseRevision: 8 } },
    });
  });

  it('preserves an unresolved pending command through the unload reconnect gate', () => {
    const { controller, participant, target } = connectedController();
    expect(controller.continue()).toBe(true);
    expect(controller.getState().pendingCommandId).toBe(5);

    closed(target, participant, 'unload');
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      lastIssuedCommandId: 5,
      confirmedCommandId: 4,
      pendingCommandId: 5,
      fullSnapshotReceived: true,
    });
    ready(target, participant, RELOADED_PARTICIPANT_ID);
    snapshot(target, participant, projection());
    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      lastIssuedCommandId: 5,
      confirmedCommandId: 4,
      pendingCommandId: 5,
      fullSnapshotReceived: true,
    });
    expect(controller.back()).toBe(false);
  });

  it('gates a stale post-snapshot unload until the next validated live heartbeat', () => {
    const { controller, participant, target, scheduler } = connectedController();
    ready(target, participant, RELOADED_PARTICIPANT_ID);
    const replacementProjection = projection({ renderedTitle: 'Replacement participant surface' });
    snapshot(target, participant, replacementProjection);

    closed(target, participant, 'unload');
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      confirmedCommandId: 4,
      fullSnapshotReceived: true,
    });
    expect(controller.continue()).toBe(false);
    expect(controller.getState().lastIssuedCommandId).toBe(4);

    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 1,
        sentAt: INITIAL_TIME,
      }),
      ORIGIN,
      {}
    );
    expect(controller.getState().connection).toBe('reconnecting');
    expect(controller.continue()).toBe(false);

    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 1,
        sentAt: INITIAL_TIME,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      connection: 'connected',
      participantInstanceId: RELOADED_PARTICIPANT_ID,
      lastIssuedCommandId: 4,
      confirmedCommandId: 4,
      fullSnapshotReceived: true,
      lastParticipantHeartbeatSequence: 1,
    });
    expect(controller.getProjection()).toBe(replacementProjection);
    expect(target.listener).not.toBeNull();
    expect(scheduler.cleared).toBe(false);
    expect(controller.continue()).toBe(true);
    expect(participant.sent.at(-1)).toMatchObject({
      message: { type: 'COMMAND', body: { commandId: 5, baseRevision: 8 } },
    });
  });

  it('lets closed-window polling terminate after an advisory unload', () => {
    const scheduler = new FakeScheduler();
    const { controller, participant, target } = connectedController({ scheduler });

    closed(target, participant, 'unload');
    expect(controller.getState().connection).toBe('reconnecting');
    expect(target.listener).not.toBeNull();

    participant.closed = true;
    scheduler.tick();
    expect(controller.getState()).toMatchObject({
      connection: 'closed',
      fullSnapshotReceived: false,
    });
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);
  });

  it('persists monotonic commands before send and never updates projection optimistically', () => {
    const { controller, storage, participant } = connectedController();
    participant.sent.length = 0;
    const confirmed = controller.getProjection();

    expect(controller.continue()).toBe(true);
    expect(controller.getProjection()).toBe(confirmed);
    expect(controller.back()).toBe(false);
    expect(participant.sent).toMatchObject([
      {
        targetOrigin: ORIGIN,
        message: {
          type: 'COMMAND',
          body: { commandId: 5, baseRevision: 8, command: { kind: 'continue' } },
        },
      },
    ]);
    expect(JSON.parse(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)!)).toMatchObject({
      lastIssuedCommandId: 5,
      confirmedCommandId: 4,
      facilitatedRevision: 8,
      pendingCommandId: 5,
    });
  });

  it('issues exact Slides intents with both confirmed bases and a cloneable position', () => {
    const navigation = connectedController();
    navigation.participant.sent.length = 0;
    const reactivePosition = new Proxy({ horizontal: 0, vertical: 1, step: 1 }, {});
    expect(navigation.controller.slidesNavigate('slides-scene', reactivePosition)).toBe(true);
    expect(navigation.participant.sent).toMatchObject([
      {
        message: {
          type: 'COMMAND',
          body: {
            commandId: 5,
            baseRevision: 8,
            baseModeStateRevision: 3,
            command: {
              kind: 'slides.navigate',
              sceneId: 'slides-scene',
              target: { horizontal: 0, vertical: 1, step: 1 },
            },
          },
        },
      },
    ]);
    const sentTarget = (
      navigation.participant.sent.at(-1)?.message.body as {
        command?: { target?: unknown };
      }
    ).command?.target;
    expect(sentTarget).not.toBe(reactivePosition);
    expect(() => structuredClone(navigation.participant.sent.at(-1)?.message)).not.toThrow();

    const exit = connectedController();
    exit.participant.sent.length = 0;
    expect(exit.controller.slidesExit('slides-scene', 'exit-output')).toBe(true);
    expect(exit.participant.sent.at(-1)).toMatchObject({
      message: {
        type: 'COMMAND',
        body: {
          commandId: 5,
          baseRevision: 8,
          baseModeStateRevision: 3,
          command: { kind: 'slides.exit', sceneId: 'slides-scene', outputId: 'exit-output' },
        },
      },
    });
  });

  it('keeps accepted or duplicate ACKs pending until snapshot and consumes rejected ids', () => {
    const { controller, storage, participant, target } = connectedController();
    participant.sent.length = 0;
    const confirmed = controller.getProjection();
    controller.continue();

    target.emit(
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 5,
        status: 'accepted',
        reason: null,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      pendingCommandId: 5,
      pendingAcknowledgement: 'accepted',
    });
    expect(controller.getProjection()).toBe(confirmed);

    snapshot(
      target,
      participant,
      projection({ confirmedCommandId: 4, renderedTitle: 'Still unresolved' })
    );
    expect(controller.getState()).toMatchObject({
      pendingCommandId: 5,
      confirmedCommandId: 4,
      facilitatedRevision: 8,
      modeStateRevision: 3,
    });
    expect(controller.getProjection()).toBe(confirmed);

    target.emit(
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 5,
        status: 'duplicate',
        reason: null,
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      pendingCommandId: 5,
      pendingAcknowledgement: 'duplicate',
    });

    snapshot(
      target,
      participant,
      projection({
        facilitatedRevision: 9,
        modeStateRevision: 4,
        confirmedCommandId: 5,
        renderedTitle: 'Advanced',
      })
    );
    expect(controller.getState()).toMatchObject({
      pendingCommandId: null,
      confirmedCommandId: 5,
      facilitatedRevision: 9,
      modeStateRevision: 4,
    });
    expect(controller.getProjection()?.renderedTitle).toBe('Advanced');

    expect(controller.choose('out-1')).toBe(true);
    expect(participant.sent.at(-1)).toMatchObject({
      message: {
        type: 'COMMAND',
        body: {
          commandId: 6,
          baseRevision: 9,
          baseModeStateRevision: 4,
          command: { kind: 'choose', outputId: 'out-1' },
        },
      },
    });
    const beforeReject = controller.getProjection();
    target.emit(
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 6,
        status: 'rejected',
        reason: 'choice-disabled',
      }),
      ORIGIN,
      participant
    );
    expect(controller.getState()).toMatchObject({
      pendingCommandId: null,
      lastIssuedCommandId: 6,
      confirmedCommandId: 5,
      lastCommandRejection: 'choice-disabled',
    });
    expect(controller.getProjection()).toBe(beforeReject);
    expect(JSON.parse(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)!)).toMatchObject({
      lastIssuedCommandId: 6,
      confirmedCommandId: 5,
      pendingCommandId: null,
    });

    expect(controller.back()).toBe(true);
    expect(participant.sent.at(-1)).toMatchObject({
      message: { type: 'COMMAND', body: { commandId: 7, baseRevision: 9 } },
    });
  });

  it('fails closed when a snapshot invents unissued or previously rejected confirmation history', () => {
    const unissued = connectedController();
    snapshot(
      unissued.target,
      unissued.participant,
      projection({ facilitatedRevision: 9, confirmedCommandId: 99 })
    );
    expect(unissued.controller.getState().connection).toBe('protocol-error');
    expect(unissued.target.listener).toBeNull();

    const rejected = connectedController();
    rejected.controller.continue();
    rejected.target.emit(
      createPresenterProtocolMessage('ACK', binding, {
        commandId: 5,
        status: 'rejected',
        reason: 'continue-unavailable',
      }),
      ORIGIN,
      rejected.participant
    );
    expect(rejected.controller.getState()).toMatchObject({
      lastIssuedCommandId: 5,
      confirmedCommandId: 4,
      pendingCommandId: null,
    });
    snapshot(
      rejected.target,
      rejected.participant,
      projection({ facilitatedRevision: 9, confirmedCommandId: 5 })
    );
    expect(rejected.controller.getState().connection).toBe('protocol-error');
    expect(rejected.target.listener).toBeNull();
  });

  it('fails closed on either revision regression and ignores connected equal snapshots', () => {
    const stalePlay = connectedController();
    snapshot(
      stalePlay.target,
      stalePlay.participant,
      projection({ facilitatedRevision: 7, modeStateRevision: 4, confirmedCommandId: 4 })
    );
    expect(stalePlay.controller.getState().connection).toBe('protocol-error');

    const staleMode = connectedController();
    snapshot(
      staleMode.target,
      staleMode.participant,
      projection({ facilitatedRevision: 9, modeStateRevision: 2, confirmedCommandId: 4 })
    );
    expect(staleMode.controller.getState().connection).toBe('protocol-error');

    const projectionChanges = vi.fn();
    const { controller, participant, target } = connectedController({
      onProjectionChange: projectionChanges,
    });
    const confirmed = controller.getProjection();
    snapshot(target, participant, projection({ renderedTitle: 'Equal but changed' }));
    expect(controller.getProjection()).toBe(confirmed);
    expect(projectionChanges).toHaveBeenCalledTimes(1);

    snapshot(
      target,
      participant,
      projection({ modeStateRevision: 4, confirmedCommandId: 4, renderedTitle: 'Advanced' })
    );
    expect(controller.getProjection()?.renderedTitle).toBe('Advanced');
    expect(projectionChanges).toHaveBeenCalledTimes(2);
  });

  it('refuses unresolved work after reload without resending the uncertain command', () => {
    const storage = new MemoryStorage();
    const first = connectedController({ storage });
    first.participant.sent.length = 0;
    expect(first.controller.continue()).toBe(true);
    expect(first.controller.getState().pendingCommandId).toBe(5);
    const uncertainCheckpoint = storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY);
    first.controller.stop();

    const participant = new FakeParticipantWindow();
    const target = new FakeMessageTarget();
    const createId = vi.fn(() => OTHER_PRESENTER_ID);
    const reloaded = createPresenterWindowController({
      binding,
      expectedOrigin: ORIGIN,
      participantWindow: participant,
      messageTarget: target,
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => INITIAL_TIME,
      createPresenterInstanceId: createId,
    });
    expect(reloaded.start()).toBe(false);
    expect(reloaded.getState()).toMatchObject({ connection: 'protocol-error' });
    expect(reloaded.getProjection()).toBeNull();
    expect(createId).not.toHaveBeenCalled();
    expect(storage.getItem(PRESENTER_WINDOW_CHECKPOINT_KEY)).toBe(uncertainCheckpoint);
    expect(participant.sent.filter(({ message }) => message.type === 'COMMAND')).toEqual([]);
    expect(target.listener).toBeNull();
    expect(reloaded.back()).toBe(false);
  });

  it('owns heartbeat ordering, heartbeat loss recovery, peer-close polling, and CLOSED', () => {
    let milliseconds = Date.parse(INITIAL_TIME);
    const now = () => new Date(milliseconds).toISOString();
    const scheduler = new FakeScheduler();
    const { controller, participant, target } = connectedController({ scheduler, now });
    participant.sent.length = 0;

    milliseconds += 5_000;
    scheduler.tick();
    expect(participant.sent.at(-1)).toMatchObject({
      targetOrigin: ORIGIN,
      message: { type: 'HEARTBEAT', body: { sequence: 1, sentAt: now() } },
    });
    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 7, sentAt: now() }),
      ORIGIN,
      participant
    );
    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 6, sentAt: now() }),
      ORIGIN,
      participant
    );
    expect(controller.getState().lastParticipantHeartbeatSequence).toBe(7);

    ready(target, participant, PARTICIPANT_ID);
    expect(controller.getState().lastParticipantHeartbeatSequence).toBe(7);
    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 1, sentAt: now() }),
      ORIGIN,
      participant
    );
    expect(controller.getState().lastParticipantHeartbeatSequence).toBe(7);

    ready(target, participant, RELOADED_PARTICIPANT_ID);
    expect(controller.getState()).toMatchObject({
      connection: 'reconnecting',
      lastParticipantHeartbeatSequence: 0,
    });
    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 1, sentAt: now() }),
      ORIGIN,
      participant
    );
    expect(controller.getState().lastParticipantHeartbeatSequence).toBe(1);
    snapshot(target, participant);

    milliseconds += 15_000;
    scheduler.tick();
    expect(controller.getState()).toMatchObject({
      connection: 'heartbeat-lost',
      fullSnapshotReceived: false,
    });
    expect(participant.sent.some(({ message }) => message.type === 'CLAIM')).toBe(true);
    expect(controller.continue()).toBe(false);
    snapshot(target, participant);
    expect(controller.getState().connection).toBe('connected');

    participant.closed = true;
    scheduler.tick();
    expect(controller.getState().connection).toBe('closed');
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);

    for (const reason of ['closed', 'navigated-away'] as const) {
      const terminal = connectedController();
      closed(terminal.target, terminal.participant, reason);
      expect(terminal.controller.getState()).toMatchObject({
        connection: reason,
        fullSnapshotReceived: false,
      });
      expect(terminal.target.listener).toBeNull();
      expect(terminal.scheduler.cleared).toBe(true);
    }
  });

  it('tears down listeners and intervals and emits no messages after stop', () => {
    const { controller, participant, target, scheduler } = connectedController();
    participant.sent.length = 0;
    controller.stop('navigated-away');
    expect(participant.sent).toMatchObject([
      {
        targetOrigin: ORIGIN,
        message: { type: 'CLOSED', body: { reason: 'navigated-away' } },
      },
    ]);
    expect(controller.getState().connection).toBe('navigated-away');
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);

    const sent = participant.sent.length;
    scheduler.tick();
    ready(target, participant);
    expect(controller.continue()).toBe(false);
    controller.stop();
    expect(participant.sent).toHaveLength(sent);
  });
});
