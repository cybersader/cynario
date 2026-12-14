<script lang="ts">
  // Shared preview sink — the SAME render path the player uses (spec §4
  // "preview == engine"): Markup with Bindings resolved, choices as real
  // elements, against a chosen preview state. Reused by the split Stage (left)
  // and the tabbed/document Preview rail. First-pass: initial state only; the
  // "Preview against ▸ <state>" chip is reserved for richer state-picking.
  import { currentScenario, updateNodeData } from '@/stores/scenarioStore';
  import { getNodeOutputs } from '@/types/scenario';
  import { isPlayTerminal } from '@/lib/runtime/resultSummary';
  import { outcomePresentation } from '@/lib/outcomePresentation';
  import VideoScene from '../VideoScene.svelte';
  import ImageScene from '../ImageScene.svelte';
  import {
    videoConfigFor,
    regionsFor,
    coerceVideoSrc,
    regionRendersAsHotspot,
    type VideoRegion,
  } from '@/lib/video/videoScene';
  import {
    selectedRegionId,
    createRegion,
    updateRegion,
    setStartAt,
    setEndAt,
  } from '@/lib/video/regionEditing';
  import { tick } from 'svelte';
  import { requestedLens } from './airy/sceneLenses';
  import { sceneRenderModeFor, type PreviewStageState } from './airy/previewStage';
  import {
    placementSignal,
    markerVisibility,
    markerLine,
    type PlacementKind,
  } from './airy/placementFeedback';
  import { resolveVideoSrc, type ResolvedVideoSrc } from '@/lib/video/videoSource';
  import {
    imageConfigFor,
    imageRegionsFor,
    resolveImageScene,
    type ResolvedImageScene,
  } from '@/lib/image/imageScene';
  import {
    createImageRegion,
    selectedImageRegionId,
    updateImageRegionGeometry,
    updateImageSceneConfig,
  } from '@/lib/image/imageEditing';
  import { projectsOnSpatialStage } from '@/lib/spatial/spatialProjection';
  import { reconcileRegionSelection } from '@/lib/spatial/regionActions';
  import Markdown from '../Markdown.svelte';
  import SlidesView from '../SlidesView.svelte';
  import { engineForScenario, renderMarkup, resolveTextBindings } from '@/lib/markup/parser';
  import { parseDeckTemplate, resolveDeckTemplate } from '@/lib/slides/parseDeck';
  import { placementSuppressor } from '@/lib/markup/scenePlacements';
  import { splitContentSlots, hasContentSlots, hasVideoStageSlot } from '@/lib/markup/inputSlots';
  import { isInputType } from './inputsLogic';
  import { gateOutput, initState } from '@/lib/runtime/playerRuntime';
  import { settings } from '@/stores/settingsStore';
  import { capabilitiesFor } from './airy/markupCapabilities';
  import { previewContext } from './shared';
  import { pipelineForNode } from './airy/renderPipeline';
  import { inferSceneMode } from './airy/modes';
  import {
    resolvePresentationForMode,
    resolveReadingPresentation,
    resolveMediaPresentation,
  } from '@/lib/presentation/presentationSettings';
  import { projectPresentationStyle } from '@/lib/presentation/presentationStyle';
  import {
    PREVIEW_ZOOM_LEVELS,
    computePreviewFitScale,
    cursorAnchoredPreviewScroll,
    cursorAnchoredPreviewStageScroll,
    stepPreviewZoom,
    type PreviewFitKind,
    type PreviewZoomLevel,
  } from '@/lib/presentation/previewZoom';
  import PresentationCanvas from '../PresentationCanvas.svelte';
  import PreviewViewControl from './PreviewViewControl.svelte';
  import {
    effectivePreviewView,
    previewScreenScale,
    previewSlidesLayout,
    previewViewStore,
  } from '@/lib/presentation/previewView';
  import { normalizeViewCascade, sceneKey } from '@/lib/presentation/viewCascade';
  import {
    normalizeParticipantComfort,
    resolveDecisionChoiceLayout,
    resolvePlayerLayout,
  } from '@/lib/presentation/presentationSettings';
  import { searchDecisionFitScale } from '@/lib/presentation/decisionFit';
  import { resolveAppTheme, SYSTEM_DARK_QUERY } from '@/lib/theme/appTheme';
  import StandardAffordances from '../StandardAffordances.svelte';
  import StandardInput from '../StandardInput.svelte';

  let {
    nodeId,
    stage = 'authoring',
  }: {
    nodeId: string;
    /**
     * Which rung of the preview ladder this pane renders (Phase B). `authoring`
     * is the historical behavior — the spatial stage is the editor. `clean` and
     * `full` render the same MOUNTED stage without authoring chrome, so the
     * switch never remounts it or re-projects region geometry.
     */
    stage?: PreviewStageState;
  } = $props();

  const sceneRenderMode = $derived(sceneRenderModeFor(stage));
  const MIN_PREVIEW_ZOOM = PREVIEW_ZOOM_LEVELS[0];
  const MAX_PREVIEW_ZOOM = PREVIEW_ZOOM_LEVELS[PREVIEW_ZOOM_LEVELS.length - 1];

  let node = $derived($currentScenario?.nodes.find((n) => n.id === nodeId));
  const activePresentationMode = $derived(
    node ? (node.data.sceneMode ?? inferSceneMode(node)) : null
  );
  const resolvedPresentation = $derived(
    node && $currentScenario
      ? resolvePresentationForMode({
          mode: activePresentationMode,
          userDefaults: $settings.presentationDefaults,
          scenarioDefaults: $currentScenario.settings?.presentation,
          sceneOverrides: node.data.presentation,
          legacyTheme: $currentScenario.settings?.theme,
          participantComfort: $settings.participantComfort,
        })
      : null
  );
  // Reading and media resolve for every Mode, so the preview shows the same
  // measure, type scale and media fit the Player will. The media HEIGHT cap is
  // deliberately not projected here: this pane applies its own zoom transform,
  // so any box measured inside it is the transformed box, and a cap derived
  // from it would be a claim about geometry this surface cannot make.
  const presentationCascade = $derived({
    userDefaults: $settings.presentationDefaults,
    scenarioDefaults: $currentScenario?.settings?.presentation,
    sceneOverrides: node?.data.presentation,
  });
  const presentationStyle = $derived(
    projectPresentationStyle(resolvedPresentation, {
      reading: resolveReadingPresentation(presentationCascade),
      media: resolveMediaPresentation(presentationCascade),
    })
  );
  const standardChoicePlacement = $derived(
    activePresentationMode === 'decision' ? presentationStyle.placement : 'after-content'
  );
  const terminalPresentation = $derived(
    node && $currentScenario && isPlayTerminal($currentScenario, node.id)
      ? outcomePresentation({
          terminalOutcome: node.data.outcome,
          statuses: $currentScenario.statuses,
        })
      : null
  );
  const ctx = $derived(previewContext($currentScenario));

  // ── "Preview as" (Builder only) ──────────────────────────────────────────
  // The Player's View settings for this Scene, read only, with any Preview-only
  // changes on top. A chosen screen renders the Scene the way the Player lays it
  // out at that browser size, scaled to fit this pane.
  const previewSceneType = $derived(
    activePresentationMode === 'slides' || activePresentationMode === 'decision'
      ? activePresentationMode
      : null
  );
  const previewView = $derived(
    effectivePreviewView($previewViewStore, normalizeViewCascade($settings.viewCascade), {
      type: previewSceneType,
      scene: $currentScenario && node ? sceneKey($currentScenario.id, node.id) : null,
    })
  );
  let systemDark = $state(false);
  $effect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia(SYSTEM_DARK_QUERY);
    const sync = () => (systemDark = query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  });
  const previewAppTheme = $derived(
    previewView.appearance ? resolveAppTheme(previewView.appearance, systemDark) : null
  );
  const previewTextScale = $derived(
    previewView.textSize === 'extra-large'
      ? '1.6'
      : previewView.textSize === 'large'
        ? '1.3'
        : undefined
  );
  const previewChoiceTextScale = $derived(
    activePresentationMode !== 'slides'
      ? undefined
      : previewView.choiceTextSize === 'extra-large'
        ? '1.6'
        : previewView.choiceTextSize === 'large'
          ? '1.3'
          : undefined
  );
  const previewSlidesTextSize = $derived(
    previewView.textSize === 'standard' ? undefined : previewView.textSize
  );
  const markupEngine = $derived(engineForScenario($currentScenario, $settings.markupParser));
  // Render through the scenario's declared backend when stamped; an unstamped
  // scenario continues to follow the Lab picker. The result is sanitized HTML.
  const outputs = $derived(node ? getNodeOutputs(node) : []);
  // Guarded-paths (Design C): an output the body really renders INLINE (a
  // `[label](choice:id)` / `[label](input:id)` marker the active engine actually
  // emitted) drops its duplicate preview control — it shows only inline. The
  // marker alone is NOT enough: on the shipped `legacy` engine, in remark, and in
  // a Slides deck the marker is inert prose, and suppressing on the marker alone
  // showed the author a Scene with no controls that the player then couldn't
  // finish (scenePlacements.ts). Derived live, so deleting the marker restores
  // the control for free. `isSlides` renders the deck from the raw content in a
  // sandboxed iframe, so it contributes no evidence — same rule as the player.
  const previewBodyHtml = $derived(isSlides ? '' : resolved);
  const suppress = $derived(
    placementSuppressor(
      node?.data.content ?? '',
      previewBodyHtml,
      !isSlides && capabilitiesFor(markupEngine).placementMarkers
    )
  );
  // The preview's stand-in for the player's gate: only a 'live' output would be
  // routable in play, so only a live one needs real inline evidence.
  const isLiveHere = (id: string) => choiceState(id) === 'live';
  // Video Mode: regions render ON the stage — suppressed from the inert control
  // list exactly like placed choices/inputs (fail-safe: an invalid region keeps
  // its output in the list as a normal button). Suppression is keyed on the
  // RESOLVED playable state (below), so a missing local asset degrades the region
  // to a control here too — mirroring the player.
  const videoRegions = $derived(regionsFor(node));
  const controls = $derived(
    outputs.filter(
      (o) =>
        !suppress.choice(o.id, isLiveHere(o.id)) &&
        !suppress.input(o.id) &&
        !regionRendersAsHotspot(hasPlayableVideo, videoRegions.has(o.id)) &&
        !projectsOnSpatialStage(isImage, hasResolvedImage, imageRegions.has(o.id))
    )
  );
  // A docked choice band belongs to the visible Preview scrollport, not the
  // transformed document surface. Keeping it outside that transform gives sticky
  // positioning the same coordinate system the author sees at every zoom level.
  // Inputs and every after-content choice remain part of the zoomed document.
  const dockedPreviewChoices = $derived(
    standardChoicePlacement === 'docked'
      ? controls.filter((output) => !isInputType(output.type))
      : []
  );
  const zoomedPreviewControls = $derived(
    standardChoicePlacement === 'docked'
      ? controls.filter((output) => isInputType(output.type))
      : controls
  );

  // ── Video Mode authoring (the stage IS the editor: place → when-live → wire) ─
  const isVideo = $derived(!!node && pipelineForNode(node).body === 'video');
  // Slides Mode renders a fixed-aspect deck; like the Video stage it is FITTED
  // to the measured preview area rather than left to overflow the scrollport.
  const isSlides = $derived(!!node && pipelineForNode(node).body === 'slides');
  const slidesDeck = $derived.by(() => {
    const template = parseDeckTemplate(node?.data.content ?? '');
    return resolveDeckTemplate(template, (source) =>
      resolveTextBindings(markupEngine, source, ctx)
    );
  });
  const slidesNavigationIdentity = $derived(`${$currentScenario?.id ?? ''}:${nodeId}`);
  const videoConfig = $derived(isVideo ? videoConfigFor(node) : null);
  // Resolve keys ONLY on the primitive src, not the videoConfig object.
  // videoConfigFor() returns a fresh object every call, so `videoConfig` changes
  // identity on every region write (each updateNodeData → new node → new object).
  // If the resolve $effect below tracked `videoConfig`, it would re-run per region
  // write — nulling `videoResolved` and REMOUNTING the <video>/YT player mid-edit
  // (the "weird rendering" flicker + drag jank). A string $derived only propagates
  // when the URL actually changes, so region writes leave the player untouched.
  const videoSrc = $derived(videoConfig?.src ?? null);

  // Async source resolution (video-upload v2) — see ScenarioPlayer for the full
  // rationale. This $effect owns the object URL revoke lifecycle; `videoResolved`
  // non-null ⇒ a PLAYABLE stage. In edit mode a just-uploaded asset resolves from
  // the local store so the author sees it immediately.
  let videoResolved = $state<ResolvedVideoSrc | null>(null);
  let videoResolving = $state(false);
  let videoResolveNonce = $state(0);
  // A dead YouTube embed (script blocked / player error) is not-playable, so
  // regions degrade to controls here too — mirroring the player. Reset per src.
  let ytEmbedFailed = $state(false);
  $effect(() => {
    const src = videoSrc;
    videoResolveNonce;
    videoResolved = null;
    videoResolving = !!src;
    ytEmbedFailed = false;
    if (!src) return;
    let active = true;
    let got: ResolvedVideoSrc | null = null;
    resolveVideoSrc(src).then((r) => {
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
  const hasPlayableVideo = $derived(isVideo && videoResolved !== null && !ytEmbedFailed);
  const videoHotspots = $derived(
    isVideo
      ? outputs
          .filter((o) => regionRendersAsHotspot(hasPlayableVideo, videoRegions.has(o.id)))
          .map((o) => ({
            output: o,
            gate: { visible: true, enabled: true },
            region: videoRegions.get(o.id)!,
          }))
      : []
  );

  // Image Mode owns only a passive raster stage. Source resolution is local,
  // object-URL backed, and revoked on source change/teardown. A stage is projectable
  // only after decode succeeds; otherwise region Outputs remain ordinary controls.
  const isImage = $derived(!!node && pipelineForNode(node).body === 'image');
  const imageConfig = $derived(isImage ? imageConfigFor(node) : null);
  const imageSrc = $derived(imageConfig?.src ?? null);
  const imageRegions = $derived(isImage ? imageRegionsFor(node) : new Map());
  let imageResolved = $state<ResolvedImageScene | null>(null);
  let imageResolving = $state(false);
  let imageResolveNonce = $state(0);
  $effect(() => {
    const src = imageSrc;
    imageResolveNonce;
    imageResolved = null;
    imageResolving = !!src;
    if (!src) return;
    let active = true;
    let got: ResolvedImageScene | null = null;
    resolveImageScene({ src }).then((resolvedImage) => {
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
  const hasResolvedImage = $derived(isImage && imageResolved !== null);
  const imageHotspots = $derived(
    isImage
      ? outputs
          .filter((output) =>
            projectsOnSpatialStage(true, hasResolvedImage, imageRegions.has(output.id))
          )
          .map((output) => ({
            output,
            gate: { visible: true, enabled: true },
            region: imageRegions.get(output.id)!,
          }))
      : []
  );

  async function onCreateImageRegion(geometry: import('@/types/scenario').SpatialGeometryV1) {
    if (!node) return;
    const output = createImageRegion(node.id, geometry);
    // Let the Scenario-derived node/output projection settle before selecting the
    // fresh id, otherwise stale-selection reconciliation can clear it first.
    await tick();
    selectedImageRegionId.set(output.id);
  }
  function onUpdateImageRegion(
    outputId: string,
    geometry: import('@/types/scenario').SpatialGeometryV1
  ) {
    if (!node) return;
    const output = outputs.find((candidate) => candidate.id === outputId);
    if (!output) return;
    updateImageRegionGeometry(node.id, output, geometry);
  }
  // Region create is the ONE authoring gesture that still originates on the stage
  // (drawing needs the video). It writes through the shared helper, then SELECTS
  // the fresh region so its window is immediately editable in the Regions lens.
  // Update/delete/window/start-at now live in the lens (dd §6). Selection rides in
  // `selectedRegionId`, shared with the lens.
  async function onCreateRegion(region: VideoRegion) {
    if (!node) return;
    const id = createRegion(node, region);
    await tick();
    selectedRegionId.set(id);
  }
  // Clear a stale selection when the inspected Scene changes (a region id from
  // another node must not linger and highlight nothing / the wrong bar).
  $effect(() => {
    nodeId; // re-run on Scene change
    selectedRegionId.set(null);
    selectedImageRegionId.set(null);
  });
  $effect(() => {
    // Undoing a selected create/duplicate removes the persisted Output while the
    // transient selection store would otherwise keep a ghost id.
    if (isVideo) reconcileRegionSelection(node ?? null, 'video');
    if (isImage) reconcileRegionSelection(node ?? null, 'image');
  });
  // Persist a timeline/edge drag (sprint 3). The stage drags a LOCAL visual copy
  // and calls this ONCE on pointerup (throttled — no store write per pointermove,
  // the player-remount lesson). Same shared write path the lens's number inputs
  // use; the region math is already clamped valid upstream.
  function onUpdateRegion(id: string, region: VideoRegion) {
    if (node) updateRegion(node, id, region);
  }
  function setVideoSrc(raw: string) {
    const src = coerceVideoSrc(raw);
    if (src && node) updateNodeData(node.id, { video: { src } });
  }
  const previewInputById = $derived(
    new Map(outputs.filter((o) => isInputType(o.type)).map((o) => [o.id, o]))
  );
  // Guarded-paths (slice 3d): resolve a `[label](choice:ID)` placement marker to
  // its gate-derived render state against the EDIT-TIME state (`initState` — the
  // same declared-initials context the preview/Lens already use), so the editor
  // preview HONESTLY shows a hidden-at-start guarded placed choice as plain text,
  // a gated-disabled one as shown-but-inert, and a passing one as the live
  // affordance. A dangling id → inert span.
  const previewGates = $derived.by(() => {
    const s = $currentScenario;
    const gates = new Map<string, ReturnType<typeof gateOutput>>();
    if (!s || !node) return gates;
    const st = initState(s);
    for (const o of outputs) gates.set(o.id, gateOutput(s, node.id, o, st, ctx));
    return gates;
  });
  const choiceState = $derived.by(() => {
    const gates = previewGates;
    return (id: string): 'live' | 'disabled' | 'hidden' | null => {
      const gate = gates.get(id);
      return gate ? (gate.visible ? (gate.enabled ? 'live' : 'disabled') : 'hidden') : null;
    };
  });
  function previewGate(id: string) {
    return previewGates.get(id) ?? { visible: true, enabled: true };
  }
  const resolved = $derived(
    node ? renderMarkup(markupEngine, node.data.content ?? '', ctx, choiceState) : ''
  );

  // The authoring stage renders inline (at the `[label](video:stage)` marker) only
  // when this IS a video scene AND the body carries the marker; absent → the stage
  // LEADS (the pre-marker behavior). Kept in lockstep with the player's rule so the
  // preview and the player agree on where the stage sits.
  const stagePlacedInline = $derived(isVideo && hasVideoStageSlot(resolved));

  // Static preview: an inline placement affordance (3a's `<a href="#" data-choice-id>`)
  // must not do a raw fragment jump when clicked. The preview does not PLAY, so we
  // only neutralize the `#` navigation here (the player wires the real advanceVia).
  function handlePreviewClick(e: MouseEvent) {
    if ((e.target as HTMLElement | null)?.closest?.('[data-choice-id]')) e.preventDefault();
  }

  // ── Place-feedback (owner-decided 2026-07-10) ──────────────────────────────
  // When a choice/input marker is PLACED, flash the rendered element here when
  // the preview truly shows it; otherwise surface a quiet, transient, honest note
  // ("Placed at line N — not visible right now: …"). The verdict is decided from
  // the ALREADY-rendered `resolved` HTML + the output's gate state (never claims
  // visible when a conditional has dropped it). Non-blocking: the note is
  // pointer-events-none so it can't intercept a click.
  let previewEl = $state<HTMLElement | undefined>(undefined);
  let previewContentEl = $state<HTMLElement | undefined>(undefined);
  let zoomSurfaceEl = $state<HTMLElement | undefined>(undefined);
  let previewViewportWidth = $state(0);
  let previewViewportHeight = $state(0);
  let previewContentWidth = $state(0);
  let zoomSurfaceWidth = $state(0);
  let zoomSurfaceHeight = $state(0);
  let fitStageExtentWidth = $state(0);
  let fitStageExtentHeight = $state(0);
  let spatialFrameHeight = $state(0);
  const spatialViewportHeight = $derived(Math.max(0, previewViewportHeight - spatialFrameHeight));

  // Preview inspection is deliberately component-local. It never crosses a Store,
  // Scenario, PlayLog, Presenter, or event-log seam. Spatial Image/Video authoring
  // stays at 100% until transformed pointer geometry has a dedicated browser gate;
  // Clean/Full remain freely inspectable at every approved level.
  let manualZoom = $state<PreviewZoomLevel>(1);
  let fitActive = $state(false);
  let fitScale = $state(1);
  const spatialAuthoringZoomRestricted = $derived(stage === 'authoring' && (isVideo || isImage));
  const fitKind = $derived<PreviewFitKind>(isSlides || isVideo || isImage ? 'stage' : 'document');
  const zoomScale = $derived(
    spatialAuthoringZoomRestricted ? 1 : fitActive ? fitScale : manualZoom
  );
  const zoomPercent = $derived(Math.round(zoomScale * 100));

  // ── Screen preview: the Player's layout at a chosen browser size ─────────
  // Image and Video authoring stays in the pane, where regions are drawn.
  const activeScreen = $derived(!!node && !isVideo && !isImage ? previewView.screen : null);
  let screenEl = $state<HTMLElement | undefined>(undefined);
  let screenRootEl = $state<HTMLElement | undefined>(undefined);
  let screenPaneWidth = $state(0);
  let screenPaneHeight = $state(0);
  const SCREEN_GUTTER = 24;
  const screenScale = $derived(
    activeScreen
      ? previewScreenScale(
          activeScreen,
          screenPaneWidth - SCREEN_GUTTER,
          screenPaneHeight - SCREEN_GUTTER
        )
      : 1
  );
  const screenPercent = $derived(Math.round(screenScale * 100));
  const screenSlidesLayout = $derived(previewSlidesLayout(previewView));
  // The Player offers a Slides Scene's exits once the last slide shows. Under Fit
  // all their space is kept, unseen, from the first step (stable sizing).
  let slideFinal = $state(false);
  $effect(() => {
    nodeId;
    slideFinal = false;
  });
  const reserveScreenExit = $derived(
    !!activeScreen && isSlides && screenSlidesLayout === 'fit-all' && !slideFinal
  );
  const screenExitAvailable = $derived(!isSlides || slideFinal || reserveScreenExit);
  const previewComfort = $derived(normalizeParticipantComfort($settings.participantComfort));
  const screenChoiceLayout = $derived(
    activePresentationMode === 'decision' || activePresentationMode === 'slides'
      ? resolveDecisionChoiceLayout(previewComfort)
      : 'list'
  );
  const screenButtons = $derived(
    zoomedPreviewControls
      .concat(dockedPreviewChoices)
      .filter((output) => !isInputType(output.type))
      .map((output) => ({ output, gate: previewGate(output.id) }))
      .filter((entry) => entry.gate.visible)
  );
  const screenInputs = $derived(
    controls
      .filter((output) => isInputType(output.type))
      .map((output) => ({ output, gate: previewGate(output.id) }))
      .filter((entry) => entry.gate.visible)
  );
  const screenRoomDecision = $derived(
    resolvePlayerLayout(previewComfort) === 'wide' &&
      activePresentationMode === 'decision' &&
      screenInputs.length === 0 &&
      screenButtons.length > 0
  );
  const screenDockedBand = $derived(
    screenExitAvailable &&
      screenInputs.length === 0 &&
      screenButtons.length > 0 &&
      standardChoicePlacement === 'docked'
  );
  const screenFitSlides = $derived(
    isSlides && (screenSlidesLayout === 'fit' || screenSlidesLayout === 'fit-all')
  );

  $effect(() => {
    if (!activeScreen || !previewEl) return;
    const pane = previewEl;
    const measure = () => {
      screenPaneWidth = pane.clientWidth;
      screenPaneHeight = pane.clientHeight;
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  });

  // Decision Fit all, the same search the Player runs, measured in the screen.
  const screenDecisionFitAll = $derived(
    !!activeScreen &&
      activePresentationMode === 'decision' &&
      previewView.decisionSize === 'fit-all'
  );
  let screenDecisionScale = $state(1);
  $effect(() => {
    const screen = screenEl;
    const root = screenRootEl;
    const active = screenDecisionFitAll && !!screen && !!root;
    void nodeId;
    void previewTextScale;
    void resolved;
    void activeScreen;
    if (!active) {
      screenDecisionScale = 1;
      return;
    }
    let run = 0;
    let frame = 0;
    const overflows = () => {
      const scale = screen.offsetWidth
        ? screen.getBoundingClientRect().width / screen.offsetWidth
        : 1;
      const bottom =
        (root.getBoundingClientRect().bottom - screen.getBoundingClientRect().top) / scale +
        screen.scrollTop;
      return bottom > screen.clientHeight + 1;
    };
    const fit = async () => {
      const mine = ++run;
      await searchDecisionFitScale({
        settle: async (scale) => {
          screenDecisionScale = scale;
          await tick();
          return mine === run;
        },
        overflows,
      });
    };
    frame = requestAnimationFrame(() => void fit());
    return () => {
      run++;
      cancelAnimationFrame(frame);
      screenDecisionScale = 1;
    };
  });
  // Slides navigation is trusted host chrome, not authored deck content. SlidesView
  // scales only its fixed stage so Previous/Next stay true 44px controls; every
  // other pipeline scales the complete Scenario surface here.
  const surfaceZoomScale = $derived(isSlides ? 1 : zoomScale);
  const zoomSizerStyle = $derived(
    `width:${surfaceZoomScale > 1 ? surfaceZoomScale * 100 : 100}%;${zoomSurfaceHeight > 0 ? `height:${zoomSurfaceHeight * surfaceZoomScale}px;` : ''}`
  );
  const zoomSurfaceStyle = $derived(
    `width:${surfaceZoomScale > 1 ? 100 / surfaceZoomScale : 100}%;transform:scale(${surfaceZoomScale});transform-origin:top left;--cy-preview-zoom:${zoomScale}`
  );

  let placeNote = $state<string | null>(null);
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  let lastPlaceNonce = -1;

  function cssPixels(value: string | undefined): number {
    const parsed = Number.parseFloat(value ?? '');
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function measureFitStage(): void {
    const stageElement = zoomSurfaceEl?.querySelector<HTMLElement>(
      '[data-spatial-stage-wrap], [data-slides-stage]'
    );
    if (!stageElement) {
      fitStageExtentWidth = 0;
      fitStageExtentHeight = 0;
      return;
    }
    fitStageExtentWidth = Math.max(0, stageElement.offsetLeft + stageElement.offsetWidth);
    fitStageExtentHeight = Math.max(0, stageElement.offsetTop + stageElement.offsetHeight);
  }

  function recomputeFit(): void {
    fitScale = computePreviewFitScale({
      kind: fitKind,
      viewportWidth: previewViewportWidth,
      viewportHeight: previewViewportHeight,
      surfaceWidth: zoomSurfaceWidth || previewViewportWidth,
      stageExtentWidth: fitStageExtentWidth,
      stageExtentHeight: fitStageExtentHeight,
    });
  }

  function viewportAnchor(event?: WheelEvent) {
    const viewport = previewEl;
    if (!viewport) return null;
    const rect = viewport.getBoundingClientRect();
    const viewportX = event ? event.clientX - rect.left : viewport.clientWidth / 2;
    const viewportY = event ? event.clientY - rect.top : viewport.clientHeight / 2;
    const slidesStage = event ? viewport.querySelector<HTMLElement>('[data-slides-stage]') : null;
    const slidesStageRect = slidesStage?.getBoundingClientRect();
    const slidesStageAnchor =
      slidesStageRect &&
      event &&
      event.clientX >= slidesStageRect.left &&
      event.clientX <= slidesStageRect.right &&
      event.clientY >= slidesStageRect.top &&
      event.clientY <= slidesStageRect.bottom
        ? {
            x: slidesStageRect.left - rect.left,
            y: slidesStageRect.top - rect.top,
            width: slidesStageRect.width,
            height: slidesStageRect.height,
          }
        : null;
    return {
      viewport,
      viewportX,
      viewportY,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop,
      oldScale: zoomScale,
      slidesStage: slidesStageAnchor,
    };
  }

  async function setManualZoom(next: PreviewZoomLevel, event?: WheelEvent): Promise<void> {
    if (spatialAuthoringZoomRestricted || (next === manualZoom && !fitActive)) return;
    const anchor = viewportAnchor(event);
    fitActive = false;
    manualZoom = next;
    await tick();
    if (!anchor) return;
    const slidesStage = anchor.slidesStage
      ? anchor.viewport.querySelector<HTMLElement>('[data-slides-stage]')
      : null;
    if (anchor.slidesStage && slidesStage) {
      const viewportRect = anchor.viewport.getBoundingClientRect();
      const stageRect = slidesStage.getBoundingClientRect();
      const scroll = cursorAnchoredPreviewStageScroll({
        scrollLeft: anchor.viewport.scrollLeft,
        scrollTop: anchor.viewport.scrollTop,
        viewportX: anchor.viewportX,
        viewportY: anchor.viewportY,
        beforeStageX: anchor.slidesStage.x,
        beforeStageY: anchor.slidesStage.y,
        beforeStageWidth: anchor.slidesStage.width,
        beforeStageHeight: anchor.slidesStage.height,
        afterStageX: stageRect.left - viewportRect.left,
        afterStageY: stageRect.top - viewportRect.top,
        afterStageWidth: stageRect.width,
        afterStageHeight: stageRect.height,
      });
      anchor.viewport.scrollLeft = scroll.scrollLeft;
      anchor.viewport.scrollTop = scroll.scrollTop;
      return;
    }
    const scroll = cursorAnchoredPreviewScroll({ ...anchor, newScale: zoomScale });
    anchor.viewport.scrollLeft = scroll.scrollLeft;
    anchor.viewport.scrollTop = scroll.scrollTop;
  }

  async function activateFit(): Promise<void> {
    if (spatialAuthoringZoomRestricted) return;
    const anchor = viewportAnchor();
    recomputeFit();
    fitActive = true;
    await tick();
    if (!anchor) return;
    const scroll = cursorAnchoredPreviewScroll({ ...anchor, newScale: zoomScale });
    anchor.viewport.scrollLeft = scroll.scrollLeft;
    anchor.viewport.scrollTop = scroll.scrollTop;
  }

  function zoomBy(direction: -1 | 1, event?: WheelEvent): void {
    void setManualZoom(stepPreviewZoom(zoomScale, direction), event);
  }

  function handlePreviewWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (spatialAuthoringZoomRestricted || event.deltaY === 0) return;
    zoomBy(event.deltaY < 0 ? 1 : -1, event);
  }

  // Slides Mode fits its deck into the SAME measured geometry the Video stage
  // uses (`computeAuthoringStageSize`, reached through SlidesView's `fit*`
  // props). The deck's "chrome" is everything ELSE inside the scrollport — the
  // ThemeScope padding, host-owned Slides navigation, and standard affordance
  // strip — measured as scroll height minus the iframe surface. Not circular:
  // both terms move together when the deck resizes, so the difference settles.
  let slidesDeckEl = $state<HTMLElement | undefined>(undefined);
  let slidesChromeHeight = $state(0);

  $effect(() => {
    if (!previewEl || !previewContentEl || !zoomSurfaceEl) return;
    const measure = () => {
      previewViewportWidth = previewEl?.clientWidth ?? 0;
      previewViewportHeight = previewEl?.clientHeight ?? 0;
      previewContentWidth = previewContentEl?.clientWidth ?? 0;
      zoomSurfaceWidth = zoomSurfaceEl?.scrollWidth || zoomSurfaceEl?.offsetWidth || 0;
      zoomSurfaceHeight = zoomSurfaceEl?.scrollHeight || zoomSurfaceEl?.offsetHeight || 0;
      const scope = previewContentEl?.parentElement;
      const stageWrap = previewContentEl?.querySelector<HTMLElement>('[data-spatial-stage-wrap]');
      const scopeStyle = scope ? getComputedStyle(scope) : null;
      const wrapStyle = stageWrap ? getComputedStyle(stageWrap) : null;
      spatialFrameHeight =
        cssPixels(scopeStyle?.paddingTop) +
        cssPixels(scopeStyle?.paddingBottom) +
        cssPixels(wrapStyle?.marginBottom);
      measureFitStage();
      if (slidesDeckEl) {
        const slideFrame = slidesDeckEl.querySelector<HTMLElement>('iframe[title^="Slide "]');
        slidesChromeHeight = Math.max(
          0,
          (zoomSurfaceEl?.scrollHeight ?? 0) -
            (slideFrame?.offsetHeight ?? slidesDeckEl.offsetHeight)
        );
      }
      if (fitActive) recomputeFit();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(previewEl);
    observer.observe(previewContentEl);
    observer.observe(zoomSurfaceEl);
    return () => observer.disconnect();
  });

  $effect(() => {
    if (!spatialAuthoringZoomRestricted) return;
    fitActive = false;
    manualZoom = 1;
  });

  $effect(() => {
    const sig = $placementSignal;
    if (!sig || sig.nonce === lastPlaceNonce) return;
    lastPlaceNonce = sig.nonce;
    // Only react to a placement targeting an output on THIS previewed Scene.
    if (!outputs.some((o) => o.id === sig.id)) return;
    runPlaceFeedback(sig.id, sig.kind);
  });

  async function runPlaceFeedback(id: string, kind: PlacementKind): Promise<void> {
    // Decide from the current render + gate + ACTIVE ENGINE before awaiting
    // (stable snapshot). The engine is part of the verdict: legacy and remark
    // render no placement markers at all, so the note must be able to say that
    // instead of blaming a conditional.
    const vis = markerVisibility(resolved, id, kind, choiceState(id), markupEngine);
    clearTimeout(noteTimer);
    // Let the just-committed content re-render so the element (or its absence)
    // is real in the DOM before we query / measure it.
    await tick();
    if (vis.flashable) {
      const sel = kind === 'choice' ? `[data-choice-id="${id}"]` : `[data-input-id="${id}"]`;
      const el = previewEl?.querySelector(sel);
      if (el) {
        flashPreviewEl(el);
        placeNote = null;
        return;
      }
    }
    const line = markerLine(node?.data.content ?? '', id, kind);
    const where = line ? `Placed at line ${line}` : 'Placed';
    // `reason` is absent when no cause is established — then the note stops at
    // the fact, rather than appending a guess.
    placeNote = vis.shown
      ? `${where}: shown in the preview`
      : `${where}, not visible in the preview right now${vis.reason ? `: ${vis.reason}` : ''}`;
    noteTimer = setTimeout(() => (placeNote = null), 4200);
  }

  function flashPreviewEl(el: Element): void {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('cy-preview-flash');
    // reflow so re-adding the class restarts the animation on a repeat place
    void (el as HTMLElement).offsetWidth;
    el.classList.add('cy-preview-flash');
    setTimeout(() => el.classList.remove('cy-preview-flash'), 1200);
  }

  // A stale note must not linger when the previewed Scene changes.
  $effect(() => {
    nodeId; // re-run on Scene switch
    placeNote = null;
  });
</script>

{#snippet sceneBody(screen: boolean)}
  {#if node}
    {#snippet editStage()}
      <!-- The video authoring STAGE (mockup: place a region → set when it's
               live → wire it). Region create/update/delete write straight into
               the node's outputs via updateNodeData; wiring targets uses the
               normal choice machinery (a region IS an `area` output). Rendered
               either LEADING (no marker) or inline at the `video:stage` marker. -->
      <div class="mb-3" data-spatial-stage-wrap>
        <VideoScene
          mode={sceneRenderMode}
          config={videoConfig}
          scenarioId={$currentScenario?.id ?? null}
          playbackKey={node.id}
          resolved={videoResolved}
          resolving={videoResolving}
          hotspots={videoHotspots}
          authoringViewportWidth={previewContentWidth || previewViewportWidth}
          authoringViewportHeight={spatialViewportHeight}
          selectedId={$selectedRegionId}
          onPlayableChange={(p) => (ytEmbedFailed = !p)}
          {onCreateRegion}
          {onUpdateRegion}
          onSelectRegion={(id) => selectedRegionId.set(id)}
          onEditDetails={() => requestedLens.set('regions')}
          onSetSrc={setVideoSrc}
          onAssetStored={() => videoResolveNonce++}
          onSetStartAt={(s) => node && setStartAt(node, s)}
          onSetEndAt={(s) => node && setEndAt(node, s)}
        />
      </div>
    {/snippet}
    {#if isVideo && !stagePlacedInline}
      {@render editStage()}
    {/if}
    {#if isImage}
      <div class="mb-3" data-spatial-stage-wrap>
        <ImageScene
          mode={sceneRenderMode}
          nodeId={node.id}
          config={imageConfig}
          resolved={imageResolved}
          resolving={imageResolving}
          hotspots={imageHotspots}
          authoringViewportWidth={previewContentWidth || previewViewportWidth}
          authoringViewportHeight={spatialViewportHeight}
          selectedId={$selectedImageRegionId}
          onCreateRegion={onCreateImageRegion}
          onUpdateRegion={onUpdateImageRegion}
          onSelectRegion={(id) => selectedImageRegionId.set(id)}
          onEditDetails={() => requestedLens.set('regions')}
          onSetConfig={(image) => node && updateImageSceneConfig(node.id, image)}
          onAssetStored={() => imageResolveNonce++}
        />
      </div>
    {/if}
    {#if isSlides}
      {#if node.data.content}
        <!-- The deck is FITTED to the measured preview area (same helper as
                   the Video authoring stage) so the whole slide — controls
                   included — is visible without a nested scroll. -->
        <div bind:this={slidesDeckEl}>
          {#if screen}
            <!-- The Player's own runtime sizing, measured in the screen box. -->
            <SlidesView
              deck={slidesDeck}
              navigationIdentity={slidesNavigationIdentity}
              options={{ runtimeDelivery: 'external', viewerTextSize: previewSlidesTextSize }}
              roomSurface={previewView.slideColors === 'app'}
              runtimeViewport
              runtimeScreen={screenEl}
              runtimeLayout={screenSlidesLayout}
              onOrdinaryPositionChange={(state) => (slideFinal = state.isFinal)}
            />
          {:else}
            <SlidesView
              deck={slidesDeck}
              navigationIdentity={slidesNavigationIdentity}
              options={{ viewerTextSize: previewSlidesTextSize }}
              roomSurface={previewView.slideColors === 'app'}
              fitViewportWidth={previewContentWidth || previewViewportWidth}
              fitViewportHeight={previewViewportHeight}
              fitChromeHeight={slidesChromeHeight}
              inspectionScale={zoomScale}
            />
          {/if}
        </div>
      {:else}<p class="text-sm italic text-fg-faint">Deck preview appears here.</p>{/if}
    {:else if isImage}
      {#if resolved}<Markdown html={resolved} />{/if}
    {:else if resolved}
      {#if hasContentSlots(resolved)}
        <!-- Inline input / video-stage PLACEMENTS: split on the engine's slot
                 placeholders and render at each — the inert single-input control
                 (preview look) at an input slot, the authoring stage at the
                 `video:stage` slot. html segments go through the same Markdown
                 sink. Preview obeys the pipeline's rules (edit-mode stage inline;
                 non-video scene → the stray stage marker renders nothing). -->
        {#each splitContentSlots(resolved) as seg, i (i)}
          {#if seg.kind === 'html'}
            <Markdown html={seg.html} />
          {:else if seg.kind === 'stage'}
            {#if isVideo}{@render editStage()}{/if}
          {:else}
            {@const o = previewInputById.get(seg.id)}
            {#if o}<div class="my-4" data-input-id={seg.id}>
                <StandardInput mode="preview" output={o} />
              </div>{/if}
          {/if}
        {/each}
      {:else}
        <Markdown html={resolved} />
      {/if}
    {:else if !isVideo && !isImage}
      <p class="text-sm italic text-fg-faint">No content yet.</p>
    {/if}
  {/if}
{/snippet}

<div class="flex h-full min-w-0 flex-col">
  <div
    class="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-fg-faint"
    data-preview-toolbar
  >
    <span class="inline-flex items-center gap-1.5 rounded-full bg-inset px-2 py-0.5">
      Preview against <span class="font-medium text-fg-muted">initial state</span>
    </span>
    <div class="ml-auto flex flex-wrap items-center justify-end gap-1">
      <PreviewViewControl
        view={previewView}
        sceneType={previewSceneType}
        screensAvailable={!isVideo && !isImage}
      />
    </div>
    {#if activeScreen}
      <output
        class="inline-flex min-h-11 items-center rounded-md border border-border bg-inset px-2 font-mono text-xs font-semibold tabular-nums text-fg"
        aria-live="polite"
        aria-label={`${activeScreen.label} shown at ${screenPercent}%`}
        title={`${activeScreen.width}x${activeScreen.height} browser area, shown at ${screenPercent}%`}
        data-preview-screen-percent>{screenPercent}%</output
      >
    {:else}
      <div
        class="flex flex-wrap items-center justify-end gap-1"
        role="group"
        aria-label="Preview zoom"
      >
        <button
          type="button"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface text-base font-semibold text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={spatialAuthoringZoomRestricted || zoomScale <= MIN_PREVIEW_ZOOM}
          onclick={() => zoomBy(-1)}>−</button
        >
        <output
          class="inline-flex min-h-11 min-w-[4rem] items-center justify-center rounded-md border border-border bg-inset px-2 font-mono text-xs font-semibold tabular-nums text-fg"
          aria-live="polite"
          aria-label={`Preview zoom ${zoomPercent}%`}
          data-preview-zoom-percent>{zoomPercent}%</output
        >
        <button
          type="button"
          class="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border bg-surface text-base font-semibold text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={spatialAuthoringZoomRestricted || zoomScale >= MAX_PREVIEW_ZOOM}
          onclick={() => zoomBy(1)}>+</button
        >
        <button
          type="button"
          class="min-h-11 rounded-md border border-border bg-surface px-3 text-xs font-semibold text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45"
          aria-label="Reset Preview zoom to 100%"
          title="Reset to 100%"
          disabled={spatialAuthoringZoomRestricted || (!fitActive && manualZoom === 1)}
          onclick={() => void setManualZoom(1)}>Reset</button
        >
        <button
          type="button"
          class="min-h-11 rounded-md border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-45 {fitActive
            ? 'border-accent bg-accent/10 text-accent'
            : 'border-border bg-surface text-fg-muted hover:bg-surface-2 hover:text-fg'}"
          aria-pressed={fitActive}
          aria-label="Fit Preview"
          title={fitKind === 'document' ? 'Fit Preview width' : 'Fit Preview stage'}
          disabled={spatialAuthoringZoomRestricted}
          onclick={() => void activateFit()}>Fit</button
        >
      </div>
    {/if}
    {#if spatialAuthoringZoomRestricted}
      <p class="w-full text-[11px] leading-snug text-fg-faint" role="status">
        Image and Video authoring stays at 100%. Switch to Clean to inspect other zoom levels.
      </p>
    {/if}
  </div>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    bind:this={previewEl}
    class="relative min-h-0 max-w-full flex-1 overflow-auto overscroll-contain [scrollbar-gutter:stable]"
    data-preview-scrollport
    data-spatial-preview-scrollport={isVideo || isImage ? '' : undefined}
    data-video-preview-scrollport={isVideo ? '' : undefined}
    data-image-preview-scrollport={isImage ? '' : undefined}
    onclick={handlePreviewClick}
    onwheel={handlePreviewWheel}
  >
    {#if placeNote}
      <!-- Transient place-feedback note — token-styled, non-blocking (never
           intercepts a click), auto-dismissed. Only shown when the preview can't
           flash the placed marker (hidden by a guard / conditional, or shown-inert). -->
      <div
        class="pointer-events-none absolute inset-x-2 top-2 z-10 rounded-lg border border-border bg-surface/95 px-3 py-1.5 text-[11.5px] leading-snug text-fg-muted shadow-sm backdrop-blur-sm"
        role="status"
      >
        {placeNote}
      </div>
    {/if}
    {#if activeScreen && node}
      <!-- A browser window of the chosen size, scaled to fit this pane. Inside it
           the Scene is laid out like the Player lays it out: the same header
           height, track, runtime slide sizing and Decision Fit all. -->
      <div class="flex min-h-full items-start justify-center p-3" data-preview-screen-stage>
        <div
          class="relative shrink-0 overflow-hidden rounded-md shadow-md ring-1 ring-border-strong"
          style:width={`${activeScreen.width * screenScale}px`}
          style:height={`${activeScreen.height * screenScale}px`}
        >
          <div
            bind:this={screenEl}
            class="preview-screen absolute left-0 top-0 overflow-y-auto overflow-x-hidden"
            style:width={`${activeScreen.width}px`}
            style:height={`${activeScreen.height}px`}
            style:transform={`scale(${screenScale})`}
            style:transform-origin="top left"
            style:--preview-screen-w={`${activeScreen.width}px`}
            role="region"
            aria-label={`Player preview, ${activeScreen.label}`}
            data-preview-screen={activeScreen.id}
            data-theme-swatch={previewAppTheme ?? undefined}
            data-preview-app-theme={previewAppTheme ?? undefined}
          >
            <div
              bind:this={screenRootEl}
              data-slides-runtime-root={isSlides ? '' : undefined}
              class="flex min-h-full flex-col bg-canvas text-fg"
            >
              <div
                aria-hidden="true"
                class="sticky top-0 z-10 border-b border-border bg-surface"
                data-preview-screen-header
              >
                <div
                  class="flex w-full min-w-0 items-center py-0.5 {activeScreen.width >= 640
                    ? 'gap-3 px-5'
                    : 'gap-1 px-2'}"
                >
                  <span
                    class="-ml-2 flex h-11 w-11 shrink-0 items-center justify-center text-fg-faint"
                  >
                    <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M10 19l-7-7m0 0l7-7m-7 7h18"
                      />
                    </svg>
                  </span>
                  <span
                    class="min-w-0 flex-1 truncate font-semibold text-fg {activeScreen.width >= 640
                      ? 'text-lg'
                      : 'text-base'}"
                  >
                    {$currentScenario?.meta.title ?? 'Scenario'}
                  </span>
                  <span
                    class="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-medium text-fg-muted"
                    >View</span
                  >
                </div>
              </div>
              <PresentationCanvas
                theme={$currentScenario?.settings?.theme}
                projection={presentationStyle}
                wideStage={isSlides || screenRoomDecision}
                class="min-h-0 flex flex-1 flex-col"
                trackClass={`flex min-h-0 flex-1 flex-col ${screenFitSlides ? '!pt-4 !pb-2' : ''} ${screenDockedBand ? '!pb-0' : ''}`}
              >
                <main
                  class="flex min-w-0 flex-1 flex-col"
                  data-scenario-player-content
                  data-preview-screen-content
                  style:--cy-view-choice-scale={previewChoiceTextScale}
                  data-room-decision={screenRoomDecision || undefined}
                  style:--cy-view-type-scale={activePresentationMode === 'decision'
                    ? previewTextScale
                    : undefined}
                  data-decision-fit={screenDecisionFitAll ? String(screenDecisionScale) : undefined}
                  style:zoom={screenDecisionFitAll && screenDecisionScale < 1
                    ? String(screenDecisionScale)
                    : undefined}
                  style:--cy-decision-fit={screenDecisionFitAll && screenDecisionScale < 1
                    ? String(screenDecisionScale)
                    : undefined}
                >
                  <div
                    class={isSlides
                      ? 'relative'
                      : screenFitSlides
                        ? 'pb-2'
                        : activeScreen.width >= 640
                          ? 'pb-4'
                          : 'pb-3'}
                  >
                    <h2
                      class:sr-only={isSlides}
                      class="font-bold text-fg {activeScreen.width >= 640 ? 'text-xl' : 'text-lg'}"
                    >
                      {node.data.title}
                    </h2>
                  </div>
                  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
                  <div
                    class="min-w-0"
                    style:padding-bottom={screenFitSlides
                      ? '0.5rem'
                      : 'var(--cy-presentation-section-gap, 1.5rem)'}
                  >
                    {@render sceneBody(true)}
                  </div>
                  {#if pipelineForNode(node).affordances === 'standard'}
                    {#if terminalPresentation}
                      <StandardAffordances
                        mode="preview"
                        presentation={terminalPresentation}
                        choicePlacement={standardChoicePlacement}
                      />
                    {:else}
                      <StandardAffordances
                        mode="play"
                        standardExitAvailable={screenExitAvailable}
                        exitReserved={reserveScreenExit}
                        choicePlacement={standardChoicePlacement}
                        choiceLayout={screenChoiceLayout}
                        inputOutputs={screenInputs}
                        buttonOutputs={screenButtons}
                      />
                    {/if}
                  {/if}
                </main>
              </PresentationCanvas>
            </div>
          </div>
        </div>
      </div>
    {:else}
      <div
        class="relative flex min-h-full min-w-full flex-col"
        data-preview-layout
        style:--cy-view-choice-scale={previewChoiceTextScale}
        data-theme-swatch={previewAppTheme ?? undefined}
        data-preview-app-theme={previewAppTheme ?? undefined}
        style:--cy-view-type-scale={activePresentationMode === 'decision'
          ? previewTextScale
          : undefined}
      >
        <div
          class="relative min-w-full overflow-visible"
          style={zoomSizerStyle}
          data-preview-zoom-sizer
        >
          <div
            bind:this={zoomSurfaceEl}
            class="min-w-0 will-change-transform"
            style={zoomSurfaceStyle}
            data-preview-zoom-surface
            data-preview-fit={fitActive ? '' : undefined}
            data-preview-spatial-authoring-restricted={spatialAuthoringZoomRestricted
              ? ''
              : undefined}
          >
            <PresentationCanvas
              theme={$currentScenario?.settings?.theme}
              projection={presentationStyle}
              class="min-h-full"
              trackClass="min-h-full"
            >
              <div bind:this={previewContentEl} class="min-w-0" data-preview-content>
                {#if node}
                  {@render sceneBody(false)}
                  <!-- The SHARED standard affordance surface (Slice C), mounted INERT: the
             same component the player mounts live. Preview shows node-local terminal
             metadata only when this Scene satisfies the existing play-terminal
             predicate; it never resolves ranked outcome rules. Controls remain
             disabled, and placed-inline choices are filtered upstream. Gated on the
             pipeline's affordance surface (both pipelines are 'standard' today —
             no-op — but the real divergence hook). -->
                  {#if pipelineForNode(node).affordances === 'standard'}
                    <StandardAffordances
                      mode="preview"
                      controls={zoomedPreviewControls}
                      presentation={terminalPresentation}
                      choicePlacement={standardChoicePlacement}
                    />
                  {/if}
                {/if}
              </div>
            </PresentationCanvas>
          </div>
        </div>
        {#if node && pipelineForNode(node).affordances === 'standard' && dockedPreviewChoices.length}
          <div class="sticky bottom-0 z-20 mt-auto flex-none" data-preview-docked-affordances>
            <PresentationCanvas
              theme={$currentScenario?.settings?.theme}
              projection={presentationStyle}
              class="min-w-0"
              trackClass="flex flex-col !pb-0"
            >
              <StandardAffordances
                mode="preview"
                controls={dockedPreviewChoices}
                choicePlacement="docked"
              />
            </PresentationCanvas>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  /* The Player's track padding follows the window width (vw). In a screen
     preview the screen box is the window, so use its width instead. */
  /* A browser page starts from the document's base text, not the Builder
     pane's compact text, so reset what the pane would otherwise pass down. */
  .preview-screen {
    font-size: 1rem;
    line-height: 1.5;
    font-weight: 400;
    letter-spacing: normal;
    text-align: left;
    text-transform: none;
    white-space: normal;
  }
  .preview-screen :global(div.cy-presentation-track) {
    padding-inline: clamp(0.875rem, calc(var(--preview-screen-w) * 0.03), 1.5rem);
  }
  .preview-screen :global(div.cy-presentation-track.room-stage) {
    padding-inline: clamp(0.875rem, calc(var(--preview-screen-w) * 0.025), 3.5rem);
  }

  /* Place-feedback flash — a brief accent ring/tint over the rendered marker
     (choice <a> or the input wrapper), applied dynamically so it must be global.
     Reduced motion: a plain static ring instead of the pulse (cleared on timer). */
  :global(.cy-preview-flash) {
    border-radius: 4px;
    animation: cy-preview-flash-pulse 1.2s ease-out;
  }
  @keyframes cy-preview-flash-pulse {
    0% {
      background-color: rgb(var(--accent) / 0.35);
      box-shadow: 0 0 0 3px rgb(var(--accent) / 0.4);
    }
    100% {
      background-color: rgb(var(--accent) / 0);
      box-shadow: 0 0 0 3px rgb(var(--accent) / 0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.cy-preview-flash) {
      animation: none;
      box-shadow: 0 0 0 2px rgb(var(--accent) / 0.5);
    }
  }
</style>
