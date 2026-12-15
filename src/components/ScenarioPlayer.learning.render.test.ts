import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import type { LearningPlayerHost } from '@/lib/learning/contract';
import type { Scenario } from '@/types/scenario';
import ScenarioPlayer from './ScenarioPlayer.svelte';

let cleanup: (() => void) | null = null;

const scenario: Scenario = {
  id: 'learning-player',
  version: '2.1',
  startNodeId: 'start',
  meta: {
    title: 'Learning Player',
    created: '2026-01-01T00:00:00.000Z',
    modified: '2026-01-01T00:00:00.000Z',
  },
  settings: { allowReplay: true, undoModel: 'linear' },
  nodes: [
    {
      id: 'start',
      type: 'start',
      position: { x: 0, y: 0 },
      data: {
        title: 'Start Scene',
        content: 'Choose.',
        outputs: [{ id: 'go', label: 'Finish' }],
      },
    },
    {
      id: 'end',
      type: 'outcome',
      position: { x: 100, y: 0 },
      data: {
        title: 'End Scene',
        content: 'Done.',
        outputs: [],
        outcome: { type: 'success' },
      },
    },
  ],
  edges: [{ id: 'edge', source: 'start', sourceHandle: 'go', target: 'end' }],
};

async function render(host: LearningPlayerHost) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioPlayer as never, {
    target,
    props: {
      liveScenario: scenario,
      packageMode: true,
      embedded: true,
      learningHost: host,
      showNavigation: false,
      showResultExport: false,
    },
  }) as unknown as { suspend(): void };
  flushSync();
  await tick();
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return { target, player: () => component };
}

function button(target: HTMLElement, text: string): HTMLButtonElement {
  const match = [...target.querySelectorAll<HTMLButtonElement>('button')].find((candidate) =>
    candidate.textContent?.includes(text)
  );
  expect(match).toBeTruthy();
  return match!;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('ScenarioPlayer learning host boundary', () => {
  it('runs entirely in memory, emits route/progress/completion, and hides site/export chrome', async () => {
    const host: LearningPlayerHost = {
      onProgress: vi.fn(),
      onCheckpoint: vi.fn(),
      onComplete: vi.fn(),
      onTerminate: vi.fn(),
    };
    const { target } = await render(host);

    expect(target.querySelector('header')).toBeNull();
    expect(target.querySelector('a[href="/scenarios"]')).toBeNull();
    expect(target.textContent).not.toContain('Save results');
    expect(localStorage.getItem(`cynario_playlog_${scenario.id}`)).toBeNull();

    button(target, 'Finish').click();
    flushSync();
    await tick();
    flushSync();

    expect(host.onCheckpoint).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'route', nodeId: 'end', isComplete: true })
    );
    expect(host.onComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: 'end',
        result: expect.objectContaining({ complete: true }),
      })
    );
    expect(target.textContent).toContain('Successful outcome');
    expect(
      Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter(
        (key) => key?.startsWith('cynario_presentation_events_')
      )
    ).toEqual([]);
  });

  it('exposes explicit suspend as a semantic checkpoint for the host shell', async () => {
    const calls: string[] = [];
    const host: LearningPlayerHost = {
      onCheckpoint(update) {
        calls.push(`checkpoint:${update.reason}:${update.nodeId}`);
      },
      onTerminate(reason) {
        calls.push(`terminate:${reason}`);
      },
    };
    const { player } = await render(host);

    player()?.suspend();
    await tick();

    expect(calls).toEqual(['checkpoint:suspend:start']);
  });
});
