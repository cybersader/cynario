import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings } from '@/stores/settingsStore';
import MobileShell from './MobileShell.svelte';

const CREATED = '2026-09-04T10:00:00.000Z';
let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement | null = null;

function scenario(): Scenario {
  return {
    id: 'mobile-display-scenario',
    version: '3',
    startNodeId: 'decision',
    meta: { title: 'Mobile Display', created: CREATED, modified: CREATED },
    settings: { presentation: { decision: { v: 1, width: 'wide', density: 'relaxed' } } },
    nodes: [
      {
        id: 'decision',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Choose a route',
          content: 'Participant content.',
          sceneMode: 'decision',
          outputs: [],
        },
      },
    ],
    edges: [],
  };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
}

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  currentScenario.set(scenario());
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(MobileShell as never, {
    target,
    props: { onNavigateScenarioHome: vi.fn() },
  });
  flushSync();
});

afterEach(async () => {
  if (component) await unmount(component);
  component = null;
  target?.remove();
  target = null;
  document.body.innerHTML = '';
  currentScenario.set(null);
  resetSettings();
  localStorage.clear();
});

describe('MobileShell participant Display ownership', () => {
  it('renders one 44px host trigger in Play chrome and updates the embedded Player', async () => {
    target!.querySelector<HTMLButtonElement>('nav button[aria-label="Play"]')!.click();
    await settle();

    expect(target!.querySelectorAll('[data-runtime-display-trigger]')).toHaveLength(1);
    const narrow = target!.querySelector<HTMLButtonElement>(
      '[data-runtime-display-trigger] button[aria-label="Display"]'
    )!;
    expect(narrow.className).toContain('h-11 w-11');
    narrow.click();
    flushSync();
    const widthGroup = [...document.body.querySelectorAll('fieldset')].find(
      (fieldset) => fieldset.querySelector('legend')?.textContent?.trim() === 'Width'
    )!;
    [...widthGroup.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Narrow')!
      .click();
    await settle();

    await vi.waitFor(() => {
      expect(
        target!.querySelector<HTMLElement>('[data-presentation-mode="decision"]')?.dataset
          .presentationWidth
      ).toBe('narrow');
    });
  });
});

describe('MobileShell live banner copy', () => {
  it('puts a space between "Watching live" and the peer count', async () => {
    const { liveSessionStatus, liveSessionPeerCount } = await import('@/lib/p2p/liveSession');
    target!.querySelector<HTMLButtonElement>('nav button[aria-label="Play"]')!.click();
    liveSessionPeerCount.set(1);
    liveSessionStatus.set('connected');
    await settle();
    try {
      const text = () =>
        [...target!.querySelectorAll('span')]
          .map((s) => s.textContent?.replace(/\s+/g, ' ').trim() ?? '')
          .find((t) => t.startsWith('Watching live'));
      expect(text()).toBe('Watching live with 1 other here');
      liveSessionPeerCount.set(3);
      await settle();
      expect(text()).toBe('Watching live with 3 others here');
      liveSessionPeerCount.set(0);
      await settle();
      expect(text()).toBe('Watching live');
    } finally {
      liveSessionStatus.set('idle');
      liveSessionPeerCount.set(0);
    }
  });
});
