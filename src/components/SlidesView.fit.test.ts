/**
 * Slides preview FIT (owner report 2026-08-05: "Slides mode preview needs
 * autofitted to the preview area … because of scroll it's annoying to get fully
 * viewable while in the preview").
 *
 * Before the fix the deck iframe was always `width:100%; aspect-ratio:16/9`, so
 * in the ~440px Scene-editor rail it was 440×247 and the affordance strip below
 * it pushed the total past the scrollport — a nested scroll trap. It now sizes
 * itself through the SAME helper the Video authoring stage uses
 * (`computeAuthoringStageSize`), fitting the leftover box at a stable 16:9.
 *
 * These tests mount the real component and read the inline style it emits.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { parseDeck } from '@/lib/slides/parseDeck';
import SlidesView, { computeRuntimeSlideFit } from './SlidesView.svelte';

const DECK = parseDeck('# One\n\n---\n\n# Two');
const RATIO = 16 / 9;

interface FitProps {
  fitViewportWidth?: number;
  fitViewportHeight?: number;
  fitChromeHeight?: number;
  inspectionScale?: number;
  interactionLocked?: boolean;
  runtimeViewport?: boolean;
  runtimeLayout?: 'readable' | 'fit';
}

let host: HTMLElement | undefined;
let app: ReturnType<typeof mount> | undefined;

const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  host?.remove();
  host = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
  else Reflect.deleteProperty(document, 'fonts');
});

function render(props: FitProps = {}): HTMLIFrameElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  app = mount(SlidesView as never, { target: host, props: { deck: DECK, ...props } });
  flushSync();
  const frame = host.querySelector('iframe');
  expect(frame).toBeTruthy();
  return frame as HTMLIFrameElement;
}

function px(value: string): number {
  return Number.parseFloat(value);
}

describe('SlidesView — fitted deck stage', () => {
  it('fits the deck inside the leftover viewport height, keeping 16:9', () => {
    // The real failing geometry: a 440px rail, a 312px scrollport, and 122px of
    // chrome (ThemeScope padding + the standard affordance strip) below it.
    const frame = render({
      fitViewportWidth: 440,
      fitViewportHeight: 312,
      fitChromeHeight: 122,
    });

    const width = px(frame.style.width);
    const height = px(frame.style.height);

    expect(width).toBeGreaterThan(0);
    expect(height).toBeCloseTo(width / RATIO, 5);
    // The whole deck plus its chrome must sit inside the scrollport — the fix
    // for the scroll trap. The unfitted box was 440×247.5 (247.5 + 122 > 312).
    expect(height).toBeLessThanOrEqual(312 - 122);
    expect(width).toBeLessThanOrEqual(440);
  });

  it('never widens past the measured rail', () => {
    const frame = render({
      fitViewportWidth: 380,
      fitViewportHeight: 2_000,
      fitChromeHeight: 0,
    });
    expect(px(frame.style.width)).toBeLessThanOrEqual(380);
  });

  it('scales only the fixed deck stage while host navigation remains unscaled', () => {
    render({
      fitViewportWidth: 440,
      fitViewportHeight: 400,
      fitChromeHeight: 80,
      inspectionScale: 0.5,
    });
    const sizer = host?.querySelector<HTMLElement>('[data-slides-inspection-sizer]');
    const stage = host?.querySelector<HTMLElement>('[data-slides-stage]');
    const navigation = host?.querySelector<HTMLElement>('[data-slides-navigation]');

    expect(sizer?.style.height).toBe('123.75px');
    expect(stage?.style.transform).toBe('scale(0.5)');
    expect(navigation?.style.transform).toBe('');
    for (const control of navigation?.querySelectorAll('button') ?? []) {
      expect(control.className).toContain('min-h-11');
      expect(control.className).toContain('min-w-11');
    }
  });

  it('keeps a legible deck when the rail is too short to fit one', () => {
    const frame = render({
      fitViewportWidth: 440,
      fitViewportHeight: 120,
      fitChromeHeight: 118,
    });
    // Would compute a ~3px (or zero) box; the floor keeps the deck visible.
    expect(px(frame.style.width)).toBeGreaterThanOrEqual(240);
  });

  it('keeps locked authored descendants inert while allowing trusted content scrolling', () => {
    const frame = render({ interactionLocked: true });
    expect(frame.hasAttribute('inert')).toBe(false);
    expect(frame.tabIndex).toBe(0);
    const content = new DOMParser().parseFromString(frame.srcdoc, 'text/html');
    expect(content.querySelector('[data-slide-content]')?.hasAttribute('inert')).toBe(true);
    expect(content.querySelector('[data-slide-scroll]')?.getAttribute('tabindex')).toBe('0');
    expect(frame.hasAttribute('data-readonly-scroll')).toBe(true);
    expect(frame.hasAttribute('data-interaction-locked')).toBe(true);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('leaves fluid sizing alone while the ordinary host owns H/V navigation', () => {
    const frame = render({ runtimeLayout: 'fit' });
    expect(frame.getAttribute('style')).toBeNull();
    expect(frame.hasAttribute('data-runtime-slide-layout')).toBe(false);
    expect(frame.hasAttribute('inert')).toBe(false);
    expect(frame.tabIndex).toBe(0);
    expect(frame.hasAttribute('data-host-controlled')).toBe(true);
    expect(frame.hasAttribute('data-interaction-locked')).toBe(false);
  });
});

// Deterministic DOM measurement seam, not a browser viewport/visual proof.
function runtimeFixture(props: Record<string, unknown> = {}) {
  vi.stubGlobal('innerWidth', 1400);
  vi.stubGlobal('innerHeight', 1000);
  const queued = new Map<number, FrameRequestCallback>();
  let serial = 0;
  const raf = vi.fn((callback: FrameRequestCallback) => {
    queued.set(++serial, callback);
    return serial;
  });
  const cancel = vi.fn((id: number) => queued.delete(id));
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const observed = new Set<Element>();
  const disconnect = vi.fn();
  let resized: (() => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe(element: Element) {
        observed.add(element);
      }
      disconnect() {
        disconnect();
      }
    }
  );
  let fontsReady!: () => void;
  const fonts = Object.assign(new EventTarget(), {
    ready: new Promise<void>((resolve) => {
      fontsReady = resolve;
    }),
  });
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  const geometry = { width: 960, top: 120, nav: 70 };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    const height = this.hasAttribute('data-slides-navigation')
      ? geometry.nav
      : this.dataset.testHeight
        ? Number(this.dataset.testHeight)
        : this instanceof HTMLIFrameElement
          ? Number.parseFloat(this.style.height) || 540
          : 0;
    const width =
      this instanceof HTMLIFrameElement
        ? Number.parseFloat(this.style.width) || geometry.width
        : geometry.width;
    return {
      x: 0,
      y: geometry.top,
      left: 0,
      right: width,
      top: geometry.top,
      bottom: geometry.top + height,
      width,
      height,
      toJSON: () => ({}),
    };
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => geometry.width);
  host = document.createElement('div');
  host.dataset.slidesRuntimeRoot = '';
  document.body.appendChild(host);
  const owner = document.createElement('main');
  owner.dataset.scenarioPlayerContent = '';
  owner.style.paddingBottom = '24px';
  host.appendChild(owner);
  const body = document.createElement('div');
  body.style.paddingBottom = '16px';
  owner.appendChild(body);
  const addExit = (height: number) => {
    const exit = document.createElement('div');
    exit.dataset.standardAffordance = 'continue';
    exit.dataset.testHeight = String(height);
    exit.style.marginTop = '8px';
    owner.appendChild(exit);
    return exit;
  };
  const firstExit = addExit(100);
  const secondExit = addExit(80);
  const back = document.createElement('div');
  back.dataset.testHeight = '56';
  back.style.marginTop = '8px';
  host.appendChild(back);
  app = mount(SlidesView as never, {
    target: body,
    props: { deck: DECK, runtimeViewport: true, runtimeLayout: 'fit', ...props },
  });
  flushSync();
  const nav = body.querySelector<HTMLElement>('[data-slides-navigation]');
  if (nav) nav.style.marginTop = '12px';
  const frame = body.querySelector<HTMLIFrameElement>('iframe')!;
  const drain = () => {
    const callbacks = [...queued.values()];
    queued.clear();
    for (const callback of callbacks) callback(0);
    flushSync();
  };
  return {
    frame,
    geometry,
    owner,
    body,
    nav,
    firstExit,
    secondExit,
    back,
    observed,
    fonts,
    fontsReady,
    raf,
    cancel,
    queued,
    disconnect,
    drain,
    addExit,
    resize: () => resized?.(),
  };
}

describe('SlidesView — local runtime frame fitting', () => {
  it.each([
    [1280, 1000, 1280 / RATIO],
    [960, 498, 498],
    [960, 1, 240],
    [960, -400, 240],
    [390, 600, 390 / RATIO],
    [180, 1, 180 / RATIO],
  ])(
    'bounds %ipx width and %ipx height without distorting the outer frame',
    (width, available, expected) => {
      const size = computeRuntimeSlideFit(width, available)!;
      expect(size.height).toBeCloseTo(expected);
      expect(size.width / size.height).toBeCloseTo(RATIO);
      expect(size.width).toBeLessThanOrEqual(width);
    }
  );

  // Room displays: the track width and the height left under the header at common
  // full-screen sizes. The slide must use the limiting side in full, with no fixed cap.
  it.each([
    ['1920x1080', 1824, 920, 920],
    ['2560x1440', 2448, 1280, 1280],
    ['3840x2160', 3696, 2000, 2000],
    ['3840x2160 short window', 3696, 600, 600],
    ['portrait 1080x1920', 1032, 1760, 1032 / RATIO],
  ])('fills a %s screen to its limiting side', (_name, width, available, expected) => {
    const size = computeRuntimeSlideFit(width, available)!;
    expect(size.height).toBeCloseTo(expected);
    expect(size.width / size.height).toBeCloseTo(RATIO);
    expect(size.width).toBeLessThanOrEqual(width + 0.001);
    expect(size.height).toBeLessThanOrEqual(Math.max(240, available) + 0.001);
    expect(Math.max(size.width / width, size.height / available)).toBeGreaterThan(0.999);
  });

  it.each([
    [0, 600],
    [NaN, 600],
    [Infinity, 600],
    [900, NaN],
  ])('refuses unavailable measurements %#', (width, height) => {
    expect(computeRuntimeSlideFit(width, height)).toBeNull();
  });

  it('reserves every actual wrapped navigation/exit group and trailing host spacing', () => {
    const fixture = runtimeFixture();
    fixture.drain();
    // 1000 viewport - 120 frame top - (70+12 nav, 100+8 and80+8 exits,
    // 56+8 Back,16 body padding,24 owner padding) =498px available.
    expect(px(fixture.frame.style.height)).toBe(498);
    expect(px(fixture.frame.style.width)).toBeCloseTo(498 * RATIO);
    expect(fixture.frame.style.aspectRatio).toBe('16 / 9');
    expect(fixture.frame.style.marginInline).toBe('auto');
    for (const element of [fixture.nav, fixture.firstExit, fixture.secondExit, fixture.back]) {
      expect(fixture.observed.has(element!)).toBe(true);
    }
    fixture.geometry.nav = 150;
    fixture.resize();
    fixture.drain();
    expect(px(fixture.frame.style.height)).toBe(418);
    expect(px(fixture.frame.style.width)).toBeCloseTo(418 * RATIO);
    vi.stubGlobal('innerHeight', 1100);
    fixture.geometry.nav = 70;
    fixture.resize();
    fixture.drain();
    expect(px(fixture.frame.style.height)).toBe(540);
    expect(px(fixture.frame.style.width)).toBe(960);
  });

  it('remeasures resize and font completion, prioritizing narrow widths and short-window scrolling', async () => {
    const fixture = runtimeFixture();
    fixture.drain();
    fixture.geometry.width = 390;
    window.dispatchEvent(new Event('resize'));
    fixture.drain();
    expect(px(fixture.frame.style.width)).toBe(390);
    expect(px(fixture.frame.style.height)).toBeCloseTo(390 / RATIO);
    fixture.geometry.width = 960;
    fixture.geometry.nav = 150;
    fixture.fonts.dispatchEvent(new Event('loadingdone'));
    fixture.drain();
    expect(px(fixture.frame.style.height)).toBe(418);
    fixture.geometry.top = 1000;
    fixture.fontsReady();
    await Promise.resolve();
    fixture.drain();
    expect(px(fixture.frame.style.height)).toBe(240);
    expect(px(fixture.frame.style.width)).toBeCloseTo(240 * RATIO);
    expect(fixture.frame.style.transform).toBe('');
  });

  it('picks up newly mounted exits without relying on the total owner height changing', async () => {
    const fixture = runtimeFixture();
    fixture.drain();
    const added = fixture.addExit(90);
    await Promise.resolve();
    fixture.drain();
    expect(px(fixture.frame.style.height)).toBe(400);
    expect(fixture.observed.has(added)).toBe(true);
  });

  it('defaults the runtime frame to Fit when no layout is chosen', () => {
    const fixture = runtimeFixture({ runtimeLayout: undefined });
    fixture.drain();
    expect(fixture.frame.getAttribute('data-runtime-slide-layout')).toBe('fit');
    expect(px(fixture.frame.style.height)).toBe(498);
    expect(px(fixture.frame.style.width)).toBeCloseTo(498 * RATIO);
    expect(fixture.frame.style.aspectRatio).toBe('16 / 9');
    expect(fixture.frame.style.marginInline).toBe('auto');
    // The control row is held to the slide's width, not the page's.
    const shell = fixture.frame.closest<HTMLElement>('.slides-shell')!;
    expect(shell.style.getPropertyValue('--slides-rail-width')).toBe(
      `${Math.round(498 * RATIO)}px`
    );
  });

  it('keeps Readable selectable as the opt-in page-width frame', () => {
    const fixture = runtimeFixture({ runtimeLayout: 'readable' });
    fixture.drain();
    expect(fixture.frame.getAttribute('data-runtime-slide-layout')).toBe('readable');
    // Readable follows the page width and reserves nav (70+12), the second exit group
    // measured by the choice-band query (100) and 32px: 1000-120-82-100-32 = 666 > 960/ratio.
    expect(fixture.frame.style.width).toBe('');
    expect(px(fixture.frame.style.height)).toBe(Math.round(960 / RATIO));
    expect(fixture.frame.style.aspectRatio).toBe('auto');
  });

  it('preserves opt-in Readable briefing auto-height instead of silently imposing 16:9', () => {
    const fixture = runtimeFixture({
      runtimeLayout: 'readable',
      options: { theme: 'briefing-v1' },
    });
    vi.stubGlobal('innerHeight', 1100);
    fixture.drain();
    expect(fixture.frame.style.width).toBe('');
    // Fill page briefing takes every available row: 1100-120-82-100-32, no 720 ceiling.
    expect(fixture.frame.style.height).toBe('766px');
    expect(fixture.frame.style.aspectRatio).toBe('auto');
  });

  it('fits the controlled locked surface without changing settlement or trusted scrolling', async () => {
    const settled = vi.fn();
    const fixture = runtimeFixture({
      requestedPosition: { horizontal: 0, vertical: 0 },
      renderGeneration: 3,
      onSettled: settled,
      interactionLocked: true,
    });
    fixture.drain();
    expect(fixture.nav).toBeNull();
    expect(px(fixture.frame.style.width) / px(fixture.frame.style.height)).toBeCloseTo(RATIO);
    expect(fixture.frame.getAttribute('sandbox')).toBe('allow-scripts');
    const content = new DOMParser().parseFromString(fixture.frame.srcdoc, 'text/html');
    expect(content.querySelector('[data-slide-content]')?.hasAttribute('inert')).toBe(true);
    const scroll = content.querySelector('[data-slide-scroll]');
    expect(scroll?.getAttribute('tabindex')).toBe('0');
    expect(scroll?.getAttribute('aria-label')).toBeTruthy();
    expect(content.querySelector('[data-slide-overflow-cue]')).toBeTruthy();
    fixture.frame.dispatchEvent(new Event('load'));
    await tick();
    await Promise.resolve();
    flushSync();
    expect(settled).toHaveBeenCalledExactlyOnceWith({
      position: { horizontal: 0, vertical: 0 },
      generation: 3,
    });
  });

  it('disconnects measurements, cancels queued work and ignores late font readiness after teardown', async () => {
    const fixture = runtimeFixture();
    fixture.drain();
    window.dispatchEvent(new Event('resize'));
    expect(fixture.queued.size).toBe(1);
    await unmount(app!);
    app = undefined;
    expect(fixture.cancel).toHaveBeenCalled();
    expect(fixture.disconnect).toHaveBeenCalled();
    const requests = fixture.raf.mock.calls.length;
    fixture.fontsReady();
    await Promise.resolve();
    fixture.fonts.dispatchEvent(new Event('loadingdone'));
    window.dispatchEvent(new Event('resize'));
    fixture.addExit(90);
    await Promise.resolve();
    expect(fixture.raf).toHaveBeenCalledTimes(requests);
    expect(fixture.queued.size).toBe(0);
  });
});
