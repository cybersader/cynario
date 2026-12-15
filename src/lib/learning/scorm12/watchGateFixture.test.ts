import { describe, expect, it } from 'vitest';
import { validateScenario } from '@/lib/validateScenario';
import { getNodeOutputs } from '@/types/scenario';
import {
  createScorm12WatchGateScenario,
  WATCH_GATE_COPY,
  WATCH_GATE_MEDIA_HEIGHT,
  WATCH_GATE_MEDIA_SHARE,
} from './watchGateFixture';

const assets = {
  video: 'asset:sha256-0000000000000000000000000000000000000000000000000000000000000001',
  poster: 'asset:sha256-0000000000000000000000000000000000000000000000000000000000000002',
} as const;

describe('packaged watch-gate fixture', () => {
  it('is a valid scenario, so the browser proof cannot fail for a fixture reason', () => {
    const result = validateScenario(createScorm12WatchGateScenario(assets));
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('actually gates: the clip Scene carries the whole-video requirement', () => {
    const scenario = createScorm12WatchGateScenario(assets);
    const clip = scenario.nodes.find((node) => node.id === 'clip')!;
    expect(clip.data.sceneMode).toBe('video');
    expect(clip.data.video?.requireWatch).toEqual({ v: 1 });
    // No authored trim: the window end is the file's own length, which is the case
    // the stored-coverage provenance repair is about.
    expect(clip.data.video?.startAt).toBeUndefined();
    expect(clip.data.video?.endAt).toBeUndefined();
  });

  it('AUTHORS the media height the packaged geometry case measures', () => {
    // The browser case asserts a published cap. A cap only exists because the Scene
    // asked for one, so the asking is pinned here: if this authoring is ever dropped
    // the packaged fit case would quietly fall back to measuring an uncapped Scene,
    // which proves nothing about the contract and would still go green.
    const scenario = createScorm12WatchGateScenario(assets);
    const clip = scenario.nodes.find((node) => node.id === 'clip')!;
    expect(clip.data.presentation?.media).toEqual({ v: 1, height: WATCH_GATE_MEDIA_HEIGHT });
    expect(WATCH_GATE_MEDIA_HEIGHT, 'fill is the share with no headroom of its own').toBe('fill');
    expect(WATCH_GATE_MEDIA_SHARE).toBe(1);
    // The OTHER Scenes stay unauthored, so the legacy uncapped default is still
    // what the rest of the packaged journey renders.
    for (const id of ['intro', 'done']) {
      expect(
        scenario.nodes.find((node) => node.id === id)!.data.presentation?.media
      ).toBeUndefined();
    }
    expect(scenario.settings?.presentation).toBeUndefined();
  });

  it('exposes exactly the labels the browser case drives', () => {
    const scenario = createScorm12WatchGateScenario(assets);
    const labels = scenario.nodes.flatMap((node) =>
      getNodeOutputs(node).map((output) => output.label)
    );
    expect(labels).toContain(WATCH_GATE_COPY.startLabel);
    expect(labels).toContain(WATCH_GATE_COPY.continueLabel);
    expect(
      getNodeOutputs(scenario.nodes.find((node) => node.id === 'done')!),
      'the terminal Scene must be terminal'
    ).toEqual([]);
  });
});
