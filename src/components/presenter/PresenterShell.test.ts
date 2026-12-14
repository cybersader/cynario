import * as milestones from '@/lib/telemetry/milestones';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import {
  bindPresenterReloadSession,
  PRESENTER_LAUNCH_TICKET_FORMAT,
  readPresenterReloadSession,
  type ParsedPresenterLaunch,
  type ParticipantWindowLike,
  type ParticipantWindowReservation,
  type PresenterLaunchTicketV1,
  type ReservedParticipantWindow,
} from '@/lib/presentation/presenterLaunch';
import {
  presentationCurrentRunStorageKey,
  serializePresentationCurrentRun,
} from '@/lib/presentation/presentationCurrent';
import {
  FACILITATED_PLAY_FORMAT,
  FACILITATED_PLAY_VERSION,
  PRESENTATION_CURRENT_FORMAT,
  PRESENTATION_CURRENT_VERSION,
  PRESENTATION_TIMER_FORMAT,
  PRESENTATION_TIMER_VERSION,
  type PresentationTimerController,
  type PresentationTimerControllerState,
  type PresenterStorageLike,
  type UsablePresentationRunResult,
} from '@/lib/presentation/presenterSession';
import {
  PRESENTATION_MODE_STATE_FORMAT,
  PRESENTATION_MODE_STATE_VERSION,
} from '@/lib/presentation/presenterModeState';
import {
  PRESENTATION_EVENT_LOG_FORMAT,
  PRESENTATION_EVENT_LOG_VERSION,
  type PresentationEventLog,
  type PresentationRunBinding,
  type PresentationRunReadResult,
} from '@/lib/presentation/presentationEventLog';
import {
  clearPresenterWindowCheckpoint,
  PRESENTER_WINDOW_CHECKPOINT_FORMAT,
  PRESENTER_WINDOW_CHECKPOINT_VERSION,
  readPresenterWindowCheckpoint,
  savePresenterWindowCheckpoint,
  type PresenterParticipantWindow,
  type PresenterWindowController,
  type PresenterWindowControllerOptions,
  type PresenterWindowControllerState,
} from '@/lib/presentation/presenterWindowController';
import type { PlayerConfirmedProjection } from '@/lib/presentation/presenterProtocol';
import { facilitationAiLineageStorageKey } from '@/lib/presentation/facilitationLineage';
import { PRESENTER_DISPLAY_STORAGE_KEY } from '@/lib/presentation/presenterDisplay';
import {
  PRESENTER_MODULES_STORAGE_KEY,
  defaultPresenterModules,
} from '@/lib/presentation/presenterModules';
import PresenterShell from './PresenterShell.svelte';
import type {
  AudienceHostContext,
  AudienceHostSession,
  AudienceHostState,
} from '@/lib/presentation/audience/types';
import { parseAudienceInvite } from '@/lib/presentation/audience/codec';

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,c3ludGhldGlj') },
}));

const AUDIENCE_INVITE = parseAudienceInvite(
  `a1.${'A'.repeat(22)}.${'A'.repeat(22)}.${'A'.repeat(43)}.BA${'A'.repeat(85)}`
)!;

function audienceHost() {
  let listener: ((state: AudienceHostState) => void) | undefined;
  let state: AudienceHostState = { status: 'idle' };
  const emit = (next: AudienceHostState) => {
    state = next;
    listener?.(next);
  };
  const session: AudienceHostSession = {
    subscribe: vi.fn((callback) => {
      listener = callback;
      callback(state);
      return () => {
        listener = undefined;
      };
    }),
    start: vi.fn(async () => {
      emit({ status: 'sharing', participantConnections: 0 });
      return { ok: true as const };
    }),
    replaceLink: vi.fn(async () => {
      emit({ status: 'ended' });
      return { ok: true as const };
    }),
    stop: vi.fn(async () => {
      emit({ status: 'ended' });
    }),
    dispose: vi.fn(async () => {}),
    invalidateSource: vi.fn(() => emit({ status: 'blocked', reason: 'runtime-unavailable' })),
    handleParticipantMessage: vi.fn(() => false),
    getInvite: vi.fn(() => (state.status === 'sharing' ? AUDIENCE_INVITE : null)),
  };
  return { session, emit };
}

const CREATED = '2026-08-29T00:00:00.000Z';
const ORIGIN = 'https://cynar.io';
const RUN_ID = '11111111-1111-4111-8111-111111111111';
const NEW_RUN_ID = '22222222-2222-4222-8222-222222222222';
const SESSION_NONCE = '33333333-3333-4333-8333-333333333333';
const FRESH_SESSION_NONCE = '66666666-6666-4666-8666-666666666666';
const TICKET_ID = '44444444-4444-4444-8444-444444444444';
const binding: PresentationRunBinding = {
  scenarioId: 'harborlight-mutual-exercise',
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

class FakeParticipantWindow implements ParticipantWindowLike, PresenterParticipantWindow {
  closed = false;
  location = { href: '' };
  readonly focus = vi.fn();
  readonly sent: unknown[] = [];
  postMessage(message: unknown): void {
    this.sent.push(message);
  }
}

class FakeLifecycle {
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

class FakeController implements PresenterWindowController {
  readonly start = vi.fn(() => true);
  readonly stop = vi.fn();
  readonly choose = vi.fn(() => true);
  readonly continue = vi.fn(() => true);
  readonly back = vi.fn(() => true);
  readonly slidesNavigate = vi.fn(() => true);
  readonly slidesExit = vi.fn(() => true);
  state: PresenterWindowControllerState = {
    connection: 'connecting',
    presenterInstanceId: '55555555-5555-4555-8555-555555555555',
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
  projection: PlayerConfirmedProjection | null = null;

  constructor(readonly options: PresenterWindowControllerOptions) {
    const restored = readPresenterWindowCheckpoint(
      options.binding,
      options.checkpointStorage ?? null
    );
    if (restored.status === 'ok') {
      this.state = {
        ...this.state,
        presenterInstanceId: restored.checkpoint.presenterInstanceId,
        lastIssuedCommandId: restored.checkpoint.lastIssuedCommandId,
        confirmedCommandId: restored.checkpoint.confirmedCommandId,
        facilitatedRevision: restored.checkpoint.facilitatedRevision,
        modeStateRevision: restored.checkpoint.modeStateRevision,
        pendingCommandId: restored.checkpoint.pendingCommandId,
      };
    }
  }

  setState(overrides: Partial<PresenterWindowControllerState>): void {
    this.state = { ...this.state, ...overrides };
    this.options.onStateChange?.(this.state);
  }
  confirm(value: PlayerConfirmedProjection): void {
    this.projection = value;
    this.options.onProjectionChange?.(value);
  }
  getState(): PresenterWindowControllerState {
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
    startNodeId: 'decision',
    meta: { title: 'Harborlight Mutual response exercise', created: CREATED, modified: CREATED },
    settings: { undoModel: 'linear', allowReplay: true },
    nodes: [
      {
        id: 'decision',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Assess the disruption',
          content: 'Participant-visible briefing.',
          sceneMode: 'decision',
          presenterNotes: '**Private note:** verify the response owner.',
          perspectiveContext: 'Operations sees an incomplete service picture.',
          aiGuidance: 'PRIVATE-AI-GUIDANCE-MUST-NOT-RENDER',
          outputs: [{ id: 'advance', type: 'button', label: 'Escalate response' }],
        },
      },
      {
        id: 'response',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'Response underway', content: 'Response coordinated.', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'decision', target: 'response', sourceHandle: 'advance' }],
  };
}

function slidesScenario(): Scenario {
  return {
    ...scenario(),
    startNodeId: 'slides',
    variables: [{ id: 'status', label: 'Status', type: 'string', initial: 'RUNTIME READY' }],
    nodes: [
      {
        id: 'slides',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Brief the room',
          content:
            '# Opening\n\n{{ status }}\n\n![Authored diagram](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)\n\n--\n\n## Vertical detail\n\n{{ status }}\n\n![Authored diagram](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=)\n\n---\n\n# Response\n\n---\n\n# Final',
          sceneMode: 'slides',
          presenterNotes: 'Whole-Scene presenter note.',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish briefing' }],
        },
      },
      {
        id: 'response',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'Response underway', content: 'Response coordinated.', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'slides', target: 'response', sourceHandle: 'finish' }],
  };
}

function events(incomplete = false): PresentationEventLog {
  return {
    format: PRESENTATION_EVENT_LOG_FORMAT,
    v: PRESENTATION_EVENT_LOG_VERSION,
    binding,
    run: { id: RUN_ID, revision: 2, createdAt: CREATED, updatedAt: CREATED },
    events: [
      {
        type: 'scene.entered',
        seq: 1,
        eventId: 'event-scene',
        occurrence: 1,
        occurrenceId: 'occurrence-scene',
        occurrenceKey: `sha256-${'b'.repeat(64)}`,
        occurredAt: CREATED,
        data: { sceneId: 'decision', sceneMode: 'decision' },
      },
      {
        type: 'decision.shown',
        seq: 2,
        eventId: 'event-decision',
        occurrence: 1,
        occurrenceId: 'occurrence-decision',
        occurrenceKey: `sha256-${'c'.repeat(64)}`,
        occurredAt: CREATED,
        data: {
          sceneId: 'decision',
          sceneMode: 'decision',
          outputs: [
            {
              outputId: 'advance',
              control: 'choice',
              enabled: true,
              surface: 'standard-affordances',
              placement: 'after-content',
            },
          ],
        },
      },
    ],
    incomplete: incomplete ? { reason: 'event-cap', at: CREATED, markerPersisted: true } : null,
  };
}

function slideEvents(
  positions: Array<{ horizontal: number; vertical: number }> = [{ horizontal: 0, vertical: 1 }]
): PresentationEventLog {
  const events: PresentationEventLog['events'] = [
    {
      type: 'scene.entered',
      seq: 1,
      eventId: 'event-slide-scene',
      occurrence: 1,
      occurrenceId: 'occurrence-slide',
      occurrenceKey: `sha256-${'d'.repeat(64)}`,
      occurredAt: CREATED,
      data: { sceneId: 'slides', sceneMode: 'slides' },
    },
    ...positions.map<PresentationEventLog['events'][number]>((position, index) => ({
      type: 'slide.shown' as const,
      seq: index + 2,
      eventId: `event-slide-position-${index + 1}`,
      occurrence: 1,
      occurrenceId: 'occurrence-slide',
      occurrenceKey: `sha256-${'d'.repeat(64)}`,
      occurredAt: CREATED,
      data: { sceneId: 'slides', sceneMode: 'slides' as const, position },
    })),
  ];
  return {
    format: PRESENTATION_EVENT_LOG_FORMAT,
    v: PRESENTATION_EVENT_LOG_VERSION,
    binding,
    run: { id: RUN_ID, revision: events.length, createdAt: CREATED, updatedAt: CREATED },
    events,
    incomplete: null,
  };
}

function usable(
  runId = RUN_ID,
  incomplete = false
): Extract<UsablePresentationRunResult, { status: 'usable' }> {
  return {
    status: 'usable',
    binding,
    pointer: {
      format: PRESENTATION_CURRENT_FORMAT,
      v: PRESENTATION_CURRENT_VERSION,
      binding,
      runId,
      selectedAt: CREATED,
    },
    eventLog: { ...events(incomplete), run: { ...events(incomplete).run, id: runId } },
    facilitatedPlay: {
      format: FACILITATED_PLAY_FORMAT,
      v: FACILITATED_PLAY_VERSION,
      binding,
      runId,
      revision: 0,
      updatedAt: CREATED,
      playLog: null,
    },
    timer: {
      format: PRESENTATION_TIMER_FORMAT,
      v: PRESENTATION_TIMER_VERSION,
      scenarioId: binding.scenarioId,
      runId,
      revision: 0,
      accumulatedMs: 0,
      runningSince: null,
      updatedAt: CREATED,
    },
    modeState: {
      format: PRESENTATION_MODE_STATE_FORMAT,
      v: PRESENTATION_MODE_STATE_VERSION,
      binding,
      runId,
      revision: 0,
      updatedAt: CREATED,
      state: null,
    },
    completed: false,
  };
}

function projection(overrides: Partial<PlayerConfirmedProjection> = {}): PlayerConfirmedProjection {
  return {
    facilitatedRevision: 1,
    modeStateRevision: 0,
    confirmedCommandId: 0,
    sceneId: 'decision',
    sceneMode: 'decision',
    renderedTitle: 'Assess the disruption',
    renderedBodyHtml: '<p>Last confirmed participant surface.</p>',
    specializedMode: null,
    modeAdapter: null,
    completion: { percent: 35, complete: false },
    affordances: [{ id: 'advance', kind: 'choice', label: 'Escalate response', enabled: true }],
    choices: [{ outputId: 'advance', label: 'Escalate response', enabled: true }],
    canContinue: true,
    canBack: true,
    presentationEvents: { revision: 2, count: 2, incomplete: false },
    persistence: { status: 'durable', reason: null },
    ...overrides,
  };
}

function ticket(runId = RUN_ID, sessionNonce = SESSION_NONCE): PresenterLaunchTicketV1 {
  return {
    format: PRESENTER_LAUNCH_TICKET_FORMAT,
    v: 1,
    scenarioId: binding.scenarioId,
    runId,
    binding,
    sessionNonce,
    expectedOrigin: ORIGIN,
    createdAt: CREATED,
    expiresAt: '2026-08-29T00:01:00.000Z',
  };
}

function timer() {
  let state: PresentationTimerControllerState = {
    status: 'durable',
    reason: null,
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
  };
  const controller: PresentationTimerController = {
    snapshot: () => structuredClone(state),
    elapsedMs: () => state.timer.accumulatedMs,
    start: vi.fn((at = CREATED) => {
      state = {
        ...state,
        timer: {
          ...state.timer,
          revision: state.timer.revision + 1,
          runningSince: at,
          updatedAt: at,
        },
      };
      return true;
    }),
    pause: vi.fn((at = CREATED) => {
      state = {
        ...state,
        timer: {
          ...state.timer,
          revision: state.timer.revision + 1,
          runningSince: null,
          updatedAt: at,
        },
      };
      return true;
    }),
    reset: vi.fn((at = CREATED) => {
      state = {
        ...state,
        timer: {
          ...state.timer,
          revision: state.timer.revision + 1,
          accumulatedMs: 0,
          runningSince: null,
          updatedAt: at,
        },
      };
      return true;
    }),
    checkpoint: vi.fn(() => true),
    unload: vi.fn(() => true),
  };
  return controller;
}

function environment() {
  const lifecycle = new FakeLifecycle();
  const local = new MemoryStorage();
  local.setItem(
    presentationCurrentRunStorageKey(binding.scenarioId),
    serializePresentationCurrentRun(usable().pointer)
  );
  let intervalHandler: (() => void) | null = null;
  const clearInterval = vi.fn(() => {
    intervalHandler = null;
  });
  return {
    value: {
      search: `?id=${encodeURIComponent(binding.scenarioId)}`,
      origin: ORIGIN,
      messageTarget: {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
      lifecycleTarget: lifecycle,
      visibilityTarget: lifecycle,
      localStorage: local,
      sessionStorage: new MemoryStorage(),
      setInterval: vi.fn((handler: () => void) => {
        intervalHandler = handler;
        return 1;
      }),
      clearInterval,
      now: vi.fn(() => CREATED),
    },
    lifecycle,
    clearInterval,
    tick: () => intervalHandler?.(),
  };
}

function services(options: { run?: UsablePresentationRunResult; scenario?: Scenario } = {}) {
  const audience = audienceHost();
  const participant = new FakeParticipantWindow();
  let controller: FakeController | null = null;
  const timerController = timer();
  const resolved = options.run ?? usable();
  let issuedTicketCount = 0;
  const service = {
    parseLaunch: vi.fn<(search: string) => ParsedPresenterLaunch>(() => ({
      scenarioId: binding.scenarioId,
    })),
    loadScenario: vi.fn<(scenarioId: string) => Scenario | null>(
      () => options.scenario ?? scenario()
    ),
    bindingForScenario: vi.fn(async () => binding),
    resolveRun: vi.fn(async () => resolved),
    createRun: vi.fn(async () => {
      const run = usable(NEW_RUN_ID);
      return {
        status: 'created' as const,
        binding,
        pointer: run.pointer,
        eventLog: run.eventLog,
        facilitatedPlay: run.facilitatedPlay,
        timer: run.timer,
      };
    }),
    issueTicket: vi.fn(
      (
        input: {
          runId: string;
          sessionNonce?: string;
        },
        _storage: PresenterStorageLike | null
      ) => {
        issuedTicketCount += 1;
        const ticketId = `${TICKET_ID}-${issuedTicketCount}`;
        return {
          status: 'issued' as const,
          ticketId,
          url: `/presenter/participant?launch=1&ticket=${ticketId}`,
          ticket: ticket(input.runId, input.sessionNonce ?? FRESH_SESSION_NONCE),
        };
      }
    ),
    bindReload: vi.fn(bindPresenterReloadSession),
    readReload: vi.fn(readPresenterReloadSession),
    reserveWindow: vi.fn<() => ParticipantWindowReservation>(() => ({
      status: 'reserved',
      window: participant,
    })),
    focusWindow: vi.fn(() => true),
    navigateWindow: vi.fn((reserved: ReservedParticipantWindow, destination: string) => {
      reserved.window.location.href = destination;
      return true;
    }),
    manualFallback: vi.fn((destination: string) => ({
      href: destination,
      target: 'cynario-participant' as const,
    })),
    clearControllerCheckpoint: vi.fn(clearPresenterWindowCheckpoint),
    createAudienceSession: vi.fn(
      (_options: { getContext: () => AudienceHostContext | null }) => audience.session
    ),
    createController: vi.fn((controllerOptions: PresenterWindowControllerOptions) => {
      controller = new FakeController(controllerOptions);
      return controller;
    }),
    openTimer: vi.fn<
      () => { status: 'ok'; controller: PresentationTimerController } | { status: 'unavailable' }
    >(() => ({ status: 'ok', controller: timerController })),
    readEvents: vi.fn<() => PresentationRunReadResult>(() => ({
      status: 'ok',
      log: events(),
    })),
  };
  return {
    service,
    audience,
    participant,
    timerController,
    get controller() {
      return controller;
    },
  };
}

function render(
  environmentValue: ReturnType<typeof environment>['value'],
  service: Record<string, unknown>
) {
  const target = document.createElement('div');
  document.body.append(target);
  const component = mount(PresenterShell as never, {
    target,
    props: { environment: environmentValue, services: service },
  });
  mounted.push({ component, target });
  return target;
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const match = [...target.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!(match instanceof HTMLButtonElement)) throw new Error(`Missing button: ${label}`);
  return match;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
});

describe('PresenterShell entry and launch lifecycle', () => {
  it('gives the Scenario Home navigation control a 44px minimum tap area', async () => {
    const setup = services({ run: { status: 'none', binding } });
    const target = render(environment().value, setup.service);
    await settle();
    const home = [...target.querySelectorAll('a')].find(
      (link) => link.textContent?.trim() === 'Scenario Home'
    )!;
    expect(home.classList.contains('inline-flex')).toBe(true);
    expect(home.classList.contains('min-h-11')).toBe(true);
    expect(home.classList.contains('min-w-11')).toBe(true);
  });

  it('fails closed on invalid entry and honestly exposes no-run and preserved unusable states', async () => {
    const invalid = services();
    invalid.service.parseLaunch.mockReturnValue({ scenarioId: null });
    const invalidTarget = render(environment().value, invalid.service);
    await settle();
    expect(invalidTarget.textContent).toContain('presenter link is invalid');
    expect(invalid.service.reserveWindow).not.toHaveBeenCalled();

    const missing = services();
    missing.service.loadScenario.mockReturnValue(null);
    const missingTarget = render(environment().value, missing.service);
    await settle();
    expect(missingTarget.textContent).toContain('Scenario is missing or unavailable');

    const noRun = services({ run: { status: 'none', binding } });
    const noRunTarget = render(environment().value, noRun.service);
    await settle();
    expect(noRunTarget.textContent).toContain('Start presentation and open participant');
    expect(noRunTarget.textContent).toContain('No facilitated presentation has been started');
    expect(noRunTarget.textContent).toContain(
      'Start or reopen the presentation to activate the timer'
    );
    expect(
      [...noRunTarget.querySelectorAll('button')].some(
        (candidate) => candidate.textContent?.trim() === 'Start'
      )
    ).toBe(false);

    const unavailable = services({
      run: { status: 'unavailable', binding, reason: 'event-index-refused-version', runId: RUN_ID },
    });
    const unavailableTarget = render(environment().value, unavailable.service);
    await settle();
    expect(unavailableTarget.textContent).toContain('event index refused version');
    expect(unavailableTarget.textContent).toContain('Preserved data was not changed');
    expect(unavailableTarget.textContent).toContain('Start presentation and open participant');
  });

  it('treats ai=1 only as an inert Presenter-panel hint', async () => {
    const setup = services({ run: { status: 'none', binding } });
    setup.service.parseLaunch.mockReturnValue({
      scenarioId: binding.scenarioId,
      openAiFacilitation: true,
    });
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    expect(target.querySelector('[data-ai-facilitation-panel]')).not.toBeNull();
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    const request = target.querySelector<HTMLTextAreaElement>('#facilitation-request')!;
    expect(request.disabled).toBe(true);
    expect(request.getAttribute('aria-describedby')).toBe('facilitation-readiness-reason');
    expect(target.querySelector('#facilitation-readiness-reason')?.textContent).toContain(
      'No live presentation or participant is open'
    );
    button(target, 'Prepare without a participant').click();
    await settle();
    expect(target.querySelector('[data-facilitator-scenario-context]')).not.toBeNull();
    expect(target.querySelector('[data-scenario-context-disclosure]')).toBeNull();
    expect(target.querySelectorAll('[aria-modal="true"]')).toHaveLength(1);
    target.querySelector<HTMLButtonElement>('[aria-label="Close facilitator context"]')!.click();
    await settle();
    button(target, 'Review participant controls').click();
    await settle();
    expect(target.querySelector('[data-ai-facilitation-panel]')).toBeNull();
    expect(setup.service.reserveWindow).not.toHaveBeenCalled();
    expect(setup.service.createRun).not.toHaveBeenCalled();
    expect(
      shellEnvironment.value.localStorage.getItem(
        facilitationAiLineageStorageKey(binding.scenarioId, RUN_ID)
      )
    ).toBeNull();
  });

  it('reserves and focuses synchronously before reopen work, then wires ticket, window, and controller', async () => {
    const setup = services();
    const order: string[] = [];
    setup.service.reserveWindow.mockImplementation(() => {
      order.push('reserve');
      return { status: 'reserved', window: setup.participant };
    });
    setup.service.focusWindow.mockImplementation(() => {
      order.push('focus');
      return true;
    });
    setup.service.resolveRun.mockImplementation(async () => {
      order.push('resolve');
      return usable();
    });
    const shellEnvironment = environment();
    expect(
      bindPresenterReloadSession(ticket(), shellEnvironment.value.sessionStorage, CREATED)
    ).toBe(true);
    expect(
      savePresenterWindowCheckpoint(
        {
          format: PRESENTER_WINDOW_CHECKPOINT_FORMAT,
          v: PRESENTER_WINDOW_CHECKPOINT_VERSION,
          scenarioId: binding.scenarioId,
          runId: RUN_ID,
          sessionNonce: SESSION_NONCE,
          presenterInstanceId: '77777777-7777-4777-8777-777777777777',
          lastIssuedCommandId: 3,
          confirmedCommandId: 3,
          facilitatedRevision: 5,
          modeStateRevision: 0,
          pendingCommandId: null,
          updatedAt: CREATED,
        },
        shellEnvironment.value.sessionStorage
      )
    ).toBe(true);
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    order.length = 0;

    button(target, 'Reopen presentation and open participant').click();
    expect(order.slice(0, 3)).toEqual(['reserve', 'focus', 'resolve']);
    await settle();
    await settle();

    expect(setup.service.issueTicket).toHaveBeenCalledWith(
      {
        scenarioId: binding.scenarioId,
        runId: RUN_ID,
        binding,
        expectedOrigin: ORIGIN,
        sessionNonce: SESSION_NONCE,
      },
      shellEnvironment.value.localStorage
    );
    expect(setup.service.bindReload).toHaveBeenCalledWith(
      expect.objectContaining({ runId: RUN_ID, sessionNonce: SESSION_NONCE }),
      shellEnvironment.value.sessionStorage,
      CREATED
    );
    expect(setup.service.navigateWindow).toHaveBeenCalledTimes(1);
    const controllerOptions = setup.service.createController.mock.calls[0][0];
    expect(controllerOptions.binding).toEqual({
      scenarioId: binding.scenarioId,
      runId: RUN_ID,
      sessionNonce: SESSION_NONCE,
    });
    expect(controllerOptions.expectedOrigin).toBe(ORIGIN);
    expect(controllerOptions.participantWindow).toBe(setup.participant);
    expect(controllerOptions.messageTarget).toBe(shellEnvironment.value.messageTarget);
    expect(controllerOptions.checkpointStorage).toBe(shellEnvironment.value.sessionStorage);
    expect(setup.service.clearControllerCheckpoint).not.toHaveBeenCalled();
    expect(setup.controller!.getState()).toEqual(
      expect.objectContaining({
        lastIssuedCommandId: 3,
        confirmedCommandId: 3,
        facilitatedRevision: 5,
        pendingCommandId: null,
      })
    );
    expect(setup.controller!.start).toHaveBeenCalledTimes(1);
    expect(setup.participant.location.href).toContain('/presenter/participant?launch=1');
  });

  it('clears a binding-mismatched checkpoint before creating a fresh reopen session', async () => {
    const setup = services();
    const shellEnvironment = environment();
    expect(
      savePresenterWindowCheckpoint(
        {
          format: PRESENTER_WINDOW_CHECKPOINT_FORMAT,
          v: PRESENTER_WINDOW_CHECKPOINT_VERSION,
          scenarioId: binding.scenarioId,
          runId: RUN_ID,
          sessionNonce: SESSION_NONCE,
          presenterInstanceId: '77777777-7777-4777-8777-777777777777',
          lastIssuedCommandId: 4,
          confirmedCommandId: 4,
          facilitatedRevision: 4,
          modeStateRevision: 0,
          pendingCommandId: null,
          updatedAt: CREATED,
        },
        shellEnvironment.value.sessionStorage
      )
    ).toBe(true);
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();

    const issueInput = setup.service.issueTicket.mock.calls[0][0];
    expect(issueInput).not.toHaveProperty('sessionNonce');
    expect(setup.controller!.options.binding.sessionNonce).toBe(FRESH_SESSION_NONCE);
    expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
    expect(setup.service.clearControllerCheckpoint.mock.invocationCallOrder[0]).toBeLessThan(
      setup.service.createController.mock.invocationCallOrder[0]
    );
    expect(
      readPresenterWindowCheckpoint(
        {
          scenarioId: binding.scenarioId,
          runId: RUN_ID,
          sessionNonce: FRESH_SESSION_NONCE,
        },
        shellEnvironment.value.sessionStorage
      ).status
    ).toBe('none');
  });

  it.each(['closed', 'navigated-away'] as const)(
    'starts a fresh protocol session after terminal %s while retaining the durable run surface',
    async (terminalConnection) => {
      const started = vi.spyOn(milestones, 'sessionStarted');
      const setup = services();
      const replacementParticipant = new FakeParticipantWindow();
      setup.service.reserveWindow
        .mockReturnValueOnce({ status: 'reserved', window: setup.participant })
        .mockReturnValueOnce({ status: 'reserved', window: replacementParticipant });
      const shellEnvironment = environment();
      expect(
        bindPresenterReloadSession(ticket(), shellEnvironment.value.sessionStorage, CREATED)
      ).toBe(true);
      const target = render(shellEnvironment.value, setup.service);
      await settle();

      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      const previousController = setup.controller!;
      previousController.setState({
        connection: 'connected',
        lastIssuedCommandId: 1,
        confirmedCommandId: 1,
        facilitatedRevision: 7,
        pendingCommandId: null,
        fullSnapshotReceived: true,
      });
      previousController.confirm(
        projection({
          confirmedCommandId: 1,
          facilitatedRevision: 7,
          renderedTitle: 'Confirmed command one surface',
        })
      );
      await settle();
      expect(target.textContent).toContain('Last confirmed participant surface.');
      expect(target.textContent).toContain('Scene shown: Assess the disruption');

      previousController.setState({ connection: terminalConnection });
      await settle();
      button(target, 'Reopen participant').click();
      flushSync();
      expect(target.textContent).toContain('Last confirmed participant surface.');
      await settle();
      await settle();

      const freshIssue = setup.service.issueTicket.mock.calls[1][0];
      expect(freshIssue).toEqual({
        scenarioId: binding.scenarioId,
        runId: RUN_ID,
        binding,
        expectedOrigin: ORIGIN,
      });
      expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
      expect(setup.service.clearControllerCheckpoint.mock.invocationCallOrder[0]).toBeLessThan(
        setup.service.createController.mock.invocationCallOrder[1]
      );
      expect(setup.service.bindReload).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scenarioId: binding.scenarioId,
          runId: RUN_ID,
          binding,
          sessionNonce: FRESH_SESSION_NONCE,
        }),
        shellEnvironment.value.sessionStorage,
        CREATED
      );

      const replacementController = setup.controller!;
      expect(replacementController).not.toBe(previousController);
      expect(replacementController.options.binding).toEqual({
        scenarioId: binding.scenarioId,
        runId: RUN_ID,
        sessionNonce: FRESH_SESSION_NONCE,
      });
      expect(replacementController.options.participantWindow).toBe(replacementParticipant);
      expect(replacementController.getState()).toEqual(
        expect.objectContaining({
          lastIssuedCommandId: 0,
          confirmedCommandId: 0,
          facilitatedRevision: 0,
          pendingCommandId: null,
        })
      );
      expect(previousController.stop).toHaveBeenCalledTimes(1);
      expect(setup.service.createRun).not.toHaveBeenCalled();

      replacementController.setState({
        connection: 'connected',
        lastIssuedCommandId: 0,
        confirmedCommandId: 0,
        facilitatedRevision: 7,
        pendingCommandId: null,
        fullSnapshotReceived: true,
      });
      replacementController.confirm(
        projection({
          confirmedCommandId: 0,
          facilitatedRevision: 7,
          renderedTitle: 'Confirmed command one surface',
        })
      );
      await settle();

      expect(started.mock.calls).toEqual([['presenter']]);
      expect(target.textContent).toContain('Participant: connected');
      expect(target.textContent).toContain('Last confirmed participant surface.');
      expect(target.textContent).toContain('Scene shown: Assess the disruption');
      expect(button(target, 'Escalate response').disabled).toBe(false);
    }
  );

  it.each([false, true])(
    'offers explicit same-run protocol-error recovery with retained child closed=%s',
    async (childClosed) => {
      const setup = services();
      const replacementParticipant = new FakeParticipantWindow();
      setup.service.reserveWindow
        .mockReturnValueOnce({ status: 'reserved', window: setup.participant })
        .mockReturnValueOnce({ status: 'reserved', window: replacementParticipant });
      const shellEnvironment = environment();
      expect(
        bindPresenterReloadSession(ticket(), shellEnvironment.value.sessionStorage, CREATED)
      ).toBe(true);
      const pointerKey = presentationCurrentRunStorageKey(binding.scenarioId);
      const savedPointer = shellEnvironment.value.localStorage.getItem(pointerKey);
      const target = render(shellEnvironment.value, setup.service);
      await settle();
      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      const previousController = setup.controller!;
      previousController.setState({
        connection: 'connected',
        fullSnapshotReceived: true,
        lastIssuedCommandId: 1,
        confirmedCommandId: 1,
        facilitatedRevision: 7,
      });
      const confirmed = projection({ confirmedCommandId: 1, facilitatedRevision: 7 });
      previousController.confirm(confirmed);
      await settle();
      const audienceContext = setup.service.createAudienceSession.mock.calls[0][0].getContext;
      expect(audienceContext()).not.toBeNull();

      setup.participant.closed = childClosed;
      previousController.setState({
        connection: 'protocol-error',
        fullSnapshotReceived: false,
        lastIssuedCommandId: 2,
        pendingCommandId: 2,
      });
      await settle();
      expect(button(target, 'Reopen participant').disabled).toBe(false);
      expect(
        [...target.querySelectorAll('button')].some(
          (item) => item.textContent?.trim() === 'Focus participant'
        )
      ).toBe(false);
      expect(button(target, 'Escalate response').disabled).toBe(true);
      expect(audienceContext()).toBeNull();
      expect(setup.service.reserveWindow).toHaveBeenCalledTimes(1);
      expect(setup.service.issueTicket).toHaveBeenCalledTimes(1);
      expect(setup.service.createController).toHaveBeenCalledTimes(1);
      expect(setup.audience.session.start).not.toHaveBeenCalled();

      button(target, 'Reopen participant').click();
      flushSync();
      expect(target.textContent).toContain('Last confirmed participant surface.');
      expect(audienceContext()).toBeNull();
      await settle();
      await settle();
      expect(setup.service.reserveWindow).toHaveBeenCalledTimes(2);
      expect(setup.service.resolveRun).toHaveBeenCalledTimes(3);
      expect(setup.service.issueTicket.mock.calls[1][0]).toEqual({
        scenarioId: binding.scenarioId,
        runId: RUN_ID,
        binding,
        expectedOrigin: ORIGIN,
      });
      expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
      expect(setup.service.clearControllerCheckpoint.mock.invocationCallOrder[0]).toBeLessThan(
        setup.service.createController.mock.invocationCallOrder[1]
      );
      expect(setup.service.navigateWindow).toHaveBeenCalledTimes(2);
      expect(setup.service.createRun).not.toHaveBeenCalled();
      expect(setup.timerController.reset).not.toHaveBeenCalled();
      expect(shellEnvironment.value.localStorage.getItem(pointerKey)).toBe(savedPointer);
      expect(previousController.stop).toHaveBeenCalledTimes(1);

      const replacement = setup.controller!;
      expect(replacement).not.toBe(previousController);
      expect(replacement.options.participantWindow).toBe(replacementParticipant);
      expect(replacement.options.binding).toEqual({
        scenarioId: binding.scenarioId,
        runId: RUN_ID,
        sessionNonce: FRESH_SESSION_NONCE,
      });
      expect(replacement.options.binding.sessionNonce).not.toBe(
        previousController.options.binding.sessionNonce
      );
      expect(replacement.getState()).toMatchObject({
        connection: 'connecting',
        confirmedCommandId: 0,
        lastIssuedCommandId: 0,
        pendingCommandId: null,
        fullSnapshotReceived: false,
      });
      expect(button(target, 'Escalate response').disabled).toBe(true);
      expect(audienceContext()).toBeNull();
      previousController.confirm(
        projection({ renderedBodyHtml: '<p>Stale unconfirmed recovery callback.</p>' })
      );
      await settle();
      expect(target.textContent).not.toContain('Stale unconfirmed recovery callback.');

      replacement.setState({ connection: 'connected', fullSnapshotReceived: false });
      replacement.confirm({ ...confirmed, confirmedCommandId: 0 });
      await settle();
      expect(button(target, 'Escalate response').disabled).toBe(true);
      expect(audienceContext()).toBeNull();
      replacement.setState({ fullSnapshotReceived: true, facilitatedRevision: 7 });
      await settle();
      expect(target.textContent).toContain('Participant: connected');
      expect(target.textContent).toContain('Last confirmed participant surface.');
      expect(target.textContent).toContain('Scene shown: Assess the disruption');
      expect(button(target, 'Escalate response').disabled).toBe(false);
      expect(audienceContext()).toMatchObject({
        runId: RUN_ID,
        nonce: FRESH_SESSION_NONCE,
        participantWindow: replacementParticipant,
      });
      expect(setup.audience.session.start).not.toHaveBeenCalled();
      expect(setup.audience.session.replaceLink).not.toHaveBeenCalled();
      expect(setup.service.createRun).not.toHaveBeenCalled();
      expect(setup.timerController.reset).not.toHaveBeenCalled();
      expect(shellEnvironment.value.localStorage.getItem(pointerKey)).toBe(savedPointer);
    }
  );

  it.each([
    'missing-run',
    'changed-run',
    'missing-pointer',
    'changed-pointer',
    'changed-binding',
  ] as const)('refuses protocol-error reopen when persisted ownership is %s', async (loss) => {
    const setup = services();
    const replacementParticipant = new FakeParticipantWindow();
    setup.service.reserveWindow
      .mockReturnValueOnce({ status: 'reserved', window: setup.participant })
      .mockReturnValueOnce({ status: 'reserved', window: replacementParticipant });
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({ connection: 'protocol-error', fullSnapshotReceived: false });
    await settle();
    const pointerKey = presentationCurrentRunStorageKey(binding.scenarioId);
    if (loss === 'missing-run')
      setup.service.resolveRun.mockResolvedValue({ status: 'none', binding });
    else if (loss === 'changed-run') setup.service.resolveRun.mockResolvedValue(usable(NEW_RUN_ID));
    else if (loss === 'missing-pointer') shellEnvironment.value.localStorage.removeItem(pointerKey);
    else if (loss === 'changed-pointer')
      shellEnvironment.value.localStorage.setItem(
        pointerKey,
        serializePresentationCurrentRun(usable(NEW_RUN_ID).pointer)
      );
    else
      shellEnvironment.value.localStorage.setItem(
        pointerKey,
        serializePresentationCurrentRun({
          ...usable().pointer,
          binding: { ...binding, contentFingerprint: `sha256-${'b'.repeat(64)}` },
        })
      );
    const persistedPointer = shellEnvironment.value.localStorage.getItem(pointerKey);
    button(target, 'Reopen participant').click();
    await settle();
    await settle();
    expect(setup.service.reserveWindow).toHaveBeenCalledTimes(2);
    expect(setup.service.resolveRun).toHaveBeenCalledTimes(3);
    expect(setup.service.issueTicket).toHaveBeenCalledTimes(1);
    expect(setup.service.bindReload).toHaveBeenCalledTimes(1);
    expect(setup.service.navigateWindow).toHaveBeenCalledTimes(1);
    expect(setup.service.createController).toHaveBeenCalledTimes(1);
    expect(replacementParticipant.location.href).toBe('');
    expect(setup.service.createRun).not.toHaveBeenCalled();
    expect(setup.timerController.reset).not.toHaveBeenCalled();
    expect(setup.audience.session.start).not.toHaveBeenCalled();
    expect(setup.audience.session.replaceLink).not.toHaveBeenCalled();
    expect(setup.service.createAudienceSession.mock.calls[0][0].getContext()).toBeNull();
    expect(shellEnvironment.value.localStorage.getItem(pointerKey)).toBe(persistedPointer);
    if (loss === 'missing-run' || loss === 'changed-run') {
      expect(target.textContent).toContain('presentation run changed before it could be reopened');
    } else {
      expect(target.querySelector('[data-presenter-invalidated]')).not.toBeNull();
    }
  });

  it('fails closed before replacement navigation or controller creation when terminal reopen checkpoint clearing fails', async () => {
    const setup = services();
    const replacementParticipant = new FakeParticipantWindow();
    setup.service.reserveWindow
      .mockReturnValueOnce({ status: 'reserved', window: setup.participant })
      .mockReturnValueOnce({ status: 'reserved', window: replacementParticipant });
    const shellEnvironment = environment();
    expect(
      bindPresenterReloadSession(ticket(), shellEnvironment.value.sessionStorage, CREATED)
    ).toBe(true);
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    const previousController = setup.controller!;
    previousController.setState({
      connection: 'connected',
      lastIssuedCommandId: 1,
      confirmedCommandId: 1,
      facilitatedRevision: 7,
      pendingCommandId: null,
      fullSnapshotReceived: true,
    });
    previousController.confirm(projection({ confirmedCommandId: 1, facilitatedRevision: 7 }));
    previousController.setState({ connection: 'closed' });
    setup.service.clearControllerCheckpoint.mockReturnValue(false);
    await settle();

    button(target, 'Reopen participant').click();
    await settle();
    await settle();

    expect(setup.service.issueTicket.mock.calls[1][0]).not.toHaveProperty('sessionNonce');
    expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
    expect(setup.service.bindReload).toHaveBeenCalledTimes(1);
    expect(setup.service.navigateWindow).toHaveBeenCalledTimes(1);
    expect(setup.service.createController).toHaveBeenCalledTimes(1);
    expect(replacementParticipant.location.href).toBe('');
    expect(target.textContent).toContain(
      'presenter command session could not be initialized safely'
    );
  });

  it('locks a stale Presenter reload during bootstrap instead of starting a new run', async () => {
    const setup = services({ run: { status: 'none', binding } });
    const shellEnvironment = environment();
    expect(
      bindPresenterReloadSession(ticket(), shellEnvironment.value.sessionStorage, CREATED)
    ).toBe(true);
    shellEnvironment.value.localStorage!.removeItem(
      presentationCurrentRunStorageKey(binding.scenarioId)
    );

    const target = render(shellEnvironment.value, setup.service);
    await settle();

    expect(target.querySelector('[data-presenter-invalidated]')).not.toBeNull();
    expect(target.textContent).not.toContain('Start presentation and open participant');
    expect(readPresenterReloadSession(shellEnvironment.value.sessionStorage).status).toBe('none');
  });

  it.each(['storage', 'focus', 'pageshow', 'visibilitychange'] as const)(
    'invalidates the exact run on %s without checkpointing the timer or closing the window',
    async (trigger) => {
      const setup = services();
      const shellEnvironment = environment();
      const target = render(shellEnvironment.value, setup.service);
      await settle();

      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      const activeController = setup.controller!;
      const unloadCalls = vi.mocked(setup.timerController.unload).mock.calls.length;
      expect(readPresenterReloadSession(shellEnvironment.value.sessionStorage).status).toBe('ok');
      button(target, 'AI facilitation').click();
      flushSync();
      expect(target.querySelector('[data-ai-facilitation-panel]')).not.toBeNull();

      shellEnvironment.value.localStorage!.removeItem(
        presentationCurrentRunStorageKey(binding.scenarioId)
      );
      if (trigger === 'visibilitychange') {
        shellEnvironment.lifecycle.emit('visibilitychange');
      } else if (trigger === 'storage') {
        shellEnvironment.lifecycle.emit('storage', {
          key: presentationCurrentRunStorageKey(binding.scenarioId),
          storageArea: shellEnvironment.value.localStorage,
        });
      } else {
        shellEnvironment.lifecycle.emit(trigger);
      }
      await settle();

      expect(target.querySelector('[data-presenter-invalidated]')).not.toBeNull();
      expect(target.querySelector('[data-ai-facilitation-panel]')).toBeNull();
      expect(target.textContent).toContain('Presenter window remains open but is locked');
      expect(target.textContent).not.toContain('Participant controls');
      expect(activeController.stop).toHaveBeenCalledWith('closed');
      expect(vi.mocked(setup.timerController.unload)).toHaveBeenCalledTimes(unloadCalls);
      expect(readPresenterReloadSession(shellEnvironment.value.sessionStorage).status).toBe('none');
      expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(2);
      expect(setup.participant.closed).toBe(false);
    }
  );

  it('closes and invalidates AI facilitation when the persisted Scenario binding is replaced', async () => {
    const setup = services();
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    button(target, 'AI facilitation').click();
    flushSync();
    expect(target.querySelector('[data-ai-facilitation-panel]')).not.toBeNull();
    setup.service.bindingForScenario.mockResolvedValue({
      ...binding,
      scenarioModified: '2026-08-30T00:00:00.000Z',
      contentFingerprint: `sha256-${'f'.repeat(64)}`,
    });
    shellEnvironment.lifecycle.emit('storage', {
      key: `cynario_scenario_${binding.scenarioId}`,
      storageArea: shellEnvironment.value.localStorage,
    });
    await settle();
    await settle();

    expect(target.querySelector('[data-presenter-invalidated]')).not.toBeNull();
    expect(target.querySelector('[data-ai-facilitation-panel]')).toBeNull();
    expect(target.textContent).toContain('no longer current');
  });

  it('starts a new run only after inline confirmation and preserves prior history', async () => {
    const setup = services();
    const shellEnvironment = environment();
    setup.service.resolveRun
      .mockResolvedValueOnce(usable())
      .mockResolvedValueOnce(usable(NEW_RUN_ID));
    setup.service.createRun.mockImplementation(async () => {
      const run = usable(NEW_RUN_ID);
      shellEnvironment.value.localStorage!.setItem(
        presentationCurrentRunStorageKey(binding.scenarioId),
        serializePresentationCurrentRun(run.pointer)
      );
      return {
        status: 'created' as const,
        binding,
        pointer: run.pointer,
        eventLog: run.eventLog,
        facilitatedPlay: run.facilitatedPlay,
        timer: run.timer,
      };
    });
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    button(target, 'Start new presentation').click();
    await settle();
    expect(target.textContent).toContain('Existing presentation history will remain available');
    expect(setup.service.createRun).not.toHaveBeenCalled();
    button(target, 'Start new').click();
    await settle();
    await settle();

    expect(setup.service.reserveWindow).toHaveBeenCalledTimes(1);
    expect(setup.service.createRun).toHaveBeenCalledTimes(1);
    expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
    expect(setup.service.readEvents).not.toHaveBeenCalled();
  });

  it('disables old command and timer ownership throughout deferred start-new creation', async () => {
    const setup = services();
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    const oldController = setup.controller!;
    oldController.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    oldController.confirm(projection());
    await settle();

    setup.service.createRun.mockImplementation(() => new Promise(() => {}));

    button(target, 'Start new presentation').click();
    await settle();
    expect(button(target, 'Escalate response').disabled).toBe(true);
    expect(button(target, 'Start').disabled).toBe(true);
    button(target, 'Escalate response').click();
    button(target, 'Start').click();
    expect(oldController.choose).not.toHaveBeenCalled();
    expect(setup.timerController.start).not.toHaveBeenCalled();

    button(target, 'Start new').click();
    await settle();
    expect(oldController.stop).toHaveBeenCalledTimes(1);
    oldController.setState({ connection: 'connected', fullSnapshotReceived: true });
    oldController.confirm(projection({ renderedTitle: 'Stale old-run callback' }));
    await settle();
    expect(target.textContent).not.toContain('Stale old-run callback');
    expect(button(target, 'Escalate response').disabled).toBe(true);
    expect(target.textContent).toContain('Start or reopen the presentation to activate the timer');
    expect(
      [...target.querySelectorAll('button')].some(
        (candidate) => candidate.textContent?.trim() === 'Start'
      )
    ).toBe(false);
    button(target, 'Escalate response').click();
    expect(oldController.choose).not.toHaveBeenCalled();
    expect(setup.timerController.start).not.toHaveBeenCalled();
  });

  it('keeps popup recovery mounted with Retry and a named-target manual fallback', async () => {
    const setup = services();
    setup.service.reserveWindow
      .mockReturnValueOnce({ status: 'popup-blocked' })
      .mockReturnValueOnce({ status: 'reserved', window: setup.participant });
    const target = render(environment().value, setup.service);
    await settle();

    button(target, 'Reopen presentation and open participant').click();
    await settle();
    expect(target.textContent).toContain('participant window could not be opened');
    expect(button(target, 'Start').disabled).toBe(false);
    button(target, 'Start').click();
    await settle();
    expect(setup.timerController.start).toHaveBeenCalledTimes(1);
    const manual = [...target.querySelectorAll('a')].find((link) =>
      link.textContent?.includes('Open participant manually')
    );
    expect(manual?.getAttribute('target')).toBe('cynario-participant');
    const consumedDestination = manual?.getAttribute('href');
    expect(consumedDestination).toContain('/presenter/participant?launch=1');

    button(target, 'Retry').click();
    await settle();
    expect(setup.service.issueTicket).toHaveBeenCalledTimes(2);
    expect(setup.service.issueTicket.mock.calls[1][0].sessionNonce).toBe(FRESH_SESSION_NONCE);
    expect(setup.service.issueTicket.mock.invocationCallOrder[1]).toBeLessThan(
      setup.service.reserveWindow.mock.invocationCallOrder[1]
    );
    expect(setup.service.navigateWindow).toHaveBeenCalledTimes(1);
    expect(setup.service.navigateWindow.mock.calls[0][1]).not.toBe(consumedDestination);
    expect(setup.participant.location.href).not.toBe(consumedDestination);
    expect(setup.service.clearControllerCheckpoint).toHaveBeenCalledTimes(1);
    expect(setup.controller!.getState()).toEqual(
      expect.objectContaining({
        lastIssuedCommandId: 0,
        confirmedCommandId: 0,
        facilitatedRevision: 0,
      })
    );
    expect(setup.controller!.start).toHaveBeenCalledTimes(1);
  });
});

describe('PresenterShell audience sharing integration', () => {
  it('keeps real same-device controllers usable across audience-local messages without remote sharing', async () => {
    const { createPresenterWindowController } =
      await import('@/lib/presentation/presenterWindowController');
    const { createParticipantBrowserController } =
      await import('@/lib/presentation/participantSessionController');
    const { makeAudienceLocalMessage } = await import('@/lib/presentation/audience/bridge');
    const setup = services();
    const shellEnvironment = environment();
    type Listener = Parameters<
      PresenterWindowControllerOptions['messageTarget']['addEventListener']
    >[1];
    type Event = Parameters<Listener>[0];
    const listeners = new Set<Listener>();
    shellEnvironment.value.messageTarget.addEventListener.mockImplementation(
      (_type: 'message', listener: Listener) => {
        listeners.add(listener);
      }
    );
    shellEnvironment.value.messageTarget.removeEventListener.mockImplementation(
      (_type: 'message', listener: Listener) => {
        listeners.delete(listener);
      }
    );
    const dispatch = (event: Event) => {
      for (const listener of [...listeners]) listener(event);
    };
    const controllers: PresenterWindowController[] = [];
    const createNative = vi.fn((options: PresenterWindowControllerOptions) => {
      const controller = createPresenterWindowController({
        ...options,
        createPresenterInstanceId: () => '77777777-7777-4777-8777-777777777777',
        now: () => CREATED,
        scheduler: { setInterval: vi.fn(() => 1), clearInterval: vi.fn() },
      });
      controllers.push(controller);
      return controller;
    });
    const target = render(shellEnvironment.value, {
      ...setup.service,
      createController: createNative,
    });
    let peer: ReturnType<typeof createParticipantBrowserController> | undefined;
    const participantListeners = new Set<Listener>();
    const presenterPeer = {
      closed: false,
      postMessage(message: unknown) {
        queueMicrotask(() =>
          dispatch({ data: message, origin: ORIGIN, source: setup.participant })
        );
      },
    };
    const send = vi
      .spyOn(setup.participant, 'postMessage')
      .mockImplementation((message: unknown) => {
        setup.participant.sent.push(message);
        queueMicrotask(() => {
          for (const listener of [...participantListeners]) {
            listener({ data: message, origin: ORIGIN, source: presenterPeer });
          }
        });
      });
    const executeCommand = vi.fn(async () => ({
      status: 'confirmed' as const,
      projection: projection({
        facilitatedRevision: 2,
        renderedBodyHtml: '<p>Native command confirmed after audience message.</p>',
      }),
    }));
    try {
      await settle();
      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      expect(createNative).toHaveBeenCalledTimes(1);
      expect(setup.service.createController).not.toHaveBeenCalled();
      const controller = controllers[0];
      if (!controller) throw new Error('native controller was not created');
      expect(listeners.size).toBe(2);
      const coordinates = ticket(RUN_ID, FRESH_SESSION_NONCE);
      const local = makeAudienceLocalMessage(coordinates, {
        generation: 1,
        event: 'confirmed',
        view: {
          version: 1,
          kind: 'decision',
          sceneTitle: 'Assess the disruption',
          bodyHtml: '<p>Current local audience view.</p>',
          choices: [{ label: 'Escalate response', availability: 'available' }],
        },
      });
      const earlyEvent = { data: local, origin: ORIGIN, source: setup.participant };
      const connecting = controller.getState();
      expect(connecting.connection).toBe('connecting');
      dispatch(earlyEvent);
      expect(controller.getState()).toBe(connecting);
      expect(setup.audience.session.handleParticipantMessage).toHaveBeenLastCalledWith(earlyEvent);
      expect(setup.audience.session.start).not.toHaveBeenCalled();

      // Both native controllers are real; only the two window transports and Player execution are synthetic.
      peer = createParticipantBrowserController({
        binding: createNative.mock.calls[0][0].binding,
        expectedOrigin: ORIGIN,
        participantInstanceId: '88888888-8888-4888-8888-888888888888',
        presenterWindow: presenterPeer,
        messageTarget: {
          addEventListener: (_type, listener) => {
            participantListeners.add(listener);
          },
          removeEventListener: (_type, listener) => {
            participantListeners.delete(listener);
          },
        },
        executeCommand,
        checkpointStorage: new MemoryStorage(),
        now: () => CREATED,
        scheduler: { setInterval: vi.fn(() => 1), clearInterval: vi.fn() },
      });
      expect(peer.start()).toBe(true);
      expect(peer.observeConfirmedProjection(projection())).toBe(true);
      await settle();
      await settle();
      expect(controller.getState()).toMatchObject({
        connection: 'connected',
        fullSnapshotReceived: true,
      });
      expect(peer.getState().connection).toBe('claimed');
      expect(target.textContent).toContain('Participant: connected');
      expect(button(target, 'Escalate response').disabled).toBe(false);

      const connected = controller.getState();
      const invalidatedEvent = {
        data: makeAudienceLocalMessage(coordinates, { generation: 2, event: 'invalidated' }),
        origin: ORIGIN,
        source: setup.participant,
      };
      dispatch(invalidatedEvent);
      dispatch({ ...earlyEvent, data: { ...local, generation: 2 } });
      expect(controller.getState()).toBe(connected);
      button(target, 'Escalate response').click();
      expect(controller.getState().pendingCommandId).toBe(1);
      const pending = controller.getState();
      dispatch(invalidatedEvent);
      expect(controller.getState()).toBe(pending);
      await settle();
      await settle();
      expect(executeCommand).toHaveBeenCalledExactlyOnceWith({
        kind: 'choose',
        outputId: 'advance',
      });
      expect(controller.getState()).toMatchObject({
        connection: 'connected',
        fullSnapshotReceived: true,
        pendingCommandId: null,
        confirmedCommandId: 1,
        facilitatedRevision: 2,
      });
      expect(peer.getState()).toMatchObject({
        connection: 'claimed',
        commandInFlight: false,
        lastConfirmedCommandId: 1,
        runFailed: false,
      });
      expect(controller.getProjection()?.renderedBodyHtml).toBe(
        '<p>Native command confirmed after audience message.</p>'
      );
      expect(target.textContent).toContain('Native command confirmed after audience message.');
      expect(button(target, 'Escalate response').disabled).toBe(false);
      expect(setup.audience.session.start).not.toHaveBeenCalled();
      expect(setup.audience.session.replaceLink).not.toHaveBeenCalled();
      expect(setup.audience.session.invalidateSource).not.toHaveBeenCalled();
      expect(
        target.querySelector('[data-open-audience-share]')?.getAttribute('aria-expanded')
      ).toBe('false');
    } finally {
      peer?.stop();
      shellEnvironment.lifecycle.unload();
      send.mockRestore();
    }
  });
  it('opens Participant link without starting transport, then passes only the exact local runtime context to core', async () => {
    const setup = services();
    const shellEnvironment = environment();
    shellEnvironment.value.search += '&audience=1&start=1';
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    expect(setup.audience.session.start).not.toHaveBeenCalled();
    const context = setup.service.createAudienceSession.mock.calls[0][0].getContext;
    expect(context()).toBeNull();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    expect(context()).toBeNull();
    setup.controller!.setState({ connection: 'connected', fullSnapshotReceived: true });
    expect(context()).toBeNull();
    setup.controller!.confirm(projection());
    await settle();
    expect(context()).toMatchObject({
      runId: RUN_ID,
      nonce: FRESH_SESSION_NONCE,
      participantWindow: setup.participant,
    });
    button(target, 'Participant link').click();
    await settle();
    expect(setup.audience.session.start).not.toHaveBeenCalled();
    button(target, 'Start sharing').click();
    await settle();
    expect(setup.audience.session.start).toHaveBeenCalledTimes(1);
    expect(target.textContent).toContain('Sharing is available');
    target.querySelector<HTMLButtonElement>('[aria-label="Close participant link panel"]')!.click();
    await settle();
    expect(setup.audience.session.stop).not.toHaveBeenCalled();
    expect(target.querySelector('[data-open-audience-share]')?.getAttribute('aria-expanded')).toBe(
      'false'
    );
  });

  it.each([
    { connection: 'heartbeat-lost' as const },
    { connection: 'reconnecting' as const },
    { connection: 'connected' as const, fullSnapshotReceived: false },
  ])(
    'ends sharing on loss of local runtime authority and requires an explicit new Start (%j)',
    async (loss) => {
      const setup = services();
      const shellEnvironment = environment();
      const target = render(shellEnvironment.value, setup.service);
      await settle();
      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      setup.controller!.setState({ connection: 'connected', fullSnapshotReceived: true });
      setup.controller!.confirm(projection());
      await settle();
      const context = setup.service.createAudienceSession.mock.calls[0][0].getContext;
      expect(context()).not.toBeNull();
      button(target, 'Participant link').click();
      await settle();
      button(target, 'Start sharing').click();
      await settle();
      expect(target.textContent).toContain('Copy link');
      setup.controller!.setState(loss);
      expect(context()).toBeNull();
      expect(setup.audience.session.invalidateSource).toHaveBeenCalledTimes(1);
      await settle();
      expect(target.textContent).not.toContain('Copy link');
      expect(target.textContent).toContain('The old link will not resume');
      setup.controller!.setState({ connection: 'connected', fullSnapshotReceived: false });
      expect(context()).toBeNull();
      setup.controller!.setState({ fullSnapshotReceived: true });
      setup.controller!.confirm(projection());
      await settle();
      expect(context()).not.toBeNull();
      expect(setup.audience.session.start).toHaveBeenCalledTimes(1);
      expect(target.textContent).not.toContain('Copy link');
      button(target, 'Start sharing').click();
      await settle();
      expect(setup.audience.session.start).toHaveBeenCalledTimes(2);
      expect(target.textContent).toContain('Copy link');
      expect(target.textContent).not.toContain('The old link will not resume');
    }
  );

  it('does not confuse remote peer availability or a pending navigation with local authority loss', async () => {
    const setup = services();
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({ connection: 'connected', fullSnapshotReceived: true });
    setup.controller!.confirm(projection());
    await settle();
    button(target, 'Participant link').click();
    await settle();
    button(target, 'Start sharing').click();
    await settle();
    setup.audience.emit({ status: 'sharing', participantConnections: 0 });
    setup.controller!.setState({ pendingCommandId: 1 });
    await settle();
    expect(setup.audience.session.invalidateSource).not.toHaveBeenCalled();
    expect(setup.service.createAudienceSession.mock.calls[0][0].getContext()).not.toBeNull();
    expect(setup.audience.session.start).toHaveBeenCalledTimes(1);
  });

  it('forwards the original message event to core without changing Presenter command ownership', async () => {
    const setup = services();
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    const registered = shellEnvironment.value.messageTarget.addEventListener.mock.calls.find(
      (call) => call[0] === 'message'
    );
    expect(registered).toBeTruthy();
    const event = { origin: ORIGIN, source: setup.participant, data: { synthetic: true } };
    (registered![1] as (event: unknown) => void)(event);
    expect(setup.audience.session.handleParticipantMessage).toHaveBeenCalledWith(event);
    expect(setup.controller!.choose).not.toHaveBeenCalled();
    expect(setup.controller!.slidesNavigate).not.toHaveBeenCalled();
  });

  it('invalidates a sharing link when the exact Presenter source is replaced and disposes once on unload', async () => {
    const setup = services();
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    button(target, 'Participant link').click();
    await settle();
    button(target, 'Start sharing').click();
    await settle();
    setup.service.loadScenario.mockReturnValue(null);
    shellEnvironment.lifecycle.emit('storage', {
      key: `cynario_scenario_${binding.scenarioId}`,
      storageArea: shellEnvironment.value.localStorage,
    });
    await settle();
    expect(setup.audience.session.invalidateSource).toHaveBeenCalledTimes(1);
    expect(target.textContent).not.toContain('Copy link');
    expect(setup.service.createAudienceSession.mock.calls[0][0].getContext()).toBeNull();
    shellEnvironment.lifecycle.unload();
    shellEnvironment.lifecycle.unload();
    await settle();
    expect(setup.audience.session.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('PresenterShell confirmed surfaces and ownership', () => {
  it('projects specific live readiness reasons and non-destructive recovery from actual controller state', async () => {
    const setup = services();
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    target.querySelector<HTMLButtonElement>('[data-open-ai-facilitation]')!.click();
    await settle();
    const reason = () => target.querySelector('#facilitation-readiness-reason')?.textContent ?? '';
    expect(reason()).toContain('participant is connecting');
    for (const [connection, expected] of [
      ['reconnecting', 'participant is reconnecting'],
      ['heartbeat-lost', 'heartbeat was lost'],
      ['closed', 'window is closed'],
      ['navigated-away', 'navigated away'],
      ['protocol-error', 'protocol could not be verified'],
    ] as const) {
      setup.controller!.setState({ connection });
      await settle();
      expect(reason()).toContain(expected);
      expect(target.querySelector<HTMLTextAreaElement>('#facilitation-request')?.disabled).toBe(
        true
      );
      expect(button(target, 'Prepare & copy').disabled).toBe(true);
    }
    setup.controller!.setState({ connection: 'connected', fullSnapshotReceived: false });
    await settle();
    expect(reason()).toContain('complete confirmed projection has not arrived');
    setup.controller!.setState({ fullSnapshotReceived: true, pendingCommandId: 1 });
    setup.controller!.confirm(projection());
    await settle();
    expect(reason()).toContain('command is awaiting acknowledgement');
    const focused = setup.service.focusWindow.mock.calls.length;
    button(target, 'Focus participant').click();
    expect(setup.service.focusWindow).toHaveBeenCalledTimes(focused + 1);
    setup.controller!.setState({ pendingCommandId: null });
    await settle();
    expect(reason()).toBe('');
    // Ready: the single Prepare & copy action still waits for the What gets shared
    // acknowledgement.
    expect(button(target, 'Prepare & copy').disabled).toBe(true);
    const consent = target.querySelector<HTMLInputElement>('[data-run-context-consent]')!;
    expect(consent.disabled).toBe(false);
    consent.checked = true;
    consent.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(button(target, 'Prepare & copy').disabled).toBe(false);
    expect(
      target.querySelector('[data-ai-facilitation-panel] a[href*="current-presentation-heading"]')
    ).toBeNull();
    setup.controller!.confirm(
      projection({ persistence: { status: 'failed', reason: 'unavailable' } })
    );
    await settle();
    expect(reason()).toContain('Exact-run persistence');
    button(target, 'Review exact-run status').click();
    await settle();
    expect(setup.service.createRun).not.toHaveBeenCalled();
    expect(target.querySelector('[data-ai-facilitation-panel]')).toBeNull();
  });

  it('keeps Presenter Display tab-local and applies it only to the confirmed projection body', async () => {
    const mountedEnvironment = environment();
    mountedEnvironment.value.localStorage!.setItem(
      'cynario_settings',
      JSON.stringify({ participantComfort: { v: 1, enabled: true, decision: { width: 'wide' } } })
    );
    const setup = services();
    const target = render(mountedEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(projection());
    await settle();

    const sentBefore = setup.participant.sent.length;
    const eventReadsBefore = setup.service.readEvents.mock.calls.length;
    const participantSettingsBefore =
      mountedEnvironment.value.localStorage!.getItem('cynario_settings');
    const presenterSettingsBefore = mountedEnvironment.value.sessionStorage!.getItem(
      PRESENTER_DISPLAY_STORAGE_KEY
    );
    const densityToggle = button(target, 'Compact workspace');
    expect(densityToggle.getAttribute('aria-pressed')).toBe('true');
    densityToggle.click();
    flushSync();
    expect(target.querySelector('[data-presenter-workspace-density="comfortable"]')).not.toBeNull();
    expect(mountedEnvironment.value.localStorage!.getItem('cynario_settings')).toBe(
      participantSettingsBefore
    );
    expect(mountedEnvironment.value.sessionStorage!.getItem(PRESENTER_DISPLAY_STORAGE_KEY)).toBe(
      presenterSettingsBefore
    );
    expect(setup.participant.sent).toHaveLength(sentBefore);
    expect(setup.controller!.choose).not.toHaveBeenCalled();
    densityToggle.click();
    flushSync();
    target
      .querySelector<HTMLButtonElement>('[data-runtime-display-trigger] button:not([aria-label])')!
      .click();
    await settle();
    const panel = document.body.querySelector<HTMLElement>('[data-runtime-display-panel]')!;
    expect(panel.textContent).toContain('Only this Presenter tab');
    expect(panel.textContent).toContain('Default');
    expect(panel.textContent).not.toContain('Authored');
    const widthGroup = [...panel.querySelectorAll('fieldset')].find(
      (fieldset) => fieldset.querySelector('legend')?.textContent?.trim() === 'Width'
    )!;
    [...widthGroup.querySelectorAll<HTMLButtonElement>('button')]
      .find((candidate) => candidate.textContent?.trim() === 'Narrow')!
      .click();
    flushSync();

    expect(
      JSON.parse(mountedEnvironment.value.sessionStorage!.getItem(PRESENTER_DISPLAY_STORAGE_KEY)!)
    ).toEqual({ v: 1, decision: { width: 'narrow' } });
    expect(mountedEnvironment.value.localStorage!.getItem('cynario_settings')).toContain(
      'participantComfort'
    );
    expect(setup.participant.sent).toHaveLength(sentBefore);
    expect(setup.service.readEvents).toHaveBeenCalledTimes(eventReadsBefore);
    expect(setup.controller!.choose).not.toHaveBeenCalled();
    const surfaces = target.querySelectorAll<HTMLElement>('[data-presenter-display-surface]');
    expect(surfaces).toHaveLength(1);
    expect(surfaces[0]?.dataset).toMatchObject({
      presenterDisplaySurface: 'decision-body',
      presentationWidth: 'narrow',
    });
    expect(target.querySelector('header [data-presenter-display-surface]')).toBeNull();

    [...widthGroup.querySelectorAll<HTMLButtonElement>('button')]
      .find((candidate) => candidate.textContent?.trim() === 'Default')!
      .click();
    flushSync();
    expect(
      mountedEnvironment.value.sessionStorage!.getItem(PRESENTER_DISPLAY_STORAGE_KEY)
    ).toBeNull();
  });

  it('retains snapshot-only projection while pending and routes contextual commands', async () => {
    const setup = services();
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();

    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(projection());
    await settle();

    expect(target.textContent).toContain('Last confirmed participant surface.');
    expect(target.textContent).toContain('Private note:');
    expect(target.textContent).toContain('Operations sees an incomplete service picture.');
    expect(target.querySelector('[data-current-scene-guidance]')?.textContent).toContain(
      'PRIVATE-AI-GUIDANCE'
    );
    expect(target.querySelector<HTMLDetailsElement>('[data-current-scene-guidance]')?.open).toBe(
      false
    );
    expect(target.querySelector<HTMLDetailsElement>('[data-presenter-event-history]')?.open).toBe(
      false
    );
    expect(target.textContent).not.toContain('Scene picker');
    expect(target.textContent).not.toContain('Up next');
    expect(target.textContent).not.toContain('Restart');
    expect(target.textContent).toContain('In progress');
    expect(target.textContent).not.toContain('35%');
    expect(target.querySelector('progress, [aria-label="Scenario completion"]')).toBeNull();
    expect(target.querySelector('input, textarea, select, video, audio')).toBeNull();

    setup.controller!.setState({ pendingCommandId: 1 });
    await settle();
    expect(target.textContent).toContain('Last confirmed participant surface.');
    expect(button(target, 'Escalate response').disabled).toBe(true);

    setup.controller!.setState({ connection: 'reconnecting', pendingCommandId: null });
    await settle();
    expect(target.textContent).toContain('Last confirmed participant surface.');
    expect(button(target, 'Escalate response').disabled).toBe(true);

    setup.controller!.setState({ connection: 'connected', pendingCommandId: null });
    await settle();
    button(target, 'Escalate response').click();
    button(target, 'Continue').click();
    button(target, 'Back').click();
    expect(setup.controller!.choose).toHaveBeenCalledWith('advance');
    expect(setup.controller!.continue).toHaveBeenCalledTimes(1);
    expect(setup.controller!.back).toHaveBeenCalledTimes(1);
  });

  it('renders every authored Slide, moves Current only on confirmed snapshots, and keeps factual controls and trail', async () => {
    const setup = services({ scenario: slidesScenario() });
    setup.service.readEvents.mockReturnValue({ status: 'ok', log: slideEvents() });
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(
      projection({
        modeStateRevision: 3,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 0, vertical: 1 },
          ordinal: 2,
          total: 4,
          previous: { horizontal: 0, vertical: 0 },
          next: { horizontal: 1, vertical: 0 },
          currentPreviewHtml: '<h2>RUNTIME READY</h2>',
          nextPreviewHtml: '<p><strong>Resolved next participant surface</strong></p>',
          currentSpeakerNoteHtml:
            '<p><strong>Current cue</strong> <a href="https://example.com">context</a></p>',
          exit: null,
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
      })
    );
    await settle();

    expect(target.textContent?.replace(/\s+/g, ' ')).toContain(
      'Current and Next preserve participant-confirmed safe text and formatting. Media is intentionally omitted.'
    );
    expect(target.textContent).toContain('Slide 2 of 4');
    expect(
      [...target.querySelectorAll<HTMLElement>('[data-slide-key]')].map(
        (item) => item.dataset.slideKey
      )
    ).toEqual(['h0-v0', 'h0-v1', 'h1-v0', 'h2-v0']);
    for (const title of ['Opening', 'Vertical detail', 'Response', 'Final']) {
      expect(target.textContent).toContain(title);
    }
    expect(target.querySelector('[data-view="list"]')).not.toBeNull();
    expect(target.querySelector('iframe[data-slide-thumbnail]')).toBeNull();
    button(target, 'Slide grid').click();
    await settle();
    const authoredCurrentThumbnail = target.querySelector<HTMLIFrameElement>(
      'iframe[data-slide-thumbnail="h0-v1"]'
    );
    expect(authoredCurrentThumbnail?.srcdoc).toContain('{{ status }}');
    expect(authoredCurrentThumbnail?.srcdoc).toContain('[Image omitted]');
    expect(authoredCurrentThumbnail?.srcdoc).not.toContain('data:image/png');
    expect(
      target
        .querySelector('[data-current="true"]')
        ?.closest('[data-slide-key]')
        ?.getAttribute('data-slide-key')
    ).toBe('h0-v1');
    expect(
      target
        .querySelector('[data-next="true"]')
        ?.closest('[data-slide-key]')
        ?.getAttribute('data-slide-key')
    ).toBe('h1-v0');
    expect(target.textContent).toContain('Current slide');
    expect(target.textContent).toContain('Next slide');
    expect(target.textContent).toContain('RUNTIME READY');
    expect(target.textContent).toContain('Resolved next participant surface');
    expect(target.textContent).toContain('Current subslide notes');
    expect(target.textContent).toContain('Current cue');
    expect(target.textContent).toContain('Whole-Scene presenter note.');
    expect(target.textContent).toContain('Slide shown: Brief the room (H1 / V2)');
    expect(target.querySelector('a[href="https://example.com"]')).toBeNull();

    button(target, 'Previous slide').click();
    button(target, 'Next slide').click();
    expect(setup.controller!.slidesNavigate).toHaveBeenNthCalledWith(1, 'slides', {
      horizontal: 0,
      vertical: 0,
    });
    expect(setup.controller!.slidesNavigate).toHaveBeenNthCalledWith(2, 'slides', {
      horizontal: 1,
      vertical: 0,
    });

    const directTarget = target.querySelector<HTMLButtonElement>(
      'button[data-slide-select="h2-v0"]'
    )!;
    directTarget.click();
    expect(setup.controller!.slidesNavigate).toHaveBeenNthCalledWith(3, 'slides', {
      horizontal: 2,
      vertical: 0,
    });
    expect(
      target
        .querySelector('[data-current="true"]')
        ?.closest('[data-slide-key]')
        ?.getAttribute('data-slide-key')
    ).toBe('h0-v1');

    setup.controller!.setState({
      lastIssuedCommandId: 1,
      pendingCommandId: 1,
      pendingAcknowledgement: 'accepted',
    });
    await settle();
    expect(
      target
        .querySelector('[data-current="true"]')
        ?.closest('[data-slide-key]')
        ?.getAttribute('data-slide-key')
    ).toBe('h0-v1');
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button[data-slide-select]')].every(
        (candidate) => candidate.disabled
      )
    ).toBe(true);
    expect(button(target, 'Previous slide').disabled).toBe(true);
    expect(button(target, 'Next slide').disabled).toBe(true);
    directTarget.click();
    expect(setup.controller!.slidesNavigate).toHaveBeenCalledTimes(3);

    setup.service.readEvents.mockReturnValue({
      status: 'ok',
      log: slideEvents([
        { horizontal: 0, vertical: 1 },
        { horizontal: 2, vertical: 0 },
      ]),
    });
    setup.controller!.setState({
      confirmedCommandId: 1,
      pendingCommandId: null,
      pendingAcknowledgement: null,
    });
    setup.controller!.confirm(
      projection({
        facilitatedRevision: 2,
        modeStateRevision: 4,
        confirmedCommandId: 1,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 2, vertical: 0 },
          ordinal: 4,
          total: 4,
          previous: { horizontal: 1, vertical: 0 },
          next: null,
          currentPreviewHtml: '<h2>Final projection preview</h2>',
          nextPreviewHtml: null,
          currentSpeakerNoteHtml: null,
          exit: { outputId: 'finish', label: 'Finish briefing', enabled: true },
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
        presentationEvents: { revision: 3, count: 3, incomplete: false },
      })
    );
    await settle();

    expect(
      target
        .querySelector('[data-current="true"]')
        ?.closest('[data-slide-key]')
        ?.getAttribute('data-slide-key')
    ).toBe('h2-v0');
    expect(target.querySelectorAll('[data-next="true"]')).toHaveLength(0);
    expect(target.textContent).toContain('Slide 4 of 4');
    expect(target.textContent).toContain('Final projection preview');
    expect(
      target.querySelector('[data-confirmed-slides-previews]')?.textContent?.includes('Next slide')
    ).toBe(false);
    expect(target.textContent).not.toContain('Current subslide notes');
    expect(target.textContent).not.toContain('No notes for the current subslide.');
    expect(target.textContent).toContain('Slide shown: Brief the room (H3 / V1)');
    expect(target.textContent).not.toContain('Slide shown: Brief the room (H2 / V1)');
    expect(button(target, 'Next slide').disabled).toBe(true);
    expect(button(target, 'Previous slide').disabled).toBe(false);
    button(target, 'Finish briefing').click();
    expect(setup.controller!.slidesExit).toHaveBeenCalledWith('slides', 'finish');

    setup.controller!.confirm(
      projection({
        facilitatedRevision: 2,
        modeStateRevision: 4,
        confirmedCommandId: 1,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 2, vertical: 0 },
          ordinal: 4,
          total: 4,
          previous: { horizontal: 1, vertical: 0 },
          next: null,
          currentPreviewHtml: '<h2>Final projection preview</h2>',
          nextPreviewHtml: null,
          currentSpeakerNoteHtml: null,
          exit: null,
        },
        affordances: [
          { id: 'contain', kind: 'choice', label: 'Contain the host', enabled: true },
          { id: 'escalate', kind: 'choice', label: 'Escalate to legal', enabled: true },
        ],
        choices: [
          { outputId: 'contain', label: 'Contain the host', enabled: true },
          { outputId: 'escalate', label: 'Escalate to legal', enabled: true },
        ],
        canContinue: false,
        canBack: false,
        presentationEvents: { revision: 3, count: 3, incomplete: false },
      })
    );
    await settle();

    expect(target.textContent).not.toContain('Slide navigation is unavailable');
    expect(target.querySelectorAll('button[data-presenter-choice]')).toHaveLength(2);
    expect(button(target, 'Previous slide').disabled).toBe(false);
    button(target, 'Escalate to legal').click();
    expect(setup.controller!.slidesExit).toHaveBeenLastCalledWith('slides', 'escalate');
    expect(setup.controller!.choose).not.toHaveBeenCalled();
  });

  it('keeps Slides commands failed closed after a persistence-failed rejection', async () => {
    const setup = services({ scenario: slidesScenario() });
    setup.service.readEvents.mockReturnValue({ status: 'ok', log: slideEvents() });
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(
      projection({
        modeStateRevision: 3,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 0, vertical: 1 },
          ordinal: 2,
          total: 4,
          previous: { horizontal: 0, vertical: 0 },
          next: { horizontal: 1, vertical: 0 },
          currentPreviewHtml: '<p>Current slide</p>',
          nextPreviewHtml: null,
          currentSpeakerNoteHtml: null,
          exit: null,
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
      })
    );
    await settle();

    const directTarget = target.querySelector<HTMLButtonElement>(
      'button[data-slide-select="h2-v0"]'
    )!;
    setup.controller!.setState({ lastCommandRejection: 'slides-position-invalid' });
    await settle();
    expect(button(target, 'Previous slide').disabled).toBe(false);
    expect(button(target, 'Next slide').disabled).toBe(false);
    expect(directTarget.disabled).toBe(false);

    setup.controller!.setState({
      pendingCommandId: null,
      pendingAcknowledgement: null,
      lastCommandRejection: 'persistence-failed',
    });
    await settle();

    expect(target.textContent).toContain('The facilitated run requires a new presentation.');
    expect(target.textContent).toContain('Commands are disabled. Start a new presentation');
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button[data-slide-select]')].every(
        (candidate) => candidate.disabled
      )
    ).toBe(true);
    expect(button(target, 'Previous slide').disabled).toBe(true);
    expect(button(target, 'Next slide').disabled).toBe(true);
    expect(button(target, 'Start new presentation').disabled).toBe(false);
    button(target, 'Previous slide').click();
    button(target, 'Next slide').click();
    directTarget.click();
    expect(setup.controller!.slidesNavigate).not.toHaveBeenCalled();

    setup.service.readEvents.mockReturnValue({
      status: 'ok',
      log: slideEvents([
        { horizontal: 0, vertical: 1 },
        { horizontal: 2, vertical: 0 },
      ]),
    });
    setup.controller!.setState({ lastCommandRejection: null });
    setup.controller!.confirm(
      projection({
        facilitatedRevision: 2,
        modeStateRevision: 4,
        confirmedCommandId: 1,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 2, vertical: 0 },
          ordinal: 4,
          total: 4,
          previous: { horizontal: 1, vertical: 0 },
          next: null,
          currentPreviewHtml: '<p>Current slide</p>',
          nextPreviewHtml: null,
          currentSpeakerNoteHtml: null,
          exit: { outputId: 'finish', label: 'Finish briefing', enabled: true },
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
        presentationEvents: { revision: 3, count: 3, incomplete: false },
      })
    );
    await settle();
    expect(button(target, 'Finish briefing').disabled).toBe(false);

    setup.controller!.setState({ lastCommandRejection: 'persistence-failed' });
    await settle();
    expect(button(target, 'Previous slide').disabled).toBe(true);
    expect(button(target, 'Finish briefing').disabled).toBe(true);
    button(target, 'Finish briefing').click();
    expect(setup.controller!.slidesExit).not.toHaveBeenCalled();
  });

  it('fails closed on stale or unreadable confirmed event history while retaining projection', async () => {
    const setup = services();
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });

    setup.service.readEvents.mockReturnValue({
      status: 'ok',
      log: { ...events(), run: { ...events().run, revision: 1 } },
    });
    setup.controller!.confirm(projection());
    await settle();
    expect(target.textContent).toContain('Last confirmed participant surface.');
    expect(target.textContent).toContain('does not match the confirmed participant snapshot');
    expect(button(target, 'Escalate response').disabled).toBe(true);

    setup.service.readEvents.mockReturnValue({ status: 'unavailable' });
    setup.controller!.confirm(projection({ renderedTitle: 'Still confirmed after read failure' }));
    await settle();
    expect(target.textContent).toContain('Still confirmed after read failure');
    expect(target.textContent).toContain('history refresh failed (unavailable)');
    expect(button(target, 'Escalate response').disabled).toBe(true);
  });

  it('refuses participant launch when the timer disappears between resolution and open', async () => {
    const setup = services();
    setup.service.openTimer
      .mockReturnValueOnce({ status: 'ok', controller: setup.timerController })
      .mockReturnValueOnce({ status: 'unavailable' });
    const target = render(environment().value, setup.service);
    await settle();

    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();

    expect(target.textContent).toContain('presentation timer is unavailable (unavailable)');
    expect(setup.service.issueTicket).not.toHaveBeenCalled();
    expect(setup.service.navigateWindow).not.toHaveBeenCalled();
    expect(setup.service.createController).not.toHaveBeenCalled();
    expect(button(target, 'Reopen presentation and open participant').disabled).toBe(true);
  });

  it('starts paused, persists timer actions, renders factual events, and disables failed runs', async () => {
    const setup = services();
    const shellEnvironment = environment();
    setup.service.readEvents.mockReturnValue({ status: 'ok', log: events(true) });
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    expect(target.textContent).toContain('Paused');
    expect(setup.timerController.start).not.toHaveBeenCalled();

    button(target, 'Start').click();
    await settle();
    button(target, 'Pause').click();
    await settle();
    button(target, 'Reset').click();
    await settle();
    expect(setup.timerController.start).toHaveBeenCalledTimes(1);
    expect(setup.timerController.pause).toHaveBeenCalledTimes(1);
    expect(setup.timerController.reset).toHaveBeenCalledTimes(1);
    shellEnvironment.tick();
    await settle();
    expect(setup.timerController.start).toHaveBeenCalledTimes(1);
    expect(setup.timerController.pause).toHaveBeenCalledTimes(1);
    expect(setup.timerController.reset).toHaveBeenCalledTimes(1);
    expect(setup.timerController.checkpoint).not.toHaveBeenCalled();

    button(target, 'Reopen presentation and open participant').click();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(
      projection({
        persistence: { status: 'failed', reason: 'write-failed' },
        presentationEvents: { revision: 2, count: 2, incomplete: true },
      })
    );
    await settle();

    expect(target.textContent).toContain('Scene shown: Assess the disruption');
    expect(target.textContent).toContain('Decision shown: Assess the disruption (1 options)');
    expect(target.textContent).toContain('Presentation history is incomplete');
    expect(target.textContent).toContain('Commands are disabled');
    expect(button(target, 'Escalate response').disabled).toBe(true);
  });

  it('tears down controller, timer, listener, and display interval exactly once', async () => {
    const setup = services();
    const shellEnvironment = environment();
    const target = render(shellEnvironment.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();

    vi.mocked(setup.timerController.unload).mockClear();
    shellEnvironment.clearInterval.mockClear();
    shellEnvironment.lifecycle.unload();
    flushSync();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
    expect(setup.timerController.unload).toHaveBeenCalledTimes(1);
    expect(shellEnvironment.clearInterval).toHaveBeenCalledTimes(1);

    shellEnvironment.lifecycle.unload();
    expect(setup.controller!.stop).toHaveBeenCalledTimes(1);
    expect(setup.timerController.unload).toHaveBeenCalledTimes(1);
  });

  it.each(['focus', 'pageshow', 'visibilitychange'] as const)(
    'keeps the open Start new confirmation mounted across a benign %s revalidation',
    async (trigger) => {
      const shellEnvironment = environment();
      const setup = services();
      const target = render(shellEnvironment.value, setup.service);
      await settle();

      button(target, 'Start new presentation').click();
      await settle();
      expect(target.textContent).toContain('Existing presentation history will remain available');

      shellEnvironment.lifecycle.emit(trigger);
      await settle();
      await settle();

      expect(target.textContent).toContain('Existing presentation history will remain available');
      expect(button(target, 'Start new')).toBeTruthy();
      expect(target.textContent).not.toContain('no longer current');
    }
  );

  it('keeps the open Start new confirmation mounted across a benign pointer storage event', async () => {
    const shellEnvironment = environment();
    const setup = services();
    const target = render(shellEnvironment.value, setup.service);
    await settle();

    button(target, 'Start new presentation').click();
    await settle();
    expect(target.textContent).toContain('Existing presentation history will remain available');

    shellEnvironment.lifecycle.emit('storage', {
      key: presentationCurrentRunStorageKey(binding.scenarioId),
      storageArea: shellEnvironment.value.localStorage,
    });
    await settle();
    await settle();

    expect(button(target, 'Start new')).toBeTruthy();
    expect(target.textContent).not.toContain('no longer current');
  });
});

describe('PresenterShell controls-first workspace', () => {
  it('keeps choices and navigation before a focusable reading region in either workspace density', async () => {
    const setup = services();
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(
      projection({ renderedBodyHtml: '<p>Long confirmed reading content.</p>'.repeat(100) })
    );
    await settle();

    const region = target.querySelector<HTMLElement>('[data-presenter-preview-region]')!;
    const workspace = target.querySelector<HTMLElement>('[data-presenter-workspace-density]')!;
    const controls = target.querySelector<HTMLElement>('section[aria-label="Presenter controls"]')!;
    expect(region.tagName).toBe('SECTION');
    expect(region.getAttribute('aria-label')).toBe('Confirmed participant preview');
    expect(region.tabIndex).toBe(0);
    expect(region.textContent).toContain('Long confirmed reading content.');
    expect(region.contains(controls)).toBe(false);
    for (const label of ['Escalate response', 'Continue', 'Back']) {
      const control = button(target, label);
      expect(controls.contains(control)).toBe(true);
      expect(control.disabled).toBe(false);
      expect(control.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
        0
      );
    }
    expect(workspace.dataset.presenterWorkspaceDensity).toBe('compact');
    expect(workspace.classList.contains('compact-workspace')).toBe(true);
    region.focus();
    expect(document.activeElement).toBe(region);
    button(target, 'Compact workspace').click();
    flushSync();
    expect(workspace.dataset.presenterWorkspaceDensity).toBe('comfortable');
    expect(workspace.classList.contains('compact-workspace')).toBe(false);
    expect(target.querySelector('[data-presenter-preview-region]')).toBe(region);
    expect(document.activeElement).toBe(region);
    expect(controls.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    button(target, 'Compact workspace').click();
    flushSync();
    expect(workspace.dataset.presenterWorkspaceDensity).toBe('compact');
    expect(workspace.classList.contains('compact-workspace')).toBe(true);
    expect(setup.controller!.choose).not.toHaveBeenCalled();
    expect(setup.controller!.continue).not.toHaveBeenCalled();
    expect(setup.controller!.back).not.toHaveBeenCalled();
  });

  it('places Slides navigation before both confirmed previews and authored Slide selection', async () => {
    const setup = services({ scenario: slidesScenario() });
    setup.service.readEvents.mockReturnValue({ status: 'ok', log: slideEvents() });
    const target = render(environment().value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(
      projection({
        modeStateRevision: 3,
        sceneId: 'slides',
        sceneMode: 'slides',
        renderedTitle: 'Brief the room',
        renderedBodyHtml: null,
        specializedMode: 'slides',
        modeAdapter: {
          mode: 'slides',
          status: 'available',
          position: { horizontal: 0, vertical: 1 },
          ordinal: 2,
          total: 4,
          previous: { horizontal: 0, vertical: 0 },
          next: { horizontal: 1, vertical: 0 },
          currentPreviewHtml: '<h2>Confirmed current slide</h2>',
          nextPreviewHtml: '<p>Confirmed next slide</p>',
          currentSpeakerNoteHtml: null,
          exit: null,
        },
        affordances: [],
        choices: [],
        canContinue: false,
        canBack: false,
      })
    );
    await settle();
    const region = target.querySelector<HTMLElement>('[data-presenter-preview-region]')!;
    const controls = target.querySelector<HTMLElement>('section[aria-label="Presenter controls"]')!;
    const slideSelection = target.querySelector<HTMLElement>('[data-slide-select="h2-v0"]')!;
    expect(region.textContent).toContain('Confirmed current slide');
    expect(region.textContent).toContain('Confirmed next slide');
    expect(slideSelection).not.toBeNull();
    expect(region.contains(slideSelection)).toBe(false);
    for (const label of ['Previous slide', 'Next slide']) {
      const control = button(target, label);
      expect(controls.contains(control)).toBe(true);
      expect(control.disabled).toBe(false);
      expect(control.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
        0
      );
      expect(
        control.compareDocumentPosition(slideSelection) & Node.DOCUMENT_POSITION_FOLLOWING
      ).not.toBe(0);
    }
    expect(setup.controller!.slidesNavigate).not.toHaveBeenCalled();
  });
});

describe('PresenterShell manual section copy entry points', () => {
  it.each(['Copy World Reference', 'Copy Confirmed Events'])(
    'opens %s without issuing commands, sharing or transfer',
    async (label) => {
      const setup = services();
      const target = render(environment().value, setup.service);
      await settle();
      button(target, 'Reopen presentation and open participant').click();
      await settle();
      await settle();
      setup.controller!.setState({
        connection: 'connected',
        fullSnapshotReceived: true,
        pendingCommandId: null,
      });
      setup.controller!.confirm(projection());
      await settle();
      const sent = setup.participant.sent.length;
      button(target, label).click();
      await settle();
      const dialog = target.querySelector<HTMLElement>('[data-presenter-section-copy]')!;
      expect(dialog.querySelector('h2')?.textContent?.trim()).toBe(label);
      expect(dialog.querySelector('[data-section-copy-disclosure]')).toBeNull();
      expect(dialog.textContent?.replace(/\s+/g, ' ')).toContain(
        'gameplay and Base/Update lineage are unchanged'
      );
      expect(setup.participant.sent).toHaveLength(sent);
      expect(setup.controller!.choose).not.toHaveBeenCalled();
      expect(setup.controller!.continue).not.toHaveBeenCalled();
      expect(setup.controller!.back).not.toHaveBeenCalled();
      expect(setup.controller!.slidesNavigate).not.toHaveBeenCalled();
      expect(setup.audience.session.start).not.toHaveBeenCalled();
      dialog.querySelector<HTMLButtonElement>('[aria-label="Close section copy"]')!.click();
      await settle();
      expect(target.querySelector('[data-presenter-section-copy]')).toBeNull();
    }
  );
});

describe('PresenterShell module arrangement', () => {
  function arrangementButton(target: HTMLElement, name: string): HTMLButtonElement {
    const control = target.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
    if (!control) throw new Error(`Missing arrangement button: ${name}`);
    return control;
  }

  function moduleOrder(target: HTMLElement): string[] {
    return [...target.querySelectorAll<HTMLElement>('[data-presenter-module]')].map(
      (module) => module.dataset.presenterModule!
    );
  }

  async function connectedPresenter() {
    const env = environment();
    const setup = services();
    const target = render(env.value, setup.service);
    await settle();
    button(target, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(projection());
    await settle();
    return { env, setup, target };
  }

  it('exposes one World reference region while preserving named arrangement controls', async () => {
    const { target } = await connectedPresenter();
    const module = target.querySelector<HTMLElement>('[data-presenter-module="world-reference"]')!;
    expect(module.getAttribute('role')).toBe('group');
    expect(module.getAttribute('aria-label')).toBe('World reference');
    const regions = target.querySelectorAll(
      'section[aria-label="World reference"]:not([role]), [role="region"][aria-label="World reference"]'
    );
    expect(regions).toHaveLength(1);
    expect(regions[0]).toBe(module.querySelector('[data-world-reference]'));
    for (const name of [
      'Collapse World reference',
      'Hide World reference',
      'Move World reference up',
      'Move World reference down',
    ]) {
      expect(arrangementButton(module, name).type).toBe('button');
    }
    expect(button(module, 'Copy World Reference')).not.toBeNull();
  });

  it('persists hide, collapse and order across reload without changing the Scenario', async () => {
    const { env, setup, target } = await connectedPresenter();
    const original = JSON.stringify(setup.service.loadScenario.mock.results[0].value);
    expect(moduleOrder(target)).toEqual(['timer', 'notes', 'world-reference', 'event-trail']);
    arrangementButton(target, 'Collapse Elapsed time').click();
    arrangementButton(target, 'Hide World reference').click();
    await settle();
    arrangementButton(target, 'Move Confirmed event trail up').click();
    await settle();
    expect(moduleOrder(target)).toEqual(['timer', 'event-trail', 'notes']);
    expect(target.querySelector<HTMLElement>('#presenter-module-timer-body')!.hidden).toBe(true);
    expect(env.value.localStorage.getItem(PRESENTER_MODULES_STORAGE_KEY)).not.toBeNull();
    expect(env.value.sessionStorage.getItem(PRESENTER_MODULES_STORAGE_KEY)).toBeNull();
    expect(JSON.stringify(setup.service.loadScenario.mock.results[0].value)).toBe(original);

    const old = mounted.find((item) => item.target === target)!;
    mounted.splice(mounted.indexOf(old), 1);
    await unmount(old.component);
    old.target.remove();
    const reload = render(env.value, setup.service);
    await settle();
    button(reload, 'Reopen presentation and open participant').click();
    await settle();
    await settle();
    setup.controller!.setState({
      connection: 'connected',
      fullSnapshotReceived: true,
      pendingCommandId: null,
    });
    setup.controller!.confirm(projection());
    await settle();
    expect(moduleOrder(reload)).toEqual(['timer', 'event-trail', 'notes']);
    expect(arrangementButton(reload, 'Expand Elapsed time').getAttribute('aria-expanded')).toBe(
      'false'
    );
    expect(reload.querySelector<HTMLElement>('#presenter-module-timer-body')!.hidden).toBe(true);
    button(reload, 'Arrange modules').click();
    await settle();
    arrangementButton(reload, 'Show World reference').click();
    await settle();
    expect(moduleOrder(reload)).toEqual(['timer', 'event-trail', 'world-reference', 'notes']);
  });

  it('resets every module to the default arrangement and reloads defaults', async () => {
    const { env, setup, target } = await connectedPresenter();
    arrangementButton(target, 'Hide Presenter notes').click();
    arrangementButton(target, 'Collapse World reference').click();
    await settle();
    arrangementButton(target, 'Move Confirmed event trail up').click();
    await settle();
    button(target, 'Arrange modules').click();
    await settle();
    button(target, 'Reset to default').click();
    await settle();
    expect(moduleOrder(target)).toEqual(['timer', 'notes', 'world-reference', 'event-trail']);
    expect(
      target.querySelector<HTMLElement>('#presenter-module-world-reference-body')!.hidden
    ).toBe(false);
    expect(env.value.localStorage.getItem(PRESENTER_MODULES_STORAGE_KEY)).toBeNull();
    expect(target.querySelectorAll('button[aria-label^="Show "]')).toHaveLength(0);
    const reload = render(env.value, setup.service);
    await settle();
    expect(moduleOrder(reload)).toEqual(['timer', 'world-reference', 'event-trail']);
    expect(
      reload.querySelectorAll('button[aria-expanded="false"][aria-label^="Expand "]')
    ).toHaveLength(0);
  });

  it('keeps navigation fixed and fully usable even when every auxiliary module is hidden', async () => {
    const { setup, target } = await connectedPresenter();
    const controls = target.querySelector<HTMLElement>('section[aria-label="Presenter controls"]')!;
    const preview = target.querySelector<HTMLElement>('[data-presenter-preview-region]')!;
    const parent = controls.parentElement;
    const previous = controls.previousElementSibling;
    const next = controls.nextElementSibling;
    for (const label of [
      'Elapsed time',
      'Presenter notes',
      'World reference',
      'Confirmed event trail',
    ]) {
      arrangementButton(target, `Hide ${label}`).click();
      await settle();
    }
    expect(moduleOrder(target)).toEqual([]);
    expect(controls.parentElement).toBe(parent);
    expect(controls.previousElementSibling).toBe(previous);
    expect(controls.nextElementSibling).toBe(next);
    expect(target.querySelector('[data-presenter-preview-region]')).toBe(preview);
    expect(controls.closest('[data-presenter-module]')).toBeNull();
    expect(
      controls.querySelectorAll(
        '[aria-label^="Hide "], [aria-label^="Move "], [aria-label^="Collapse "]'
      )
    ).toHaveLength(0);
    for (const label of ['Escalate response', 'Continue', 'Back']) {
      expect(button(target, label).disabled).toBe(false);
    }
    expect(setup.controller!.choose).not.toHaveBeenCalled();
    button(target, 'Escalate response').click();
    expect(setup.controller!.choose).toHaveBeenCalledWith('advance');
    button(target, 'Arrange modules').click();
    await settle();
    expect(target.querySelectorAll('button[aria-label^="Show "]')).toHaveLength(4);
  });

  it('names every arrangement button and keeps keyboard focus usable after move and hide', async () => {
    const { target } = await connectedPresenter();
    for (const module of target.querySelectorAll<HTMLElement>('[data-presenter-module]')) {
      const label = module.getAttribute('aria-label')!;
      for (const name of [
        `Collapse ${label}`,
        `Hide ${label}`,
        `Move ${label} up`,
        `Move ${label} down`,
      ]) {
        expect(arrangementButton(module, name).type).toBe('button');
        expect(arrangementButton(module, name).tabIndex).toBe(0);
      }
    }
    const move = arrangementButton(target, 'Move Presenter notes up');
    move.focus();
    move.click();
    await settle();
    expect(arrangementButton(target, 'Move Presenter notes up').disabled).toBe(true);
    expect(document.activeElement).toBe(arrangementButton(target, 'Collapse Presenter notes'));
    arrangementButton(target, 'Hide Presenter notes').focus();
    arrangementButton(target, 'Hide Presenter notes').click();
    await settle();
    expect(document.activeElement).toBe(button(target, 'Arrange modules'));
  });

  it('ignores persisted attempts to arrange navigation and reports storage write failures', async () => {
    const env = environment();
    env.value.localStorage.setItem(
      PRESENTER_MODULES_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        modules: [
          ...defaultPresenterModules().modules,
          { id: 'controls', hidden: true, collapsed: true },
        ],
      })
    );
    const setup = services();
    const target = render(env.value, setup.service);
    await settle();
    expect(moduleOrder(target)).toEqual(['timer', 'world-reference', 'event-trail']);
    expect(target.querySelector('section[aria-label="Presenter controls"]')).not.toBeNull();
    vi.spyOn(env.value.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('refused');
    });
    arrangementButton(target, 'Collapse Elapsed time').click();
    await settle();
    expect(target.querySelector<HTMLElement>('#presenter-module-timer-body')!.hidden).toBe(true);
    expect(target.textContent).toContain('Module arrangement could not be saved');
  });
});
