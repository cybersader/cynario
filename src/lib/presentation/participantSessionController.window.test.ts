import { describe, expect, it, vi } from 'vitest';
import {
  createPresenterProtocolMessage,
  type PlayerConfirmedProjection,
  type PresenterCommand,
  type PresenterCommandResult,
  type PresenterMessageEventLike,
  type PresenterProtocolBinding,
  type PresenterProtocolMessage,
} from './presenterProtocol';
import {
  PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
  PARTICIPANT_COMMAND_CHECKPOINT_KEY,
  createParticipantBrowserController,
  type ParticipantCommandCheckpointV2,
  type ParticipantIntervalScheduler,
  type ParticipantMessageTarget,
  type ParticipantPresenterWindow,
} from './participantSessionController';
import type { PresenterStorageLike } from './presenterSession';

const ORIGIN = 'https://cynar.io';
const UPDATED = '2026-08-28T21:00:00.000Z';
const binding: PresenterProtocolBinding = {
  scenarioId: 'participant-window-controller',
  runId: '11111111-1111-4111-8111-111111111111',
  sessionNonce: '22222222-2222-4222-8222-222222222222',
};
const freshBinding: PresenterProtocolBinding = {
  scenarioId: binding.scenarioId,
  runId: '55555555-5555-4555-8555-555555555555',
  sessionNonce: '66666666-6666-4666-8666-666666666666',
};
const PARTICIPANT_ID = '33333333-3333-4333-8333-333333333333';
const PRESENTER_ID = '44444444-4444-4444-8444-444444444444';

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

class FakePresenterWindow implements ParticipantPresenterWindow {
  closed = false;
  readonly sent: Array<{ message: PresenterProtocolMessage; targetOrigin: string }> = [];
  postMessage(message: PresenterProtocolMessage, targetOrigin: string): void {
    this.sent.push({ message, targetOrigin });
  }
}

class FakeMessageTarget implements ParticipantMessageTarget {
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

class FakeScheduler implements ParticipantIntervalScheduler {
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

function checkpoint(overrides: Partial<ParticipantCommandCheckpointV2> = {}) {
  return {
    format: PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
    v: 2 as const,
    scenarioId: binding.scenarioId,
    runId: binding.runId,
    sessionNonce: binding.sessionNonce,
    lastHandledCommandId: 4,
    lastConfirmedCommandId: 4,
    facilitatedRevision: 8,
    modeStateRevision: 3,
    runFailed: false,
    updatedAt: UPDATED,
    ...overrides,
  } satisfies ParticipantCommandCheckpointV2;
}

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 8,
    modeStateRevision: 3,
    confirmedCommandId: 0,
    sceneId: 'scene-1',
    sceneMode: 'decision',
    renderedTitle: 'Participant surface',
    renderedBodyHtml: '<p>Visible content</p>',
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

function claim(target: FakeMessageTarget, presenter: FakePresenterWindow): void {
  target.emit(
    createPresenterProtocolMessage('CLAIM', binding, { presenterInstanceId: PRESENTER_ID }),
    ORIGIN,
    presenter
  );
}

function command(
  target: FakeMessageTarget,
  presenter: FakePresenterWindow,
  commandId: number,
  baseRevision: number,
  value: PresenterCommand
): void {
  target.emit(
    createPresenterProtocolMessage('COMMAND', binding, {
      commandId,
      baseRevision,
      baseModeStateRevision: 3,
      command: value,
    }),
    ORIGIN,
    presenter
  );
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('participant audience namespace coexistence', () => {
  it('ignores audience requests before CLAIM and during an established native command, then confirms it', async () => {
    const { AUDIENCE_LOCAL_REQUEST } = await import('./audience/bridge');
    const { PRESENTER_PROTOCOL_MAX_BYTES } = await import('./presenterProtocol');
    const request = Object.freeze({
      format: AUDIENCE_LOCAL_REQUEST,
      scenarioId: binding.scenarioId,
      runId: binding.runId,
      nonce: binding.sessionNonce,
    });
    const serialize = vi.fn(() => {
      throw new Error('unexpected foreign serialization');
    });
    const requests = [
      request,
      { ...request, oversized: 'x'.repeat(PRESENTER_PROTOCOL_MAX_BYTES + 1) },
      { ...request, toJSON: serialize },
    ];
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const scheduler = new FakeScheduler();
    const onClaimed = vi.fn();
    const stateChanges = vi.fn();
    let resolveCommand!: (result: PresenterCommandResult) => void;
    const executeCommand = vi.fn(
      (_command: PresenterCommand) =>
        new Promise<PresenterCommandResult>((resolve) => {
          resolveCommand = resolve;
        })
    );
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler,
      now: () => UPDATED,
      onClaimed,
      onStateChange: stateChanges,
    });
    expect(controller.start()).toBe(true);
    const assertIgnored = () => {
      const state = controller.getState();
      const view = controller.getProjection();
      const stored = storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
      const listener = target.listener;
      const timer = scheduler.handler;
      const sent = presenter.sent.length;
      const notifications = stateChanges.mock.calls.length;
      const claimed = onClaimed.mock.calls.length;
      const executions = executeCommand.mock.calls.length;
      for (const data of requests) {
        target.emit(data, ORIGIN, presenter);
        expect(controller.getState()).toBe(state);
        expect(controller.getProjection()).toBe(view);
        expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(stored);
        expect(target.listener).toBe(listener);
        expect(scheduler.handler).toBe(timer);
        expect(scheduler.cleared).toBe(false);
        expect(presenter.sent).toHaveLength(sent);
        expect(stateChanges).toHaveBeenCalledTimes(notifications);
        expect(onClaimed).toHaveBeenCalledTimes(claimed);
        expect(executeCommand).toHaveBeenCalledTimes(executions);
        expect(serialize).not.toHaveBeenCalled();
      }
    };
    try {
      assertIgnored();
      claim(target, presenter);
      expect(onClaimed).toHaveBeenCalledTimes(1);
      expect(controller.observeConfirmedProjection(projection())).toBe(true);
      expect(controller.getState().connection).toBe('claimed');
      assertIgnored();
      presenter.sent.length = 0;
      command(target, presenter, 5, 8, { kind: 'continue' });
      expect(executeCommand).toHaveBeenCalledTimes(1);
      expect(executeCommand).toHaveBeenCalledWith({ kind: 'continue' });
      expect(controller.getState().commandInFlight).toBe(true);
      assertIgnored();
      resolveCommand({ status: 'confirmed', projection: projection({ facilitatedRevision: 9 }) });
      await settle();
      expect(controller.getState()).toMatchObject({
        connection: 'claimed',
        lastHandledCommandId: 5,
        lastConfirmedCommandId: 5,
        facilitatedRevision: 9,
        commandInFlight: false,
        runFailed: false,
      });
      expect(presenter.sent).toMatchObject([
        {
          targetOrigin: ORIGIN,
          message: { type: 'ACK', body: { commandId: 5, status: 'accepted', reason: null } },
        },
        {
          targetOrigin: ORIGIN,
          message: {
            type: 'SNAPSHOT',
            body: { projection: { confirmedCommandId: 5, facilitatedRevision: 9 } },
          },
        },
      ]);
      expect(controller.getProjection()?.confirmedCommandId).toBe(5);
      expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!)).toMatchObject({
        lastHandledCommandId: 5,
        lastConfirmedCommandId: 5,
        runFailed: false,
      });
      target.emit(
        createPresenterProtocolMessage('HEARTBEAT', binding, {
          sequence: 1,
          sentAt: UPDATED,
        }),
        ORIGIN,
        presenter
      );
      expect(controller.getState().lastHeartbeatSequence).toBe(1);
      assertIgnored();
    } finally {
      controller.stop();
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
  ])('retains fail-closed handling for %s after exact opener and origin checks', async (kind) => {
    const { PRESENTER_PROTOCOL_MAX_BYTES } = await import('./presenterProtocol');
    const native = createPresenterProtocolMessage('CLAIM', binding, {
      presenterInstanceId: PRESENTER_ID,
    });
    const format = 'cynario-audience-request/1';
    const cases: Record<string, unknown> = {
      'malformed-native': { ...native, body: { unexpected: true } },
      'oversized-native': {
        ...native,
        body: { presenterInstanceId: 'x'.repeat(PRESENTER_PROTOCOL_MAX_BYTES + 1) },
      },
      'native-unknown-version': { ...native, protocol: 'cynario-presenter/999' },
      'mixed-native': { ...native, format },
      'protocol-undefined': { format, protocol: undefined },
      'protocol-null': { format, protocol: null },
      'inherited-protocol': Object.assign(Object.create({ protocol: native.protocol }), { format }),
      'hidden-protocol': Object.defineProperty({ format }, 'protocol', { value: undefined }),
      'wrong-direction': { format: 'cynario-audience-local/1' },
      'audience-unknown-version': { format: 'cynario-audience-request/2' },
      'inherited-format': Object.create({ format }),
      'array-format': Object.assign([], { format }),
      null: null,
    };
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const executeCommand = vi.fn(async () => ({
      status: 'rejected' as const,
      reason: 'unsupported' as const,
    }));
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    expect(controller.start()).toBe(true);
    try {
      claim(target, presenter);
      expect(controller.observeConfirmedProjection(projection())).toBe(true);
      const state = controller.getState();
      const stored = storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
      target.emit(cases[kind], 'https://wrong.example', presenter);
      target.emit(cases[kind], ORIGIN, {});
      expect(controller.getState()).toBe(state);
      target.emit(cases[kind], ORIGIN, presenter);
      expect(controller.getState()).toMatchObject({
        connection: 'protocol-error',
        runFailed: true,
      });
      expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(stored);
      command(target, presenter, 5, 8, { kind: 'continue' });
      expect(executeCommand).not.toHaveBeenCalled();
    } finally {
      controller.stop();
    }
  });
});

describe('participant browser controller', () => {
  it('sends READY, pins the presenter source, and publishes a normalized initial snapshot', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const onClaimed = vi.fn();
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({ status: 'rejected', reason: 'unsupported' }),
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
      onClaimed,
    });

    expect(controller.start()).toBe(true);
    expect(presenter.sent).toMatchObject([
      {
        targetOrigin: ORIGIN,
        message: { type: 'READY', body: { participantInstanceId: PARTICIPANT_ID } },
      },
    ]);

    target.emit(
      createPresenterProtocolMessage('CLAIM', binding, { presenterInstanceId: PRESENTER_ID }),
      'https://wrong.example',
      presenter
    );
    target.emit(
      createPresenterProtocolMessage('CLAIM', binding, { presenterInstanceId: PRESENTER_ID }),
      ORIGIN,
      {}
    );
    expect(controller.getState().connection).toBe('ready');

    claim(target, presenter);
    expect(onClaimed).toHaveBeenCalledTimes(1);
    expect(controller.getState().connection).toBe('claimed');
    expect(controller.observeConfirmedProjection(projection())).toBe(true);
    expect(presenter.sent.at(-1)).toMatchObject({
      targetOrigin: ORIGIN,
      message: {
        type: 'SNAPSHOT',
        body: { projection: { confirmedCommandId: 4, facilitatedRevision: 8 } },
      },
    });
    expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!)).toMatchObject({
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 8,
      runFailed: false,
    });
  });

  it('sends one snapshot across identical render settlements, but still answers a new claim', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({ status: 'rejected', reason: 'unsupported' }),
      checkpointStorage: new MemoryStorage(),
      scheduler: new FakeScheduler(),
    });
    controller.start();
    claim(target, presenter);
    expect(controller.observeConfirmedProjection(projection())).toBe(true);
    expect(controller.observeConfirmedProjection(projection())).toBe(true);
    expect(presenter.sent.map(({ message }) => message.type)).toEqual(['READY', 'SNAPSHOT']);

    // Persistence can fail without advancing either revision. This must reach the presenter.
    const failure = projection({ persistence: { status: 'failed', reason: 'write-failed' } });
    expect(controller.observeConfirmedProjection(failure)).toBe(true);
    claim(target, presenter);
    expect(presenter.sent.slice(2).map(({ message }) => message)).toEqual([
      createPresenterProtocolMessage('SNAPSHOT', binding, { projection: failure }),
      createPresenterProtocolMessage('SNAPSHOT', binding, { projection: failure }),
    ]);
  });

  it('ignores stale old-binding traffic from the trusted opener before a fresh claim and snapshot', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const scheduler = new FakeScheduler();
    const executeCommand = vi.fn(async () => ({
      status: 'rejected' as const,
      reason: 'unsupported' as const,
    }));
    const onClaimed = vi.fn();
    const controller = createParticipantBrowserController({
      binding: freshBinding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpointStorage: storage,
      scheduler,
      now: () => UPDATED,
      onClaimed,
    });

    expect(controller.start()).toBe(true);
    const readyState = controller.getState();
    const readyCheckpoint = storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
    const readyListener = target.listener;
    const sentBeforeStaleTraffic = presenter.sent.length;
    const staleMessages: PresenterProtocolMessage[] = [
      createPresenterProtocolMessage('CLOSED', binding, { reason: 'unload' }),
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 7,
        sentAt: UPDATED,
      }),
      createPresenterProtocolMessage('CLAIM', binding, {
        presenterInstanceId: PRESENTER_ID,
      }),
      createPresenterProtocolMessage('COMMAND', binding, {
        commandId: 1,
        baseRevision: 0,
        baseModeStateRevision: 0,
        command: { kind: 'continue' },
      }),
    ];
    for (const staleMessage of staleMessages) {
      target.emit(staleMessage, ORIGIN, presenter);
      expect(controller.getState()).toBe(readyState);
      expect(controller.getState()).toMatchObject({
        connection: 'ready',
        presenterInstanceId: null,
        lastHandledCommandId: 0,
        lastConfirmedCommandId: 0,
        facilitatedRevision: 0,
        runFailed: false,
        commandInFlight: false,
        lastHeartbeatSequence: 0,
      });
      expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(readyCheckpoint);
      expect(target.listener).toBe(readyListener);
      expect(scheduler.cleared).toBe(false);
      expect(presenter.sent).toHaveLength(sentBeforeStaleTraffic);
      expect(executeCommand).not.toHaveBeenCalled();
      expect(onClaimed).not.toHaveBeenCalled();
    }

    target.emit(
      createPresenterProtocolMessage('CLAIM', freshBinding, {
        presenterInstanceId: PRESENTER_ID,
      }),
      ORIGIN,
      presenter
    );
    expect(onClaimed).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toMatchObject({
      connection: 'claimed',
      presenterInstanceId: PRESENTER_ID,
      lastHandledCommandId: 0,
      lastConfirmedCommandId: 0,
      facilitatedRevision: 0,
      runFailed: false,
      commandInFlight: false,
    });

    const initialProjection = projection({
      facilitatedRevision: 6,
      confirmedCommandId: 0,
      renderedTitle: 'Fresh run participant surface',
    });
    expect(controller.observeConfirmedProjection(initialProjection)).toBe(true);
    expect(controller.getProjection()).toEqual(initialProjection);
    expect(presenter.sent.at(-1)).toEqual({
      targetOrigin: ORIGIN,
      message: createPresenterProtocolMessage('SNAPSHOT', freshBinding, {
        projection: initialProjection,
      }),
    });
    expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!)).toMatchObject({
      scenarioId: freshBinding.scenarioId,
      runId: freshBinding.runId,
      sessionNonce: freshBinding.sessionNonce,
      lastHandledCommandId: 0,
      lastConfirmedCommandId: 0,
      facilitatedRevision: 6,
      runFailed: false,
    });
  });

  it('does not let stale old-binding traffic consume or clear an active fresh command gate', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const scheduler = new FakeScheduler();
    let resolveCommand!: (result: PresenterCommandResult) => void;
    const executeCommand = vi.fn(
      () =>
        new Promise<PresenterCommandResult>((resolve) => {
          resolveCommand = resolve;
        })
    );
    const controller = createParticipantBrowserController({
      binding: freshBinding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpointStorage: storage,
      scheduler,
      now: () => UPDATED,
    });
    expect(controller.start()).toBe(true);
    target.emit(
      createPresenterProtocolMessage('CLAIM', freshBinding, {
        presenterInstanceId: PRESENTER_ID,
      }),
      ORIGIN,
      presenter
    );
    expect(
      controller.observeConfirmedProjection(
        projection({ facilitatedRevision: 6, confirmedCommandId: 0 })
      )
    ).toBe(true);
    presenter.sent.length = 0;

    target.emit(
      createPresenterProtocolMessage('COMMAND', freshBinding, {
        commandId: 1,
        baseRevision: 6,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      }),
      ORIGIN,
      presenter
    );
    expect(executeCommand).toHaveBeenCalledTimes(1);
    expect(controller.getState()).toMatchObject({
      connection: 'claimed',
      lastHandledCommandId: 0,
      lastConfirmedCommandId: 0,
      facilitatedRevision: 6,
      runFailed: false,
      commandInFlight: true,
    });

    const inFlightState = controller.getState();
    const inFlightCheckpoint = storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY);
    const inFlightListener = target.listener;
    const staleMessages: PresenterProtocolMessage[] = [
      createPresenterProtocolMessage('COMMAND', binding, {
        commandId: 1,
        baseRevision: 0,
        baseModeStateRevision: 0,
        command: { kind: 'back' },
      }),
      createPresenterProtocolMessage('CLOSED', binding, { reason: 'closed' }),
      createPresenterProtocolMessage('CLAIM', binding, {
        presenterInstanceId: '77777777-7777-4777-8777-777777777777',
      }),
      createPresenterProtocolMessage('HEARTBEAT', binding, {
        sequence: 99,
        sentAt: UPDATED,
      }),
    ];
    for (const staleMessage of staleMessages) {
      target.emit(staleMessage, ORIGIN, presenter);
      expect(controller.getState()).toBe(inFlightState);
      expect(controller.getState()).toMatchObject({
        lastHandledCommandId: 0,
        lastConfirmedCommandId: 0,
        runFailed: false,
        commandInFlight: true,
        lastHeartbeatSequence: 0,
      });
      expect(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(inFlightCheckpoint);
      expect(target.listener).toBe(inFlightListener);
      expect(scheduler.cleared).toBe(false);
      expect(presenter.sent).toEqual([]);
      expect(executeCommand).toHaveBeenCalledTimes(1);
    }

    resolveCommand({
      status: 'confirmed',
      projection: projection({ facilitatedRevision: 7, confirmedCommandId: 1 }),
    });
    await settle();
    expect(controller.getState()).toMatchObject({
      connection: 'claimed',
      lastHandledCommandId: 1,
      lastConfirmedCommandId: 1,
      facilitatedRevision: 7,
      runFailed: false,
      commandInFlight: false,
    });
    expect(presenter.sent).toMatchObject([
      { message: { type: 'ACK', body: { commandId: 1, status: 'accepted', reason: null } } },
      {
        message: {
          type: 'SNAPSHOT',
          body: { projection: { confirmedCommandId: 1, facilitatedRevision: 7 } },
        },
      },
    ]);
  });

  it('publishes an honest initial failure snapshot from a restored failed checkpoint', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const executeCommand = vi.fn(async () => ({
      status: 'confirmed' as const,
      projection: projection({ facilitatedRevision: 9 }),
    }));
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint({ runFailed: true }),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });

    expect(controller.start()).toBe(true);
    claim(target, presenter);
    presenter.sent.length = 0;

    const localProjection = projection();
    const expectedProjection: PlayerConfirmedProjection = {
      ...localProjection,
      confirmedCommandId: 4,
      persistence: { status: 'failed', reason: 'unavailable' },
    };
    expect(controller.observeConfirmedProjection(localProjection)).toBe(true);
    expect(controller.getState()).toMatchObject({
      connection: 'claimed',
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 8,
      runFailed: true,
      commandInFlight: false,
    });
    expect(controller.getProjection()).toEqual(expectedProjection);
    expect(presenter.sent).toEqual([
      {
        targetOrigin: ORIGIN,
        message: createPresenterProtocolMessage('SNAPSHOT', binding, {
          projection: expectedProjection,
        }),
      },
    ]);
    expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!)).toMatchObject({
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 8,
      runFailed: true,
    });

    presenter.sent.length = 0;
    command(target, presenter, 5, 8, { kind: 'continue' });
    expect(executeCommand).not.toHaveBeenCalled();
    expect(controller.getState()).toMatchObject({
      connection: 'claimed',
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 8,
      runFailed: true,
      commandInFlight: false,
    });
    expect(presenter.sent).toMatchObject([
      {
        message: {
          type: 'ACK',
          body: { commandId: 5, status: 'rejected', reason: 'persistence-failed' },
        },
      },
    ]);
  });

  it('ignores untrusted malformed traffic but fails on a trusted malformed current binding', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({ status: 'rejected', reason: 'unsupported' }),
      checkpointStorage: new MemoryStorage(),
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();

    target.emit({ malformed: true }, 'https://wrong.example', presenter);
    target.emit('x'.repeat(300_000), ORIGIN, {});
    target.emit(
      createPresenterProtocolMessage(
        'CLAIM',
        { ...binding, sessionNonce: '55555555-5555-4555-8555-555555555555' },
        { presenterInstanceId: PRESENTER_ID }
      ),
      ORIGIN,
      {}
    );
    expect(controller.getState()).toMatchObject({ connection: 'ready', runFailed: false });

    const malformedCurrentBinding = {
      ...createPresenterProtocolMessage('CLAIM', binding, {
        presenterInstanceId: PRESENTER_ID,
      }),
      body: { presenterInstanceId: PRESENTER_ID, unexpected: true },
    };
    target.emit(malformedCurrentBinding, ORIGIN, presenter);
    expect(controller.getState()).toMatchObject({ connection: 'protocol-error', runFailed: true });
  });

  it('waits for participant confirmation before ACK and SNAPSHOT', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    let resolveCommand!: (result: PresenterCommandResult) => void;
    const executeCommand = vi.fn(
      () =>
        new Promise<PresenterCommandResult>((resolve) => {
          resolveCommand = resolve;
        })
    );
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    controller.observeConfirmedProjection(projection());
    presenter.sent.length = 0;

    command(target, presenter, 5, 8, { kind: 'continue' });
    expect(executeCommand).toHaveBeenCalledWith({ kind: 'continue' });
    expect(controller.getState().commandInFlight).toBe(true);
    expect(presenter.sent).toEqual([]);

    resolveCommand({
      status: 'confirmed',
      projection: projection({ facilitatedRevision: 9, confirmedCommandId: 1 }),
    });
    await settle();

    expect(presenter.sent).toMatchObject([
      { message: { type: 'ACK', body: { commandId: 5, status: 'accepted', reason: null } } },
      {
        message: {
          type: 'SNAPSHOT',
          body: { projection: { confirmedCommandId: 5, facilitatedRevision: 9 } },
        },
      },
    ]);
    expect(controller.getState()).toMatchObject({
      commandInFlight: false,
      lastHandledCommandId: 5,
      lastConfirmedCommandId: 5,
      facilitatedRevision: 9,
    });
  });

  it('checkpoints a Player rejection before accepting the next command id', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const executeCommand = vi
      .fn<(command: PresenterCommand) => Promise<PresenterCommandResult>>()
      .mockResolvedValueOnce({ status: 'rejected', reason: 'continue-unavailable' })
      .mockResolvedValueOnce({
        status: 'confirmed',
        projection: projection({ facilitatedRevision: 9 }),
      });
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    controller.observeConfirmedProjection(projection());
    presenter.sent.length = 0;

    command(target, presenter, 5, 8, { kind: 'continue' });
    await settle();
    expect(presenter.sent.at(-1)).toMatchObject({
      message: {
        type: 'ACK',
        body: { commandId: 5, status: 'rejected', reason: 'continue-unavailable' },
      },
    });
    expect(JSON.parse(storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!)).toMatchObject({
      lastHandledCommandId: 5,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 8,
    });

    command(target, presenter, 6, 8, { kind: 'back' });
    await settle();
    expect(executeCommand).toHaveBeenLastCalledWith({ kind: 'back' });
    expect(controller.getState().lastHandledCommandId).toBe(6);
  });

  it('preserves the last confirmed command across rejection and reload', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({ status: 'rejected', reason: 'continue-unavailable' }),
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    controller.observeConfirmedProjection(projection());
    command(target, presenter, 5, 8, { kind: 'continue' });
    await settle();

    const reloadedCheckpoint = JSON.parse(
      storage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)!
    ) as ParticipantCommandCheckpointV2;
    expect(reloadedCheckpoint).toMatchObject({
      lastHandledCommandId: 5,
      lastConfirmedCommandId: 4,
    });

    const reloadedPresenter = new FakePresenterWindow();
    const reloadedTarget = new FakeMessageTarget();
    const reloadedController = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: '66666666-6666-4666-8666-666666666666',
      presenterWindow: reloadedPresenter,
      messageTarget: reloadedTarget,
      executeCommand: async () => ({ status: 'rejected', reason: 'unsupported' }),
      checkpoint: reloadedCheckpoint,
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    reloadedController.start();
    claim(reloadedTarget, reloadedPresenter);
    reloadedPresenter.sent.length = 0;
    expect(reloadedController.observeConfirmedProjection(projection())).toBe(true);

    expect(reloadedController.getState()).toMatchObject({
      lastHandledCommandId: 5,
      lastConfirmedCommandId: 4,
    });
    expect(reloadedPresenter.sent).toMatchObject([
      {
        message: {
          type: 'SNAPSHOT',
          body: { projection: { confirmedCommandId: 4, facilitatedRevision: 8 } },
        },
      },
    ]);
  });

  it('defers a pre-projection duplicate until it can send ACK plus SNAPSHOT', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const executeCommand = vi.fn(async () => ({
      status: 'rejected' as const,
      reason: 'unsupported' as const,
    }));
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint({ lastHandledCommandId: 5, lastConfirmedCommandId: 4 }),
      checkpointStorage: new MemoryStorage(),
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    presenter.sent.length = 0;

    command(target, presenter, 5, 8, { kind: 'continue' });
    expect(executeCommand).not.toHaveBeenCalled();
    expect(presenter.sent).toEqual([]);

    expect(controller.observeConfirmedProjection(projection())).toBe(true);
    expect(presenter.sent).toMatchObject([
      { message: { type: 'ACK', body: { commandId: 5, status: 'duplicate', reason: null } } },
      {
        message: {
          type: 'SNAPSHOT',
          body: { projection: { confirmedCommandId: 4, facilitatedRevision: 8 } },
        },
      },
    ]);
  });

  it('replays a duplicate as ACK plus the current full snapshot without reapplying it', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const executeCommand = vi.fn(async () => ({
      status: 'rejected' as const,
      reason: 'unsupported' as const,
    }));
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand,
      checkpoint: checkpoint(),
      checkpointStorage: new MemoryStorage(),
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    controller.observeConfirmedProjection(projection());
    presenter.sent.length = 0;

    command(target, presenter, 4, 8, { kind: 'back' });
    expect(executeCommand).not.toHaveBeenCalled();
    expect(presenter.sent).toMatchObject([
      { message: { type: 'ACK', body: { commandId: 4, status: 'duplicate', reason: null } } },
      {
        message: {
          type: 'SNAPSHOT',
          body: { projection: { confirmedCommandId: 4, facilitatedRevision: 8 } },
        },
      },
    ]);
  });

  it('confirms a shown surface but latches failure when checkpoint persistence fails', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const storage = new MemoryStorage();
    storage.setItem = () => {
      throw new Error('synthetic checkpoint failure');
    };
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({
        status: 'confirmed',
        projection: projection({ facilitatedRevision: 9 }),
      }),
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler: new FakeScheduler(),
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    presenter.sent.length = 0;

    command(target, presenter, 5, 8, { kind: 'continue' });
    await settle();
    expect(controller.getState()).toMatchObject({ lastHandledCommandId: 5, runFailed: true });
    expect(presenter.sent).toMatchObject([
      { message: { type: 'ACK', body: { commandId: 5, status: 'accepted', reason: null } } },
      {
        message: {
          type: 'SNAPSHOT',
          body: {
            projection: {
              confirmedCommandId: 5,
              persistence: { status: 'failed', reason: 'unavailable' },
            },
          },
        },
      },
    ]);

    presenter.sent.length = 0;
    command(target, presenter, 6, 9, { kind: 'back' });
    expect(presenter.sent.at(-1)).toMatchObject({
      message: {
        type: 'ACK',
        body: { commandId: 6, status: 'rejected', reason: 'persistence-failed' },
      },
    });
  });

  it('invalidates a pending command continuation during teardown', async () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const storage = new MemoryStorage();
    let resolveCommand!: (result: PresenterCommandResult) => void;
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: () =>
        new Promise<PresenterCommandResult>((resolve) => {
          resolveCommand = resolve;
        }),
      checkpoint: checkpoint(),
      checkpointStorage: storage,
      scheduler,
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    controller.observeConfirmedProjection(projection());
    presenter.sent.length = 0;

    command(target, presenter, 5, 8, { kind: 'continue' });
    expect(controller.getState().commandInFlight).toBe(true);
    target.emit(
      createPresenterProtocolMessage('CLOSED', binding, { reason: 'closed' }),
      ORIGIN,
      presenter
    );
    expect(controller.getState().connection).toBe('closed');
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);
    expect(presenter.sent).toEqual([]);

    resolveCommand({
      status: 'confirmed',
      projection: projection({ facilitatedRevision: 9 }),
    });
    await settle();

    expect(controller.getState()).toMatchObject({
      connection: 'closed',
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
    });
    expect(presenter.sent).toEqual([]);
  });

  it('owns heartbeat, peer-close detection, CLOSED handling, and teardown', () => {
    const presenter = new FakePresenterWindow();
    const target = new FakeMessageTarget();
    const scheduler = new FakeScheduler();
    const controller = createParticipantBrowserController({
      binding,
      expectedOrigin: ORIGIN,
      participantInstanceId: PARTICIPANT_ID,
      presenterWindow: presenter,
      messageTarget: target,
      executeCommand: async () => ({ status: 'rejected', reason: 'unsupported' }),
      checkpointStorage: new MemoryStorage(),
      scheduler,
      now: () => UPDATED,
    });
    controller.start();
    claim(target, presenter);
    presenter.sent.length = 0;

    scheduler.tick();
    expect(presenter.sent.at(-1)).toMatchObject({
      targetOrigin: ORIGIN,
      message: { type: 'HEARTBEAT', body: { sequence: 1, sentAt: UPDATED } },
    });
    target.emit(
      createPresenterProtocolMessage('HEARTBEAT', binding, { sequence: 7, sentAt: UPDATED }),
      ORIGIN,
      presenter
    );
    expect(controller.getState().lastHeartbeatSequence).toBe(7);

    presenter.closed = true;
    scheduler.tick();
    expect(controller.getState().connection).toBe('closed');
    expect(target.listener).toBeNull();
    expect(scheduler.cleared).toBe(true);
  });
});
