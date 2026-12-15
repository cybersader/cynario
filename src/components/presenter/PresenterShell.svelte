<script lang="ts">
  import { sessionStarted } from '@/lib/telemetry/milestones';
  import ReviewIcon from '../scenario-detail/RunReviewIcon.svelte';
  import { bindDecisionArrowFocus } from '@/lib/slides/keyboard';
  import { onMount, tick } from 'svelte';
  import Markdown from '../Markdown.svelte';
  import ParticipantProjection from './ParticipantProjection.svelte';
  import SlidesCollection from './SlidesCollection.svelte';
  import RuntimeDisplayControl from '../RuntimeDisplayControl.svelte';
  import AudienceSharePanel from './AudienceSharePanel.svelte';
  import {
    createAudienceHostSession,
    type AudienceHostContext,
    type AudienceHostSession,
    type AudienceHostState,
    type AudienceInvite,
  } from '@/lib/presentation/audience';
  import AiFacilitationPanel from './AiFacilitationPanel.svelte';
  import PresenterWorldReference from './PresenterWorldReference.svelte';
  import PresenterModule from './PresenterModule.svelte';
  import {
    defaultPresenterModules,
    movePresenterModule,
    PRESENTER_MODULE_LABELS,
    readPresenterModules,
    savePresenterModules,
    type PresenterModuleId,
    type PresenterModulesV1,
  } from '@/lib/presentation/presenterModules';
  import PresenterSectionCopyDialog from './PresenterSectionCopyDialog.svelte';
  import type { PresenterSectionCopyKind } from '@/lib/presentation/facilitatorScenarioContext';
  import { ConfirmDialog } from '@/lib/ui';
  import { getScenario } from '@/lib/storage';
  import type { Scenario } from '@/types/scenario';
  import {
    bindPresenterReloadSession,
    clearPresenterReloadSession,
    focusParticipantWindow,
    issueParticipantLaunchTicket,
    navigateReservedParticipantWindow,
    parsePresenterLaunch,
    participantManualFallback,
    readPresenterReloadSession,
    reserveParticipantWindow,
    type ParticipantWindowLike,
    type PresenterLaunchTicketV1,
    type ReservedParticipantWindow,
  } from '@/lib/presentation/presenterLaunch';
  import {
    presentationCurrentRunStorageKey,
    readPresentationRunSelection,
    type PresentationRunSelection,
  } from '@/lib/presentation/presentationCurrent';
  import {
    createFacilitatedPresentationRun,
    openPresentationTimer,
    resolveUsablePresentationRun,
    samePresentationRunBinding,
    type PresentationTimerController,
    type PresenterStorageLike,
    type UsablePresentationRunResult,
  } from '@/lib/presentation/presenterSession';
  import {
    presentationRunBinding,
    readPresentationRun,
    type PresentationEvent,
    type PresentationEventLog,
    type PresentationRunBinding,
  } from '@/lib/presentation/presentationEventLog';
  import {
    clearPresenterWindowCheckpoint,
    createPresenterWindowController,
    type PresenterConnectionState,
    type PresenterParticipantWindow,
    type PresenterWindowController,
    type PresenterWindowControllerOptions,
    type PresenterWindowControllerState,
    type PresenterWindowMessageTarget,
  } from '@/lib/presentation/presenterWindowController';
  import { sanitizePresentationFormattingHtml } from '@/lib/presentation/semanticPreview';
  import {
    PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES,
    type PlayerConfirmedProjection,
  } from '@/lib/presentation/presenterProtocol';
  import { buildSlidesPresenterCollection } from '@/lib/slides/presenterCollection';
  import type { SlidesPosition } from '@/lib/slides/presenterAdapter';
  import { parseDeck } from '@/lib/slides/parseDeck';
  import SlidesNavigation from '../SlidesNavigation.svelte';
  import type { FacilitationRunCoordinate } from '@/lib/presentation/facilitationContracts';
  import {
    projectPresenterDisplay,
    readPresenterDisplay,
    updatePresenterDisplay,
    type PresenterDisplayV1,
  } from '@/lib/presentation/presenterDisplay';

  type UsableRun = Extract<UsablePresentationRunResult, { status: 'usable' }>;
  type LaunchIntent = 'reopen' | 'new';
  type ShellPhase = 'loading' | 'ready' | 'launching' | 'popup-blocked' | 'invalidated' | 'fatal';

  interface ShellLifecycleEvent {
    key?: string | null;
    storageArea?: PresenterStorageLike | null;
  }

  interface ShellEventTarget {
    addEventListener(type: string, listener: (event: ShellLifecycleEvent) => void): void;
    removeEventListener(type: string, listener: (event: ShellLifecycleEvent) => void): void;
  }

  interface ShellVisibilityTarget extends ShellEventTarget {
    readonly visibilityState: string;
  }

  interface ShellEnvironment {
    search: string;
    origin: string;
    messageTarget: PresenterWindowMessageTarget;
    lifecycleTarget: ShellEventTarget;
    visibilityTarget: ShellVisibilityTarget;
    localStorage: PresenterStorageLike | null;
    sessionStorage: PresenterStorageLike | null;
    setInterval(handler: () => void, delayMs: number): unknown;
    clearInterval(handle: unknown): void;
    now(): string;
  }

  interface ShellServices {
    parseLaunch: typeof parsePresenterLaunch;
    loadScenario: (scenarioId: string) => Scenario | null | undefined;
    bindingForScenario: typeof presentationRunBinding;
    resolveRun: typeof resolveUsablePresentationRun;
    createRun: typeof createFacilitatedPresentationRun;
    issueTicket: typeof issueParticipantLaunchTicket;
    bindReload: typeof bindPresenterReloadSession;
    readReload: typeof readPresenterReloadSession;
    reserveWindow: typeof reserveParticipantWindow;
    focusWindow: typeof focusParticipantWindow;
    navigateWindow: typeof navigateReservedParticipantWindow;
    manualFallback: typeof participantManualFallback;
    clearControllerCheckpoint: typeof clearPresenterWindowCheckpoint;
    createController: typeof createPresenterWindowController;
    createAudienceSession: typeof createAudienceHostSession;
    openTimer: typeof openPresentationTimer;
    readEvents: typeof readPresentationRun;
  }

  interface PreparedLaunch {
    ticket: PresenterLaunchTicketV1;
    destination: string;
    run: UsableRun;
    intent: LaunchIntent;
  }

  let {
    environment,
    services,
  }: {
    environment?: ShellEnvironment;
    services?: Partial<ShellServices>;
  } = $props();

  const productionServices: ShellServices = {
    parseLaunch: parsePresenterLaunch,
    loadScenario: getScenario,
    bindingForScenario: presentationRunBinding,
    resolveRun: resolveUsablePresentationRun,
    createRun: createFacilitatedPresentationRun,
    issueTicket: issueParticipantLaunchTicket,
    bindReload: bindPresenterReloadSession,
    readReload: readPresenterReloadSession,
    reserveWindow: reserveParticipantWindow,
    focusWindow: focusParticipantWindow,
    navigateWindow: navigateReservedParticipantWindow,
    manualFallback: participantManualFallback,
    clearControllerCheckpoint: clearPresenterWindowCheckpoint,
    createController: createPresenterWindowController,
    createAudienceSession: createAudienceHostSession,
    openTimer: openPresentationTimer,
    readEvents: readPresentationRun,
  };
  const service = $derived<ShellServices>({ ...productionServices, ...services });

  let phase = $state<ShellPhase>('loading');
  let scenario = $state<Scenario | null>(null);
  let binding = $state<PresentationRunBinding | null>(null);
  let currentRun = $state<UsableRun | null>(null);
  let runIssue = $state<string | null>(null);
  let projection = $state<PlayerConfirmedProjection | null>(null);
  let controllerState = $state<PresenterWindowControllerState | null>(null);
  let eventLog = $state<PresentationEventLog | null>(null);
  let eventIssue = $state<string | null>(null);
  let timerController = $state.raw<PresentationTimerController | null>(null);
  let timerState = $state<ReturnType<PresentationTimerController['snapshot']> | null>(null);
  let timerIssue = $state<string | null>(null);
  let timerNow = $state('');
  let timerInterval: unknown = null;
  let participantWindow = $state.raw<ParticipantWindowLike | null>(null);
  let preparedLaunch = $state<PreparedLaunch | null>(null);
  let manualDestination = $state<string | null>(null);
  let launchIntent: LaunchIntent | null = null;
  let confirmNew = $state(false);
  let controller = $state.raw<PresenterWindowController | null>(null);
  let controllerStopped = false;
  let timerReleased = false;
  let stopped = false;
  let generation = 0;
  let controllerGeneration = 0;
  let mountedEnvironment: ShellEnvironment | null = null;
  let facilitationStorage = $state.raw<PresenterStorageLike | null>(null);
  let presenterDisplay = $state<PresenterDisplayV1>({ v: 1 });
  let activeSelection = $state.raw<PresentationRunSelection | null>(null);
  let aiFacilitationOpen = $state(false);
  let facilitationPrepared = $state(false);
  let sectionCopyKind = $state<PresenterSectionCopyKind | null>(null);
  let compactWorkspace = $state(true);
  let presenterModules = $state<PresenterModulesV1>(defaultPresenterModules());
  let moduleSaveFailed = $state(false);
  let moduleSettingsButton = $state<HTMLButtonElement | null>(null);
  let moduleSettingsOpen = $state(false);
  const availableModuleIds = $derived(
    presenterModules.modules
      .filter((module) => module.id !== 'notes' || !!currentSubslideNote || !!presenterNotes)
      .map((module) => module.id)
  );
  const visibleModules = $derived(
    presenterModules.modules.filter(
      (module) => !module.hidden && availableModuleIds.includes(module.id)
    )
  );

  function persistModules(next: PresenterModulesV1, reset = false): void {
    presenterModules = next;
    moduleSaveFailed = !savePresenterModules(mountedEnvironment?.localStorage ?? null, next, reset);
  }

  function changeModule(id: PresenterModuleId, field: 'hidden' | 'collapsed'): void {
    persistModules({
      v: 1,
      modules: presenterModules.modules.map((module) =>
        module.id === id ? { ...module, [field]: !module[field] } : { ...module }
      ),
    });
    if (field === 'hidden')
      void tick().then(() => moduleSettingsButton?.focus({ preventScroll: true }));
  }

  function moveModule(id: PresenterModuleId, direction: -1 | 1): void {
    const focused = document.activeElement;
    persistModules(movePresenterModule(presenterModules, id, direction, availableModuleIds));
    void tick().then(() => {
      if (!(focused instanceof HTMLButtonElement) || !focused.isConnected) return;
      if (!focused.disabled) focused.focus({ preventScroll: true });
      else
        focused
          .closest('[data-presenter-module]')
          ?.querySelector<HTMLButtonElement>('button[aria-expanded]')
          ?.focus({ preventScroll: true });
    });
  }
  let workspaceMain = $state<HTMLElement | null>(null);
  let audiencePanelOpen = $state(false);
  let audienceSession: AudienceHostSession | null = null;
  let audienceUnsubscribe: (() => void) | null = null;
  let audienceNonce: string | null = null;
  let audienceState = $state.raw<AudienceHostState>({ status: 'idle' });
  let audienceInvite = $state.raw<AudienceInvite | null>(null);
  let audienceOrigin = $state('');
  let audienceRestartRequired = $state(false);

  function audienceContext(): AudienceHostContext | null {
    if (
      stopped ||
      phase !== 'ready' ||
      !scenario ||
      !currentRun ||
      !participantWindow ||
      !audienceNonce ||
      !controller ||
      controllerState?.connection !== 'connected' ||
      !controllerState.fullSnapshotReceived ||
      !projection ||
      runFailed
    )
      return null;
    return {
      scenario,
      runId: currentRun.pointer.runId,
      nonce: audienceNonce,
      participantWindow: participantWindow as Window,
    };
  }

  function invalidateAudienceSource(clearBinding = true): void {
    audienceInvite = null;
    if (clearBinding) audienceNonce = null;
    if (audienceState.status === 'sharing' || audienceState.status === 'starting') {
      audienceRestartRequired = true;
      audienceSession?.invalidateSource();
    }
  }

  async function audienceAction(action: 'start' | 'stop' | 'replace'): Promise<void> {
    const session = audienceSession;
    if (!session || stopped) return;
    if (action !== 'start') audienceInvite = null;
    if (action === 'start') await session.start();
    else if (action === 'stop') await session.stop();
    else await session.replaceLink();
    if (!stopped && audienceSession === session) {
      audienceInvite = audienceState.status === 'sharing' ? session.getInvite() : null;
      if (audienceInvite) audienceRestartRequired = false;
    }
  }

  const confirmedNode = $derived(
    scenario && projection
      ? (scenario.nodes.find((node) => node.id === projection!.sceneId) ?? null)
      : null
  );
  const presenterNotes = $derived(confirmedNode?.data.presenterNotes?.trim() ?? '');
  const perspective = $derived(confirmedNode?.data.perspectiveContext?.trim() ?? '');
  const pending = $derived(controllerState?.pendingCommandId !== null && controllerState !== null);
  const historyIncomplete = $derived(
    (eventLog !== null && eventLog.incomplete !== null) ||
      projection?.presentationEvents.incomplete === true
  );
  const sectionCopyContext = $derived({
    runId: currentRun?.pointer.runId ?? activeSelection?.runId ?? null,
    sceneId: projection?.sceneId ?? null,
    historyIncomplete,
  });
  const runFailed = $derived(
    projection?.persistence.status === 'failed' ||
      controllerState?.lastCommandRejection === 'persistence-failed' ||
      historyIncomplete ||
      eventIssue !== null ||
      timerIssue !== null ||
      timerState?.status === 'failed'
  );
  const commandsEnabled = $derived(
    phase === 'ready' &&
      !confirmNew &&
      !facilitationPrepared &&
      !!controller &&
      controllerState?.connection === 'connected' &&
      controllerState.fullSnapshotReceived &&
      controllerState.pendingCommandId === null &&
      !!projection &&
      !runFailed
  );
  const facilitationTransferReady = $derived(
    phase === 'ready' &&
      !confirmNew &&
      !!controller &&
      controllerState?.connection === 'connected' &&
      controllerState.fullSnapshotReceived &&
      controllerState.pendingCommandId === null &&
      !!projection &&
      !runFailed &&
      facilitationCoordinate !== null
  );
  const facilitationReadiness = $derived.by(
    (): {
      reason: string;
      label?: string;
      action?: 'workspace' | 'retry' | 'focus' | 'cancel-confirmation';
    } => {
      if (phase === 'loading')
        return {
          reason:
            'Presenter is loading the saved Scenario and exact current run. Wait for local checks.',
        };
      if (phase === 'invalidated' || phase === 'fatal')
        return {
          reason: runIssue || 'The exact current presentation is unavailable. Nothing was reset.',
          label: 'Review Presenter status',
          action: 'workspace',
        };
      if (runFailed)
        return {
          reason:
            'Exact-run persistence, timer or shown-history records cannot be verified. Transfer is blocked; do not reconstruct or reset the run.',
          label: 'Review exact-run status',
          action: 'workspace',
        };
      if (confirmNew)
        return {
          reason:
            'A Start new presentation confirmation is pending. Cancel it to keep working with this current run.',
          label: 'Keep current presentation',
          action: 'cancel-confirmation',
        };
      if (phase === 'launching')
        return {
          reason:
            'The participant launch is in progress. Wait for its connection and confirmed projection.',
        };
      if (phase === 'popup-blocked')
        return {
          reason:
            'The participant window could not be opened or focused. Allow popups, then retry or use the existing manual launch controls.',
          label: 'Review participant recovery',
          action: 'workspace',
        };
      if (!controller || !controllerState)
        return {
          reason: currentRun
            ? 'No participant is claimed in this Presenter tab. Reopen the existing presentation from participant controls, or prepare without a participant.'
            : 'No live presentation or participant is open. Use participant controls to start one, or prepare without a participant.',
          label: 'Review participant controls',
          action: 'workspace',
        };
      const connection = controllerState.connection;
      if (connection !== 'connected') {
        const descriptions: Record<Exclude<PresenterConnectionState, 'connected'>, string> = {
          connecting: 'The participant is connecting. Wait for its claim and confirmed projection.',
          reconnecting:
            'The participant is reconnecting. Wait for confirmation; retained prepared bytes stay in this tab.',
          'heartbeat-lost':
            'The participant heartbeat was lost. Bring the existing participant window forward and wait for confirmation.',
          closed:
            'The participant window is closed. Reopen the existing presentation from participant controls.',
          'navigated-away':
            'The participant navigated away. Reopen the existing presentation from participant controls.',
          'protocol-error':
            'The participant protocol could not be verified. Review participant status; no run was reset.',
          'popup-blocked':
            'The participant window could not be opened. Review the existing popup recovery controls.',
        };
        const focusable =
          !!participantWindow && !participantSessionTerminal && connection !== 'protocol-error';
        return {
          reason: descriptions[connection],
          label: focusable ? 'Focus participant' : 'Review participant controls',
          action: focusable ? 'focus' : 'workspace',
        };
      }
      if (pending)
        return {
          reason:
            'A participant command is awaiting acknowledgement. Wait for the confirmed result before preparing or copying.',
          label: 'Focus participant',
          action: 'focus',
        };
      if (!controllerState.fullSnapshotReceived || !projection)
        return {
          reason:
            'The participant is connected, but a complete confirmed projection has not arrived. Wait for that snapshot.',
          label: 'Focus participant',
          action: 'focus',
        };
      if (facilitationCoordinate === null)
        return {
          reason:
            'The confirmed projection and durable Play, Mode, timer and shown-history coordinates are not yet mutually consistent. Transfer stays blocked; review the exact-run status.',
          label: 'Review exact-run status',
          action: 'workspace',
        };
      return { reason: '' };
    }
  );

  function recoverFacilitation(): void {
    const action = facilitationReadiness.action;
    if (action === 'focus') focusParticipant();
    else if (action === 'cancel-confirmation') confirmNew = false;
    else if (action === 'workspace') {
      aiFacilitationOpen = false;
      void tick().then(() => workspaceMain?.focus({ preventScroll: true }));
    }
  }

  const timerActionsEnabled = $derived(
    (phase === 'ready' || phase === 'popup-blocked') &&
      !confirmNew &&
      !facilitationPrepared &&
      !!timerController &&
      timerState?.status === 'durable' &&
      !runFailed
  );
  let decisionKeyboardScope = $state<HTMLElement>();
  $effect(() => {
    if (
      decisionKeyboardScope &&
      commandsEnabled &&
      projection?.sceneMode === 'decision' &&
      !confirmNew &&
      !aiFacilitationOpen &&
      !moduleSettingsOpen &&
      !audiencePanelOpen
    )
      return bindDecisionArrowFocus(decisionKeyboardScope, 'button[data-presenter-choice]');
  });
  const visibleChoices = $derived(
    projection?.sceneMode === 'decision' ||
      (projection?.sceneMode === 'slides' &&
        projection.modeAdapter?.mode === 'slides' &&
        projection.modeAdapter.status === 'available')
      ? projection.choices
      : []
  );
  const slidesAdapter = $derived(
    projection?.modeAdapter?.mode === 'slides' ? projection.modeAdapter : null
  );
  const presenterDisplayAvailable = $derived(
    projection?.sceneMode === 'decision' || slidesAdapter?.status === 'available'
  );
  const presenterDisplayStyle = $derived(projectPresenterDisplay(presenterDisplay));
  const slidesCollection = $derived.by(() => {
    if (
      !confirmedNode ||
      confirmedNode.data.sceneMode !== 'slides' ||
      projection?.sceneMode !== 'slides'
    ) {
      return null;
    }
    return buildSlidesPresenterCollection(confirmedNode.data.content);
  });
  const slidesNavigationDeck = $derived(
    confirmedNode?.data.sceneMode === 'slides' ? parseDeck(confirmedNode.data.content) : null
  );
  const currentSubslideNote = $derived(
    slidesAdapter?.status === 'available' && slidesAdapter.currentSpeakerNoteHtml !== null
      ? sanitizePresentationFormattingHtml(
          slidesAdapter.currentSpeakerNoteHtml,
          PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES
        )
      : null
  );
  const trail = $derived(eventLog?.events.slice(-10) ?? []);
  const elapsedMs = $derived(safeElapsedMs());
  const timerRunning = $derived(timerState?.timer.runningSince !== null && timerState !== null);
  const participantSessionTerminal = $derived(
    controllerState?.connection === 'closed' ||
      controllerState?.connection === 'navigated-away' ||
      controllerState?.connection === 'protocol-error'
  );
  const facilitationCoordinate = $derived.by((): FacilitationRunCoordinate | null => {
    if (
      !currentRun ||
      !projection ||
      !eventLog ||
      !timerState ||
      timerState.status !== 'durable' ||
      projection.persistence.status !== 'durable' ||
      eventLog.incomplete !== null ||
      eventLog.run.id !== currentRun.pointer.runId ||
      eventLog.run.revision !== projection.presentationEvents.revision ||
      eventLog.events.length !== projection.presentationEvents.count
    ) {
      return null;
    }
    return {
      binding: {
        scenarioId: currentRun.binding.scenarioId,
        schemaVersion: currentRun.binding.schemaVersion,
        scenarioModified: currentRun.binding.scenarioModified,
        contentFingerprint: currentRun.binding.contentFingerprint,
      },
      runId: currentRun.pointer.runId,
      sceneId: projection.sceneId,
      playRevision: projection.facilitatedRevision,
      modeStateRevision: projection.modeStateRevision,
      timerRevision: timerState.timer.revision,
      eventRevision: eventLog.run.revision,
      eventCursor: eventLog.events.at(-1)?.seq ?? 0,
    };
  });

  function browserStorage(kind: 'localStorage' | 'sessionStorage'): PresenterStorageLike | null {
    try {
      return window[kind];
    } catch {
      return null;
    }
  }

  function browserEnvironment(): ShellEnvironment {
    return {
      search: window.location.search,
      origin: window.location.origin,
      messageTarget: window,
      lifecycleTarget: window as unknown as ShellEventTarget,
      visibilityTarget: document as unknown as ShellVisibilityTarget,
      localStorage: browserStorage('localStorage'),
      sessionStorage: browserStorage('sessionStorage'),
      setInterval: (handler, delayMs) => window.setInterval(handler, delayMs),
      clearInterval: (handle) => window.clearInterval(handle as number),
      now: () => new Date().toISOString(),
    };
  }

  function updatePresenterWidth(
    width: NonNullable<PresenterDisplayV1['decision']>['width'] | null
  ): void {
    presenterDisplay = updatePresenterDisplay(
      mountedEnvironment?.sessionStorage ?? null,
      presenterDisplay,
      { width }
    );
  }

  function updatePresenterDensity(
    density: NonNullable<PresenterDisplayV1['decision']>['density'] | null
  ): void {
    presenterDisplay = updatePresenterDisplay(
      mountedEnvironment?.sessionStorage ?? null,
      presenterDisplay,
      { density }
    );
  }

  function selectionMatchesRun(selection: PresentationRunSelection, run: UsableRun): boolean {
    return (
      selection.scenarioId === run.binding.scenarioId &&
      selection.runId === run.pointer.runId &&
      samePresentationRunBinding(selection.binding, run.binding)
    );
  }

  function captureCurrentSelection(run: UsableRun): boolean {
    const selected = readPresentationRunSelection(
      run.binding.scenarioId,
      mountedEnvironment?.localStorage ?? null
    );
    if (selected.status !== 'ok' || !selectionMatchesRun(selected.selection, run)) return false;
    activeSelection = selected.selection;
    return true;
  }

  function clearMatchingPresenterSession(selection: PresentationRunSelection | null): void {
    const target = mountedEnvironment?.sessionStorage ?? null;
    const reload = service.readReload(target);
    if (reload.status !== 'ok' || reload.binding.scenarioId !== scenario?.id) return;
    if (
      selection &&
      (reload.binding.runId !== selection.runId ||
        !samePresentationRunBinding(reload.binding.binding, selection.binding))
    ) {
      return;
    }
    clearPresenterReloadSession(target);
    service.clearControllerCheckpoint(target);
  }

  function stopController(reason: 'closed' | 'unload' = 'closed'): void {
    if (!controller || controllerStopped) return;
    controllerStopped = true;
    controller.stop(reason);
  }

  function invalidateControllerOwnership(reason: 'closed' | 'unload' = 'closed'): void {
    invalidateAudienceSource();
    controllerGeneration += 1;
    stopController(reason);
    controller = null;
    controllerState = null;
  }

  function releaseTimer(unload = true): void {
    if (timerInterval !== null && mountedEnvironment) {
      mountedEnvironment.clearInterval(timerInterval);
      timerInterval = null;
    }
    if (timerController && unload && !timerReleased) {
      timerReleased = true;
      timerController.unload(mountedEnvironment?.now());
    }
    timerController = null;
    timerState = null;
  }

  function invalidatePresentation(): void {
    if (stopped || phase === 'invalidated') return;
    const selection = activeSelection;
    generation += 1;
    invalidateControllerOwnership('closed');
    releaseTimer(false);
    currentRun = null;
    projection = null;
    eventLog = null;
    eventIssue = null;
    timerIssue = null;
    preparedLaunch = null;
    manualDestination = null;
    participantWindow = null;
    confirmNew = false;
    aiFacilitationOpen = false;
    facilitationPrepared = false;
    clearMatchingPresenterSession(selection);
    activeSelection = null;
    phase = 'invalidated';
    runIssue =
      'This presentation is no longer current. This Presenter window remains open but is locked. Return to Scenario Home to review or start the current presentation.';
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

  function teardown(): void {
    if (stopped) return;
    stopped = true;
    generation += 1;
    invalidateControllerOwnership('unload');
    audienceUnsubscribe?.();
    audienceUnsubscribe = null;
    const session = audienceSession;
    audienceSession = null;
    audienceInvite = null;
    audiencePanelOpen = false;
    if (session) void session.dispose().catch(() => {});
    releaseTimer(true);
  }

  function fail(message: string): void {
    if (stopped) return;
    invalidateAudienceSource();
    phase = 'fatal';
    runIssue = message;
  }

  function runIssueText(
    result: Exclude<UsablePresentationRunResult, { status: 'usable' }>
  ): string {
    if (result.status === 'none') return 'No facilitated presentation has been started yet.';
    const label = result.reason.replaceAll('-', ' ');
    return `The current presentation run is unavailable (${label}). Preserved data was not changed.`;
  }

  async function loadEntry(currentEnvironment: ShellEnvironment): Promise<void> {
    const loadGeneration = ++generation;
    const parsed = service.parseLaunch(currentEnvironment.search);
    if (!parsed.scenarioId) {
      fail('This presenter link is invalid. Return to Scenario Home and try again.');
      return;
    }
    const loaded = service.loadScenario(parsed.scenarioId);
    if (!loaded) {
      fail('This Scenario is missing or unavailable. Return to Scenario Home.');
      return;
    }
    scenario = loaded;
    aiFacilitationOpen = parsed.openAiFacilitation === true;

    let exactBinding: PresentationRunBinding;
    try {
      exactBinding = await service.bindingForScenario(loaded);
    } catch {
      fail('This Scenario revision could not be verified safely.');
      return;
    }
    if (stopped || loadGeneration !== generation) return;
    binding = exactBinding;

    const ownReload = service.readReload(currentEnvironment.sessionStorage);
    const hasOwnReload = ownReload.status === 'ok' && ownReload.binding.scenarioId === loaded.id;
    const resolved = await service.resolveRun(loaded);
    if (stopped || loadGeneration !== generation) return;
    if (resolved.status === 'usable') {
      if (
        (hasOwnReload && !sessionMatchesRun(ownReload.binding, resolved)) ||
        !captureCurrentSelection(resolved)
      ) {
        invalidatePresentation();
        return;
      }
      currentRun = resolved;
      eventLog = resolved.eventLog;
      runIssue = null;
      openRunTimer(resolved);
    } else {
      if (hasOwnReload) {
        invalidatePresentation();
        return;
      }
      currentRun = null;
      eventLog = null;
      runIssue = runIssueText(resolved);
    }
    phase = 'ready';
  }

  function openRunTimer(run: UsableRun): boolean {
    releaseTimer(true);
    timerIssue = null;
    let opened: ReturnType<typeof openPresentationTimer>;
    try {
      opened = service.openTimer(run.binding.scenarioId, run.pointer.runId);
    } catch {
      timerIssue = 'The presentation timer controller failed to open.';
      runIssue = timerIssue;
      return false;
    }
    if (opened.status !== 'ok') {
      timerIssue = `The presentation timer is unavailable (${opened.status.replaceAll('-', ' ')}).`;
      runIssue = timerIssue;
      return false;
    }

    let snapshot: ReturnType<PresentationTimerController['snapshot']>;
    try {
      snapshot = opened.controller.snapshot();
    } catch {
      timerIssue = 'The presentation timer controller could not be read safely.';
      runIssue = timerIssue;
      return false;
    }
    if (snapshot.status !== 'durable') {
      timerIssue = `The presentation timer controller failed (${snapshot.reason ?? 'unknown'}).`;
      runIssue = timerIssue;
      return false;
    }

    const openedAt = mountedEnvironment?.now() ?? new Date().toISOString();
    try {
      opened.controller.elapsedMs(openedAt);
    } catch {
      timerIssue = 'The presentation timer controller could not be read safely.';
      runIssue = timerIssue;
      return false;
    }

    timerController = opened.controller;
    timerReleased = false;
    timerState = snapshot;
    timerNow = openedAt;
    if (mountedEnvironment) {
      timerInterval = mountedEnvironment.setInterval(() => {
        if (stopped || !timerController) return;
        const nextNow = mountedEnvironment?.now() ?? timerNow;
        try {
          timerController.elapsedMs(nextNow);
          timerNow = nextNow;
        } catch {
          timerIssue = 'The presentation timer controller failed during display refresh.';
          runIssue = timerIssue;
        }
      }, 1_000);
    }
    return true;
  }

  function sessionMatchesRun(
    candidate: Pick<PresenterLaunchTicketV1, 'scenarioId' | 'runId' | 'binding' | 'expectedOrigin'>,
    run: UsableRun
  ): boolean {
    return !!(
      mountedEnvironment &&
      candidate.scenarioId === run.binding.scenarioId &&
      candidate.runId === run.pointer.runId &&
      candidate.expectedOrigin === mountedEnvironment.origin &&
      samePresentationRunBinding(candidate.binding, run.binding)
    );
  }

  function reusableSessionNonce(run: UsableRun): string | null {
    if (preparedLaunch && sessionMatchesRun(preparedLaunch.ticket, run)) {
      return preparedLaunch.ticket.sessionNonce;
    }
    const read = service.readReload(mountedEnvironment?.sessionStorage ?? null);
    return read.status === 'ok' && sessionMatchesRun(read.binding, run)
      ? read.binding.sessionNonce
      : null;
  }

  function issueTicketForRun(run: UsableRun, sessionNonce: string | null) {
    if (!mountedEnvironment) return { status: 'unavailable' as const };
    return service.issueTicket(
      {
        scenarioId: run.binding.scenarioId,
        runId: run.pointer.runId,
        binding: run.binding,
        expectedOrigin: mountedEnvironment.origin,
        ...(sessionNonce ? { sessionNonce } : {}),
      },
      mountedEnvironment.localStorage
    );
  }

  function beginNewConfirmation(): void {
    if (phase !== 'ready' || facilitationPrepared) return;
    confirmNew = true;
  }

  function reserveForLaunch(intent: LaunchIntent): void {
    if (
      !scenario ||
      !binding ||
      phase === 'launching' ||
      (intent === 'reopen' &&
        (!timerController || timerIssue !== null || timerState?.status !== 'durable'))
    )
      return;
    const freshProtocolSession = intent === 'reopen' && participantSessionTerminal;
    launchIntent = intent;
    confirmNew = false;
    phase = 'launching';
    const reservation = service.reserveWindow();
    if (reservation.status === 'reserved') {
      participantWindow = reservation.window;
      service.focusWindow(reservation.window);
    } else {
      participantWindow = null;
      phase = 'popup-blocked';
    }
    invalidateControllerOwnership('closed');
    if (intent === 'new') {
      releaseTimer(true);
      preparedLaunch = null;
      manualDestination = null;
    }
    const launchGeneration = ++generation;
    void prepareLaunch(
      intent,
      reservation.status === 'reserved' ? reservation : null,
      launchGeneration,
      freshProtocolSession
    );
  }

  async function prepareLaunch(
    intent: LaunchIntent,
    reservation: ReservedParticipantWindow | null,
    launchGeneration: number,
    freshProtocolSession: boolean
  ): Promise<void> {
    if (!scenario || !binding || !mountedEnvironment) return;
    phase = reservation ? 'launching' : 'popup-blocked';
    const activeScenario = scenario;
    let run: UsableRun;

    if (intent === 'new') {
      const created = await service.createRun(activeScenario);
      if (stopped || launchGeneration !== generation) return;
      if (created.status !== 'created') {
        fail(`A new presentation could not be started (${created.status.replaceAll('-', ' ')}).`);
        return;
      }
      const resolved = await service.resolveRun(activeScenario);
      if (stopped || launchGeneration !== generation) return;
      if (resolved.status !== 'usable' || resolved.pointer.runId !== created.pointer.runId) {
        fail('The new presentation could not be resolved safely.');
        return;
      }
      run = resolved;
    } else {
      const resolved = await service.resolveRun(activeScenario);
      if (stopped || launchGeneration !== generation) return;
      if (
        resolved.status !== 'usable' ||
        !currentRun ||
        resolved.pointer.runId !== currentRun.pointer.runId
      ) {
        fail('The presentation run changed before it could be reopened.');
        return;
      }
      run = resolved;
    }

    if (!captureCurrentSelection(run)) {
      invalidatePresentation();
      return;
    }
    currentRun = run;
    eventLog = run.eventLog;
    if (intent === 'new') {
      presenterStarted = false;
      projection = null;
      eventIssue = null;
    }
    if (!openRunTimer(run)) {
      phase = 'ready';
      return;
    }

    const reusableNonce =
      intent === 'reopen' && !freshProtocolSession ? reusableSessionNonce(run) : null;
    const issued = issueTicketForRun(run, reusableNonce);
    if (issued.status !== 'issued') {
      fail(`The participant launch could not be prepared (${issued.status.replaceAll('-', ' ')}).`);
      return;
    }
    if (
      reusableNonce === null &&
      !service.clearControllerCheckpoint(mountedEnvironment.sessionStorage)
    ) {
      fail('The presenter command session could not be initialized safely.');
      return;
    }
    if (
      !service.bindReload(
        issued.ticket,
        mountedEnvironment.sessionStorage,
        mountedEnvironment.now()
      )
    ) {
      fail('This presenter tab could not save its reload session.');
      return;
    }

    preparedLaunch = { ticket: issued.ticket, destination: issued.url, run, intent };
    manualDestination = issued.url;
    runIssue = null;

    if (!reservation) {
      phase = 'popup-blocked';
      return;
    }
    finishWindowLaunch(reservation, preparedLaunch);
  }

  let presenterStarted = false;
  function finishWindowLaunch(
    reservation: ReservedParticipantWindow,
    launch: PreparedLaunch
  ): void {
    if (!mountedEnvironment) return;
    if (!timerController || timerIssue !== null || timerState?.status !== 'durable') {
      timerIssue ??= 'The presentation timer controller is unavailable.';
      phase = 'ready';
      return;
    }
    if (!service.navigateWindow(reservation, launch.destination)) {
      phase = 'popup-blocked';
      return;
    }
    const participant = reservation.window as ParticipantWindowLike & PresenterParticipantWindow;
    if (typeof participant.postMessage !== 'function') {
      phase = 'popup-blocked';
      return;
    }

    invalidateControllerOwnership('closed');
    const ownerGeneration = ++controllerGeneration;
    const nextController = service.createController({
      binding: {
        scenarioId: launch.ticket.scenarioId,
        runId: launch.ticket.runId,
        sessionNonce: launch.ticket.sessionNonce,
      },
      expectedOrigin: launch.ticket.expectedOrigin,
      participantWindow: participant,
      messageTarget: mountedEnvironment.messageTarget,
      checkpointStorage: mountedEnvironment.sessionStorage,
      onStateChange: (state) => {
        if (stopped || ownerGeneration !== controllerGeneration) return;
        controllerState = state;
        if (!presenterStarted && state.connection === 'connected' && state.fullSnapshotReceived) {
          presenterStarted = true;
          sessionStarted('presenter');
        }
        if (state.connection !== 'connected' || !state.fullSnapshotReceived) {
          // Losing local runtime authority ends the epoch; remote peer reconnects do not.
          // Retain these local launch coordinates only for a later explicit fresh Start.
          invalidateAudienceSource(false);
        }
      },
      onProjectionChange: (next) => {
        if (stopped || ownerGeneration !== controllerGeneration) return;
        projection = next;
        refreshEvents(launch.run, next);
      },
    } satisfies PresenterWindowControllerOptions);
    controller = nextController;
    controllerStopped = false;
    controllerState = nextController.getState();
    if (!nextController.start()) {
      invalidateControllerOwnership('closed');
      phase = 'popup-blocked';
      return;
    }
    participantWindow = reservation.window;
    audienceNonce = launch.ticket.sessionNonce;
    phase = 'ready';
  }

  function retryWindow(): void {
    if (!preparedLaunch) {
      if (launchIntent) reserveForLaunch(launchIntent);
      return;
    }
    if (
      !mountedEnvironment ||
      !timerController ||
      timerIssue !== null ||
      timerState?.status !== 'durable'
    )
      return;

    const issued = issueTicketForRun(preparedLaunch.run, preparedLaunch.ticket.sessionNonce);
    if (issued.status !== 'issued') {
      fail(`The participant retry could not be prepared (${issued.status.replaceAll('-', ' ')}).`);
      return;
    }
    if (
      !service.bindReload(
        issued.ticket,
        mountedEnvironment.sessionStorage,
        mountedEnvironment.now()
      )
    ) {
      fail('This presenter tab could not save its retry session.');
      return;
    }

    const refreshedLaunch: PreparedLaunch = {
      ...preparedLaunch,
      ticket: issued.ticket,
      destination: issued.url,
    };
    preparedLaunch = refreshedLaunch;
    manualDestination = issued.url;

    const reservation = service.reserveWindow();
    if (reservation.status !== 'reserved') {
      phase = 'popup-blocked';
      return;
    }
    participantWindow = reservation.window;
    service.focusWindow(reservation.window);
    finishWindowLaunch(reservation, refreshedLaunch);
  }

  function focusParticipant(): void {
    if (!service.focusWindow(participantWindow)) phase = 'popup-blocked';
  }

  function refreshEvents(run: UsableRun, expected: PlayerConfirmedProjection): void {
    let read: ReturnType<typeof readPresentationRun>;
    try {
      read = service.readEvents(run.binding.scenarioId, run.pointer.runId, run.binding);
    } catch {
      eventIssue = 'Presentation history refresh failed (unavailable). Commands are disabled.';
      return;
    }
    if (read.status !== 'ok') {
      eventIssue = `Presentation history refresh failed (${read.status.replaceAll('-', ' ')}). Commands are disabled.`;
      return;
    }

    const incomplete = read.log.incomplete !== null;
    if (
      read.log.run.id !== run.pointer.runId ||
      !samePresentationRunBinding(read.log.binding, run.binding) ||
      read.log.run.revision !== expected.presentationEvents.revision ||
      read.log.events.length !== expected.presentationEvents.count ||
      incomplete !== expected.presentationEvents.incomplete
    ) {
      eventIssue =
        'Presentation history does not match the confirmed participant snapshot. Commands are disabled.';
      return;
    }

    eventLog = read.log;
    eventIssue = incomplete ? 'Presentation history is incomplete. Commands are disabled.' : null;
  }

  function choose(outputId: string): void {
    if (!commandsEnabled || !projection) return;
    // A Slides Scene's end-of-deck choices travel as the existing slides exit command.
    if (projection.sceneMode === 'slides') controller?.slidesExit(projection.sceneId, outputId);
    else controller?.choose(outputId);
  }

  function continueRun(): void {
    if (commandsEnabled && projection?.canContinue) controller?.continue();
  }

  function backRun(): void {
    if (commandsEnabled && projection?.canBack) controller?.back();
  }

  function selectSlide(target: SlidesPosition): void {
    if (!commandsEnabled || slidesAdapter?.status !== 'available' || !projection) return;
    controller?.slidesNavigate(projection.sceneId, { ...target });
  }

  function exitSlides(): void {
    if (
      !commandsEnabled ||
      slidesAdapter?.status !== 'available' ||
      !slidesAdapter.exit?.enabled ||
      !projection
    )
      return;
    controller?.slidesExit(projection.sceneId, slidesAdapter.exit.outputId);
  }

  function updateTimer(action: 'start' | 'pause' | 'reset'): void {
    if (!timerActionsEnabled || !timerController || !mountedEnvironment) return;
    const at = mountedEnvironment.now();
    try {
      const saved = timerController[action](at);
      timerState = timerController.snapshot();
      timerNow = at;
      if (!saved || timerState.status !== 'durable') {
        timerIssue = 'The presentation timer could not be saved safely.';
        runIssue = timerIssue;
      }
    } catch {
      timerIssue = 'The presentation timer controller failed.';
      runIssue = timerIssue;
    }
  }

  function safeElapsedMs(): number {
    if (!timerController) return 0;
    try {
      return timerController.elapsedMs(timerNow || undefined);
    } catch {
      return 0;
    }
  }

  function formatElapsed(value: number): string {
    const seconds = Math.floor(Math.max(0, value) / 1_000);
    const hours = Math.floor(seconds / 3_600);
    const minutes = Math.floor((seconds % 3_600) / 60);
    const remainder = seconds % 60;
    return [hours, minutes, remainder].map((part) => String(part).padStart(2, '0')).join(':');
  }

  function eventText(event: PresentationEvent): string {
    const node = scenario?.nodes.find((candidate) => candidate.id === event.data.sceneId);
    const title = node?.data.title || event.data.sceneId;
    switch (event.type) {
      case 'scene.entered':
        return `Scene shown: ${title}`;
      case 'decision.shown':
        return `Decision shown: ${title} (${event.data.outputs.length} options)`;
      case 'slide.shown':
        return `Slide shown: ${title} (H${event.data.position.horizontal + 1} / V${event.data.position.vertical + 1}${event.data.position.step ? `, step ${event.data.position.step + 1}` : ''})`;
    }
  }

  function projectionConnection():
    | 'connecting'
    | 'connected'
    | 'reconnecting'
    | 'heartbeat-lost'
    | 'closed'
    | 'navigated-away'
    | 'protocol-error' {
    const value: PresenterConnectionState = controllerState?.connection ?? 'connecting';
    return value === 'popup-blocked' ? 'connecting' : value;
  }

  onMount(() => {
    mountedEnvironment = environment ?? browserEnvironment();
    audienceOrigin = mountedEnvironment.origin;
    audienceSession = service.createAudienceSession({ getContext: audienceContext });
    audienceUnsubscribe = audienceSession.subscribe((next) => {
      if (stopped) return;
      audienceState = next;
      audienceInvite = next.status === 'sharing' ? (audienceSession?.getInvite() ?? null) : null;
    });
    const audienceMessage = (event: unknown) =>
      audienceSession?.handleParticipantMessage(event as MessageEvent);
    mountedEnvironment.messageTarget.addEventListener('message', audienceMessage);
    facilitationStorage = mountedEnvironment.localStorage;
    presenterDisplay = readPresenterDisplay(mountedEnvironment.sessionStorage);
    presenterModules = readPresenterModules(mountedEnvironment.localStorage);
    const unload = () => teardown();
    const revalidate = () => revalidateCurrentSelection();
    const storageChanged = (event: ShellLifecycleEvent) => {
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
    void loadEntry(mountedEnvironment);
    return () => {
      mountedEnvironment?.messageTarget.removeEventListener('message', audienceMessage);
      mountedEnvironment?.lifecycleTarget.removeEventListener('beforeunload', unload);
      mountedEnvironment?.lifecycleTarget.removeEventListener('storage', storageChanged);
      mountedEnvironment?.lifecycleTarget.removeEventListener('focus', revalidate);
      mountedEnvironment?.lifecycleTarget.removeEventListener('pageshow', revalidate);
      mountedEnvironment?.visibilityTarget.removeEventListener(
        'visibilitychange',
        visibilityChanged
      );
      teardown();
      mountedEnvironment = null;
      facilitationStorage = null;
    };
  });
</script>

<div
  class="presenter-workspace bg-canvas text-fg flex min-w-0 max-w-full flex-col"
  class:compact-workspace={compactWorkspace}
  data-presenter-workspace-density={compactWorkspace ? 'compact' : 'comfortable'}
>
  <header
    class="border-border bg-surface flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
  >
    <div class="min-w-0">
      <a
        class="text-muted hover:text-fg inline-flex min-h-11 min-w-11 items-center text-sm"
        href={scenario ? `/scenarios/detail?id=${encodeURIComponent(scenario.id)}` : '/scenarios'}
      >
        Scenario Home
      </a>
      <h1 class="mt-1 truncate text-xl font-semibold">{scenario?.meta.title ?? 'Presenter'}</h1>
      <p class="text-muted mt-1 text-xs">
        Participant: {controllerState?.connection ??
          (phase === 'popup-blocked' ? 'popup blocked' : 'not open')}
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <button
        class="btn-secondary"
        type="button"
        aria-expanded={aiFacilitationOpen}
        aria-controls="ai-facilitation-heading"
        onclick={() => (aiFacilitationOpen = true)}
        data-open-ai-facilitation
      >
        AI facilitation{facilitationPrepared ? ', transfer waiting' : ''}
      </button>
      <button
        class="btn-secondary"
        type="button"
        aria-pressed={compactWorkspace}
        title="Spacing in this Presenter workspace only. Participant display and browser zoom are unchanged."
        onclick={() => (compactWorkspace = !compactWorkspace)}
        data-presenter-workspace-toggle>Compact workspace</button
      >
      <button
        class="btn-secondary"
        style:min-height="44px"
        type="button"
        aria-expanded={audiencePanelOpen}
        onclick={() => (audiencePanelOpen = true)}
        data-open-audience-share>Participant link</button
      >
      <RuntimeDisplayControl
        width={presenterDisplay.decision?.width ?? null}
        density={presenterDisplay.decision?.density ?? null}
        onWidthChange={updatePresenterWidth}
        onDensityChange={updatePresenterDensity}
        baselineLabel="Default"
        effectCopy="Only this Presenter tab. Presenter Display does not change the participant window, the Scenario, or the facilitated run."
        disabled={!presenterDisplayAvailable}
        disabledCopy="Presenter width and spacing apply to confirmed Decision bodies and Current/Next Slides text previews."
      />
      {#if participantWindow && !participantSessionTerminal}
        <button class="btn-secondary" type="button" onclick={focusParticipant}
          >Focus participant</button
        >
      {:else if phase === 'popup-blocked'}
        <button class="btn-secondary" type="button" onclick={retryWindow}
          >Retry participant window</button
        >
      {:else if currentRun}
        <button class="btn-secondary" type="button" onclick={() => reserveForLaunch('reopen')}
          >Reopen participant</button
        >
      {/if}
      {#if currentRun}
        {#if phase === 'ready' && !confirmNew && !facilitationPrepared && (projection ? projection.completion.complete : currentRun.completed)}
          <a
            class="btn-primary inline-flex min-h-11 items-center gap-2"
            target="_blank"
            rel="noopener noreferrer"
            href={`/scenarios/review?${new URLSearchParams({ id: currentRun.binding.scenarioId, expectedrun: currentRun.pointer.runId })}`}
            ><ReviewIcon name="review" />Review this run
            <span class="text-xs font-normal">(new tab)</span></a
          >
        {/if}
        <button
          class="btn-secondary"
          type="button"
          disabled={phase !== 'ready' || confirmNew || facilitationPrepared}
          onclick={beginNewConfirmation}>Start new presentation</button
        >
      {/if}
    </div>
  </header>

  <AudienceSharePanel
    open={audiencePanelOpen}
    state={audienceState}
    invite={audienceInvite}
    origin={audienceOrigin}
    contextCopy={audienceRestartRequired
      ? 'Previous sharing has ended. Reconnect the same-device participant and wait for a confirmed current view, then choose Start sharing for a new link. The old link will not resume.'
      : undefined}
    onstart={() => audienceAction('start')}
    onstop={() => audienceAction('stop')}
    onreplace={() => audienceAction('replace')}
    onclose={() => (audiencePanelOpen = false)}
  />

  <main
    bind:this={workspaceMain}
    data-slide-key-target
    tabindex="-1"
    class="workspace-main min-h-0 min-w-0 flex-1 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
  >
    {#if phase === 'loading'}
      <p class="text-muted">Preparing Presenter…</p>
    {:else if phase === 'fatal'}
      <section class="workspace-panel border-danger/40 bg-danger/5 rounded-xl border" role="alert">
        <h2 class="font-semibold">Presenter unavailable</h2>
        <p class="mt-2 text-sm">{runIssue}</p>
      </section>
    {:else if phase === 'invalidated'}
      <section
        class="workspace-panel border-warning/40 bg-warning/5 mx-auto max-w-3xl rounded-xl border"
        role="alert"
        data-presenter-invalidated
      >
        <h2 class="font-semibold">Presentation ended or changed</h2>
        <p class="mt-2 text-sm">{runIssue}</p>
        <a
          class="btn-secondary mt-4"
          href={scenario ? `/scenarios/detail?id=${encodeURIComponent(scenario.id)}` : '/scenarios'}
        >
          Return to Scenario Home
        </a>
      </section>
    {:else}
      <div class="workspace-columns mx-auto grid min-w-0 max-w-[100rem]">
        <div class="workspace-stack min-w-0">
          {#if !preparedLaunch && !controller}
            <section class="workspace-panel border-border bg-surface rounded-xl border">
              <h2 class="font-semibold">
                {currentRun ? 'Presentation ready to reopen' : 'Start presentation'}
              </h2>
              {#if runIssue}<p class="text-muted mt-2 text-sm">{runIssue}</p>{/if}
              <button
                class="btn-primary workspace-primary-action"
                type="button"
                disabled={!!currentRun &&
                  (!timerController || timerIssue !== null || timerState?.status !== 'durable')}
                onclick={() => reserveForLaunch(currentRun ? 'reopen' : 'new')}
              >
                {currentRun
                  ? 'Reopen presentation and open participant'
                  : 'Start presentation and open participant'}
              </button>
            </section>
          {/if}

          {#if confirmNew}
            <section
              class="workspace-panel border-warning/40 bg-warning/5 rounded-xl border"
              aria-label="Start new presentation confirmation"
            >
              <p class="font-medium">Start a new presentation run?</p>
              <p class="text-muted mt-1 text-sm">
                Existing presentation history will remain available on this device. If the timer is
                running, starting a new presentation saves its elapsed time to the previous run. You
                can review its surviving records from Scenario Home.
              </p>
              <div class="workspace-actions flex flex-wrap">
                <button class="btn-primary" type="button" onclick={() => reserveForLaunch('new')}
                  >Start new</button
                >
                <button class="btn-secondary" type="button" onclick={() => (confirmNew = false)}
                  >Cancel</button
                >
              </div>
            </section>
          {/if}

          {#if phase === 'popup-blocked'}
            <section
              class="workspace-panel border-warning/40 bg-warning/5 rounded-xl border"
              role="status"
            >
              <p class="font-medium">The participant window could not be opened.</p>
              <p class="text-muted mt-1 text-sm">Allow popups, use the manual link, then Retry.</p>
              <div class="workspace-actions flex flex-wrap">
                <button class="btn-secondary" type="button" onclick={retryWindow}>Retry</button>
                {#if manualDestination && service.manualFallback(manualDestination)}
                  <a
                    class="btn-secondary"
                    href={service.manualFallback(manualDestination)!.href}
                    target={service.manualFallback(manualDestination)!.target}
                    >Open participant manually</a
                  >
                {/if}
              </div>
            </section>
          {/if}

          <section
            class="workspace-panel border-border bg-surface rounded-xl border"
            bind:this={decisionKeyboardScope}
            aria-label="Presenter controls"
          >
            <h2 class="text-sm font-semibold">Participant controls</h2>
            {#if slidesAdapter?.status === 'available' && slidesNavigationDeck}
              <SlidesNavigation
                deck={slidesNavigationDeck}
                position={slidesAdapter.position}
                disabled={!commandsEnabled}
                pageShortcuts={!aiFacilitationOpen && !audiencePanelOpen && !moduleSettingsOpen}
                onSelect={selectSlide}
              />
            {/if}
            <div class="workspace-actions flex flex-wrap">
              {#each visibleChoices as choice (choice.outputId)}
                <button
                  class="btn-primary"
                  type="button"
                  data-presenter-choice
                  disabled={!commandsEnabled || !choice.enabled}
                  onclick={() => choose(choice.outputId)}>{choice.label}</button
                >
              {/each}
              {#if slidesAdapter?.status === 'available'}
                {#if slidesAdapter.exit}
                  <button
                    class="btn-primary"
                    type="button"
                    disabled={!commandsEnabled || !slidesAdapter.exit.enabled}
                    data-slide-key-target
                    onclick={exitSlides}>{slidesAdapter.exit.label}</button
                  >
                {/if}
              {/if}
              {#if projection?.canContinue}
                <button
                  class="btn-primary"
                  type="button"
                  disabled={!commandsEnabled}
                  onclick={continueRun}>Continue</button
                >
              {/if}
              {#if projection?.canBack}
                <button
                  class="btn-secondary"
                  type="button"
                  disabled={!commandsEnabled}
                  onclick={backRun}>Back</button
                >
              {/if}
            </div>
            {#if slidesAdapter?.status === 'unavailable'}
              <p class="text-muted mt-3 text-sm">
                Slide navigation is unavailable for this confirmed Scene. The participant remains on
                the confirmed surface.
              </p>
            {/if}
            {#if runFailed}
              <p class="text-danger mt-3 text-sm">
                Commands are disabled. Start a new presentation to continue safely.
              </p>
            {/if}
          </section>

          <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard focus is needed to scroll this read-only preview.) -->
          <section
            class="workspace-preview"
            aria-label="Confirmed participant preview"
            tabindex="0"
            data-presenter-preview-region
            data-slide-key-target
          >
            <ParticipantProjection
              {projection}
              {pending}
              displayPresentation={presenterDisplayStyle}
              connection={projectionConnection()}
              failure={runFailed ? 'The facilitated run requires a new presentation.' : null}
            />
          </section>

          {#if slidesCollection && slidesAdapter?.status === 'available'}
            <SlidesCollection
              collection={slidesCollection}
              confirmedPosition={slidesAdapter.position}
              confirmedNextPosition={slidesAdapter.next}
              disabled={!commandsEnabled}
              onSelect={selectSlide}
            />
          {/if}
        </div>

        <aside class="workspace-stack min-w-0" aria-label="Presenter modules">
          <div class="workspace-panel border-border bg-surface rounded-xl border">
            <button
              bind:this={moduleSettingsButton}
              class="btn-secondary"
              type="button"
              aria-expanded={moduleSettingsOpen}
              aria-controls="presenter-module-settings"
              onclick={() => (moduleSettingsOpen = !moduleSettingsOpen)}>Arrange modules</button
            >
            <div id="presenter-module-settings" hidden={!moduleSettingsOpen}>
              <p class="text-muted mt-2 text-xs">
                Saved on this device for you, not in the Scenario. Participant controls stay fixed.
              </p>
              <div class="workspace-actions flex flex-wrap">
                {#each presenterModules.modules.filter((module) => module.hidden) as module (module.id)}
                  <button
                    class="btn-secondary"
                    type="button"
                    aria-label={`Show ${PRESENTER_MODULE_LABELS[module.id]}`}
                    onclick={() => changeModule(module.id, 'hidden')}
                    >Show {PRESENTER_MODULE_LABELS[module.id]}</button
                  >
                {/each}
                <button
                  class="btn-secondary"
                  type="button"
                  onclick={() => persistModules(defaultPresenterModules(), true)}
                  >Reset to default</button
                >
              </div>
            </div>
            {#if moduleSaveFailed}
              <p class="text-warning mt-2 text-xs" role="status">
                Module arrangement could not be saved. Changes apply only while this tab is open.
              </p>
            {/if}
          </div>

          {#each visibleModules as module, index (module.id)}
            <PresenterModule
              id={module.id}
              label={PRESENTER_MODULE_LABELS[module.id]}
              collapsed={module.collapsed}
              canMoveUp={index > 0}
              canMoveDown={index < visibleModules.length - 1}
              oncollapse={() => changeModule(module.id, 'collapsed')}
              onhide={() => changeModule(module.id, 'hidden')}
              onmove={(direction) => moveModule(module.id, direction)}
            >
              {#if module.id === 'timer'}
                <span class="font-mono text-lg tabular-nums">{formatElapsed(elapsedMs)}</span>
                {#if timerController && timerState?.status === 'durable'}
                  <p class="text-muted mt-1 text-xs">{timerRunning ? 'Running' : 'Paused'}</p>
                  <div
                    class="workspace-actions flex flex-wrap"
                    role="group"
                    aria-label="Timer controls"
                  >
                    <button
                      class="btn-secondary"
                      type="button"
                      disabled={!timerActionsEnabled || timerRunning}
                      onclick={() => updateTimer('start')}>Start</button
                    >
                    <button
                      class="btn-secondary"
                      type="button"
                      disabled={!timerActionsEnabled || !timerRunning}
                      onclick={() => updateTimer('pause')}>Pause</button
                    >
                    <button
                      class="btn-secondary"
                      type="button"
                      disabled={!timerActionsEnabled}
                      onclick={() => updateTimer('reset')}>Reset</button
                    >
                  </div>
                {:else}
                  <p class="text-muted mt-2 text-sm">
                    Start or reopen the presentation to activate the timer.
                  </p>
                {/if}
              {:else if module.id === 'notes'}
                {#if currentSubslideNote}
                  <h3 class="text-sm font-semibold">Current subslide notes</h3>
                  <div class="max-h-48 overflow-y-auto">
                    <Markdown html={currentSubslideNote} class="mt-3 text-sm" />
                  </div>
                {/if}
                {#if presenterNotes}
                  <details class:mt-3={!!currentSubslideNote} open={!currentSubslideNote}>
                    <summary class="workspace-summary cursor-pointer text-sm font-semibold"
                      >Presenter notes</summary
                    >
                    <div class="max-h-48 overflow-y-auto">
                      <Markdown content={presenterNotes} class="mt-3 text-sm" />
                    </div>
                  </details>
                {/if}
              {:else if module.id === 'world-reference'}
                <PresenterWorldReference
                  embedded={true}
                  documents={scenario?.facilitation?.supportDocuments ?? []}
                  sceneTitle={confirmedNode?.data.title ?? null}
                  {perspective}
                  guidance={confirmedNode?.data.aiGuidance ?? ''}
                  oncopy={() => (sectionCopyKind = 'world-reference')}
                />
              {:else if module.id === 'event-trail'}
                {#if historyIncomplete}
                  <p class="text-danger mt-2 text-sm">
                    Presentation history is incomplete. Commands are disabled.
                  </p>
                {/if}
                {#if eventIssue}<p class="text-danger mt-2 text-sm">{eventIssue}</p>{/if}
                <div class="mb-2 flex justify-end">
                  <button
                    class="btn-secondary"
                    type="button"
                    onclick={() => (sectionCopyKind = 'confirmed-events')}
                    >Copy Confirmed Events</button
                  >
                </div>
                <details data-presenter-event-history>
                  <summary class="workspace-summary cursor-pointer text-sm font-semibold">
                    Confirmed event trail, {eventLog?.events.length ?? 0} events
                  </summary>
                  {#if trail.length > 0}
                    <p class="text-muted mt-2 text-xs">Latest {trail.length} confirmed events.</p>
                    <ol class="mt-3 max-h-56 space-y-2 overflow-y-auto text-sm">
                      {#each trail as event (event.eventId)}
                        <li class="border-border border-l-2 pl-3">{eventText(event)}</li>
                      {/each}
                    </ol>
                  {:else}
                    <p class="text-muted mt-2 text-sm">No confirmed presentation events yet.</p>
                  {/if}
                </details>
              {/if}
            </PresenterModule>
          {/each}
        </aside>
      </div>
    {/if}
  </main>

  {#if sectionCopyKind && scenario}
    <PresenterSectionCopyDialog
      open={true}
      scenarioId={scenario.id}
      scenarioTitle={scenario.meta.title}
      kind={sectionCopyKind}
      context={sectionCopyContext}
      onclose={() => (sectionCopyKind = null)}
    />
  {/if}

  <AiFacilitationPanel
    open={aiFacilitationOpen}
    {scenario}
    coordinate={facilitationCoordinate}
    {projection}
    {eventLog}
    ready={commandsEnabled && facilitationCoordinate !== null}
    transferReady={facilitationTransferReady}
    readinessReason={facilitationReadiness.reason}
    recoveryLabel={facilitationReadiness.label}
    onrecover={recoverFacilitation}
    storage={facilitationStorage}
    onclose={() => (aiFacilitationOpen = false)}
    onPreparedChange={(prepared) => (facilitationPrepared = prepared)}
  />
  <ConfirmDialog />
</div>

<style>
  .workspace-summary {
    min-height: 2.75rem;
    align-content: center;
  }

  .workspace-summary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }

  .presenter-workspace {
    --workspace-gap: 1rem;
    --workspace-panel-padding: 1.25rem;
    --workspace-action-gap: 0.75rem;
    --workspace-preview-height: 52dvh;
    min-height: 100dvh;
  }

  .compact-workspace {
    --workspace-gap: 0.5rem;
    --workspace-panel-padding: 0.75rem;
    --workspace-action-gap: 0.5rem;
    --workspace-preview-height: 42dvh;
  }

  .presenter-workspace > header {
    flex-shrink: 0;
  }

  .workspace-columns,
  .workspace-stack {
    gap: var(--workspace-gap);
  }

  .workspace-stack {
    display: flex;
    flex-direction: column;
  }

  .workspace-panel {
    padding: var(--workspace-panel-padding);
  }

  .workspace-actions {
    gap: var(--workspace-action-gap);
    margin-top: var(--workspace-action-gap);
  }

  .workspace-primary-action {
    margin-top: var(--workspace-action-gap);
  }

  .workspace-preview {
    min-width: 0;
    flex-shrink: 0;
    border-radius: 0.75rem;
    overflow-wrap: anywhere;
  }

  .workspace-preview:focus-visible {
    outline: 3px solid rgb(var(--accent));
    outline-offset: -3px;
  }

  .compact-workspace > header {
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
  }

  .compact-workspace > main {
    padding: 0.75rem;
  }

  .compact-workspace .btn-primary,
  .compact-workspace .btn-secondary {
    padding: 0.5rem 0.75rem;
  }

  @media (min-width: 64rem) and (min-height: 40rem) {
    .presenter-workspace {
      height: 100dvh;
      overflow: hidden;
    }

    .workspace-main {
      scrollbar-gutter: stable;
      overflow-y: auto;
      overflow-x: hidden;
    }

    .workspace-columns {
      grid-template-columns: minmax(0, 1fr) minmax(16rem, 19rem);
    }

    .workspace-preview {
      max-height: max(12rem, var(--workspace-preview-height));
      overflow: auto;
      scroll-padding: 0.5rem;
    }
  }

  .btn-primary,
  .btn-secondary {
    display: inline-flex;
    min-height: 2.75rem;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: 0.625rem;
    padding: 0.625rem 1rem;
    font-size: 0.875rem;
    font-weight: 650;
    line-height: 1.25rem;
    text-align: center;
    cursor: pointer;
    transition:
      background-color 120ms ease,
      border-color 120ms ease,
      color 120ms ease,
      box-shadow 120ms ease;
  }

  .btn-primary {
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
  }

  .btn-primary:hover:not(:disabled) {
    background: rgb(var(--accent-strong));
  }

  .btn-secondary {
    border-color: rgb(var(--border-strong));
    background: rgb(var(--surface));
    color: rgb(var(--fg));
  }

  .btn-secondary:hover:not(:disabled) {
    border-color: rgb(var(--accent) / 0.65);
    background: rgb(var(--surface-2));
  }

  .btn-primary:focus-visible,
  .btn-secondary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.35);
    outline-offset: 2px;
  }

  .btn-primary:disabled,
  .btn-secondary:disabled {
    cursor: not-allowed;
    opacity: 0.45;
  }

  @media (prefers-reduced-motion: reduce) {
    .btn-primary,
    .btn-secondary {
      transition: none;
    }
  }
</style>
