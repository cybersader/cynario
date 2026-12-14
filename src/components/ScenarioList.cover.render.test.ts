import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';

const coverApi = vi.hoisted(() => ({
  resolveCoverImage: vi.fn(),
}));

vi.mock('@/lib/assets/cover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/assets/cover')>();
  return { ...actual, resolveCoverImage: coverApi.resolveCoverImage };
});

import ScenarioList from './ScenarioList.svelte';
import { saveScenario } from '@/lib/storage';
import { scenarios } from '@/stores/scenarioStore';

const REF = `asset:sha256-${'e'.repeat(64)}` as const;

function makeScenario(id: string, title: string, cover?: Scenario['meta']['cover']): Scenario {
  return {
    id,
    version: '2.0',
    meta: {
      title,
      description: `${title} private description`,
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-02T00:00:00.000Z',
      tags: ['private'],
      ...(cover ? { cover } : {}),
    },
    nodes: [
      {
        id: `${id}-scene`,
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Scene', content: '', sceneMode: 'decision', outputs: [] },
      },
    ],
    edges: [],
  };
}

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  localStorage.clear();
  scenarios.set([]);
  coverApi.resolveCoverImage.mockReset();
  document.body.innerHTML = '';
});

describe('My Scenarios cover headers', () => {
  it('uses the shared fallback/custom renderer while retaining private facts and actions', async () => {
    const revoke = vi.fn();
    coverApi.resolveCoverImage.mockResolvedValue({
      url: 'blob:cover/library',
      type: 'image/png',
      revoke,
    });
    saveScenario(makeScenario('fallback-card', 'Fallback card'));
    saveScenario(makeScenario('custom-card', 'Custom card', { image: REF }));

    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioList as never, { target, props: { variant: 'full' } });
    cleanup = () => unmount(component);
    flushSync();

    await vi.waitFor(() => expect(target.querySelectorAll('.scenario-card')).toHaveLength(2));
    const cards = [...target.querySelectorAll<HTMLElement>('.scenario-card')];
    const fallbackCard = cards.find((card) => card.textContent?.includes('Fallback card'))!;
    const customCard = cards.find((card) => card.textContent?.includes('Custom card'))!;

    expect(
      fallbackCard.querySelector('[data-scenario-cover]')?.getAttribute('data-cover-kind')
    ).toBe('fallback');
    expect(fallbackCard.querySelector('[data-cover-fallback]')).not.toBeNull();
    expect(fallbackCard.querySelector('img[data-cover-image]')).toBeNull();

    await vi.waitFor(() =>
      expect(
        customCard.querySelector('[data-scenario-cover]')?.getAttribute('data-cover-kind')
      ).toBe('custom')
    );
    expect(customCard.querySelector<HTMLImageElement>('img[data-cover-image]')?.alt).toBe('');

    for (const card of cards) {
      expect(card.textContent).toContain('1 nodes');
      expect(card.textContent).toContain('0 paths');
      expect(card.textContent).toContain('Modified');
      expect(card.textContent).toContain('Edit');
      expect(card.textContent).toContain('Play');
      expect(card.textContent).toContain('private');
    }
  });
});
