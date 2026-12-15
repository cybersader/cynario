/**
 * Video Scene trim window — the rendered half (dd-2026-08-16).
 *
 *   • The track carries an END tab beside START, hatched dead zones outside the
 *     window, a STOP mark where a `pause here` region fires, and a scrub grab
 *     zone on its own strip above the (still inert) track.
 *   • Dragging the END tab persists ONCE on release, never per pointermove.
 *   • A Scene that stops with nothing live warns about the dead end; a choice
 *     stranded outside the window is drawn as unreachable rather than squashed.
 *   • Playback halts at the Scene end in PLAY mode and re-arms on seeking back;
 *     an author in EDIT keeps free run of the file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Output } from '@/types/scenario';
import type { ResolvedVideoSrc } from '@/lib/video/videoSource';
import type { VideoSceneConfig } from '@/lib/video/videoScene';
import { updateSetting } from '@/stores/settingsStore';
import VideoScene from './VideoScene.svelte';

const resolved: ResolvedVideoSrc = {
  kind: 'file',
  playableUrl: 'blob:video-trim',
  local: true,
  requiresConsent: false,
};

function hotspot(id: string, start: number, end: number | null, pause = false) {
  return {
    output: { id, type: 'area', label: `Region ${id}` } as Output,
    gate: { visible: true, enabled: true },
    region: {
      v: 1,
      geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
      start,
      end,
      pause,
    },
  };
}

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

function editProps(config: VideoSceneConfig, extra: Record<string, unknown> = {}) {
  return {
    mode: 'edit',
    config,
    resolved,
    authoringViewportWidth: 900,
    authoringViewportHeight: 480,
    ...extra,
  };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  updateSetting('autoLoadRemoteVideos', null);
  vi.restoreAllMocks();
});

const SRC = 'asset:sha256-trim';
const track = (t: HTMLElement) => t.querySelector<HTMLElement>('[data-video-region-timeline]');
const endTab = (t: HTMLElement) =>
  t.querySelector<HTMLElement>('[aria-label="Set where this scene stops playing"]');
const startTab = (t: HTMLElement) =>
  t.querySelector<HTMLElement>('[aria-label="Set where this scene starts playing"]');

// ── the track's new furniture ────────────────────────────────────────────────

describe('timeline — the trim window is visible', () => {
  // Owner, 2026-08-17: the labelled tabs read badly — START did not sit at the
  // beginning and END's label got shoved left of the actual end. Each handle is
  // now a full-height bracket grip that IS the boundary and sits INSIDE the kept
  // window, so its inner edge lands exactly on the trim point.
  it('renders both trim handles as full-height grips, not labelled flags', () => {
    const t = mountScene(
      editProps({ src: SRC, startAt: 12, endAt: 46 }, { hotspots: [hotspot('a', 20, 30)] })
    );
    const start = startTab(t)!;
    const end = endTab(t)!;
    expect(start).not.toBeNull();
    expect(end).not.toBeNull();
    // No text to push sideways — the words live on the chips below the track.
    expect(start.textContent?.trim()).toBe('');
    expect(end.textContent?.trim()).toBe('');
    // Full track height, so the handle reads as the edge rather than a marker.
    for (const el of [start, end]) expect(el.className).toContain('inset-y-0');
    // START grows rightward from its point; END is pulled back so its RIGHT edge
    // is the boundary. That is what puts each flush with the window it bounds.
    expect(start.className).not.toContain('-translate-x-full');
    expect(end.className).toContain('-translate-x-full');
  });

  it('hatches the footage outside the window at both ends', () => {
    const t = mountScene(
      editProps({ src: SRC, startAt: 12, endAt: 46 }, { hotspots: [hotspot('a', 20, 30)] })
    );
    const hatched = [...(track(t)?.querySelectorAll('[aria-hidden="true"]') ?? [])].filter((el) =>
      (el as HTMLElement).style.backgroundImage.includes('repeating-linear-gradient')
    );
    expect(hatched.length).toBe(2);
  });

  it('hatches nothing when the Scene is untrimmed', () => {
    const t = mountScene(editProps({ src: SRC }, { hotspots: [hotspot('a', 20, 30)] }));
    const hatched = [...(track(t)?.querySelectorAll('[aria-hidden="true"]') ?? [])].filter((el) =>
      (el as HTMLElement).style.backgroundImage.includes('repeating-linear-gradient')
    );
    expect(hatched.length).toBe(0);
  });

  it('marks where a pause region stops playback — previously this drew nothing', () => {
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 20, 30), hotspot('b', 34, null, true)] })
    );
    const stops = [...(track(t)?.querySelectorAll('span') ?? [])].filter(
      (el) => el.textContent?.trim() === 'stop'
    );
    expect(stops.length).toBe(1);
  });

  it('draws ONE stop when several choices share the same moment', () => {
    const t = mountScene(
      editProps(
        { src: SRC },
        { hotspots: [hotspot('a', 34, null, true), hotspot('b', 34, null, true)] }
      )
    );
    const stops = [...(track(t)?.querySelectorAll('span') ?? [])].filter(
      (el) => el.textContent?.trim() === 'stop'
    );
    expect(stops.length).toBe(1);
  });

  it('does not mark a stop the Scene never reaches', () => {
    const t = mountScene(
      editProps(
        { src: SRC, endAt: 25 },
        { hotspots: [hotspot('a', 10, null), hotspot('b', 60, null, true)] }
      )
    );
    const stops = [...(track(t)?.querySelectorAll('span') ?? [])].filter(
      (el) => el.textContent?.trim() === 'stop'
    );
    expect(stops.length).toBe(0);
  });
});

// ── the scrub zone ───────────────────────────────────────────────────────────

describe('scrub grab zone — transient, and on its own strip', () => {
  it('sits above the track rather than on it, so a near-miss cannot scrub', () => {
    const t = mountScene(editProps({ src: SRC }, { hotspots: [hotspot('a', 20, 30)] }));
    const zone = t.querySelector<HTMLElement>('[data-video-scrub-zone]');
    expect(zone).not.toBeNull();
    // Sibling immediately preceding the track — not a child of it.
    expect(zone?.nextElementSibling?.hasAttribute('data-video-region-timeline')).toBe(true);
    expect(track(t)?.contains(zone!)).toBe(false);
  });

  it('does not exist in play mode — a reader never scrubs the authoring track', () => {
    const t = mountScene({ mode: 'play', config: { src: SRC }, resolved, hotspots: [] });
    expect(t.querySelector('[data-video-scrub-zone]')).toBeNull();
  });
});

// ── persistence ──────────────────────────────────────────────────────────────

describe('END tab drag — one write, on release', () => {
  it('does not write while the pointer moves, and writes once on release', () => {
    const onSetEndAt = vi.fn();
    const t = mountScene(
      editProps(
        { src: SRC, startAt: 5, endAt: 40 },
        { hotspots: [hotspot('a', 10, 30)], onSetEndAt }
      )
    );
    const tab = endTab(t)!;
    const rect = track(t)!.getBoundingClientRect();
    tab.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    for (const x of [rect.left + 10, rect.left + 20, rect.left + 30]) {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, bubbles: true }));
    }
    expect(onSetEndAt).not.toHaveBeenCalled();
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    expect(onSetEndAt).toHaveBeenCalledTimes(1);
  });
});

// ── authoring feedback ───────────────────────────────────────────────────────

describe('dead end + stranded choices', () => {
  it('warns when the Scene stops with nothing live', () => {
    const t = mountScene(editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 10, 20)] }));
    expect(t.querySelector('[data-video-dead-end]')).not.toBeNull();
  });

  // Owner, 2026-08-17: the first version was "way too much text ... not fun to
  // read", and it buried a dynamic value mid-sentence. The banner now states the
  // problem in a few words, gives the time its OWN token so it can be scanned
  // rather than hunted for, and moves the fix-it prose to the tooltip.
  it('stays short, and keeps the time out of the prose', () => {
    const t = mountScene(editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 10, 20)] }));
    const warn = t.querySelector<HTMLElement>('[data-video-dead-end]')!;
    const text = warn.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    expect(text.split(' ').length).toBeLessThanOrEqual(9);
    // Plain language, not internal vocabulary: "live" means "inside its time
    // window" only to someone who already knows the model.
    expect(text).not.toMatch(/\blive\b/);
    // The dynamic value is its own element, not spliced into a sentence.
    const token = [...warn.querySelectorAll('span')].find((el) => /^\d/.test(el.textContent ?? ''));
    expect(token).toBeDefined();
    expect(token?.className).toContain('font-mono');
    expect(token?.textContent?.trim()).toBe('40s');
    // The guidance is still reachable — it just isn't shouted.
    expect(warn.getAttribute('title')).toMatch(/Move the Scene end later/);
  });

  it('does not warn when a choice is still live at the end', () => {
    const t = mountScene(
      editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 10, null)] })
    );
    expect(t.querySelector('[data-video-dead-end]')).toBeNull();
  });

  it('does not warn on an untrimmed Scene — that is the pre-trim behaviour', () => {
    const t = mountScene(editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)] }));
    expect(t.querySelector('[data-video-dead-end]')).toBeNull();
  });

  it('never warns in play mode — authoring feedback stays out of the reader view', () => {
    const t = mountScene({
      mode: 'play',
      config: { src: SRC, endAt: 40 },
      resolved,
      hotspots: [hotspot('a', 10, 20)],
    });
    expect(t.querySelector('[data-video-dead-end]')).toBeNull();
  });

  it('draws a choice stranded outside the window as unreachable', () => {
    const t = mountScene(
      editProps(
        { src: SRC, endAt: 30 },
        { hotspots: [hotspot('a', 10, null), hotspot('late', 60, 70)] }
      )
    );
    const stranded = t.querySelectorAll('[data-region-stranded="true"]');
    expect(stranded.length).toBe(1);
    expect(stranded[0].getAttribute('title')).toContain("outside the Scene's window");
  });
});

// ── the runtime stop ─────────────────────────────────────────────────────────

describe('playback halts at the Scene end', () => {
  function playScene(config: VideoSceneConfig, hotspots: ReturnType<typeof hotspot>[]) {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene({ mode: 'play', config, resolved, hotspots });
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    pause.mockClear();
    return { target, video, pause };
  }
  const at = (video: HTMLVideoElement, t: number) => {
    video.currentTime = t;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
  };

  it('stops once when playback reaches the end', () => {
    const { video, pause } = playScene({ src: SRC, endAt: 5 }, [hotspot('a', 0, null)]);
    at(video, 3);
    expect(pause).not.toHaveBeenCalled();
    at(video, 6);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('does not stop again while playback stays past the end', () => {
    const { video, pause } = playScene({ src: SRC, endAt: 5 }, [hotspot('a', 0, null)]);
    at(video, 6);
    at(video, 7);
    at(video, 8);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('re-arms when playback is scrubbed back before the end', () => {
    const { video, pause } = playScene({ src: SRC, endAt: 5 }, [hotspot('a', 0, null)]);
    at(video, 6);
    expect(pause).toHaveBeenCalledTimes(1);
    at(video, 2);
    at(video, 6);
    expect(pause).toHaveBeenCalledTimes(2);
  });

  it('never stops an untrimmed Scene — the pre-trim behaviour is unchanged', () => {
    const { video, pause } = playScene({ src: SRC }, [hotspot('a', 0, null)]);
    at(video, 500);
    expect(pause).not.toHaveBeenCalled();
  });

  it('leaves an author in EDIT free to scrub past the end', () => {
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const target = mountScene(
      editProps({ src: SRC, endAt: 5 }, { hotspots: [hotspot('a', 0, null)] })
    );
    const video = target.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('play'));
    pause.mockClear();
    video.currentTime = 6;
    video.dispatchEvent(new Event('timeupdate'));
    flushSync();
    expect(pause).not.toHaveBeenCalled();
  });
});

// ── scrub while trimming ─────────────────────────────────────────────────────

describe('dragging a trim handle scrubs the video (owner, 2026-08-17)', () => {
  const dragHandle = (t: HTMLElement, handle: HTMLElement, xs: number[]) => {
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
    for (const x of xs) {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, bubbles: true }));
    }
  };

  it('seeks the video while the END handle moves, so you tune against the frame', async () => {
    const t = mountScene(
      editProps({ src: SRC, startAt: 1, endAt: 40 }, { hotspots: [hotspot('a', 2, null)] })
    );
    const video = t.querySelector('video')!;
    video.dispatchEvent(new Event('loadedmetadata'));
    const before = video.currentTime;
    const rect = track(t)!.getBoundingClientRect();
    dragHandle(t, endTab(t)!, [rect.left + 40, rect.left + 60]);
    // The seek is coalesced to one animation frame, so let a frame elapse.
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    flushSync();
    expect(video.currentTime).not.toBe(before);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });

  it('shows a live readout that follows the pointer, and clears it on release', async () => {
    const t = mountScene(
      editProps({ src: SRC, startAt: 1, endAt: 40 }, { hotspots: [hotspot('a', 2, null)] })
    );
    const rect = track(t)!.getBoundingClientRect();
    dragHandle(t, startTab(t)!, [rect.left + 30]);
    flushSync();
    const pill = t.querySelector('[data-video-trim-readout]');
    expect(pill).not.toBeNull();
    expect(pill?.textContent?.trim()).toMatch(/^starts \d/);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    flushSync();
    expect(t.querySelector('[data-video-trim-readout]')).toBeNull();
  });

  it('still writes exactly once, on release — the scrub is transient', async () => {
    const onSetEndAt = vi.fn();
    const t = mountScene(
      editProps(
        { src: SRC, startAt: 1, endAt: 40 },
        { hotspots: [hotspot('a', 2, null)], onSetEndAt }
      )
    );
    const rect = track(t)!.getBoundingClientRect();
    dragHandle(t, endTab(t)!, [rect.left + 20, rect.left + 40, rect.left + 60]);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(onSetEndAt).not.toHaveBeenCalled();
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    expect(onSetEndAt).toHaveBeenCalledTimes(1);
  });
});

// ── the trim grips must not steal a region's own edge ───────────────────────

describe('a selected region outranks the trim grips', () => {
  // Owner, 2026-08-17: drew a lasso region and "could not get to select the end
  // of the region so that I could drag it back in". Systematic, not bad luck —
  // an open window (`end: null`) now runs to the TRIM end, so every open
  // region's right edge lands exactly under the END grip.
  const z = (el: Element | null) =>
    el ? Number.parseInt((el as HTMLElement).style.zIndex || '0', 10) : Number.NaN;
  const selectedBar = (t: HTMLElement) =>
    t.querySelector<HTMLElement>('[role="slider"][aria-label^="Move region"]');

  it('paints the selected bar ABOVE both trim grips', () => {
    const t = mountScene(
      editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 5, null)], selectedId: 'a' })
    );
    const bar = selectedBar(t)!;
    expect(bar).toBeTruthy();
    expect(z(bar)).toBeGreaterThan(z(startTab(t)));
    expect(z(bar)).toBeGreaterThan(z(endTab(t)));
  });

  it('dims the grips while a region is selected, so the yield is visible', () => {
    const t = mountScene(
      editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 5, null)], selectedId: 'a' })
    );
    expect(endTab(t)!.className).toContain('opacity-45');
    expect(startTab(t)!.className).toContain('opacity-45');
  });

  it('restores the grips at full strength when nothing is selected', () => {
    const t = mountScene(editProps({ src: SRC, endAt: 40 }, { hotspots: [hotspot('a', 5, null)] }));
    expect(endTab(t)!.className).not.toContain('opacity-45');
    expect(startTab(t)!.className).not.toContain('opacity-45');
  });
});

// ── the interaction-priority rule, at the DOM ───────────────────────────────

describe('timeline interaction priority (rule 3 + rule 4)', () => {
  it('rule 4 — every inert mark on the track takes no pointer events', () => {
    const t = mountScene(
      editProps(
        { src: SRC, startAt: 5, endAt: 40 },
        { hotspots: [hotspot('a', 10, null, true), hotspot('b', 12, 20)] }
      )
    );
    const trackEl = track(t)!;
    // Hatching, the trim guide lines, the stop marks and the playhead are
    // information. If any of them starts eating clicks, a drag lands on nothing.
    const inert = [...trackEl.querySelectorAll<HTMLElement>('[aria-hidden="true"]')];
    expect(inert.length).toBeGreaterThan(0);
    for (const el of inert) {
      const takesEvents =
        !el.className.includes('pointer-events-none') &&
        !(el.closest('[class*="pointer-events-none"]') !== null);
      expect(takesEvents).toBe(false);
    }
  });

  it('rule 3 — the transient scrub strip shares no pixels with the saved track', () => {
    const t = mountScene(editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)] }));
    const zone = t.querySelector<HTMLElement>('[data-video-scrub-zone]')!;
    const trackEl = track(t)!;
    expect(trackEl.contains(zone)).toBe(false);
    expect(zone.contains(trackEl)).toBe(false);
    // and it is the element immediately before the track, not floating over it
    expect(zone.nextElementSibling).toBe(trackEl);
  });
});

// ── keyboard: the slider contract ───────────────────────────────────────────

describe('timeline sliders — keyboard', () => {
  const key = (el: HTMLElement, k: string, shiftKey = false) => {
    const event = new KeyboardEvent('keydown', {
      key: k,
      shiftKey,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    flushSync();
    return event;
  };
  // No metadata in jsdom, so the track length is the fallback: last region
  // end + 30s. With region a at 10–20s that is 50s.
  const regionBar = (t: HTMLElement) =>
    t.querySelector<HTMLElement>('[role="slider"][aria-label^="Move region"]')!;

  it('moves the selected region window by 0.1s, or 1s with Shift', () => {
    const onUpdateRegion = vi.fn();
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)], selectedId: 'a', onUpdateRegion })
    );
    const bar = regionBar(t);
    expect(key(bar, 'ArrowRight').defaultPrevented).toBe(true);
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 10.1, end: 20.1 })
    );
    key(bar, 'ArrowLeft', true);
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 9, end: 19 })
    );
  });

  it('moves the region window with ArrowUp/ArrowDown like Right/Left', () => {
    const onUpdateRegion = vi.fn();
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)], selectedId: 'a', onUpdateRegion })
    );
    const bar = regionBar(t);
    expect(key(bar, 'ArrowUp').defaultPrevented).toBe(true);
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 10.1, end: 20.1 })
    );
    key(bar, 'ArrowDown', true);
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 9, end: 19 })
    );
  });

  it('jumps the region window to the timeline bounds with Home/End, keeping its span', () => {
    const onUpdateRegion = vi.fn();
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)], selectedId: 'a', onUpdateRegion })
    );
    const bar = regionBar(t);
    key(bar, 'Home');
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 0, end: 10 })
    );
    key(bar, 'End');
    expect(onUpdateRegion).toHaveBeenLastCalledWith(
      'a',
      expect.objectContaining({ start: 40, end: 50 })
    );
  });

  it('does not write when the window is already at the bound', () => {
    const onUpdateRegion = vi.fn();
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 0, 20)], selectedId: 'a', onUpdateRegion })
    );
    key(regionBar(t), 'Home');
    key(regionBar(t), 'ArrowLeft');
    expect(onUpdateRegion).not.toHaveBeenCalled();
  });

  it('ignores other keys and keeps Enter as seek, not a move', () => {
    const onUpdateRegion = vi.fn();
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)], selectedId: 'a', onUpdateRegion })
    );
    expect(key(regionBar(t), 'a').defaultPrevented).toBe(false);
    key(regionBar(t), 'Enter');
    expect(onUpdateRegion).not.toHaveBeenCalled();
  });

  it('announces the region window as a range of formatted times', () => {
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)], selectedId: 'a' })
    );
    const bar = regionBar(t);
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('40');
    expect(bar.getAttribute('aria-valuenow')).toBe('10');
    expect(bar.getAttribute('aria-valuetext')).toBe('10.0s to 20.0s');
  });

  it('steps the START handle and sends Home to no trim', () => {
    const onSetStartAt = vi.fn();
    const t = mountScene(
      editProps({ src: SRC, startAt: 12 }, { hotspots: [hotspot('a', 10, 20)], onSetStartAt })
    );
    const start = startTab(t)!;
    key(start, 'ArrowRight');
    expect(onSetStartAt).toHaveBeenLastCalledWith(12.1);
    key(start, 'ArrowLeft', true);
    expect(onSetStartAt).toHaveBeenLastCalledWith(11);
    key(start, 'ArrowUp');
    expect(onSetStartAt).toHaveBeenLastCalledWith(12.1);
    key(start, 'ArrowDown', true);
    expect(onSetStartAt).toHaveBeenLastCalledWith(11);
    key(start, 'Home');
    expect(onSetStartAt).toHaveBeenLastCalledWith(null);
    expect(start.getAttribute('aria-valuemin')).toBe('0');
    expect(start.getAttribute('aria-valuemax')).toBe('50');
    expect(start.getAttribute('aria-valuenow')).toBe('12');
    expect(start.getAttribute('aria-valuetext')).toBe('12.0s');
  });

  it('steps the END handle, clamps it past the start, and sends End to no trim', () => {
    const onSetEndAt = vi.fn();
    const t = mountScene(
      editProps(
        { src: SRC, startAt: 5, endAt: 40 },
        { hotspots: [hotspot('a', 10, 20)], onSetEndAt }
      )
    );
    const end = endTab(t)!;
    key(end, 'ArrowLeft');
    expect(onSetEndAt).toHaveBeenLastCalledWith(39.9);
    key(end, 'ArrowRight', true);
    expect(onSetEndAt).toHaveBeenLastCalledWith(41);
    key(end, 'Home');
    expect(onSetEndAt).toHaveBeenLastCalledWith(5.5);
    key(end, 'End');
    expect(onSetEndAt).toHaveBeenLastCalledWith(null);
    expect(end.getAttribute('aria-valuemin')).toBe('5.5');
    expect(end.getAttribute('aria-valuemax')).toBe('50');
    expect(end.getAttribute('aria-valuenow')).toBe('40');
    expect(end.getAttribute('aria-valuetext')).toBe('40.0s');
  });

  it('keeps the pointer-only scrub strip out of the accessibility tree', () => {
    const t = mountScene(editProps({ src: SRC }, { hotspots: [hotspot('a', 10, 20)] }));
    const zone = t.querySelector<HTMLElement>('[data-video-scrub-zone]')!;
    expect(zone.getAttribute('aria-hidden')).toBe('true');
    expect(zone.hasAttribute('role')).toBe(false);
    expect(zone.hasAttribute('tabindex')).toBe(false);
  });
});

// ── the drag readout must never outlive the drag ────────────────────────────

describe('a failed persist still ends the gesture', () => {
  // Owner, 2026-08-17: the region-window readout pill "gets stuck ... even after
  // I let go", showing stale times. By the time the persist runs the window
  // listeners are already detached, so if it throws, nothing can clear the
  // gesture afterwards and the pill is pinned to the screen.
  //
  // Note the exception does NOT propagate out of dispatchEvent — the event system
  // swallows listener errors — which is precisely why this failed silently and
  // looked like a stuck tooltip rather than a crash.
  it('clears the readout even when onUpdateRegion throws', () => {
    const onUpdateRegion = vi.fn(() => {
      throw new Error('host write blew up');
    });
    const t = mountScene(
      editProps({ src: SRC }, { hotspots: [hotspot('a', 5, 20)], selectedId: 'a', onUpdateRegion })
    );
    const bar = t.querySelector<HTMLElement>('[role="slider"][aria-label^="Move region"]')!;
    const trackEl = track(t)!;
    // jsdom has no layout, so the track measures 0 wide and the drag maths
    // produces no change at all — without this the persist never runs and the
    // test passes vacuously.
    trackEl.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 600, bottom: 40, width: 600, height: 40, x: 0, y: 0 }) as DOMRect;
    const pill = () => t.querySelector('[data-video-drag-readout]');

    bar.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 40, bubbles: true, cancelable: true })
    );
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, bubbles: true }));
    flushSync();
    expect(pill()).not.toBeNull();

    // The throw is deliberate; keep it from being reported as an unhandled error
    // and turning a passing suite noisy.
    const swallow = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener('error', swallow);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    window.removeEventListener('error', swallow);
    flushSync();

    expect(onUpdateRegion).toHaveBeenCalledTimes(1);
    expect(pill()).toBeNull();
  });
});
