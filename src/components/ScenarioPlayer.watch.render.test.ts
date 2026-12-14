import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import type { LearningPlayerHost } from '@/lib/learning/contract';
import type { BackPolicy, Output, Scenario, ScenarioNode } from '@/types/scenario';
import { recordChoice, startSession } from '@/lib/runtime/playLog';
import {
  encodeWatchCoverage,
  watchAttemptKey,
  watchSourceKey,
  type WatchedCoverageV1,
} from '@/lib/video/watchCoverage';
import ScenarioPlayer from './ScenarioPlayer.svelte';

/**
 * Component-level proof for the required-whole-video gate.
 *
 * These tests deliberately do NOT simulate "enough playback happened" with a
 * timer or a rate. The only thing they ever hand the component is a
 * `TimeRanges`-shaped object standing in for `HTMLMediaElement.played` — the
 * same contract a real user agent fills in — so a test cannot certify coverage
 * that a browser would not have certified. Arithmetic on those ranges is pinned
 * separately in src/lib/video/watchCoverage.test.ts.
 */

let cleanup: (() => void) | null = null;

const CREATED = '2026-01-01T00:00:00.000Z';
// Root-relative: same-origin media needs no consent gate, so the native
// <video> mounts directly and the test exercises the gate, not the gate's gate.
const CLIP = '/media/briefing.mp4';

function videoNode(
  overrides: {
    requireWatch?: boolean;
    src?: string;
    startAt?: number;
    endAt?: number;
    terminal?: boolean;
    backPolicy?: BackPolicy;
  } = {}
): ScenarioNode {
  return {
    id: 'clip',
    type: 'decision',
    position: { x: 100, y: 0 },
    data: {
      title: 'Incident briefing',
      content: '',
      sceneMode: 'video',
      outputs: overrides.terminal ? [] : [{ id: 'go', label: 'Finish briefing' }],
      ...(overrides.backPolicy ? { backPolicy: overrides.backPolicy } : {}),
      video: {
        src: overrides.src ?? CLIP,
        ...(overrides.startAt === undefined ? {} : { startAt: overrides.startAt }),
        ...(overrides.endAt === undefined ? {} : { endAt: overrides.endAt }),
        ...(overrides.requireWatch ? { requireWatch: { v: 1 as const } } : {}),
      },
      ...(overrides.terminal ? { outcome: { type: 'success' as const } } : {}),
    },
  };
}

function scenario(node: ScenarioNode, settings?: { allowBackNavigation?: boolean }): Scenario {
  const terminal = node.data.outputs?.length === 0;
  return {
    id: 'watch-gate-player',
    version: '3',
    startNodeId: 'intro',
    meta: { title: 'Watch gate', created: CREATED, modified: CREATED },
    settings: { allowReplay: true, undoModel: 'linear', ...settings },
    nodes: [
      {
        id: 'intro',
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Intro', content: '', outputs: [{ id: 'begin', label: 'Begin' }] },
      },
      node,
      ...(terminal
        ? []
        : [
            {
              id: 'end',
              type: 'outcome' as const,
              position: { x: 200, y: 0 },
              data: {
                title: 'Debrief',
                content: '',
                outputs: [],
                outcome: { type: 'success' as const },
              },
            },
          ]),
    ],
    edges: [
      { id: 'e1', source: 'intro', sourceHandle: 'begin', target: 'clip' },
      ...(terminal ? [] : [{ id: 'e2', source: 'clip', sourceHandle: 'go', target: 'end' }]),
    ],
  };
}

type Mounted = {
  target: HTMLElement;
  host: Required<Pick<LearningPlayerHost, 'onProgress' | 'onCheckpoint' | 'onComplete'>>;
};

async function render(
  fixture: Scenario,
  extraProps: Record<string, unknown> = {}
): Promise<Mounted> {
  const host = {
    onProgress: vi.fn(),
    onCheckpoint: vi.fn(),
    onComplete: vi.fn(),
  };
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, {
    target,
    props: {
      liveScenario: fixture,
      packageMode: true,
      embedded: true,
      learningHost: host,
      showNavigation: false,
      showResultExport: false,
      ...extraProps,
    },
  });
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  await settle();
  return { target, host };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    flushSync();
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

function button(target: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
      candidate.textContent?.includes(text)
    ) ?? null
  );
}

async function enterClip(target: HTMLElement): Promise<void> {
  button(target, 'Begin')!.click();
  await settle();
}

/** A stand-in for the user agent's own played-range bookkeeping. */
function timeRanges(spans: Array<[number, number]>) {
  return {
    length: spans.length,
    start: (i: number) => spans[i][0],
    end: (i: number) => spans[i][1],
  };
}

/**
 * Report playback the way a browser would: the element's own `played` set plus
 * its real lifecycle events. Nothing here invents coverage.
 */
async function reportPlayed(
  target: HTMLElement,
  options: { duration: number; played: Array<[number, number]>; ended: boolean }
): Promise<HTMLVideoElement> {
  const element = target.querySelector('video');
  expect(element, 'the Scene should have mounted a native <video>').toBeTruthy();
  const video = element as HTMLVideoElement;
  Object.defineProperty(video, 'duration', { value: options.duration, configurable: true });
  Object.defineProperty(video, 'played', {
    value: timeRanges(options.played),
    configurable: true,
  });
  Object.defineProperty(video, 'readyState', { value: 1, configurable: true });
  video.dispatchEvent(new Event('loadedmetadata'));
  await settle();
  video.dispatchEvent(new Event('play'));
  await settle();
  video.dispatchEvent(new Event('timeupdate'));
  await settle();
  if (options.ended) {
    video.dispatchEvent(new Event('ended'));
    await settle();
  }
  video.dispatchEvent(new Event('pause'));
  await settle();
  return video;
}

function gateNotice(target: HTMLElement): string {
  return target.querySelector('[data-watch-gate-notice]')?.textContent?.trim() ?? '';
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('required whole-video playback gate', () => {
  it('blocks the forward route before any playback evidence exists', async () => {
    const { target, host } = await render(scenario(videoNode({ requireWatch: true })));
    await enterClip(target);

    expect(gateNotice(target)).toContain('has not reported its length yet');
    const finish = button(target, 'Finish briefing');
    expect(finish).toBeTruthy();
    finish!.click();
    await settle();

    // Still on the gated Scene: absent evidence BLOCKS rather than defaulting open.
    expect(target.textContent).toContain('Incident briefing');
    expect(target.textContent).not.toContain('Debrief');
    expect(host.onCheckpoint).not.toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'end' }));
  });

  it('opens the forward route once the provider reports the whole window played', async () => {
    const { target } = await render(scenario(videoNode({ requireWatch: true })));
    await enterClip(target);

    await reportPlayed(target, { duration: 20, played: [[0, 20]], ended: true });
    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();

    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });

  it('keeps the route shut when a seek left an interior gap', async () => {
    const { target } = await render(scenario(videoNode({ requireWatch: true })));
    await enterClip(target);

    // Played 0-5 and 15-20: the 10 seconds in between were skipped, not watched.
    await reportPlayed(target, {
      duration: 20,
      played: [
        [0, 5],
        [15, 20],
      ],
      ended: true,
    });

    expect(gateNotice(target)).toContain('Watch this video to the end');
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });

  it('refuses a jump to the last frame — reaching the end is not watching', async () => {
    const { target } = await render(scenario(videoNode({ requireWatch: true })));
    await enterClip(target);

    await reportPlayed(target, { duration: 20, played: [[19.9, 20]], ended: true });

    expect(gateNotice(target)).toContain('Watch this video to the end');
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });

  it('credits only the authored trim window, not the whole file', async () => {
    const { target } = await render(
      scenario(videoNode({ requireWatch: true, startAt: 5, endAt: 10 }))
    );
    await enterClip(target);

    // The learner played 5-10. The 0-5 and 10-20 they never touched are outside
    // the Scene's own window and must not be required.
    await reportPlayed(target, { duration: 20, played: [[5, 10]], ended: false });

    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });

  it('leaves a Scene with no requirement exactly as it was', async () => {
    const { target } = await render(scenario(videoNode({ requireWatch: false })));
    await enterClip(target);

    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });
});

describe('terminal reporting under the gate', () => {
  it('renders the gated terminal Scene but withholds completion from the host', async () => {
    const { target, host } = await render(
      scenario(videoNode({ requireWatch: true, terminal: true }))
    );
    await enterClip(target);

    // The learner is on the Scene and can see its video — only the REPORT waits.
    expect(target.textContent).toContain('Incident briefing');
    expect(host.onComplete).not.toHaveBeenCalled();
    expect(host.onCheckpoint).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'clip', isComplete: false })
    );
  });

  it('reports completion as soon as the required playback is observed', async () => {
    const { target, host } = await render(
      scenario(videoNode({ requireWatch: true, terminal: true }))
    );
    await enterClip(target);
    expect(host.onComplete).not.toHaveBeenCalled();

    await reportPlayed(target, { duration: 12, played: [[0, 12]], ended: true });

    expect(host.onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'clip', isComplete: true })
    );
  });

  it('reports a terminal Scene with no requirement immediately, as before', async () => {
    const { target, host } = await render(
      scenario(videoNode({ requireWatch: false, terminal: true }))
    );
    await enterClip(target);
    expect(host.onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ nodeId: 'clip', isComplete: true })
    );
  });
});

describe('per-Scene Back policy', () => {
  async function backButton(fixture: Scenario) {
    const { target } = await render(fixture);
    await enterClip(target);
    return { target, back: target.querySelector<HTMLButtonElement>('[data-player-back]') };
  }

  it('inherits the scenario default when the Scene says nothing', async () => {
    const { back } = await backButton(scenario(videoNode()));
    expect(back).toBeTruthy();
  });

  it('refuses Back on a Scene that denies it', async () => {
    const { target, back } = await backButton(scenario(videoNode({ backPolicy: 'deny' })));
    expect(back).toBeNull();
    // Nothing else may route backwards either: the handler itself refuses.
    expect(target.textContent).toContain('Incident briefing');
  });

  it("honours a Scene's explicit allow over a scenario that disables Back", async () => {
    const { back } = await backButton(
      scenario(videoNode({ backPolicy: 'allow' }), { allowBackNavigation: false })
    );
    expect(back).toBeTruthy();
  });

  it('respects a scenario that disables Back when the Scene inherits', async () => {
    const { back } = await backButton(
      scenario(videoNode({ backPolicy: 'inherit' }), { allowBackNavigation: false })
    );
    expect(back).toBeNull();
  });

  it('steps back to the previous Scene when the policy allows it', async () => {
    const { target, back } = await backButton(scenario(videoNode()));
    back!.click();
    await settle();
    expect(target.textContent).toContain('Intro');
  });
});

describe('a provider that cannot report played ranges', () => {
  // A real YouTube watch URL: resolution classifies it as the embed surface, which
  // exposes no `played` set at all.
  const EMBED = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

  it('explains the actual obstacle instead of blaming the video length', async () => {
    // REGRESSION (review F1): the embed surface never calls onWatchProgress, so the
    // gate state came only from the absence of a report — 'indeterminate' — and told
    // the learner to reload and play again, which can never help. The incapability is
    // a property of the RESOLVED SOURCE, so the gate reads it there.
    const { target } = await render(scenario(videoNode({ requireWatch: true, src: EMBED })));
    await enterClip(target);

    expect(gateNotice(target)).toContain('cannot report which parts have played');
    expect(gateNotice(target)).not.toContain('has not reported its length yet');
  });

  it('still refuses the forward route — an unenforceable requirement fails closed', async () => {
    const { target, host } = await render(scenario(videoNode({ requireWatch: true, src: EMBED })));
    await enterClip(target);

    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Incident briefing');
    expect(target.textContent).not.toContain('Debrief');
    expect(host.onCheckpoint).not.toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'end' }));
  });

  it('leaves an embed Scene with no requirement completely alone', async () => {
    const { target } = await render(scenario(videoNode({ requireWatch: false, src: EMBED })));
    await enterClip(target);

    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });
});

describe('resuming an attempt that already satisfied the gate', () => {
  /** A host resume: the log stands on the gated Scene, with coverage beside it. */
  function resumedAt(
    fixture: Scenario,
    met: { sourceKey: string; start: number; end: number | null; t?: boolean } | null
  ) {
    let session = startSession(fixture, { seed: 7 });
    const begin = fixture.nodes[0].data.outputs![0] as Output;
    session = recordChoice(fixture, session, begin);
    expect(session.nodeId).toBe('clip');
    const log = session.log;
    const indexOf = new Map(fixture.nodes.map((node, i) => [node.id, i]));
    const coverage: WatchedCoverageV1 = {
      v: 1,
      a: watchAttemptKey(log.created, log.seed),
      n: {},
      m: met ? { clip: { k: met.sourceKey, s: met.start, e: met.end, t: met.t } } : {},
    };
    return {
      initialLog: log,
      initialWatch: encodeWatchCoverage(coverage, (id) => indexOf.get(id) ?? -1),
      hostEntry: 'resume' as const,
    };
  }

  it('opens the forward route from persisted coverage, with no live media signal', async () => {
    // REGRESSION (review F2): the sticky met record was written and shipped to the
    // host but never read back, so a resumed learner who had already watched the whole
    // video was re-blocked — permanently when the media no longer loaded at all.
    //
    // RE-SPEC (repair B): the record now has to SAY its end was the file's own length
    // (`t: false`), which every live observation does. The F2 case is unchanged.
    const fixture = scenario(videoNode({ requireWatch: true }));
    const { target } = await render(
      fixture,
      resumedAt(fixture, { sourceKey: watchSourceKey(CLIP), start: 0, end: 2000, t: false })
    );

    expect(target.textContent).toContain('Incident briefing');
    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });

  it('re-blocks a resume whose credit was earned on a trim the author has removed', async () => {
    // REGRESSION (repair B / receipt O2): the learner watched a 20s excerpt and the
    // author then deleted the trim. The stored end (2000) still "covers" the now-open
    // window numerically; only the provenance stops it becoming credit for the whole
    // file. The Scene is otherwise identical to the passing case above.
    const fixture = scenario(videoNode({ requireWatch: true }));
    const { target } = await render(
      fixture,
      resumedAt(fixture, { sourceKey: watchSourceKey(CLIP), start: 0, end: 2000, t: true })
    );

    expect(gateNotice(target)).toBeTruthy();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });

  it('still resumes a trimmed Scene the learner actually completed', async () => {
    // Narrowing or keeping the trim is not the defect: a record earned on the very
    // window still being asked for resumes exactly as before.
    const fixture = scenario(videoNode({ requireWatch: true, startAt: 5, endAt: 20 }));
    const { target } = await render(
      fixture,
      resumedAt(fixture, { sourceKey: watchSourceKey(CLIP), start: 500, end: 2000, t: true })
    );

    expect(target.querySelector('[data-watch-gate-notice]')).toBeNull();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).toContain('Debrief');
  });

  it('keeps blocking a resume whose stored record names a different source', async () => {
    const fixture = scenario(videoNode({ requireWatch: true }));
    const { target } = await render(
      fixture,
      resumedAt(fixture, { sourceKey: watchSourceKey('/media/other.mp4'), start: 0, end: 2000 })
    );

    expect(gateNotice(target)).toBeTruthy();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });

  it('keeps blocking a resume whose stored record cannot cover the authored window', async () => {
    // The Scene is trimmed 5-40s; the record only ever proved 5-10s.
    const fixture = scenario(videoNode({ requireWatch: true, startAt: 5, endAt: 40 }));
    const { target } = await render(
      fixture,
      resumedAt(fixture, { sourceKey: watchSourceKey(CLIP), start: 500, end: 1000 })
    );

    expect(gateNotice(target)).toBeTruthy();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });

  it('blocks a resume that carries no coverage at all', async () => {
    const fixture = scenario(videoNode({ requireWatch: true }));
    const { target } = await render(fixture, resumedAt(fixture, null));

    expect(gateNotice(target)).toBeTruthy();
    button(target, 'Finish briefing')!.click();
    await settle();
    expect(target.textContent).not.toContain('Debrief');
  });
});
