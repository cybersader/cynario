/**
 * Measured AVAILABLE SPACE for the presentation track.
 *
 * The whole point of this module is what it refuses to measure. A media stage
 * sized from a measurement of its own subtree is a resize feedback loop: cap the
 * stage from a box that contains the stage and the cap chases its own tail.
 *
 * An absolutely positioned, zero-content probe pinned to the canvas inset is not
 * enough on its own to break that loop. The probe adds nothing to its parent's
 * height, but the parent it reports is an ANCESTOR of the media stage, and the
 * player mounts that canvas under an auto-height root — so when the canvas is
 * content-driven the probe's own height contains the media after all.
 *
 * So the HEIGHT is never taken from the probe's box. It is bounded by two
 * media-independent edges:
 *
 *  1. the VIEWPORT the app was given (inside a SCORM iframe that is the iframe's
 *     own viewport, which is exactly the space the activity owns); and
 *  2. the nearest BOUNDED CLIP ancestor — a scrolling or clipping pane whose own
 *     height is not set by its content — when there is one. Without this the cap
 *     overestimates every nested fixed-height pane shorter than the viewport, and
 *     authored media is free to exceed the pane it actually sits in.
 *
 * Both edges are read in viewport coordinates and so both move when the page or
 * the pane scrolls, which is why a scroll listener is attached alongside resize.
 *
 * The one place feedback could re-enter is the clip's own height, so it is pinned:
 *
 *  - A pane only QUALIFIES as a clip while its scrollable content is taller than
 *    its padding box. A box whose height is set by its content can never be in
 *    that state, so an auto-height ancestor is never adopted, and qualification
 *    is latched once won (re-testing it after the cap applies is exactly the
 *    oscillation this must not have).
 *  - Its usable HEIGHT is then frozen and re-read only when a media-independent
 *    signal changes: the window's size, the pane's own BORDER-BOX width, or the
 *    pane's own BORDER-BOX height while the pane is still demonstrably
 *    overflowing. The cap can only ever change heights INSIDE the pane, and a
 *    pane that still overflows is still bounded by something other than its
 *    content, so its outer height at that moment is a fact about its host and
 *    not an echo of a cap published earlier. A horizontal scrollbar appearing
 *    inside the pane shrinks its `clientHeight` without moving its border box, so
 *    that case stays frozen rather than becoming a second feedback route, and a
 *    pane that has STOPPED overflowing is never re-read at all — its height may
 *    now be content-driven, which is exactly the output this must not adopt.
 *    Its POSITION is re-read every time, because scrolling moves it and scrolling
 *    is not something the cap can cause.
 *
 * The WIDTH still comes from the probe, because a width is never derived from
 * media height and so closes no loop.
 *
 * What is left over after those two edges is not all the stage's to take. The
 * track has its own block padding, the Scene's title sits above the stage, and
 * the player's control bar is a sibling BELOW it — so "available space" has to
 * mean the space left once the non-media chrome is reserved, or a `fill` stage
 * pushes its own controls off the bottom of the frame. That reservation is
 * MEASURED (`mediaChromeReservationPx`), from a stage POSITION and from boxes
 * that are not the stage, and frozen on the same media-independent signature as
 * the clip bound. `DEFAULT_MEDIA_CHROME_ALLOWANCE_PX` survives only as the
 * fallback for a surface with no stage to measure.
 *
 * Nothing here claims to control an LMS-owned outer frame.
 */

export interface AvailableSpace {
  /** CSS pixels. 0 means "not measured yet" and must be treated as unknown, never as a cap. */
  width: number;
  height: number;
}

export const EMPTY_AVAILABLE_SPACE: AvailableSpace = { width: 0, height: 0 };

/**
 * FALLBACK room kept around a media stage when the real chrome cannot be
 * measured, in CSS pixels.
 *
 * The probe is pinned to the canvas INSET, outside the presentation track, so a
 * measurement from the probe's top edge does not account for the track's own
 * block padding. At the product's relaxed density that padding is `1.5rem` top
 * and bottom (see `presentationStyle.ts`), i.e. 24 + 24 CSS pixels, which is
 * what this reserves.
 *
 * That is ALL it reserves, and it is why it is only a fallback. A `fill` stage
 * capped at `viewport - 48` ends 24px above the fold with its own control bar
 * still to come, so the bar lands below the fold at every viewport, and any
 * content between the track's top padding and the stage (the Scene title) pushes
 * the stage down by that much again. Where the real chrome IS measurable,
 * `mediaChromeReservationPx` is used instead; this constant stands only for a
 * surface with no media stage to measure.
 */
export const DEFAULT_MEDIA_CHROME_ALLOWANCE_PX = 48;

/** Read-only DOM hooks the reservation measures. Nothing here is ever written. */
export const MEDIA_STAGE_SELECTOR = '[data-presentation-media-stage]';
export const PLAYER_CONTROLS_SELECTOR = '[data-video-player-controls]';
export const PRESENTATION_TRACK_SELECTOR = '.cy-presentation-track';

/**
 * The non-media chrome around a stage, decomposed so every term can be shown to
 * be media-INDEPENDENT on its own.
 */
export interface MediaChromeParts {
  /**
   * Probe top edge → media stage top edge. Everything above the stage inside the
   * canvas: the track's own top padding and any Scene content that precedes the
   * stage. A box's distance from the top of its container is a function of what
   * sits ABOVE it, never of its own height, so this does not close a loop.
   * `null` when there is no stage to measure.
   */
  stageOffsetPx: number | null;
  /** The player's own control bar, border-box height. 0 when it renders none. */
  controlsHeightPx: number;
  /** The row gap between the stage and that bar — a CSS constant, not a layout result. */
  controlsGapPx: number;
  /** The track's own bottom padding. */
  trackPaddingBottomPx: number;
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * The room that must be kept for everything in the track that is NOT the media
 * stage, in CSS pixels.
 *
 * Pure, so the arithmetic is pinned by a test in a runtime with no layout engine.
 * The stage's own HEIGHT appears in none of the inputs, which is the property the
 * reservation has to have: the whole module exists to size the stage from
 * measurements the stage cannot influence.
 *
 * Falls back to `fallbackPx` when there is no stage, because a surface with no
 * media stage has no stage chrome to measure and the pre-existing constant is
 * then the honest answer.
 */
export function mediaChromeReservationPx(
  parts: MediaChromeParts | null | undefined,
  fallbackPx = DEFAULT_MEDIA_CHROME_ALLOWANCE_PX
): number {
  if (!parts) return nonNegative(fallbackPx);
  const offset = parts.stageOffsetPx;
  if (offset === null || !Number.isFinite(offset)) return nonNegative(fallbackPx);
  const controls = nonNegative(parts.controlsHeightPx);
  // A gap only exists between two boxes, so it is reserved only when the bar is.
  const gap = controls > 0 ? nonNegative(parts.controlsGapPx) : 0;
  return Math.round(
    Math.max(0, nonNegative(offset) + controls + gap + nonNegative(parts.trackPaddingBottomPx))
  );
}

export interface AvailableSpaceOptions {
  /** Republish threshold, in CSS pixels. */
  epsilon?: number;
  /**
   * Fixed chrome to reserve, overriding the measured reservation entirely. Left
   * unset in the product: the real chrome is measured. A caller that sets it is
   * asking for a constant and gets exactly that.
   */
  chromeAllowancePx?: number;
}

/** A bounded clip ancestor, in viewport coordinates (padding box edges). */
export interface AvailableSpaceClip {
  top: number;
  bottom: number;
}

function safe(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Normalize one measurement. A hidden container, a zero-height frame, an
 * SSR render and a `NaN` from a detached node all collapse to 0, which callers
 * read as "unknown" and answer with no cap at all.
 */
export function normalizeAvailableSpace(
  rect: { width: number; height: number } | null | undefined
): AvailableSpace {
  if (!rect) return EMPTY_AVAILABLE_SPACE;
  return { width: safe(rect.width), height: safe(rect.height) };
}

/**
 * Has the measurement changed enough to be worth republishing? Sub-pixel churn
 * from browser zoom or a scrollbar appearing would otherwise rewrite the style
 * string on every frame.
 */
export function availableSpaceChanged(
  previous: AvailableSpace,
  next: AvailableSpace,
  epsilon = 1
): boolean {
  return (
    Math.abs(previous.width - next.width) >= epsilon ||
    Math.abs(previous.height - next.height) >= epsilon
  );
}

/**
 * The available space implied by a probe box inside a viewport of
 * `viewportHeight`, optionally further bounded by a clip ancestor.
 *
 * Pure, and pure on purpose: this is the one place the "cannot be influenced by
 * the media it sizes" property lives, so it can be pinned by a test in a runtime
 * with no layout engine at all. The media stage appears in NONE of the inputs —
 * only the probe's width, the probe's distance from the top of the viewport, the
 * viewport's own height, and a clip's own edges.
 *
 * A probe scrolled above the viewport top reports a negative `top`; clamping it
 * to 0 caps the answer at the full viewport rather than inventing space beyond
 * it. A probe scrolled above a CLIP's top is clamped to the clip's top for the
 * same reason. An unknown or non-positive viewport yields height 0, which every
 * caller reads as "unknown" and answers with no cap at all.
 */
export function availableSpaceFromProbe(
  rect: { width: number; top?: number } | null | undefined,
  viewportHeight: number | null | undefined,
  clip?: AvailableSpaceClip | null,
  chromeAllowancePx = 0
): AvailableSpace {
  if (!rect) return EMPTY_AVAILABLE_SPACE;
  const width = safe(rect.width);
  const viewport = safe(typeof viewportHeight === 'number' ? viewportHeight : 0);
  if (viewport === 0) return { width, height: 0 };
  let top = Number.isFinite(rect.top) ? Math.max(0, rect.top as number) : 0;
  let bottom = viewport;
  if (clip) {
    if (Number.isFinite(clip.bottom)) bottom = Math.min(bottom, clip.bottom);
    if (Number.isFinite(clip.top)) top = Math.max(top, clip.top);
  }
  const allowance =
    Number.isFinite(chromeAllowancePx) && chromeAllowancePx > 0 ? chromeAllowancePx : 0;
  return { width, height: Math.max(0, bottom - top - allowance) };
}

/** The viewport height the app was given, or 0 where there is no DOM. */
function viewportHeight(): number {
  if (typeof window === 'undefined') return 0;
  const inner = window.innerHeight;
  const client = window.document?.documentElement?.clientHeight;
  return safe(typeof inner === 'number' && inner > 0 ? inner : (client ?? 0));
}

/** Overflow values that establish a clip/scrollport on the block axis. */
const CLIPPING_OVERFLOW = new Set(['auto', 'scroll', 'hidden', 'clip', 'overlay']);

/**
 * The nearest ancestor that both CLIPS on the block axis and is demonstrably not
 * sized by its own content.
 *
 * "Not sized by its own content" is established by the only signal that cannot
 * lie about it: its scrollable content is taller than its padding box. An
 * auto-height box grows to fit, so it can never report that; a fixed-height or
 * flex-constrained pane reports it as soon as anything overflows. An ancestor
 * that clips but is content-sized is skipped rather than adopted — it constrains
 * nothing, and adopting it would hand the cap its own output.
 */
export function findBoundedScrollport(probe: HTMLElement | null | undefined): HTMLElement | null {
  if (!probe || typeof document === 'undefined') return null;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null;
  let node = probe.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    let overflowY = '';
    try {
      overflowY = window.getComputedStyle(node).overflowY;
    } catch {
      overflowY = '';
    }
    if (CLIPPING_OVERFLOW.has(overflowY) && node.scrollHeight - node.clientHeight > 1) return node;
    node = node.parentElement;
  }
  return null;
}

interface ClipBound {
  /** Border-box width and the window size this height was captured at. */
  signature: string;
  /** Border-box height at capture, or null where it could not be read. */
  outerHeight: number | null;
  /** Distance from the element's border-box top to its padding-box top. */
  borderTop: number;
  /** Frozen padding-box height. */
  height: number;
}

function clipSignature(element: HTMLElement): string {
  const width = Math.round(element.getBoundingClientRect().width);
  const w = typeof window === 'undefined' ? 0 : Math.round(window.innerWidth || 0);
  const h = typeof window === 'undefined' ? 0 : Math.round(window.innerHeight || 0);
  return `${w}x${h}|${width}`;
}

/** The pane's own border-box height, or null where the runtime cannot report one. */
function clipOuterHeight(element: HTMLElement): number | null {
  const height = element.getBoundingClientRect().height;
  return Number.isFinite(height) ? Math.round(height) : null;
}

/** Is the pane STILL bounded by something other than its own content? */
function clipStillOverflows(element: HTMLElement): boolean {
  return element.scrollHeight - element.clientHeight > 1;
}

function captureClipBound(element: HTMLElement): ClipBound {
  let borderTop = 0;
  try {
    borderTop = Number.parseFloat(window.getComputedStyle(element).borderTopWidth) || 0;
  } catch {
    borderTop = 0;
  }
  return {
    signature: clipSignature(element),
    outerHeight: clipOuterHeight(element),
    borderTop,
    height: element.clientHeight,
  };
}

/** One computed length in CSS pixels, or 0 where the runtime cannot report it. */
function computedPx(element: HTMLElement, property: 'rowGap' | 'paddingBottom'): number {
  try {
    const raw = window.getComputedStyle(element)[property];
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Measure the non-media chrome around the stage the probe's canvas contains.
 *
 * Every read is either a POSITION (the stage's top edge, which only what is above
 * it can move) or a box that is not the stage (the control bar, the track's
 * padding). The stage's height is never read. `null` means there is no stage on
 * this surface, so there is no stage chrome and the fallback stands.
 */
export function readMediaChromeParts(
  probe: HTMLElement | null | undefined
): MediaChromeParts | null {
  if (!probe || typeof document === 'undefined') return null;
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return null;
  const root = probe.parentElement;
  if (!root) return null;
  const stage = root.querySelector(MEDIA_STAGE_SELECTOR);
  if (!(stage instanceof HTMLElement)) return null;

  const probeTop = probe.getBoundingClientRect().top;
  const stageTop = stage.getBoundingClientRect().top;
  const stageOffsetPx =
    Number.isFinite(probeTop) && Number.isFinite(stageTop) ? stageTop - probeTop : null;

  let controlsHeightPx = 0;
  let controlsGapPx = 0;
  const controls = root.querySelector(PLAYER_CONTROLS_SELECTOR);
  if (controls instanceof HTMLElement) {
    const height = controls.getBoundingClientRect().height;
    controlsHeightPx = Number.isFinite(height) ? height : 0;
    // The gap belongs to the bar's own flex parent, which is the surface the stage
    // and the bar share. It is a declared constant, so reading it is not a layout
    // result that the cap could have produced.
    if (controls.parentElement) controlsGapPx = computedPx(controls.parentElement, 'rowGap');
  }

  const track = root.querySelector(PRESENTATION_TRACK_SELECTOR);
  const trackPaddingBottomPx =
    track instanceof HTMLElement ? computedPx(track, 'paddingBottom') : 0;

  return { stageOffsetPx, controlsHeightPx, controlsGapPx, trackPaddingBottomPx };
}

/**
 * The two elements the reservation is a measurement OF, by identity.
 *
 * Existence is what the freeze signature can encode; identity is what it cannot.
 * A stage swapped for another stage leaves every term of that signature untouched
 * — same window, same probe width, a stage still exists, a bar still exists — so
 * the reservation taken for the element that has already gone would stand. Holding
 * the elements themselves makes "the thing I measured is still the thing that is
 * there" answerable, and answerable without reading a single box.
 */
interface MediaChromeHosts {
  stage: Element | null;
  controls: Element | null;
}

function readMediaChromeHosts(probe: HTMLElement): MediaChromeHosts {
  const root = probe.parentElement;
  return {
    stage: root?.querySelector(MEDIA_STAGE_SELECTOR) ?? null,
    controls: root?.querySelector(PLAYER_CONTROLS_SELECTOR) ?? null,
  };
}

/**
 * Observe a probe element and report the available space whenever it meaningfully
 * changes.
 *
 * Returns a teardown that disconnects every observer and removes every listener.
 * Degrades to a single synchronous measurement where `ResizeObserver` is absent,
 * and to a no-op where there is no DOM at all, so SSR and older runtimes keep
 * today's uncapped layout rather than throwing.
 *
 * The first measurement is synchronous so the first paint is already capped;
 * every later one is coalesced onto an animation frame, so a scroll or a resize
 * storm costs one measurement per frame and not one per event.
 */
export function observeAvailableSpace(
  probe: HTMLElement | null | undefined,
  onChange: (space: AvailableSpace) => void,
  options: AvailableSpaceOptions = {}
): () => void {
  if (!probe || typeof probe.getBoundingClientRect !== 'function') return () => {};

  const epsilon = options.epsilon ?? 1;
  const fixedAllowance = options.chromeAllowancePx;

  let current = EMPTY_AVAILABLE_SPACE;
  let clipElement: HTMLElement | null = null;
  let clipBound: ClipBound | null = null;
  let observer: ResizeObserver | null = null;
  let disposed = false;
  let chrome: number | null = null;
  let chromeSignature: string | null = null;
  let chromeHosts: MediaChromeHosts = { stage: null, controls: null };
  let mutations: MutationObserver | null = null;

  /**
   * The chrome reservation, FROZEN against the same discipline the clip bound uses.
   *
   * Each term is media-independent on its own, so re-reading them every frame would
   * already be safe. Freezing them anyway means the published cap is, within one
   * signature, a pure function of the window, the pane and the probe — there is no
   * frame on which a cap could be derived from a layout a previous cap produced,
   * however the markup above the stage is later rearranged.
   *
   * The signature carries the window size, the probe's width (which is the pane's
   * width, so a pane resize re-reads) and whether a stage and a bar exist at all —
   * so a consent-gated Scene that has no stage yet, and a bar that mounts a frame
   * later, both recapture instead of keeping a reservation taken before they
   * existed.
   */
  const readChrome = (): number => {
    if (typeof fixedAllowance === 'number') return nonNegative(fixedAllowance);
    const root = probe.parentElement;
    const hasStage = !!root?.querySelector(MEDIA_STAGE_SELECTOR);
    const hasControls = !!root?.querySelector(PLAYER_CONTROLS_SELECTOR);
    const width = Math.round(probe.getBoundingClientRect().width || 0);
    const w = typeof window === 'undefined' ? 0 : Math.round(window.innerWidth || 0);
    const h = typeof window === 'undefined' ? 0 : Math.round(window.innerHeight || 0);
    const signature = `${w}x${h}|${width}|${hasStage ? 1 : 0}|${hasControls ? 1 : 0}`;
    if (chrome === null || chromeSignature !== signature) {
      chrome = mediaChromeReservationPx(readMediaChromeParts(probe));
      chromeSignature = signature;
    }
    return chrome;
  };

  /**
   * Has the thing the reservation describes been MOUNTED, REMOVED or REPLACED?
   *
   * Only the two host elements are compared, and only by identity — no box is
   * read, so this cannot be the route a cap re-enters by. A caller that gets
   * `true` has learned that the frozen reservation now describes a surface that no
   * longer exists, so the freeze is dropped here rather than left for the
   * signature to notice: the signature can see that a stage EXISTS and never which
   * stage it is.
   *
   * Everything else that happens inside a canvas — a caption, a tooltip, a
   * transition wrapper, a slide changing — answers `false` and costs one
   * `querySelector` pair and no measurement at all.
   */
  const chromeHostsChanged = (): boolean => {
    const next = readMediaChromeHosts(probe);
    if (next.stage === chromeHosts.stage && next.controls === chromeHosts.controls) return false;
    chromeHosts = next;
    chrome = null;
    chromeSignature = null;
    return true;
  };

  const readClip = (): AvailableSpaceClip | null => {
    // Latched: once a pane has proven it is bounded, it stays the clip. Re-testing
    // it after a cap is in force is what would oscillate. A pane that is not yet
    // overflowing (media still loading) simply is not adopted yet, so the search
    // repeats until one qualifies and is then observed in its own right.
    if (!clipElement) {
      clipElement = findBoundedScrollport(probe);
      if (clipElement) observer?.observe(clipElement);
    }
    if (!clipElement || !clipElement.isConnected) return null;
    const signature = clipSignature(clipElement);
    // A pane can be shortened by its HOST with the window and the pane's own width
    // both unchanged: a facilitator panel collapsing, a sibling toolbar appearing, a
    // split pane dragged, an LMS chrome band unfolding. The window-plus-width
    // signature cannot see any of those, so the frozen height outlived the pane and
    // the published cap kept describing space the Scene no longer had. The outer
    // height is only trusted while the pane still overflows: a pane that has stopped
    // overflowing may have become content-sized, and its height could then be the
    // cap's own output coming back.
    const outerHeight = clipOuterHeight(clipElement);
    const externallyResized =
      clipBound !== null &&
      outerHeight !== null &&
      clipBound.outerHeight !== null &&
      clipBound.outerHeight !== outerHeight &&
      clipStillOverflows(clipElement);
    if (!clipBound || clipBound.signature !== signature || externallyResized)
      clipBound = captureClipBound(clipElement);
    const rect = clipElement.getBoundingClientRect();
    const top = rect.top + clipBound.borderTop;
    return { top, bottom: top + clipBound.height };
  };

  const measure = () => {
    if (disposed) return;
    const next = availableSpaceFromProbe(
      probe.getBoundingClientRect(),
      viewportHeight(),
      readClip(),
      readChrome()
    );
    if (!availableSpaceChanged(current, next, epsilon)) return;
    current = next;
    onChange(next);
  };

  let frame: number | null = null;
  const canSchedule =
    typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function';
  const schedule = () => {
    if (disposed) return;
    if (!canSchedule) {
      measure();
      return;
    }
    if (frame !== null) return;
    frame = requestAnimationFrame(() => {
      frame = null;
      measure();
    });
  };

  measure();

  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (hasWindow) {
    window.addEventListener('resize', schedule);
    // Capture phase: a nested pane's scroll does not bubble to the window, and
    // both edges this module reads are in viewport coordinates.
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
  }

  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(schedule);
    observer.observe(probe);
    if (clipElement) observer.observe(clipElement);
  }

  /**
   * The signal every observer above is blind to: the stage came into EXISTENCE.
   *
   * A learner moving from a pre-media screen into a video Scene changes no window
   * size, scrolls nothing, and need not move the probe's own box by a single pixel
   * — the probe is pinned to the canvas inset, and a canvas that already filled its
   * host still fills it. So on a surface tall enough that nothing overflows, NONE of
   * resize, scroll or `ResizeObserver` fires, and a reservation frozen before the
   * stage existed stood for the rest of the session: the fallback allowance, with
   * the control bar's own room never reserved. That is the defect this watch closes
   * (pinned in `availableSpace.test.ts`, "late media stage discovery").
   *
   * It is deliberately the narrowest observation that can see it:
   *
   *  - `childList` and `subtree` ONLY. A published cap is written as a style, and an
   *    attribute mutation is not subscribed to, so the cap cannot become its own
   *    trigger. Neither can a text edit.
   *  - Every batch is filtered through `chromeHostsChanged()`, so churn that is not
   *    one of the two host elements schedules nothing, and a cap that rearranges
   *    content inside the stage is inert even as a `childList` record.
   *  - It schedules the same coalesced frame everything else does, so a burst of
   *    records costs one measurement, and it is torn down with the rest.
   *
   * The reservation's own INPUTS are still frozen per signature; this only says
   * when the thing being reserved for has changed. A bar that is already mounted
   * and later changes HEIGHT is a different question and is not claimed here.
   */
  const chromeRoot = probe.parentElement;
  if (chromeRoot && typeof MutationObserver !== 'undefined') {
    chromeHosts = readMediaChromeHosts(probe);
    mutations = new MutationObserver(() => {
      if (disposed) return;
      if (!chromeHostsChanged()) return;
      schedule();
    });
    mutations.observe(chromeRoot, { childList: true, subtree: true });
  }

  return () => {
    disposed = true;
    if (frame !== null && canSchedule) cancelAnimationFrame(frame);
    frame = null;
    observer?.disconnect();
    observer = null;
    mutations?.disconnect();
    mutations = null;
    if (hasWindow) {
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, { capture: true } as EventListenerOptions);
    }
    clipElement = null;
    clipBound = null;
    chrome = null;
    chromeSignature = null;
    chromeHosts = { stage: null, controls: null };
  };
}
