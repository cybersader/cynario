import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';

const navigationMocks = vi.hoisted(() => ({ navigateToBuilderScenario: vi.fn() }));
vi.mock('@/lib/builderNavigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/builderNavigation')>()),
  navigateToBuilderScenario: navigationMocks.navigateToBuilderScenario,
}));

import ScenarioList from './ScenarioList.svelte';
import { getScenario, saveScenario } from '@/lib/storage';
import { PLAYGROUND_SCENARIO_ID } from '@/lib/playgroundScenario';
import { scenarios } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';

function scenario(): Scenario {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    version: '3.0',
    meta: {
      title: 'Existing scenario',
      created: '2026-08-20T00:00:00.000Z',
      modified: '2026-08-20T00:00:00.000Z',
    },
    startNodeId: '20000000-0000-4000-8000-000000000001',
    nodes: [
      {
        id: '20000000-0000-4000-8000-000000000001',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Start',
          content: '',
          contentType: 'markdown',
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [],
  };
}

let component: ReturnType<typeof mount> | null = null;
let target: HTMLDivElement | null = null;

afterEach(() => {
  if (component) unmount(component);
  component = null;
  target?.remove();
  target = null;
  localStorage.clear();
  scenarios.set([]);
  navigationMocks.navigateToBuilderScenario.mockReset();
  document.body.replaceChildren();
});

function render(variant: 'full' | 'landing' = 'full'): HTMLDivElement {
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(ScenarioList as never, { target, props: { variant } });
  flushSync();
  return target;
}

describe('My scenarios empty state', () => {
  it.each(['full', 'landing'] as const)(
    'offers blank, AI and file starts in the empty %s library',
    (variant) => {
      const host = render(variant);

      expect(host.querySelector('[data-primary-actions]')).toBeNull();
      const empty = host.querySelector<HTMLElement>('[data-empty-library]')!;
      const action = (name: string) =>
        empty.querySelector<HTMLElement>(`[data-empty-primary-action="${name}"]`)!;
      expect(empty.querySelectorAll('[data-empty-primary-action]')).toHaveLength(3);
      expect(action('create').textContent).toContain('Start a new scenario');
      expect(action('create').textContent).toContain('Opens a blank canvas.');
      expect(action('create').getAttribute('href')).toBe('/builder?new=1');
      expect(action('ai').getAttribute('href')).toBe('/create/with-ai');
      expect(action('import')).toBeInstanceOf(HTMLButtonElement);

      const secondary = empty.querySelector('[data-empty-secondary-actions]')!;
      expect(Array.from(secondary.children, (el) => el.textContent?.trim())).toEqual([
        'Open playground',
        ...(variant === 'full' ? ['Review result files'] : []),
      ]);
      expect(action('import').textContent).toContain('Open a saved .cynario file.');
      expect(action('ai').textContent).toContain('Use your own AI assistant.');
      expect(secondary.querySelector('[data-open-playground="empty"]')?.textContent).toContain(
        'Open playground'
      );
      expect(secondary.querySelector('a[href="/results"]')?.textContent?.trim()).toBe(
        variant === 'full' ? 'Review result files' : undefined
      );
      action('import').click();
      flushSync();
      expect(
        document.querySelector('[role="dialog"][aria-label="Import a scenario"]')
      ).not.toBeNull();
    }
  );

  it('opens the stable persisted Playground ID through the ordinary click path', async () => {
    const host = render();
    const open = host.querySelector<HTMLButtonElement>('[data-open-playground="empty"]');
    expect(open).not.toBeNull();

    open!.click();
    await vi.waitFor(() =>
      expect(navigationMocks.navigateToBuilderScenario).toHaveBeenCalledWith(PLAYGROUND_SCENARIO_ID)
    );
    flushSync();

    const saved = getScenario(PLAYGROUND_SCENARIO_ID);
    expect(saved).toMatchObject({
      id: PLAYGROUND_SCENARIO_ID,
      version: '3.0',
      meta: { title: 'Cynario Playground' },
    });
    expect(saved?.nodes.length).toBeGreaterThan(1);
    expect(navigationMocks.navigateToBuilderScenario).toHaveBeenCalledOnce();
    expect(navigationMocks.navigateToBuilderScenario).toHaveBeenCalledWith(PLAYGROUND_SCENARIO_ID);
  });

  it('returns to the compact top toolbar after the library has content', async () => {
    expect(saveScenario(scenario()).persisted).toBe(true);
    const host = render();

    await new Promise((resolve) => setTimeout(resolve, 0));
    flushSync();

    const toolbar = host.querySelector<HTMLElement>('[data-primary-actions]');
    expect(toolbar).not.toBeNull();
    expect(host.querySelector('[data-empty-library]')).toBeNull();
    expect(toolbar?.textContent).toContain('New scenario');
    expect(toolbar?.textContent).toContain('Import');
    expect(
      toolbar?.querySelector('a[href="/create/with-ai"]')?.textContent?.replace(/\s+/g, ' ').trim()
    ).toBe('Create with AI');
  });
});
