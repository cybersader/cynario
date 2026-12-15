import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';

const coverApi = vi.hoisted(() => ({
  resolveCoverImage: vi.fn(),
}));

vi.mock('@/lib/assets/cover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/assets/cover')>();
  return { ...actual, resolveCoverImage: coverApi.resolveCoverImage };
});

import BuilderSettings from './BuilderSettings.svelte';
import { currentScenario, hasUnsavedChanges, newScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';

const REF = `asset:sha256-${'d'.repeat(64)}` as const;
let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
  hasUnsavedChanges.set(false);
  coverApi.resolveCoverImage.mockReset();
  document.body.innerHTML = '';
});

describe('BuilderSettings scenario cover metadata integration', () => {
  it('routes remove through undo-compatible updateMeta and marks the scenario dirty', () => {
    coverApi.resolveCoverImage.mockResolvedValue(null);
    newScenario('Cover undo');
    currentScenario.update((value) =>
      value
        ? {
            ...value,
            meta: {
              ...value.meta,
              cover: { image: REF, focalPoint: { x: 0.35, y: 0.65 } },
            },
          }
        : value
    );
    clearHistory();
    hasUnsavedChanges.set(false);

    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(BuilderSettings as never, { target, props: {} });
    cleanup = () => unmount(component);
    flushSync();

    const remove = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Remove'
    )!;
    remove.click();
    flushSync();

    expect(get(currentScenario)?.meta.cover).toBeUndefined();
    expect(get(hasUnsavedChanges)).toBe(true);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('meta:update');

    undo();
    expect(get(currentScenario)?.meta.cover).toEqual({
      image: REF,
      focalPoint: { x: 0.35, y: 0.65 },
    });
  });
});
