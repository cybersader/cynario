<script module lang="ts">
  /**
   * YouTube IFrame Player API glue (video-sources v2.5), kept at MODULE scope so
   * the API script is fetched at most once per page no matter how many stages
   * mount. The loader is called ONLY after the consent gate — no script request
   * is made before the viewer opts in.
   *
   * Types are declared locally (a minimal shape of what we call) rather than
   * pulling @types/youtube, so we own exactly the surface we touch.
   */
  interface YTPlayer {
    getCurrentTime(): number;
    /** Total length in seconds (0 until metadata loads) — drives the timeline scale. */
    getDuration(): number;
    /** YT.PlayerState: 1 = playing (the only value we key "is playing" on). */
    getPlayerState(): number;
    /** Provider-agnostic seek (timeline click + start-at). allowSeekAhead=true. */
    seekTo(seconds: number, allowSeekAhead: boolean): void;
    pauseVideo(): void;
    playVideo(): void;
    destroy(): void;
  }
  interface YTPlayerEvent {
    target: YTPlayer;
  }
  interface YTPlayerCtor {
    new (
      el: HTMLElement | string,
      opts: {
        host?: string;
        videoId: string;
        playerVars?: Record<string, string | number>;
        events?: {
          onReady?: (e: YTPlayerEvent) => void;
          onStateChange?: (e: { data: number; target: YTPlayer }) => void;
          onError?: (e: { data: number }) => void;
        };
      }
    ): YTPlayer;
  }
  interface YTNamespace {
    Player: YTPlayerCtor;
  }
  declare global {
    interface Window {
      YT?: YTNamespace;
      onYouTubeIframeAPIReady?: () => void;
    }
  }

  let ytApiPromise: Promise<void> | null = null;

  /** Load the IFrame Player API once (idempotent). Rejects if the script fails. */
  function loadYouTubeApi(): Promise<void> {
    if (typeof window === 'undefined' || typeof document === 'undefined')
      return Promise.reject(new Error('no dom'));
    if (window.YT?.Player) return Promise.resolve();
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise<void>((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve();
      };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        ytApiPromise = null; // allow a later retry after a transient failure
        reject(new Error('yt api load failed'));
      };
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }
</script>

<script lang="ts">
  /**
   * VideoScene — the interactive-video stage (Video Mode v1; YouTube v2.5).
   * Mockup intent: "Place a region, set when it's live, wire it."
   *
   * Renders in the TRUSTED parent DOM. Hotspot <button>s are app chrome, not
   * sanitized content, so real buttons are fine here — they always sit in OUR
   * DOM and reach advanceVia directly (see dd-2026-07-07-video-mode-grounding).
   * A file source plays in a `<video>`; a YouTube source (resolved.kind ===
   * 'youtube') plays in the YouTube IFrame-API embed. Both feed one frame-aware
   * clock sink for live-region visibility and pause points. Player Choices mode
   * shields provider input while trusted hotspot buttons are present; Video
   * controls mode removes those buttons before exposing the provider surface.
   *
   * Modes:
   *  • 'play'  — consent-gated video; hotspots appear during their live window,
   *    gate-aware (hidden gate → absent, disabled gate → inert + reason),
   *    click → advanceVia (the exact button routing path). `pause` regions pause
   *    playback when their window opens (a decision moment).
   *  • 'edit'  — the authoring stage: drag on the video to PLACE a region
   *    (created at the current playback time), click a region to select it and
   *    set WHEN it's live (start/end/pause) or remove it. WIRING the region to a
   *    target uses the existing choice machinery (it IS an `area` output).
   *  • 'view'  — inert preview (no editing, no routing).
   *
   * Consent gate: a source with `requiresConsent` is never mounted before the
   * user's explicit auto-load preference or host-specific Load action — an
   * imported scenario must not ping a third-party server just by being opened.
   * Uploaded assets and verified same-origin URLs need no gate; auto-load never
   * means autoplay.
   *
   * SOURCE RESOLUTION: the parent resolves `config.src` (which may be an
   * `asset:` ref) into `resolved` ({ playableUrl, local }) and owns the object
   * URL's revoke lifecycle (see resolveVideoSrc / the parent's $effect). This
   * component is a pure view of that resolution: `resolved === null` while
   * resolving, or when a local asset is missing on this device.
   */
  import { tick } from 'svelte';
  import type { Output, SpatialPointV1 } from '@/types/scenario';
  import type { GateResult } from '@/lib/runtime/playerRuntime';
  import {
    isRegionLive,
    regionColorForId,
    colorForRegion,
    layoutTimeline,
    timelineTrackHeight,
    timelineBarTop,
    TIMELINE_BAR_FAT_H,
    TIMELINE_BAR_THIN_H,
    fallbackDuration,
    xToSeconds,
    moveWindow,
    resizeStart,
    resizeEnd,
    coerceRegion,
    beginDraw,
    extendDraw,
    finishDraw,
    clampStartAt,
    clampEndAt,
    MIN_WINDOW,
    timelineKeyIntent,
    sceneWindow,
    hasWayOnward,
    strandedByTrim,
    roundVideoTime,
    createdRegionStartTime,
    isPlaybackActive,
    hotspotsInteractive,
    type DrawGesture,
    type VideoRegion,
    type VideoSceneConfig,
  } from '@/lib/video/videoScene';
  import {
    endObservationAllowed,
    endProvenancePlaybackObserved,
    endProvenanceSeekSettled,
    endProvenanceSeekStarted,
    initialEndProvenance,
    spansFromTimeRanges,
    totalSpanCs,
    unionWatchSpans,
    watchEvidenceSupport,
    watchSourceKey,
    watchWindowWithOrigin,
    type EndProvenanceState,
    type WatchSceneSignal,
  } from '@/lib/video/watchCoverage';
  import { recallConsent, rememberConsent } from '@/lib/video/consentMemory';
  import {
    regionDeselectController,
    regionSeekRequest,
    videoStageSeekable,
  } from '@/lib/video/regionEditing';
  import { get } from 'svelte/store';
  import { contextMenuKey, openRegionActionMenu } from '@/lib/spatial/regionActions';
  import {
    MAX_SPATIAL_POLYGON_POINTS,
    appendPolygonPoint,
    createPolygonGeometry,
    spatialGeometryBounds,
    spatialPolygonClipPath,
    spatialPolygonPointsAttribute,
  } from '@/lib/spatial/spatialGeometry';
  import { mediaUrlRequiresConsent, type ResolvedVideoSrc } from '@/lib/video/videoSource';
  import { settings, updateSetting } from '@/stores/settingsStore';
  import { putAsset, storageEstimate } from '@/lib/assets/assetStore';
  import { DEFAULT_VIDEO_MAX_BYTES } from '@/lib/assets/assetRef';
  import {
    computeVideoAuthoringStageSize,
    DEFAULT_VIDEO_ASPECT_RATIO,
    type VideoAuthoringStageMode,
  } from '@/lib/video/authoringLayout';
  import { observeConvergentChromeHeight } from '@/lib/authoringStage';
  import SpatialVertexHandles from './SpatialVertexHandles.svelte';

  interface Hotspot {
    output: Output;
    gate: GateResult;
    region: VideoRegion;
  }

  let {
    mode,
    config,
    scenarioId = null,
    playbackKey = '',
    resolved = null,
    resolving = false,
    hotspots = [],
    authoringViewportWidth = 0,
    authoringViewportHeight = 0,
    selectedId = null,
    interactionLocked = false,
    advanceVia,
    onCreateRegion,
    onUpdateRegion,
    onSelectRegion,
    onEditDetails,
    onSetSrc,
    onAssetStored,
    onSetStartAt,
    onSetEndAt,
    onPlayableChange,
    onWatchProgress,
  }: {
    mode: 'play' | 'edit' | 'view';
    config: VideoSceneConfig | null;
    /** The playing scenario's id — the scope key for remembered video consent
     *  (per scenario + source host, this session). Null → consent is never
     *  remembered (the gate shows every time), the pre-memory behaviour. */
    scenarioId?: string | null;
    /** Stable Scene identity. Combined with src so region/config edits never reset
     * playback, while same-source Scene switches still re-arm start-at. */
    playbackKey?: string;
    /** Playback resolution of config.src, owned by the parent. null = resolving
     *  or a missing local asset (config present but nothing playable here). */
    resolved?: ResolvedVideoSrc | null;
    /** true while the parent is still resolving config.src (distinguish from a
     *  settled "unplayable/missing" so we don't flash the missing placeholder). */
    resolving?: boolean;
    hotspots?: Hotspot[];
    /** edit: measured Player-preview content width and scrollport height. These are
     *  authoring-only inputs; play/view retain their existing full-width render. */
    authoringViewportWidth?: number;
    authoringViewportHeight?: number;
    /** edit: the region the author is editing — SHARED with the Regions lens (the
     *  management surface). The stage highlights it + the timeline; a stage/timeline
     *  click reports a new selection via onSelectRegion. Null = nothing selected. */
    selectedId?: string | null;
    /** Explicit participant lock for playback, provider controls, and hotspots. */
    interactionLocked?: boolean;
    advanceVia?: (output: Output) => void;
    /** edit: a region was drawn — create its `area` output. */
    onCreateRegion?: (region: VideoRegion) => void;
    /** edit: a timeline drag settled — persist the region's new window. Called
     *  ONCE on pointerup (drag mutates a local visual copy; the store write is
     *  throttled to release so the player never remounts mid-drag). */
    onUpdateRegion?: (outputId: string, region: VideoRegion) => void;
    /** edit: the author selected/deselected a region on the stage or timeline. */
    onSelectRegion?: (outputId: string | null) => void;
    /** edit: the stage's "edit details →" chip — ask the host to open the Regions
     *  lens (its window/pause/start-at editor). Cross-tree, so the host wires it. */
    onEditDetails?: () => void;
    /** edit: the author set/changed the video source (URL or uploaded asset ref;
     *  validated upstream through coerceVideoSrc). */
    onSetSrc?: (raw: string) => void;
    /** edit: uploaded bytes were stored. Lets a missing content-addressed source
     * retry resolution even when the canonical asset ref itself is unchanged. */
    onAssetStored?: () => void;
    /** edit: the timeline start-at MARKER settled — persist the Scene's start-at
     *  (seconds, or null to clear). Called ONCE on pointerup (the marker drags a
     *  local visual copy; no store write per pointermove — the same throttle the
     *  region-window drag uses). Wired to the shared setStartAt write path. */
    onSetStartAt?: (seconds: number | null) => void;
    /** edit: the timeline END-AT marker settled — persist the Scene's trim end
     *  (seconds, or null to clear = play to the end of the file). Same
     *  once-on-pointerup contract as onSetStartAt; wired to setEndAt. */
    onSetEndAt?: (seconds: number | null) => void;
    /** YouTube surface only: fires `false` when the embed can't load (script
     *  blocked/offline/player error) and `true` once it's ready. The parent uses
     *  it to flip `hasPlayableVideo`, so regions degrade to ordinary buttons via
     *  regionRendersAsHotspot when the embed is dead. Never called for a `<video>`
     *  source — the file path stays byte-identical. */
    onPlayableChange?: (playable: boolean) => void;
    /** play: report whole-video playback evidence for this Scene's watch gate.
     *  Only ever carries ranges the PROVIDER itself reported as played — see
     *  src/lib/video/watchCoverage.ts. Never called in edit/view. */
    onWatchProgress?: (update: WatchSceneSignal) => void;
  } = $props();

  let videoEl = $state<HTMLVideoElement | null>(null);
  let stageEl = $state<HTMLElement | null>(null);
  let authoringSurfaceEl = $state<HTMLElement | null>(null);
  let currentTime = $state(0);
  // Player-reported length (seconds), 0 until metadata loads. Drives the timeline
  // scale; until known, the track falls back to the furthest region + a tail.
  let duration = $state(0);
  let consented = $state(false);
  let playerLayerMode = $state<'choices' | 'controls'>('choices');
  let srcDraft = $state('');
  // Browse preserves provider playback controls. Each spatial tool deliberately
  // arms the overlay; successful creation returns to Browse so playback is usable.
  let stageTool = $state<'browse' | 'rectangle' | 'polygon' | 'lasso'>('browse');
  let polygonPoints = $state<SpatialPointV1[]>([]);
  let polygonMessage = $state('');
  let drawOverlayEl = $state<HTMLElement | null>(null);
  // edit: show/hide ALL region visuals (outlines + corner tags) on the stage — an
  // eye toggle for clean WATCHING while authoring. Component-local, resets to shown
  // per mount (no settings plumbing). Hiding never affects logic/routing — regions
  // still exist, still selectable via the timeline + Regions lens; only the stage
  // paint is suppressed. Play/view never read this.
  let regionsVisible = $state(true);
  // Video-specific authoring geometry. Fit is deliberately local and safe-by-default;
  // Expand is an explicit escape hatch and never writes global panel settings.
  let authoringSizeMode = $state<VideoAuthoringStageMode>('fit');
  let authoringChromeEl = $state<HTMLElement | null>(null);
  let authoringChromeHeight = $state(64);
  let mediaAspectRatio = $state(DEFAULT_VIDEO_ASPECT_RATIO);
  const MIN_POLYGON_AUTHORING_STAGE_WIDTH = 368;
  const authoringStageSize = $derived(
    computeVideoAuthoringStageSize({
      contentWidth: authoringViewportWidth,
      viewportHeight: authoringViewportHeight,
      chromeHeight: Math.max(72, authoringChromeHeight + 8),
      aspectRatio: mediaAspectRatio,
      mode: authoringSizeMode,
    })
  );
  // The Preview zoom toolbar legitimately reduces the rail's vertical fitting
  // budget. Once timeline chrome appears, a fitted Video stage can otherwise
  // become narrower than its three 44px polygon draft actions: the wrapped strip
  // covers almost the whole canvas and intercepts subsequent points. Polygon
  // authoring therefore keeps a small usable canvas and lets the owning Preview
  // scrollport contain the extra height/width instead of sacrificing interaction.
  const interactiveAuthoringStageSize = $derived.by(() => {
    if (
      mode !== 'edit' ||
      stageTool !== 'polygon' ||
      authoringStageSize.width <= 0 ||
      authoringStageSize.width >= MIN_POLYGON_AUTHORING_STAGE_WIDTH
    ) {
      return authoringStageSize;
    }
    const width = MIN_POLYGON_AUTHORING_STAGE_WIDTH;
    return { width, height: width / mediaAspectRatio };
  });
  // Expanding only means something when the fitted stage is actually
  // constrained (a narrow rail, or the 960px fit cap). On the centre stage the
  // fit already uses the available width, so the toggle would be inert.
  const expandedStageSize = $derived(
    computeVideoAuthoringStageSize({
      contentWidth: authoringViewportWidth,
      viewportHeight: authoringViewportHeight,
      chromeHeight: Math.max(72, authoringChromeHeight + 8),
      aspectRatio: mediaAspectRatio,
      mode: 'expanded',
    })
  );
  const fittedStageSize = $derived(
    computeVideoAuthoringStageSize({
      contentWidth: authoringViewportWidth,
      viewportHeight: authoringViewportHeight,
      chromeHeight: Math.max(72, authoringChromeHeight + 8),
      aspectRatio: mediaAspectRatio,
      mode: 'fit',
    })
  );
  const canExpandStage = $derived(expandedStageSize.width > fittedStageSize.width + 1);

  const authoringWidthStyle = $derived(
    mode === 'edit' && interactiveAuthoringStageSize.width > 0
      ? `width:${interactiveAuthoringStageSize.width}px`
      : undefined
  );
  const authoringStageStyle = $derived(
    mode === 'edit' && interactiveAuthoringStageSize.height > 0
      ? `height:${interactiveAuthoringStageSize.height}px`
      : undefined
  );
  const authoringBoxStyle = $derived(
    authoringWidthStyle && authoringStageStyle
      ? `${authoringWidthStyle};${authoringStageStyle}`
      : undefined
  );
  const authoringChromeStructure = $derived(
    JSON.stringify([
      authoringViewportWidth,
      authoringSizeMode,
      hotspots.map((h) => [h.output.id, h.region.start, h.region.end]),
    ])
  );

  $effect(() => {
    authoringChromeStructure;
    if (mode !== 'edit' || !authoringChromeEl) return;
    // Restart convergence after a width or timeline-structure change so a
    // previously wrapped toolbar can release an obsolete high-water reserve.
    authoringChromeHeight = 64;
    return observeConvergentChromeHeight(authoringChromeEl, (height) => {
      authoringChromeHeight = height;
    });
  });

  // ── edit: local upload (video-upload v2) ──────────────────────────────────
  // The store is the trust sink: putAsset enforces the MIME allowlist + size cap
  // and returns { error } (never throws), which we surface inline. On success we
  // hand the canonical `asset:` ref back through onSetSrc → the same coerce/persist
  // path a pasted URL takes.
  let uploadError = $state<string | null>(null);
  let uploading = $state(false);
  let estimate = $state<{ usage: number; quota: number } | null>(null);

  $effect(() => {
    if (mode !== 'edit') return;
    let alive = true;
    storageEstimate().then((e) => {
      if (alive) estimate = e;
    });
    return () => {
      alive = false;
    };
  });

  function fmtBytes(n: number): string {
    if (!Number.isFinite(n) || n <= 0) return '0 MB';
    const gb = n / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(1)} GB`;
    return `${Math.max(1, Math.round(n / (1024 * 1024)))} MB`;
  }

  async function handleUpload(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    uploadError = null;
    uploading = true;
    const res = await putAsset(file, { allow: ['video/'], maxBytes: DEFAULT_VIDEO_MAX_BYTES });
    uploading = false;
    input.value = ''; // allow re-selecting the same file after an error
    if ('error' in res) {
      uploadError = res.error;
      return;
    }
    storageEstimate().then((s) => (estimate = s));
    onAssetStored?.();
    onSetSrc?.(res.ref);
  }

  // Posters are fetch-capable too. Until posters gain their own host-consent UI,
  // only attach verified same-origin URLs; a remote poster is safely omitted.
  const safePoster = $derived(
    config?.poster && !mediaUrlRequiresConsent(config.poster) ? config.poster : undefined
  );

  const host = $derived.by(() => {
    if (resolved?.kind === 'youtube') return 'YouTube';
    if (!config) return '';
    try {
      return new URL(config.src, 'https://local/').host || 'this site';
    } catch {
      return 'this source';
    }
  });

  const needsConsent = $derived(!!resolved && resolved.requiresConsent);
  const autoLoadPreference = $derived($settings.autoLoadRemoteVideos);
  const needsPreference = $derived(needsConsent && autoLoadPreference === null);
  const needsManualConsent = $derived(needsConsent && autoLoadPreference === false && !consented);

  // A component can survive Scene/source changes. Recompute the local grant from
  // the exact new (scenario, host) key so consent for one provider never leaks to
  // another. Persistent auto-load is a separate explicit user preference.
  $effect(() => {
    needsConsent;
    scenarioId;
    host;
    autoLoadPreference;
    consented =
      !needsConsent ||
      autoLoadPreference === true ||
      (!!scenarioId && recallConsent(scenarioId, host));
  });

  // Unified pause across both surfaces (pause-on-draw + pause-regions). Resume is
  // always the viewer's choice — we never auto-play.
  function pausePlayback() {
    if (isYouTube) ytPlayer?.pauseVideo();
    else videoEl?.pause();
  }
  async function selectStageTool(tool: 'browse' | 'rectangle' | 'polygon' | 'lasso') {
    if (tool === stageTool) return;
    draw = null;
    polygonPoints = [];
    polygonMessage = '';
    stageTool = tool;
    if (tool === 'browse') return;
    pausePlayback();
    await tick();
    authoringSurfaceEl?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
    drawOverlayEl?.focus({ preventScroll: true });
  }
  function playPlayback() {
    if (isYouTube) ytPlayer?.playVideo();
    else void videoEl?.play().catch(() => {});
  }
  function togglePlayback() {
    if (interactionLocked) return;
    if (playing) pausePlayback();
    else playPlayback();
  }

  $effect(() => {
    if (mode !== 'play' || !interactionLocked) return;
    playerLayerMode = 'choices';
    pausePlayback();
  });

  function blocksPlaybackShortcut(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return !!target.closest(
      'input, textarea, select, button, a[href], [contenteditable="true"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"], [role="slider"]'
    );
  }

  // Provider-agnostic seek (region-bar activation + start-at). Clamp to ≥0 and,
  // when known, to the duration. Update `currentTime` optimistically so the
  // playhead + live-region view respond instantly; the provider frame clock then
  // reconciles. No auto-play — seeking a paused video leaves it paused.
  function seek(t: number) {
    const clamped = Math.max(0, duration > 0 ? Math.min(t, duration) : t);
    if (isYouTube) ytPlayer?.seekTo(clamped, true);
    else if (videoEl) {
      try {
        videoEl.currentTime = clamped;
      } catch {
        // Metadata is not ready yet; loadedmetadata applies start-at again.
      }
    }
    currentTime = clamped;
  }

  // start-at (sprint 2): on first ready, seek to config.startAt so a later Scene
  // can resume mid-video. Provider-agnostic — HTML5 does it in onloadedmetadata
  // (below); YouTube in onReady (seekTo). Applied ONCE per source (re-armed when
  // the src changes) so scrubbing back never re-jumps the author/viewer.
  let startAtApplied = $state(false);
  // Has playback started for this source? Until the viewer uses the external
  // Choices-mode Play action, t=0 hotspots are painted but inert. This prevents an
  // immediate routing click before the video has begun and lets a 0s pause-region
  // arm on the first real frame. Re-armed on every source change.
  let hasStarted = $state(false);
  // Has the NATIVE element reported metadata (so `currentTime` writes actually
  // stick)? The YouTube side already has `ytReady`; this is its HTML5 twin, and the
  // two feed the one `canSeek` truth the Regions lens keys its jump action on.
  // Re-armed on every source/Scene change alongside the rest of the clock state.
  let mediaReady = $state(false);
  const playbackIdentity = $derived(JSON.stringify([playbackKey, config?.src ?? '']));
  $effect(() => {
    const identity = playbackIdentity;
    stopNativeClock();
    stopYouTubeClock();
    startAtApplied = false;
    hasStarted = false;
    mediaReady = false;
    currentTime = 0;
    duration = 0;
    playing = false;
    seeking = false;
    buffering = false;
    pausedFor = new Set();
    ytFailed = false;
    playerLayerMode = 'choices';
    authoringSizeMode = 'fit';
    mediaAspectRatio = DEFAULT_VIDEO_ASPECT_RATIO;
    resetWatchAccrual(identity);

    // A same-source Scene switch does not emit loadedmetadata again. Re-apply its
    // own start-at once the current setup flushes, while a genuine source change
    // still waits for the new provider's ready event.
    queueMicrotask(() => {
      if (identity !== playbackIdentity) return;
      if ((isYouTube && ytReady) || (!isYouTube && (videoEl?.readyState ?? 0) >= 1)) {
        applyStartAt(seek);
      }
    });
  });
  function applyStartAt(seekFn: (t: number) => void) {
    if (startAtApplied) return;
    startAtApplied = true;
    const s = config?.startAt;
    if (typeof s === 'number' && s > 0) seekFn(s);
  }

  // Provider playback state drives visual dimming only. Stage membership itself
  // is always strict playhead truth, including while paused or seeking.
  let playing = $state(false);
  // Transient playback states folded into "active" so a SCRUB doesn't flash every
  // region in (scrub-flash fix): HTML5 fires seeking/seeked around a scrub, YouTube
  // reports BUFFERING (state 3). Both keep the playing (live-only, dimmed) look.
  let seeking = $state(false);
  let buffering = $state(false);
  // The stage is always playhead-true: paused, playing, or scrubbing, it paints
  // only regions live at currentTime. `active` remains purely a visual dimming cue.
  const active = $derived(isPlaybackActive({ playing, seeking, buffering }));
  let temporalPreview = $state<{ id: string; region: VideoRegion } | null>(null);

  // Pause-on-window-open: fire once per region entry; re-arm when playback moves
  // back before the window (so scrubbing back replays the decision stop). Shared
  // by the native and YouTube frame clocks — the only difference is how each
  // provider reads time and which pause action it calls.
  let pausedFor = new Set<string>();
  // Scene-END stop (dd-2026-08-16): reaching the trim end HALTS playback — the
  // live choices stay on screen and the reader picks. No auto-advance; the Scene
  // does not route itself. Armed exactly like a pause region: fires once per
  // entry, re-arms when playback moves back before the end (so scrubbing back
  // replays the stop), and only in PLAY mode — an author scrubbing in edit keeps
  // free run of the file, with the hatched track showing what the reader misses.
  let stoppedAtEnd = false;
  function applyTime(t: number, pause: () => void) {
    currentTime = t;
    const sceneEnd = sceneWin.end;
    if (sceneEnd !== null) {
      if (t >= sceneEnd) {
        if (hasStarted && !stoppedAtEnd && mode === 'play') {
          stoppedAtEnd = true;
          observeWatchEnd();
          pause();
        }
      } else {
        stoppedAtEnd = false;
      }
    }
    for (const h of hotspots) {
      if (!h.region.pause) continue;
      if (isRegionLive(h.region, t)) {
        if (hasStarted && !pausedFor.has(h.output.id) && mode === 'play') {
          pausedFor.add(h.output.id);
          pause();
        }
      } else if (t < h.region.start) {
        pausedFor.delete(h.output.id);
      }
    }
  }
  function onTimeUpdate() {
    if (!videoEl) return;
    applyTime(videoEl.currentTime, () => videoEl?.pause());
    accrueWatch('progress');
  }

  // ── Watch coverage evidence (PLAY only) ───────────────────────────────────
  // The only source of credit is `HTMLMediaElement.played`: the user agent's
  // own record of which intervals of the timeline this element has actually
  // played. A seek does not fill the interval it skipped — it starts a NEW
  // range — so there is no step-size, wall-clock, or playback-rate heuristic
  // here, and none is needed. Reading `played` repeatedly is a safe set union.
  //
  // Two races disappear for free. The metadata race (loadedmetadata →
  // applyStartAt → onTimeUpdate) cannot credit the jump from 0 to start-at,
  // because jumping is not playing and `played` never reports it. And a stale
  // callback cannot credit a previous source, because the accrual is stamped
  // with the playback identity it belongs to and the player re-checks the
  // Scene and source key before storing anything.
  let watchSpans: number[] = [];
  let watchReachedEnd = false;
  let watchIdentity: string | null = null;
  function resetWatchAccrual(identity: string) {
    watchSpans = [];
    watchReachedEnd = false;
    watchIdentity = identity;
    endProvenance = initialEndProvenance();
  }

  const watchSupport = $derived(watchEvidenceSupport(resolved?.kind ?? null));

  function accrueWatch(reason: 'progress' | 'settled') {
    if (mode !== 'play' || !onWatchProgress || !config) return;
    if (watchIdentity !== playbackIdentity) return;
    // The window carries WHERE its end came from, so a completion earned on an
    // authored trim is never mistaken for one earned on the whole file.
    const watchWin = watchWindowWithOrigin(sceneWin.start, sceneWin.end, duration);
    let grew = false;
    // An embedded provider with no played-range contract accrues NOTHING. The
    // gate then resolves 'unsupported' upstream and fails closed, rather than
    // substituting a heuristic and calling it whole-video coverage.
    if (watchSupport === 'native' && videoEl) {
      const next = unionWatchSpans(watchSpans, spansFromTimeRanges(videoEl.played, watchWin));
      grew = next.length !== watchSpans.length || next.some((v, i) => v !== watchSpans[i]);
      watchSpans = next;
      // Played-range progression is what closes an outstanding seek settle. The
      // `seeked` handler's own pass is excluded: the range the learner just LEFT
      // closes there, and crediting that closure would clear the settle on every
      // scrub for free.
      if (!settlingSeek) {
        endProvenance = endProvenancePlaybackObserved(endProvenance, totalSpanCs(watchSpans), {
          seeking: videoEl.seeking,
        });
      }
    }
    if (reason === 'progress' && !grew) return;
    onWatchProgress({
      key: playbackKey,
      sourceKey: watchSourceKey(config.src),
      support: watchSupport,
      window: watchWin,
      spans: watchSpans,
      reachedEnd: watchReachedEnd,
      reason,
    });
  }

  // A seek that lands at or past the trim end crosses it exactly the way real
  // playback does, and `applyTime` cannot tell the two apart on its own. Neither
  // can the event stream: the DOM order for a seek-to-the-last-frame while
  // playing is `seeking -> seeked -> ended`, the same order a genuine finish
  // produces. What separates them is whether the element's own `played` set grew
  // between the seek settling and the end, so that — not a flag cleared on
  // `play` or on any timeupdate — is what reopens end observation. See
  // `lib/video/watchCoverage.ts` for the state machine and its tests.
  let endProvenance: EndProvenanceState = initialEndProvenance();
  /** True only inside the `seeked` handler's own accrual pass. */
  let settlingSeek = false;

  /** A legitimate end-of-window observation: the provider ended, or the Scene's
   *  own trim-end stop fired during real playback — never a seek landing there. */
  function observeWatchEnd() {
    if (mode !== 'play' || !hasStarted) return;
    if (!endObservationAllowed(endProvenance, { seeking: videoEl?.seeking ?? false })) return;
    watchReachedEnd = true;
  }

  let nativeFrameId: number | null = null;
  let nativeFrameKind: 'video' | 'animation' | null = null;
  function stopNativeClock() {
    if (nativeFrameId === null) return;
    if (nativeFrameKind === 'video' && videoEl?.cancelVideoFrameCallback)
      videoEl.cancelVideoFrameCallback(nativeFrameId);
    else if (nativeFrameKind === 'animation') cancelAnimationFrame(nativeFrameId);
    nativeFrameId = null;
    nativeFrameKind = null;
  }
  function scheduleNativeClock() {
    stopNativeClock();
    if (!videoEl || !playing) return;
    if (videoEl.requestVideoFrameCallback) {
      nativeFrameKind = 'video';
      nativeFrameId = videoEl.requestVideoFrameCallback((_now, metadata) => {
        nativeFrameId = null;
        nativeFrameKind = null;
        if (Number.isFinite(metadata.mediaTime))
          applyTime(metadata.mediaTime, () => videoEl?.pause());
        scheduleNativeClock();
      });
      return;
    }
    nativeFrameKind = 'animation';
    nativeFrameId = requestAnimationFrame(() => {
      nativeFrameId = null;
      nativeFrameKind = null;
      onTimeUpdate();
      scheduleNativeClock();
    });
  }

  // ── YouTube surface (video-sources v2.5) ──────────────────────────────────
  // The IFrame-API player replaces a child mount element with an <iframe>. A
  // requestAnimationFrame clock runs only while playing/buffering and feeds the
  // same `currentTime` the overlay reads. The clock, player, and mount are all
  // torn down on unmount or src/consent change.
  const isYouTube = $derived(resolved?.kind === 'youtube');
  let ytContainer = $state<HTMLElement | null>(null);
  let ytPlayer: YTPlayer | null = null;
  let ytFrame: number | null = null;
  let ytReady = $state(false);
  let ytFailed = $state(false);

  function stopYouTubeClock() {
    if (ytFrame !== null) cancelAnimationFrame(ytFrame);
    ytFrame = null;
  }
  function syncYouTubeClock() {
    const t = ytPlayer?.getCurrentTime?.();
    if (typeof t === 'number' && Number.isFinite(t)) applyTime(t, () => ytPlayer?.pauseVideo());
    const d = ytPlayer?.getDuration?.();
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) duration = d;
  }
  function startYouTubeClock() {
    stopYouTubeClock();
    const frame = () => {
      syncYouTubeClock();
      if (playing || buffering) ytFrame = requestAnimationFrame(frame);
      else ytFrame = null;
    };
    ytFrame = requestAnimationFrame(frame);
  }

  $effect(() => {
    playbackIdentity;
    // Only after consent (needsConsent + consented) — no script/iframe before the
    // gate. Re-runs when the Scene/source identity or the mount changes.
    if (!isYouTube || !consented || !ytContainer) return;
    const videoId = resolved?.videoId;
    if (!videoId) return;
    const container = ytContainer;
    let alive = true;
    ytReady = false;
    ytFailed = false;
    pausedFor = new Set();

    const fail = () => {
      if (!alive) return;
      ytFailed = true;
      onPlayableChange?.(false);
    };

    // YT.Player REPLACES the element it's given; hand it a fresh child so our
    // Svelte-bound container survives teardown/re-create intact.
    const mount = document.createElement('div');
    mount.className = 'h-full w-full';
    container.appendChild(mount);

    loadYouTubeApi()
      .then(() => {
        if (!alive || !window.YT?.Player) return;
        ytPlayer = new window.YT.Player(mount, {
          host: 'https://www.youtube-nocookie.com',
          videoId,
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onReady: () => {
              if (!alive) return;
              ytReady = true;
              onPlayableChange?.(true);
              applyStartAt(seek);
              syncYouTubeClock();
            },
            onStateChange: (event) => {
              if (!alive) return;
              const state = event.data;
              playing = state === 1;
              buffering = state === 3;
              if (playing) hasStarted = true;
              syncYouTubeClock();
              if (playing || buffering) startYouTubeClock();
              else stopYouTubeClock();
            },
            onError: fail,
          },
        });
      })
      .catch(fail);

    return () => {
      alive = false;
      stopYouTubeClock();
      try {
        ytPlayer?.destroy();
      } catch {
        /* the iframe may already be gone; nothing to clean */
      }
      ytPlayer = null;
      ytReady = false;
      playing = false;
      buffering = false;
      container.replaceChildren();
    };
  });

  // Choices mode owns playback input while the provider surface is inert. Space
  // is a page-level convenience only when focus is not already inside a control
  // or editor; native button/input keyboard behavior always wins.
  $effect(() => {
    if (mode !== 'play' || interactionLocked || playerLayerMode !== 'choices' || ytFailed) return;
    const onKeydown = (event: KeyboardEvent) => {
      if (
        (event.code !== 'Space' && event.key !== ' ') ||
        event.repeat ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        blocksPlaybackShortcut(event.target) ||
        (isYouTube && !ytReady)
      )
        return;
      event.preventDefault();
      togglePlayback();
    };
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  });

  const liveHotspots = $derived(
    hotspots.filter((h) => isRegionLive(h.region, currentTime) && h.gate.visible)
  );

  // PLAY-mode hotspots become interactive only after playback first starts.
  // Before that they paint but remain inert, so the external Choices-mode Play
  // action begins the video without accidentally traversing a t=0 region.
  const hotspotsLive = $derived(hotspotsInteractive(mode, hasStarted));

  // ── PLAY reveal (video regions round 3) ────────────────────────────────────
  // reveal is PRESENTATION, ORTHOGONAL to the GATE: a GATE-hidden output never
  // reaches here at all (liveHotspots filters on `h.gate.visible` — logic). reveal
  // only changes how a PRESENT, live hotspot PAINTS: 'always' shows it; 'hover'
  // reveals it while the pointer is over the hit-area OR it has keyboard focus (a
  // find-it interaction, still a11y-reachable); 'hidden' never paints it but keeps
  // it clickable + focusable (a discovery hotspot; its aria-label stays). Hover +
  // focus are tracked by output id (play mode only — edit always shows everything).
  let hoverId = $state<string | null>(null);
  let focusId = $state<string | null>(null);
  function paintShown(h: Hotspot): boolean {
    const reveal = h.region.reveal ?? 'always';
    if (reveal === 'always') return true;
    if (reveal === 'hidden') return false;
    return hoverId === h.output.id || focusId === h.output.id; // 'hover'
  }
  const labelShown = (h: Hotspot): boolean => h.region.showLabel ?? true;
  const isPolygon = (r: VideoRegion): boolean => r.geometry.kind === 'polygon';

  function regionBounds(region: VideoRegion) {
    return spatialGeometryBounds(region.geometry);
  }

  function regionHitStyle(region: VideoRegion): string {
    const frame = boxStyle(region.geometry);
    return region.geometry.kind === 'polygon'
      ? `${frame}; clip-path:${spatialPolygonClipPath(region.geometry)}`
      : frame;
  }

  // A timeline drag paints a local temporal draft before the store write lands.
  // Feed that SAME draft into stage liveness so the bar and overlay never disagree
  // mid-gesture (the reported "bar moved but region still thinks it's at 0" bug).
  const editHotspots = $derived(
    temporalPreview
      ? hotspots.map((h) =>
          h.output.id === temporalPreview?.id ? { ...h, region: temporalPreview.region } : h
        )
      : hotspots
  );
  const editRegions = $derived(editHotspots.filter((h) => isRegionLive(h.region, currentTime)));

  // ── timeline / region browser (video-polish sprint 2) ──────────────────────
  // A duration-scaled track under the stage: each region a colored bar over its
  // live window (open windows run to the end), overlaps stacked onto rows. Until
  // the player reports its length, scale to the furthest region + a tail so bars
  // stay visible. Click a bar → select; click the empty track → seek.
  const trackDuration = $derived(
    duration > 0 ? duration : fallbackDuration(hotspots.map((h) => ({ region: h.region })))
  );
  // The Scene's trim window — the ONE derivation the stage, the track, the
  // runtime stop and the dead-end check all read, so they can never disagree.
  // A dragged END paints from the local draft; only pointerup persists.
  const sceneWin = $derived(
    sceneWindow(
      endAtDraft === null ? config : { ...(config as VideoSceneConfig), endAt: endAtDraft },
      trackDuration
    )
  );
  const timeline = $derived(
    layoutTimeline(
      hotspots.map((h) => ({ id: h.output.id, region: h.region })),
      trackDuration,
      // An open window (`end: null`) means "the rest of this Scene", which once a
      // Scene can be trimmed is the trim end — not the end of the file.
      sceneWin.end
    )
    // Rows are a pure function of the region windows — selecting or dragging a bar
    // NEVER reorders them (the dragged bar floats visually via z-index instead, so
    // grabbing a bar to edit it can't make it jump to a new row). See layoutTimeline.
  );
  const timePct = (t: number): number =>
    trackDuration > 0 ? Math.min(100, Math.max(0, (t / trackDuration) * 100)) : 0;

  // Where playback actually halts and the reader is asked: one mark per region
  // carrying `pause here`, deduped by time so several choices sharing a moment
  // draw ONE stop rather than a stack of identical marks. Only marks inside the
  // trim window — a stop the Scene never reaches is not a stop.
  const stopMarks = $derived.by(() => {
    const seen = new Map<number, { id: string; at: number }>();
    for (const h of hotspots) {
      if (!h.region.pause) continue;
      const at = h.region.start;
      if (at < sceneWin.start || (sceneWin.end !== null && at > sceneWin.end)) continue;
      if (!seen.has(at)) seen.set(at, { id: `stop-${at}`, at });
    }
    return [...seen.values()].sort((a, b) => a.at - b.at);
  });

  // Reaching the Scene end stops playback — so a Scene whose window runs out with
  // NOTHING live leaves the reader stuck. Surfaced in authoring only; the runtime
  // still just stops (we never invent a route the author didn't author).
  const deadEnd = $derived(
    mode === 'edit' &&
      sceneWin.end !== null &&
      hotspots.length > 0 &&
      !hasWayOnward(
        hotspots.map((h) => h.region),
        sceneWin
      )
  );
  // Choices whose window falls wholly outside the trim — unreachable, so the
  // track strikes them through rather than silently squashing them to a sliver.
  const strandedIds = $derived(
    new Set(
      strandedByTrim(
        hotspots.map((h) => ({ id: h.output.id, region: h.region })),
        sceneWin
      )
    )
  );

  // ── timeline DRAG (sprint 3): the SELECTED bar grows to a fat, thumb-grabbable
  // state; drag its BODY to move the whole window, or an EDGE to adjust in/out.
  // The math lives in videoScene.ts (tested, always clamps valid); this is the
  // thin view. A drag mutates a LOCAL copy (drag.region) and paints from it; the
  // store write goes through onUpdateRegion ONCE on pointerup — no write per
  // pointermove (the player-remount lesson). `origin` is the pointerdown snapshot
  // so edge math never compounds. Any bar is selectable; only the selected one is
  // draggable, so its wrapper identity is stable across the drag (no dropped
  // capture). Touch: the grow state + touch-action:none make edges thumb-usable.
  let trackEl = $state<HTMLElement | null>(null);
  let drag = $state<{
    id: string;
    kind: 'move' | 'start' | 'end';
    origin: VideoRegion;
    region: VideoRegion;
    startX: number;
    readoutX: number;
    readoutY: number;
  } | null>(null);
  // Did the pointer actually MOVE during this drag (beyond a few px)? A real drag
  // suppresses the trailing click so releasing a bar never fires the track's
  // click-to-seek / select. A plain click (no movement) keeps that behaviour.
  let dragMoved = false;
  let suppressTrackClick = false;
  const DRAG_SLOP = 3; // px — beyond this the interaction counts as a drag, not a click

  // Window-level drag listeners (the classic drag pattern). We do NOT capture the
  // pointer on the grabbed bar/edge: that element is re-rendered mid-gesture (the
  // fat/selected state, the timeline recompute) and a destroyed captured element
  // NEVER receives its pointerup — the drag then sticks to the pointer until the
  // cursor re-enters and snaps the edge (the owner's stuck-END-edge repro). Binding
  // to `window` instead means no DOM churn can orphan the gesture: pointerup ALWAYS
  // lands and always ends the drag, wherever it's released.
  function attachDragListeners() {
    window.addEventListener('pointermove', dragPointerMove);
    window.addEventListener('pointerup', dragPointerUp);
    window.addEventListener('pointercancel', dragCancel);
  }
  function detachDragListeners() {
    window.removeEventListener('pointermove', dragPointerMove);
    window.removeEventListener('pointerup', dragPointerUp);
    window.removeEventListener('pointercancel', dragCancel);
  }
  // Safety net: if the component unmounts mid-drag (scene nav), tear the listeners
  // down so a dangling window handler can never fire against a dead component.
  $effect(() => detachDragListeners);

  // Deselect-on-outside (regions round 3): a click outside any region surface
  // (stage / timeline / Regions lens, all tagged [data-region-surface]) or Escape
  // clears the focused region. Edit-only; the controller self-manages its document
  // listeners (present only while a selection is live) and tears them down on
  // unmount via this effect's disposer.
  $effect(() => {
    if (mode !== 'edit') return;
    return regionDeselectController();
  });

  // ── "Go to region in video" (owner 2026-08-05) ─────────────────────────────
  // The Regions lens lives in the rail, this stage lives in the preview, so the
  // request arrives through the shared `regionSeekRequest` store (the same
  // decoupled-store pattern `selectedRegionId` uses) and is answered by the ONE
  // existing provider-agnostic `seek()` — exactly what a timeline-bar click calls.
  // Nothing here touches play/pause: a seek leaves a paused video paused and a
  // playing video playing (no autoplay surprise).
  //
  // Can we actually reach the provider right now? YouTube: the IFrame player has
  // reported ready and hasn't failed. Native: metadata has loaded, so a
  // `currentTime` write sticks. Before consent neither surface is mounted, so both
  // stay false — the lens then disables its action instead of lying.
  const canSeek = $derived(isYouTube ? ytReady && !ytFailed : mediaReady);
  $effect(() => {
    if (mode !== 'edit') return;
    videoStageSeekable.set(canSeek);
    return () => videoStageSeekable.set(false);
  });

  // Consume each request EXACTLY once. Seeded from the store at init so a request
  // left over from a previous stage (or another Scene) can never replay on mount,
  // and marked consumed even when we decline — a jump the author asked for while
  // the provider was cold must not fire later out of nowhere.
  let lastSeekNonce = get(regionSeekRequest)?.nonce ?? -1;
  $effect(() => {
    const request = $regionSeekRequest;
    if (mode !== 'edit' || !request || request.nonce === lastSeekNonce) return;
    lastSeekNonce = request.nonce;
    // Only regions on THIS Scene's stage, and only when the provider can take it.
    const target = hotspots.find((h) => h.output.id === request.id);
    if (!target || !canSeek) return;
    seek(target.region.start);
  });

  function dragPointerDown(
    e: PointerEvent,
    id: string,
    kind: 'move' | 'start' | 'end',
    region: VideoRegion
  ) {
    e.stopPropagation();
    e.preventDefault();
    dragMoved = false;
    drag = {
      id,
      kind,
      origin: region,
      region,
      startX: e.clientX,
      readoutX: e.clientX,
      readoutY: e.clientY,
    };
    temporalPreview = { id, region };
    attachDragListeners();
  }
  function dragPointerMove(e: PointerEvent) {
    if (!drag || !trackEl) return;
    if (!dragMoved && Math.abs(e.clientX - drag.startX) > DRAG_SLOP) dragMoved = true;
    const r = trackEl.getBoundingClientRect();
    let region = drag.origin;
    if (drag.kind === 'move') {
      const delta = r.width > 0 ? ((e.clientX - drag.startX) / r.width) * trackDuration : 0;
      region = moveWindow(drag.origin, delta, trackDuration);
    } else {
      const t = xToSeconds(e.clientX, r.left, r.width, trackDuration);
      region =
        drag.kind === 'start'
          ? resizeStart(drag.origin, t, trackDuration)
          : resizeEnd(drag.origin, t, trackDuration);
    }
    drag = { ...drag, region, readoutX: e.clientX, readoutY: e.clientY };
    temporalPreview = { id: drag.id, region };
  }
  // The ONE commit path for a region window edit (pointer release or keyboard):
  // round to tenths, then persist ONLY a changed AND still-valid window.
  function commitRegionWindow(id: string, origin: VideoRegion, region: VideoRegion) {
    const settledRegion: VideoRegion = {
      ...region,
      start: roundVideoTime(region.start),
      end: region.end === null ? null : roundVideoTime(region.end),
    };
    if (
      (settledRegion.start !== origin.start || settledRegion.end !== origin.end) &&
      coerceRegion(settledRegion)
    )
      onUpdateRegion?.(id, settledRegion);
  }
  function dragPointerUp() {
    detachDragListeners(); // gesture over — always release the window listeners
    if (!drag) return;
    const { id, region, origin } = drag;
    // A real drag synthesizes a trailing click on release — swallow it so the
    // track's click-to-seek doesn't fire from letting go of a bar.
    if (dragMoved) {
      suppressTrackClick = true;
      setTimeout(() => (suppressTrackClick = false), 0);
    }
    // Persist ONLY a changed AND still-valid window. coerceRegion is the same
    // fail-closed gate the read path uses — if the drag produced anything invalid
    // (out-of-range px, lost geometry) we REVERT rather than persist a window that
    // regionsFor would drop (the "drag deleted my region" class). The pure helpers
    // already clamp, so this is belt-and-braces.
    //
    // try/FINALLY, not a bare sequence (owner, 2026-08-17: the drag readout pill
    // "gets stuck ... even after I let go", showing stale times). The listeners
    // are already detached by this point, so if the persist below throws — a host
    // handler, a store write, anything — the gesture state is never cleared and
    // NOTHING can clear it afterwards: the pill is pinned to the screen with the
    // window it froze at, and the next pointerdown is the only escape. Ending the
    // gesture must not depend on the write succeeding.
    try {
      commitRegionWindow(id, origin, region);
    } finally {
      drag = null;
      temporalPreview = null;
      dragMoved = false;
    }
  }
  // Genuine cancel (pointercancel — OS gesture) — end the drag WITHOUT persisting,
  // so it never sticks to the pointer. With window listeners there is no pointer
  // capture to lose, so there is no lostpointercapture path to guard: pointerup
  // ends a normal release, pointercancel ends an OS-interrupted one, and both
  // detach the listeners. dragPointerDown resets `drag` at the start of every
  // gesture, so nothing stale can carry over.
  function dragCancel() {
    detachDragListeners();
    if (!drag) return;
    drag = null;
    temporalPreview = null;
    dragMoved = false;
  }
  // One-decimal seconds for the live drag readout ("22.0s – 31.5s").
  const fmtSec = (t: number): string => `${t.toFixed(1)}s`;
  // Compact seconds for the start-at chip: whole numbers bare ("12s"), else 1dp.
  const fmtStartAt = (t: number): string => `${Number.isInteger(t) ? t : +t.toFixed(1)}s`;
  // The window a bar should DISPLAY: the live drag copy if this bar is dragging,
  // else its laid-out [start,end] (open windows already run to trackDuration).
  function dispBar(bar: { id: string; start: number; end: number }): {
    start: number;
    end: number;
  } {
    if (drag && drag.id === bar.id)
      return { start: drag.region.start, end: drag.region.end ?? trackDuration };
    return { start: bar.start, end: bar.end };
  }

  // ── timeline KEYBOARD (slider contract) ────────────────────────────────────
  // Right/Up increase and Left/Down decrease by 0.1s (Shift: 1s); Home/End jump
  // to the bounds. Each key is one committed edit through the same clamp +
  // commit path as a drag.
  const tenths = (t: number): number => Math.round(t * 10) / 10;
  // Latest start a region window can move to without its end leaving the file.
  function regionMoveMax(region: VideoRegion): number {
    return region.end === null
      ? trackDuration
      : Math.max(0, trackDuration - (region.end - region.start));
  }
  function regionBarKeydown(e: KeyboardEvent, id: string, region: VideoRegion) {
    const intent = timelineKeyIntent(e.key, e.shiftKey);
    if (!intent) return;
    e.preventDefault();
    const delta =
      intent.kind === 'step'
        ? intent.delta
        : intent.to === 'min'
          ? -region.start
          : regionMoveMax(region) - region.start;
    commitRegionWindow(id, region, moveWindow(region, delta, trackDuration));
  }
  function startAtKeydown(e: KeyboardEvent) {
    const intent = timelineKeyIntent(e.key, e.shiftKey);
    if (!intent) return;
    e.preventDefault();
    const current = roundVideoTime(clampStartAt(config?.startAt ?? 0, trackDuration));
    const next =
      intent.kind === 'step' ? current + intent.delta : intent.to === 'min' ? 0 : trackDuration;
    const seconds = roundVideoTime(clampStartAt(next, trackDuration));
    if (seconds === current) return;
    onSetStartAt?.(seconds > 0 ? seconds : null);
  }
  function endAtKeydown(e: KeyboardEvent) {
    const intent = timelineKeyIntent(e.key, e.shiftKey);
    if (!intent) return;
    e.preventDefault();
    const startAt = config?.startAt ?? 0;
    const current = roundVideoTime(
      clampEndAt(config?.endAt ?? trackDuration, trackDuration, startAt)
    );
    const next =
      intent.kind === 'step' ? current + intent.delta : intent.to === 'min' ? 0 : trackDuration;
    const seconds = roundVideoTime(clampEndAt(next, trackDuration, startAt));
    if (seconds === current) return;
    // Same rule as the drag: an end on the very end of the file means "no trim".
    onSetEndAt?.(trackDuration > 0 && seconds >= trackDuration ? null : seconds);
  }

  // The stage tool set, in the order an author works: find the moment, then draw.
  const STAGE_TOOLS = [
    { tool: 'browse', label: 'Browse', title: 'Play and scrub the video to find a moment' },
    { tool: 'rectangle', label: 'Rectangle', title: 'Drag or touch-drag a rectangular region' },
    { tool: 'polygon', label: 'Polygon', title: 'Click or tap points to build a polygon' },
    { tool: 'lasso', label: 'Lasso', title: 'Draw a freeform outline that closes on release' },
  ] as const;

  // ── TRIM PREVIEW SEEK (owner, 2026-08-17) ───────────────────────────────────
  // Dragging a trim handle scrubs the video to the dragged time, so the author
  // tunes against the actual frame instead of guessing at a number. Transient
  // only — it seeks the provider and never writes; the store still sees exactly
  // one write, on release.
  //
  // Coalesced to one seek per animation frame. A pointermove can fire many times
  // per frame, and YouTube's seekTo is expensive enough that per-move seeking
  // makes the drag stutter on the provider that needs the preview most.
  let trimSeekFrame: number | null = null;
  let trimSeekTarget = 0;
  function previewSeek(t: number) {
    trimSeekTarget = t;
    if (trimSeekFrame !== null) return;
    trimSeekFrame = requestAnimationFrame(() => {
      trimSeekFrame = null;
      seek(trimSeekTarget);
    });
  }
  function cancelPreviewSeek() {
    if (trimSeekFrame === null) return;
    cancelAnimationFrame(trimSeekFrame);
    trimSeekFrame = null;
  }
  // A live readout following the pointer, reusing the region-drag pill so a trim
  // drag and a window drag read the same. `fixed` so the track's overflow-hidden
  // can never clip it.
  let trimReadout = $state<{ x: number; y: number; label: string } | null>(null);

  // ── start-at MARKER drag (video-stage sweep) ────────────────────────────────
  // A draggable flag on the timeline that sets node.data.video.startAt — the same
  // field the Regions lens edits, persisted through the SAME write path (onSetStartAt
  // → setStartAt). Like the bar drag: a LOCAL visual copy (startAtDraft) tracks the
  // pointer, the store write goes through ONCE on pointerup (no per-pointermove
  // write — the player-remount lesson), and it uses WINDOW listeners (never element
  // capture) so a re-render mid-drag can't orphan the gesture.
  let startAtDraft = $state<number | null>(null);
  const startAtDisplay = $derived(startAtDraft ?? config?.startAt ?? 0);
  const startAtPct = $derived(timePct(startAtDisplay));
  const startAtSet = $derived(
    typeof config?.startAt === 'number' && Number.isFinite(config.startAt) && config.startAt > 0
  );
  function startAtMove(e: PointerEvent) {
    if (startAtDraft === null || !trackEl) return;
    const r = trackEl.getBoundingClientRect();
    startAtDraft = xToSeconds(e.clientX, r.left, r.width, trackDuration);
    previewSeek(startAtDraft);
    trimReadout = { x: e.clientX, y: e.clientY, label: `starts ${fmtSec(startAtDraft)}` };
  }
  function startAtUp() {
    cancelPreviewSeek();
    trimReadout = null;
    window.removeEventListener('pointermove', startAtMove);
    window.removeEventListener('pointerup', startAtUp);
    window.removeEventListener('pointercancel', startAtCancel);
    if (startAtDraft === null) return;
    const seconds = roundVideoTime(clampStartAt(startAtDraft, trackDuration));
    // A settled marker persists once; ≤0 clears the field (setStartAt drops a no-op
    // startAt: 0). Suppress the trailing click so the track's click-to-seek doesn't
    // fire from releasing the flag.
    suppressTrackClick = true;
    setTimeout(() => (suppressTrackClick = false), 0);
    onSetStartAt?.(seconds > 0 ? seconds : null);
    startAtDraft = null;
  }
  function startAtCancel() {
    cancelPreviewSeek();
    trimReadout = null;
    window.removeEventListener('pointermove', startAtMove);
    window.removeEventListener('pointerup', startAtUp);
    window.removeEventListener('pointercancel', startAtCancel);
    startAtDraft = null; // OS-interrupted — drop without persisting
  }
  function startAtDown(e: PointerEvent) {
    e.stopPropagation();
    e.preventDefault();
    startAtDraft = clampStartAt(config?.startAt ?? 0, trackDuration);
    window.addEventListener('pointermove', startAtMove);
    window.addEventListener('pointerup', startAtUp);
    window.addEventListener('pointercancel', startAtCancel);
  }
  // Safety net: unmount mid start-at drag (scene nav) → tear the window listeners
  // down so a dangling handler can never fire against a dead component.
  $effect(() => startAtCancel);

  // ── end-at MARKER drag (dd-2026-08-16 — the other trim edge) ────────────────
  // The exact sibling of the start-at marker: a local draft tracks the pointer,
  // WINDOW listeners survive a mid-drag re-render, and the store write goes
  // through ONCE on pointerup via onSetEndAt → setEndAt. clampEndAt keeps the end
  // at least MIN_WINDOW past the start, so a drag can never collapse the Scene.
  // ── SCRUB grab zone (dd-2026-08-16) ────────────────────────────────────────
  // Transient only: this never writes to the scenario. It seeks the provider,
  // which is why it lives on its own strip instead of on the track where the
  // saved trim tabs and region bars are dragged.
  let scrubEl = $state<HTMLElement | null>(null);
  let scrubHoverAt = $state<number | null>(null);
  let scrubbing = $state(false);
  function scrubTimeAt(clientX: number): number | null {
    if (!scrubEl) return null;
    const r = scrubEl.getBoundingClientRect();
    return xToSeconds(clientX, r.left, r.width, trackDuration);
  }
  function scrubHover(e: PointerEvent) {
    if (scrubbing) return;
    scrubHoverAt = scrubTimeAt(e.clientX);
  }
  function scrubMove(e: PointerEvent) {
    const t = scrubTimeAt(e.clientX);
    if (t === null) return;
    scrubHoverAt = t;
    seek(t);
  }
  function scrubUp() {
    window.removeEventListener('pointermove', scrubMove);
    window.removeEventListener('pointerup', scrubUp);
    window.removeEventListener('pointercancel', scrubUp);
    scrubbing = false;
  }
  function scrubDown(e: PointerEvent) {
    e.preventDefault();
    scrubbing = true;
    scrubMove(e);
    window.addEventListener('pointermove', scrubMove);
    window.addEventListener('pointerup', scrubUp);
    window.addEventListener('pointercancel', scrubUp);
  }
  $effect(() => scrubUp);

  let endAtDraft = $state<number | null>(null);
  const endAtDisplay = $derived(endAtDraft ?? config?.endAt ?? trackDuration);
  const endAtPct = $derived(timePct(endAtDisplay));
  const endAtSet = $derived(
    typeof config?.endAt === 'number' && Number.isFinite(config.endAt) && config.endAt > 0
  );
  function endAtMove(e: PointerEvent) {
    if (endAtDraft === null || !trackEl) return;
    const r = trackEl.getBoundingClientRect();
    endAtDraft = clampEndAt(
      xToSeconds(e.clientX, r.left, r.width, trackDuration),
      trackDuration,
      config?.startAt ?? 0
    );
    previewSeek(endAtDraft);
    trimReadout = { x: e.clientX, y: e.clientY, label: `ends ${fmtSec(endAtDraft)}` };
  }
  function endAtUp() {
    cancelPreviewSeek();
    trimReadout = null;
    window.removeEventListener('pointermove', endAtMove);
    window.removeEventListener('pointerup', endAtUp);
    window.removeEventListener('pointercancel', endAtCancel);
    if (endAtDraft === null) return;
    const seconds = roundVideoTime(clampEndAt(endAtDraft, trackDuration, config?.startAt ?? 0));
    suppressTrackClick = true;
    setTimeout(() => (suppressTrackClick = false), 0);
    // Dragging the end onto the very end of the file means "no trim" — clear the
    // field rather than persisting an end that equals the duration, so a Scene
    // that was never trimmed and one trimmed back to full length stay identical.
    onSetEndAt?.(trackDuration > 0 && seconds >= trackDuration ? null : seconds);
    endAtDraft = null;
  }
  function endAtCancel() {
    cancelPreviewSeek();
    trimReadout = null;
    window.removeEventListener('pointermove', endAtMove);
    window.removeEventListener('pointerup', endAtUp);
    window.removeEventListener('pointercancel', endAtCancel);
    endAtDraft = null; // OS-interrupted — drop without persisting
  }
  function endAtDown(e: PointerEvent) {
    e.stopPropagation();
    e.preventDefault();
    endAtDraft = clampEndAt(config?.endAt ?? trackDuration, trackDuration, config?.startAt ?? 0);
    window.addEventListener('pointermove', endAtMove);
    window.addEventListener('pointerup', endAtUp);
    window.addEventListener('pointercancel', endAtCancel);
  }
  $effect(() => endAtCancel);

  // ── edit mode: drag-to-place (rect rubber-band OR freeform lasso) ───────────
  // ONE state object owns the whole draw gesture (see DrawGesture in videoScene.ts
  // for the full lifecycle). It is RESET wholesale at every drawStart, so a prior
  // gesture — even an interrupted one — can never leak into the next (the 4× -patched
  // "stale flag" class: a leftover lasso hijacking a rect, a nulled draft read after
  // consumption). The pure begin/extend/finish steps carry all the branching; this
  // component just holds the object and wires it to the pointer events.
  //
  // CANCEL vs COMPLETE: the confirmed browser order is pointerup → (implicit
  // release) → lostpointercapture, so on a NORMAL release drawEnd runs first and
  // consumes the gesture; a following lostpointercapture would be a no-op. The
  // damage the old code took was a lostpointercapture fired MID-gesture (the
  // captured overlay re-rendered) which nuked the in-flight gesture so the real
  // pointerup no-op'd. We therefore do NOT cancel on lostpointercapture — only a
  // real pointercancel (OS gesture) cancels; setPointerCapture + pointerup still
  // handle release-outside-the-stage. A fresh drawStart resets anything stuck.
  let draw = $state<DrawGesture | null>(null);
  const LASSO_LIVE_MIN = 0.0075; // normalized distance — drop near-duplicate live samples

  function normalizedPoint(e: PointerEvent): SpatialPointV1 {
    const r = stageEl!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  }

  function drawStart(e: PointerEvent) {
    if (
      mode !== 'edit' ||
      stageTool === 'browse' ||
      !stageEl ||
      e.button !== 0 ||
      (e.target as HTMLElement).closest('[data-region-id], [data-spatial-draft-control]')
    )
      return;
    e.preventDefault();
    pausePlayback();

    if (stageTool === 'polygon') {
      if (polygonPoints.length >= MAX_SPATIAL_POLYGON_POINTS) {
        polygonMessage = `Polygon limit reached: ${MAX_SPATIAL_POLYGON_POINTS} points.`;
        return;
      }
      polygonPoints = appendPolygonPoint(polygonPoints, normalizedPoint(e));
      polygonMessage = `${polygonPoints.length} ${polygonPoints.length === 1 ? 'point' : 'points'}.`;
      onSelectRegion?.(null);
      return;
    }

    draw = beginDraw(stageTool === 'rectangle' ? 'rect' : 'lasso', normalizedPoint(e));
    onSelectRegion?.(null);
    // Capture on the overlay so a rubber-band/lasso that leaves the stage still
    // routes here and pointerup ALWAYS ends it wherever released (no "kept dragging").
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* capture unsupported — pointerup/cancel still end the draw */
    }
  }

  function drawMove(e: PointerEvent) {
    if (!draw || !stageEl) return;
    draw = extendDraw(draw, normalizedPoint(e), LASSO_LIVE_MIN);
  }

  function drawEnd(e: PointerEvent) {
    // Consume the gesture BEFORE creating: a second pointerup in the same gesture
    // (pointer-capture replay, a duplicated/queued event) then sees null and
    // no-ops — one draw makes exactly one region (the double-create guard).
    const g = draw;
    draw = null;
    if (!g) return;
    const settled = extendDraw(g, normalizedPoint(e), 0);
    const region = finishDraw(settled, currentTime);
    if (region) {
      onCreateRegion?.(region);
      stageTool = 'browse';
    }
  }

  // Genuine cancel (OS gesture / pointercancel) — drop the gesture without creating,
  // so the draw never sticks to the pointer. NOT wired to lostpointercapture (see the
  // CANCEL vs COMPLETE note above — that fires on normal release too).
  function drawCancel() {
    draw = null;
  }

  function finishPointPolygon() {
    const geometry = createPolygonGeometry(polygonPoints, 0.02);
    if (!geometry) {
      polygonMessage =
        'Add at least three non-collinear points spanning 2% of the video before finishing.';
      return;
    }
    onCreateRegion?.({
      v: 1,
      geometry,
      start: createdRegionStartTime(currentTime),
      end: null,
      pause: false,
    });
    polygonPoints = [];
    polygonMessage = '';
    stageTool = 'browse';
  }

  function undoPointPolygon() {
    if (!polygonPoints.length) return;
    polygonPoints = polygonPoints.slice(0, -1);
    polygonMessage = polygonPoints.length
      ? `${polygonPoints.length} ${polygonPoints.length === 1 ? 'point' : 'points'}.`
      : 'Polygon cancelled.';
  }

  function cancelPointPolygon() {
    polygonPoints = [];
    polygonMessage = '';
    stageTool = 'browse';
  }

  function handleSpatialAuthoringKey(e: KeyboardEvent) {
    if (stageTool !== 'polygon') return;
    if (e.key === 'Enter') {
      e.preventDefault();
      finishPointPolygon();
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      undoPointPolygon();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancelPointPolygon();
    }
  }

  function openRegionMenu(
    event: MouseEvent | KeyboardEvent,
    outputId: string,
    point?: { x: number; y: number }
  ) {
    if (mode !== 'edit' || !playbackKey) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectRegion?.(outputId);
    openRegionActionMenu(
      { nodeId: playbackKey, outputId, mediaKind: 'video' },
      event.currentTarget as HTMLElement,
      point
    );
  }

  // The selected region — for the slim on-stage indicator only. Window/pause
  // EDITING moved to the contributed Regions lens (sprint 2, dd §6: the stage is
  // the spatial editor, management lives in the lens). This is read-only display.
  const selected = $derived(hotspots.find((h) => h.output.id === selectedId) ?? null);

  function boxStyle(geometry: VideoRegion['geometry']): string {
    const bounds = spatialGeometryBounds(geometry);
    return `left:${bounds.x * 100}%; top:${bounds.y * 100}%; width:${bounds.width * 100}%; height:${
      bounds.height * 100
    }%`;
  }
</script>

<!-- edit: set the video source — paste an https URL OR upload a local file. An
     upload goes to the content-addressed store (putAsset) and yields an `asset:`
     ref; both funnel through onSetSrc → coerceVideoSrc. Reused by the empty stage
     and the missing-asset recovery panel. -->
{#snippet sourceControls()}
  <div class="flex flex-col gap-2 rounded-lg border border-border bg-inset p-4">
    <p class="text-sm font-medium text-fg">Add a video</p>
    <p class="text-xs text-fg-muted">
      Upload a file (stays on this device), or paste an https video URL or YouTube link.
    </p>
    <div class="flex flex-wrap items-center gap-2">
      <label
        class="cursor-pointer rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-fg hover:bg-accent-strong"
      >
        {uploading ? 'Uploading…' : 'Upload video'}
        <input
          type="file"
          accept="video/*"
          onchange={handleUpload}
          disabled={uploading}
          class="hidden"
        />
      </label>
      <span class="text-xs text-fg-faint">or</span>
    </div>
    <div class="flex gap-2">
      <input
        type="url"
        bind:value={srcDraft}
        placeholder="https video URL or YouTube link"
        class="min-w-0 flex-1 rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm text-fg focus:outline-none focus:ring-2 focus:ring-accent"
      />
      <button
        type="button"
        onclick={() => onSetSrc?.(srcDraft)}
        class="rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm font-medium text-fg hover:bg-surface-2"
        >Set URL</button
      >
    </div>
    {#if uploadError}
      <p class="text-xs text-failure">{uploadError}</p>
    {/if}
    {#if estimate && estimate.quota > 0}
      <p class="text-xs text-fg-faint">
        {fmtBytes(estimate.usage)} of {fmtBytes(estimate.quota)} used on this device
      </p>
    {/if}
  </div>
{/snippet}

{#if !config}
  {#if mode === 'edit'}
    {@render sourceControls()}
  {:else}
    <p class="text-sm italic text-fg-faint">No video set for this scene.</p>
  {/if}
{:else if resolved && needsPreference}
  <!-- First third-party encounter: no remote media/script/iframe exists until the
       user makes this persistent privacy choice. -->
  <div
    class="flex w-full flex-col items-center justify-center gap-3 rounded-lg border border-border bg-inset px-5 text-center {mode ===
    'edit'
      ? 'mx-auto'
      : 'aspect-video'}"
    style={authoringBoxStyle}
    data-video-authoring-stage={mode === 'edit' ? '' : undefined}
    data-video-stage-size={mode === 'edit' ? authoringSizeMode : undefined}
    data-video-load-preference
  >
    <div class="max-w-md space-y-1">
      <p class="text-sm font-medium text-fg">Auto-load remote videos by default?</p>
      <p class="text-xs leading-relaxed text-fg-muted">
        Loading from {host} shares your network request with that provider. You can change this later
        in Settings.
      </p>
    </div>
    <div class="flex flex-wrap justify-center gap-2">
      <button
        type="button"
        class="rounded-lg bg-accent px-3.5 py-2 text-sm font-medium text-accent-fg hover:bg-accent-strong"
        disabled={interactionLocked}
        onclick={() => !interactionLocked && updateSetting('autoLoadRemoteVideos', true)}
        >Yes, auto-load</button
      >
      <button
        type="button"
        class="rounded-lg border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-fg hover:bg-surface-2"
        disabled={interactionLocked}
        onclick={() => !interactionLocked && updateSetting('autoLoadRemoteVideos', false)}
        >No, click to load</button
      >
    </div>
  </div>
{:else if resolved && needsManualConsent}
  <!-- The user chose click-to-load. Remember this exact scenario+host grant only
       for the current tab session; a different provider gates again. -->
  <div
    class="flex w-full flex-col items-center justify-center gap-3 rounded-lg border border-border bg-inset {mode ===
    'edit'
      ? 'mx-auto'
      : 'aspect-video'}"
    style={authoringBoxStyle}
    data-video-authoring-stage={mode === 'edit' ? '' : undefined}
    data-video-stage-size={mode === 'edit' ? authoringSizeMode : undefined}
  >
    <p class="max-w-prose px-4 text-center text-sm text-fg-muted">
      This scene plays a video from <span class="font-medium text-fg">{host}</span>.
    </p>
    <button
      type="button"
      disabled={interactionLocked}
      onclick={() => {
        if (interactionLocked) return;
        if (scenarioId) rememberConsent(scenarioId, host);
        consented = true;
      }}
      class="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-fg hover:bg-accent-strong"
    >
      Load video
    </button>
  </div>
{:else if resolved && (!needsConsent || consented)}
  <!-- The measured authoring column is fitted only in edit mode. Play/view keep
       their existing full-width render. Selection is preserved only by explicit
       region controls; blank stage/tool space naturally clears it. -->
  <div
    bind:this={authoringSurfaceEl}
    class="flex flex-col gap-2 {mode === 'edit' ? 'mx-auto' : ''}"
    style={authoringWidthStyle}
    data-region-surface
    data-video-authoring-surface={mode === 'edit' ? '' : undefined}
    data-video-stage-size={mode === 'edit' ? authoringSizeMode : undefined}
  >
    <div
      bind:this={stageEl}
      class="relative w-full overflow-hidden rounded-lg bg-black"
      style={authoringStageStyle}
      data-video-authoring-stage={mode === 'edit' ? '' : undefined}
      data-presentation-media-stage={mode === 'edit' ? undefined : ''}
    >
      {#if isYouTube}
        <!-- YouTube surface: the IFrame-API player mounts inside this container
             (its <iframe> replaces a child element we create imperatively). The
             hotspot overlay below sits ABOVE it in our trusted DOM. -->
        <div
          class="w-full {mode === 'edit' ? 'h-full' : 'aspect-video'} {mode === 'play' &&
          (interactionLocked || playerLayerMode === 'choices')
            ? 'pointer-events-none'
            : ''}"
          inert={mode === 'play' && (interactionLocked || playerLayerMode === 'choices')}
        >
          {#if ytFailed}
            <div
              class="flex h-full w-full flex-col items-center justify-center gap-1 bg-inset px-4 text-center"
            >
              <p class="text-sm font-medium text-fg-muted">Couldn't load the YouTube player</p>
              <p class="text-xs text-fg-faint">
                Check your connection, or the video may be private.
              </p>
            </div>
          {:else}
            <div bind:this={ytContainer} class="h-full w-full"></div>
            {#if !ytReady}
              <div
                class="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-fg-faint"
              >
                Loading YouTube…
              </div>
            {/if}
          {/if}
        </div>
      {:else}
        <!-- svelte-ignore a11y_media_has_caption -->
        <video
          bind:this={videoEl}
          src={resolved.playableUrl}
          poster={safePoster}
          controls={mode !== 'play' || (!interactionLocked && playerLayerMode === 'controls')}
          inert={mode === 'play' && (interactionLocked || playerLayerMode === 'choices')}
          playsinline
          preload="metadata"
          ontimeupdate={onTimeUpdate}
          onloadedmetadata={() => {
            onPlayableChange?.(true);
            mediaReady = true;
            if (videoEl && Number.isFinite(videoEl.duration)) duration = videoEl.duration;
            if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0)
              mediaAspectRatio = videoEl.videoWidth / videoEl.videoHeight;
            applyStartAt(seek);
            onTimeUpdate();
            // The window length just became known, so a gate that was blocking
            // as 'indeterminate' can now resolve. Report even with no spans.
            accrueWatch('settled');
          }}
          ondurationchange={() => {
            if (videoEl && Number.isFinite(videoEl.duration)) duration = videoEl.duration;
            accrueWatch('settled');
          }}
          onerror={() => onPlayableChange?.(false)}
          onplay={() => {
            playing = true;
            hasStarted = true;
            // Nothing is cleared here on purpose. A seek that never reports
            // `seeked` is still recovered — its baseline simply stays where it
            // was and the next genuine playback exceeds it — whereas clearing on
            // `play` would hand a seek-to-the-end its provenance for free.
            onTimeUpdate();
            scheduleNativeClock();
          }}
          onpause={() => {
            playing = false;
            stopNativeClock();
            onTimeUpdate();
            accrueWatch('settled');
          }}
          onended={() => {
            playing = false;
            stopNativeClock();
            // Read `played` FIRST: a genuine finish whose last progression has
            // not been sampled yet still proves itself here, while a seek to the
            // last frame grew nothing and so stays refused.
            onTimeUpdate();
            observeWatchEnd();
            accrueWatch('settled');
          }}
          onseeking={() => {
            seeking = true;
            endProvenance = endProvenanceSeekStarted(endProvenance);
            onTimeUpdate();
          }}
          onseeked={() => {
            seeking = false;
            settlingSeek = true;
            onTimeUpdate();
            // The range the learner just left is now closed in `played`.
            accrueWatch('progress');
            settlingSeek = false;
            // Baseline AFTER that closure, so only playback from here on counts.
            endProvenance = endProvenanceSeekSettled(endProvenance, totalSpanCs(watchSpans));
          }}
          class="block w-full {mode === 'edit' ? 'h-full object-contain' : ''} {mode === 'play' &&
          (interactionLocked || playerLayerMode === 'choices')
            ? 'pointer-events-none'
            : ''}"
        ></video>
      {/if}

      {#if mode === 'play' && playerLayerMode === 'choices' && (!isYouTube || ytReady)}
        {#each liveHotspots as h (h.output.id)}
          {@const poly = isPolygon(h.region)}
          {@const bounds = regionBounds(h.region)}
          {@const shown = paintShown(h)}
          {@const color = colorForRegion(h.output)}
          <!-- One <button> per hotspot: a rect box, or (poly) a bbox-sized button
               clip-path'd to the freeform shape (real focus/click/keyboard a11y).
               `reveal` toggles the PAINT only — the button is always present +
               clickable + focusable, so 'hover'/'hidden' stay keyboard-reachable. -->
          <button
            type="button"
            data-region-id={h.output.id}
            disabled={interactionLocked || !h.gate.enabled}
            title={!h.gate.enabled && h.gate.reason ? `🔒 ${h.gate.reason}` : h.output.label}
            aria-label={h.output.label || 'Choice'}
            onclick={() =>
              !interactionLocked && hotspotsLive && h.gate.enabled && advanceVia?.(h.output)}
            onpointerenter={() => (hoverId = h.output.id)}
            onpointerleave={() => hoverId === h.output.id && (hoverId = null)}
            onfocus={() => (focusId = h.output.id)}
            onblur={() => focusId === h.output.id && (focusId = null)}
            class="absolute transition-colors {hotspotsLive
              ? ''
              : 'pointer-events-none opacity-50'} {poly ? '' : 'rounded-md border-2'} {h.gate
              .enabled
              ? 'cursor-pointer'
              : 'cursor-not-allowed'} {!poly && shown
              ? h.gate.enabled
                ? 'border-accent/80 bg-accent/10 hover:bg-accent/25'
                : 'border-border-strong bg-surface/20'
              : ''}"
            style="{regionHitStyle(h.region)}{poly
              ? `; background-color:${shown ? `${color}${h.gate.enabled ? '22' : '18'}` : 'transparent'}`
              : shown
                ? ''
                : '; border-color:transparent; background-color:transparent'}"
          >
            {#if shown && labelShown(h) && !poly}
              <span
                class="absolute -top-6 left-0 max-w-[16rem] truncate rounded bg-black/70 px-1.5 py-0.5 text-xs text-white"
                >{h.output.label || 'Choice'}</span
              >
            {/if}
          </button>
          {#if h.region.geometry.kind === 'polygon' && shown}
            <svg
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
            >
              <polygon
                points={spatialPolygonPointsAttribute(h.region.geometry.points)}
                fill="none"
                stroke={color}
                stroke-width="0.5"
                vector-effect="non-scaling-stroke"
              />
            </svg>
          {/if}
          {#if poly && shown && labelShown(h)}
            <!-- polygon label pill: a SIBLING (clip-path would clip a child pill). -->
            <span
              class="pointer-events-none absolute z-[1] max-w-[16rem] -translate-y-6 truncate rounded bg-black/70 px-1.5 py-0.5 text-xs text-white"
              style="left:{bounds.x * 100}%; top:{bounds.y * 100}%"
              >{h.output.label || 'Choice'}</span
            >
          {/if}
        {/each}
      {:else if mode === 'edit' && !ytFailed}
        <!-- Single edit overlay covering the stage. In Browse it is
             pointer-events:none so clicks reach the <video> / YouTube controls;
             region OUTLINES stay inert and only each region's small corner TAG
             re-enables pointer-events for click-to-select — so the video surface is
             clickable everywhere except those few px (owner: no more hunting for a
             gap to hit play). In Draw it captures pointers (crosshair + drag-to-
             place) and the tags go inert. Its identity is STABLE across region
             writes (not keyed on hotspots), so an in-flight DRAW never drops its
             pointer capture. -->
        <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
        <div
          bind:this={drawOverlayEl}
          class="absolute inset-0 {stageTool !== 'browse'
            ? 'cursor-crosshair touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
            : 'pointer-events-none'}"
          data-video-draw-overlay
          data-authoring-tool={stageTool}
          role={stageTool !== 'browse' ? 'application' : undefined}
          aria-label={stageTool !== 'browse' ? `${stageTool} authoring canvas` : undefined}
          tabindex={stageTool !== 'browse' ? 0 : undefined}
          onpointerdown={drawStart}
          onpointermove={drawMove}
          onpointerup={drawEnd}
          onpointercancel={drawCancel}
          onkeydown={handleSpatialAuthoringKey}
        >
          <!-- Freeform (polygon) regions + the in-progress lasso: a crisp SVG
               outline layer (percent viewBox), so dashed non-live strokes and the
               selection highlight render cleanly. This whole layer is pointer-events:
               none — the region OUTLINES never eat clicks, so the video surface
               stays clickable through them (owner: "regions cover the video, I have
               to hunt for a gap to hit play"). Selection is via the corner tag
               below, the timeline bars, and the Regions lens. -->
          <svg
            class="absolute inset-0 h-full w-full overflow-visible"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style="pointer-events:none"
            aria-hidden="true"
          >
            {#if regionsVisible}
              {#each editRegions as h (h.output.id)}
                {#if h.region.geometry.kind === 'polygon'}
                  {@const color = colorForRegion(h.output)}
                  {@const live = isRegionLive(h.region, currentTime)}
                  {@const sel = selectedId === h.output.id}
                  {@const dimmed = active && !sel}
                  <!-- While PLAYING, a live region dims to a thin outline + faint
                       fill so it doesn't obscure the video you're watching; full
                       styling returns on pause. Selected stays emphasized. -->
                  <polygon
                    points={spatialPolygonPointsAttribute(h.region.geometry.points)}
                    vector-effect="non-scaling-stroke"
                    fill="{color}{sel ? '55' : dimmed ? '0a' : live ? '22' : '11'}"
                    stroke="{color}{dimmed ? '99' : ''}"
                    stroke-width={sel ? 2.5 : dimmed ? 0.75 : 1.5}
                    stroke-dasharray={live ? '' : '4 3'}
                    style="pointer-events:none"
                  />
                {/if}
              {/each}
            {/if}
            {#if draw?.tool === 'lasso' && draw.points.length > 1}
              <polyline
                points={spatialPolygonPointsAttribute(draw.points)}
                fill="none"
                class="text-accent"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-dasharray="4 3"
                vector-effect="non-scaling-stroke"
                style="pointer-events:none"
              />
            {:else if polygonPoints.length}
              {#if polygonPoints.length >= 3}
                <polygon
                  points={spatialPolygonPointsAttribute(polygonPoints)}
                  class="text-accent"
                  fill="currentColor"
                  fill-opacity="0.14"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-dasharray="4 3"
                  vector-effect="non-scaling-stroke"
                  style="pointer-events:none"
                />
              {:else}
                <polyline
                  points={spatialPolygonPointsAttribute(polygonPoints)}
                  fill="none"
                  class="text-accent"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-dasharray="4 3"
                  vector-effect="non-scaling-stroke"
                  style="pointer-events:none"
                />
              {/if}
              {#each polygonPoints as point, index}
                <circle
                  cx={point.x * 100}
                  cy={point.y * 100}
                  r={index === 0 ? 1.25 : 0.9}
                  class="text-accent"
                  fill="currentColor"
                  vector-effect="non-scaling-stroke"
                />
              {/each}
            {/if}
          </svg>
          <!-- Rect regions: only the windows live at the current playhead are painted,
               whether playing, paused, or seeking. Each carries its stable per-region
               colour (cross-surface identity). VISUAL ONLY (pointer-events:none) — the
               box outline never eats clicks; selection is the corner tag below. -->
          {#if regionsVisible}
            {#each editRegions as h (h.output.id)}
              {#if !isPolygon(h.region)}
                {@const color = colorForRegion(h.output)}
                {@const live = isRegionLive(h.region, currentTime)}
                {@const sel = selectedId === h.output.id}
                {@const dimmed = active && !sel}
                <!-- Dimmed to a thin outline + faint fill while PLAYING (clean
                     watching); full styling returns on pause. Selected stays bold. -->
                <div
                  class="pointer-events-none absolute rounded-md {dimmed
                    ? 'border'
                    : 'border-2'} {live ? '' : 'border-dashed'} {sel
                    ? 'ring-2 ring-offset-1 ring-fg'
                    : ''}"
                  style="{boxStyle(h.region.geometry)}; border-color:{color}{dimmed
                    ? '99'
                    : ''}; background-color:{color}{sel
                    ? '55'
                    : dimmed
                      ? '0a'
                      : live
                        ? '22'
                        : '11'}"
                  aria-hidden="true"
                ></div>
              {/if}
            {/each}
          {/if}
          <!-- CORNER TAGS (the click target for every region, rect or polygon). The
               region OUTLINES above are inert; this small chip at the bbox top-left
               is the ONLY thing that eats a click, and ONLY in Browse — so the video
               is clickable everywhere except these few px. In Draw the overlay owns
               the pointer, so the tags go inert too. Colour + tiny label so the tag
               reads as the same object as its outline / timeline bar. -->
          {#if regionsVisible}
            {#each editRegions as h (h.output.id)}
              {@const color = colorForRegion(h.output)}
              {@const bounds = regionBounds(h.region)}
              {@const sel = selectedId === h.output.id}
              <button
                type="button"
                data-region-id={h.output.id}
                data-region-selection-keep
                onclick={() => onSelectRegion?.(h.output.id === selectedId ? null : h.output.id)}
                oncontextmenu={(event) =>
                  openRegionMenu(event, h.output.id, { x: event.clientX, y: event.clientY })}
                onkeydown={(event) => contextMenuKey(event) && openRegionMenu(event, h.output.id)}
                aria-pressed={sel}
                aria-label={`Select region ${h.output.label || ''}`.trim()}
                title="Select {h.output.label || 'region'}"
                class="absolute z-[2] inline-flex max-w-[10rem] items-center rounded px-1.5 py-0.5 text-[11px] font-medium text-white shadow-sm ring-inset transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-fg {stageTool ===
                'browse'
                  ? 'pointer-events-auto cursor-pointer hover:scale-105'
                  : 'pointer-events-none'} {sel ? 'ring-2 ring-fg' : ''}"
                style="left:{bounds.x * 100}%; top:{bounds.y * 100}%; background-color:{color}ee"
              >
                <span class="truncate">{h.output.label || 'Region'}</span>
              </button>
            {/each}
          {/if}
          {#if draw?.tool === 'rect'}
            <div
              class="pointer-events-none absolute rounded-md border-2 border-accent bg-accent/15"
              style={boxStyle(draw.draft)}
            ></div>
          {/if}

          {#if stageTool === 'polygon' && polygonPoints.length}
            {@const firstPoint = polygonPoints[0]}
            {#if polygonPoints.length >= 3}
              <button
                type="button"
                data-spatial-draft-control
                data-polygon-first-point
                aria-label="Finish polygon at first point"
                title="Finish polygon"
                onpointerdown={(event) => event.stopPropagation()}
                onclick={(event) => {
                  event.stopPropagation();
                  finishPointPolygon();
                }}
                class="absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                style="left:{firstPoint.x * 100}%; top:{firstPoint.y * 100}%"
              >
                <span class="h-3.5 w-3.5 rounded-full border-2 border-white bg-accent shadow"
                ></span>
              </button>
            {/if}
            <div
              data-spatial-draft-control
              data-polygon-draft-controls
              onpointerdown={(event) => event.stopPropagation()}
              class="pointer-events-none absolute bottom-2 left-1/2 z-20 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-lg border border-border bg-surface/95 p-1.5 shadow-lg backdrop-blur"
            >
              <span class="px-1 text-[11px] tabular-nums text-fg-muted">
                {polygonPoints.length}/{MAX_SPATIAL_POLYGON_POINTS} points
              </span>
              <button
                type="button"
                onclick={undoPointPolygon}
                class="pointer-events-auto min-h-11 rounded-md px-2.5 text-xs font-medium text-fg-muted hover:bg-inset hover:text-fg"
                >Undo point</button
              >
              <button
                type="button"
                disabled={polygonPoints.length < 3}
                onclick={finishPointPolygon}
                class="pointer-events-auto min-h-11 rounded-md bg-accent px-2.5 text-xs font-semibold text-accent-fg disabled:cursor-not-allowed disabled:opacity-45"
                >Finish polygon</button
              >
              <button
                type="button"
                onclick={cancelPointPolygon}
                class="pointer-events-auto min-h-11 rounded-md px-2.5 text-xs font-medium text-fg-muted hover:bg-inset hover:text-fg"
                >Cancel</button
              >
            </div>
          {/if}

          {#if stageTool === 'browse' && selected?.region.geometry.kind === 'polygon'}
            <SpatialVertexHandles
              geometry={selected.region.geometry}
              minimumSpan={0.02}
              label={selected.output.label || 'video region'}
              color={colorForRegion(selected.output)}
              onCommit={(geometry) =>
                onUpdateRegion?.(selected.output.id, { ...selected.region, geometry })}
            />
          {/if}
          <p class="sr-only" role="status" aria-live="polite">{polygonMessage}</p>
        </div>
      {/if}

      <!-- INITIAL START AFFORDANCE (play only). Before this, a learner met a
           poster whose only control was a small text button off to the right of
           a mode switcher. This is the one thing we put on the stage: a single
           large labelled Play target over the poster / first frame, and it is
           gone for good once playback has started. It lives in our own DOM so
           it is above the YouTube iframe, which we cannot style.
           No autoplay and no autofocus: starting playback stays the learner's
           own action, and focus stays where they put it.
           While it is up, the stage belongs to it — the hotspot layer is not
           reachable before the video has started, which is the intended rule,
           not an accident of stacking. The backdrop itself is inert so the
           only click target here is the button. -->
      {#if mode === 'play' && !hasStarted && !ytFailed && !interactionLocked}
        <div
          class="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center bg-black/30"
          data-video-start-overlay
        >
          <button
            type="button"
            data-video-start-button
            disabled={isYouTube && !ytReady}
            onclick={playPlayback}
            class="pointer-events-auto inline-flex min-h-[2.75rem] min-w-[2.75rem] items-center gap-2.5 rounded-full bg-black/70 px-5 py-3 text-sm font-semibold text-white shadow-lg ring-1 ring-white/30 backdrop-blur transition-colors hover:bg-black/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            <svg
              viewBox="0 0 24 24"
              class="h-5 w-5 shrink-0"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M8 5v14l11-7z" />
            </svg>
            <span>{isYouTube && !ytReady ? 'Loading video' : 'Play video'}</span>
          </button>
        </div>
      {/if}
    </div>

    {#if mode === 'play' && !ytFailed}
      <div
        class="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-inset p-1.5"
        data-video-player-controls
      >
        <!-- PLAYBACK FIRST, on the left. The control a learner reaches for most
             is no longer a text button hidden on the far right behind a mode
             switcher. Icon + accessible name; no `aria-pressed`, because this
             is an action that toggles its own label, not a two-state mode. -->
        <button
          type="button"
          data-video-playback-toggle
          disabled={interactionLocked || (isYouTube && !ytReady)}
          aria-label={playing ? 'Pause video' : 'Play video'}
          title={playing ? 'Pause' : 'Play'}
          onclick={togglePlayback}
          class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface text-fg coarse:h-11 coarse:w-11 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg viewBox="0 0 24 24" class="h-4 w-4" fill="currentColor" aria-hidden="true">
            {#if playing}
              <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
            {:else}
              <path d="M8 5v14l11-7z" />
            {/if}
          </svg>
        </button>
        <div class="inline-grid grid-flow-col auto-cols-fr gap-1 rounded-md bg-surface p-1">
          <button
            type="button"
            aria-pressed={playerLayerMode === 'choices'}
            disabled={interactionLocked}
            class="rounded px-2.5 py-1 text-xs font-medium coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 {playerLayerMode ===
            'choices'
              ? 'bg-accent text-accent-fg'
              : 'text-fg-muted hover:text-fg'}"
            onclick={() => !interactionLocked && (playerLayerMode = 'choices')}>Choices</button
          >
          <button
            type="button"
            aria-pressed={playerLayerMode === 'controls'}
            disabled={interactionLocked}
            class="rounded px-2.5 py-1 text-xs font-medium coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 {playerLayerMode ===
            'controls'
              ? 'bg-accent text-accent-fg'
              : 'text-fg-muted hover:text-fg'}"
            onclick={() => !interactionLocked && (playerLayerMode = 'controls')}
            >Video controls</button
          >
        </div>
        {#if playerLayerMode === 'choices'}
          <div class="ml-auto flex items-center gap-2">
            <!-- The existing Space shortcut is unchanged; only its label stays
                 here, now that the control itself leads the bar. -->
            <kbd
              class="rounded border border-border bg-surface/60 px-1.5 py-0.5 font-sans text-[10px] text-fg-faint shadow-sm"
              aria-hidden="true">Space</kbd
            >
            <span class="text-[11px] text-fg-faint">plays and pauses</span>
          </div>
        {:else}
          <span class="ml-auto px-2 text-[11px] text-fg-faint">
            Regions are hidden while native video controls are active.
          </span>
        {/if}
      </div>
    {/if}

    {#if mode === 'edit' && !ytFailed}
      <div bind:this={authoringChromeEl} class="flex flex-col gap-2" data-video-authoring-chrome>
        {#if hotspots.length}
          <!-- TIMELINE / region browser: bars edit live windows; the dark track is
           intentionally inert so a near-miss cannot scrub playback. Provider controls
           handle free scrubbing; activating a bar selects it and seeks to its start. -->
          <!-- SCRUB GRAB ZONE (dd-2026-08-16). The track itself stays inert so a
               near-miss on a bar can never scrub; scrubbing gets its own strip
               immediately above it — "drag it from right above the bar". Rest:
               invisible. Hover: a faint tint, a ghost line at the pointer and the
               time it maps to. Drag: the video seeks. Nothing here is ever saved,
               which is exactly what separates it from the trim tabs below. -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            bind:this={scrubEl}
            class="group relative -mb-px h-[18px] cursor-ew-resize rounded-t-md transition-colors hover:bg-accent/[0.08]"
            style="touch-action:none"
            onpointerdown={scrubDown}
            onpointermove={scrubHover}
            onpointerleave={() => (scrubHoverAt = null)}
            aria-hidden="true"
            data-video-scrub-zone
          >
            <span
              class="pointer-events-none absolute inset-x-0 top-px text-center text-[9px] font-medium uppercase tracking-[0.09em] text-fg-faint opacity-0 transition-opacity group-hover:opacity-100"
              class:!opacity-0={scrubbing}>drag to scrub</span
            >
            {#if scrubHoverAt !== null}
              <div
                class="pointer-events-none absolute inset-y-0 w-px bg-accent/60"
                style="left:{timePct(scrubHoverAt)}%"
                aria-hidden="true"
              ></div>
              <span
                class="pointer-events-none absolute -top-[19px] -translate-x-1/2 rounded-[3px] bg-accent px-1.5 font-mono text-[10px] font-semibold leading-4 text-canvas shadow-sm"
                style="left:{timePct(scrubHoverAt)}%">{fmtSec(scrubHoverAt)}</span
              >
            {/if}
          </div>
          <div
            bind:this={trackEl}
            class="relative w-full overflow-hidden rounded-b-md border border-border bg-inset"
            data-video-region-timeline
            style="height:{timelineTrackHeight(timeline.rows)}px; transition:height 120ms ease"
            title="Select a region to jump to its start. Drag the selected bar or its edges"
          >
            <!-- TRIM DEAD ZONES (dd-2026-08-16): footage outside the Scene's
                 window — the reader never reaches it. Hatched rather than hidden
                 so the track still reads as the whole file, which is what keeps
                 it aligned with the provider's own scrubber. Inert. -->
            {#if startAtPct > 0}
              <div
                class="pointer-events-none absolute inset-y-0 left-0 border-r border-border"
                style="width:{startAtPct}%; background-image:repeating-linear-gradient(-45deg, transparent 0 5px, rgb(var(--fg-faint) / 0.16) 5px 10px)"
                aria-hidden="true"
              ></div>
            {/if}
            {#if sceneWin.end !== null && endAtPct < 100}
              <div
                class="pointer-events-none absolute inset-y-0 right-0 border-l border-border"
                style="left:{endAtPct}%; background-image:repeating-linear-gradient(-45deg, transparent 0 5px, rgb(var(--fg-faint) / 0.16) 5px 10px)"
                aria-hidden="true"
              ></div>
            {/if}
            {#each timeline.bars as bar (bar.id)}
              {@const barHotspot = hotspots.find((h) => h.output.id === bar.id)}
              {@const color = barHotspot
                ? colorForRegion(barHotspot.output)
                : regionColorForId(bar.id)}
              {@const label = barHotspot?.output.label || 'Region'}
              {@const barRegion = barHotspot?.region}
              {@const d = dispBar(bar)}
              {@const leftPct = timePct(d.start)}
              {@const widthPct = Math.max(1.5, timePct(d.end) - leftPct)}
              {#if selectedId === bar.id}
                <!-- SELECTED: a fat, thumb-grabbable bar. Body drags the whole window;
                 the two edge handles drag in/out independently. Stable wrapper
                 identity across the drag (keyed by bar.id) → capture never drops. -->
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div
                  class="absolute rounded ring-1 ring-fg shadow-md"
                  data-region-selection-keep
                  style="left:{leftPct}%; width:{widthPct}%; top:{timelineBarTop(
                    bar.row,
                    TIMELINE_BAR_FAT_H
                  )}px; height:{TIMELINE_BAR_FAT_H}px; background-color:{color}cc; border:1px solid {color}; touch-action:none; z-index:6"
                  onpointerdown={(e) => barRegion && dragPointerDown(e, bar.id, 'move', barRegion)}
                  onclick={(e) => {
                    e.stopPropagation();
                    if (suppressTrackClick) return;
                    if (barRegion) seek(barRegion.start);
                  }}
                  oncontextmenu={(event) =>
                    openRegionMenu(event, bar.id, { x: event.clientX, y: event.clientY })}
                  onkeydown={(e) => {
                    if (contextMenuKey(e)) {
                      openRegionMenu(e, bar.id);
                    } else if ((e.key === 'Enter' || e.key === ' ') && barRegion) {
                      e.preventDefault();
                      seek(barRegion.start);
                    } else if (barRegion) {
                      regionBarKeydown(e, bar.id, barRegion);
                    }
                  }}
                  role="slider"
                  aria-label="Move region {label} window"
                  aria-valuemin={0}
                  aria-valuemax={tenths(barRegion ? regionMoveMax(barRegion) : trackDuration)}
                  aria-valuenow={tenths(d.start)}
                  aria-valuetext="{fmtSec(d.start)} to {barRegion?.end === null
                    ? 'end'
                    : fmtSec(d.end)}"
                  tabindex="0"
                  title="{label}: drag to move or drag an edge to trim"
                  style:cursor={drag?.id === bar.id && drag.kind === 'move' ? 'grabbing' : 'grab'}
                >
                  <!-- in (start) edge -->
                  <div
                    class="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l"
                    style="background-color:{color}; touch-action:none"
                    onpointerdown={(e) =>
                      barRegion && dragPointerDown(e, bar.id, 'start', barRegion)}
                    role="button"
                    tabindex="-1"
                    aria-label="Adjust start"
                  ></div>
                  <!-- out (end) edge -->
                  <div
                    class="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r"
                    style="background-color:{color}; touch-action:none"
                    onpointerdown={(e) => barRegion && dragPointerDown(e, bar.id, 'end', barRegion)}
                    role="button"
                    tabindex="-1"
                    aria-label="Adjust end"
                  ></div>
                </div>
              {:else}
                <button
                  type="button"
                  data-region-selection-keep
                  onclick={(e) => {
                    e.stopPropagation();
                    onSelectRegion?.(bar.id);
                    if (barRegion) seek(barRegion.start);
                  }}
                  oncontextmenu={(event) =>
                    openRegionMenu(event, bar.id, { x: event.clientX, y: event.clientY })}
                  onkeydown={(event) => contextMenuKey(event) && openRegionMenu(event, bar.id)}
                  class="absolute rounded-sm border transition-[filter] hover:brightness-110"
                  class:opacity-45={strandedIds.has(bar.id)}
                  class:border-dashed={strandedIds.has(bar.id)}
                  style="left:{leftPct}%; width:{widthPct}%; top:{timelineBarTop(
                    bar.row,
                    TIMELINE_BAR_THIN_H
                  )}px; height:{TIMELINE_BAR_THIN_H}px; background-color:{strandedIds.has(bar.id)
                    ? 'transparent'
                    : `${color}bb`}; border-color:{color}"
                  title={strandedIds.has(bar.id)
                    ? `${label}: outside the Scene's window, so the reader never reaches it`
                    : label}
                  aria-label={strandedIds.has(bar.id)
                    ? `Select region ${label}, outside the Scene window`
                    : `Select region ${label}`}
                  data-region-stranded={strandedIds.has(bar.id) ? 'true' : undefined}
                ></button>
              {/if}
            {/each}
            <!-- playhead -->
            <div
              class="pointer-events-none absolute top-0 bottom-0 w-px bg-fg/80"
              style="left:{timePct(currentTime)}%"
            ></div>
            <!-- A SELECTED region outranks the trim grips (owner, 2026-08-17: drew
                 a lasso region and "could not get to select the end of the region
                 so that I could drag it back in"). This is systematic, not bad
                 luck: since an open window (`end: null`) now runs to the TRIM end,
                 EVERY open region's right edge lands exactly under the END grip,
                 which used to paint on top of it. A selected bar now paints above
                 both grips and they dim to show they have stepped back — you can
                 only drag one thing at a time, and selecting a region is the
                 author saying which. Click empty track to deselect and the grips
                 come straight back.

                 TRIM HANDLES — bracket grips, not flags (owner, 2026-08-17: the
                 tabs "just look bad"; START did not sit at the beginning and
                 END's label got shoved left of the actual end). Each handle now
                 IS the boundary: it spans the track's full height and sits
                 INSIDE the kept window, so START's LEFT edge is exactly the
                 start and END's RIGHT edge is exactly the end. No label to push
                 sideways — the words live on the chips below, and dragging
                 scrubs the video so you tune against the actual frame. -->
            {#snippet gripLines()}
              <span
                class="pointer-events-none flex h-full items-center justify-center gap-[2px]"
                aria-hidden="true"
              >
                <span class="h-2/5 w-px bg-canvas/70"></span>
                <span class="h-2/5 w-px bg-canvas/70"></span>
              </span>
            {/snippet}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="pointer-events-auto absolute inset-y-0 w-[11px] rounded-l-[3px] bg-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              style="left:{startAtPct}%; z-index:4; touch-action:none"
              class:opacity-45={selectedId !== null}
              style:cursor={startAtDraft !== null ? 'grabbing' : 'ew-resize'}
              onpointerdown={startAtDown}
              onkeydown={startAtKeydown}
              role="slider"
              aria-label="Set where this scene starts playing"
              aria-valuemin={0}
              aria-valuemax={tenths(trackDuration)}
              aria-valuenow={tenths(startAtDisplay)}
              aria-valuetext={fmtSec(startAtDisplay)}
              tabindex="0"
              title="Drag to set where this scene starts playing"
              data-video-trim-start
            >
              {@render gripLines()}
            </div>
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="pointer-events-auto absolute inset-y-0 w-[11px] -translate-x-full rounded-r-[3px] bg-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              style="left:{endAtPct}%; z-index:4; touch-action:none"
              class:opacity-45={selectedId !== null}
              style:cursor={endAtDraft !== null ? 'grabbing' : 'ew-resize'}
              onpointerdown={endAtDown}
              onkeydown={endAtKeydown}
              role="slider"
              aria-label="Set where this scene stops playing"
              aria-valuemin={tenths((config?.startAt ?? 0) + MIN_WINDOW)}
              aria-valuemax={tenths(trackDuration)}
              aria-valuenow={tenths(endAtDisplay)}
              aria-valuetext={fmtSec(endAtDisplay)}
              tabindex="0"
              title="Drag to set where this scene stops playing"
              data-video-trim-end
            >
              {@render gripLines()}
            </div>

            <!-- STOP marks — where a `pause here` region halts playback and the
                 reader is asked to choose. Previously this drew NOTHING: the most
                 consequential moment in the Scene lived only as a checkbox in a
                 lens (dd-2026-08-16 ④). The checkbox stays where it is; this just
                 makes it visible. Inert. -->
            {#each stopMarks as stop (stop.id)}
              <div
                class="pointer-events-none absolute inset-y-0 border-l-2 border-warning"
                style="left:{timePct(stop.at)}%; z-index:2"
                aria-hidden="true"
              >
                <span
                  class="absolute bottom-0 left-0 rounded-[3px] bg-warning px-1 text-[8.5px] font-bold uppercase leading-[13px] tracking-wide text-canvas shadow-sm"
                  >stop</span
                >
              </div>
            {/each}
          </div>

          <!-- live drag readout: a pill floating near the pointer, "22.0s – 31.5s"
           (open windows show "→ end"). Fixed so it follows the pointer past the
           track edge; pointer-events:none so it never eats the drag. -->
          {#if drag}
            <div
              class="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded border border-border bg-inset px-2 py-1 font-mono text-[11px] font-medium text-fg shadow-lg"
              style="left:{drag.readoutX}px; top:{drag.readoutY - 10}px"
              data-video-drag-readout
            >
              {fmtSec(drag.region.start)} to {drag.region.end === null
                ? 'end'
                : fmtSec(drag.region.end)}
            </div>
          {/if}

          <!-- trim drag readout — the sibling of the region-window pill above, so
               dragging a trim edge and dragging a window read the same. Fixed so
               the track's overflow-hidden can never clip it. -->
          {#if trimReadout}
            <div
              class="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded border border-border bg-inset px-2 py-1 font-mono text-[11px] font-medium text-fg shadow-lg"
              style="left:{trimReadout.x}px; top:{trimReadout.y - 12}px"
              data-video-trim-readout
            >
              {trimReadout.label}
            </div>
          {/if}

          <!-- DEAD-END warning (dd-2026-08-16 — "just stops, and warn on dead
               ends"). Playback halts at the Scene end, so a window that runs out
               with nothing live strands the reader. Authoring-only: the runtime
               still just stops — we never invent a route the author didn't write. -->
          {#if deadEnd}
            <div
              class="flex w-fit items-center gap-2 rounded-md border border-warning/50 bg-warning/[0.08] px-2.5 py-1.5 text-[12px] leading-snug text-fg-muted"
              role="status"
              data-video-dead-end
              title="Move the Scene end later, or extend a choice's window to cover it"
            >
              <svg
                class="h-3.5 w-3.5 flex-none text-warning"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.2"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"
                />
              </svg>
              <span class="font-semibold text-fg">Dead end</span>
              <!-- The time is a DYNAMIC value, so it gets its own token rather
                   than being buried mid-sentence where it has to be hunted for
                   (owner, 2026-08-17). The fix-it prose moved to the tooltip —
                   the banner states the problem, it doesn't lecture.
                   The wording says what the READER experiences. "No choice is
                   live" was shorter but leaned on internal vocabulary — "live"
                   means "inside its time window" only if you already know the
                   model — and the owner found it hard to understand. -->
              <span
                class="rounded bg-warning/20 px-1.5 font-mono text-[11.5px] font-semibold tabular-nums text-fg"
                >{fmtStartAt(sceneWin.end ?? 0)}</span
              >
              <span>nothing for the reader to click</span>
            </div>
          {/if}

          <!-- start-at chip: shown only when a start-at is set; clicking it seeks the
           video to that point. Echoes the marker flag's triangle + accent so the
           two read as the same thing. -->
          {#if startAtSet || endAtSet}
            <div class="flex flex-wrap items-center gap-1.5">
              {#if startAtSet}
                <button
                  type="button"
                  onclick={() => seek(config?.startAt ?? 0)}
                  class="inline-flex w-fit items-center gap-1.5 self-start rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title="Jump to where this scene starts playing"
                >
                  <span
                    class="h-0 w-0 border-x-[3px] border-t-[5px] border-x-transparent border-t-accent"
                    aria-hidden="true"
                  ></span>
                  starts at {fmtStartAt(config?.startAt ?? 0)}
                </button>
              {/if}
              <!-- ends-at chip — the sibling of the start-at chip, so the Scene's trim
               window reads as a pair. Clicking seeks to the end so the author can
               check what the reader is left looking at when playback stops. -->
              {#if endAtSet}
                <button
                  type="button"
                  onclick={() => seek(config?.endAt ?? 0)}
                  class="inline-flex w-fit items-center gap-1.5 self-start rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  title="Jump to where this scene stops playing"
                >
                  <span
                    class="h-0 w-0 border-x-[3px] border-t-[5px] border-x-transparent border-t-accent"
                    aria-hidden="true"
                  ></span>
                  ends at {fmtStartAt(config?.endAt ?? 0)}
                </button>
              {/if}
            </div>
          {/if}
        {/if}

        {#if mode === 'edit' && !ytFailed}
          <!-- Browse ⇄ Draw stage tool, BELOW the stage (owner: "that's the place you
           control it anyway"). Browse (default) lets clicks reach the video /
           YouTube controls so the author can play + scrub; Draw arms the crosshair
           to place one region at the current time. Switching to Draw pauses
           playback (drawing is a stationary act); resume is the author's choice. -->
          <div
            tabindex="-1"
            class="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-border bg-surface py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            data-video-authoring-toolbar
          >
            <!-- The complete four-tool set stays mounted so tool changes never alter
                 the fitted media plane. Rectangle/Lasso drag; Polygon adds points. -->
            <div
              class="inline-flex flex-wrap gap-1 rounded-lg bg-inset p-1"
              role="group"
              aria-label="Stage tool"
            >
              <!-- Icons + labels (owner, 2026-08-17). Marquee / polygon / lasso are
                   near-universal drawing glyphs, so the icon carries the meaning
                   faster than the word — but the words stay: this toolbar is the
                   first thing a new author meets in Video Mode, and icon-only
                   would trade discoverability for a few pixels. `browse` gets a
                   cursor arrow, the one tool that is NOT a drawing tool. -->
              {#each STAGE_TOOLS as { tool, label, title } (tool)}
                <button
                  type="button"
                  aria-pressed={stageTool === tool}
                  onclick={() =>
                    void selectStageTool(tool as 'browse' | 'rectangle' | 'polygon' | 'lasso')}
                  {title}
                  class="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent {stageTool ===
                  tool
                    ? 'bg-surface text-fg shadow-sm ring-1 ring-border'
                    : 'text-fg-muted hover:text-fg'}"
                  data-stage-tool={tool}
                >
                  <svg
                    class="h-3.5 w-3.5 flex-none"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    {#if tool === 'browse'}
                      <!-- cursor arrow: the one tool that does not draw -->
                      <path d="M5 3l6.5 16 2-6.5L20 10.5z" />
                    {:else if tool === 'rectangle'}
                      <!-- marquee: dashed box with corner grips -->
                      <rect
                        x="3.5"
                        y="5.5"
                        width="17"
                        height="13"
                        rx="1"
                        stroke-dasharray="3 2.5"
                      />
                      <path d="M3.5 5.5h2M18.5 5.5h2M3.5 18.5h2M18.5 18.5h2" stroke-width="2.6" />
                    {:else if tool === 'polygon'}
                      <!-- closed path through placed vertices -->
                      <path d="M12 4l7.5 5.5-2.9 9H7.4l-2.9-9z" />
                      <circle cx="12" cy="4" r="1.6" fill="currentColor" stroke="none" />
                      <circle cx="19.5" cy="9.5" r="1.6" fill="currentColor" stroke="none" />
                      <circle cx="4.5" cy="9.5" r="1.6" fill="currentColor" stroke="none" />
                    {:else}
                      <!-- lasso: freeform loop with its tail -->
                      <path d="M12 4.5c4.7 0 8 2.6 8 5.8s-3.3 5.8-8 5.8c-2 0-3.8-.5-5.2-1.3" />
                      <path d="M6.8 14.8C5.1 13.7 4 12.2 4 10.3c0-2 1.2-3.8 3.2-4.9" />
                      <path d="M7 15.4c-.5 1.5-.2 2.9.8 3.6.9.6 2 .4 2.6-.4" />
                    {/if}
                  </svg>
                  {label}
                </button>
              {/each}
            </div>
            <!-- Expand exists to escape a CRAMPED stage. On the centre stage the
                 fitted size already uses the available width, so expanding would
                 change nothing — offering a control that cannot act is worse than
                 omitting it. Still shown while expanded, so Fit is always
                 reachable. -->
            {#if canExpandStage || authoringSizeMode === 'expanded'}
              <button
                type="button"
                class="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-inset hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-label={authoringSizeMode === 'fit' ? 'Expand video stage' : 'Fit video stage'}
                title={authoringSizeMode === 'fit' ? 'Expand video stage' : 'Fit video stage'}
                data-video-stage-toggle
                onclick={() =>
                  (authoringSizeMode = authoringSizeMode === 'fit' ? 'expanded' : 'fit')}
              >
                {#if authoringSizeMode === 'fit'}
                  <svg
                    class="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M8 3H3v5m13-5h5v5M8 21H3v-5m13 5h5v-5"
                    />
                  </svg>
                {:else}
                  <svg
                    class="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    aria-hidden="true"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M8 3v5H3m13-5v5h5M8 21v-5H3m13 5v-5h5"
                    />
                  </svg>
                {/if}
              </button>
            {/if}
            {#if hotspots.length}
              <!-- Regions show/hide eye toggle: hide ALL region visuals (outlines +
               corner tags) for clean WATCHING while authoring. Component-local,
               default shown, resets per mount. Never touches logic — regions stay
               selectable via the timeline + Regions lens. -->
              <button
                type="button"
                aria-pressed={regionsVisible}
                onclick={() => (regionsVisible = !regionsVisible)}
                title={regionsVisible
                  ? 'Hide region overlays on the video'
                  : 'Show region overlays'}
                aria-label={regionsVisible ? 'Hide regions' : 'Show regions'}
                class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent {regionsVisible
                  ? 'bg-inset text-fg-muted hover:text-fg'
                  : 'bg-accent/15 text-accent'}"
              >
                {#if regionsVisible}
                  <!-- eye -->
                  <svg
                    class="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  Regions
                {:else}
                  <!-- eye-off -->
                  <svg
                    class="h-3.5 w-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path
                      d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13.2 13.2 0 0 1-1.67 2.44"
                    />
                    <path d="M6.6 6.6A13.3 13.3 0 0 0 2 12s3.5 7 10 7a9.1 9.1 0 0 0 4.2-.98" />
                    <path d="M14.12 14.12A3 3 0 1 1 9.88 9.88" />
                    <path d="m2 2 20 20" />
                  </svg>
                  Regions hidden
                {/if}
              </button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    {#if mode === 'edit'}
      {#if selected}
        <!-- SELECTION display (read-only): swatch, label, window, pause. The
             window/pause EDITING lives in the Regions lens now (dd §6 — the stage
             stays the spatial editor; management moved to the rail). -->
        <div
          class="flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-inset px-3 py-2 text-sm"
          data-region-selection-keep
        >
          <span
            class="inline-block h-3 w-3 shrink-0 rounded-full"
            style="background-color:{colorForRegion(selected.output)}"
            aria-hidden="true"
          ></span>
          <span class="max-w-[12rem] truncate font-medium text-fg"
            >{selected.output.label || 'Region'}</span
          >
          <span class="font-mono text-xs text-fg-muted"
            >{selected.region.end === null
              ? `${selected.region.start}s→end`
              : `${selected.region.start} to ${selected.region.end}s`}</span
          >
          {#if selected.region.pause}
            <span class="rounded bg-surface-2/60 px-1.5 py-0.5 text-[10px] text-fg-muted"
              >pause</span
            >
          {/if}
          {#if onEditDetails}
            <!-- real affordance: opens the Regions lens (its window/pause/start-at
                 editor) — cross-tree, wired by the host. -->
            <button
              type="button"
              onclick={() => onEditDetails?.()}
              class="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent/10"
              title="Open the Regions tab to edit this region's times and options"
            >
              edit times &amp; options →
            </button>
          {:else}
            <span class="ml-auto text-[11px] text-fg-faint"
              >edit times &amp; options in the Regions tab</span
            >
          {/if}
        </div>
      {/if}
    {/if}
  </div>
{:else if resolving}
  <!-- config present, still resolving the source (a local asset read). Neutral
       placeholder so we don't flash the "missing" panel below. -->
  <div
    class="flex w-full items-center justify-center rounded-lg border border-border bg-inset {mode ===
    'edit'
      ? 'mx-auto'
      : 'aspect-video'}"
    style={authoringBoxStyle}
    data-video-authoring-stage={mode === 'edit' ? '' : undefined}
    data-video-stage-size={mode === 'edit' ? authoringSizeMode : undefined}
  >
    <p class="text-sm text-fg-faint">Loading video…</p>
  </div>
{:else}
  <!-- config present but nothing playable here: a local `asset:` upload whose
       bytes are missing on this device (an imported scenario without them). Fail
       to a placeholder; the region choices degrade to buttons upstream. -->
  <div class="flex flex-col gap-2">
    <div
      class="flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong bg-inset px-4 text-center {mode ===
      'edit'
        ? 'mx-auto'
        : 'aspect-video'}"
      style={authoringBoxStyle}
      data-video-authoring-stage={mode === 'edit' ? '' : undefined}
      data-video-stage-size={mode === 'edit' ? authoringSizeMode : undefined}
    >
      <p class="text-sm font-medium text-fg-muted">This video isn't available on this device</p>
      <p class="text-xs text-fg-faint">
        It was uploaded elsewhere and its file didn't travel with the scenario.
      </p>
    </div>
    {#if mode === 'edit'}
      {@render sourceControls()}
    {/if}
  </div>
{/if}
