<script lang="ts">
  import { onMount } from 'svelte';
  import {
    AUDIENCE_LOCAL_REQUEST,
    makeAudienceLocalMessage,
    type AudienceLocalViewEvent,
  } from '@/lib/presentation/audience/bridge';
  import ScenarioPlayer from '../ScenarioPlayer.svelte';
  import ParticipantDisplayControl from '../ParticipantDisplayControl.svelte';
  import { inferSceneMode } from '../scene-editor/airy/modes';
  import { getScenario } from '@/lib/storage';
  import { uuid } from '@/lib/uuid';
  import type { Scenario } from '@/types/scenario';
  import type { PlayLog } from '@/lib/runtime/playLog';
  import {
    bindParticipantReloadSession,
    clearParticipantReloadSession,
    consumeParticipantLaunchTicket,
    parseParticipantLaunch,
    readParticipantReloadSession,
    type ParticipantReloadBindingV1,
    type PresenterLaunchTicketV1,
  } from '@/lib/presentation/presenterLaunch';
  import {
    presentationCurrentRunStorageKey,
    readPresentationRunSelection,
    type PresentationRunSelection,
  } from '@/lib/presentation/presentationCurrent';
  import {
    openPresentationRecorder,
    presentationRunBinding,
    type PresentationRecorder,
    type PresentationRunBinding,
  } from '@/lib/presentation/presentationEventLog';
  import {
    openFacilitatedRunPersistence,
    resolveUsablePresentationRun,
    samePresentationRunBinding,
    type FacilitatedRunPersistence,
    type PresenterStorageLike,
  } from '@/lib/presentation/presenterSession';
  import {
    openPresentationModeStateController,
    type PresentationModeStateController,
    type PresentationModeStateV1,
  } from '@/lib/presentation/presenterModeState';
  import {
    clearParticipantCommandCheckpoint,
    createParticipantBrowserController,
    readParticipantCommandCheckpoint,
    type ParticipantBrowserController,
    type ParticipantBrowserControllerOptions,
    type ParticipantMessageTarget,
    type ParticipantPresenterWindow,
  } from '@/lib/presentation/participantSessionController';
  import type {
    PlayerConfirmedProjection,
    PresenterCommand,
    PresenterCommandResult,
    PresenterProtocolBinding,
  } from '@/lib/presentation/presenterProtocol';

  type ParticipantPhase =
    | 'preparing'
    | 'waiting'
    | 'connected'
    | 'connection-lost'
    | 'closed'
    | 'invalidated'
    | 'fatal';

  interface ParticipantLifecycleEvent {
    key?: string | null;
    storageArea?: PresenterStorageLike | null;
  }

  interface ParticipantEventTarget {
    addEventListener(type: string, listener: (event: ParticipantLifecycleEvent) => void): void;
    removeEventListener(type: string, listener: (event: ParticipantLifecycleEvent) => void): void;
  }

  interface ParticipantVisibilityTarget extends ParticipantEventTarget {
    readonly visibilityState: string;
  }

  type SessionCoordinates = Pick<
    PresenterLaunchTicketV1 | ParticipantReloadBindingV1,
    'scenarioId' | 'runId' | 'binding' | 'sessionNonce' | 'expectedOrigin'
  >;

  interface ResolvedSession {
    coordinates: SessionCoordinates;
    source: 'ticket' | 'reload';
  }

  type UsableRun = Extract<
    Awaited<ReturnType<typeof resolveUsablePresentationRun>>,
    { status: 'usable' }
  >;

  interface ParticipantEnvironment {
    search: string;
    origin: string;
    opener: ParticipantPresenterWindow | null;
    messageTarget: ParticipantMessageTarget;
    lifecycleTarget: ParticipantEventTarget;
    visibilityTarget: ParticipantVisibilityTarget;
    history: {
      replaceState(data: unknown, unused: string, url?: string | URL | null): void;
    };
    localStorage: PresenterStorageLike | null;
    sessionStorage: PresenterStorageLike | null;
  }

  interface ParticipantServices {
    parseLaunch: typeof parseParticipantLaunch;
    consumeLaunch: typeof consumeParticipantLaunchTicket;
    bindReload: typeof bindParticipantReloadSession;
    readReload: typeof readParticipantReloadSession;
    clearCommandCheckpoint: typeof clearParticipantCommandCheckpoint;
    readCommandCheckpoint: typeof readParticipantCommandCheckpoint;
    loadScenario: (scenarioId: string) => Scenario | null | undefined;
    bindingForScenario: typeof presentationRunBinding;
    resolveRun: typeof resolveUsablePresentationRun;
    openPersistence: typeof openFacilitatedRunPersistence;
    openModeState: typeof openPresentationModeStateController;
    openRecorder: typeof openPresentationRecorder;
    createController: typeof createParticipantBrowserController;
    createInstanceId: () => string;
  }

  interface PlayerApi {
    getAudienceCurrentView(): AudienceLocalViewEvent | null;
    executePresenterCommand(command: PresenterCommand): Promise<PresenterCommandResult>;
  }

  interface ActivePlayer {
    scenario: Scenario;
    initialLog: PlayLog | null;
    persistence: FacilitatedRunPersistence;
    modeState: PresentationModeStateController;
    recorder: PresentationRecorder;
  }

  type ClosableRecorder = PresentationRecorder & { close?: () => void };
  const PARTICIPANT_PATH = '/presenter/participant';

  let {
    environment,
    services,
  }: {
    environment?: ParticipantEnvironment;
    services?: Partial<ParticipantServices>;
  } = $props();

  const productionServices: ParticipantServices = {
    parseLaunch: parseParticipantLaunch,
    consumeLaunch: consumeParticipantLaunchTicket,
    bindReload: bindParticipantReloadSession,
    readReload: readParticipantReloadSession,
    clearCommandCheckpoint: clearParticipantCommandCheckpoint,
    readCommandCheckpoint: readParticipantCommandCheckpoint,
    loadScenario: getScenario,
    bindingForScenario: presentationRunBinding,
    resolveRun: resolveUsablePresentationRun,
    openPersistence: openFacilitatedRunPersistence,
    openModeState: openPresentationModeStateController,
    openRecorder: openPresentationRecorder,
    createController: createParticipantBrowserController,
    createInstanceId: uuid,
  };
  const service = $derived<ParticipantServices>({ ...productionServices, ...services });

  let phase = $state<ParticipantPhase>('preparing');
  let statusText = $state('Preparing the facilitated participant…');
  let activePlayer = $state<ActivePlayer | null>(null);
  let activeSceneMode = $state<NonNullable<Scenario['nodes'][number]['data']['sceneMode']> | null>(
    null
  );
  let player = $state<PlayerApi | null>(null);
  let controller: ParticipantBrowserController | null = null;
  let controllerStopCalled = false;
  let controllerTerminalHandled = false;
  let activationStarted = false;
  let stopped = false;
  let generation = 0;
  let mountedEnvironment: ParticipantEnvironment | null = null;
  let sessionCoordinates = $state.raw<SessionCoordinates | null>(null);
  let activeSelection = $state.raw<PresentationRunSelection | null>(null);
  const closedRecorders = new WeakSet<object>();

  function browserStorage(kind: 'localStorage' | 'sessionStorage'): PresenterStorageLike | null {
    try {
      return window[kind];
    } catch {
      return null;
    }
  }

  function browserEnvironment(): ParticipantEnvironment {
    return {
      search: window.location.search,
      origin: window.location.origin,
      opener: window.opener as ParticipantPresenterWindow | null,
      messageTarget: window,
      lifecycleTarget: window as unknown as ParticipantEventTarget,
      visibilityTarget: document as unknown as ParticipantVisibilityTarget,
      history: window.history,
      localStorage: browserStorage('localStorage'),
      sessionStorage: browserStorage('sessionStorage'),
    };
  }

  function closeRecorder(recorder: PresentationRecorder): void {
    if (closedRecorders.has(recorder)) return;
    closedRecorders.add(recorder);
    try {
      (recorder as ClosableRecorder).close?.();
    } catch {
      // Teardown remains fail-closed even if a future recorder close hook fails.
    }
  }

  function releaseActivePlayer(): void {
    const active = activePlayer;
    activePlayer = null;
    player = null;
    if (active) closeRecorder(active.recorder);
  }

  function stopController(reason: 'unload' | 'closed' | 'navigated-away'): void {
    if (!controller || controllerStopCalled) return;
    controllerStopCalled = true;
    controller.stop(reason);
  }

  function selectionMatchesCoordinates(
    selection: PresentationRunSelection,
    coordinates: SessionCoordinates
  ): boolean {
    return (
      selection.scenarioId === coordinates.scenarioId &&
      selection.runId === coordinates.runId &&
      samePresentationRunBinding(selection.binding, coordinates.binding)
    );
  }

  function captureCurrentSelection(coordinates: SessionCoordinates): boolean {
    const selected = readPresentationRunSelection(
      coordinates.scenarioId,
      mountedEnvironment?.localStorage ?? null
    );
    if (selected.status !== 'ok' || !selectionMatchesCoordinates(selected.selection, coordinates)) {
      return false;
    }
    activeSelection = selected.selection;
    return true;
  }

  function clearMatchingParticipantSession(selection: PresentationRunSelection | null): void {
    const target = mountedEnvironment?.sessionStorage ?? null;
    const reload = service.readReload(target);
    if (
      reload.status !== 'ok' ||
      !sessionCoordinates ||
      reload.binding.scenarioId !== sessionCoordinates.scenarioId ||
      reload.binding.runId !== sessionCoordinates.runId ||
      !samePresentationRunBinding(reload.binding.binding, sessionCoordinates.binding)
    ) {
      return;
    }
    if (selection && !selectionMatchesCoordinates(selection, reload.binding)) return;
    clearParticipantReloadSession(target);
    service.clearCommandCheckpoint(target);
  }

  function invalidatePresentation(): void {
    if (stopped || phase === 'invalidated') return;
    const selection = activeSelection;
    generation += 1;
    controllerTerminalHandled = true;
    releaseActivePlayer();
    activeSceneMode = null;
    stopController('closed');
    controller = null;
    clearMatchingParticipantSession(selection);
    activeSelection = null;
    phase = 'invalidated';
    statusText =
      'This presentation ended or changed. This participant window remains open but is locked. Ask the presenter to start or reopen the current presentation.';
  }

  function revalidateCurrentSelection(): void {
    if (!activeSelection || stopped || phase === 'invalidated' || phase === 'fatal') return;
    const expected = activeSelection;
    const selected = readPresentationRunSelection(
      expected.scenarioId,
      mountedEnvironment?.localStorage ?? null
    );
    if (
      selected.status !== 'ok' ||
      selected.selection.pointerToken !== expected.pointerToken ||
      selected.selection.runId !== expected.runId ||
      !samePresentationRunBinding(selected.selection.binding, expected.binding)
    ) {
      invalidatePresentation();
      return;
    }

    let persisted: Scenario | null | undefined;
    try {
      persisted = service.loadScenario(expected.scenarioId);
    } catch {
      invalidatePresentation();
      return;
    }
    if (!persisted) {
      invalidatePresentation();
      return;
    }
    void service
      .bindingForScenario(persisted)
      .then((persistedBinding) => {
        if (
          stopped ||
          phase === 'invalidated' ||
          phase === 'fatal' ||
          activeSelection?.pointerToken !== expected.pointerToken
        ) {
          return;
        }
        if (!samePresentationRunBinding(persistedBinding, expected.binding)) {
          invalidatePresentation();
        }
      })
      .catch(() => {
        if (
          !stopped &&
          phase !== 'invalidated' &&
          phase !== 'fatal' &&
          activeSelection?.pointerToken === expected.pointerToken
        ) {
          invalidatePresentation();
        }
      });
  }

  function fail(message: string): void {
    if (stopped) return;
    generation += 1;
    controllerTerminalHandled = true;
    releaseActivePlayer();
    phase = 'fatal';
    statusText = message;
    stopController('closed');
  }

  function teardown(reason: 'unload' | 'closed'): void {
    if (stopped) return;
    stopped = true;
    generation += 1;
    releaseActivePlayer();
    stopController(reason);
  }

  function connectedStatus(runFailed: boolean): string {
    return runFailed
      ? 'Preserved participant view is read-only. The presenter must start a new presentation to continue.'
      : 'Connected to the presenter. Participant controls are locked.';
  }

  function observeControllerState(
    state: ReturnType<ParticipantBrowserController['getState']>
  ): void {
    if (stopped || phase === 'fatal') return;
    if (state.connection === 'ready') {
      phase = 'waiting';
      statusText = 'Waiting for the presenter to connect…';
      return;
    }
    if (state.connection === 'claimed') {
      phase = activePlayer ? 'connected' : 'waiting';
      statusText = activePlayer
        ? connectedStatus(state.runFailed)
        : 'Presenter connected. Preparing the facilitated run…';
      return;
    }
    if (controllerTerminalHandled) return;
    controllerTerminalHandled = true;
    generation += 1;
    releaseActivePlayer();
    if (state.connection === 'closed') {
      phase = 'closed';
      statusText = 'The presenter connection is closed. This participant remains locked.';
    } else {
      phase = 'connection-lost';
      statusText = 'The presenter connection was lost. This participant remains locked.';
    }
    stopController('closed');
  }

  function exactCoordinates(
    coordinates: SessionCoordinates,
    scenarioBinding: PresentationRunBinding,
    origin: string
  ): boolean {
    return (
      coordinates.expectedOrigin === origin &&
      coordinates.scenarioId === scenarioBinding.scenarioId &&
      samePresentationRunBinding(coordinates.binding, scenarioBinding)
    );
  }

  function runMatchesCoordinates(run: UsableRun, coordinates: SessionCoordinates): boolean {
    return (
      run.pointer.runId === coordinates.runId &&
      samePresentationRunBinding(run.binding, coordinates.binding)
    );
  }

  function sameModeStateEnvelope(
    left: PresentationModeStateV1,
    right: PresentationModeStateV1
  ): boolean {
    const leftState = left.state;
    const rightState = right.state;
    return (
      left.format === right.format &&
      left.v === right.v &&
      left.runId === right.runId &&
      left.revision === right.revision &&
      left.updatedAt === right.updatedAt &&
      samePresentationRunBinding(left.binding, right.binding) &&
      (leftState === null || rightState === null
        ? leftState === rightState
        : leftState.mode === rightState.mode &&
          leftState.sceneId === rightState.sceneId &&
          leftState.position.horizontal === rightState.position.horizontal &&
          leftState.position.vertical === rightState.position.vertical)
    );
  }

  function activationIsCurrent(activationGeneration: number): boolean {
    if (
      stopped ||
      controllerTerminalHandled ||
      activationGeneration !== generation ||
      !controller
    ) {
      return false;
    }
    try {
      const state = controller.getState();
      return state.connection === 'claimed' && !state.commandInFlight;
    } catch {
      return false;
    }
  }

  async function activatePlayer(
    scenario: Scenario,
    coordinates: SessionCoordinates,
    cachedRun: UsableRun,
    activationGeneration: number
  ): Promise<void> {
    if (!activationIsCurrent(activationGeneration)) return;

    const currentRun = await service.resolveRun(scenario);
    if (!activationIsCurrent(activationGeneration)) return;
    if (
      currentRun.status !== 'usable' ||
      !runMatchesCoordinates(currentRun, coordinates) ||
      !runMatchesCoordinates(cachedRun, coordinates)
    ) {
      fail('The facilitated run changed while waiting for the presenter. Start a new run.');
      return;
    }

    const openedPersistence = service.openPersistence(
      scenario,
      coordinates.binding,
      coordinates.runId
    );
    if (!activationIsCurrent(activationGeneration)) return;
    if (openedPersistence.status !== 'ok') {
      fail('The facilitated run is no longer available. Ask the presenter to start again.');
      return;
    }

    if (!sameModeStateEnvelope(currentRun.modeState, cachedRun.modeState)) {
      fail('The facilitated Mode state changed while waiting for the presenter. Start a new run.');
      return;
    }
    const openedModeState = service.openModeState(
      scenario,
      coordinates.binding,
      coordinates.runId,
      currentRun.facilitatedPlay.playLog,
      { requireCurrentOwnership: true }
    );
    if (!activationIsCurrent(activationGeneration)) return;
    if (
      openedModeState.status !== 'ok' ||
      !sameModeStateEnvelope(openedModeState.controller.snapshot().value, currentRun.modeState)
    ) {
      fail('The facilitated Mode state is no longer available. Ask the presenter to start again.');
      return;
    }

    const openedRecorder = await service.openRecorder(scenario, coordinates.runId, {
      requireCurrentOwnership: true,
    });
    if (!activationIsCurrent(activationGeneration)) {
      if (openedRecorder.status === 'ok') closeRecorder(openedRecorder.recorder);
      return;
    }
    if (openedRecorder.status !== 'ok') {
      fail('The presentation record is unavailable. Ask the presenter to start again.');
      return;
    }
    if (!activationIsCurrent(activationGeneration)) {
      closeRecorder(openedRecorder.recorder);
      return;
    }

    activePlayer = {
      scenario,
      initialLog: currentRun.facilitatedPlay.playLog,
      persistence: openedPersistence.persistence,
      modeState: openedModeState.controller,
      recorder: openedRecorder.recorder,
    };
    phase = 'connected';
    statusText = connectedStatus(controller.getState().runFailed);
  }

  async function resolveCoordinates(
    currentEnvironment: ParticipantEnvironment
  ): Promise<ResolvedSession | null> {
    if (currentEnvironment.search.length === 0) {
      const reload = service.readReload(currentEnvironment.sessionStorage);
      if (reload.status !== 'ok') {
        fail('This participant reload cannot be resumed. Ask the presenter to start again.');
        return null;
      }
      return { coordinates: reload.binding, source: 'reload' };
    }

    const parsed = service.parseLaunch(currentEnvironment.search);
    if (parsed.version === null || parsed.ticketId === null) {
      fail('This participant link is invalid. Ask the presenter to start again.');
      return null;
    }
    const consumed = service.consumeLaunch(parsed, currentEnvironment.origin, {
      storage: currentEnvironment.localStorage,
    });
    if (consumed.status !== 'ok') {
      fail('This participant link is unavailable or expired. Ask the presenter to start again.');
      return null;
    }
    if (
      !service.bindReload(
        consumed.ticket,
        currentEnvironment.sessionStorage,
        new Date().toISOString()
      )
    ) {
      fail('This participant tab could not save its reload session. Start again.');
      return null;
    }
    try {
      currentEnvironment.history.replaceState(null, '', PARTICIPANT_PATH);
    } catch {
      fail('This participant tab could not finalize its launch safely. Start again.');
      return null;
    }
    return { coordinates: consumed.ticket, source: 'ticket' };
  }

  async function prepare(currentEnvironment: ParticipantEnvironment): Promise<void> {
    const prepareGeneration = ++generation;
    const resolvedSession = await resolveCoordinates(currentEnvironment);
    if (!resolvedSession || stopped || prepareGeneration !== generation) return;
    const { coordinates, source } = resolvedSession;
    sessionCoordinates = coordinates;

    if (!currentEnvironment.opener) {
      fail('The presenter window is unavailable. Close this tab and start again.');
      return;
    }
    if (coordinates.expectedOrigin !== currentEnvironment.origin) {
      fail('This participant session belongs to a different origin. Start again.');
      return;
    }

    const scenario = service.loadScenario(coordinates.scenarioId);
    if (!scenario) {
      fail('The facilitated scenario is missing. Ask the presenter to start again.');
      return;
    }

    let binding: PresentationRunBinding;
    try {
      binding = await service.bindingForScenario(scenario);
    } catch {
      fail('The facilitated scenario revision could not be verified. Start again.');
      return;
    }
    if (stopped || prepareGeneration !== generation) return;
    if (!exactCoordinates(coordinates, binding, currentEnvironment.origin)) {
      fail('The facilitated scenario has changed. Ask the presenter to start a new run.');
      return;
    }

    const run = await service.resolveRun(scenario);
    if (stopped || prepareGeneration !== generation) return;
    if (run.status !== 'usable' || !runMatchesCoordinates(run, coordinates)) {
      invalidatePresentation();
      return;
    }
    if (!captureCurrentSelection(coordinates)) {
      invalidatePresentation();
      return;
    }

    const protocolBinding: PresenterProtocolBinding = {
      scenarioId: coordinates.scenarioId,
      runId: coordinates.runId,
      sessionNonce: coordinates.sessionNonce,
    };
    const checkpoint = service.readCommandCheckpoint(
      protocolBinding,
      currentEnvironment.sessionStorage
    );
    if (checkpoint.status === 'binding-mismatch') {
      if (source !== 'ticket') {
        fail('This participant command session cannot be resumed safely. Start again.');
        return;
      }
      if (!service.clearCommandCheckpoint(currentEnvironment.sessionStorage)) {
        fail('This participant tab could not initialize its command session. Start again.');
        return;
      }
    } else if (checkpoint.status !== 'ok' && checkpoint.status !== 'none') {
      fail('This participant command session cannot be resumed safely. Start again.');
      return;
    }

    const controllerOptions: ParticipantBrowserControllerOptions = {
      binding: protocolBinding,
      expectedOrigin: coordinates.expectedOrigin,
      participantInstanceId: service.createInstanceId(),
      presenterWindow: currentEnvironment.opener,
      messageTarget: currentEnvironment.messageTarget,
      executeCommand: (command) =>
        player?.executePresenterCommand(command) ??
        Promise.resolve({ status: 'rejected', reason: 'not-connected' }),
      checkpoint: checkpoint.status === 'ok' ? checkpoint.checkpoint : null,
      checkpointStorage: currentEnvironment.sessionStorage,
      onClaimed: () => {
        if (activationStarted || stopped || controllerTerminalHandled) return;
        activationStarted = true;
        const activationGeneration = ++generation;
        void activatePlayer(scenario, coordinates, run, activationGeneration);
      },
      onStateChange: observeControllerState,
    };
    controller = service.createController(controllerOptions);
    controllerStopCalled = false;
    controllerTerminalHandled = false;
    if (!controller.start()) {
      fail('The participant connection could not start safely. Ask the presenter to try again.');
      return;
    }
    phase = 'waiting';
    statusText = 'Waiting for the presenter to connect…';
  }

  function observeNode(nodeId: string): void {
    const node = activePlayer?.scenario.nodes.find((candidate) => candidate.id === nodeId);
    if (node) activeSceneMode = node.data.sceneMode ?? inferSceneMode(node);
  }

  function publishProjection(projection: PlayerConfirmedProjection): void {
    controller?.observeConfirmedProjection(projection);
  }

  function publishAudienceView(event: AudienceLocalViewEvent): void {
    const coordinates = sessionCoordinates;
    const target = mountedEnvironment?.opener;
    if (
      !coordinates ||
      !target ||
      stopped ||
      !activePlayer ||
      phase !== 'connected' ||
      controller?.getState().connection !== 'claimed'
    )
      return;
    try {
      target.postMessage(makeAudienceLocalMessage(coordinates, event), coordinates.expectedOrigin);
    } catch {
      /* The separate audience channel never affects command ACKs. */
    }
  }

  function requestAudienceView(event: MessageEvent): void {
    const coordinates = sessionCoordinates;
    if (
      !coordinates ||
      stopped ||
      event.source !== mountedEnvironment?.opener ||
      event.origin !== coordinates.expectedOrigin
    )
      return;
    const value = event.data;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      Object.keys(value).length !== 4 ||
      value.format !== AUDIENCE_LOCAL_REQUEST ||
      value.scenarioId !== coordinates.scenarioId ||
      value.runId !== coordinates.runId ||
      value.nonce !== coordinates.sessionNonce
    )
      return;
    const current = player?.getAudienceCurrentView();
    if (current) publishAudienceView(current);
  }

  onMount(() => {
    mountedEnvironment = environment ?? browserEnvironment();
    if (typeof window !== 'undefined') window.addEventListener('message', requestAudienceView);
    const unload = () => teardown('unload');
    const revalidate = () => revalidateCurrentSelection();
    const storageChanged = (event: ParticipantLifecycleEvent) => {
      if (
        event.storageArea &&
        mountedEnvironment?.localStorage &&
        event.storageArea !== mountedEnvironment.localStorage
      ) {
        return;
      }
      const scenarioId = activeSelection?.scenarioId ?? '';
      if (
        event.key === null ||
        event.key === undefined ||
        event.key === presentationCurrentRunStorageKey(scenarioId) ||
        event.key === `cynario_scenario_${scenarioId}`
      ) {
        revalidateCurrentSelection();
      }
    };
    const visibilityChanged = () => {
      if (mountedEnvironment?.visibilityTarget.visibilityState === 'visible') {
        revalidateCurrentSelection();
      }
    };
    mountedEnvironment.lifecycleTarget.addEventListener('beforeunload', unload);
    mountedEnvironment.lifecycleTarget.addEventListener('storage', storageChanged);
    mountedEnvironment.lifecycleTarget.addEventListener('focus', revalidate);
    mountedEnvironment.lifecycleTarget.addEventListener('pageshow', revalidate);
    mountedEnvironment.visibilityTarget.addEventListener('visibilitychange', visibilityChanged);
    void prepare(mountedEnvironment);
    return () => {
      if (typeof window !== 'undefined') window.removeEventListener('message', requestAudienceView);
      mountedEnvironment?.lifecycleTarget.removeEventListener('beforeunload', unload);
      mountedEnvironment?.lifecycleTarget.removeEventListener('storage', storageChanged);
      mountedEnvironment?.lifecycleTarget.removeEventListener('focus', revalidate);
      mountedEnvironment?.lifecycleTarget.removeEventListener('pageshow', revalidate);
      mountedEnvironment?.visibilityTarget.removeEventListener(
        'visibilitychange',
        visibilityChanged
      );
      teardown('closed');
      mountedEnvironment = null;
    };
  });
</script>

<svelte:head>
  <meta name="robots" content="noindex,nofollow" />
</svelte:head>

<div class="min-h-screen bg-canvas text-fg">
  <div class="border-border bg-surface flex items-start justify-between gap-3 border-b px-4 py-3">
    <div class="min-w-0">
      <p class="text-muted text-xs font-semibold tracking-wide uppercase">
        Facilitated participant
      </p>
      <p
        class:text-danger={phase === 'fatal' ||
          phase === 'connection-lost' ||
          phase === 'invalidated'}
        class="mt-1 text-sm"
        role={phase === 'fatal' ? 'alert' : 'status'}
      >
        {statusText}
      </p>
    </div>
    {#if phase !== 'preparing' && phase !== 'fatal' && phase !== 'invalidated'}
      <ParticipantDisplayControl activeMode={activeSceneMode} />
    {/if}
  </div>

  {#if phase === 'fatal'}
    <main class="mx-auto max-w-2xl px-5 py-12">
      <h1 class="text-xl font-semibold">Participant session unavailable</h1>
      <p class="text-muted mt-3 text-sm">{statusText}</p>
    </main>
  {:else if phase === 'invalidated'}
    <main
      class="min-h-[calc(100dvh-4.5rem)]"
      aria-label="Participant presentation blank"
      data-participant-invalidated
    ></main>
  {:else if activePlayer}
    <ScenarioPlayer
      bind:this={player}
      liveScenario={activePlayer.scenario}
      initialLog={activePlayer.initialLog}
      runPersistence={activePlayer.persistence}
      presentationRecorder={activePlayer.recorder}
      facilitatedModeState={activePlayer.modeState}
      interactionMode="presenter-controlled"
      presentationPreferencePolicy="browser-local"
      onNodeChange={observeNode}
      onConfirmedProjection={publishProjection}
      onAudienceView={publishAudienceView}
      showNavigation={false}
      showResultExport={false}
      allowReplay={false}
    />
  {:else}
    <main class="mx-auto max-w-2xl px-5 py-12">
      <h1 class="text-xl font-semibold">
        {phase === 'preparing' ? 'Preparing participant' : 'Waiting for presenter'}
      </h1>
      <p class="text-muted mt-3 text-sm">{statusText}</p>
    </main>
  {/if}
</div>
