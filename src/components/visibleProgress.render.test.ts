import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import MobileShell from './MobileShell.svelte';
import ScenarioPlayer from './ScenarioPlayer.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function fixture(): Scenario {
  return {
    id: 'visible-progress-removal',
    version: SCHEMA_VERSION,
    startNodeId: 'start',
    meta: {
      title: 'Progress truth fixture',
      created: '2026-09-02T00:00:00.000Z',
      modified: '2026-09-02T00:00:00.000Z',
    },
    settings: { showProgress: true, allowReplay: true, undoModel: 'linear' },
    nodes: [
      {
        id: 'start',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Initial response',
          content: 'Choose a route.',
          outputs: [{ id: 'finish', type: 'button', label: 'Finish' }],
        },
      },
      {
        id: 'end',
        type: 'outcome',
        position: { x: 100, y: 0 },
        data: { title: 'Complete response', content: 'Done.', outputs: [] },
      },
    ],
    edges: [{ id: 'edge', source: 'start', sourceHandle: 'finish', target: 'end' }],
  };
}

function render(component: unknown, props: Record<string, unknown>): HTMLElement {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const instance = mount(component as never, { target, props });
  mounted.push({ component: instance, target });
  flushSync();
  return target;
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const match = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === label || candidate.ariaLabel === label
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
  currentScenario.set(null);
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe('visible Scenario completion percentage removal', () => {
  it('keeps Player compatibility progress callbacks while rendering no percentage or bar', async () => {
    const value = fixture();
    const onProgress = vi.fn();
    window.history.replaceState(null, '', `/player?id=${value.id}`);
    const target = render(ScenarioPlayer, { liveScenario: value, onProgress });
    await tick();
    flushSync();

    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Initial response', percent: 50, isComplete: false })
    );
    expect(target.textContent).not.toContain('50%');
    expect(target.querySelector('progress, [aria-label="Scenario completion"]')).toBeNull();
    expect(target.querySelector('[style*="width: 50%"]')).toBeNull();

    button(target, 'Finish').click();
    flushSync();
    await tick();
    flushSync();
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Complete response', percent: 100, isComplete: true })
    );
    expect(target.textContent).not.toContain('100%');
  });

  it('renders the mobile Play title and actions without the compatibility percent hint', async () => {
    const value = fixture();
    currentScenario.set(value);
    const target = render(MobileShell, { onNavigateScenarioHome: vi.fn() });
    button(target, 'Play').click();
    flushSync();
    await tick();
    flushSync();

    expect(target.textContent).toContain('Initial response');
    expect(target.textContent).not.toContain('% through');
    expect(target.textContent).not.toContain('50%');
    expect(target.querySelector('progress, [aria-label="Scenario completion"]')).toBeNull();
    expect(button(target, 'Restart').classList).toContain('h-11');
  });
});
