<script lang="ts">
  import { siteHooks } from '@/lib/telemetry/siteHooks';
  import { bindDecisionArrowFocus } from '@/lib/slides/keyboard';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { getScenario } from '@/lib/storage';
  import { prepareBuilderSceneEdit } from '@/lib/builderWorkspace';
  import type { AudienceLocalViewEvent } from '@/lib/presentation/audience/bridge';
  import {
    AUDIENCE_LIMITS,
    type AudienceView,
    type AudienceTheme,
  } from '@/lib/presentation/audience/types';
  import { validateAudienceView } from '@/lib/presentation/audience/codec';
  import {
    audienceTextValid,
    audienceUnavailable,
    renderAudienceSlideBody,
    validateAudienceHtml,
  } from '@/lib/presentation/audience/surface';
  import type {
    LearningPlayerCheckpoint,
    LearningPlayerCompletion,
    LearningPlayerHost,
    LearningPlayerProgress,
  } from '@/lib/learning/contract';
  import type { AssetResolver } from '@/lib/learning/assetResolver';
  import type { Scenario, ScenarioNode, Output } from '@/types/scenario';
  import { getNodeOutputs, getStartNode } from '@/types/scenario';
  import {
    type GateResult,
    type RuntimeState,
    buildContext,
    gateOutput,
  } from '@/lib/runtime/playerRuntime';
  import { summarizeRuntimeResult } from '@/lib/runtime/resultSummary';
  import {
    applyWatchObservation,
    coerceBackPolicy,
    decodeWatchCoverage,
    emptyWatchCoverage,
    fitWatchCoverage,
    resolveBackAllowed,
    resolveStoredWatchGate,
    watchAttemptKey,
    watchEvidenceSupport,
    watchGateBlocks,
    watchGateMessage,
    watchSourceKey,
    watchWindowCs,
    WATCH_COVERAGE_REPLAY_WARNING,
    type WatchedCoverageV1,
    type WatchGateState,
    type WatchSceneSignal,
  } from '@/lib/video/watchCoverage';
  import { watchRequirementFor } from '@/lib/video/videoScene';
  import { outcomePresentation } from '@/lib/outcomePresentation';
  import {
    type PlayLog,
    type PlayLogSession,
    startSession,
    resumeSession,
    recordChoice,
    probeTarget,
    undo,
    saveLog,
    readLogEntry,
    clearLog,
    restampLog,
  } from '@/lib/runtime/playLog';
  import { resolveEntry, resumeRewound } from '@/lib/runtime/resolveEntry';
  import {
    presentationRouteIdentityFromPlayLog,
    presentationRunBinding,
    sceneEnteredData,
    type PresentationCommitResult,
    type PresentationRecorder,
  } from '@/lib/presentation/presentationEventLog';
  import type {
    PresentationModeStateController,
    PresentationModeStateFailureReason,
  } from '@/lib/presentation/presenterModeState';
  import {
    projectDecisionShown,
    type ResolvedDecisionAffordanceFact,
  } from '@/lib/presentation/decisionProjection';
  import type { FacilitatedPersistenceState } from '@/lib/presentation/presenterSession';
  import { slideStepCount, slideStepMarkup, projectSlideMarkup } from '@/lib/slides/steps';
  import {
    renderPresentationMarkdownPreview,
    slideFormattingPreview,
  } from '@/lib/presentation/semanticPreview';
  import {
    PRESENTER_PROTOCOL_MAX_AFFORDANCES,
    PRESENTER_PROTOCOL_MAX_CHOICES,
    PRESENTER_PROTOCOL_MAX_HTML_BYTES,
    PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES,
    PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES,
    isPlayerConfirmedProjection,
    type ConfirmedAffordanceSummary,
    type PlayerConfirmedProjection,
    type PresenterCommand,
    type PresenterCommandRejectionReason,
    type PresenterCommandResult,
    type SlidesModeAdapterProjection,
  } from '@/lib/presentation/presenterProtocol';
  import {
    deriveSlidesPresenterAdapter,
    advancesSlideStep,
    getSlidesPositionState,
    getSubSlideAt,
    isSlidesPositionInDeck,
    sameSlidesPosition,
    type SlidesPosition,
  } from '@/lib/slides/presenterAdapter';
  import { parseDeckTemplate, resolveDeckTemplate, type Deck } from '@/lib/slides/parseDeck';
  import { discardProtectedVisit, readProtectedVisit } from '@/lib/protectedNavigation';
  import { readScenarioProvenance } from '@/lib/scenarioProvenance';
  import {
    parsePlayerLaunch,
    resolvePlayerExit,
    resolvePlayerRun,
    type ParsedPlayerLaunch,
    type PlayerRunContract,
  } from '@/lib/playerLaunch';
  import {
    engineForScenario,
    renderMarkup,
    resolveTextBindings,
    resolveTextBindingSurfaces,
  } from '@/lib/markup/parser';
  import { placementSuppressor } from '@/lib/markup/scenePlacements';
  import { splitContentSlots, hasContentSlots, hasVideoStageSlot } from '@/lib/markup/inputSlots';
  import { settings } from '@/stores/settingsStore';
  import {
    coerceCapturedText,
    coerceCapturedNumber,
    coerceCapturedEnum,
    coerceCapturedList,
    coerceCapturedBoolean,
  } from '@/lib/runtime/captureSink';
  import { formCapturePayload, isFormCapturePayload } from '@/lib/logic/formCapture';
  import SavedCopyNotice from './SavedCopyNotice.svelte';
  import Markdown from './Markdown.svelte';
  import { SLIDES_TOUCH_QUERY } from '@/lib/slides/keyboard';
  import SlidesView from './SlidesView.svelte';
  import PresentationCanvas from './PresentationCanvas.svelte';
  import ParticipantDisplayControl from './ParticipantDisplayControl.svelte';
  import StandardAffordances from './StandardAffordances.svelte';
  import StandardInput from './StandardInput.svelte';
  import VideoScene from './VideoScene.svelte';
  import ImageScene from './ImageScene.svelte';
  import ResultExportPanel from './results/ResultExportPanel.svelte';
  import SoloRunExports from './runs/SoloRunExports.svelte';
  import { currentSoloRunId, recordSoloRun } from '@/lib/runHistory/soloRuns';
  import { recordRunSlideColor, sceneVisitNumber } from '@/lib/runHistory/runSlideColors';
  import { recordRunSlideShown } from '@/lib/runHistory/runSlideTimes';
  import { resolvedTheme } from '@/stores/themeStore';
  import { isRoomCanvas } from '@/lib/slides/roomSurface';
  import { pipelineForNode } from './scene-editor/airy/renderPipeline';
  import PlayerBack from './PlayerBack.svelte';
  import { inferSceneMode } from './scene-editor/airy/modes';
  import { capabilitiesFor } from './scene-editor/airy/markupCapabilities';
  import {
    normalizeParticipantComfort,
    resolveSlidesDisplayLayout,
    resolveDecisionChoiceLayout,
    resolvePlayerLayout,
    resolvePresentationForMode,
    resolveReadingPresentation,
    resolveMediaPresentation,
  } from '@/lib/presentation/presentationSettings';
  import { projectPresentationStyle } from '@/lib/presentation/presentationStyle';
  import {
    normalizeViewCascade,
    resolveChoiceTextSize,
    resolveViewValue,
    sceneKey,
    type ViewKey,
    type ViewSceneType,
  } from '@/lib/presentation/viewCascade';
  import { searchDecisionFitScale } from '@/lib/presentation/decisionFit';
  import {
    observeAvailableSpace,
    EMPTY_AVAILABLE_SPACE,
    type AvailableSpace,
  } from '@/lib/presentation/availableSpace';
  import {
    videoConfigFor,
    regionsFor,
    regionRendersAsHotspot,
    type VideoRegion,
  } from '@/lib/video/videoScene';
  import { resolveVideoSrc, type ResolvedVideoSrc } from '@/lib/video/videoSource';
  import {
    imageConfigFor,
    imageRegionsFor,
    resolveImageScene,
    type ResolvedImageScene,
  } from '@/lib/image/imageScene';
  import { projectsOnSpatialStage } from '@/lib/spatial/spatialProjection';

  // Mobile arc Wave 1 (dd-2026-07-11 §1a): the Lightweight reader embeds THIS
  // component inside the Builder's page, bound to the SAME live `currentScenario`
  // store an inline edit mutates — so a saved edit reflects immediately with no
  // remount (no lost session position). Both are no-ops when unset: the
  // standalone `/player` route (and any other existing caller) reads storage and
  // renders exactly as before — byte-identical.
  let {
    liveScenario = null,
    initialLog = null,
    initialWatch = null,
    hostAttemptFinalized = false,
    hostEntry = '',
    onNodeChange,
    embedded = false,
    standalonePage = false,
    manageSceneFocus = false,
    sceneFocusHeader,
    packageMode = false,
    presentationPreferencePolicy = 'browser-local',
    runPersistence,
    presentationRecorder = null,
    facilitatedModeState = null,
    learningHost,
    host,
    assetResolver,
    showNavigation = true,
    showResultExport = true,
    allowReplay = true,
    interactionMode = 'local',
    onConfirmedProjection,
    onAudienceView,
    onProgress,
  }: {
    /** When set, the player renders THIS object instead of its own storage
     * read, and stays synced to it live (see the `$effect` below). */
    liveScenario?: Scenario | null;
    /** Exact host-validated resume log. Never merged with browser storage. */
    initialLog?: PlayLog | null;
    /** Reports the current node's id whenever it changes, so a host (the
     * Lightweight reader) knows what to edit without reaching into the
     * player's private session state. */
    onNodeChange?: (nodeId: string) => void;
    /** Mobile Play tab (dd-2026-07-12 mobile flow round 2): when true, the
     * player suppresses its own standalone page header (title / Back-to-home
     * link / test badge / progress bar) — a host embedding the player inline
     * (MobileShell's Play tab, one of four bottom tabs) supplies its OWN
     * compact chrome instead. `Back href="/"` would otherwise navigate the
     * whole app away from the phone shell, which is wrong when this is one
     * tab among several, not a standalone page. A no-op for every existing
     * caller (the standalone `/player` route never sets this) — byte-identical
     * there. */
    embedded?: boolean;
    /** Only /player owns document-level navigation and shortcuts. */
    standalonePage?: boolean;
    /** Embedded hosts opt into scene-entry focus and polite announcements, without page chrome. */
    manageSceneFocus?: boolean;
    /** Sticky host chrome to clear when scrolling a newly focused scene into view. */
    sceneFocusHeader?: HTMLElement;
    /** Strict package mount: no localStorage, site exits, or result export. */
    packageMode?: boolean;
    /**
     * Whether browser-local presentation defaults and participant comfort may layer
     * over authored data. Package hosts must use `authored-only`; ordinary and
     * facilitated browser Players may opt into `browser-local` explicitly.
     */
    presentationPreferencePolicy?: 'browser-local' | 'authored-only';
    /** Optional PlayLog persistence. Omit to retain normal localStorage behavior. */
    runPersistence?: {
      read(scenarioId: string): ReturnType<typeof readLogEntry>;
      save(log: PlayLog): boolean;
      clear(scenarioId: string): void;
      /** Facilitated runs expose durable revision/failure state for confirmation. */
      snapshot?(): FacilitatedPersistenceState;
    };
    /** Explicit participant-surface recorder. Omit to keep every ordinary Player inert. */
    presentationRecorder?: PresentationRecorder | null;
    /** Participant-owned exact-run Mode writer. Used only with the locked facilitated path. */
    facilitatedModeState?: PresentationModeStateController | null;
    /** Package shell lifecycle callback seam; no LMS APIs cross into Player. */
    learningHost?: LearningPlayerHost;
    /** @deprecated Compatibility alias while package callers migrate. */
    host?: LearningPlayerHost;
    /** Package-relative verified media resolver; normal callers keep assetStore. */
    assetResolver?: AssetResolver;
    /** Host-persisted video watch coverage for the attempt `initialLog` belongs to. */
    initialWatch?: string | null;
    /** The host recorded this attempt as finished before this launch. */
    hostAttemptFinalized?: boolean;
    /** The host's launch entry: a resumed attempt, or a fresh one. */
    hostEntry?: 'ab-initio' | 'resume' | 'unknown' | '';
    /** Hide site-navigation links when the embedding host owns termination. */
    showNavigation?: boolean;
    /** Hide portable result export when the embedding host owns reporting. */
    showResultExport?: boolean;
    /** Embedding host may disable replay after an external lifecycle has finished. */
    allowReplay?: boolean;
    /** Explicit local-player vs locked participant authority. Never inferred. */
    interactionMode?: 'local' | 'presenter-controlled';
    /** Emits a bounded participant-facing snapshot only after recorder/persistence settlement. */
    onConfirmedProjection?: (projection: PlayerConfirmedProjection) => void;
    /** Separate success-only, current-view channel; never an old projection adapter. */
    onAudienceView?: (event: AudienceLocalViewEvent) => void;
    /** Reports the current scene's rendered title + completion percent +
     * completion state whenever they change, so an embedding host can render
     * its own progress hint without duplicating the runtime-path math here.
     * A no-op when unset. */
    onProgress?: (info: { title: string; percent: number; isComplete: boolean }) => void;
  } = $props();

  let audienceContentElement: HTMLDivElement | null = $state(null);
  let audienceViewportRevision = $state(0);
  let audienceGeneration = 0;
  let lastAudienceConfirmed: Extract<AudienceLocalViewEvent, { event: 'confirmed' }> | null = null;
  let audienceStillCurrent: (() => boolean) | null = null;

  export function getAudienceCurrentView(): AudienceLocalViewEvent | null {
    return lastAudienceConfirmed && audienceStillCurrent?.() ? lastAudienceConfirmed : null;
  }

  $effect(() => {
    const element = audienceContentElement;
    if (!onAudienceView || !element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      audienceViewportRevision += 1;
    });
    observer.observe(element);
    return () => observer.disconnect();
  });

  let scenario: Scenario | null = $state(null);
  // Guards the live-sync effect below so it only fires AFTER onMount's initial
  // load has run (never races it) — see onMount.
  let didInitialLoad = false;
  let launchStartedAt = 0;
  let reportedCompletionKey: string | null = null;
  // THE source of truth: the persisted playthrough log + its reconstructed state.
  // Every render derives from `session` — there is no separate in-memory store
  // that can drift from the log. (knowledge-base dd-2026-06-27 §5b)
  let session = $state<PlayLogSession | null>(null);
  // Where this playthrough began (default start, or a builder "Test from here"
  // node). Used by Restart to begin a fresh session at the same entry point.
  let entryStartNodeId = $state<string | undefined>(undefined);
  // Ephemeral "Test this scene" variable overrides for THIS run — sanitized once
  // on mount (fail-closed against declared vars/types) and re-applied on Restart
  // so a test run restarts with the SAME overridden initials. Never persisted.
  let testOverrides = $state<Record<string, unknown> | undefined>(undefined);
  let error = $state<string | null>(null);
  // A saved playthrough whose scenario has been EDITED since it was recorded
  // (meta.modified stamp mismatch). Replay assumes immutability, so we don't
  // silently resume into a possibly-desynced replay — the player is shown a
  // restart-or-continue choice first.
  let staleLog = $state<PlayLog | null>(null);
  // A saved playthrough that could NOT be read — an unknown log version or a
  // corrupt blob (contract §5). Never silently fresh-start over it: surface a
  // quiet notice and leave the refused log in storage until the player acts
  // (starting fresh is the act that overwrites it).
  let refusedLog = $state<'refused-version' | 'corrupt' | null>(null);
  // Launch origin and run policy are deliberately independent. Origin only
  // chooses a closed internal exit; a one-use ticket is the sole way to enable
  // test mode, ephemeral persistence, custom start, and disabled result export.
  let launch = $state<ParsedPlayerLaunch>({
    version: null,
    scenarioId: null,
    origin: { kind: 'direct' },
    testTicketNonce: null,
    marketplaceAddComplete: false,
  });
  let run = $state<PlayerRunContract>({
    mode: 'play',
    persistence: 'persisted',
    resultExport: 'enabled',
  });
  const interactionLocked = $derived(interactionMode === 'presenter-controlled');
  let confirmedCommandId = $state(0);
  let presentationSettlementFailed = false;
  let pendingPresenterCommand: {
    commandId: number;
    resolve: (result: PresenterCommandResult) => void;
  } | null = null;
  interface SlidesRenderRequest {
    session: PlayLogSession;
    sceneId: string;
    position: SlidesPosition;
    generation: number;
    kind: 'entry' | 'navigate';
    resumeExisting: boolean;
    promise: Promise<void>;
    resolve(): void;
  }
  let animateRequestedStep = $state(false);
  let requestedSlidesPosition = $state<SlidesPosition | undefined>();
  let slidesRenderGeneration = $state<number | undefined>();
  let ordinarySlidesPositionState = $state<{
    navigationIdentity?: string;
    position: SlidesPosition;
    isFinal: boolean;
  } | null>(null);
  const ordinarySlidesOccurrenceIds = new WeakMap<PlayLogSession, number>();
  let nextOrdinarySlidesOccurrenceId = 0;
  let slidesRenderRequest: SlidesRenderRequest | null = null;
  let nextSlidesRenderGeneration = 0;
  let confirmedSlidesPosition: SlidesPosition | null = null;
  let confirmedSlidesSceneId: string | null = null;
  let lastConfirmedProjection: PlayerConfirmedProjection | null = null;

  // Runtime state is the log's reconstruction — never assigned directly.
  const runtime = $derived<RuntimeState>(session ? session.state : { vars: {}, path: [] });
  // Current node pointer comes from the session (restored from the log on resume).
  const currentNode = $derived<ScenarioNode | null>(
    scenario && session ? (scenario.nodes.find((n) => n.id === session!.nodeId) ?? null) : null
  );
  const activePresentationMode = $derived(
    currentNode ? (currentNode.data.sceneMode ?? inferSceneMode(currentNode)) : null
  );
  // A play log is replaced on every choice. Only a fresh run starts another session.
  let soloStarted = false;
  $effect(() => {
    if (packageMode || !session || error || run.mode !== 'play' || !activePresentationMode) return;
    if (!interactionLocked && !soloStarted) {
      soloStarted = true;
      siteHooks?.sessionStarted('solo');
    }
    siteHooks?.sceneEntered(activePresentationMode);
  });
  const browserPresentationAllowed = $derived(
    !packageMode && presentationPreferencePolicy === 'browser-local'
  );
  const participantComfort = $derived(
    normalizeParticipantComfort(
      browserPresentationAllowed ? $settings.participantComfort : undefined
    )
  );
  const roomAvailable = $derived(
    browserPresentationAllowed && showNavigation && !embedded && !interactionLocked
  );
  const wideLayout = $derived(roomAvailable && resolvePlayerLayout(participantComfort) === 'wide');
  // Ordinary Player View settings resolve through the browser-local cascade:
  // All scenes, then Slide or Decision scenes, then This Scene. Other surfaces
  // (presenter windows, participant page, embeds) keep the comfort overlay.
  const viewCascade = $derived(normalizeViewCascade($settings.viewCascade));
  const viewSceneKey = $derived(
    scenario && currentNode ? sceneKey(scenario.id, currentNode.id) : null
  );
  function viewValue<K extends ViewKey>(key: K, type: ViewSceneType) {
    return resolveViewValue(viewCascade, key, { type, scene: viewSceneKey }).value;
  }
  const viewerDecisionSize = $derived.by(() => {
    if (!roomAvailable || activePresentationMode !== 'decision') return undefined;
    const size = viewValue('textSize', 'decision');
    return size === 'standard' ? undefined : size;
  });
  const viewerSlideSize = $derived.by(() => {
    if (!roomAvailable) return undefined;
    const size = viewValue('textSize', 'slides');
    return size === 'standard' ? undefined : size;
  });
  // Choice buttons under a Slides Scene follow the Decision scenes Text size,
  // unless This Scene sets its own choice size. Standard leaves them untouched.
  const viewerSlideChoiceSize = $derived.by(() => {
    if (!roomAvailable || activePresentationMode !== 'slides') return undefined;
    const size = resolveChoiceTextSize(viewCascade, viewSceneKey).value;
    return size === 'standard' ? undefined : size;
  });
  const viewerAppSlideColors = $derived(
    roomAvailable && viewValue('slideColors', 'slides') === 'app'
  );
  const decisionFitAll = $derived(
    roomAvailable &&
      activePresentationMode === 'decision' &&
      viewValue('decisionSize', 'decision') === 'fit-all'
  );
  let decisionKeyboardScope = $state<HTMLElement>();
  // Decision Fit all: shrink the Scene evenly (CSS zoom on the content, choice
  // buttons keep a 44 px minimum) until the page no longer scrolls. Below 0.6 it
  // falls back to normal size and ordinary scrolling.
  let decisionFitScale = $state(1);
  let playerRoot = $state<HTMLElement>();
  $effect(() => {
    const scope = decisionKeyboardScope;
    const active = decisionFitAll && !!scope;
    const sceneId = currentNode?.id;
    const size = viewerDecisionSize;
    void sceneId;
    void size;
    if (!active) {
      decisionFitScale = 1;
      return;
    }
    let run = 0;
    let frame = 0;
    const overflows = () =>
      !!playerRoot &&
      playerRoot.getBoundingClientRect().bottom + window.scrollY > window.innerHeight + 1;
    const fit = async () => {
      const mine = ++run;
      await searchDecisionFitScale({
        settle: async (scale) => {
          decisionFitScale = scale;
          await tick();
          return mine === run;
        },
        overflows,
      });
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => void fit());
    };
    schedule();
    window.addEventListener('resize', schedule);
    return () => {
      run++;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      decisionFitScale = 1;
    };
  });
  $effect(() => {
    if (
      standalonePage &&
      !interactionLocked &&
      !isComplete &&
      activePresentationMode === 'decision' &&
      decisionKeyboardScope
    ) {
      return bindDecisionArrowFocus(
        decisionKeyboardScope,
        'button[data-standard-choice],a[data-choice-id].cy-choice'
      );
    }
  });
  // Standard and Wide are reading layouts for prose pages. A slide is a picture of a
  // fixed shape, so Slides always get the full stage and Keep shape or Fill page
  // alone decides how big the slide is. That includes the presenter-controlled
  // audience window, which is the one on the room screen; only an embedded Player
  // (inside another page) keeps the reading track. `roomSlide` still marks the
  // viewer-adjustable case.
  const roomSlide = $derived(roomAvailable && activePresentationMode === 'slides');
  const slideStage = $derived(!embedded && activePresentationMode === 'slides');
  const roomDecision = $derived(
    wideLayout &&
      activePresentationMode === 'decision' &&
      showStandardAffordances &&
      !isComplete &&
      !standardInputPage &&
      buttonOutputs.length > 0
  );
  let touchFrame = $state(false);
  $effect(() => {
    if (!standalonePage || interactionLocked || !window.matchMedia) return;
    const query = window.matchMedia(SLIDES_TOUCH_QUERY);
    const sync = () => (touchFrame = query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });
  const automaticTouchFrame = $derived(standalonePage && !interactionLocked && touchFrame);
  const runtimeSlidesLayout = $derived(
    automaticTouchFrame
      ? 'fit'
      : roomAvailable
        ? viewValue('slideSize', 'slides')
        : resolveSlidesDisplayLayout(participantComfort)
  );
  const fitRuntimeSlides = $derived(
    activePresentationMode === 'slides' &&
      (runtimeSlidesLayout === 'fit' || runtimeSlidesLayout === 'fit-all')
  );
  const resolvedPresentation = $derived(
    scenario && currentNode
      ? resolvePresentationForMode({
          mode: activePresentationMode,
          userDefaults: browserPresentationAllowed ? $settings.presentationDefaults : undefined,
          scenarioDefaults: scenario.settings?.presentation,
          sceneOverrides: currentNode.data.presentation,
          legacyTheme: scenario.settings?.theme,
          participantComfort: browserPresentationAllowed ? $settings.participantComfort : undefined,
        })
      : null
  );
  // The cross-Mode reading/media aspects resolve for EVERY Mode, including the
  // ones `resolvePresentationForMode` returns null for. Browser-local author
  // defaults stay gated by the same `browserPresentationAllowed` policy, so a
  // package authored-only export is unaffected.
  const presentationCascade = $derived({
    userDefaults: browserPresentationAllowed ? $settings.presentationDefaults : undefined,
    scenarioDefaults: scenario?.settings?.presentation,
    sceneOverrides: currentNode?.data.presentation,
  });
  const resolvedReading = $derived(resolveReadingPresentation(presentationCascade));
  const resolvedMedia = $derived(resolveMediaPresentation(presentationCascade));

  // Measured available space for a media stage. The anchor sits outside the track
  // (see lib/presentation/availableSpace.ts): the WIDTH is its box, the HEIGHT is
  // the viewport minus its top edge, so neither term contains the media being
  // sized and there is no feedback loop. Zero until something is actually
  // measured, which emits no cap at all and leaves today's layout standing.
  let presentationProbe = $state<HTMLElement | null>(null);
  let availableSpace = $state<AvailableSpace>(EMPTY_AVAILABLE_SPACE);
  $effect(() => observeAvailableSpace(presentationProbe, (space) => (availableSpace = space)));

  const presentationStyle = $derived(
    projectPresentationStyle(resolvedPresentation, {
      reading: resolvedReading,
      media: resolvedMedia,
      availableMediaHeightPx: availableSpace.height,
    })
  );
  const standardChoicePlacement = $derived(
    activePresentationMode === 'decision' ? presentationStyle.placement : 'after-content'
  );
  const standardChoiceLayout = $derived(
    activePresentationMode === 'decision' || (activePresentationMode === 'slides' && roomAvailable)
      ? resolveDecisionChoiceLayout(participantComfort)
      : 'list'
  );
  const facilitatedPresentation = $derived(
    interactionLocked &&
      facilitatedModeState !== null &&
      presentationRecorder !== null &&
      runPersistence?.snapshot !== undefined
  );

  function requestSlidesRender(
    activeSession: PlayLogSession,
    sceneId: string,
    position: SlidesPosition,
    kind: SlidesRenderRequest['kind'],
    resumeExisting = false
  ): SlidesRenderRequest | null {
    if (nextSlidesRenderGeneration >= Number.MAX_SAFE_INTEGER) return null;
    slidesRenderRequest?.resolve();
    let resolve = () => {};
    const promise = new Promise<void>((settled) => {
      resolve = settled;
    });
    const request: SlidesRenderRequest = {
      session: activeSession,
      sceneId,
      position: { ...position },
      generation: ++nextSlidesRenderGeneration,
      kind,
      resumeExisting,
      promise,
      resolve,
    };
    slidesRenderRequest = request;
    animateRequestedStep =
      kind === 'navigate' &&
      confirmedSlidesSceneId === sceneId &&
      advancesSlideStep(confirmedSlidesPosition, position);
    requestedSlidesPosition = { ...position };
    slidesRenderGeneration = request.generation;
    return request;
  }

  function settleSlidesRender(settlement: { position: SlidesPosition; generation: number }): void {
    const request = slidesRenderRequest;
    if (
      !request ||
      settlement.generation !== request.generation ||
      !sameSlidesPosition(settlement.position, request.position)
    ) {
      return;
    }
    request.resolve();
  }

  // Mobile arc Wave 1: keep `scenario` synced to a live-bound prop (Lightweight
  // reader), so a saved inline edit reflects on the NEXT render with no remount
  // and no lost session position. Guarded on `didInitialLoad` so it never races
  // onMount's own first assignment; a no-op whenever `liveScenario` is unset.
  // IMPORTANT: read `liveScenario` UNCONDITIONALLY (before the guard) — Svelte
  // only tracks a reactive read that actually executes, and `a && b` never
  // evaluates `b` when `a` is falsy, so gating the read itself (rather than
  // just the assignment) would silently drop `liveScenario` as a dependency
  // and this effect would never re-run after the first edit.
  $effect(() => {
    const next = liveScenario;
    if (didInitialLoad && next) scenario = next;
  });
  // Reports the displayed node's id to a host (the Lightweight reader) — a
  // no-op whenever `onNodeChange` is unset.
  $effect(() => {
    if (currentNode) onNodeChange?.(currentNode.id);
  });

  // Read-only context (state + implicit + computed + segments) for this render.
  const ctx = $derived(scenario ? buildContext(scenario, runtime) : { vars: {} });
  const markupEngine = $derived(engineForScenario(scenario, $settings.markupParser));

  // Completion/outcome/score share one runtime projection with result export.
  const resultSummary = $derived(
    scenario && currentNode ? summarizeRuntimeResult(scenario, runtime, currentNode.id) : null
  );
  const runtimeComplete = $derived(resultSummary?.complete ?? false);

  // ── Required whole-video playback ─────────────────────────────────────────
  // The gate lives here, not on the video surface: the surface reports what the
  // provider said it played, and the player owns the stored record, the gate
  // and the one forward chokepoint. Absent evidence BLOCKS — see
  // `watchGateBlocks`, which treats 'indeterminate' and 'unsupported' as
  // blocking, not just 'unmet'.
  let watchCoverage = $state<WatchedCoverageV1>(emptyWatchCoverage(''));
  // The live report for whatever Scene is on screen. Written only by the
  // surface; the gate below is DERIVED from it, never written by an effect —
  // an effect would leave one tick in which a gated terminal Scene still looked
  // complete, and the host's completion report fires in that tick.
  let watchObservation = $state<WatchSceneSignal | null>(null);
  let watchNotice = $state<'watch-coverage-invalid' | 'watch-coverage-dropped' | null>(null);
  let watchFitWarning = $state(false);
  let resumedHostLog = $state(false);
  let restartedThisSession = $state(false);

  // `.by` throughout: these read `videoConfig`, which is declared further down
  // with the rest of the Scene projections.
  const watchRequirement = $derived.by(() => watchRequirementFor(currentNode));
  const watchSourceKeyNow = $derived.by(() =>
    videoConfig?.src ? watchSourceKey(videoConfig.src) : null
  );
  // The AUTHORED window, derived with the duration deliberately unknown. It is
  // what the stored-coverage fallback compares against before any provider has
  // reported a length — see `resolveStoredWatchGate` for why an unknown duration
  // makes that comparison an upper bound rather than a guess.
  const authoredWatchWindow = $derived.by(() =>
    watchWindowCs(videoConfig?.startAt ?? 0, videoConfig?.endAt ?? null, null)
  );
  // A requirement with no playable source is 'invalid' (author error) rather than
  // silently absent, because load-time coercion preserves a malformed requirement
  // instead of deleting it — deleting would unlock the Scene.
  const watchGateState = $derived.by<WatchGateState>(() => {
    if (watchRequirement === 'absent') return 'absent';
    if (watchRequirement === 'invalid') return 'invalid';
    const nodeId = currentNode?.id ?? null;
    const sourceKey = watchSourceKeyNow;
    if (!nodeId || !sourceKey) return 'invalid';
    // Whether played-range evidence can exist AT ALL is a property of the
    // RESOLVED SOURCE, not of a report. An embedded provider sends no report at
    // all, so asking a report to say "unsupported" leaves the learner reading the
    // wrong explanation forever. Resolution is async: until it lands the gate
    // still blocks, it just does not yet claim to know why.
    if (videoResolved && watchEvidenceSupport(videoResolved.kind) !== 'native') {
      return 'unsupported';
    }
    const signal = watchObservation;
    // Ownership: a report that does not name the Scene and the authored source
    // on screen right now is ignored, so a late callback from a replaced source
    // can never unlock the live one. With no usable report, fall back to what
    // this attempt already EARNED: a resumed attempt, a revisit before the media
    // reports, and a source that fails to load all land here, and coverage that
    // is remembered but never consulted is the same as coverage never kept.
    if (!signal || signal.key !== nodeId || signal.sourceKey !== sourceKey) {
      return resolveStoredWatchGate(watchCoverage, nodeId, sourceKey, authoredWatchWindow);
    }
    // Honest failure, not a fallback: this provider cannot say which parts
    // played, so a strict requirement on it is unenforceable and stays shut.
    if (signal.support === 'unsupported') return 'unsupported';
    // `applyWatchObservation` is pure and its accumulation is a set union, so
    // re-folding the same report here yields exactly what the handler stored.
    return applyWatchObservation(watchCoverage, observationOf(signal)).state;
  });
  const forwardBlocked = $derived(watchGateBlocks(watchGateState));
  const watchBlockMessage = $derived(forwardBlocked ? watchGateMessage(watchGateState) : null);

  function observationOf(signal: WatchSceneSignal) {
    return {
      nodeId: signal.key,
      sourceKey: signal.sourceKey,
      window: signal.window,
      spans: signal.spans,
      reachedEnd: signal.reachedEnd,
    };
  }

  function handleWatchProgress(signal: WatchSceneSignal): void {
    if (!currentNode || signal.key !== currentNode.id) return;
    if (!watchSourceKeyNow || signal.sourceKey !== watchSourceKeyNow) return;
    if (watchRequirement !== 'valid') return;
    const previous = watchGateState;
    watchObservation = signal;
    if (signal.support === 'unsupported') return;
    const applied = applyWatchObservation(watchCoverage, observationOf(signal));
    watchCoverage = applied.coverage;
    if (applied.changed && (signal.reason === 'settled' || applied.state !== previous)) {
      emitCheckpoint('media');
    }
  }

  function resetWatchCoverage(): void {
    watchCoverage = emptyWatchCoverage(
      session ? watchAttemptKey(session.log.created, session.log.seed) : ''
    );
    watchNotice = null;
    watchFitWarning = false;
    watchObservation = null;
  }

  /** Adopt host coverage only for the SAME attempt the host resumed. */
  function adoptHostWatch(loaded: Scenario, resumed: boolean): void {
    resetWatchCoverage();
    resumedHostLog = resumed;
    if (!resumed || hostEntry === 'ab-initio') return;
    const decoded = decodeWatchCoverage(initialWatch, (index) => loaded.nodes[index]?.id ?? null);
    if (!decoded.ok) {
      // A corrupt optional telemetry string is a diagnostic, never a refused
      // resume: the play log already round-tripped, so the attempt stands.
      if (decoded.reason === 'malformed') watchNotice = 'watch-coverage-invalid';
      return;
    }
    watchCoverage = decoded.coverage;
    if (decoded.dropped > 0) watchNotice = 'watch-coverage-dropped';
  }

  /** Serialized coverage for a host checkpoint, fitted to `budget` characters. */
  export function watchCheckpointString(budget: number): string | null {
    if (!scenario) return null;
    const index = new Map(scenario.nodes.map((node, i) => [node.id, i]));
    const path = runtime.path;
    const fitted = fitWatchCoverage(
      watchCoverage,
      (nodeId) => index.get(nodeId) ?? -1,
      budget,
      currentNode?.id ?? null,
      (nodeId) => {
        const at = path.lastIndexOf(nodeId);
        return at < 0 ? Number.MAX_SAFE_INTEGER : path.length - at;
      }
    );
    if (fitted.warnReplayMayBeNeeded) watchFitWarning = true;
    return fitted.watch;
  }

  // A host attempt the LMS already recorded as finished stays finished: the
  // watch AND below must not walk a recorded completion backwards. Only for the
  // SAME resumed attempt — an 'ab-initio' entry or an in-session restart is a
  // new attempt and inherits none of that history.
  const preservedHostCompletion = $derived(
    hostAttemptFinalized === true &&
      hostEntry === 'resume' &&
      resumedHostLog &&
      !restartedThisSession
  );

  // Completion is the graph's verdict AND the gate's. `summarizeRuntimeResult`
  // knows about outputs, not about playback, so without this a terminal video
  // Scene reports 'completed' the instant it is reached. Every scenario with no
  // watch requirement is unaffected: the gate is 'absent' and never blocks.
  const isComplete = $derived(runtimeComplete && (!forwardBlocked || preservedHostCompletion));
  const completionPresentation = $derived(
    isComplete && resultSummary
      ? outcomePresentation({
          matchedOutcome: resultSummary.matchedOutcome,
          terminalOutcome: resultSummary.terminalOutcome,
          statuses: scenario?.statuses,
          finalScore: resultSummary.finalScore,
        })
      : null
  );

  // Completion accessibility is transition-driven, not mount-driven. An already
  // complete resumed run — including a one-Scene scenario — renders its heading
  // without stealing focus or announcing itself as though the player just acted.
  let completionHeading = $state<HTMLHeadingElement>();
  let completionAnnouncement = $state('');
  let completionTransitionArmed = $state(false);
  let wasComplete = false;
  $effect(() => {
    const complete = isComplete;
    const presentation = completionPresentation;
    const armed = completionTransitionArmed;
    if (complete && !wasComplete && armed && presentation) {
      completionAnnouncement = `${presentation.heading}. ${presentation.label}.`;
      void tick().then(() => {
        // Do not scroll past the newly focused terminal scene. Its result is also
        // announced by the live region. Other hosts keep their summary focus.
        if (!manageSceneFocus && (!standalonePage || document.activeElement !== sceneHeading))
          completionHeading?.focus();
      });
    } else if (!complete) {
      completionAnnouncement = '';
    }
    wasComplete = complete;
  });

  // Persist the log after every step only when the resolved run policy permits it.
  // Origin never controls persistence; only a valid Builder test ticket disables it.
  // saveLog reports (and logs) a failed write — quota exceeded etc. — instead of
  // throwing, so a full localStorage never crashes play; the run just continues
  // in memory.
  const activeLearningHost = $derived(learningHost ?? host);

  // Solo runs are recorded on this device by default (owner decision, 2026-12-02): only the
  // standalone Player's own persisted play, never presented, package, preview or test runs.
  const soloRecording = $derived(
    !packageMode &&
      !runPersistence &&
      !liveScenario &&
      !presentationRecorder &&
      !learningHost &&
      !host &&
      run.mode === 'play' &&
      run.persistence === 'persisted'
  );
  let soloRunId = $state<string | null>(null);
  $effect(() => {
    if (!soloRecording || !scenario || !session) return;
    if (!soloRunId) soloRunId = currentSoloRunId(scenario.id, session.log);
    // A finished run opened again before history existed is recorded when its end is shown.
    if (!soloRunId && isComplete) soloRunId = recordSoloRun(scenario, session.log);
  });

  // The slide colors this visit shows, kept with the run so its PDF prints the slides as they
  // looked. Rewritten on every change, so the record holds what the visit ended with.
  $effect(() => {
    if (!soloRecording || !scenario || !session || !currentNode || !isSlidesScene) return;
    void $resolvedTheme;
    // The same Appearance name SlidesView reads for "Use app colors" (readAppCanvas).
    const root = typeof document === 'undefined' ? null : document.documentElement;
    const appearance =
      root?.dataset.appTheme ?? (root?.classList.contains('dark') ? 'dark' : 'light');
    const color = viewerAppSlideColors && isRoomCanvas(appearance) ? appearance : 'deck';
    const visit = sceneVisitNumber(session.log.steps, currentNode.id);
    if (visit !== null)
      recordRunSlideColor(scenario.id, session.log.created, currentNode.id, visit, color);
  });

  function persist(): boolean {
    if (run.persistence !== 'persisted' || !session) return true;
    if (runPersistence) return runPersistence.save(session.log);
    if (!packageMode) {
      const saved = saveLog(session.log);
      if (soloRecording && scenario) soloRunId = recordSoloRun(scenario, session.log) ?? soloRunId;
      return saved;
    }
    return true;
  }

  function elapsedMs(): number {
    return launchStartedAt > 0 ? Math.max(0, performance.now() - launchStartedAt) : 0;
  }

  function learningProgress(): LearningPlayerProgress | null {
    if (!session || !currentNode) return null;
    return {
      nodeId: currentNode.id,
      title: renderedTitle,
      percent: progress,
      isComplete,
      elapsedMs: elapsedMs(),
      log: session.log,
    };
  }

  function emitCheckpoint(reason: LearningPlayerCheckpoint['reason']): void {
    const update = learningProgress();
    if (update) void activeLearningHost?.onCheckpoint?.({ ...update, reason });
  }

  // Test Mode badge text. A run that ENTERED at a mid-graph scene (entry != the
  // scenario's start node) is labelled honestly with that scene's title, so the
  // author sees they are testing one scene — not the whole scenario from the top.
  const testBadgeLabel = $derived.by<string | null>(() => {
    if (run.mode !== 'test' || !scenario) return null;
    const startId = getStartNode(scenario)?.id;
    if (entryStartNodeId && entryStartNodeId !== startId) {
      const title = scenario.nodes.find((n) => n.id === entryStartNodeId)?.data.title?.trim();
      return title ? `Testing: ${title}` : 'Testing scene';
    }
    return 'Test Mode';
  });

  // One resolved exit object drives every Player surface. It is constructed only
  // from the closed launch origin plus the loaded Scenario — never returnTo,
  // referrer, an arbitrary path, or browser history. Embedded mobile keeps its
  // established host-shell behavior; the origin contract governs standalone play.
  const playerExit = $derived(
    packageMode
      ? { href: '#', label: 'Exit', ariaLabel: 'Exit learning activity' }
      : embedded
        ? { href: '/', label: 'Back to Home', ariaLabel: 'Back to Home' }
        : resolvePlayerExit(launch.origin, scenario)
  );

  const sceneEditHref = $derived(
    run.mode === 'test' && launch.origin.kind === 'builder' ? playerExit.href : null
  );

  function prepareSceneEdit(): void {
    if (!sceneEditHref || !scenario) return;
    prepareBuilderSceneEdit(scenario, currentNode?.id ?? null);
  }

  // Content/title resolve through the Scenario's declared engine. Slides are
  // structurally different from prose: authored separators are parsed exactly
  // once, then fixed surfaces resolve as one conditional document while retaining
  // their authored buckets. Runtime text can change contents but never coordinates.
  const renderedTitle = $derived(
    currentNode ? resolveTextBindings(markupEngine, currentNode.data.title ?? '', ctx) : ''
  );
  let playerHeader = $state<HTMLElement>();
  let sceneHeading = $state<HTMLHeadingElement>();
  let sceneAnnouncement = $state('');
  let lastShownSession: PlayLogSession | null = null;
  $effect(() => {
    if ((!standalonePage && !manageSceneFocus) || interactionLocked || !sceneHeading || !session)
      return;
    const changed = lastShownSession !== null && lastShownSession !== session;
    lastShownSession = session;
    if (!changed) return;
    // Session identity changes on a committed route, including Back and self-loops,
    // not when View changes or a deck moves. Never take focus from an embedded host control.
    const heading = sceneHeading;
    if (
      standalonePage ||
      document.activeElement === document.body ||
      playerRoot?.contains(document.activeElement)
    ) {
      const header = playerHeader ?? sceneFocusHeader;
      heading.style.scrollMarginTop = `${(header?.getBoundingClientRect().height ?? 0) + 8}px`;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    if (manageSceneFocus) {
      // Clear between visits so a self-loop with the same title is announced again.
      sceneAnnouncement = '';
      const title = untrack(() => renderedTitle);
      let cancelled = false;
      void tick().then(() => {
        if (!cancelled) sceneAnnouncement = `Scene: ${title || 'Untitled scene'}`;
      });
      return () => {
        cancelled = true;
      };
    }
  });
  const isSlidesScene = $derived(!!currentNode && pipelineForNode(currentNode).body === 'slides');
  const authoredSlidesSource = $derived(isSlidesScene ? (currentNode?.data.content ?? '') : '');
  const authoredSlidesTemplate = $derived(parseDeckTemplate(authoredSlidesSource));
  const authoredSlidesDeck = $derived(
    resolveDeckTemplate(authoredSlidesTemplate, (source) => source)
  );
  const runtimeSlidesDeck = $derived.by<Deck | null>(() => {
    try {
      return resolveDeckTemplate(
        authoredSlidesTemplate,
        (source) => resolveTextBindings(markupEngine, source, ctx),
        (surfaces) => resolveTextBindingSurfaces(markupEngine, surfaces, ctx)
      );
    } catch {
      return null;
    }
  });
  function ordinarySlidesOccurrenceId(activeSession: PlayLogSession): number {
    const existing = ordinarySlidesOccurrenceIds.get(activeSession);
    if (existing !== undefined) return existing;
    const next = ++nextOrdinarySlidesOccurrenceId;
    ordinarySlidesOccurrenceIds.set(activeSession, next);
    return next;
  }

  // A Scene id and path length are not occurrence ids: linear Back followed by the
  // same route can reopen the same Slides Scene at the same path depth, and Restart
  // can reuse a seed/timestamp millisecond. Every live PlayLogSession object denotes
  // one exact open gameplay occurrence, so bind only ordinary H/V state to that
  // ephemeral identity. Presenter exact-run sidecars remain unchanged.
  const slidesNavigationIdentity = $derived(
    scenario && session && currentNode && isSlidesScene
      ? `${scenario.id}:${ordinarySlidesOccurrenceId(session)}:${currentNode.id}`
      : undefined
  );
  const ordinarySlidesAtFinal = $derived(
    ordinarySlidesPositionState?.navigationIdentity === slidesNavigationIdentity &&
      ordinarySlidesPositionState.isFinal
  );
  // A deck with no authored H/V surfaces can never report a position. Treat that
  // explicit empty-state failure as recoverable so valid standard exits still route;
  // every non-empty ordinary deck remains gated on its reported final surface.
  const ordinarySlidesEmptyRecovery = $derived(
    isSlidesScene && !facilitatedPresentation && runtimeSlidesDeck?.slides.length === 0
  );
  const slidesStandardExitAvailable = $derived(
    !isSlidesScene ||
      facilitatedPresentation ||
      isComplete ||
      ordinarySlidesAtFinal ||
      ordinarySlidesEmptyRecovery
  );

  function reportOrdinarySlidesPosition(state: {
    navigationIdentity?: string;
    position: SlidesPosition;
    isFinal: boolean;
  }): void {
    if (facilitatedPresentation || state.navigationIdentity !== slidesNavigationIdentity) return;
    ordinarySlidesPositionState = {
      navigationIdentity: state.navigationIdentity,
      position: { ...state.position },
      isFinal: state.isFinal,
    };
    // Keep each slide position and reveal step this solo visit shows, with its time, so the
    // run's PDF can print when each slide and step was shown.
    // Untracked: this runs inside SlidesView's effect, which should not re-run on new steps.
    untrack(() => {
      if (!soloRecording || !scenario || !session || !currentNode) return;
      const visit = sceneVisitNumber(session.log.steps, currentNode.id);
      if (visit !== null)
        recordRunSlideShown(
          scenario.id,
          session.log.created,
          currentNode.id,
          visit,
          state.position
        );
    });
  }

  $effect(() => {
    const activeSession = session;
    const node = currentNode;
    if (!facilitatedPresentation || !activeSession || node?.data.sceneMode !== 'slides') {
      if (slidesRenderRequest) slidesRenderRequest.resolve();
      slidesRenderRequest = null;
      requestedSlidesPosition = undefined;
      slidesRenderGeneration = undefined;
      return;
    }
    if (slidesRenderRequest?.session === activeSession && slidesRenderRequest.sceneId === node.id) {
      return;
    }
    const snapshot = facilitatedModeState!.snapshot();
    const stored = snapshot.value.state;
    const resumeExisting = stored?.mode === 'slides' && stored.sceneId === node.id;
    const position = resumeExisting ? stored.position : { horizontal: 0, vertical: 0 };
    if (!isSlidesPositionInDeck(authoredSlidesDeck, position)) {
      presentationSettlementFailed = true;
      return;
    }
    requestSlidesRender(activeSession, node.id, position, 'entry', resumeExisting);
  });

  // Guarded-paths (Design C): render the body through the markup seam — the SAME
  // path the preview uses — so a `[label](choice:id)` PLACEMENT marker resolves
  // engine-side to a live affordance (markdoc) instead of a dead link. Slice 3d:
  // the resolver reflects each output's EDGE GUARD (`gateOutput`) inline — a
  // guarded placed choice renders live only when its guard passes, shown-but-inert
  // when gated-disabled, and as plain prose when gated-hidden. A dangling id → an
  // inert span. Under the `legacy` default this is byte-for-byte the prior
  // applyTemplate→marked→DOMPurify pipeline (legacy.ts delegates to renderContent),
  // so nothing changes by default.
  const choiceState = $derived.by(() => {
    if (!scenario || !currentNode) return () => null;
    const s = scenario;
    const n = currentNode;
    const states = new Map<string, 'live' | 'disabled' | 'hidden'>();
    for (const output of getNodeOutputs(n)) {
      const gate = gateOutput(s, n.id, output, runtime, ctx);
      states.set(output.id, gate.visible ? (gate.enabled ? 'live' : 'disabled') : 'hidden');
    }
    return (id: string) => states.get(id) ?? null;
  });
  const contentRender = $derived.by<{
    html: string;
    audienceAdmission: 'allowed' | 'unsupported' | 'oversized';
  }>(() => {
    let audienceAdmission: 'allowed' | 'unsupported' | 'oversized' = 'unsupported';
    if (!currentNode) return { html: '', audienceAdmission };
    const declaration = scenario?.settings?.markup;
    const knownLegacy =
      markupEngine === 'legacy' &&
      (declaration === undefined || (declaration?.v === 1 && declaration.engine === 'legacy'));
    let observing = true,
      observed = false;
    const observer =
      onAudienceView && knownLegacy
        ? (raw: string, preprocessingSupported: boolean) => {
            if (!observing) return;
            audienceAdmission = 'unsupported';
            if (observed) return;
            observed = true;
            if (!preprocessingSupported) return;
            if (!audienceTextValid(raw, AUDIENCE_LIMITS.viewBytes)) {
              audienceAdmission = 'oversized';
              return;
            }
            if (validateAudienceHtml(raw, true) !== null) audienceAdmission = 'allowed';
          }
        : undefined;
    try {
      // Evidence is a synchronous scalar from this exact native render, not saved source.
      const html = renderMarkup(
        markupEngine,
        currentNode.data.content ?? '',
        ctx,
        choiceState,
        observer
      );
      return { html, audienceAdmission };
    } finally {
      observing = false;
    }
  });
  const resolvedContent = $derived(contentRender.html);

  function neutralizeInlineChoices(html: string): string {
    if (!html || typeof document === 'undefined') return html;
    const template = document.createElement('template');
    template.innerHTML = html;
    for (const anchor of template.content.querySelectorAll<HTMLAnchorElement>(
      'a[data-choice-id].cy-choice'
    )) {
      const replacement = document.createElement('span');
      replacement.className = `${anchor.className} cy-choice-disabled`.trim();
      replacement.setAttribute('aria-disabled', 'true');
      replacement.replaceChildren(...anchor.childNodes);
      anchor.replaceWith(replacement);
    }
    return template.innerHTML;
  }

  const displayedContent = $derived(
    interactionLocked ? neutralizeInlineChoices(resolvedContent) : resolvedContent
  );
  // The body HTML this player ACTUALLY renders — the suppression evidence below
  // must come from what the page really shows. Slides Mode hands the RAW content
  // to <SlidesView>, which renders a deck inside a sandboxed iframe: a placement
  // marker there is never a live affordance, so the deck contributes no evidence
  // (empty string ⇒ nothing suppressed ⇒ every choice keeps its button).
  const bodyHtml = $derived(isSlidesScene ? '' : resolvedContent);
  // Can this surface render a placement marker AT ALL? The measured engine
  // capability (markdoc only), and never inside a deck.
  const rendersPlacements = $derived(
    !isSlidesScene && capabilitiesFor(markupEngine).placementMarkers
  );
  // Suppression of the DUPLICATE affordance for an output PLACED inline via a
  // `[label](choice:id)` / `[label](input:id)` marker. The marker alone is only
  // the author's REQUEST: on the shipped `legacy` engine (and in remark, and in a
  // deck) it renders as inert prose, so keying suppression on the marker alone
  // dead-ended `n-contain` (both its choices placed → both buttons gone → no way
  // forward). `placementSuppressor` requires the engine's real emitted ELEMENT
  // for an ENABLED output and shows the button otherwise — see scenePlacements.ts.
  // Still derived live, so deleting the marker demotes the choice back to a
  // button for free (no persisted source.kind).
  const suppress = $derived(
    placementSuppressor(currentNode?.data.content ?? '', bodyHtml, rendersPlacements)
  );
  // The rendered body split into html / input / stage segments on the engine's
  // slot placeholders. No slot → a single html segment (byte-identical fast path);
  // `hasSlots` gates the split so marker-free content keeps the one <Markdown>.
  const hasSlots = $derived(hasContentSlots(displayedContent));
  const contentSegments = $derived(splitContentSlots(displayedContent));

  // Outputs paired with their live gate state; hidden ones filtered out.
  const visibleOutputs = $derived.by(() => {
    if (!scenario || !currentNode) return [];
    const s = scenario;
    const n = currentNode;
    return getNodeOutputs(n)
      .map((output) => ({ output, gate: gateOutput(s, n.id, output, runtime, ctx) }))
      .filter((o) => o.gate.visible);
  });

  // The player-input element kinds: a node presenting any of these is an "input
  // page" that submits a captured value rather than picking a button.
  const INPUT_KINDS = ['text', 'number', 'enum', 'multi', 'boolean'];
  const isInputKind = (t: string | undefined) => !!t && INPUT_KINDS.includes(t);
  // Every VISIBLE input output (strip + placed) — the seed + the slot lookup use
  // this; the strip filters placed ones out below.
  const allInputOutputs = $derived(visibleOutputs.filter(({ output }) => isInputKind(output.type)));
  // The affordance-strip inputs: visible inputs NOT rendered inline at a slot.
  // A placed input renders at its slot, so it's dropped here (demote-on-delete:
  // remove the marker and it reappears in the strip, derived live). An enabled
  // input is dropped only when the body really mounts its slot — otherwise the
  // scene would have no way to submit at all.
  const inputOutputs = $derived(allInputOutputs.filter(({ output }) => !suppress.input(output.id)));
  // id → gated input, for the inline slot render. A gate-HIDDEN input is already
  // absent from visibleOutputs, so a slot for it finds nothing and renders empty.
  const inputGateById = $derived(new Map(allInputOutputs.map((o) => [o.output.id, o])));
  // Multi-field form (OutputType 'submit'): a Scene with input fields plus
  // EXACTLY ONE declared `submit` Output renders one form whose single button
  // carries that Output's label; the fields no longer submit (or route) one by
  // one. Zero or several submit Outputs keep the per-field Submit unchanged.
  // A gate-hidden submit stays the form's button, disabled (fail closed).
  const formSubmit = $derived.by<{ output: Output; gate: GateResult } | null>(() => {
    if (!scenario || !currentNode || allInputOutputs.length === 0) return null;
    const submits = getNodeOutputs(currentNode).filter((output) => output.type === 'submit');
    if (submits.length !== 1) return null;
    const gate = gateOutput(scenario, currentNode.id, submits[0], runtime, ctx);
    return {
      output: submits[0],
      gate: gate.visible ? gate : { ...gate, enabled: false },
    };
  });
  // The standard surface shows the input page (not the choice band) whenever the
  // Scene has strip inputs OR owns a form submit (whose button lives in the strip
  // even when every field is placed inline).
  const standardInputPage = $derived(inputOutputs.length > 0 || formSubmit !== null);
  // A choice the body really renders inline shows ONLY inline — its duplicate
  // button is suppressed here. Deleting the marker (or the engine not emitting
  // the affordance) restores the button live, with no reconcile write.
  const buttonOutputs = $derived(
    visibleOutputs.filter(
      ({ output, gate }) =>
        !isInputKind(output.type) &&
        output.id !== formSubmit?.output.id &&
        !suppress.choice(output.id, gate.enabled) &&
        !regionRendersAsHotspot(hasPlayableVideo, videoRegions.has(output.id)) &&
        !projectsOnSpatialStage(isImageScene, hasResolvedImage, imageRegions.has(output.id))
    )
  );

  // Video Mode (v1): the stage config + hotspots. A region-carrying `area`
  // output renders ON the video (suppressed from the strip above, mirroring the
  // inline placements); an output WITHOUT a valid region stays a normal button —
  // fail-safe degradation, and how old players render a video scenario.
  const isVideoScene = $derived(!!currentNode && pipelineForNode(currentNode).body === 'video');
  // The video stage renders inline (at the `[label](video:stage)` marker) only when
  // this IS a video scene AND the body carries the placement marker. Absent marker
  // → the stage LEADS (below), the byte-identical pre-marker behavior.
  const stagePlacedInline = $derived(isVideoScene && hasVideoStageSlot(resolvedContent));
  const videoConfig = $derived(isVideoScene ? videoConfigFor(currentNode) : null);
  const videoRegions = $derived(
    isVideoScene ? regionsFor(currentNode) : new Map<string, VideoRegion>()
  );

  // Async source resolution (video-upload v2). An `asset:` ref resolves to a
  // local object URL (null when the blob is missing on this device); an https
  // src passes through. This $effect OWNS the object URL's revoke lifecycle —
  // cleanup runs on src change (scene navigation) and unmount, per the store's
  // revoke contract. `videoResolved` non-null ⇒ the stage has a PLAYABLE video.
  let videoResolved = $state<ResolvedVideoSrc | null>(null);
  let videoResolving = $state(false);
  // YouTube embed can fail AFTER resolution (script blocked / player error). The
  // stage reports it via onPlayableChange; we treat a dead embed as not-playable
  // so region outputs degrade to ordinary buttons (no dead-end choices). Reset on
  // every src change below (a new scene starts optimistic).
  let ytEmbedFailed = $state(false);
  $effect(() => {
    const src = videoConfig?.src ?? null;
    videoResolved = null;
    videoResolving = !!src;
    ytEmbedFailed = false;
    if (!src) return;
    let active = true;
    let got: ResolvedVideoSrc | null = null;
    resolveVideoSrc(src, assetResolver).then((r) => {
      if (!active) {
        r?.revoke?.();
        return;
      }
      got = r;
      videoResolved = r;
      videoResolving = false;
    });
    return () => {
      active = false;
      videoResolving = false;
      got?.revoke?.();
    };
  });
  // FAIL-SAFE: region outputs are suppressed from the button strip / rendered as
  // hotspots ONLY when the video is actually playable. A null config or a missing
  // local asset ⇒ not playable ⇒ regions fall back to ordinary buttons (no
  // dead-end choices). v1 keyed suppression on video-mode alone — the bug fixed.
  const hasPlayableVideo = $derived(isVideoScene && videoResolved !== null && !ytEmbedFailed);
  const videoHotspots = $derived(
    visibleOutputs
      .filter(({ output }) => regionRendersAsHotspot(hasPlayableVideo, videoRegions.has(output.id)))
      .map(({ output, gate }) => ({ output, gate, region: videoRegions.get(output.id)! }))
  );

  // Image Mode: gate first, then project only a resolved raster + valid matching
  // presentation. Hidden Outputs never reach either surface. Missing/invalid image
  // or malformed geometry keeps the original Output in StandardAffordances.
  const isImageScene = $derived(!!currentNode && pipelineForNode(currentNode).body === 'image');
  const imageConfig = $derived(isImageScene ? imageConfigFor(currentNode) : null);
  const imageSrc = $derived(imageConfig?.src ?? null);
  const imageRegions = $derived(isImageScene ? imageRegionsFor(currentNode) : new Map());
  let imageResolved = $state<ResolvedImageScene | null>(null);
  let imageResolving = $state(false);
  $effect(() => {
    const src = imageSrc;
    imageResolved = null;
    imageResolving = !!src;
    if (!src) return;
    let active = true;
    let got: ResolvedImageScene | null = null;
    resolveImageScene({ src }, assetResolver).then((resolvedImage) => {
      if (!active) {
        resolvedImage?.revoke();
        return;
      }
      got = resolvedImage;
      imageResolved = resolvedImage;
      imageResolving = false;
    });
    return () => {
      active = false;
      imageResolving = false;
      got?.revoke();
    };
  });
  // A resolving stage has no hotspot DOM yet, so its Outputs must remain ordinary
  // controls until the decoded image and overlay mount together. This keeps the
  // Scene routable during async resolution instead of briefly exposing no action.
  const hasResolvedImage = $derived(isImageScene && imageResolved !== null);
  const imageHotspots = $derived(
    visibleOutputs
      .filter(({ output }) =>
        projectsOnSpatialStage(isImageScene, hasResolvedImage, imageRegions.has(output.id))
      )
      .map(({ output, gate }) => ({ output, gate, region: imageRegions.get(output.id)! }))
  );

  // Presentation Slice 2 records only the authored Decision controls that the
  // participant surface actually mounts. Inline placement comes from the same
  // emitted-markup suppressor as the DOM; standard controls come from the exact
  // arrays handed to StandardAffordances. No labels, values, or prose cross this seam.
  const decisionAffordanceFacts = $derived.by<ResolvedDecisionAffordanceFact[]>(() => {
    if (currentNode?.data.sceneMode !== 'decision') return [];
    const hasStandardSurface =
      pipelineForNode(currentNode).affordances === 'standard' && !isComplete;
    const standardInputs = new Set(
      hasStandardSurface ? inputOutputs.map(({ output }) => output.id) : []
    );
    const standardButtons = new Set(
      hasStandardSurface && !standardInputPage ? buttonOutputs.map(({ output }) => output.id) : []
    );
    return visibleOutputs.flatMap(({ output, gate }): ResolvedDecisionAffordanceFact[] => {
      const control = isInputKind(output.type) ? 'input' : 'choice';
      const inline =
        control === 'input' ? suppress.input(output.id) : suppress.choice(output.id, gate.enabled);
      if (inline) {
        return [
          {
            outputId: output.id,
            control,
            visible: true,
            enabled: gate.enabled,
            surface: 'scene-content',
            placement: 'inline',
          },
        ];
      }
      const standard =
        control === 'input' ? standardInputs.has(output.id) : standardButtons.has(output.id);
      return standard
        ? [
            {
              outputId: output.id,
              control,
              visible: true,
              enabled: gate.enabled,
              surface: 'standard-affordances',
              placement: control === 'choice' ? standardChoicePlacement : 'after-content',
            },
          ]
        : [];
    });
  });

  const displayedOutputAffordances = $derived.by<ConfirmedAffordanceSummary[]>(() => {
    if (!currentNode) return [];
    const standardSurface = pipelineForNode(currentNode).affordances === 'standard' && !isComplete;
    const displayedIds = new Set<string>();
    for (const { output, gate } of visibleOutputs) {
      if (isInputKind(output.type)) {
        if (
          suppress.input(output.id) ||
          (standardSurface && inputOutputs.some((item) => item.output.id === output.id))
        ) {
          displayedIds.add(output.id);
        }
        continue;
      }
      if (
        suppress.choice(output.id, gate.enabled) ||
        (standardSurface &&
          !standardInputPage &&
          buttonOutputs.some((item) => item.output.id === output.id)) ||
        videoHotspots.some((item) => item.output.id === output.id) ||
        imageHotspots.some((item) => item.output.id === output.id)
      ) {
        displayedIds.add(output.id);
      }
    }
    return visibleOutputs
      .filter(({ output }) => displayedIds.has(output.id))
      .slice(0, Math.max(0, PRESENTER_PROTOCOL_MAX_AFFORDANCES - 3))
      .map(({ output, gate }) => ({
        id: output.id,
        kind: isInputKind(output.type) ? 'input' : 'choice',
        label: output.label?.slice(0, 4_096) ?? '',
        enabled: isInputKind(output.type) ? !interactionLocked && gate.enabled : gate.enabled,
      }));
  });

  function immutableProjection(value: PlayerConfirmedProjection): PlayerConfirmedProjection {
    const freeze = (input: unknown): void => {
      if (!input || typeof input !== 'object' || Object.isFrozen(input)) return;
      Object.freeze(input);
      for (const child of Object.values(input as Record<string, unknown>)) freeze(child);
    };
    freeze(value);
    return value;
  }

  function boundedProjectionHtml(html: string): string {
    return new TextEncoder().encode(html).byteLength <= PRESENTER_PROTOCOL_MAX_HTML_BYTES
      ? html
      : '<p>Rendered content exceeds the presenter projection limit.</p>';
  }

  function modeFailureReason(
    reason: PresentationModeStateFailureReason
  ): NonNullable<PlayerConfirmedProjection['persistence']['reason']> {
    if (reason === 'missing') return 'missing';
    if (reason === 'refused-version') return 'refused-version';
    if (reason === 'revision-mismatch' || reason === 'binding-mismatch') {
      return 'revision-mismatch';
    }
    if (reason === 'size-cap') return 'size-cap';
    if (reason === 'write-failed') return 'write-failed';
    if (reason === 'unavailable') return 'unavailable';
    return 'corrupt';
  }

  function slidesModeAdapter(node: ScenarioNode): SlidesModeAdapterProjection {
    if (confirmedSlidesSceneId !== node.id || !confirmedSlidesPosition || !runtimeSlidesDeck) {
      return { mode: 'slides', status: 'unavailable', reason: 'invalid-position' };
    }
    const authored = deriveSlidesPresenterAdapter(
      authoredSlidesDeck,
      confirmedSlidesPosition,
      visibleOutputs
    );
    if (authored.status === 'unavailable') return { mode: 'slides', ...authored };
    const runtime = getSlidesPositionState(runtimeSlidesDeck, confirmedSlidesPosition);
    if (!runtime || slideStepCount(runtime.current) !== slideStepCount(authored.state.current))
      return { mode: 'slides', status: 'unavailable', reason: 'invalid-position' };
    return {
      mode: 'slides',
      status: 'available',
      position: { ...authored.state.position },
      ordinal: authored.state.ordinal,
      total: authored.state.total,
      previous: authored.state.previous ? { ...authored.state.previous } : null,
      next: authored.state.next ? { ...authored.state.next } : null,
      currentPreviewHtml: slideFormattingPreview(
        projectSlideMarkup(slideStepMarkup(runtime.current.content), runtime.position.step ?? 0)
          .html,
        PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES
      ),
      nextPreviewHtml: runtime.nextSubSlide
        ? slideFormattingPreview(
            projectSlideMarkup(
              slideStepMarkup(runtime.nextSubSlide.content),
              runtime.next?.step ?? 0
            ).html,
            PRESENTER_PROTOCOL_MAX_PREVIEW_HTML_BYTES
          )
        : null,
      currentSpeakerNoteHtml:
        runtime.currentNote === null
          ? null
          : renderPresentationMarkdownPreview(
              runtime.currentNote,
              PRESENTER_PROTOCOL_MAX_NOTE_HTML_BYTES
            ),
      exit: authored.exit ? { ...authored.exit } : null,
    };
  }

  /** Two or more end-of-deck buttons on a facilitated Slides Scene, offered only once
   * the confirmed position is the final surface (no single exit, no next position). */
  function slidesEndChoices(
    node: ScenarioNode,
    adapter: SlidesModeAdapterProjection
  ): { outputId: string; label: string; enabled: boolean }[] {
    if (adapter.status !== 'available' || adapter.next !== null || adapter.exit) return [];
    if (confirmedSlidesSceneId !== node.id || !confirmedSlidesPosition) return [];
    const authored = deriveSlidesPresenterAdapter(
      authoredSlidesDeck,
      confirmedSlidesPosition,
      visibleOutputs
    );
    return authored.status === 'available'
      ? authored.choices.map((choice) => ({ ...choice, label: choice.label.slice(0, 4_096) }))
      : [];
  }

  function buildConfirmedProjection(
    node: ScenarioNode,
    recorder: PresentationRecorder | null
  ): PlayerConfirmedProjection {
    const mode = sceneEnteredData(node).sceneMode;
    const specializedMode = mode !== null && mode !== 'decision' ? mode : null;
    const persistence = runPersistence?.snapshot?.() ?? {
      status: 'failed' as const,
      revision: 0,
      reason: 'missing' as const,
    };
    const modeSnapshot = facilitatedPresentation
      ? facilitatedModeState!.snapshot()
      : {
          status: 'durable' as const,
          value: { revision: 0 },
          reason: null,
        };
    let eventSnapshot: ReturnType<PresentationRecorder['snapshot']> | null = null;
    try {
      eventSnapshot = recorder?.snapshot() ?? null;
    } catch {
      presentationSettlementFailed = true;
    }
    const standardSurface = pipelineForNode(node).affordances === 'standard';
    const replayVisible =
      standardSurface && isComplete && allowReplay && scenario?.settings?.allowReplay !== false;
    const affordances = [...displayedOutputAffordances];
    const reservedId = (base: string): string => {
      let candidate = base;
      while (affordances.some((affordance) => affordance.id === candidate)) candidate += '_';
      return candidate;
    };
    if (standardSurface && !isComplete && canContinue) {
      affordances.push({
        id: reservedId('__cynario_continue__'),
        kind: 'continue',
        label: 'Continue',
        enabled: true,
      });
    }
    if (!isComplete && canBack) {
      affordances.push({
        id: reservedId('__cynario_back__'),
        kind: 'back',
        label: 'Go back',
        enabled: true,
      });
    }
    if (replayVisible) {
      affordances.push({
        id: reservedId('__cynario_restart__'),
        kind: 'restart',
        label: 'Play again',
        enabled: false,
      });
    }
    const boundedAffordances = affordances.slice(0, PRESENTER_PROTOCOL_MAX_AFFORDANCES);
    const modeAdapter = mode === 'slides' ? slidesModeAdapter(node) : null;
    const gameplayBackAvailable =
      !isComplete &&
      canBack &&
      (mode !== 'slides' || (modeAdapter?.status === 'available' && modeAdapter.previous === null));
    const slidesChoices =
      mode === 'slides' && modeAdapter && !isComplete
        ? slidesEndChoices(node, modeAdapter).slice(0, PRESENTER_PROTOCOL_MAX_AFFORDANCES - 3)
        : [];
    const protocolAffordances =
      mode === 'slides'
        ? [
            ...slidesChoices.map((choice) => ({
              id: choice.outputId,
              kind: 'choice' as const,
              label: choice.label,
              enabled: choice.enabled,
            })),
            ...boundedAffordances.filter(
              (affordance) =>
                affordance.kind !== 'choice' &&
                affordance.kind !== 'continue' &&
                (affordance.kind !== 'back' || gameplayBackAvailable) &&
                !slidesChoices.some((choice) => choice.outputId === affordance.id)
            ),
          ].slice(0, PRESENTER_PROTOCOL_MAX_AFFORDANCES)
        : boundedAffordances;
    const choices =
      mode === 'slides'
        ? slidesChoices
        : mode === 'decision'
          ? boundedAffordances
              .filter(
                (affordance): affordance is ConfirmedAffordanceSummary & { kind: 'choice' } =>
                  affordance.kind === 'choice'
              )
              .slice(0, PRESENTER_PROTOCOL_MAX_CHOICES)
              .map((affordance) => ({
                outputId: affordance.id,
                label: affordance.label,
                enabled: affordance.enabled,
              }))
          : [];
    const projection: PlayerConfirmedProjection = {
      facilitatedRevision: persistence.revision,
      modeStateRevision: modeSnapshot.value.revision,
      confirmedCommandId,
      sceneId: node.id,
      sceneMode: mode,
      renderedTitle: renderedTitle.slice(0, 2_048),
      renderedBodyHtml: specializedMode ? null : boundedProjectionHtml(displayedContent),
      specializedMode,
      modeAdapter,
      completion: { percent: progress, complete: isComplete },
      affordances: protocolAffordances,
      choices,
      canContinue: mode === 'slides' ? false : standardSurface && !isComplete && canContinue,
      canBack: gameplayBackAvailable,
      presentationEvents: {
        revision: eventSnapshot?.run.revision ?? 0,
        count: eventSnapshot?.events.length ?? 0,
        incomplete:
          presentationSettlementFailed || !eventSnapshot || eventSnapshot.incomplete !== null,
      },
      persistence:
        persistence.status === 'failed'
          ? { status: 'failed', reason: persistence.reason }
          : modeSnapshot.status === 'failed'
            ? { status: 'failed', reason: modeFailureReason(modeSnapshot.reason) }
            : { status: 'durable', reason: null },
    };
    if (!isPlayerConfirmedProjection(projection)) {
      throw new Error('Player produced an invalid confirmed projection.');
    }
    return immutableProjection(projection);
  }

  function presentationCommitSucceeded(result: PresentationCommitResult): boolean {
    return result.status === 'appended' || result.status === 'deduped';
  }

  function rejectPendingPresenterCommand(
    commandId: number,
    reason: PresenterCommandRejectionReason
  ): void {
    if (pendingPresenterCommand?.commandId !== commandId) return;
    const pending = pendingPresenterCommand;
    pendingPresenterCommand = null;
    pending.resolve({ status: 'rejected', reason });
  }

  // State entry is not evidence that a participant saw a Scene. Wait until the
  // final participant DOM commits (and, for Slides, the exact target iframe loads),
  // settle participant-owned Mode state before the event log, then emit one bounded
  // confirmed projection from the exact still-current Scenario/session/Scene.
  $effect(() => {
    const recorder = presentationRecorder;
    const modeController = facilitatedModeState;
    const callback = onConfirmedProjection;
    const audienceCallback = onAudienceView;
    void audienceViewportRevision;
    const audienceTitle = renderedTitle;
    const audienceBody = displayedContent;
    const audienceDecisionAdmission = contentRender.audienceAdmission;
    const audienceDeck = runtimeSlidesDeck;
    const audienceUnsupportedDecision =
      hasSlots ||
      allInputOutputs.length > 0 ||
      decisionAffordanceFacts.some((fact) => fact.placement === 'inline');
    const audienceChoices =
      showStandardAffordances &&
      !isComplete &&
      slidesStandardExitAvailable &&
      inputOutputs.length === 0
        ? buttonOutputs.map(({ output, gate }) => ({
            label: output.label ?? '',
            availability: gate.enabled ? ('available' as const) : ('unavailable' as const),
          }))
        : [];
    const audienceRenderGeneration = audienceCallback
      ? (audienceGeneration = Math.min(0xffff_ffff, audienceGeneration + 1))
      : 0;
    lastAudienceConfirmed = null;
    audienceStillCurrent = null;
    if (audienceCallback) {
      try {
        audienceCallback({ generation: audienceRenderGeneration, event: 'invalidated' });
      } catch {
        /* Audience callbacks never change local settlement. */
      }
    }
    const activeScenario = scenario;
    const activeSession = session;
    const node = currentNode;
    const commandIdAtRender = confirmedCommandId;
    const slidesRequestAtRender = slidesRenderRequest;
    const projectionRenderInputs = [
      renderedTitle,
      authoredSlidesSource,
      authoredSlidesDeck,
      runtimeSlidesDeck,
      displayedContent,
      progress,
      isComplete,
      displayedOutputAffordances,
      visibleOutputs,
      canContinue,
      canBack,
      interactionLocked,
      requestedSlidesPosition,
      slidesRenderGeneration,
    ];
    void projectionRenderInputs;
    const route = activeSession ? presentationRouteIdentityFromPlayLog(activeSession.log) : null;
    const decision = node ? projectDecisionShown(node, decisionAffordanceFacts) : null;
    if ((!recorder && !callback) || !activeScenario || !activeSession || !node || !route) return;

    const controller = new AbortController();
    const stillCurrent = () =>
      !controller.signal.aborted &&
      presentationRecorder === recorder &&
      facilitatedModeState === modeController &&
      scenario === activeScenario &&
      session === activeSession &&
      currentNode === node &&
      confirmedCommandId === commandIdAtRender &&
      (node.data.sceneMode !== 'slides' || slidesRenderRequest === slidesRequestAtRender);

    void (async () => {
      try {
        await tick();
        if (!stillCurrent()) return;
        const binding = recorder ? await presentationRunBinding(activeScenario) : null;
        if (!stillCurrent()) return;

        if (facilitatedPresentation && modeController && recorder) {
          if (node.data.sceneMode === 'slides') {
            const request = slidesRequestAtRender;
            if (
              !request ||
              request.session !== activeSession ||
              request.sceneId !== node.id ||
              !runtimeSlidesDeck ||
              !isSlidesPositionInDeck(authoredSlidesDeck, request.position) ||
              !isSlidesPositionInDeck(runtimeSlidesDeck, request.position)
            ) {
              throw new Error('Slides render request is unavailable.');
            }
            await request.promise;
            if (!stillCurrent()) return;
            if (
              !modeController.set(
                { mode: 'slides', sceneId: node.id, position: request.position },
                activeSession.log
              )
            ) {
              throw new Error('Slides Mode state could not be persisted.');
            }
            const slide = {
              sceneId: node.id,
              sceneMode: 'slides' as const,
              position: { ...request.position },
            };
            const committed = request.resumeExisting
              ? await recorder.commitSlide({
                  route,
                  slide,
                  binding: binding!,
                  signal: controller.signal,
                })
              : await recorder.commit({
                  route,
                  scene: sceneEnteredData(node),
                  slide,
                  binding: binding!,
                  signal: controller.signal,
                });
            if (!stillCurrent()) return;
            if (!presentationCommitSucceeded(committed)) {
              throw new Error('Slides presentation event could not be persisted.');
            }
            confirmedSlidesSceneId = node.id;
            confirmedSlidesPosition = { ...request.position };
          } else {
            if (!modeController.clear(activeSession.log)) {
              throw new Error('Presentation Mode state could not be cleared.');
            }
            confirmedSlidesSceneId = null;
            confirmedSlidesPosition = null;
            const committed = await recorder.commit({
              route,
              scene: sceneEnteredData(node),
              decision,
              binding: binding!,
              signal: controller.signal,
            });
            if (!stillCurrent()) return;
            if (!presentationCommitSucceeded(committed)) {
              throw new Error('Presentation event could not be persisted.');
            }
          }
        } else if (recorder) {
          const committed = await recorder.commit({
            route,
            scene: sceneEnteredData(node),
            decision,
            binding: binding!,
            signal: controller.signal,
          });
          if (!stillCurrent()) return;
          if (!presentationCommitSucceeded(committed)) {
            throw new Error('Presentation event could not be persisted.');
          }
        } else if (interactionLocked) {
          throw new Error('Facilitated persistence is unavailable.');
        }

        if (!stillCurrent()) return;
        const projection = buildConfirmedProjection(node, recorder);
        lastConfirmedProjection = projection;
        try {
          callback?.(projection);
        } finally {
          if (pendingPresenterCommand?.commandId === commandIdAtRender) {
            const pending = pendingPresenterCommand;
            pendingPresenterCommand = null;
            pending.resolve({ status: 'confirmed', projection });
          }
        }
        if (
          audienceCallback &&
          facilitatedPresentation &&
          recorder &&
          modeController &&
          !projection.presentationEvents.incomplete &&
          projection.persistence.status === 'durable' &&
          audienceRenderGeneration < 0xffff_ffff &&
          stillCurrent()
        ) {
          let view: AudienceView = audienceUnavailable('unsupported');
          if (!audienceTextValid(audienceTitle, AUDIENCE_LIMITS.titleBytes)) {
            view = audienceUnavailable('oversized');
          } else if (
            node.data.sceneMode === 'slides' &&
            audienceDeck &&
            confirmedSlidesPosition &&
            confirmedSlidesSceneId === node.id
          ) {
            const selected = getSubSlideAt(audienceDeck, confirmedSlidesPosition);
            const iframe = audienceContentElement?.querySelector('iframe');
            if (selected && !audienceTextValid(selected.content, AUDIENCE_LIMITS.viewBytes)) {
              view = audienceUnavailable('oversized');
            } else if (selected && iframe) {
              const bodyHtml = renderAudienceSlideBody(
                selected.content,
                confirmedSlidesPosition.step ?? 0,
                animateRequestedStep
              );
              if (bodyHtml !== null) {
                view =
                  validateAudienceView({
                    version: 1,
                    kind: 'slides',
                    sceneTitle: audienceTitle,
                    bodyHtml,
                    theme: (audienceDeck.head.theme ?? 'black') as AudienceTheme,
                    logicalWidthPx: iframe.clientWidth,
                    logicalHeightPx: iframe.clientHeight,
                  }) ?? audienceUnavailable('unsupported');
              }
            }
          } else if (
            (node.data.sceneMode ?? 'decision') === 'decision' &&
            !audienceUnsupportedDecision
          ) {
            if (audienceDecisionAdmission !== 'allowed') {
              view = audienceUnavailable(audienceDecisionAdmission);
            } else if (
              audienceChoices.length > AUDIENCE_LIMITS.choices ||
              audienceChoices.some(
                (choice) => !audienceTextValid(choice.label, AUDIENCE_LIMITS.labelBytes)
              ) ||
              !audienceTextValid(audienceBody, AUDIENCE_LIMITS.viewBytes)
            ) {
              view = audienceUnavailable('oversized');
            } else {
              const bodyHtml = validateAudienceHtml(
                node.data.content ? audienceBody : '<p>No content</p>',
                true
              );
              if (bodyHtml !== null)
                view =
                  validateAudienceView({
                    version: 1,
                    kind: 'decision',
                    sceneTitle: audienceTitle,
                    bodyHtml,
                    choices: audienceChoices,
                  }) ?? audienceUnavailable('oversized');
            }
          }
          if (stillCurrent()) {
            lastAudienceConfirmed = {
              generation: audienceRenderGeneration,
              event: 'confirmed',
              view,
            };
            audienceStillCurrent = stillCurrent;
            try {
              audienceCallback(lastAudienceConfirmed);
            } catch {
              /* Audience callbacks never change command ACK ordering. */
            }
          }
        }
      } catch {
        presentationSettlementFailed = true;
        if (!stillCurrent()) return;
        if (pendingPresenterCommand?.commandId === commandIdAtRender) {
          rejectPendingPresenterCommand(commandIdAtRender, 'persistence-failed');
          return;
        }
        if (lastConfirmedProjection) return;
        try {
          callback?.(buildConfirmedProjection(node, recorder));
        } catch {
          // The participant remains fail-closed without claiming confirmation.
        }
      }
    })();

    return () => controller.abort();
  });

  // Draft values for the SCALAR input fields (text/number/enum/boolean), keyed by
  // output id; reset on node change.
  let inputDraft = $state<Record<string, string>>({});
  // Parallel draft for the SET-valued `multi` input (a scalar record can't hold a
  // selection set). Kept separate so the existing scalar path is untouched —
  // lower regression risk, and the two never alias.
  let multiDraft = $state<Record<string, string[]>>({});
  let inputError = $state<string | null>(null);

  // Fresh input fields whenever the current node changes (resume, advance, back).
  // Boolean fields seed from their configured default so an unchecked box still
  // submits the author's intended starting value. Multi fields seed to an empty
  // selection (fail-closed grading treats "nothing picked" per the min bound).
  $effect(() => {
    void session?.nodeId;
    const seed: Record<string, string> = {};
    const multiSeed: Record<string, string[]> = {};
    // Seed EVERY visible input (strip + inline-placed) so a placed boolean/multi
    // still starts from its authored default / empty selection.
    for (const { output } of allInputOutputs) {
      if (output.type === 'boolean') seed[output.id] = output.input?.default ? 'true' : 'false';
      if (output.type === 'multi') multiSeed[output.id] = [];
    }
    inputDraft = seed;
    multiDraft = multiSeed;
    inputError = null;
  });

  // Validate + coerce a raw field string at the SINK (fail closed). Returns the
  // captured value, or an error string to BLOCK the submit (no coerce-and-go).
  // The actual coercion lives in the pure, unit-tested `captureSink` module.
  function validateInput(output: Output, raw: string): { value: unknown } | { error: string } {
    if (output.type === 'number') {
      const { min, max } = output.input ?? {};
      return coerceCapturedNumber(raw, min, max);
    }
    if (output.type === 'enum') {
      return coerceCapturedEnum(raw, output.input?.options);
    }
    if (output.type === 'multi') {
      // The set lives in the parallel `multiDraft`, not the scalar `raw`.
      const { options, minSelected, maxSelected } = output.input ?? {};
      return coerceCapturedList(multiDraft[output.id] ?? [], options, minSelected, maxSelected);
    }
    if (output.type === 'boolean') {
      return coerceCapturedBoolean(raw);
    }
    // free text: NFC-normalize, strip control/bidi/zero-width, trim, length-cap.
    const text = coerceCapturedText(raw);
    if (output.input?.required && text === '') return { error: 'This field is required.' };
    return { value: text };
  }

  // Submit an input element: validate, then capture the value (recorded once)
  // and run the exit/guard routing. Blocks with a message on invalid input.
  function submitInput(output: Output) {
    if (interactionLocked) return;
    const raw = inputDraft[output.id] ?? '';
    const res = validateInput(output, raw);
    if ('error' in res) {
      inputError = res.error;
      return;
    }
    inputError = null;
    advanceVia(output, res.value);
  }

  // Submit the multi-field form: validate EVERY visible, gate-ENABLED field
  // (strip + inline-placed) in authored order, blocking on the first invalid one
  // with its own message (fail closed — nothing is captured and nothing routes).
  // When all pass, the values are recorded ONCE as a form payload (authored field
  // order) and the Scene routes via its single `submit` Output; each field's
  // `capture` action takes its own var from that payload (replay re-reads the
  // records). A gate-DISABLED field is read-only: it is neither validated nor
  // carried in the payload, so its var keeps its prior value live and on replay.
  function submitForm() {
    if (interactionLocked || !formSubmit) return;
    const entries: Array<[string, unknown]> = [];
    for (const { output, gate } of allInputOutputs) {
      if (!gate.enabled) continue;
      const res = validateInput(output, inputDraft[output.id] ?? '');
      if ('error' in res) {
        inputError = res.error;
        return;
      }
      const name = output.input?.var;
      if (name) entries.push([name, res.value]);
    }
    inputError = null;
    advanceVia(formSubmit.output, formCapturePayload(entries));
  }

  const canContinue = $derived(
    !!scenario &&
      currentNode !== null &&
      getNodeOutputs(currentNode).length === 0 &&
      scenario.edges.some((e) => e.source === currentNode!.id) &&
      !forwardBlocked
  );
  const showStandardAffordances = $derived(
    !!currentNode && pipelineForNode(currentNode).affordances === 'standard'
  );
  // Fit all sizes the slide frame once for the Scene's final state. Until the deck
  // reaches its final step the exit band keeps its space, unseen and inert, so its
  // arrival never shortens the frame and shrinks the slide mid-presentation.
  const reserveSlidesExit = $derived(
    isSlidesScene &&
      !facilitatedPresentation &&
      !isComplete &&
      !slidesStandardExitAvailable &&
      activePresentationMode === 'slides' &&
      runtimeSlidesLayout === 'fit-all'
  );
  const hasDockedStandardChoiceBand = $derived(
    showStandardAffordances &&
      !isComplete &&
      (slidesStandardExitAvailable || reserveSlidesExit) &&
      !standardInputPage &&
      buttonOutputs.length > 0 &&
      standardChoicePlacement === 'docked'
  );

  const progress = $derived(
    scenario ? Math.min(100, Math.round((runtime.path.length / scenario.nodes.length) * 100)) : 0
  );

  // Mobile Play tab (dd-2026-07-12 mobile flow round 2): report the current
  // scene's rendered title + percent + completion to an embedding host — the
  // SAME numbers the standalone header's own progress bar uses, just also
  // handed outward so a host that suppresses that header (embedded=true)
  // can show its own compact hint without re-deriving the runtime math.
  $effect(() => {
    if (!currentNode || !session) return;
    onProgress?.({ title: renderedTitle, percent: progress, isComplete });
    const update = learningProgress();
    if (update) void activeLearningHost?.onProgress?.(update);
  });

  $effect(() => {
    if (!isComplete || !resultSummary || !session) {
      reportedCompletionKey = null;
      return;
    }
    const key = `${session.log.modified}:${currentNode?.id ?? ''}`;
    if (reportedCompletionKey === key) return;
    reportedCompletionKey = key;
    const update = learningProgress();
    if (update) {
      const completion: LearningPlayerCompletion = { ...update, result: resultSummary };
      void activeLearningHost?.onComplete?.(completion);
    }
  });

  // Back is a log-driven undo (drop-tail) — available off the start step, and
  // only for the linear model ('tree' is reserved). Mirrors the prior Back UX.
  // A Scene may deny Back ('deny'), force it ('allow'), or inherit the
  // scenario setting. Enforced in the HANDLER as well as here, so hiding the
  // button is not the only thing standing between a presenter command or a
  // keyboard shortcut and an undo the author disallowed.
  const sceneBackPolicy = $derived(coerceBackPolicy(currentNode?.data.backPolicy));
  const backAllowedHere = $derived(
    resolveBackAllowed(sceneBackPolicy, scenario?.settings?.allowBackNavigation)
  );
  const canBack = $derived(
    !!session &&
      session.log.steps.length > 1 &&
      session.log.undoModel === 'linear' &&
      backAllowedHere
  );

  // Player Back: one control at the left of the quiet rail. Read-only
  // participants never get it; the Presenter owns their movement.
  const playerBackVisible = $derived(canBack && !isComplete && !interactionLocked);
  const playerBackTarget = $derived.by(() => {
    const steps = session?.log.steps;
    const previous = steps && steps.length > 1 ? steps[steps.length - 2] : undefined;
    const node = previous ? scenario?.nodes.find((n) => n.id === previous.nodeId) : undefined;
    return typeof node?.data.title === 'string' ? node.data.title : undefined;
  });
  // Ordinary Slides already have a rail; Back joins it there.
  const slidesRailHostsBack = $derived(
    !!currentNode?.data.content &&
      !!runtimeSlidesDeck &&
      !facilitatedPresentation &&
      pipelineForNode(currentNode).body === 'slides'
  );

  // Begin a fresh recorded session at the entry point. The seed is chosen + the
  // start node's onEnter rolls are recorded once. Persisted immediately unless
  // this is an ephemeral Test run (then the session lives only in memory).
  function beginSession(startNodeId?: string) {
    if (!scenario) return;
    completionTransitionArmed = false;
    completionAnnouncement = '';
    entryStartNodeId = startNodeId;
    soloStarted = false;
    // `testOverrides` is undefined for real/full-scenario play (no-op) and set
    // only for an ephemeral "Test this scene" run; startSession seeds initState.
    session = startSession(scenario, {
      startNodeId,
      overrides: testOverrides,
      stampTimes: soloRecording,
    });
    soloRunId = null;
    persist();
  }

  onMount(() => {
    launchStartedAt = performance.now();
    launch = packageMode
      ? {
          version: null,
          scenarioId: liveScenario?.id ?? null,
          origin: { kind: 'direct' },
          testTicketNonce: null,
          marketplaceAddComplete: false,
        }
      : parsePlayerLaunch(window.location.search, window.location.hash);
    let scenarioId = launch.scenarioId;

    let loaded: Scenario | null;
    if (liveScenario) {
      // Lightweight reader: use the live scenario handed in — no storage read.
      loaded = liveScenario;
      scenarioId = loaded.id;
    } else {
      if (!scenarioId) {
        error = 'No scenario ID provided. Please go back and select a scenario.';
        return;
      }
      loaded = getScenario(scenarioId);
      if (!loaded) {
        error = 'Scenario not found. It may have been deleted.';
        return;
      }
    }
    scenario = loaded;
    // Old Player bookmarks included the source itself. Once the loaded copy
    // proves the same source and entry, future Back/Forward needs no staging.
    if (standalonePage && launch.origin.kind === 'protected-shelf' && 'visit' in launch.origin) {
      const { visit, entryId } = launch.origin;
      const record = readScenarioProvenance(loaded.id);
      if (
        record.status === 'ready' &&
        record.provenance.sourceUrl === readProtectedVisit(visit) &&
        record.provenance.originalScenarioId === entryId
      ) {
        const url = new URL(location.href);
        url.searchParams.delete('originVisit');
        url.searchParams.set('originSaved', '1');
        history.replaceState(null, '', url.pathname + url.search + url.hash);
        launch = { ...launch, origin: { kind: 'protected-shelf', savedId: loaded.id, entryId } };
        discardProtectedVisit(visit);
      }
    }
    didInitialLoad = true;

    const startNode = getStartNode(loaded);
    if (!startNode) {
      error = 'This scenario has no start node.';
      return;
    }

    // URL flags never create test mode. Only a one-use ticket bound to this
    // loaded Scenario can independently select ephemeral persistence, disabled
    // result export, optional custom start, and sanitized overrides.
    run = packageMode
      ? { mode: 'play', persistence: 'ephemeral', resultExport: 'disabled' }
      : resolvePlayerRun(launch, loaded);
    testOverrides = run.overrides;
    if (run.mode === 'test') {
      beginSession(run.startNodeId ?? startNode.id);
      return;
    }

    if (packageMode) {
      const resumed = !!initialLog;
      session = initialLog ? resumeSession(loaded, initialLog) : startSession(loaded);
      entryStartNodeId = session.log.startNodeId;
      adoptHostWatch(loaded, resumed);
      return;
    }

    if (runPersistence) {
      const decision = resolveEntry(runPersistence.read(scenarioId), loaded);
      if (decision.kind === 'refused') {
        refusedLog = decision.reason;
        return;
      }
      if (decision.kind === 'stale-prompt') {
        staleLog = decision.log;
        return;
      }
      if (decision.kind === 'resume') {
        session = resumeSession(loaded, decision.log);
        return;
      }
      beginSession(startNode.id);
      return;
    }

    // Real play: the persisted log is the source of truth. `resolveEntry` is the
    // PURE decision (unit-pinned) for what to do with the saved log — resume it,
    // ask restart-or-continue, surface an unreadable one, or start fresh. It
    // NEVER mutates the log, so the saved playthrough stays byte-identical until
    // the player acts.
    const decision = resolveEntry(
      runPersistence ? runPersistence.read(scenarioId) : readLogEntry(scenarioId),
      loaded
    );
    if (decision.kind === 'refused') {
      // A playthrough exists but can't be resumed (unknown version / corrupt).
      // Contract §5: surface it quietly and do NOT overwrite the refused log
      // until the player acts — starting a session here would save over it.
      refusedLog = decision.reason;
      return;
    }
    if (decision.kind === 'stale-prompt') {
      // The scenario was edited — OR the recorded current position was deleted
      // — after this playthrough was recorded, so replay could desync. Ask
      // restart-or-continue instead of resuming, and never silently overwrite
      // the saved log by starting fresh here (contract §4 MUST).
      staleLog = decision.log;
      return;
    }
    if (decision.kind === 'resume') {
      soloStarted = true;
      session = resumeSession(loaded, decision.log);
      return;
    }

    beginSession(startNode.id);
  });

  // Stale-log choice: CONTINUE keeps the recorded playthrough and re-stamps it
  // against the current scenario (asked once, not every load). `resumeRewound`
  // lands the vanished-resume-pointer case: if the recorded current position was
  // deleted, it rewinds to the last still-existing step instead of dead-ending on
  // a null currentNode. When nothing survives (null), there is nowhere coherent
  // to continue to, so we restart at the entry point.
  function continueStaleRun() {
    if (interactionLocked || !scenario || !staleLog) return;
    restampLog(scenario, staleLog);
    const rewound = resumeRewound(scenario, staleLog);
    staleLog = null;
    if (!rewound) {
      runPersistence ? runPersistence.clear(scenario.id) : clearLog(scenario.id);
      presentationRecorder?.forceNextOccurrence();
      beginSession();
      return;
    }
    soloStarted = true;
    session = rewound;
    persist();
  }

  // Refused-log acknowledgement: the player's explicit action is what permits
  // overwriting the unreadable playthrough (contract §5) — beginSession's first
  // persist() is the write, so it only runs from here.
  function startFreshAfterRefusal() {
    if (interactionLocked || !scenario) return;
    refusedLog = null;
    presentationRecorder?.forceNextOccurrence();
    beginSession();
  }

  // ... RESTART discards it and begins fresh at the scenario's entry point.
  function restartStaleRun() {
    if (interactionLocked || !scenario) return;
    staleLog = null;
    runPersistence ? runPersistence.clear(scenario.id) : clearLog(scenario.id);
    presentationRecorder?.forceNextOccurrence();
    beginSession();
  }

  type GameplayActionResult =
    | { status: 'applied' }
    | { status: 'rejected'; reason: PresenterCommandRejectionReason };

  function isolatedTransition(payload?: unknown): { session: PlayLogSession; payload: unknown } {
    return structuredClone($state.snapshot({ session: session!, payload }));
  }

  function saveControlledCandidate(candidate: PlayLogSession): boolean {
    try {
      if (runPersistence?.save(candidate.log)) return true;
    } catch {
      // A failed adapter must never publish an unsaved candidate.
    }
    presentationSettlementFailed = true;
    return false;
  }

  // Choose an output through one shared gate/probe/record/persist chokepoint. Local
  // controls retain their alert for an unconnected path; presenter commands return
  // a closed reason and never alert the participant window.
  function applyOutput(
    output: Output,
    payload?: unknown,
    options: { participantAlert: boolean } = { participantAlert: true }
  ): GameplayActionResult {
    if (!scenario || !session || !currentNode) {
      return { status: 'rejected', reason: 'protocol-error' };
    }
    const gateNow = gateOutput(scenario, currentNode.id, output, runtime, ctx);
    if (!gateNow.visible) return { status: 'rejected', reason: 'choice-unavailable' };
    if (!gateNow.enabled) return { status: 'rejected', reason: 'choice-disabled' };
    // THE forward chokepoint. Hotspots, standard buttons, markup choices, the
    // Continue affordance, keyboard shortcuts and presenter commands all route
    // through here, so the watch gate is enforced once and cannot be bypassed
    // by a surface that forgot about it.
    if (forwardBlocked) return { status: 'rejected', reason: 'watch-required' };
    if (interactionLocked) {
      let candidate: PlayLogSession;
      try {
        const probe = isolatedTransition(payload);
        if (!probeTarget(scenario, probe.session, output, probe.payload)) {
          return { status: 'rejected', reason: 'not-connected' };
        }
        const isolated = isolatedTransition(payload);
        candidate = recordChoice(scenario, isolated.session, output, isolated.payload);
      } catch {
        return { status: 'rejected', reason: 'protocol-error' };
      }
      if (!saveControlledCandidate(candidate)) {
        return { status: 'rejected', reason: 'persistence-failed' };
      }
      completionTransitionArmed = true;
      session = candidate;
    } else {
      const targetId = probeTarget(scenario, session, output, payload);
      if (!targetId) {
        if (options.participantAlert) alert('This path is not connected yet.');
        return { status: 'rejected', reason: 'not-connected' };
      }
      completionTransitionArmed = true;
      session = recordChoice(scenario, session, output, payload);
      persist();
    }
    emitCheckpoint(isInputKind(output.type) || isFormCapturePayload(payload) ? 'input' : 'route');
    return { status: 'applied' };
  }

  function advanceVia(output: Output, payload?: unknown): void {
    if (interactionLocked) return;
    applyOutput(output, payload);
  }

  // Guarded-paths (Design C): an inline placement affordance was activated. 3a's
  // markdoc renderer emits `<a href="#" data-choice-id=ID class=cy-choice>` for a
  // VALID marker (a dangling one is an inert span with NO data-choice-id, so it
  // never reaches here). We resolve the id to the node's Output and route through
  // advanceVia — the EXACT same path a choice button takes, so the runtime
  // re-checks the edge gate at choose-time (a guarded choice whose guard fails
  // can't route). Never a direct/raw navigation. `closest` handles clicks that
  // land on nested markup inside the anchor (e.g. bold link text). The <a> is
  // natively keyboard-activatable (Enter dispatches click), so this delegation
  // covers keyboard too. preventDefault stops the href="#" fragment jump.
  function handleContentClick(e: MouseEvent) {
    if (interactionLocked) return;
    const hit = (e.target as HTMLElement | null)?.closest?.('[data-choice-id]');
    if (!hit || !currentNode) return;
    e.preventDefault();
    const id = hit.getAttribute('data-choice-id');
    if (!id) return;
    const output = getNodeOutputs(currentNode).find((o) => o.id === id);
    // The form's submit Output never routes bare: activating it submits the form.
    if (output && output.id === formSubmit?.output.id) submitForm();
    else if (output) advanceVia(output);
  }

  function applyContinue(options: { participantAlert: boolean }): GameplayActionResult {
    if (!canContinue) return { status: 'rejected', reason: 'continue-unavailable' };
    return applyOutput({ id: 'continue' }, undefined, options);
  }

  function handleContinue() {
    if (interactionLocked) return;
    applyContinue({ participantAlert: true });
  }

  function handleRestart() {
    if (interactionLocked || !scenario) return;
    presentationRecorder?.forceNextOccurrence();
    // Drop the persisted playthrough (real play only) and begin again at the
    // entry point. Test runs have nothing persisted to clear.
    if (run.persistence === 'persisted') {
      if (runPersistence) runPersistence.clear(scenario.id);
      else clearLog(scenario.id);
    }
    // A restart is a new attempt: it owns no earned coverage and no host
    // completion. Cleared on the SAME branch as the log so the two can never
    // disagree about which attempt is live.
    restartedThisSession = true;
    beginSession(entryStartNodeId);
    resetWatchCoverage();
  }

  /**
   * Imperative restart for an embedding host (MobileShell's Play-tab chrome
   * bar) that can't reach the outcome screen's own Restart affordance —
   * accessed via `bind:this` on `<ScenarioPlayer>`. Same effect as tapping the
   * built-in Restart button; exported so restart is reachable from ANY point
   * in a playthrough, not only its end.
   */
  export function restart(): void {
    handleRestart();
  }

  function applyBack(): GameplayActionResult {
    if (!scenario || !session || isComplete || !canBack || !backAllowedHere) {
      return { status: 'rejected', reason: 'back-unavailable' };
    }
    if (interactionLocked) {
      let candidate: PlayLogSession;
      try {
        candidate = undo(scenario, isolatedTransition().session);
      } catch {
        return { status: 'rejected', reason: 'protocol-error' };
      }
      if (!saveControlledCandidate(candidate)) {
        return { status: 'rejected', reason: 'persistence-failed' };
      }
      session = candidate;
    } else {
      session = undo(scenario, session);
      persist();
    }
    emitCheckpoint('back');
    return { status: 'applied' };
  }

  function handleBack() {
    if (interactionLocked) return;
    applyBack();
  }

  export async function executePresenterCommand(
    command: PresenterCommand
  ): Promise<PresenterCommandResult> {
    if (!interactionLocked) return { status: 'rejected', reason: 'unsupported' };
    if (pendingPresenterCommand) return { status: 'rejected', reason: 'busy' };
    const persistence = runPersistence?.snapshot?.();
    const modeSnapshot = facilitatedModeState?.snapshot();
    if (
      presentationSettlementFailed ||
      !presentationRecorder ||
      !persistence ||
      persistence.status === 'failed' ||
      (facilitatedModeState && modeSnapshot?.status === 'failed')
    ) {
      return { status: 'rejected', reason: 'persistence-failed' };
    }
    if (!scenario || !session || !currentNode || confirmedCommandId >= Number.MAX_SAFE_INTEGER) {
      return { status: 'rejected', reason: 'protocol-error' };
    }

    let applied: GameplayActionResult = { status: 'applied' };
    let slidesTarget: SlidesPosition | null = null;
    if (command.kind === 'choose') {
      if (isComplete) return { status: 'rejected', reason: 'completed' };
      if (currentNode.data.sceneMode !== 'decision') {
        return { status: 'rejected', reason: 'choice-unavailable' };
      }
      const displayedChoice = displayedOutputAffordances.find(
        (affordance) => affordance.kind === 'choice' && affordance.id === command.outputId
      );
      if (!displayedChoice) return { status: 'rejected', reason: 'choice-unavailable' };
      const output = getNodeOutputs(currentNode).find(
        (candidate) =>
          candidate.id === command.outputId &&
          !isInputKind(candidate.type) &&
          candidate.id !== formSubmit?.output.id
      );
      if (!output) return { status: 'rejected', reason: 'choice-unavailable' };
      applied = applyOutput(output, undefined, { participantAlert: false });
    } else if (command.kind === 'continue') {
      if (isComplete) return { status: 'rejected', reason: 'completed' };
      if (currentNode.data.sceneMode === 'slides') {
        return { status: 'rejected', reason: 'continue-unavailable' };
      }
      applied = applyContinue({ participantAlert: false });
    } else if (command.kind === 'back') {
      if (currentNode.data.sceneMode === 'slides') {
        const adapter = slidesModeAdapter(currentNode);
        if (adapter.status !== 'available' || adapter.previous !== null) {
          return { status: 'rejected', reason: 'back-unavailable' };
        }
      }
      applied = applyBack();
    } else if (command.kind === 'slides.navigate') {
      if (!facilitatedPresentation || currentNode.data.sceneMode !== 'slides') {
        return { status: 'rejected', reason: 'slides-adapter-unavailable' };
      }
      if (command.sceneId !== currentNode.id || confirmedSlidesSceneId !== currentNode.id) {
        return { status: 'rejected', reason: 'slides-position-invalid' };
      }
      if (
        !confirmedSlidesPosition ||
        !runtimeSlidesDeck ||
        !isSlidesPositionInDeck(runtimeSlidesDeck, command.target) ||
        !isSlidesPositionInDeck(authoredSlidesDeck, command.target)
      ) {
        return { status: 'rejected', reason: 'slides-position-invalid' };
      }
      const adapter = slidesModeAdapter(currentNode);
      if (adapter.status !== 'available') {
        return { status: 'rejected', reason: 'slides-adapter-unavailable' };
      }
      slidesTarget = { ...command.target };
    } else if (command.kind === 'slides.exit') {
      if (!facilitatedPresentation || currentNode.data.sceneMode !== 'slides') {
        return { status: 'rejected', reason: 'slides-adapter-unavailable' };
      }
      if (command.sceneId !== currentNode.id) {
        return { status: 'rejected', reason: 'slides-exit-unavailable' };
      }
      const adapter = slidesModeAdapter(currentNode);
      const exit =
        adapter.status === 'available'
          ? adapter.exit?.outputId === command.outputId
            ? adapter.exit
            : isComplete
              ? undefined
              : slidesEndChoices(currentNode, adapter).find(
                  (choice) => choice.outputId === command.outputId
                )
          : undefined;
      if (!exit || !exit.enabled) {
        return { status: 'rejected', reason: 'slides-exit-unavailable' };
      }
      const output = getNodeOutputs(currentNode).find(
        (candidate) => candidate.id === command.outputId
      );
      if (!output) return { status: 'rejected', reason: 'slides-exit-unavailable' };
      applied = applyOutput(output, undefined, { participantAlert: false });
      if (applied.status === 'rejected') {
        return applied.reason === 'persistence-failed'
          ? applied
          : { status: 'rejected', reason: 'slides-exit-unavailable' };
      }
    }
    if (applied.status === 'rejected') return applied;

    const commandId = confirmedCommandId + 1;
    confirmedCommandId = commandId;
    return new Promise<PresenterCommandResult>((resolve) => {
      pendingPresenterCommand = { commandId, resolve };
      if (!slidesTarget) return;
      const request = requestSlidesRender(
        session!,
        currentNode!.id,
        slidesTarget,
        'navigate',
        true
      );
      if (request) return;
      pendingPresenterCommand = null;
      confirmedCommandId -= 1;
      resolve({ status: 'rejected', reason: 'protocol-error' });
    });
  }

  onDestroy(() => {
    slidesRenderRequest?.resolve();
    slidesRenderRequest = null;
    if (!pendingPresenterCommand) return;
    const pending = pendingPresenterCommand;
    pendingPresenterCommand = null;
    pending.resolve({ status: 'rejected', reason: 'protocol-error' });
  });

  export function suspend(): void {
    emitCheckpoint('suspend');
  }
</script>

<div
  bind:this={playerRoot}
  class="flex min-h-screen flex-col bg-canvas"
  data-slides-runtime-root={isSlidesScene ? '' : undefined}
>
  {#if error}
    <!-- Error State -->
    <div class="flex flex-col items-center justify-center min-h-screen p-4">
      <div class="bg-surface rounded-xl shadow-lg p-8 max-w-md text-center">
        <svg
          class="w-16 h-16 mx-auto text-failure mb-4"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
          />
        </svg>
        <h2 class="text-xl font-bold text-fg mb-2">Unable to Load Scenario</h2>
        <p class="text-fg-muted mb-6">{error}</p>
        <a
          href={playerExit.href}
          aria-label={playerExit.ariaLabel}
          class="inline-block px-6 py-3 bg-accent text-accent-fg rounded-lg hover:bg-accent-strong transition-colors font-medium"
        >
          {playerExit.label}
        </a>
      </div>
    </div>
  {:else if scenario && staleLog}
    <!-- Stale saved playthrough: the scenario changed since it was recorded.
         Don't silently resume into a desynced replay — ask. -->
    <div class="flex flex-col items-center justify-center min-h-screen p-4">
      <div class="bg-surface rounded-xl shadow-lg p-8 max-w-md text-center">
        <h2 class="text-xl font-bold text-fg mb-2">This scenario has changed</h2>
        <p class="text-fg-muted mb-6">
          It was edited after your saved playthrough, so continuing may not match what you played.
          Restart to play the current version, or continue where you left off.
        </p>
        <div class="flex flex-col sm:flex-row justify-center gap-3">
          <button
            onclick={restartStaleRun}
            disabled={interactionLocked}
            class="min-h-[44px] px-6 py-3 bg-accent text-accent-fg rounded-lg hover:bg-accent-strong active:bg-accent-strong transition-colors font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            Restart
          </button>
          <button
            onclick={continueStaleRun}
            disabled={interactionLocked}
            class="min-h-[44px] px-6 py-3 border border-border-strong text-fg-muted rounded-lg hover:bg-surface-2 active:bg-surface-2 transition-colors font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            Continue anyway
          </button>
        </div>
        <a
          href={playerExit.href}
          aria-label={playerExit.ariaLabel}
          class="mt-4 inline-flex min-h-[44px] items-center px-3 text-sm font-medium text-fg-muted hover:text-fg"
        >
          {playerExit.label}
        </a>
      </div>
    </div>
  {:else if scenario && refusedLog}
    <!-- Unreadable saved playthrough (unknown version / corrupt): say so quietly
         and leave it in storage until the player starts fresh (contract §5). -->
    <div class="flex flex-col items-center justify-center min-h-screen p-4">
      <div class="bg-surface rounded-xl shadow-lg p-8 max-w-md text-center">
        <p class="text-fg-muted mb-6">
          {refusedLog === 'refused-version'
            ? "A saved playthrough from another version couldn't be resumed."
            : "A saved playthrough couldn't be read."}
        </p>
        <div class="flex flex-col items-center gap-3">
          <button
            onclick={startFreshAfterRefusal}
            disabled={interactionLocked}
            class="min-h-[44px] px-6 py-3 bg-accent text-accent-fg rounded-lg hover:bg-accent-strong active:bg-accent-strong transition-colors font-medium disabled:cursor-not-allowed disabled:opacity-50"
          >
            Start fresh
          </button>
          <a
            href={playerExit.href}
            aria-label={playerExit.ariaLabel}
            class="inline-flex min-h-[44px] items-center px-3 text-sm font-medium text-fg-muted hover:text-fg"
          >
            {playerExit.label}
          </a>
        </div>
      </div>
    </div>
  {:else if scenario && currentNode}
    {#if manageSceneFocus}
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-scene-live>
        {sceneAnnouncement}
      </p>
    {/if}
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true" data-completion-live>
      {completionAnnouncement}
    </p>
    <!-- Header — suppressed when `embedded` (MobileShell's Play tab supplies
         its own compact chrome bar instead; see the prop doc above). -->
    {#if !embedded && showNavigation}
      <header bind:this={playerHeader} class="bg-surface border-b border-border sticky top-0 z-10">
        <div
          data-player-utility-row
          class="mx-auto flex w-full min-w-0 items-center gap-1 px-2 py-0.5 sm:gap-3 sm:px-5"
        >
          <div class="flex min-w-0 flex-1 items-center gap-1 sm:gap-3">
            <!-- Wave 1 tap-target pass (§4): a 20×20 icon-only link is now reachable
               on touch via the Lightweight reader's embedded player, so it gets the
               same ≥44px hit area every other player control has — padding grows the
               tappable box, `-ml-2` keeps the icon roughly where it visually sat. -->
            <a
              href={playerExit.href}
              aria-label={playerExit.ariaLabel}
              class="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-faint hover:text-fg-muted"
            >
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10 19l-7-7m0 0l7-7m-7 7h18"
                />
              </svg>
            </a>
            <h1 class="text-base sm:text-lg font-semibold text-fg truncate">
              {scenario.meta.title}
            </h1>
            {#if testBadgeLabel}
              <span
                class="text-xs bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 px-2 py-1 rounded shrink-0 max-w-[16ch] truncate"
                title={testBadgeLabel}
              >
                {testBadgeLabel}
              </span>
            {/if}
          </div>
          {#if sceneEditHref}
            <a
              href={sceneEditHref}
              aria-label="Edit this Scene"
              onclick={prepareSceneEdit}
              class="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-border-strong px-3 text-sm font-medium text-fg-muted hover:bg-surface-2 active:bg-surface-2 transition-colors"
            >
              <span>Edit<span class="hidden sm:inline">{' this Scene'}</span></span>
            </a>
          {/if}
          {#if browserPresentationAllowed}
            <ParticipantDisplayControl
              activeMode={activePresentationMode}
              slideChoices={activePresentationMode === 'slides' && buttonOutputs.length > 0}
              scenarioId={scenario.id}
              sceneId={currentNode?.id ?? null}
              allowRoom={roomAvailable}
              touchFrame={automaticTouchFrame}
            />
          {/if}
        </div>
        {#if launch.marketplaceAddComplete}
          <SavedCopyNotice ondismiss={() => (launch.marketplaceAddComplete = false)} />
        {/if}
      </header>
    {/if}

    <!-- The Scenario owns one continuous themed viewport. Header/banner and host
         chrome stay outside this scope; the bounded track carries all rendered
         Scenario content without a floating inner card. -->
    <PresentationCanvas
      theme={scenario.settings?.theme}
      projection={presentationStyle}
      wideStage={slideStage || roomDecision}
      bind:probe={presentationProbe}
      class="min-h-0 flex flex-1 flex-col"
      trackClass={`flex min-h-0 flex-1 flex-col ${fitRuntimeSlides ? '!pt-4 !pb-2' : ''} ${hasDockedStandardChoiceBand ? '!pb-0' : ''}`}
    >
      <main
        bind:this={decisionKeyboardScope}
        class="flex min-w-0 flex-1 flex-col"
        data-scenario-player-content
        data-room-decision={roomDecision || undefined}
        style:--cy-view-type-scale={viewerDecisionSize === 'extra-large'
          ? '1.6'
          : viewerDecisionSize === 'large'
            ? '1.3'
            : undefined}
        style:--cy-view-choice-scale={viewerSlideChoiceSize === 'extra-large'
          ? '1.6'
          : viewerSlideChoiceSize === 'large'
            ? '1.3'
            : undefined}
        data-view-choice-text={viewerSlideChoiceSize}
        data-room-slide={roomSlide || undefined}
        data-decision-fit={decisionFitAll ? String(decisionFitScale) : undefined}
        style:zoom={decisionFitAll && decisionFitScale < 1 ? String(decisionFitScale) : undefined}
        style:--cy-decision-fit={decisionFitAll && decisionFitScale < 1
          ? String(decisionFitScale)
          : undefined}
      >
        <!-- Node Title. Outcome metadata is intentionally absent here: only the
               runtime-complete summary below may communicate semantic completion. -->
        <div
          class={standalonePage && isSlidesScene
            ? 'relative'
            : fitRuntimeSlides
              ? 'pb-2'
              : 'pb-3 sm:pb-4'}
        >
          <!-- svelte-ignore a11y_no_noninteractive_tabindex (Only -1 is assigned for programmatic scene-entry focus.) -->
          <h2
            bind:this={sceneHeading}
            class:sr-only={standalonePage && isSlidesScene}
            tabindex={standalonePage || manageSceneFocus ? -1 : undefined}
            data-slide-key-target={standalonePage || undefined}
            class="text-lg font-bold text-fg sm:text-xl"
          >
            {renderedTitle}
          </h2>
        </div>

        <!-- Node Content (templated, then sanitized by Markdown/Slides) -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div
          bind:this={audienceContentElement}
          class="min-w-0"
          style:padding-bottom={fitRuntimeSlides
            ? '0.5rem'
            : 'var(--cy-presentation-section-gap, 1.5rem)'}
          onclick={handleContentClick}
        >
          {#snippet videoStage()}
            <!-- Video Mode: the interactive stage (trusted DOM, consent-gated);
                   hotspots route via the SAME advanceVia path as buttons. Rendered
                   either LEADING (no marker) or inline at the `video:stage`
                   placement marker — identical props + gates in both spots, so the
                   consent gate / play-gate / hotspot rules are unchanged wherever
                   it sits. -->
            <VideoScene
              mode="play"
              config={videoConfig}
              scenarioId={scenario?.id ?? null}
              playbackKey={currentNode.id}
              resolved={videoResolved}
              resolving={videoResolving}
              hotspots={videoHotspots}
              {interactionLocked}
              onPlayableChange={(p) => (ytEmbedFailed = !p)}
              onWatchProgress={watchRequirement === 'valid' ? handleWatchProgress : undefined}
              {advanceVia}
            />
            {#if watchBlockMessage}
              <p
                class="rounded-md border border-border bg-inset px-3 py-2 text-sm text-fg-muted"
                role="status"
                aria-live="polite"
                data-watch-gate-notice
              >
                {watchBlockMessage}
              </p>
            {/if}
            {#if watchNotice || watchFitWarning}
              <p class="px-1 text-xs text-fg-faint" role="status" data-watch-coverage-notice>
                {WATCH_COVERAGE_REPLAY_WARNING}
              </p>
            {/if}
          {/snippet}
          {#if isVideoScene && !stagePlacedInline}
            <!-- No placement marker → the stage LEADS, prose (if any) below.
                   Byte-identical to pre-marker behavior for every saved scenario. -->
            {@render videoStage()}
          {/if}
          {#if isImageScene}
            <ImageScene
              mode="play"
              config={imageConfig}
              resolved={imageResolved}
              resolving={imageResolving}
              hotspots={imageHotspots}
              {interactionLocked}
              {advanceVia}
            />
          {/if}
          {#if currentNode.data.content}
            <!-- Slice B: the slides fork is resolved through the RenderPipeline
                   registry (`pipelineForNode(...).body`) — the same entry the preview
                   consults. One registered selector for one decision. -->
            {#if pipelineForNode(currentNode).body === 'slides'}
              {#if runtimeSlidesDeck}
                <SlidesView
                  deck={runtimeSlidesDeck}
                  pageShortcuts={standalonePage && !interactionLocked}
                  roomSurface={viewerAppSlideColors}
                  options={{
                    animateStep: facilitatedPresentation && animateRequestedStep,
                    runtimeDelivery: facilitatedPresentation ? 'inline' : 'external',
                    viewerTextSize: viewerSlideSize,
                  }}
                  runtimeViewport
                  runtimeLayout={runtimeSlidesLayout}
                  navigationIdentity={slidesNavigationIdentity}
                  onOrdinaryPositionChange={reportOrdinarySlidesPosition}
                  requestedPosition={facilitatedPresentation ? requestedSlidesPosition : undefined}
                  renderGeneration={facilitatedPresentation ? slidesRenderGeneration : undefined}
                  onSettled={facilitatedPresentation ? settleSlidesRender : undefined}
                  {interactionLocked}
                  railLeading={playerBackVisible ? playerBack : undefined}
                />
              {/if}
            {:else if hasSlots}
              <!-- Body carries inline input PLACEMENTS: split on the engine's
                   slot placeholders and render the REAL input component at each
                   slot (never mounting into sanitized {@html}). html segments go
                   through the same Markdown sink; a slot whose input is gated-
                   hidden finds nothing in the map and renders nothing. Choice
                   placements inside the html segments still resolve engine-side. -->
              {#each contentSegments as seg, i (i)}
                {#if seg.kind === 'html'}
                  <Markdown html={seg.html} class="text-fg-muted" />
                {:else if seg.kind === 'stage'}
                  <!-- The video stage, mounted at its placement marker. Rendered
                         only in a video scene (isVideoScene); in any other scene the
                         stray marker is inert (nothing here). -->
                  {#if isVideoScene}{@render videoStage()}{/if}
                {:else}
                  {@const gated = inputGateById.get(seg.id)}
                  {#if gated}
                    <div class="my-4">
                      <StandardInput
                        mode="play"
                        output={gated.output}
                        gate={gated.gate}
                        {submitInput}
                        {interactionLocked}
                        field={formSubmit !== null}
                        showError={formSubmit === null}
                        bind:inputDraft
                        bind:multiDraft
                        bind:inputError
                      />
                    </div>
                  {/if}
                {/if}
              {/each}
            {:else}
              <!-- Body via the markup seam so inline choice placements (Design C)
                   resolve to live affordances; the click is delegated to the
                   wrapper above and routed through advanceVia. No input slots →
                   the single-render fast path (byte-identical to pre-marker). -->
              <Markdown html={displayedContent} class="text-fg-muted" />
            {/if}
          {:else if !isVideoScene && !isImageScene}
            <p class="text-fg-faint italic">No content</p>
          {/if}
        </div>

        <!-- Choices or Completion — the SHARED standard affordance surface
               (Slice C). The same component the editor preview mounts inert; here
               it gets live handlers + the bindable input draft. The in-card chain
               (outcome → input → choices → continue) is byte-for-byte what lived
               inline; only the Back nav (below, outside the card) stays in the
               player.

               Gated on the pipeline's affordance surface. Both shipped pipelines
               are `'standard'` today — INCLUDING slides. Ordinary Slides expose
               that exit chain only after SlidesView reports the final authored H/V
               surface; terminal completion and facilitated participant authority
               keep their existing behavior. A future self-navigating pipeline can
               still name `'none'` and suppress the chain here. -->
        {#if showStandardAffordances}
          <StandardAffordances
            mode="play"
            {isComplete}
            presentation={completionPresentation}
            bind:completionHeading
            allowReplay={allowReplay && scenario.settings?.allowReplay !== false}
            showExit={showNavigation}
            exit={playerExit}
            {canContinue}
            standardExitAvailable={slidesStandardExitAvailable || reserveSlidesExit}
            exitReserved={reserveSlidesExit}
            choicePlacement={standardChoicePlacement}
            choiceLayout={standardChoiceLayout}
            {inputOutputs}
            {buttonOutputs}
            {formSubmit}
            {advanceVia}
            {submitInput}
            {submitForm}
            {handleContinue}
            {handleRestart}
            {interactionLocked}
            bind:inputDraft
            bind:multiDraft
            bind:inputError
          />
        {/if}
        {#if isComplete && session}
          <div
            class="mt-10 border-t border-border empty:hidden sm:mt-14 [container-type:inline-size]"
            data-completion-ledger
          >
            {#if soloRecording && scenario && soloRunId}
              <SoloRunExports {scenario} runId={soloRunId} />
            {/if}
            {#if showResultExport && run.resultExport === 'enabled'}
              <ResultExportPanel {scenario} log={session.log} />
            {/if}
          </div>
        {/if}
      </main>
    </PresentationCanvas>

    <!-- Completion exit is host-owned navigation. It renders inline with the
         completion actions (StandardAffordances, owner decision 2026-09-29);
         this separate block is only the fallback for a pipeline that suppresses
         the standard affordance surface, so the exit is never lost. -->
    {#if isComplete && showNavigation && !showStandardAffordances}
      <div
        class="mx-auto w-full max-w-[54rem] px-4 py-3 text-center"
        data-host-completion-navigation
      >
        <a
          href={playerExit.href}
          aria-label={playerExit.ariaLabel}
          class="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-strong px-6 py-3 text-center font-medium text-fg-muted transition-colors hover:bg-surface-2 active:bg-surface-2"
        >
          {playerExit.label}
        </a>
      </div>
    {/if}

    <!-- Player navigation is app chrome, so it remains after-content and outside
         the Scenario theme scope instead of inheriting authored colours. -->
    {#snippet playerBack()}
      <PlayerBack target={playerBackTarget} onBack={handleBack} />
    {/snippet}
    {#if playerBackVisible && !slidesRailHostsBack}
      <!-- Scenes without a slide rail get the same quiet rail, holding only Back. -->
      <nav
        class="mx-auto flex w-full max-w-[54rem] items-center border-t border-border px-4 py-1"
        aria-label="Scene navigation"
        data-player-quiet-rail
      >
        {@render playerBack()}
      </nav>
    {/if}
  {:else}
    <!-- Loading -->
    <div class="flex items-center justify-center min-h-screen">
      <div class="animate-pulse text-fg-faint">Loading...</div>
    </div>
  {/if}
</div>

<style>
  /* Decision Fit all zooms the Scene content; choice targets stay 44 px on screen. */
  :global(main[data-decision-fit] :is(button[data-standard-choice], a.cy-choice)) {
    min-height: calc(44px / var(--cy-decision-fit, 1));
  }
</style>
