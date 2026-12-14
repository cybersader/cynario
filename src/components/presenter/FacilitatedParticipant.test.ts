import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { PlayLog } from '@/lib/runtime/playLog';
import {
  PARTICIPANT_RELOAD_BINDING_FORMAT,
  PRESENTER_LAUNCH_TICKET_FORMAT,
  bindParticipantReloadSession,
  consumeParticipantLaunchTicket,
  parseParticipantLaunch,
  readParticipantReloadSession,
  type ParticipantReloadBindingV1,
  type PresenterLaunchTicketV1,
} from '@/lib/presentation/presenterLaunch';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from '@/lib/presentation/presentationCurrent';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  PRESENTATION_EVENT_LOG_VERSION,
  openPresentationRecorder,
  type PresentationEventLogV3,
  type PresentationRecorder,
  type PresentationRunBinding,
} from '@/lib/presentation/presentationEventLog';
import {
  FACILITATED_PLAY_FORMAT,
  FACILITATED_PLAY_VERSION,
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_CURRENT_VERSION,
  PRESENTATION_TIMER_FORMAT,
  PRESENTATION_TIMER_VERSION,
  openFacilitatedRunPersistence,
  type FacilitatedRunPersistence,
  type PresenterStorageLike,
  type UsablePresentationRunResult,
} from '@/lib/presentation/presenterSession';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_VERSION,
  openPresentationModeStateController,
  type PresentationModeStateController,
} from '@/lib/presentation/presenterModeState';
import {
  PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
  PARTICIPANT_COMMAND_CHECKPOINT_KEY,
  PARTICIPANT_COMMAND_CHECKPOINT_VERSION,
  clearParticipantCommandCheckpoint,
  createParticipantBrowserController,
  readParticipantCommandCheckpoint,
  saveParticipantCommandCheckpoint,
  type ParticipantBrowserController,
  type ParticipantBrowserControllerOptions,
  type ParticipantCommandCheckpointV2,
  type ParticipantIntervalScheduler,
  type ParticipantMessageTarget,
  type ParticipantPresenterWindow,
  type ParticipantProtocolState,
} from '@/lib/presentation/participantSessionController';
import {
  createPresenterProtocolMessage,
  type PlayerConfirmedProjection,
  type PresenterMessageEventLike,
  type PresenterProtocolMessage,
} from '@/lib/presentation/presenterProtocol';
import FacilitatedParticipant from './FacilitatedParticipant.svelte';

const CREATED = '2026-08-28T23:00:00.000Z';
const ORIGIN = 'https://cynar.io';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_NONCE = '22222222-2222-4222-8222-222222222222';
const FRESH_SESSION_NONCE = '66666666-6666-4666-8666-666666666666';
const TICKET_ID = '33333333-3333-4333-8333-333333333333';
const PARTICIPANT_ID = '44444444-4444-4444-8444-444444444444';
const binding: PresentationRunBinding = {
  scenarioId: 'northbridge-cooperative-exercise',
  schemaVersion: '3',
  scenarioModified: CREATED,
  contentFingerprint: `sha256-${'a'.repeat(64)}`,
};

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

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
  readonly sent: unknown[] = [];
  postMessage(message: unknown): void {
    this.sent.push(message);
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

class FakeParticipantScheduler implements ParticipantIntervalScheduler {
  readonly clearInterval = vi.fn();
  readonly setInterval = vi.fn(() => 1);
}

class FakeLifecycleTarget {
  visibilityState = 'visible';
  readonly listeners = new Map<
    string,
    Set<(event: { key?: string | null; storageArea?: PresenterStorageLike | null }) => void>
  >();
  addEventListener(
    type: string,
    listener: (event: { key?: string | null; storageArea?: PresenterStorageLike | null }) => void
  ): void {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(
    type: string,
    listener: (event: { key?: string | null; storageArea?: PresenterStorageLike | null }) => void
  ): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(
    type: string,
    event: { key?: string | null; storageArea?: PresenterStorageLike | null } = {}
  ): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
  unload(): void {
    this.emit('beforeunload');
  }
}

class FakeHistory {
  readonly replaceState = vi.fn();
}

class FakeController implements ParticipantBrowserController {
  readonly stop = vi.fn<(reason?: 'unload' | 'closed' | 'navigated-away') => void>();
  readonly observeConfirmedProjection = vi.fn((value: PlayerConfirmedProjection) => {
    this.projection = {
      ...value,
      confirmedCommandId: this.state.lastConfirmedCommandId,
    };
    return true;
  });
  state: ParticipantProtocolState;
  projection: PlayerConfirmedProjection | null = null;

  constructor(
    readonly options: ParticipantBrowserControllerOptions,
    private readonly starts = true,
    private readonly events: string[] = []
  ) {
    const checkpoint = options.checkpoint;
    this.state = {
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
    this.stop.mockImplementation(() => {
      this.state = { ...this.state, connection: 'closed', commandInFlight: false };
      this.options.onStateChange?.(this.state);
    });
  }

  start(): boolean {
    this.events.push('READY');
    this.options.onStateChange?.(this.state);
    return this.starts;
  }
  claim(): void {
    this.state = {
      ...this.state,
      connection: 'claimed',
      presenterInstanceId: '55555555-5555-4555-8555-555555555555',
    };
    this.options.onStateChange?.(this.state);
    this.options.onClaimed?.();
  }
  protocolError(): void {
    this.state = { ...this.state, connection: 'protocol-error', commandInFlight: false };
    this.options.onStateChange?.(this.state);
  }
  close(): void {
    this.state = { ...this.state, connection: 'closed', commandInFlight: false };
    this.options.onStateChange?.(this.state);
  }
  getState(): ParticipantProtocolState {
    return this.state;
  }
  getProjection(): PlayerConfirmedProjection | null {
    return this.projection;
  }
}

function scenario(): Scenario {
  return {
    id: binding.scenarioId,
    version: '3',
    startNodeId: 'briefing',
    meta: {
      title: 'Northbridge Cooperative response exercise',
      created: CREATED,
      modified: CREATED,
    },
    settings: { undoModel: 'linear', allowReplay: true },
    nodes: [
      {
        id: 'briefing',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Assess the service interruption',
          content: 'Northbridge Cooperative is reviewing a fictional service interruption.',
          sceneMode: 'decision',
          outputs: [{ id: 'advance', type: 'button', label: 'Escalate the response' }],
        },
      },
      {
        id: 'response',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: {
          title: 'Response coordinated',
          content: 'The fictional response team has coordinated its next actions.',
          outputs: [],
        },
      },
    ],
    edges: [
      {
        id: 'edge-advance',
        source: 'briefing',
        target: 'response',
        sourceHandle: 'advance',
      },
    ],
  };
}

function ticket(sessionNonce = SESSION_NONCE): PresenterLaunchTicketV1 {
  return {
    format: PRESENTER_LAUNCH_TICKET_FORMAT,
    v: 1,
    scenarioId: binding.scenarioId,
    runId: RUN_ID,
    binding,
    sessionNonce,
    expectedOrigin: ORIGIN,
    createdAt: CREATED,
    expiresAt: '2026-08-29T00:00:00.000Z',
  };
}

function commandCheckpoint(
  overrides: Partial<ParticipantCommandCheckpointV2> = {}
): ParticipantCommandCheckpointV2 {
  return {
    format: PARTICIPANT_COMMAND_CHECKPOINT_FORMAT,
    v: PARTICIPANT_COMMAND_CHECKPOINT_VERSION,
    scenarioId: binding.scenarioId,
    runId: RUN_ID,
    sessionNonce: SESSION_NONCE,
    lastHandledCommandId: 4,
    lastConfirmedCommandId: 4,
    facilitatedRevision: 4,
    modeStateRevision: 0,
    runFailed: false,
    updatedAt: CREATED,
    ...overrides,
  };
}

function reloadBinding(
  overrides: Partial<ParticipantReloadBindingV1> = {}
): ParticipantReloadBindingV1 {
  return {
    format: PARTICIPANT_RELOAD_BINDING_FORMAT,
    v: 1,
    scenarioId: binding.scenarioId,
    runId: RUN_ID,
    binding,
    sessionNonce: SESSION_NONCE,
    expectedOrigin: ORIGIN,
    updatedAt: CREATED,
    ...overrides,
  };
}

function eventLog(): PresentationEventLogV3 {
  return {
    format: PRESENTATION_EVENT_LOG_FORMAT,
    v: PRESENTATION_EVENT_LOG_VERSION,
    binding,
    run: {
      id: RUN_ID,
      revision: 0,
      createdAt: CREATED,
      updatedAt: CREATED,
    },
    events: [],
    incomplete: null,
  };
}

function usableRun(): Extract<UsablePresentationRunResult, { status: 'usable' }> {
  return {
    status: 'usable',
    binding,
    pointer: {
      format: PRESENTATION_CURRENT_FORMAT,
      v: PRESENTATION_CURRENT_VERSION,
      binding,
      runId: RUN_ID,
      selectedAt: CREATED,
    },
    eventLog: eventLog(),
    facilitatedPlay: {
      format: FACILITATED_PLAY_FORMAT,
      v: FACILITATED_PLAY_VERSION,
      binding,
      runId: RUN_ID,
      revision: 0,
      updatedAt: CREATED,
      playLog: null,
    },
    timer: {
      format: PRESENTATION_TIMER_FORMAT,
      v: PRESENTATION_TIMER_VERSION,
      scenarioId: binding.scenarioId,
      runId: RUN_ID,
      revision: 0,
      accumulatedMs: 0,
      runningSince: null,
      updatedAt: CREATED,
    },
    modeState: {
      format: PRESENTATION_MODE_STATE_FORMAT,
      v: PRESENTATION_MODE_STATE_VERSION,
      binding,
      runId: RUN_ID,
      revision: 0,
      updatedAt: CREATED,
      state: null,
    },
    completed: false,
  };
}

function persistence(initialRevision = 0) {
  let log: PlayLog | null = null;
  let revision = initialRevision;
  const value: FacilitatedRunPersistence = {
    read: () => (log ? { status: 'ok', log } : { status: 'none' }),
    save(next) {
      log = next;
      revision += 1;
      return true;
    },
    clear() {
      log = null;
      revision += 1;
    },
    snapshot: () => ({ status: 'durable', revision, reason: null }),
  };
  return value;
}

function recorder(
  signals: AbortSignal[] = []
): PresentationRecorder & { close: ReturnType<typeof vi.fn> } {
  const snapshot = eventLog();
  return {
    binding,
    runId: RUN_ID,
    forceNextOccurrence: vi.fn(),
    restart: vi.fn(),
    close: vi.fn(),
    snapshot: () => snapshot,
    async commit(input) {
      if (input.signal) signals.push(input.signal);
      return { status: 'deduped', log: snapshot };
    },
    async commitSlide(input) {
      if (input.signal) signals.push(input.signal);
      return { status: 'deduped', log: snapshot };
    },
  };
}

function environment(
  overrides: Partial<{
    search: string;
    opener: ParticipantPresenterWindow | null;
    localStorage: PresenterStorageLike | null;
    sessionStorage: PresenterStorageLike | null;
  }> = {}
) {
  const lifecycleTarget = new FakeLifecycleTarget();
  const history = new FakeHistory();
  const local = new MemoryStorage();
  local.setItem(
    presentationCurrentRunStorageKey(binding.scenarioId),
    serializePresentationCurrentRun(usableRun().pointer)
  );
  return {
    value: {
      search: `?launch=1&ticket=${TICKET_ID}`,
      origin: ORIGIN,
      opener: new FakePresenterWindow(),
      messageTarget: new FakeMessageTarget(),
      lifecycleTarget,
      visibilityTarget: lifecycleTarget,
      history,
      localStorage: local,
      sessionStorage: new MemoryStorage(),
      ...overrides,
    },
    lifecycleTarget,
    history,
  };
}

function successfulServices(
  options: {
    controllerStarts?: boolean;
    events?: string[];
    signals?: AbortSignal[];
  } = {}
) {
  const events = options.events ?? [];
  const signals = options.signals ?? [];
  let controller: FakeController | null = null;
  const openedPersistence = persistence();
  const openedRecorder = recorder(signals);
  const modeEnvelope = usableRun().modeState;
  const openedModeState: PresentationModeStateController = {
    snapshot: () => ({
      status: 'durable',
      value: structuredClone(modeEnvelope),
      reason: null,
    }),
    set: vi.fn(() => true),
    clear: vi.fn(() => true),
  };
  const openPersistence = vi.fn(
    (
      ..._args: Parameters<typeof openFacilitatedRunPersistence>
    ): ReturnType<typeof openFacilitatedRunPersistence> => {
      events.push('persistence');
      return { status: 'ok', persistence: openedPersistence };
    }
  );
  const openModeState = vi.fn(
    (
      ..._args: Parameters<typeof openPresentationModeStateController>
    ): ReturnType<typeof openPresentationModeStateController> => {
      events.push('mode');
      return { status: 'ok', controller: openedModeState };
    }
  );
  const openRecorder = vi.fn(
    async (
      ..._args: Parameters<typeof openPresentationRecorder>
    ): ReturnType<typeof openPresentationRecorder> => {
      events.push('recorder');
      return { status: 'ok', recorder: openedRecorder };
    }
  );
  const services = {
    parseLaunch: vi.fn(
      (
        ..._args: Parameters<typeof parseParticipantLaunch>
      ): ReturnType<typeof parseParticipantLaunch> => ({
        version: 1,
        ticketId: TICKET_ID,
      })
    ),
    consumeLaunch: vi.fn(
      (
        ..._args: Parameters<typeof consumeParticipantLaunchTicket>
      ): ReturnType<typeof consumeParticipantLaunchTicket> => ({ status: 'ok', ticket: ticket() })
    ),
    bindReload: vi.fn(() => true),
    readReload: vi.fn(
      (
        ..._args: Parameters<typeof readParticipantReloadSession>
      ): ReturnType<typeof readParticipantReloadSession> => ({ status: 'none' })
    ),
    clearCommandCheckpoint: vi.fn(clearParticipantCommandCheckpoint),
    readCommandCheckpoint: vi.fn(readParticipantCommandCheckpoint),
    loadScenario: vi.fn(() => scenario()),
    bindingForScenario: vi.fn(async () => binding),
    resolveRun: vi.fn<(_scenario: Scenario) => Promise<UsablePresentationRunResult>>(async () =>
      usableRun()
    ),
    openPersistence,
    openModeState,
    openRecorder,
    createController: vi.fn<
      (controllerOptions: ParticipantBrowserControllerOptions) => ParticipantBrowserController
    >((controllerOptions) => {
      controller = new FakeController(controllerOptions, options.controllerStarts ?? true, events);
      return controller;
    }),
    createInstanceId: vi.fn(() => PARTICIPANT_ID),
  };
  return {
    services,
    get controller() {
      return controller;
    },
    openPersistence,
    openModeState,
    openRecorder,
    openedPersistence,
    openedModeState,
    openedRecorder,
  };
}

function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(FacilitatedParticipant as never, { target, props });
  mounted.push({ component, target });
  return { component, target };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
});

describe('FacilitatedParticipant launch boundary', () => {
  it('fails closed for invalid URL, invalid reload, missing opener, and revision mismatch', async () => {
    const invalidUrl = successfulServices();
    const invalidUrlEnvironment = environment({ search: '?unexpected=1' });
    invalidUrl.services.parseLaunch.mockReturnValue({ version: null, ticketId: null });
    const invalidUrlView = render({
      environment: invalidUrlEnvironment.value,
      services: invalidUrl.services,
    });
    await settle();
    expect(invalidUrlView.target.textContent).toContain('participant link is invalid');
    expect(invalidUrl.openRecorder).not.toHaveBeenCalled();

    const invalidReload = successfulServices();
    invalidReload.services.readReload.mockReturnValue({ status: 'corrupt' });
    const invalidReloadView = render({
      environment: environment({ search: '' }).value,
      services: invalidReload.services,
    });
    await settle();
    expect(invalidReloadView.target.textContent).toContain('reload cannot be resumed');
    expect(invalidReload.openRecorder).not.toHaveBeenCalled();

    const noOpener = successfulServices();
    const noOpenerView = render({
      environment: environment({ opener: null }).value,
      services: noOpener.services,
    });
    await settle();
    expect(noOpenerView.target.textContent).toContain('presenter window is unavailable');
    expect(noOpener.openRecorder).not.toHaveBeenCalled();

    const mismatch = successfulServices();
    mismatch.services.bindingForScenario.mockResolvedValue({
      ...binding,
      contentFingerprint: `sha256-${'b'.repeat(64)}`,
    });
    const mismatchView = render({
      environment: environment().value,
      services: mismatch.services,
    });
    await settle();
    expect(mismatchView.target.textContent).toContain('scenario has changed');
    expect(mismatch.openRecorder).not.toHaveBeenCalled();
    expect(mismatch.services.createController).not.toHaveBeenCalled();
  });

  it('blanks a stale participant reload during bootstrap and clears its own session records', async () => {
    const setup = successfulServices();
    const mountedEnvironment = environment({ search: '' });
    expect(
      bindParticipantReloadSession(
        { ...ticket(), expiresAt: '2026-08-28T23:01:00.000Z' },
        mountedEnvironment.value.sessionStorage,
        CREATED
      )
    ).toBe(true);
    expect(
      saveParticipantCommandCheckpoint(commandCheckpoint(), mountedEnvironment.value.sessionStorage)
    ).toBe(true);
    mountedEnvironment.value.localStorage!.removeItem(
      presentationCurrentRunStorageKey(binding.scenarioId)
    );
    setup.services.readReload.mockImplementation(readParticipantReloadSession);
    setup.services.resolveRun.mockImplementation(
      async (): Promise<UsablePresentationRunResult> => ({ status: 'none', binding })
    );

    const view = render({
      environment: mountedEnvironment.value,
      services: setup.services,
    });
    await settle();
    await vi.waitFor(() =>
      expect(view.target.querySelector('[data-participant-invalidated]')).not.toBeNull()
    );

    expect(view.target.textContent).toContain('participant window remains open but is locked');
    expect(setup.services.createController).not.toHaveBeenCalled();
    expect(readParticipantReloadSession(mountedEnvironment.value.sessionStorage).status).toBe(
      'none'
    );
    expect(
      readParticipantCommandCheckpoint(
        { scenarioId: binding.scenarioId, runId: RUN_ID, sessionNonce: SESSION_NONCE },
        mountedEnvironment.value.sessionStorage
      ).status
    ).toBe('none');
  });

  it('never substitutes stale reload state for a failed ticket and scrubs successful launch URLs', async () => {
    const staleReload = successfulServices();
    staleReload.services.consumeLaunch.mockReturnValue({ status: 'missing' });
    staleReload.services.readReload.mockReturnValue({
      status: 'ok',
      binding: reloadBinding({ runId: '66666666-6666-4666-8666-666666666666' }),
    });
    const staleView = render({
      environment: environment().value,
      services: staleReload.services,
    });
    await settle();
    expect(staleView.target.textContent).toContain('participant link is unavailable or expired');
    expect(staleReload.services.readReload).not.toHaveBeenCalled();
    expect(staleReload.services.createController).not.toHaveBeenCalled();

    const launched = successfulServices();
    const launchedEnvironment = environment();
    render({ environment: launchedEnvironment.value, services: launched.services });
    await settle();
    expect(launchedEnvironment.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/presenter/participant'
    );

    const reloaded = successfulServices();
    reloaded.services.readReload.mockReturnValue({ status: 'ok', binding: reloadBinding() });
    render({
      environment: environment({ search: '' }).value,
      services: reloaded.services,
    });
    await settle();
    expect(reloaded.services.consumeLaunch).not.toHaveBeenCalled();
    expect(reloaded.services.readReload).toHaveBeenCalledTimes(1);
    expect(reloaded.services.createController).toHaveBeenCalledTimes(1);
  });

  it.each(['reopen', 'Retry'])(
    'preserves the matching command-4 checkpoint for a fresh %s ticket',
    async (label) => {
      const checkpointStorage = new MemoryStorage();
      expect(saveParticipantCommandCheckpoint(commandCheckpoint(), checkpointStorage)).toBe(true);
      const setup = successfulServices();
      const mountedEnvironment = environment({
        search: `?launch=1&ticket=${label.toLowerCase()}-${TICKET_ID}`,
        sessionStorage: checkpointStorage,
      });
      render({ environment: mountedEnvironment.value, services: setup.services });
      await settle();

      expect(setup.services.clearCommandCheckpoint).not.toHaveBeenCalled();
      expect(setup.controller!.options.checkpoint).toMatchObject({
        lastHandledCommandId: 4,
        lastConfirmedCommandId: 4,
        facilitatedRevision: 4,
      });
      expect(setup.controller!.getState()).toMatchObject({
        lastHandledCommandId: 4,
        lastConfirmedCommandId: 4,
      });

      setup.controller!.claim();
      await settle();
      await vi.waitFor(() =>
        expect(setup.controller!.observeConfirmedProjection).toHaveBeenCalled()
      );
      expect(setup.controller!.projection?.confirmedCommandId).toBe(4);
      const preserved = readParticipantCommandCheckpoint(
        {
          scenarioId: binding.scenarioId,
          runId: RUN_ID,
          sessionNonce: SESSION_NONCE,
        },
        checkpointStorage
      );
      expect(preserved.status).toBe('ok');
      if (preserved.status === 'ok') {
        expect(preserved.checkpoint.lastConfirmedCommandId).toBe(4);
      }
    }
  );

  it('clears only a mismatched old checkpoint for a validated fresh nonce', async () => {
    const checkpointStorage = new MemoryStorage();
    expect(saveParticipantCommandCheckpoint(commandCheckpoint(), checkpointStorage)).toBe(true);
    const setup = successfulServices();
    setup.services.consumeLaunch.mockReturnValue({
      status: 'ok',
      ticket: ticket(FRESH_SESSION_NONCE),
    });
    const view = render({
      environment: environment({ sessionStorage: checkpointStorage }).value,
      services: setup.services,
    });
    await settle();
    await vi.waitFor(() => expect(setup.services.clearCommandCheckpoint).toHaveBeenCalledTimes(1));

    expect(view.target.textContent).toContain('Waiting for presenter');
    expect(setup.services.resolveRun.mock.invocationCallOrder[0]).toBeLessThan(
      setup.services.clearCommandCheckpoint.mock.invocationCallOrder[0]
    );
    expect(setup.controller!.options.checkpoint).toBeNull();
    expect(setup.controller!.getState()).toMatchObject({
      lastHandledCommandId: 0,
      lastConfirmedCommandId: 0,
    });
    expect(checkpointStorage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBeNull();
  });

  it('fails closed without deleting a mismatched checkpoint when fresh-session clearing fails', async () => {
    const checkpointStorage = new MemoryStorage();
    expect(saveParticipantCommandCheckpoint(commandCheckpoint(), checkpointStorage)).toBe(true);
    const setup = successfulServices();
    setup.services.consumeLaunch.mockReturnValue({
      status: 'ok',
      ticket: ticket(FRESH_SESSION_NONCE),
    });
    setup.services.clearCommandCheckpoint.mockReturnValue(false);
    const view = render({
      environment: environment({ sessionStorage: checkpointStorage }).value,
      services: setup.services,
    });
    await settle();
    await vi.waitFor(() =>
      expect(view.target.textContent).toContain('could not initialize its command session')
    );

    expect(checkpointStorage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).not.toBeNull();
    expect(setup.services.createController).not.toHaveBeenCalled();
  });

  it.each([
    ['corrupt', '{"unfinished":'],
    [
      'legacy',
      JSON.stringify({
        ...commandCheckpoint(),
        format: 'cynario-participant-command-checkpoint/1',
        v: 1,
        modeStateRevision: undefined,
      }),
    ],
    [
      'future',
      JSON.stringify({
        ...commandCheckpoint(),
        format: 'cynario-participant-command-checkpoint/3',
        v: 3,
      }),
    ],
  ])('preserves %s checkpoint bytes and fails closed', async (_label, raw) => {
    const checkpointStorage = new MemoryStorage();
    checkpointStorage.setItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY, raw);
    const setup = successfulServices();
    const view = render({
      environment: environment({ sessionStorage: checkpointStorage }).value,
      services: setup.services,
    });
    await settle();
    await vi.waitFor(() =>
      expect(view.target.textContent).toContain('command session cannot be resumed safely')
    );

    expect(checkpointStorage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).toBe(raw);
    expect(setup.services.clearCommandCheckpoint).not.toHaveBeenCalled();
    expect(setup.services.createController).not.toHaveBeenCalled();
  });

  it('keeps a queryless reload checkpoint mismatch fail-closed without clearing it', async () => {
    const checkpointStorage = new MemoryStorage();
    expect(
      saveParticipantCommandCheckpoint(
        commandCheckpoint({ sessionNonce: FRESH_SESSION_NONCE }),
        checkpointStorage
      )
    ).toBe(true);
    const setup = successfulServices();
    setup.services.readReload.mockReturnValue({ status: 'ok', binding: reloadBinding() });
    const view = render({
      environment: environment({ search: '', sessionStorage: checkpointStorage }).value,
      services: setup.services,
    });
    await settle();
    await vi.waitFor(() =>
      expect(view.target.textContent).toContain('command session cannot be resumed safely')
    );

    expect(setup.services.clearCommandCheckpoint).not.toHaveBeenCalled();
    expect(checkpointStorage.getItem(PARTICIPANT_COMMAND_CHECKPOINT_KEY)).not.toBeNull();
    expect(setup.services.createController).not.toHaveBeenCalled();
  });

  it('sends READY before activation and lets only the accepted claim mount one writer', async () => {
    const events: string[] = [];
    const setup = successfulServices({ events });
    const view = render({ environment: environment().value, services: setup.services });
    await settle();

    expect(events).toEqual(['READY']);
    expect(setup.openPersistence).not.toHaveBeenCalled();
    expect(setup.openRecorder).not.toHaveBeenCalled();
    expect(view.target.textContent).not.toContain('Northbridge Cooperative is reviewing');

    setup.controller!.claim();
    setup.controller!.claim();
    await settle();
    await settle();

    expect(events).toEqual(['READY', 'persistence', 'mode', 'recorder']);
    expect(setup.openPersistence).toHaveBeenCalledTimes(1);
    expect(setup.openModeState).toHaveBeenCalledTimes(1);
    expect(setup.openRecorder).toHaveBeenCalledTimes(1);
    expect(view.target.textContent).toContain('Northbridge Cooperative is reviewing');
    expect(view.target.textContent).toContain('Participant controls are locked');
    expect(view.target.querySelectorAll('[data-runtime-display-trigger]')).toHaveLength(1);

    setup.controller!.protocolError();
    flushSync();
    expect(view.target.textContent).toContain('connection was lost');
    expect(view.target.querySelectorAll('[data-runtime-display-trigger]')).toHaveLength(1);
  });

  it('activates one locked read-only Player for a restored failed command-4 checkpoint', async () => {
    const checkpointStorage = new MemoryStorage();
    expect(
      saveParticipantCommandCheckpoint(commandCheckpoint({ runFailed: true }), checkpointStorage)
    ).toBe(true);
    const setup = successfulServices();
    const restoredPersistence = persistence(4);
    setup.openPersistence.mockReturnValue({ status: 'ok', persistence: restoredPersistence });
    const controllerScheduler = new FakeParticipantScheduler();
    let realController: ParticipantBrowserController | null = null;
    let executorCalls = 0;
    setup.services.createController.mockImplementation((options) => {
      realController = createParticipantBrowserController({
        ...options,
        executeCommand: async (command) => {
          executorCalls += 1;
          return options.executeCommand(command);
        },
        scheduler: controllerScheduler,
        now: () => CREATED,
      });
      return realController;
    });
    const mountedEnvironment = environment({ sessionStorage: checkpointStorage });
    const presenter = mountedEnvironment.value.opener as FakePresenterWindow;
    const messageTarget = mountedEnvironment.value.messageTarget;
    const view = render({
      environment: mountedEnvironment.value,
      services: setup.services,
    });
    await settle();

    const protocolBinding = {
      scenarioId: binding.scenarioId,
      runId: RUN_ID,
      sessionNonce: SESSION_NONCE,
    };
    messageTarget.emit(
      createPresenterProtocolMessage('CLAIM', protocolBinding, {
        presenterInstanceId: '55555555-5555-4555-8555-555555555555',
      }),
      ORIGIN,
      presenter
    );
    await vi.waitFor(() => expect(setup.openRecorder).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(realController?.getProjection()).not.toBeNull());
    flushSync();

    expect(setup.openPersistence).toHaveBeenCalledTimes(1);
    expect(setup.openRecorder).toHaveBeenCalledTimes(1);
    expect(view.target.textContent).toContain('Northbridge Cooperative is reviewing');
    expect(view.target.textContent).toContain('read-only');
    expect(view.target.textContent).toContain('start a new presentation');
    view.target
      .querySelector<HTMLButtonElement>('[data-runtime-display-trigger] button:not([aria-label])')!
      .click();
    flushSync();
    expect(
      document.body.querySelector<HTMLButtonElement>(
        '[data-runtime-display-panel] button:not(:disabled)'
      )
    ).toBeTruthy();
    const choiceButtons = Array.from(view.target.querySelectorAll('button')).filter((button) =>
      button.textContent?.includes('Escalate the response')
    );
    expect(choiceButtons).toHaveLength(1);
    expect(choiceButtons[0]?.disabled).toBe(true);

    const confirmedProjection = realController!.getProjection();
    expect(confirmedProjection).toMatchObject({
      confirmedCommandId: 4,
      facilitatedRevision: 5,
      persistence: { status: 'failed', reason: 'unavailable' },
    });
    const snapshotMessages = (presenter.sent as PresenterProtocolMessage[]).filter(
      (message) => message.type === 'SNAPSHOT'
    );
    expect(snapshotMessages).toEqual([
      createPresenterProtocolMessage('SNAPSHOT', protocolBinding, {
        projection: confirmedProjection!,
      }),
    ]);
    expect(readParticipantCommandCheckpoint(protocolBinding, checkpointStorage)).toMatchObject({
      status: 'ok',
      checkpoint: {
        lastHandledCommandId: 4,
        lastConfirmedCommandId: 4,
        facilitatedRevision: 5,
        runFailed: true,
      },
    });

    presenter.sent.length = 0;
    messageTarget.emit(
      createPresenterProtocolMessage('COMMAND', protocolBinding, {
        commandId: 5,
        baseRevision: 5,
        baseModeStateRevision: 3,
        command: { kind: 'continue' },
      }),
      ORIGIN,
      presenter
    );
    await settle();
    expect(executorCalls).toBe(0);
    expect(realController!.getState()).toMatchObject({
      connection: 'claimed',
      lastHandledCommandId: 4,
      lastConfirmedCommandId: 4,
      facilitatedRevision: 5,
      runFailed: true,
      commandInFlight: false,
    });
    expect(presenter.sent).toMatchObject([
      {
        type: 'ACK',
        body: { commandId: 5, status: 'rejected', reason: 'persistence-failed' },
      },
    ]);
    expect(view.target.textContent).toContain('Northbridge Cooperative is reviewing');

    mountedEnvironment.lifecycleTarget.unload();
    flushSync();
    expect(setup.openedRecorder.close).toHaveBeenCalledTimes(1);
    expect(controllerScheduler.clearInterval).toHaveBeenCalledTimes(1);
    const mountedItem = mounted.pop();
    expect(mountedItem?.component).toBe(view.component);
    await unmount(view.component);
    view.target.remove();
    expect(setup.openedRecorder.close).toHaveBeenCalledTimes(1);
  });

  it('mounts the locked Player props and bridges commands and confirmed projections', async () => {
    const setup = successfulServices();
    const view = render({ environment: environment().value, services: setup.services });
    await settle();
    setup.controller!.claim();
    await settle();
    await settle();

    await vi.waitFor(() => {
      expect(setup.controller!.observeConfirmedProjection).toHaveBeenCalled();
    });
    expect(view.target.querySelector('a[href="/"]')).toBeNull();
    expect(view.target.textContent).not.toContain('Export Results');
    expect(view.target.textContent).not.toContain('Play again');

    const result = await setup.controller!.options.executeCommand({
      kind: 'choose',
      outputId: 'advance',
    });
    expect(result).toMatchObject({
      status: 'confirmed',
      projection: { sceneId: 'response', confirmedCommandId: 1 },
    });
    expect(view.target.textContent).toContain('Response coordinated');
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.startsWith('cynario_playlog_')
      )
    ).toEqual([]);
  });

  it.each(['storage', 'focus', 'pageshow', 'visibilitychange'] as const)(
    'blanks and locks the participant on %s after exact-pointer invalidation',
    async (trigger) => {
      const setup = successfulServices();
      const mountedEnvironment = environment();
      const presenter = mountedEnvironment.value.opener as FakePresenterWindow;
      const view = render({
        environment: mountedEnvironment.value,
        services: setup.services,
      });
      await settle();
      expect(
        bindParticipantReloadSession(
          { ...ticket(), expiresAt: '2026-08-28T23:01:00.000Z' },
          mountedEnvironment.value.sessionStorage,
          CREATED
        )
      ).toBe(true);
      setup.services.readReload.mockImplementation(readParticipantReloadSession);
      setup.controller!.claim();
      await settle();
      await settle();
      await vi.waitFor(() => expect(view.target.textContent).toContain('Northbridge Cooperative'));
      expect(
        saveParticipantCommandCheckpoint(
          commandCheckpoint(),
          mountedEnvironment.value.sessionStorage
        )
      ).toBe(true);
      const savesBefore = vi.spyOn(setup.openedPersistence, 'save').mock.calls.length;
      const clearsBefore = vi.spyOn(setup.openedPersistence, 'clear').mock.calls.length;

      mountedEnvironment.value.localStorage!.removeItem(
        presentationCurrentRunStorageKey(binding.scenarioId)
      );
      if (trigger === 'storage') {
        mountedEnvironment.lifecycleTarget.emit('storage', {
          key: presentationCurrentRunStorageKey(binding.scenarioId),
          storageArea: mountedEnvironment.value.localStorage,
        });
      } else {
        mountedEnvironment.lifecycleTarget.emit(trigger);
      }
      await settle();

      const blank = view.target.querySelector<HTMLElement>('[data-participant-invalidated]');
      expect(blank).not.toBeNull();
      expect(blank?.textContent).toBe('');
      expect(view.target.textContent).toContain('participant window remains open but is locked');
      expect(view.target.textContent).not.toContain(
        'Northbridge Cooperative is reviewing a fictional service interruption'
      );
      expect(setup.controller!.stop).toHaveBeenCalledWith('closed');
      expect(setup.openedRecorder.close).toHaveBeenCalledTimes(1);
      expect(vi.mocked(setup.openedPersistence.save)).toHaveBeenCalledTimes(savesBefore);
      expect(vi.mocked(setup.openedPersistence.clear)).toHaveBeenCalledTimes(clearsBefore);
      expect(readParticipantReloadSession(mountedEnvironment.value.sessionStorage).status).toBe(
        'none'
      );
      expect(
        readParticipantCommandCheckpoint(
          { scenarioId: binding.scenarioId, runId: RUN_ID, sessionNonce: SESSION_NONCE },
          mountedEnvironment.value.sessionStorage
        ).status
      ).toBe('none');
      expect(presenter.closed).toBe(false);
    }
  );

  it.each(['storage', 'focus', 'pageshow', 'visibilitychange'] as const)(
    'blanks and locks the participant on %s after persisted Scenario replacement',
    async (trigger) => {
      const setup = successfulServices();
      const mountedEnvironment = environment();
      const view = render({
        environment: mountedEnvironment.value,
        services: setup.services,
      });
      await settle();
      setup.controller!.claim();
      await settle();
      await settle();
      await vi.waitFor(() => expect(view.target.textContent).toContain('Northbridge Cooperative'));
      const savesBefore = vi.spyOn(setup.openedPersistence, 'save').mock.calls.length;
      const clearsBefore = vi.spyOn(setup.openedPersistence, 'clear').mock.calls.length;
      const replaced = scenario();
      replaced.meta.modified = '2026-08-28T23:02:00.000Z';
      setup.services.loadScenario.mockReturnValue(replaced);
      setup.services.bindingForScenario.mockResolvedValue({
        ...binding,
        scenarioModified: replaced.meta.modified,
        contentFingerprint: `sha256-${'b'.repeat(64)}`,
      });

      if (trigger === 'storage') {
        mountedEnvironment.lifecycleTarget.emit('storage', {
          key: `cynario_scenario_${binding.scenarioId}`,
          storageArea: mountedEnvironment.value.localStorage,
        });
      } else {
        mountedEnvironment.lifecycleTarget.emit(trigger);
      }
      await settle();
      await settle();

      const blank = view.target.querySelector<HTMLElement>('[data-participant-invalidated]');
      expect(blank).not.toBeNull();
      expect(blank?.textContent).toBe('');
      expect(view.target.textContent).toContain('participant window remains open but is locked');
      expect(setup.controller!.stop).toHaveBeenCalledWith('closed');
      expect(setup.openedRecorder.close).toHaveBeenCalledTimes(1);
      expect(vi.mocked(setup.openedPersistence.save)).toHaveBeenCalledTimes(savesBefore);
      expect(vi.mocked(setup.openedPersistence.clear)).toHaveBeenCalledTimes(clearsBefore);
      expect(setup.openedModeState.set).not.toHaveBeenCalled();
      expect(setup.openedModeState.clear).not.toHaveBeenCalled();
    }
  );

  it('re-resolves the exact run at CLAIM and creates no writer if the pointer changed', async () => {
    const setup = successfulServices();
    const moved = usableRun();
    moved.pointer = {
      ...moved.pointer,
      runId: '66666666-6666-4666-8666-666666666666',
    };
    setup.services.resolveRun.mockResolvedValueOnce(usableRun()).mockResolvedValueOnce(moved);
    const view = render({ environment: environment().value, services: setup.services });
    await settle();
    setup.controller!.claim();
    await settle();
    await vi.waitFor(() =>
      expect(view.target.textContent).toContain('run changed while waiting for the presenter')
    );

    expect(setup.services.resolveRun).toHaveBeenCalledTimes(2);
    expect(setup.openPersistence).not.toHaveBeenCalled();
    expect(setup.openRecorder).not.toHaveBeenCalled();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
    expect(view.target.textContent).not.toContain('Northbridge Cooperative is reviewing');
  });

  it('invalidates pending activation on protocol failure and closes a late recorder', async () => {
    const setup = successfulServices();
    const lateRecorder = recorder();
    let resolveRecorder!: (value: { status: 'ok'; recorder: PresentationRecorder }) => void;
    setup.services.openRecorder.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRecorder = resolve;
        })
    );
    const view = render({ environment: environment().value, services: setup.services });
    await settle();
    setup.controller!.claim();
    await vi.waitFor(() => expect(setup.openRecorder).toHaveBeenCalledTimes(1));

    setup.controller!.protocolError();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
    resolveRecorder({ status: 'ok', recorder: lateRecorder });
    await settle();

    expect(lateRecorder.close).toHaveBeenCalledTimes(1);
    expect(view.target.textContent).toContain('presenter connection was lost');
    expect(view.target.textContent).not.toContain('Northbridge Cooperative is reviewing');
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps controller and persistence failures fail-closed', async () => {
    const failedController = successfulServices({ controllerStarts: false });
    const failedControllerView = render({
      environment: environment().value,
      services: failedController.services,
    });
    await settle();
    await vi.waitFor(() =>
      expect(failedControllerView.target.textContent).toContain('could not start safely')
    );
    expect(failedController.openPersistence).not.toHaveBeenCalled();
    expect(failedController.openRecorder).not.toHaveBeenCalled();

    const failedPersistence = successfulServices();
    failedPersistence.services.openPersistence = vi.fn(() => ({ status: 'none' as const }));
    const failedPersistenceView = render({
      environment: environment().value,
      services: failedPersistence.services,
    });
    await settle();
    failedPersistence.controller!.claim();
    await settle();
    expect(failedPersistenceView.target.textContent).toContain('run is no longer available');
    expect(failedPersistence.openRecorder).not.toHaveBeenCalled();
    expect(failedPersistence.controller!.stop).toHaveBeenCalledTimes(1);
  });

  it('tears down the controller, unload listener, and Player recorder effect exactly once', async () => {
    const signals: AbortSignal[] = [];
    const setup = successfulServices({ signals });
    const mountedEnvironment = environment();
    const view = render({
      environment: mountedEnvironment.value,
      services: setup.services,
    });
    await settle();
    setup.controller!.claim();
    await settle();
    await vi.waitFor(() => expect(signals.length).toBeGreaterThan(0));

    mountedEnvironment.lifecycleTarget.unload();
    flushSync();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
    expect(setup.openedRecorder.close).toHaveBeenCalledTimes(1);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(view.target.textContent).not.toContain('Northbridge Cooperative is reviewing');

    mountedEnvironment.lifecycleTarget.unload();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
  });
});
