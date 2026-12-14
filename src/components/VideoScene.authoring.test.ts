/**
 * Focused Video authoring viewport regressions. These pin the edit-only fitted
 * stage and its local escape hatch without involving global panel geometry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import type { ResolvedVideoSrc } from '@/lib/video/videoSource';
import type { VideoSceneConfig } from '@/lib/video/videoScene';
import { updateSetting } from '@/stores/settingsStore';
import { regionActionMenu } from '@/lib/spatial/regionActions';
import VideoScene from './VideoScene.svelte';
import * as assetStore from '@/lib/assets/assetStore';
import { DEFAULT_VIDEO_MAX_BYTES } from '@/lib/assets/assetRef';

const config: VideoSceneConfig = { src: 'asset:sha256-test' };
const resolved: ResolvedVideoSrc = {
  kind: 'file',
  playableUrl: 'blob:video-test',
  local: true,
  requiresConsent: false,
};

let mounted: { target: HTMLElement; cleanup: () => void } | null = null;

function mountComp(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(VideoScene as never, { target, props });
  flushSync();
  mounted = {
    target,
    cleanup: () => {
      unmount(comp);
      target.remove();
    },
  };
  return mounted;
}

afterEach(() => {
  mounted?.cleanup();
  mounted = null;
  updateSetting('autoLoadRemoteVideos', null);
  sessionStorage.clear();
  regionActionMenu.set(null);
  vi.restoreAllMocks();
});

function editProps(extra: Record<string, unknown> = {}) {
  return {
    mode: 'edit',
    config,
    resolved,
    authoringViewportWidth: 800,
    authoringViewportHeight: 400,
    ...extra,
  };
}

describe('VideoScene authoring viewport', () => {
  it('passes the separate video cap for a 286 MiB file without allocating its bytes', async () => {
    const file = new File(['tiny fixture'], 'local.mp4', { type: 'video/mp4' });
    Object.defineProperty(file, 'size', { value: 286 * 1024 * 1024 });
    const ref = `asset:sha256-${'a'.repeat(64)}` as const;
    const write = vi.spyOn(assetStore, 'putAsset').mockResolvedValue({
      ref,
      hash: 'a'.repeat(64),
      size: file.size,
      stored: 'created',
    });
    const onSetSrc = vi.fn();
    const { target } = mountComp(editProps({ config: null, resolved: null, onSetSrc }));
    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(onSetSrc).toHaveBeenCalledWith(ref));
    expect(write).toHaveBeenCalledWith(file, {
      allow: ['video/'],
      maxBytes: DEFAULT_VIDEO_MAX_BYTES,
    });
  });
  it('fits the edit stage by default and keeps the toolbar sticky', () => {
    const { target } = mountComp(editProps());
    const surface = target.querySelector<HTMLElement>('[data-video-authoring-surface]')!;
    const stage = target.querySelector<HTMLElement>('[data-video-authoring-stage]')!;
    const toolbar = target.querySelector<HTMLElement>('[data-video-authoring-toolbar]')!;

    expect(surface.dataset.videoStageSize).toBe('fit');
    expect(Number.parseFloat(surface.style.width)).toBeCloseTo(583.11, 1);
    expect(Number.parseFloat(stage.style.height)).toBeCloseTo(328, 1);
    expect(toolbar.classList.contains('sticky')).toBe(true);
    expect(toolbar.textContent).toContain('Browse');
    expect(toolbar.textContent).toContain('Rectangle');
    expect(toolbar.textContent).toContain('Polygon');
    expect(toolbar.textContent).toContain('Lasso');

    const rectangle = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Rectangle'
    )!;
    const polygon = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Polygon'
    )!;
    const lasso = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Lasso'
    )!;
    const before = { width: surface.style.width, height: stage.style.height };
    expect(rectangle.disabled).toBe(false);
    expect(polygon.disabled).toBe(false);
    expect(lasso.disabled).toBe(false);

    rectangle.click();
    flushSync();

    expect(rectangle.getAttribute('aria-pressed')).toBe('true');
    expect({ width: surface.style.width, height: stage.style.height }).toEqual(before);
  });

  it('expands to content width and returns to the fitted size', () => {
    const { target } = mountComp(editProps());
    const surface = target.querySelector<HTMLElement>('[data-video-authoring-surface]')!;
    const stage = target.querySelector<HTMLElement>('[data-video-authoring-stage]')!;
    const toggle = target.querySelector<HTMLButtonElement>('[data-video-stage-toggle]')!;

    expect(toggle.getAttribute('aria-label')).toBe('Expand video stage');
    toggle.click();
    flushSync();
    expect(surface.dataset.videoStageSize).toBe('expanded');
    expect(surface.style.width).toBe('800px');
    expect(stage.style.height).toBe('450px');
    expect(toggle.getAttribute('aria-label')).toBe('Fit video stage');

    toggle.click();
    flushSync();
    expect(surface.dataset.videoStageSize).toBe('fit');
    expect(Number.parseFloat(surface.style.width)).toBeCloseTo(583.11, 1);
    expect(Number.parseFloat(stage.style.height)).toBeCloseTo(328, 1);
  });

  it.each([
    {
      name: 'consent',
      props: {
        config: { src: 'https://example.com/video.mp4' },
        resolved: {
          kind: 'file',
          playableUrl: 'https://example.com/video.mp4',
          local: false,
          requiresConsent: true,
        },
      },
      text: 'Auto-load remote videos by default?',
    },
    { name: 'loading', props: { resolved: null, resolving: true }, text: 'Loading video…' },
    {
      name: 'unavailable',
      props: { resolved: null, resolving: false },
      text: "This video isn't available on this device",
    },
  ])('uses the same fitted stage box while $name', ({ props, text }) => {
    const { target } = mountComp(editProps(props));
    const stage = target.querySelector<HTMLElement>('[data-video-authoring-stage]')!;
    expect(stage.dataset.videoStageSize).toBe('fit');
    expect(Number.parseFloat(stage.style.width)).toBeCloseTo(583.11, 1);
    expect(Number.parseFloat(stage.style.height)).toBeCloseTo(328, 1);
    expect(target.textContent).toContain(text);
  });

  it('persists No and falls through to the explicit host load gate', () => {
    const { target } = mountComp(
      editProps({
        config: { src: 'https://example.com/video.mp4' },
        resolved: {
          kind: 'file',
          playableUrl: 'https://example.com/video.mp4',
          local: false,
          requiresConsent: true,
        },
      })
    );
    const no = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('No, click to load')
    )!;
    no.click();
    flushSync();
    expect(target.textContent).toContain('Load video');
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').autoLoadRemoteVideos).toBe(
      false
    );
    expect(target.querySelector('video')).toBeNull();
  });

  it('fails closed when the persisted remote-loading preference is malformed', () => {
    updateSetting('autoLoadRemoteVideos', 'false' as never);
    const { target } = mountComp(
      editProps({
        config: { src: 'https://example.com/video.mp4' },
        resolved: {
          kind: 'file',
          playableUrl: 'https://example.com/video.mp4',
          local: false,
          requiresConsent: true,
        },
      })
    );
    expect(target.querySelector('video')).toBeNull();
  });

  it('omits a third-party poster from an otherwise consent-free video', () => {
    const { target } = mountComp(
      editProps({ config: { src: '/video.webm', poster: 'https://tracker.example/pixel.png' } })
    );
    expect(target.querySelector('video')?.getAttribute('poster')).toBeNull();
  });

  it('persists Yes and mounts the remote player without autoplay', () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    const { target } = mountComp(
      editProps({
        config: { src: 'https://example.com/video.mp4' },
        resolved: {
          kind: 'file',
          playableUrl: 'https://example.com/video.mp4',
          local: false,
          requiresConsent: true,
        },
      })
    );
    const yes = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Yes, auto-load')
    )!;
    yes.click();
    flushSync();
    expect(target.querySelector('video')).not.toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('cynario_settings') ?? '{}').autoLoadRemoteVideos).toBe(
      true
    );
  });

  it('opens the shared region menu from an authored Video tag', () => {
    const onSelectRegion = vi.fn();
    const { target } = mountComp(
      editProps({
        playbackKey: 'video-node',
        selectedId: null,
        onSelectRegion,
        hotspots: [
          {
            output: { id: 'region-1', type: 'area', label: 'Console' },
            gate: { visible: true, enabled: true },
            region: {
              v: 1,
              geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
              start: 0,
              end: 5,
            },
          },
        ],
      })
    );
    const tag = target.querySelector<HTMLButtonElement>('button[data-region-id="region-1"]')!;
    tag.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 90 })
    );

    expect(onSelectRegion).toHaveBeenCalledWith('region-1');
    expect(get(regionActionMenu)?.target).toEqual({
      nodeId: 'video-node',
      outputId: 'region-1',
      mediaKind: 'video',
    });
  });

  it('opens the same shared menu from a timeline-only region projection', () => {
    const onSelectRegion = vi.fn();
    const { target } = mountComp(
      editProps({
        playbackKey: 'video-node',
        selectedId: null,
        onSelectRegion,
        hotspots: [
          {
            output: { id: 'region-1', type: 'area', label: 'Console' },
            gate: { visible: true, enabled: true },
            region: {
              v: 1,
              geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
              start: 0,
              end: 5,
            },
          },
        ],
      })
    );
    const bar = target.querySelector<HTMLButtonElement>(
      '[data-video-region-timeline] button[aria-label="Select region Console"]'
    )!;
    bar.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 80, clientY: 90 })
    );

    expect(onSelectRegion).toHaveBeenCalledWith('region-1');
    expect(get(regionActionMenu)?.target).toEqual({
      nodeId: 'video-node',
      outputId: 'region-1',
      mediaKind: 'video',
    });
  });

  it('uses the shared vertex handles to update a selected polygon once per keyboard nudge', () => {
    const onUpdateRegion = vi.fn();
    const polygonRegion = {
      v: 1 as const,
      geometry: {
        kind: 'polygon' as const,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.4, y: 0.8 },
        ],
      },
      start: 0,
      end: 5,
    };
    const { target } = mountComp(
      editProps({
        playbackKey: 'video-node',
        selectedId: 'region-1',
        onUpdateRegion,
        hotspots: [
          {
            output: { id: 'region-1', type: 'area', label: 'Console' },
            gate: { visible: true, enabled: true },
            region: polygonRegion,
          },
        ],
      })
    );
    const handles = target.querySelectorAll<HTMLButtonElement>('[data-spatial-vertex-index]');
    expect(handles).toHaveLength(3);
    handles[0].dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(onUpdateRegion).toHaveBeenCalledWith('region-1', {
      ...polygonRegion,
      geometry: {
        ...polygonRegion.geometry,
        points: [
          { x: 0.1, y: 0.21 },
          { x: 0.8, y: 0.2 },
          { x: 0.4, y: 0.8 },
        ],
      },
    });
  });

  it.each(['play', 'view'] as const)('does not expose authoring controls in %s mode', (mode) => {
    const { target } = mountComp({ mode, config, resolved });
    expect(target.querySelector('[data-video-authoring-toolbar]')).toBeNull();
    expect(target.querySelector('[data-video-stage-toggle]')).toBeNull();
    expect(target.querySelector('[data-video-authoring-surface]')).toBeNull();
  });

  it('keeps drawn geometry normalized to the fitted stage', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onCreateRegion = vi.fn();
    const { target } = mountComp(editProps({ onCreateRegion }));
    const stage = target.querySelector<HTMLElement>('[data-video-authoring-stage]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 612,
      bottom: 338,
      width: 512,
      height: 288,
      toJSON: () => ({}),
    });

    const rectangle = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Rectangle'
    )!;
    rectangle.click();
    flushSync();

    const overlay = stage.querySelector<HTMLElement>(':scope > .absolute.inset-0')!;
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        clientX: 151.2,
        clientY: 78.8,
      })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 1,
        clientX: 356,
        clientY: 194,
      })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 1,
        clientX: 356,
        clientY: 194,
      })
    );
    flushSync();

    expect(onCreateRegion).toHaveBeenCalledTimes(1);
    const region = onCreateRegion.mock.calls[0]![0];
    expect(region).toMatchObject({
      v: 1,
      geometry: {
        kind: 'rect',
        y: 0.1,
        width: 0.4,
        height: 0.4,
      },
      start: 0,
      end: null,
      pause: false,
    });
    expect(region.geometry.x).toBeCloseTo(0.1);
  });

  it('creates a click-point polygon live at the current time and returns to Browse', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const onCreateRegion = vi.fn();
    const { target } = mountComp(editProps({ onCreateRegion }));
    const stage = target.querySelector<HTMLElement>('[data-video-authoring-stage]')!;
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 612,
      bottom: 338,
      width: 512,
      height: 288,
      toJSON: () => ({}),
    });
    const video = target.querySelector<HTMLVideoElement>('video')!;
    // A half-tenth used to round UP (12.45 → 12.5), leaving the fresh region
    // hidden while the authoring playhead remained paused at 12.45.
    video.currentTime = 12.45;
    video.dispatchEvent(new Event('timeupdate'));

    const polygon = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Polygon'
    )!;
    polygon.click();
    flushSync();

    const overlay = target.querySelector<HTMLElement>('[data-video-draw-overlay]')!;
    for (const [clientX, clientY] of [
      [151.2, 78.8],
      [509.6, 78.8],
      [304.8, 280.4],
    ]) {
      overlay.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          button: 0,
          clientX,
          clientY,
        })
      );
    }
    flushSync();

    expect(target.querySelector('[data-polygon-draft-controls]')?.textContent).toContain(
      '3/64 points'
    );
    overlay.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    flushSync();

    expect(onCreateRegion).toHaveBeenCalledTimes(1);
    expect(onCreateRegion.mock.calls[0]![0]).toEqual({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.4, y: 0.8 },
        ],
      },
      start: 12.4,
      end: null,
      pause: false,
    });
    expect(polygon.getAttribute('aria-pressed')).toBe('false');
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button')]
        .find((button) => button.textContent?.trim() === 'Browse')
        ?.getAttribute('aria-pressed')
    ).toBe('true');
  });
});
