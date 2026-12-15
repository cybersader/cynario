<script module lang="ts">
  /** Arrow keys the ordinary slide frame may forward, and the deck direction each means. */
  const FRAME_ARROW_DIRECTIONS = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
  } as const;
  /** Linear keys the ordinary slide frame may forward, and the step each means. */
  const FRAME_LINEAR_STEPS = {
    Space: 'next',
    'Shift+Space': 'previous',
    PageDown: 'next',
    PageUp: 'previous',
    Enter: 'next',
    Backspace: 'previous',
    n: 'next',
    p: 'previous',
  } as const;

  /**
   * Outer-frame geometry only: the largest 16:9 box that fits the measured width
   * and the height left between the header and the slide controls. There is no
   * fixed pixel ceiling, so a room display gets a room-sized slide; Reveal scales
   * the authored content with the frame. A 240px floor keeps tiny windows usable.
   */
  export function computeRuntimeSlideFit(
    contentWidth: number,
    availableHeight: number
  ): { width: number; height: number } | null {
    if (!Number.isFinite(contentWidth) || contentWidth <= 0) return null;
    if (!Number.isFinite(availableHeight)) return null;
    const ratio = 16 / 9;
    const height = Math.min(contentWidth / ratio, Math.max(240, availableHeight));
    return { width: height * ratio, height };
  }

  /**
   * Fit all frame: the Keep shape 16:9 box when the space is 16:9 or wider. In a
   * narrower space the slide keeps the full width and also takes the full height
   * left under the controls, so the page itself never scrolls; the frame then
   * shrinks the slide content to fit inside it.
   */
  export function computeRuntimeFitAllFrame(
    contentWidth: number,
    availableHeight: number
  ): { width: number; height: number } | null {
    const fit = computeRuntimeSlideFit(contentWidth, availableHeight);
    if (!fit) return null;
    const height = Math.max(fit.height, Math.max(240, availableHeight));
    return fit.width >= contentWidth - 1 ? { width: fit.width, height } : fit;
  }
</script>

<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import SlidesNavigation from './SlidesNavigation.svelte';
  import {
    slideOverlayOpen,
    slidesKeyboardAction,
    SLIDES_TOUCH_QUERY,
  } from '@/lib/slides/keyboard';
  import { BRIEFING_THEME } from '@/lib/slides/briefingTheme';
  import { fitTouchBriefing, readSlideHeight } from '@/lib/slides/touchFit';
  import { readAppCanvas, type RoomCanvas } from '@/lib/slides/roomSurface';
  import { renderDeckSurfaceHtml, type RenderOptions } from '@/lib/slides/renderDeck';
  import {
    advancesSlideStep,
    getDirectionalSlidesTarget,
    getSlidesPositionState,
    isSlidesPosition,
    type SlidesDirection,
    type SlidesPosition,
  } from '@/lib/slides/presenterAdapter';
  import type { Deck } from '@/lib/slides/parseDeck';
  import { computeAuthoringStageSize } from '@/lib/authoringStage';
  import type { SlidesDisplayLayout } from '@/lib/presentation/presentationSettings';

  interface SlidesRenderSettlement {
    position: SlidesPosition;
    generation: number;
  }

  interface OrdinarySlidesPositionState {
    navigationIdentity?: string;
    position: SlidesPosition;
    isFinal: boolean;
  }

  interface Props {
    /** Already-materialized deck with authored H/V topology. */
    deck: Deck;
    /** Render overrides (theme, transition). */
    options?: RenderOptions;
    /** Additional host classes. */
    class?: string;
    /** Player-only available-height sizing; authoring Preview keeps its existing fixed stage. */
    runtimeViewport?: boolean;
    /**
     * Builder "Preview as" screen: an element standing in for the browser window.
     * Runtime sizing measures against it (in its unscaled pixels) instead of the
     * real window. Omitted in the Player.
     */
    runtimeScreen?: HTMLElement;
    /** Only a standalone Player owns the document keyboard. */
    pageShortcuts?: boolean;
    /** Explicit local "Use app colors" opt-in. Only the resolved Appearance name
     * reaches the iframe; no host palette data is copied into it. */
    roomSurface?: boolean;
    onTextCapability?: (available: boolean) => void;
    /** Local runtime framing, independent of authored theme and Preview inspection scale. */
    runtimeLayout?: SlidesDisplayLayout;
    /**
     * Fit authoring Preview into its measured area at a stable 16:9 using
     * computeAuthoringStageSize. Runtime Player sizing is separately opt-in;
     * omitted measurements otherwise retain the fluid 16:9 stage.
     */
    fitViewportWidth?: number;
    fitViewportHeight?: number;
    fitChromeHeight?: number;
    /** Preview-only inspection scale for the fixed deck stage; host navigation stays unscaled. */
    inspectionScale?: number;
    /** Caller-owned identity that resets ordinary H/V navigation on a deck/Scene boundary. */
    navigationIdentity?: string;
    /** Reports the ordinary host-owned position after identity normalization and navigation. */
    onOrdinaryPositionChange?: (state: OrdinarySlidesPositionState) => void;
    /** Lock authored interactions and local cursor commands; trusted reading scroll stays available. */
    interactionLocked?: boolean;
    /** Exact host-owned H/V surface. Supplying any controlled prop activates fail-closed mode. */
    requestedPosition?: SlidesPosition;
    /** Nonnegative safe-integer request generation; generations may never move backwards. */
    renderGeneration?: number;
    /** Called after the current controlled iframe's parent-observed load and a Svelte tick. */
    onSettled?: (settlement: SlidesRenderSettlement) => void;
    /** Host movement at the left of the ordinary slide rail (Player Back). */
    railLeading?: Snippet;
  }

  let {
    deck,
    options = {},
    class: className = '',
    runtimeViewport = false,
    runtimeScreen,
    pageShortcuts = false,
    roomSurface = false,
    onTextCapability,
    runtimeLayout = 'fit',
    fitViewportWidth = 0,
    fitViewportHeight = 0,
    fitChromeHeight = 0,
    inspectionScale = 1,
    navigationIdentity,
    onOrdinaryPositionChange,
    interactionLocked = false,
    requestedPosition,
    renderGeneration,
    onSettled,
    railLeading,
  }: Props = $props();

  /** Matches the fluid box's CSS `aspect-ratio` — one declared deck ratio. */
  const DECK_ASPECT_RATIO = 16 / 9;
  /**
   * Floor for the fitted stage. A very short rail would otherwise compute a
   * near-zero (or zero) box and the deck would vanish; below this we keep a
   * legible deck and let the owning scrollport do what it always did.
   */
  const MIN_FITTED_WIDTH = 240;

  const fitted = $derived(
    fitViewportWidth > 0 && fitViewportHeight > 0
      ? computeAuthoringStageSize({
          contentWidth: fitViewportWidth,
          viewportHeight: fitViewportHeight,
          chromeHeight: fitChromeHeight,
          aspectRatio: DECK_ASPECT_RATIO,
          mode: 'fit',
        })
      : null
  );

  const fittedWidth = $derived.by(() => {
    if (!fitted) return 0;
    const width = Math.min(fitViewportWidth, Math.max(fitted.width, MIN_FITTED_WIDTH));
    return Number.isFinite(width) && width > 0 ? width : 0;
  });
  const fitStyle = $derived(
    fittedWidth > 0
      ? `width:${fittedWidth}px;height:${fittedWidth / DECK_ASPECT_RATIO}px;display:block;margin-inline:auto`
      : undefined
  );
  const safeInspectionScale = $derived(
    Number.isFinite(inspectionScale) && inspectionScale > 0 ? inspectionScale : 1
  );
  const inspectionSizerStyle = $derived(
    fittedWidth > 0
      ? `width:${safeInspectionScale > 1 ? safeInspectionScale * 100 : 100}%;height:${(fittedWidth / DECK_ASPECT_RATIO) * safeInspectionScale}px`
      : undefined
  );
  const inspectionStageStyle = $derived(
    fittedWidth > 0
      ? `width:${safeInspectionScale > 1 ? 100 / safeInspectionScale : 100}%;transform:scale(${safeInspectionScale});transform-origin:top left`
      : undefined
  );

  // Facilitated and preview documents stay inline; ordinary Player opts into local files.
  // SECURITY: deck markdown is untrusted. The sandbox must remain `allow-scripts`
  // WITHOUT `allow-same-origin`, top navigation, or popups. Ordinary navigation is
  // therefore host-owned: the iframe renders one selected surface while the parent
  // owns H/V position and navigation. Locked authored descendants stay inert inside
  // a trusted scroll region; content scrolling never sends a cursor command.
  interface ControlledRender {
    srcdoc: string;
    key: string;
    position: SlidesPosition;
    generation: number;
    textAvailable?: boolean;
    fitToken?: string;
    label?: string;
  }

  let measuredCanvas = $state<RoomCanvas>();
  let measuredBackdrop = $state<string>();
  const measureRoom = $derived(roomSurface);
  const roomCanvas = $derived(roomSurface ? measuredCanvas : undefined);
  // App colors win over a Scenario's page colors: the host paints the app canvas
  // behind the transparent slide when the page under it is not app paint.
  const roomBackdrop = $derived(roomCanvas ? measuredBackdrop : undefined);

  function observeRoomCanvas(frame: HTMLIFrameElement, enabled: boolean) {
    let observer: MutationObserver | undefined;
    const apply = (active: boolean) => {
      observer?.disconnect();
      if (!active) return;
      const measure = () => {
        const app = readAppCanvas(frame);
        measuredCanvas = app?.canvas;
        measuredBackdrop = app?.backdrop;
      };
      measure();
      observer = new MutationObserver(measure);
      // Appearance changes the root theme name (Light and Soft light share a class);
      // Scenario themes change the scoped style. Observe only host ancestors, never
      // authored DOM or the iframe document.
      for (let host = frame.parentElement; host; host = host.parentElement) {
        observer.observe(host, {
          attributes: true,
          attributeFilter: ['class', 'style', 'data-app-theme', 'data-preview-app-theme'],
        });
      }
    };
    apply(enabled);
    return { update: apply, destroy: () => observer?.disconnect() };
  }

  const controlledMode = $derived(
    requestedPosition !== undefined || renderGeneration !== undefined || onSettled !== undefined
  );

  function isRenderGeneration(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  }

  // Fit all is a runtime viewer choice; authoring previews never shrink content.
  const fitAllFrame = $derived(runtimeViewport && runtimeLayout === 'fit-all');

  const controlledCandidate = $derived.by((): ControlledRender | null => {
    if (!controlledMode) return null;
    if (!isSlidesPosition(requestedPosition) || !isRenderGeneration(renderGeneration)) return null;

    const position = { ...requestedPosition };
    const generation = renderGeneration;
    try {
      return {
        srcdoc: renderDeckSurfaceHtml(deck, position, {
          ...options,
          roomCanvas,
          contentInteractionLocked: interactionLocked,
          fitAll: fitAllFrame,
          surfacePolicy: 'facilitated',
          runtimeDelivery: 'inline',
        }),
        key: JSON.stringify([
          deck,
          position.horizontal,
          position.vertical,
          position.step ?? 0,
          generation,
          options,
          roomCanvas,
          interactionLocked,
          fitAllFrame,
        ]),
        position,
        generation,
      };
    } catch {
      return null;
    }
  });

  const UNSET_NAVIGATION_IDENTITY = Symbol('unset-navigation-identity');
  let ordinaryNavigationIdentity = $state<string | undefined | symbol>(UNSET_NAVIGATION_IDENTITY);
  const FIRST_SLIDE_POSITION: SlidesPosition = { horizontal: 0, vertical: 0 };
  let ordinaryAdvance = $state(false);
  function selectOrdinary(target: SlidesPosition) {
    ordinaryAdvance = advancesSlideStep(ordinaryState?.position ?? null, target);
    ordinaryPosition = { ...target };
  }
  let ordinaryPosition = $state<SlidesPosition>({ ...FIRST_SLIDE_POSITION });
  const ordinaryState = $derived.by(() => {
    if (controlledMode) return null;
    const position =
      ordinaryNavigationIdentity === navigationIdentity ? ordinaryPosition : FIRST_SLIDE_POSITION;
    return getSlidesPositionState(deck, position);
  });
  let ordinaryFrame = $state<HTMLIFrameElement>();
  // An authored link can navigate its frame and retain its WindowProxy and opaque
  // origin, but the new document cannot read the issuing srcdoc's token.
  function documentToken() {
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
  }
  const slideKeyToken = $derived(
    pageShortcuts && !interactionLocked && !controlledMode ? documentToken() : undefined
  );
  $effect(() => {
    const token = slideKeyToken;
    const frame = ordinaryFrame;
    if (!token || !frame) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.origin !== 'null' ||
        event.source !== frame.contentWindow ||
        document.activeElement !== frame ||
        event.data?.type !== 'cynario:slide-arrow' ||
        event.data.token !== token ||
        Object.keys(event.data).length !== 3 ||
        typeof event.data.key !== 'string' ||
        slideOverlayOpen()
      )
        return;
      if (Object.hasOwn(FRAME_ARROW_DIRECTIONS, event.data.key))
        navigateOrdinaryDirection(
          FRAME_ARROW_DIRECTIONS[event.data.key as keyof typeof FRAME_ARROW_DIRECTIONS]
        );
      else if (Object.hasOwn(FRAME_LINEAR_STEPS, event.data.key))
        navigateOrdinary(FRAME_LINEAR_STEPS[event.data.key as keyof typeof FRAME_LINEAR_STEPS]);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  });
  const ordinaryRender = $derived.by((): ControlledRender | null => {
    if (controlledMode || !ordinaryState) return null;
    const position = { ...ordinaryState.position };
    let textAvailable = false;
    const candidateFitToken =
      touchReader &&
      pageShortcuts &&
      runtimeViewport &&
      !interactionLocked &&
      options.runtimeDelivery === 'external'
        ? documentToken()
        : undefined;
    try {
      const srcdoc = renderDeckSurfaceHtml(deck, position, {
        ...options,
        roomCanvas,
        contentInteractionLocked: interactionLocked,
        fitAll: fitAllFrame,
        surfacePolicy: 'ordinary',
        animateStep: ordinaryAdvance && ordinaryNavigationIdentity === navigationIdentity,
        slideKeyToken,
        slideFitToken: candidateFitToken,
        onTextCapability:
          onTextCapability || candidateFitToken
            ? (v) => {
                textAvailable = v;
              }
            : undefined,
      });
      const fitToken = textAvailable ? candidateFitToken : undefined;
      return {
        srcdoc,
        fitToken,
        key: JSON.stringify([
          fitToken,
          navigationIdentity,
          deck,
          position.horizontal,
          position.vertical,
          position.step ?? 0,
          options,
          roomCanvas,
          interactionLocked,
          fitAllFrame,
        ]),
        position,
        generation: 0,
        textAvailable,
        label: `Slide ${ordinaryState.ordinal} of ${ordinaryState.total}`,
      };
    } catch {
      return null;
    }
  });

  $effect(() => {
    onTextCapability?.(ordinaryRender?.textAvailable === true);
  });

  // Double-buffered ordinary frames. A new slide document starts blank until its
  // stylesheets load, which painted the frame's own background for a few frames on
  // every switch. Keep the visible frame until the incoming one has loaded and
  // painted, then swap in one update. Only the newest render is ever pending.
  const SWAP_FALLBACK_MS = 1500;
  let shownOrdinary = $state<ControlledRender | null>(null);
  const ordinaryFrames = $derived.by((): ControlledRender[] => {
    const next = ordinaryRender;
    if (!next) return [];
    const shown = shownOrdinary;
    return shown && shown.key !== next.key ? [shown, next] : [next];
  });
  $effect(() => {
    const next = ordinaryRender;
    if (!next) shownOrdinary = null;
    else if (!shownOrdinary) shownOrdinary = next;
  });

  function showOrdinary(key: string) {
    if (ordinaryRender?.key !== key || shownOrdinary?.key === key) return;
    // Keyboard reading continues in the new slide when the old one had focus.
    const refocus = !!ordinaryFrame && document.activeElement === ordinaryFrame;
    shownOrdinary = ordinaryRender;
    if (refocus) void tick().then(() => ordinaryFrame?.focus({ preventScroll: true }));
  }

  function trackOrdinaryFrame(
    frame: HTMLIFrameElement,
    initial: { key: string; pending: boolean }
  ) {
    let key = initial.key;
    let loaded = false;
    let raf: number | undefined;
    const timer = setTimeout(() => showOrdinary(key), SWAP_FALLBACK_MS);
    const onLoad = () => {
      if (loaded) return;
      loaded = true;
      // Two host frames: the incoming document's first layout and paint are committed.
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => showOrdinary(key));
      });
    };
    frame.addEventListener('load', onLoad);
    const sync = (state: { key: string; pending: boolean }) => {
      key = state.key;
      if (!state.pending) {
        ordinaryFrame = frame;
        clearTimeout(timer);
      }
    };
    sync(initial);
    return {
      update: sync,
      destroy() {
        clearTimeout(timer);
        if (raf !== undefined) cancelAnimationFrame(raf);
        frame.removeEventListener('load', onLoad);
        if (ordinaryFrame === frame) ordinaryFrame = undefined;
      },
    };
  }

  $effect(() => {
    const identity = navigationIdentity;
    if (controlledMode) return;
    if (ordinaryNavigationIdentity === UNSET_NAVIGATION_IDENTITY) {
      ordinaryNavigationIdentity = identity;
      return;
    }
    if (ordinaryNavigationIdentity !== identity) {
      ordinaryNavigationIdentity = identity;
      ordinaryAdvance = false;
      ordinaryPosition = { ...FIRST_SLIDE_POSITION };
    }
  });

  $effect(() => {
    if (controlledMode || ordinaryState) return;
    if (getSlidesPositionState(deck, FIRST_SLIDE_POSITION)) {
      ordinaryAdvance = false;
      ordinaryPosition = { ...FIRST_SLIDE_POSITION };
    }
  });

  $effect(() => {
    const state = ordinaryState;
    const callback = onOrdinaryPositionChange;
    if (controlledMode || !state || !callback) return;
    callback({
      navigationIdentity,
      position: { ...state.position },
      isFinal: state.isFinal,
    });
  });

  function navigateOrdinary(direction: 'previous' | 'next'): void {
    if (interactionLocked) return;
    const position =
      ordinaryNavigationIdentity === navigationIdentity ? ordinaryPosition : FIRST_SLIDE_POSITION;
    const state = getSlidesPositionState(deck, position);
    const target = direction === 'previous' ? state?.previous : state?.next;
    if (target) selectOrdinary(target);
  }

  function navigateOrdinaryDirection(direction: SlidesDirection): void {
    if (interactionLocked) return;
    const position =
      ordinaryNavigationIdentity === navigationIdentity ? ordinaryPosition : FIRST_SLIDE_POSITION;
    const target = getDirectionalSlidesTarget(deck, position, direction);
    if (target) selectOrdinary(target);
  }

  function handleOrdinaryKeydown(event: KeyboardEvent): void {
    if (interactionLocked) return;
    const action = slidesKeyboardAction(event);
    if (!action) return;
    event.preventDefault();
    if (action === 'next' || action === 'previous') navigateOrdinary(action);
    else navigateOrdinaryDirection(action);
  }

  interface RuntimeSizing {
    enabled: boolean;
    layout: SlidesDisplayLayout;
    briefing: boolean;
    touch: boolean;
    fitToken?: string;
    /** Builder Preview screen box; re-measures when it is attached. */
    screen?: HTMLElement;
  }

  let touchReader = $state(false);
  let touchDock = $state<HTMLElement>();
  $effect(() => {
    if (!pageShortcuts || !runtimeViewport || !window.matchMedia) return;
    const m = window.matchMedia(SLIDES_TOUCH_QUERY);
    const sync = () => (touchReader = m.matches);
    sync();
    m.addEventListener('change', sync);
    return () => {
      m.removeEventListener('change', sync);
      touchReader = false;
    };
  });
  $effect(() => {
    const dock = touchDock;
    if (!touchReader || !dock) return;
    const root = dock.closest<HTMLElement>('[data-slides-runtime-root]');
    if (!root || typeof ResizeObserver === 'undefined') return;
    const update = () =>
      root.style.setProperty(
        '--touch-slide-dock',
        `${Math.ceil(dock.getBoundingClientRect().height)}px`
      );
    const observer = new ResizeObserver(update);
    observer.observe(dock);
    update();
    return () => {
      observer.disconnect();
      root.style.removeProperty('--touch-slide-dock');
    };
  });
  const runtimeSizing = $derived<RuntimeSizing>({
    enabled: runtimeViewport,
    touch: touchReader && pageShortcuts && !interactionLocked && !controlledMode,
    fitToken: ordinaryRender?.fitToken,
    layout: runtimeLayout,
    briefing: (options.theme ?? deck.head.theme) === BRIEFING_THEME,
    screen: runtimeScreen,
  });

  // Measure host boxes, not iframe content or browser zoom. Each ancestor contributes
  // only its trailing padding/margin and following siblings (including wrapped H/V,
  // all exit groups and host Back). Flexible empty space never counts as controls.
  // The window the Player lays out in. A Builder Preview supplies a scaled
  // screen box instead; positions and sizes are read in that box's own unscaled
  // pixels, so the same code picks the same slide size as the Player would.
  function screenMetrics() {
    const screen = runtimeScreen;
    if (!screen)
      return {
        scale: 1,
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
        scrollY: window.scrollY,
        stop: document.body as HTMLElement,
      };
    const rect = screen.getBoundingClientRect();
    const scale = screen.offsetWidth > 0 && rect.width > 0 ? rect.width / screen.offsetWidth : 1;
    return {
      scale,
      left: rect.left + screen.clientLeft * scale,
      top: rect.top + screen.clientTop * scale,
      width: screen.clientWidth,
      height: screen.clientHeight,
      scrollY: screen.scrollTop,
      stop: screen,
    };
  }

  function runtimeFrameBounds(frame: HTMLIFrameElement, root: HTMLElement) {
    const screen = screenMetrics();
    const y = (el: Element) => (el.getBoundingClientRect().top - screen.top) / screen.scale;
    const observed = new Set<HTMLElement>();
    const px = (value: string) => Number.parseFloat(value) || 0;
    let reserve = 0;
    let current: HTMLElement = frame;
    while (current !== root && current.parentElement) {
      const parent = current.parentElement;
      const style = getComputedStyle(parent);
      observed.add(parent);
      reserve += px(getComputedStyle(current).marginBottom);
      reserve += px(style.paddingBottom) + px(style.borderBottomWidth);
      let following = false;
      for (const sibling of parent.children) {
        if (!(sibling instanceof HTMLElement)) continue;
        observed.add(sibling);
        if (sibling === current) {
          following = true;
          continue;
        }
        // A swapping slide frame shares the stage cell; it is never a control below.
        if (
          !following ||
          sibling.matches('iframe.slides-frame') ||
          getComputedStyle(sibling).position === 'fixed'
        )
          continue;
        const height = sibling.getBoundingClientRect().height / screen.scale;
        if (height <= 0) continue;
        const siblingStyle = getComputedStyle(sibling);
        reserve += height + px(siblingStyle.marginTop) + px(siblingStyle.marginBottom);
        if (style.display === 'flex' || style.display === 'grid') reserve += px(style.rowGap);
      }
      current = parent;
    }

    const parent = frame.parentElement!;
    const parentStyle = getComputedStyle(parent);
    const rect = parent.getBoundingClientRect();
    const box = {
      width: rect.width / screen.scale,
      left: (rect.left - screen.left) / screen.scale,
    };
    const leftInset = px(parentStyle.paddingLeft) + px(parentStyle.borderLeftWidth);
    const rightInset = px(parentStyle.paddingRight) + px(parentStyle.borderRightWidth);
    const width = Math.min(
      box.width - leftInset - rightInset,
      screen.width - Math.max(0, box.left + leftInset)
    );
    let available = screen.height - (y(frame) + screen.scrollY);
    // Embedded Players can have a nearer outer scrollport. Its unscrolled top is
    // stable while reading: scrolling never shrinks the frame or undoes browser zoom.
    for (
      let ancestor = parent;
      ancestor && ancestor !== screen.stop;
      ancestor = ancestor.parentElement!
    ) {
      if (!/(auto|scroll)/.test(getComputedStyle(ancestor).overflowY) || ancestor.clientHeight <= 0)
        continue;
      const top = y(ancestor) + ancestor.clientTop;
      available = Math.min(
        available,
        ancestor.clientHeight - (y(frame) - top + ancestor.scrollTop)
      );
      observed.add(ancestor);
    }
    return { width, available: available - reserve, observed };
  }

  function sizeRuntimeFrame(frame: HTMLIFrameElement, config: RuntimeSizing) {
    let cleanup = () => {};
    // The ordinary frame is keyed by its document capability. Keep the last
    // measurement and navigation revocation across host-only sizing updates.
    let intrinsicHeight: number | undefined;
    let loads = 0;
    function apply(next: RuntimeSizing) {
      cleanup();
      cleanup = () => {};
      // Authoring keeps its existing fit/inspection styles and never acquires observers.
      if (!next.enabled || typeof ResizeObserver === 'undefined') return;
      const originalStyle = frame.getAttribute('style');
      const owner = frame.closest<HTMLElement>('[data-scenario-player-content]');
      const shell = frame.closest<HTMLElement>('.slides-shell');
      const root =
        frame.closest<HTMLElement>('[data-slides-runtime-root]') ?? owner ?? frame.parentElement!;
      let disposed = false;
      let queued: number | undefined;
      const onLoad = () => {
        if (++loads > 1) {
          // A link can navigate the same opaque WindowProxy.
          intrinsicHeight = undefined;
          schedule();
        }
      };
      const onHeight = (event: MessageEvent) => {
        if (
          !next.fitToken ||
          loads > 1 ||
          !frame.isConnected ||
          // The incoming frame measures itself before it is swapped in.
          ordinaryRender?.fitToken !== next.fitToken ||
          event.origin !== 'null' ||
          event.source !== frame.contentWindow
        )
          return;
        const height = readSlideHeight(event.data, next.fitToken);
        if (height === undefined || height === intrinsicHeight) return;
        intrinsicHeight = height;
        schedule();
      };
      const observed = new Set<Element>();
      const observe = (element: Element) => {
        if (observed.has(element)) return;
        observer.observe(element);
        observed.add(element);
      };
      const measure = () => {
        queued = undefined;
        if (disposed || !frame.isConnected) return;
        if (next.touch && next.fitToken) {
          const bounds = runtimeFrameBounds(frame, root);
          for (const el of bounds.observed) observe(el);
          const vv = window.visualViewport;
          const inset = vv && vv.scale === 1 ? Math.max(0, window.innerHeight - vv.height) : 0;
          // runtimeFrameBounds already reserves the root's dock padding.
          const height = `${fitTouchBriefing(bounds.width, bounds.available - inset, intrinsicHeight)}px`;
          if (frame.style.width !== '100%') frame.style.width = '100%';
          if (frame.style.aspectRatio !== 'auto') frame.style.aspectRatio = 'auto';
          if (frame.style.height !== height) frame.style.height = height;
        } else if (next.layout === 'fit' || next.layout === 'fit-all' || next.touch) {
          const bounds = runtimeFrameBounds(frame, root);
          for (const element of bounds.observed) observe(element);
          const size =
            next.layout === 'fit-all' && !next.touch
              ? computeRuntimeFitAllFrame(bounds.width, bounds.available)
              : computeRuntimeSlideFit(bounds.width, bounds.available);
          if (!size) return;
          frame.style.width = `${size.width}px`;
          frame.style.height = `${size.height}px`;
          frame.style.marginInline = 'auto';
          frame.style.aspectRatio = next.layout === 'fit-all' && !next.touch ? 'auto' : '16 / 9';
          // The control row spans the slide, not the page, so Back, the arrows and
          // the shortcuts sit under the slide's own edges on any screen width.
          shell?.style.setProperty('--slides-rail-width', `${Math.round(size.width)}px`);
        } else {
          // Opt-in readable framing, including briefing auto-height.
          const nav = frame
            .closest('.slides-shell')
            ?.querySelector<HTMLElement>('[data-slides-navigation]');
          const exits = owner?.querySelector<HTMLElement>(
            '[data-decision-choice-band], [data-standard-affordance]'
          );
          const screen = screenMetrics();
          const reserve =
            (nav ? nav.getBoundingClientRect().height / screen.scale + 12 : 0) +
            (exits ? exits.getBoundingClientRect().height / screen.scale : 0) +
            32;
          const available = Math.max(
            240,
            screen.height -
              ((frame.getBoundingClientRect().top - screen.top) / screen.scale + screen.scrollY) -
              reserve
          );
          // Fill page: briefing surfaces take every available row; stock decks stop
          // at their own 16:9 height so a short window never stretches them.
          const height = next.briefing
            ? available
            : Math.min(frame.clientWidth / DECK_ASPECT_RATIO, available);
          frame.style.height = `${Math.round(height)}px`;
          frame.style.aspectRatio = 'auto';
          if (nav) observe(nav);
          if (exits) observe(exits);
        }
        if (frame.style.display !== 'block') frame.style.display = 'block';
      };
      const schedule = () => {
        if (!disposed && queued === undefined) queued = requestAnimationFrame(measure);
      };
      const observer = new ResizeObserver(schedule);
      if (next.fitToken) {
        window.addEventListener('message', onHeight);
        frame.addEventListener('load', onLoad);
      }
      observe(root);
      observe(owner ?? frame.parentElement!);
      if (next.screen) observe(next.screen);
      // Exit groups can appear on the last H/V position without changing the outer box.
      const mutations = new MutationObserver(schedule);
      mutations.observe(root, { childList: true, subtree: true });
      window.addEventListener('resize', schedule);
      window.visualViewport?.addEventListener('resize', schedule);
      document.fonts?.addEventListener('loadingdone', schedule);
      void document.fonts?.ready.then(schedule);
      schedule();
      cleanup = () => {
        disposed = true;
        if (queued !== undefined) cancelAnimationFrame(queued);
        observer.disconnect();
        mutations.disconnect();
        window.removeEventListener('message', onHeight);
        frame.removeEventListener('load', onLoad);
        window.removeEventListener('resize', schedule);
        window.visualViewport?.removeEventListener('resize', schedule);
        document.fonts?.removeEventListener('loadingdone', schedule);
        shell?.style.removeProperty('--slides-rail-width');
        if (originalStyle === null) frame.removeAttribute('style');
        else frame.setAttribute('style', originalStyle);
      };
    }
    apply(config);
    return { update: apply, destroy: () => cleanup() };
  }

  let highestRenderGeneration = -1;
  let controlledRender = $state<ControlledRender | null>(null);
  $effect(() => {
    const candidate = controlledCandidate;
    if (!candidate || candidate.generation < highestRenderGeneration) {
      controlledRender = null;
      return;
    }
    highestRenderGeneration = candidate.generation;
    controlledRender = candidate;
  });

  let currentControlledFrame = $state<HTMLIFrameElement | undefined>();
  let settlementAttempt:
    | {
        frame: HTMLIFrameElement;
        key: string;
        generation: number;
      }
    | undefined;
  let settledKey: string | undefined;
  let controlledProgress = $state.raw<{ deck: Deck; position: SlidesPosition }>();

  async function settleControlledRender(
    event: Event,
    request: ControlledRender | null
  ): Promise<void> {
    if (!request) return;
    const frame = event.currentTarget;
    if (!(frame instanceof HTMLIFrameElement) || frame !== currentControlledFrame) return;
    if (controlledRender?.key !== request.key) return;
    if (settledKey === request.key) return;
    if (
      settlementAttempt?.frame === frame &&
      settlementAttempt.key === request.key &&
      settlementAttempt.generation === request.generation
    ) {
      return;
    }

    const attempt = { frame, key: request.key, generation: request.generation };
    const position = { ...request.position };
    const generation = request.generation;
    settlementAttempt = attempt;

    await tick();

    if (settlementAttempt !== attempt) return;
    if (frame !== currentControlledFrame || controlledRender?.key !== request.key) {
      settlementAttempt = undefined;
      return;
    }

    settlementAttempt = undefined;
    if (settledKey === request.key) return;
    settledKey = request.key;
    controlledProgress = { deck, position: { ...position } };
    onSettled?.({ position: { ...position }, generation });
  }
</script>

{#if controlledMode}
  {#if controlledRender}
    {#key controlledRender.key}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <iframe
        use:observeRoomCanvas={measureRoom}
        data-app-colors={roomCanvas ? '' : undefined}
        style:--slides-app-backdrop={roomBackdrop}
        use:sizeRuntimeFrame={runtimeSizing}
        bind:this={currentControlledFrame}
        srcdoc={controlledRender.srcdoc}
        title="Slide deck"
        class="slides-frame {className}"
        style={fitStyle}
        sandbox="allow-scripts"
        data-runtime-slide-layout={runtimeViewport ? runtimeLayout : undefined}
        referrerpolicy="no-referrer"
        loading="lazy"
        tabindex={0}
        data-readonly-scroll={interactionLocked ? '' : undefined}
        data-interaction-locked={interactionLocked ? '' : undefined}
        onload={(event) => settleControlledRender(event, controlledRender)}
      ></iframe>
    {/key}
    {#if runtimeViewport && controlledProgress?.deck === deck}
      <SlidesNavigation {deck} position={controlledProgress.position} progressOnly />
    {/if}
  {/if}
{:else if ordinaryRender && ordinaryState}
  <section class="slides-shell {className}" aria-label="Slide deck">
    <!-- Keep H/V keyboard navigation on the trusted host stage. When unlocked,
         the opaque iframe remains available to assistive technology and pointer
         interaction so authored links and native media controls still work. -->
    <div class="slides-inspection-sizer" style={inspectionSizerStyle} data-slides-inspection-sizer>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="slides-stage"
        style={inspectionStageStyle}
        role="group"
        aria-label={`Slide ${ordinaryState.ordinal} of ${ordinaryState.total}`}
        tabindex={interactionLocked ? -1 : 0}
        data-slides-stage
        onkeydown={handleOrdinaryKeydown}
      >
        {#each ordinaryFrames as entry (entry.key)}
          {@const pending = entry.key !== shownOrdinary?.key}
          <!-- The incoming slide loads hidden in the same stage cell and replaces
               the visible one only after it has loaded, so a switch never paints
               an empty frame. -->
          <iframe
            use:observeRoomCanvas={measureRoom}
            data-app-colors={roomCanvas ? '' : undefined}
            style:--slides-app-backdrop={roomBackdrop}
            use:sizeRuntimeFrame={{ ...runtimeSizing, fitToken: entry.fitToken }}
            use:trackOrdinaryFrame={{ key: entry.key, pending }}
            srcdoc={entry.srcdoc}
            title={entry.label ?? `Slide ${ordinaryState.ordinal} of ${ordinaryState.total}`}
            class="slides-frame"
            class:slides-frame-pending={pending}
            style={fitStyle}
            sandbox="allow-scripts"
            data-runtime-slide-layout={runtimeViewport ? runtimeLayout : undefined}
            referrerpolicy="no-referrer"
            loading="lazy"
            tabindex={pending ? -1 : 0}
            aria-hidden={pending ? 'true' : undefined}
            inert={pending}
            data-readonly-scroll={interactionLocked ? '' : undefined}
            data-host-controlled={pending ? undefined : ''}
            data-slide-frame-pending={pending ? '' : undefined}
            data-interaction-locked={interactionLocked ? '' : undefined}
          ></iframe>
        {/each}
      </div>
    </div>
    <SlidesNavigation
      docked={touchReader}
      bind:navElement={touchDock}
      leading={railLeading}
      {deck}
      position={ordinaryState.position}
      disabled={interactionLocked}
      {pageShortcuts}
      onSelect={(target) => {
        if (!interactionLocked) selectOrdinary(target);
      }}
    />
  </section>
{/if}

<style>
  :global([data-slides-runtime-root]:has(.touch-dock)) {
    padding-bottom: var(--touch-slide-dock, 48px);
  }
  :global(.cy-presentation-track.room-stage:has(.touch-dock)) {
    container-type: normal;
  }
  .slides-shell {
    min-width: 0;
    max-width: 100%;
  }

  .slides-inspection-sizer {
    min-width: 0;
    overflow: visible;
  }

  .slides-stage {
    position: relative;
    min-width: 0;
    border-radius: 0.5rem;
  }

  /* The incoming frame overlays the visible one, unpainted and out of flow, so
     loading it never changes the stage height. */
  .slides-frame-pending {
    position: absolute;
    inset: 0 auto auto 0;
    opacity: 0;
    pointer-events: none;
  }

  .slides-stage:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.45);
    outline-offset: 3px;
  }

  .slides-frame {
    width: 100%;
    max-width: 100%;
    aspect-ratio: 16 / 9;
    border: 0;
    border-radius: 0.5rem;
    background: #111827;
  }

  /* App colors: the slide document paints no background, so the app page shows through. */
  .slides-frame[data-app-colors] {
    background: var(--slides-app-backdrop, transparent);
  }

  /* Locked frames expose only their trusted scroll region; authored children are inert. */
  .slides-frame[data-readonly-scroll] {
    pointer-events: auto;
  }
</style>
