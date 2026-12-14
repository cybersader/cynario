import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import type { Output } from '@/types/scenario';
import { updateSetting } from '@/stores/settingsStore';
import type { ResolvedVideoSrc } from '@/lib/video/videoSource';
import {
  goToRegionInVideo,
  regionSeekRequest,
  selectedRegionId,
  videoStageSeekable,
} from '@/lib/video/regionEditing';
import VideoScene from './VideoScene.svelte';

const resolved: ResolvedVideoSrc = {
  kind: 'file',
  playableUrl: 'blob:video-playback',
  local: true,
  requiresConsent: false,
};
const output: Output = { id: 'r1', type: 'area', label: 'Test region' };
const hotspot = {
  output,
  gate: { visible: true, enabled: true },
  region: {
    v: 1,
    geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
    start: 0,
    end: 62.8,
    pause: false,
  },
};

let cleanup: (() => void) | null = null;
function mountScene(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(VideoScene as never, { target, props });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  updateSetting('autoLoadRemoteVideos', null);
  regionSeekRequest.set(null);
  selectedRegionId.set(null);
  videoStageSeekable.set(false);
  vi.restoreAllMocks();
});

describe('VideoScene Player input layers', () => {
  it('keeps hotspots and native controls mutually exclusive', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
    });
    const video = target.querySelector('video')!;

    expect(video.controls).toBe(false);
    expect(video.inert).toBe(true);
    expect(target.querySelector('button[data-region-id="r1"]')).not.toBeNull();
    // The bar control is an icon button now, not a text one: assert the thing
    // that actually identifies it to a learner and to assistive tech.
    const playButton = target.querySelector<HTMLButtonElement>('[data-video-playback-toggle]')!;
    expect(playButton.getAttribute('aria-label')).toBe('Play video');
    playButton.click();
    expect(play).toHaveBeenCalledTimes(1);

    const nativeMode = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Video controls')
    )!;
    nativeMode.click();
    flushSync();
    expect(video.controls).toBe(true);
    expect(video.inert).toBe(false);
    expect(target.querySelector('button[data-region-id="r1"]')).toBeNull();
    expect(target.textContent).toContain('Regions are hidden');

    const choicesMode = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Choices'
    )!;
    choicesMode.click();
    flushSync();
    expect(video.controls).toBe(false);
    expect(video.inert).toBe(true);
    expect(target.querySelector('button[data-region-id="r1"]')).not.toBeNull();
  });

  it('offers a start affordance over the poster and retires it once playback begins', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
    });
    const video = target.querySelector('video')!;

    const overlay = target.querySelector<HTMLElement>('[data-video-start-overlay]');
    expect(overlay, 'a cold Scene should say how to start').not.toBeNull();
    const start = overlay!.querySelector<HTMLButtonElement>('[data-video-start-button]')!;
    // A visible, readable label — not an icon the learner has to guess at.
    expect(start.textContent?.trim()).toBe('Play video');
    start.click();
    expect(play).toHaveBeenCalledTimes(1);

    // Once the provider confirms playback the overlay must get out of the way,
    // because it sits above the hotspot layer while it is up.
    video.dispatchEvent(new Event('play'));
    flushSync();
    expect(target.querySelector('[data-video-start-overlay]')).toBeNull();
    expect(target.querySelector('button[data-region-id="r1"]')).not.toBeNull();
  });

  it('locks hotspots, playback buttons, provider controls, and Space playback', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const advanceVia = vi.fn();
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
      interactionLocked: true,
      advanceVia,
    });
    const video = target.querySelector('video')!;
    const hotspotButton = target.querySelector<HTMLButtonElement>('button[data-region-id="r1"]')!;
    expect(hotspotButton.disabled).toBe(true);
    hotspotButton.click();
    expect(advanceVia).not.toHaveBeenCalled();

    const choices = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Choices'
    )!;
    const nativeControls = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.includes('Video controls')
    )!;
    const playButton = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.getAttribute('aria-label') === 'Play video'
    )!;
    expect(choices.disabled).toBe(true);
    expect(nativeControls.disabled).toBe(true);
    expect(playButton.disabled).toBe(true);
    expect(video.controls).toBe(false);
    expect(video.inert).toBe(true);

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    );
    expect(play).not.toHaveBeenCalled();
  });

  it('projects polygon paint and native hit clipping without changing Output activation', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const advanceVia = vi.fn();
    const polygonHotspot = {
      ...hotspot,
      region: {
        ...hotspot.region,
        geometry: {
          kind: 'polygon' as const,
          points: [
            { x: 0.1, y: 0.2 },
            { x: 0.8, y: 0.2 },
            { x: 0.4, y: 0.8 },
          ],
        },
      },
    };
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [polygonHotspot],
      advanceVia,
    });
    const video = target.querySelector('video')!;
    const button = target.querySelector<HTMLButtonElement>('button[data-region-id="r1"]')!;
    expect(button.style.clipPath).toBe('polygon(0% 0%, 100% 0%, 42.857143% 100%)');
    expect(button.style.left).toBe('10%');
    expect(button.style.width).toBe('70%');
    expect(target.querySelector('polygon')?.getAttribute('points')).toBe('10,20 80,20 40,80');

    video.dispatchEvent(new Event('play'));
    button.click();
    expect(advanceVia).toHaveBeenCalledWith(output);
  });

  it('toggles playback with Space only in Choices mode and outside interactive controls', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
    });
    const video = target.querySelector('video')!;
    expect(target.querySelector('kbd')?.textContent).toBe('Space');

    const playKey = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(playKey);
    expect(playKey.defaultPrevented).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);

    video.dispatchEvent(new Event('play'));
    const pauseKey = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(pauseKey);
    expect(pause).toHaveBeenCalledTimes(1);

    const input = document.createElement('input');
    target.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    );
    expect(pause).toHaveBeenCalledTimes(1);

    const nativeMode = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Video controls')
    )!;
    nativeMode.click();
    flushSync();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })
    );
    expect(pause).toHaveBeenCalledTimes(1);
    expect(target.querySelector('kbd')).toBeNull();
  });

  it('does not consume an initial pause region before playback starts', () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, pause: true } }],
    });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(pause).not.toHaveBeenCalled();
    video.dispatchEvent(new Event('play'));
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('reports native media failure and recovery through the playable callback', () => {
    const onPlayableChange = vi.fn();
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
      onPlayableChange,
    });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('error'));
    video.dispatchEvent(new Event('loadedmetadata'));
    expect(onPlayableChange.mock.calls).toEqual([[false], [true]]);
  });
});

describe('VideoScene timeline truth', () => {
  it('selects a bar and seeks to its start while blank track clicks do not scrub', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onSelectRegion = vi.fn();
    const target = mountScene({
      mode: 'edit',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 10 } }],
      onSelectRegion,
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const video = target.querySelector('video')!;
    const bar = target.querySelector<HTMLButtonElement>(
      'button[aria-label="Select region Test region"]'
    )!;
    bar.click();
    flushSync();
    expect(onSelectRegion).toHaveBeenCalledWith('r1');
    expect(video.currentTime).toBe(10);

    video.currentTime = 20;
    video.dispatchEvent(new Event('timeupdate'));
    const track = target.querySelector<HTMLElement>('[data-video-region-timeline]')!;
    track.click();
    expect(video.currentTime).toBe(20);
  });

  it('answers a lens "Go to region in video" request without touching playback', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onSelectRegion = vi.fn();
    const target = mountScene({
      mode: 'edit',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 10 } }],
      onSelectRegion,
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const video = target.querySelector('video')!;

    // Not seekable until the provider reports it can take a seek.
    expect(get(videoStageSeekable)).toBe(false);
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();
    expect(get(videoStageSeekable)).toBe(true);

    expect(video.currentTime).toBe(0);
    goToRegionInVideo('r1');
    flushSync();
    expect(video.currentTime).toBe(10);
    // Selection rides the SHARED bridge, and the stage must not echo it back.
    expect(get(selectedRegionId)).toBe('r1');
    expect(onSelectRegion).not.toHaveBeenCalled();
    // No autoplay surprise, and no stealth pause either.
    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
  });

  it('declines a request for a region that is not on this stage', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene({
      mode: 'edit',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 10 } }],
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    goToRegionInVideo('some-other-scenes-region');
    flushSync();
    expect(video.currentTime).toBe(0);
  });

  it('never fires a request made while the provider was cold, and drops seekable on unmount', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene({
      mode: 'edit',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 10 } }],
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const video = target.querySelector('video')!;

    goToRegionInVideo('r1'); // provider not ready — honest no-op
    flushSync();
    expect(video.currentTime).toBe(0);

    // …and it must not fire retroactively once the video becomes ready.
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();
    expect(video.currentTime).toBe(0);
    expect(get(videoStageSeekable)).toBe(true);

    cleanup?.();
    cleanup = null;
    expect(get(videoStageSeekable)).toBe(false);
  });

  it('publishes no seekable stage and answers no request outside edit mode', () => {
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 10 } }],
    });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();
    expect(get(videoStageSeekable)).toBe(false);

    goToRegionInVideo('r1');
    flushSync();
    expect(video.currentTime).toBe(0);
  });

  it('uses the in-flight drag window for stage visibility before persistence', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onUpdateRegion = vi.fn();
    const target = mountScene({
      mode: 'edit',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [hotspot],
      selectedId: 'r1',
      onUpdateRegion,
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const video = target.querySelector('video')!;
    Object.defineProperty(video, 'duration', { configurable: true, value: 214 });
    video.dispatchEvent(new Event('durationchange'));
    video.currentTime = 38;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
    expect(target.querySelector('button[data-region-id="r1"]')).not.toBeNull();

    const track = target.querySelector<HTMLElement>('[data-video-region-timeline]')!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 1000,
      bottom: 40,
      width: 1000,
      height: 40,
      toJSON: () => ({}),
    });
    const selectedBar = target.querySelector<HTMLElement>(
      '[role="slider"][aria-label="Move region Test region window"]'
    )!;
    selectedBar.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 100, clientY: 20 })
    );
    window.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 500, clientY: 20 })
    );
    flushSync();

    expect(target.querySelector('button[data-region-id="r1"]')).toBeNull();
    window.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 500, clientY: 20 })
    );
    flushSync();
    expect(onUpdateRegion).toHaveBeenCalledTimes(1);
    expect(onUpdateRegion.mock.calls[0]![1].start).toBeGreaterThan(38);
  });
});

// Moved from the browser smoke (2026-08-17). It used to lean on the A4 fixture
// happening to close its window at 3s, but that fixture is now a pure Video
// Scene with an OPEN-ended region — with no button path beside the stage, a
// closed window would strand the reader. A behaviour test should not depend on
// demo content, so this sets the window it is testing.
describe('a CLOSED region window stops rendering past its end', () => {
  it('hides the hotspot the moment playback passes the end', () => {
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 1, end: 3 } }],
    });
    const video = target.querySelector('video')!;
    const shown = () => target.querySelectorAll('[data-region-id]').length;

    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.currentTime = 2;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
    expect(shown()).toBe(1);

    video.currentTime = 3.2;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
    expect(shown()).toBe(0);
  });

  it('keeps an OPEN window live past the same point', () => {
    const target = mountScene({
      mode: 'play',
      config: { src: 'asset:sha256-test' },
      resolved,
      hotspots: [{ ...hotspot, region: { ...hotspot.region, start: 1, end: null } }],
    });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.currentTime = 3.2;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
    expect(target.querySelectorAll('[data-region-id]').length).toBe(1);
  });
});

// ── End-observation provenance, through the real event stream (repair C) ─────
//
// The helper state machine is unit-tested in `lib/video/watchCoverage.test.ts`.
// These cases exist because the DEFECT was in the wiring, not the helper: the
// settle was cleared by a handler that fires on every scrub, so the helper was
// never consulted in the state that mattered. They therefore drive the element's
// own events in their real DOM order and read what the Scene reports upward.

interface FakeMedia {
  /** Replace the element's played set, in seconds. */
  played(...pairs: [number, number][]): void;
  seeking(value: boolean): void;
  at(seconds: number): void;
}

function fakeMedia(video: HTMLVideoElement, durationSeconds: number): FakeMedia {
  let pairs: [number, number][] = [];
  let isSeeking = false;
  let time = 0;
  Object.defineProperty(video, 'duration', { configurable: true, get: () => durationSeconds });
  Object.defineProperty(video, 'seeking', { configurable: true, get: () => isSeeking });
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => time,
    set: (value: number) => {
      time = value;
    },
  });
  Object.defineProperty(video, 'played', {
    configurable: true,
    get: () => ({
      length: pairs.length,
      start: (i: number) => pairs[i][0],
      end: (i: number) => pairs[i][1],
    }),
  });
  return {
    played: (...next) => {
      pairs = next;
    },
    seeking: (value) => {
      isSeeking = value;
    },
    at: (seconds) => {
      time = seconds;
    },
  };
}

interface WatchSignalProbe {
  reachedEnd: boolean;
  spans: number[];
  window: { end: number | null; endOrigin?: string };
}

describe('VideoScene end-observation provenance', () => {
  function watched(config: Record<string, unknown> = { src: 'asset:sha256-test' }) {
    const signals: WatchSignalProbe[] = [];
    const target = mountScene({
      mode: 'play',
      config,
      resolved,
      hotspots: [],
      playbackKey: 'n1',
      onWatchProgress: (signal: WatchSignalProbe) =>
        signals.push({
          reachedEnd: signal.reachedEnd,
          spans: signal.spans,
          window: signal.window,
        }),
    });
    const video = target.querySelector('video')!;
    return { signals, video, media: fakeMedia(video, 10) };
  }

  const last = (signals: WatchSignalProbe[]) => signals[signals.length - 1];

  it('refuses the end that a seek produced: seeking -> seeked -> ended', () => {
    // REGRESSION (receipt O1): dragging to the last frame of a playing video emits
    // exactly this sequence, and before the repair the settle had already cleared by
    // the time `ended` arrived — handing an untouched video a completed watch gate.
    const { signals, video, media } = watched();

    media.played([0, 1]);
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('timeupdate'));

    media.seeking(true);
    video.dispatchEvent(new Event('seeking'));
    media.at(9.99);
    media.seeking(false);
    video.dispatchEvent(new Event('seeked'));
    video.dispatchEvent(new Event('ended'));
    flushSync();

    expect(last(signals).reachedEnd).toBe(false);
    // …and the one second actually played is still credited. Refusing the end does
    // not discard coverage.
    expect(last(signals).spans).toEqual([0, 100]);
  });

  it('credits an end reached by genuine playback', () => {
    const { signals, video, media } = watched();

    media.played([0, 10]);
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    media.at(10);
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('ended'));
    flushSync();

    expect(last(signals).reachedEnd).toBe(true);
  });

  it('re-opens the end once playback genuinely advances past the seek', () => {
    // Rewinding and watching on is normal behaviour, not tampering. The refusal is
    // scoped to the seek itself and lifts as soon as the element plays new ground.
    const { signals, video, media } = watched();

    media.played([0, 1]);
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('timeupdate'));

    media.seeking(true);
    video.dispatchEvent(new Event('seeking'));
    media.at(5);
    media.seeking(false);
    video.dispatchEvent(new Event('seeked'));

    media.played([0, 1], [5, 10]);
    media.at(10);
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('ended'));
    flushSync();

    expect(last(signals).reachedEnd).toBe(true);
    expect(last(signals).spans).toEqual([0, 100, 500, 1000]);
  });

  it('does not let `play` alone launder a seek into an end', () => {
    // The old safety net cleared the settle on `play`. Pausing and resuming after a
    // scrub is ordinary, so that net was reachable without any new playback at all.
    const { signals, video, media } = watched();

    media.played([0, 1]);
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('timeupdate'));

    media.seeking(true);
    video.dispatchEvent(new Event('seeking'));
    media.at(9.99);
    media.seeking(false);
    video.dispatchEvent(new Event('seeked'));
    video.dispatchEvent(new Event('pause'));
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('timeupdate'));
    video.dispatchEvent(new Event('ended'));
    flushSync();

    expect(last(signals).reachedEnd).toBe(false);
  });

  it('reports the window end as the file duration when nothing is trimmed', () => {
    // Repair B's provenance travels on the same signal: an untrimmed Scene says its
    // end came from the source, which is what lets a later resume stay met.
    const { signals, video, media } = watched();
    media.played([0, 10]);
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    expect(signals.length).toBeGreaterThan(0);
    expect(last(signals).window).toMatchObject({ end: 1000, endOrigin: 'duration' });
  });

  it('reports an AUTHORED window end when the Scene trims the file', () => {
    const { signals, video, media } = watched({ src: 'asset:sha256-test', endAt: 4 });
    media.played([0, 4]);
    video.dispatchEvent(new Event('loadedmetadata'));
    flushSync();

    expect(last(signals).window).toMatchObject({ end: 400, endOrigin: 'authored' });
  });
});
