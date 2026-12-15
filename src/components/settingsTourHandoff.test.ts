import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import BuilderSettings from './BuilderSettings.svelte';
import { activeTourStep, resetTourRunState } from '@/stores/tourStore';

let component: ReturnType<typeof mount> | null = null;

afterEach(() => {
  if (component) unmount(component);
  component = null;
  resetTourRunState();
  document.body.replaceChildren();
  localStorage.clear();
});

describe('Replay tour hands off from Settings', () => {
  it('closes its host before starting the walkthrough', async () => {
    resetTourRunState();
    let stepWhenHostClosed: string | null | undefined;
    const host = document.createElement('div');
    document.body.appendChild(host);
    component = mount(BuilderSettings as never, {
      target: host,
      props: {
        onReplayTour: () => {
          stepWhenHostClosed = get(activeTourStep)?.id ?? null;
        },
      },
    });
    flushSync();
    await tick();

    const replay = [...host.querySelectorAll('button')].find(
      (button) => button.getAttribute('aria-label') === 'Replay tour'
    );
    expect(replay).toBeDefined();
    replay!.click();
    flushSync();

    expect(stepWhenHostClosed).toBeNull();
    expect(get(activeTourStep)?.id).toBe('welcome');
  });
});
