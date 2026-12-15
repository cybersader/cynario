import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
  EMPTY_AVAILABLE_SPACE,
  availableSpaceChanged,
  availableSpaceFromProbe,
  findBoundedScrollport,
  mediaChromeReservationPx,
  normalizeAvailableSpace,
  observeAvailableSpace,
  readMediaChromeParts,
} from './availableSpace';

/** A probe that reports the given boxes in order, repeating the last one. */
function probeWith(rects: { width: number; top?: number }[]): HTMLElement {
  const element = document.createElement('div');
  let index = 0;
  element.getBoundingClientRect = (() =>
    (rects[Math.min(index++, rects.length - 1)] ?? { width: 0, top: 0 }) as DOMRect) as never;
  return element;
}

const originalViewport = Object.getOwnPropertyDescriptor(window, 'innerHeight');

function withViewport(height: number): void {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

afterEach(() => {
  if (originalViewport) Object.defineProperty(window, 'innerHeight', originalViewport);
  vi.restoreAllMocks();
});

describe('available space measurement', () => {
  it('treats an unmeasurable box as unknown rather than as a zero cap', () => {
    expect(normalizeAvailableSpace(null)).toEqual(EMPTY_AVAILABLE_SPACE);
    expect(normalizeAvailableSpace({ width: Number.NaN, height: 0 })).toEqual(
      EMPTY_AVAILABLE_SPACE
    );
    expect(normalizeAvailableSpace({ width: -10, height: Number.POSITIVE_INFINITY })).toEqual(
      EMPTY_AVAILABLE_SPACE
    );
    expect(normalizeAvailableSpace({ width: 640, height: 480 })).toEqual({
      width: 640,
      height: 480,
    });
  });

  it('ignores sub-pixel churn so a scrollbar cannot rewrite the style every frame', () => {
    expect(availableSpaceChanged({ width: 100, height: 100 }, { width: 100.4, height: 100 })).toBe(
      false
    );
    expect(availableSpaceChanged({ width: 100, height: 100 }, { width: 100, height: 101 })).toBe(
      true
    );
  });

  it('publishes the first measurement and tears down cleanly', () => {
    // RE-SPEC (repair A): the observed answer reserves chrome the probe sits outside
    // of. 900 - 120 - 48 = 732. With no media stage under the probe there is no stage
    // chrome to measure, so this is the FALLBACK reservation — the track's own block
    // padding and nothing else. The measured reservation, which is what a `fill`
    // stage is actually sized against, is pinned in its own block below.
    withViewport(900);
    const onChange = vi.fn();
    const stop = observeAvailableSpace(probeWith([{ width: 800, top: 120 }]), onChange);
    expect(onChange).toHaveBeenCalledWith({
      width: 800,
      height: 900 - 120 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
    });
    expect(() => stop()).not.toThrow();
  });

  it('honours an explicit chrome allowance, including none at all', () => {
    withViewport(900);
    const bare = vi.fn();
    observeAvailableSpace(probeWith([{ width: 800, top: 120 }]), bare, {
      chromeAllowancePx: 0,
    })();
    expect(bare).toHaveBeenCalledWith({ width: 800, height: 780 });

    const generous = vi.fn();
    observeAvailableSpace(probeWith([{ width: 800, top: 120 }]), generous, {
      chromeAllowancePx: 200,
    })();
    expect(generous).toHaveBeenCalledWith({ width: 800, height: 580 });
  });

  it('is a no-op without a measurable probe, so SSR keeps the uncapped layout', () => {
    const onChange = vi.fn();
    expect(() => observeAvailableSpace(null, onChange)()).not.toThrow();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports a height the probe box cannot influence, however tall its subtree grows', () => {
    // REGRESSION (review F5): the probe is pinned to the canvas INSET and the canvas
    // is an ancestor of the media stage, so under an auto-height root the probe's own
    // height contains the very media the cap is supposed to size. Reading the probe's
    // height there is a feedback loop (cap = share x height = share x (media + other)
    // settles at share.other/(1-share), i.e. a collapse). The height therefore comes
    // from the viewport minus the probe's top edge, and a 5000px subtree is invisible
    // to it.
    withViewport(900);
    const probe = probeWith([{ width: 500, top: 100 }]);
    const stage = document.createElement('div');
    stage.style.height = '5000px';
    probe.appendChild(stage);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    // RE-SPEC (repair A): the viewport-minus-top answer is unchanged in kind; it is
    // now additionally reduced by the chrome allowance. 900 - 100 - 48 = 752. The
    // property under test is untouched — the 5000px subtree still appears nowhere.
    expect(seen).toEqual([{ width: 500, height: 900 - 100 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX }]);
  });
});

// ── Bounded scrollport fitting (repair A) ───────────────────────────────────
//
// jsdom has no layout engine. These cases pin the SELECTION rule, the
// arithmetic, the event wiring and the teardown — they do not and cannot prove
// real geometry, which belongs to the browser suites.

interface PaneSpec {
  overflowY?: string;
  scrollHeight?: number;
  clientHeight?: number;
  top?: number;
  width?: number;
  borderTopWidth?: string;
}

function pane(spec: PaneSpec): HTMLElement {
  const element = document.createElement('div');
  element.style.overflowY = spec.overflowY ?? 'auto';
  if (spec.borderTopWidth) element.style.borderTopWidth = spec.borderTopWidth;
  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => spec.scrollHeight ?? 0,
  });
  Object.defineProperty(element, 'clientHeight', {
    configurable: true,
    get: () => spec.clientHeight ?? 0,
  });
  element.getBoundingClientRect = (() =>
    ({ top: spec.top ?? 0, width: spec.width ?? 600 }) as DOMRect) as never;
  return element;
}

function mountUnder(parent: HTMLElement, probe: HTMLElement): void {
  parent.appendChild(probe);
  document.body.appendChild(parent);
}

afterEach(() => {
  document.body.innerHTML = '';
});

// ── Non-media chrome reservation ────────────────────────────────────────────
//
// The defect these pin: a `fill` stage capped at `viewport - 48` ends 24px above
// the fold with its own control bar still to come, so the bar lands below the fold
// at EVERY viewport, and the Scene title above the stage pushes the stage down by
// its own height again. The reservation therefore has to be the real chrome, and
// every term of it has to be something the stage's height cannot move.

interface ChromeSpec {
  probeTop?: number;
  probeWidth?: number;
  stageTop?: number | null;
  controlsHeight?: number | null;
  rowGap?: string;
  trackPaddingBottom?: string;
}

/** A canvas shaped like the Player's: probe, track, stage, control bar. */
function canvasWith(spec: ChromeSpec): { canvas: HTMLElement; probe: HTMLElement } {
  const canvas = document.createElement('div');
  const probe = document.createElement('div');
  probe.className = 'cy-presentation-probe';
  probe.getBoundingClientRect = (() =>
    ({ width: spec.probeWidth ?? 500, top: spec.probeTop ?? 0 }) as DOMRect) as never;
  canvas.appendChild(probe);

  const track = document.createElement('div');
  track.className = 'cy-presentation-track';
  track.style.paddingBottom = spec.trackPaddingBottom ?? '24px';
  canvas.appendChild(track);

  if (spec.stageTop !== null) {
    const surface = document.createElement('div');
    surface.style.rowGap = spec.rowGap ?? '8px';
    track.appendChild(surface);
    const stage = document.createElement('div');
    stage.setAttribute('data-presentation-media-stage', '');
    stage.getBoundingClientRect = (() => ({ top: spec.stageTop ?? 0 }) as DOMRect) as never;
    surface.appendChild(stage);
    if (spec.controlsHeight !== null) {
      const controls = document.createElement('div');
      controls.setAttribute('data-video-player-controls', '');
      controls.getBoundingClientRect = (() =>
        ({ height: spec.controlsHeight ?? 48 }) as DOMRect) as never;
      surface.appendChild(controls);
    }
  }
  document.body.appendChild(canvas);
  return { canvas, probe };
}

describe('non-media chrome reservation (no layout engine required)', () => {
  it('sums the track padding, the content above the stage, the bar and its gap', () => {
    expect(
      mediaChromeReservationPx({
        stageOffsetPx: 68,
        controlsHeightPx: 58,
        controlsGapPx: 8,
        trackPaddingBottomPx: 24,
      })
    ).toBe(158);
  });

  it('never reserves a gap for a bar that is not there', () => {
    expect(
      mediaChromeReservationPx({
        stageOffsetPx: 24,
        controlsHeightPx: 0,
        controlsGapPx: 8,
        trackPaddingBottomPx: 24,
      })
    ).toBe(48);
  });

  it('falls back to the padding-only constant where there is no stage to measure', () => {
    expect(mediaChromeReservationPx(null)).toBe(DEFAULT_MEDIA_CHROME_ALLOWANCE_PX);
    expect(
      mediaChromeReservationPx({
        stageOffsetPx: null,
        controlsHeightPx: 58,
        controlsGapPx: 8,
        trackPaddingBottomPx: 24,
      })
    ).toBe(DEFAULT_MEDIA_CHROME_ALLOWANCE_PX);
  });

  it('clamps negative or non-finite parts instead of handing back a smaller answer', () => {
    expect(
      mediaChromeReservationPx({
        stageOffsetPx: -40,
        controlsHeightPx: Number.NaN,
        controlsGapPx: -8,
        trackPaddingBottomPx: 24,
      })
    ).toBe(24);
  });

  it('reads every term out of the DOM the Player actually renders', () => {
    const { probe } = canvasWith({
      probeTop: 10,
      stageTop: 78,
      controlsHeight: 58,
      rowGap: '8px',
      trackPaddingBottom: '24px',
    });
    expect(readMediaChromeParts(probe)).toEqual({
      stageOffsetPx: 68,
      controlsHeightPx: 58,
      controlsGapPx: 8,
      trackPaddingBottomPx: 24,
    });
  });

  it('answers null for a surface with no media stage, so the fallback stands', () => {
    const { probe } = canvasWith({ stageTop: null });
    expect(readMediaChromeParts(probe)).toBeNull();
  });

  it('publishes a cap that leaves room for the bar, not just for the padding', () => {
    // The whole repair, end to end. 420px frame, probe at the top, 68px above the
    // stage, a 58px bar with an 8px gap, 24px of track padding below: 158px of
    // chrome, so a `fill` share of 1 may occupy 262px — NOT the 372px a
    // padding-only allowance published, which put the bar 68px below the fold.
    withViewport(420);
    const { probe } = canvasWith({ probeTop: 0, stageTop: 68, controlsHeight: 58 });
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    expect(seen).toEqual([{ width: 500, height: 262 }]);
    expect(420 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX).toBe(372);
  });

  it('still answers "unknown" rather than a collapse when the chrome eats the frame', () => {
    // A genuinely impossible frame publishes NO cap, so the page keeps its own
    // layout and scrolls, instead of collapsing the stage to a sliver.
    withViewport(200);
    const { probe } = canvasWith({ probeTop: 0, stageTop: 120, controlsHeight: 58 });
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    expect(seen).toEqual([{ width: 500, height: 0 }]);
  });

  it('is unmoved by a stage subtree 5000px tall, which is the loop it must not close', () => {
    withViewport(900);
    const { probe, canvas } = canvasWith({ probeTop: 100, stageTop: 160, controlsHeight: 48 });
    const filler = document.createElement('div');
    filler.style.height = '5000px';
    canvas.querySelector('[data-presentation-media-stage]')!.appendChild(filler);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    // 900 - 100 - (60 + 48 + 8 + 24) = 660. The 5000px subtree appears nowhere.
    expect(seen).toEqual([{ width: 500, height: 660 }]);
  });

  it('lets an explicit allowance override the measurement entirely', () => {
    withViewport(420);
    const { probe } = canvasWith({ probeTop: 0, stageTop: 68, controlsHeight: 58 });
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space), { chromeAllowancePx: 0 })();
    expect(seen).toEqual([{ width: 500, height: 420 }]);
  });
});

describe('bounded scrollport selection', () => {
  it('adopts the nearest clipping pane that is demonstrably not content-sized', () => {
    const outer = pane({ scrollHeight: 2000, clientHeight: 400 });
    const probe = probeWith([{ width: 500, top: 0 }]);
    mountUnder(outer, probe);
    expect(findBoundedScrollport(probe)).toBe(outer);
  });

  it('skips a clipping ancestor whose height is set by its own content', () => {
    // A content-sized box can never report scrollHeight > clientHeight, so adopting
    // one would hand the cap its own output back — the collapse this must not have.
    const contentSized = pane({ scrollHeight: 900, clientHeight: 900 });
    const probe = probeWith([{ width: 500, top: 0 }]);
    mountUnder(contentSized, probe);
    expect(findBoundedScrollport(probe)).toBeNull();
  });

  it('skips a non-clipping ancestor and finds the bounded pane above it', () => {
    const bounded = pane({ scrollHeight: 2000, clientHeight: 300 });
    const passthrough = pane({ overflowY: 'visible', scrollHeight: 2000, clientHeight: 100 });
    const probe = probeWith([{ width: 500, top: 0 }]);
    passthrough.appendChild(probe);
    bounded.appendChild(passthrough);
    document.body.appendChild(bounded);
    expect(findBoundedScrollport(probe)).toBe(bounded);
  });

  it('answers null on the top-level page, which is bounded by the viewport alone', () => {
    const probe = probeWith([{ width: 500, top: 0 }]);
    document.body.appendChild(probe);
    expect(findBoundedScrollport(probe)).toBeNull();
    expect(findBoundedScrollport(null)).toBeNull();
  });
});

describe('available space inside a nested pane', () => {
  const originalRaf = globalThis.requestAnimationFrame;

  function synchronousFrames(): void {
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    }) as typeof requestAnimationFrame);
    vi.stubGlobal('cancelAnimationFrame', (() => {}) as typeof cancelAnimationFrame);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.requestAnimationFrame = originalRaf;
  });

  it('fits the pane, not the viewport, when the pane is shorter', () => {
    withViewport(900);
    const clip = pane({ top: 50, scrollHeight: 2000, clientHeight: 300 });
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    // clip padding box spans [50, 350); the probe starts at 120. 350 - 120 - 48.
    expect(seen).toEqual([{ width: 500, height: 182 }]);
  });

  it('clamps a probe scrolled above the pane to the pane top, not to the viewport top', () => {
    withViewport(900);
    const clip = pane({ top: 100, scrollHeight: 2000, clientHeight: 400 });
    const probe = probeWith([{ width: 500, top: -250 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    // Without the pane this would have reported the whole viewport minus chrome.
    expect(seen).toEqual([{ width: 500, height: 500 - 100 - 48 }]);
  });

  it('discounts a pane border so the padding box, not the border box, is the bound', () => {
    withViewport(900);
    const clip = pane({
      top: 40,
      borderTopWidth: '10px',
      scrollHeight: 2000,
      clientHeight: 300,
    });
    const probe = probeWith([{ width: 500, top: 0 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    expect(seen).toEqual([{ width: 500, height: 350 - 50 - 48 }]);
  });

  it('re-measures when the pane scrolls, coalesced onto one frame', () => {
    synchronousFrames();
    withViewport(900);
    let clipTop = 50;
    const clip = pane({ scrollHeight: 2000, clientHeight: 300 });
    clip.getBoundingClientRect = (() => ({ top: clipTop, width: 600 }) as DOMRect) as never;
    const probe = probeWith([
      { width: 500, top: 120 },
      { width: 500, top: 20 },
    ]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    clipTop = -10;
    window.dispatchEvent(new Event('scroll'));
    stop();
    // First: [50, 350) against probe top 120. After the scroll: [-10, 290) against 20.
    expect(seen).toEqual([
      { width: 500, height: 182 },
      { width: 500, height: 290 - 20 - 48 },
    ]);
  });

  it('freezes the pane height against a cap it published itself', () => {
    // REGRESSION (repair A): the only route feedback could re-enter is the pane's
    // own height. Once adopted, that height is re-read only when the window size or
    // the pane's BORDER-BOX width changes — neither of which a height cap can move.
    // Here the pane stops overflowing and reports a different clientHeight, exactly
    // as it would if the cap had shrunk its content; the answer must not move.
    synchronousFrames();
    withViewport(900);
    let scrollHeight = 2000;
    let clientHeight = 300;
    const clip = document.createElement('div');
    clip.style.overflowY = 'auto';
    Object.defineProperty(clip, 'scrollHeight', { configurable: true, get: () => scrollHeight });
    Object.defineProperty(clip, 'clientHeight', { configurable: true, get: () => clientHeight });
    clip.getBoundingClientRect = (() => ({ top: 50, width: 600 }) as DOMRect) as never;
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    scrollHeight = 300;
    clientHeight = 820;
    window.dispatchEvent(new Event('resize'));
    stop();
    expect(seen).toEqual([{ width: 500, height: 182 }]);
  });

  /**
   * A pane whose height changes under programmatic control, with the window and the
   * pane's own border-box WIDTH both held still. `overflows` is the pane's own
   * `scrollHeight - clientHeight` state, which is the only signal that says whether
   * the pane is still bounded by its host rather than by its content.
   */
  function resizablePane(initial: { height: number; overflows: boolean }) {
    const state = { ...initial };
    const element = document.createElement('div');
    element.style.overflowY = 'auto';
    Object.defineProperty(element, 'clientHeight', {
      configurable: true,
      get: () => state.height,
    });
    Object.defineProperty(element, 'scrollHeight', {
      configurable: true,
      get: () => (state.overflows ? state.height + 1700 : state.height),
    });
    element.getBoundingClientRect = (() =>
      ({ top: 50, width: 600, height: state.height }) as DOMRect) as never;
    return { element, state };
  }

  /** A `ResizeObserver` stand-in whose callback the test fires by hand. */
  function manualResizeObserver(): { fire: () => void; observed: Element[] } {
    const observed: Element[] = [];
    let callback: (() => void) | null = null;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          callback = cb;
        }
        observe(target: Element) {
          observed.push(target);
        }
        unobserve() {}
        disconnect() {}
      }
    );
    return {
      observed,
      fire: () => callback?.(),
    };
  }

  it('discovers a late ancestor after ONE supported resize, then uses only the adopted host observer', () => {
    withViewport(900);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const flush = () => {
      const callback = frames.shift();
      callback?.(0);
    };
    const observer = manualResizeObserver();
    const { element: clip, state } = resizablePane({ height: 380, overflows: true });
    const root = document.createElement('div');
    const probe = probeWith([{ width: 500, top: 120 }]);
    root.appendChild(probe);
    document.body.appendChild(root);
    const seen: { width: number; height: number }[] = [];
    const resize = vi.fn();
    const scroll = vi.fn();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', scroll);
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    try {
      expect(observer.observed).toEqual([probe]);
      document.body.insertBefore(clip, root);
      clip.appendChild(root); // Same probe identity/box: no notification is assumed.
      expect(frames).toHaveLength(0);
      expect(seen).toEqual([{ width: 500, height: 732 }]);
      window.dispatchEvent(new Event('resize')); // Supported discovery invalidation.
      flush();
      expect(observer.observed).toEqual([probe, clip]);
      expect(seen.at(-1)).toEqual({ width: 500, height: 262 });
      state.height = 280;
      observer.fire(); // Host-only notification, no more window events.
      flush();
      expect(seen).toEqual([
        { width: 500, height: 732 },
        { width: 500, height: 262 },
        { width: 500, height: 162 },
      ]);
      expect(probe.getBoundingClientRect()).toEqual({ width: 500, top: 120 });
      expect(resize).toHaveBeenCalledTimes(1);
      expect(scroll).not.toHaveBeenCalled();
    } finally {
      stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', scroll);
    }
  });

  it('re-reads a pane the HOST shortened, with the window and the pane width unchanged', () => {
    // REGRESSION (browser-proof closure, review residual 5): the frozen-height
    // signature was the window size plus the pane's BORDER-BOX WIDTH, so a pane
    // shortened by its host — a collapsing facilitator panel, a split pane dragged, an
    // LMS chrome band unfolding — produced no signature change at all. The pane went
    // from 380px to 280px while the viewport and the pane's width held still, and the
    // module kept publishing the 380px answer: a cap describing space the Scene no
    // longer had, and media free to overflow the pane it actually sits in.
    synchronousFrames();
    withViewport(900);
    const observer = manualResizeObserver();
    const { element: clip, state } = resizablePane({ height: 380, overflows: true });
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    // The pane itself is observed, which is how a height-only change is noticed at
    // all: it fires no window resize and no scroll.
    expect(observer.observed).toContain(clip);
    state.height = 280;
    observer.fire();
    stop();
    expect(seen).toEqual([
      { width: 500, height: 430 - 120 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX },
      { width: 500, height: 330 - 120 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX },
    ]);
  });

  it('still refuses a pane height that moved because the pane stopped overflowing', () => {
    // The other half of the same change, and the reason it is guarded: a pane sized by
    // `max-height` shrinks to its CONTENT once the cap has made that content fit, and
    // its border-box height then moves for a reason the cap itself caused. Re-reading
    // there is the oscillation this module exists to refuse, so a height change is
    // only trusted while the pane demonstrably still overflows.
    synchronousFrames();
    withViewport(900);
    const observer = manualResizeObserver();
    const { element: clip, state } = resizablePane({ height: 380, overflows: true });
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    state.height = 240;
    state.overflows = false;
    observer.fire();
    stop();
    expect(seen).toEqual([{ width: 500, height: 430 - 120 - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX }]);
  });

  it('removes every listener and observer it added', () => {
    withViewport(900);
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    const disconnect = vi.fn();
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = observe;
        unobserve = vi.fn();
        disconnect = disconnect;
      }
    );
    const clip = pane({ top: 50, scrollHeight: 2000, clientHeight: 300 });
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const stop = observeAvailableSpace(probe, () => {});
    expect(observe).toHaveBeenCalledTimes(2); // probe and the adopted pane
    stop();
    const events = (names: string[]) => names.filter((n) => n === 'resize' || n === 'scroll');
    expect(events(added.mock.calls.map((call) => call[0] as string))).toEqual(['resize', 'scroll']);
    expect(events(removed.mock.calls.map((call) => call[0] as string))).toEqual([
      'resize',
      'scroll',
    ]);
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('still publishes one measurement where ResizeObserver does not exist', () => {
    withViewport(900);
    vi.stubGlobal('ResizeObserver', undefined);
    const clip = pane({ top: 50, scrollHeight: 2000, clientHeight: 300 });
    const probe = probeWith([{ width: 500, top: 120 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    expect(() => observeAvailableSpace(probe, (space) => seen.push(space))()).not.toThrow();
    expect(seen).toEqual([{ width: 500, height: 182 }]);
  });

  it('answers "unknown" for a zero-sized frame rather than capping to nothing', () => {
    withViewport(0);
    const clip = pane({ top: 0, scrollHeight: 2000, clientHeight: 300 });
    const probe = probeWith([{ width: 0, top: 0 }]);
    mountUnder(clip, probe);
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    expect(seen).toEqual([]);
  });
});

describe('available space derivation (no layout engine required)', () => {
  it('derives height from the viewport and the probe top only — media appears in neither input', () => {
    expect(availableSpaceFromProbe({ width: 640, top: 0 }, 900)).toEqual({
      width: 640,
      height: 900,
    });
    expect(availableSpaceFromProbe({ width: 640, top: 240 }, 900)).toEqual({
      width: 640,
      height: 660,
    });
  });

  it('clamps a probe scrolled above the viewport instead of inventing space', () => {
    expect(availableSpaceFromProbe({ width: 640, top: -300 }, 900)).toEqual({
      width: 640,
      height: 900,
    });
  });

  it('never reports negative space when the probe starts below the fold', () => {
    expect(availableSpaceFromProbe({ width: 640, top: 1200 }, 900)).toEqual({
      width: 640,
      height: 0,
    });
  });

  it('answers "unknown" — height 0, hence no cap — without a usable viewport', () => {
    expect(availableSpaceFromProbe({ width: 640, top: 10 }, 0)).toEqual({ width: 640, height: 0 });
    expect(availableSpaceFromProbe({ width: 640, top: 10 }, null)).toEqual({
      width: 640,
      height: 0,
    });
    expect(availableSpaceFromProbe({ width: 640, top: 10 }, Number.NaN)).toEqual({
      width: 640,
      height: 0,
    });
    expect(availableSpaceFromProbe(null, 900)).toEqual(EMPTY_AVAILABLE_SPACE);
  });

  it('takes the tighter of the viewport and a clip, on both edges', () => {
    const probe = { width: 640, top: 200 };
    // A clip shorter than the viewport wins at the bottom.
    expect(availableSpaceFromProbe(probe, 900, { top: 100, bottom: 500 })).toEqual({
      width: 640,
      height: 300,
    });
    // A clip taller than the viewport never invents space below the fold.
    expect(availableSpaceFromProbe(probe, 900, { top: 0, bottom: 4000 })).toEqual({
      width: 640,
      height: 700,
    });
    // A probe scrolled above the clip is clamped to the clip's top.
    expect(
      availableSpaceFromProbe({ width: 640, top: -80 }, 900, { top: 120, bottom: 500 })
    ).toEqual({ width: 640, height: 380 });
    // A pane scrolled entirely out of view reports no space, never a negative cap.
    expect(availableSpaceFromProbe(probe, 900, { top: 0, bottom: 150 })).toEqual({
      width: 640,
      height: 0,
    });
  });

  it('subtracts the chrome allowance last, and never below zero', () => {
    expect(availableSpaceFromProbe({ width: 640, top: 0 }, 900, null, 48)).toEqual({
      width: 640,
      height: 852,
    });
    expect(availableSpaceFromProbe({ width: 640, top: 0 }, 30, null, 48)).toEqual({
      width: 640,
      height: 0,
    });
    expect(availableSpaceFromProbe({ width: 640, top: 0 }, 900, null, Number.NaN)).toEqual({
      width: 640,
      height: 900,
    });
  });

  it('treats a missing or non-finite top as the top of the viewport', () => {
    expect(availableSpaceFromProbe({ width: 640 }, 900)).toEqual({ width: 640, height: 900 });
    expect(availableSpaceFromProbe({ width: 640, top: Number.NaN }, 900)).toEqual({
      width: 640,
      height: 900,
    });
  });
});

// ── Late media-stage discovery ──────────────────────────────────────────────
//
// The defect these pin, measured in CI (`scripts/scorm12-conformance.ts`
// watch-gate-coarse-pointer, run 41124402768): the Player published a cap of
// 2003px — `2120 - 69 - 48`, the NO-STAGE fallback — where the real chrome was
// 166px and the honest cap 1885px. The reservation was frozen on a surface that
// had no media stage yet (a pre-start screen), the learner then navigated into a
// video Scene, and nothing ever re-measured: the freeze is only re-evaluated
// inside `measure()`, and `measure()` is driven by a window resize, a
// capture-phase scroll, or a `ResizeObserver` hit on the probe or the clip. In a
// viewport tall enough that nothing scrolls and the probe's own box never moves,
// NONE of those fire when the stage mounts, so the fallback stood for the rest of
// the session and the control bar's room was never reserved.
//
// The missing signal is structural, not geometric: the stage and the bar came
// into EXISTENCE. That is a `childList` fact about the canvas, so it is observed
// as one — and compared by element IDENTITY, so unrelated DOM churn costs nothing
// and a cap published into a style attribute can never feed back as a mutation
// that re-measures.
describe('late media stage discovery (no resize, no scroll)', () => {
  const originalRaf = globalThis.requestAnimationFrame;

  /** Synchronous frames that also COUNT, so "nothing was scheduled" is assertable. */
  function countingFrames(): () => number {
    let calls = 0;
    vi.stubGlobal('requestAnimationFrame', ((callback: FrameRequestCallback) => {
      calls += 1;
      callback(0);
      return calls;
    }) as typeof requestAnimationFrame);
    vi.stubGlobal('cancelAnimationFrame', (() => {}) as typeof cancelAnimationFrame);
    return () => calls;
  }

  /** Let jsdom deliver real `MutationObserver` records, then the frame they schedule. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.requestAnimationFrame = originalRaf;
  });

  // The exact geometry of the CI failure: a 980x2120 SCO iframe viewport, the probe
  // 69px down, and a chrome of 68 + 66 + 8 + 24 = 166 once the stage is there.
  const VIEWPORT = 2120;
  const PROBE_TOP = 69;
  const SPACE = VIEWPORT - PROBE_TOP;
  const CHROME = 166;

  function watchGateCanvas(): { canvas: HTMLElement; probe: HTMLElement; surface: HTMLElement } {
    const canvas = document.createElement('div');
    const probe = document.createElement('div');
    probe.getBoundingClientRect = (() => ({ width: 980, top: PROBE_TOP }) as DOMRect) as never;
    canvas.appendChild(probe);
    const track = document.createElement('div');
    track.className = 'cy-presentation-track';
    track.style.paddingBottom = '24px';
    canvas.appendChild(track);
    const surface = document.createElement('div');
    surface.style.rowGap = '8px';
    track.appendChild(surface);
    document.body.appendChild(canvas);
    return { canvas, probe, surface };
  }

  function mediaStage(top = PROBE_TOP + 68): HTMLElement {
    const stage = document.createElement('div');
    stage.setAttribute('data-presentation-media-stage', '');
    stage.getBoundingClientRect = (() => ({ top }) as DOMRect) as never;
    return stage;
  }

  function playerControls(height = 66): HTMLElement {
    const controls = document.createElement('div');
    controls.setAttribute('data-video-player-controls', '');
    controls.getBoundingClientRect = (() => ({ height }) as DOMRect) as never;
    return controls;
  }

  it('re-measures when the stage and bar MOUNT, with the probe box and the window held still', async () => {
    const frames = countingFrames();
    withViewport(VIEWPORT);
    const observed = vi.spyOn(MutationObserver.prototype, 'observe');
    const { canvas, probe, surface } = watchGateCanvas();
    const resize = vi.fn();
    const scroll = vi.fn();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', scroll, true);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    try {
      // The surface the learner starts on: no stage, so the fallback is the honest
      // answer and 2003px is the number CI saw.
      expect(seen).toEqual([{ width: 980, height: SPACE - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX }]);
      expect(seen[0].height).toBe(2003);

      surface.append(mediaStage(), playerControls());
      await settle();

      expect(seen.at(-1)).toEqual({ width: 980, height: SPACE - CHROME });
      expect(seen.at(-1)!.height).toBe(1885);
      // One batch of records is one frame is one measurement.
      expect(seen).toHaveLength(2);
      expect(frames()).toBe(1);
      // Proof the refresh came from the mount and not from the signals that were
      // missing in CI: neither fired, and the probe never moved.
      expect(resize).not.toHaveBeenCalled();
      expect(scroll).not.toHaveBeenCalled();
      expect(probe.getBoundingClientRect()).toEqual({ width: 980, top: PROBE_TOP });
      // The observer is really attached, to the probe's own canvas, and watches
      // structure ONLY — never attributes, which is what a published cap writes.
      expect(observed).toHaveBeenCalledWith(canvas, { childList: true, subtree: true });
    } finally {
      stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', scroll, true);
    }
  });

  it('returns to the fallback when the stage is REMOVED', async () => {
    countingFrames();
    withViewport(VIEWPORT);
    const { probe, surface } = watchGateCanvas();
    const stage = mediaStage();
    const controls = playerControls();
    surface.append(stage, controls);
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    try {
      expect(seen).toEqual([{ width: 980, height: SPACE - CHROME }]);
      stage.remove();
      controls.remove();
      await settle();
      // No stage means no stage chrome to measure, which is exactly what the
      // pre-existing constant is for.
      expect(seen.at(-1)).toEqual({
        width: 980,
        height: SPACE - DEFAULT_MEDIA_CHROME_ALLOWANCE_PX,
      });
    } finally {
      stop();
    }
  });

  it('re-measures when the stage is REPLACED, where existence alone did not change', async () => {
    // The hole identity closes: swapping one stage for another leaves every term of
    // the freeze SIGNATURE identical (same window, same probe width, a stage still
    // exists, a bar still exists), so a signature comparison alone would keep the
    // reservation taken for the stage that is already gone.
    countingFrames();
    withViewport(VIEWPORT);
    const { probe, surface } = watchGateCanvas();
    const first = mediaStage();
    surface.append(first, playerControls());
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    try {
      expect(seen).toEqual([{ width: 980, height: SPACE - CHROME }]);
      first.replaceWith(mediaStage(PROBE_TOP + 100));
      await settle();
      expect(seen.at(-1)).toEqual({ width: 980, height: SPACE - (100 + 66 + 8 + 24) });
    } finally {
      stop();
    }
  });

  it('ignores DOM churn that is neither the stage nor the bar', async () => {
    // The guard against turning every caption, tooltip and transition node in the
    // canvas into a re-measurement — and against a published cap that rearranges
    // content becoming its own trigger.
    const frames = countingFrames();
    withViewport(VIEWPORT);
    const { canvas, probe, surface } = watchGateCanvas();
    surface.append(mediaStage(), playerControls());
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    try {
      expect(frames()).toBe(0);
      const noise = document.createElement('p');
      surface.appendChild(noise);
      canvas.appendChild(document.createElement('span'));
      await settle();
      noise.remove();
      await settle();
      // Nothing was even scheduled, let alone published.
      expect(frames()).toBe(0);
      expect(seen).toHaveLength(1);
    } finally {
      stop();
    }
  });

  it('stops watching structure once disposed', async () => {
    countingFrames();
    withViewport(VIEWPORT);
    const disconnected = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const { probe, surface } = watchGateCanvas();
    const seen: { width: number; height: number }[] = [];
    observeAvailableSpace(probe, (space) => seen.push(space))();
    expect(disconnected).toHaveBeenCalled();
    surface.append(mediaStage(), playerControls());
    await settle();
    expect(seen).toHaveLength(1);
  });

  it('degrades where the runtime has no MutationObserver', async () => {
    countingFrames();
    withViewport(VIEWPORT);
    vi.stubGlobal('MutationObserver', undefined);
    const { probe, surface } = watchGateCanvas();
    const seen: { width: number; height: number }[] = [];
    const stop = observeAvailableSpace(probe, (space) => seen.push(space));
    expect(seen).toHaveLength(1);
    surface.append(mediaStage(), playerControls());
    await settle();
    // Today's behaviour, not a throw: the uncapped-by-mount surface stands.
    expect(seen).toHaveLength(1);
    expect(() => stop()).not.toThrow();
  });
});
