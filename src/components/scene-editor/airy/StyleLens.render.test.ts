import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import StyleLens from './StyleLens.svelte';
import { currentScenario, newScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { resetSettings } from '@/stores/settingsStore';
import { openScenarioDefaultsRequest } from '@/stores/lensNavStore';
import { createPlaygroundScenario } from '@/lib/playgroundScenario';

let component: ReturnType<typeof mount> | null = null;
let target: HTMLElement;
let nodeId = '';

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  newScenario('Style lens');
  currentScenario.update((scenario) => {
    if (!scenario) return scenario;
    nodeId = scenario.nodes[0].id;
    return {
      ...scenario,
      settings: {
        ...(scenario.settings ?? {}),
        presentation: { decision: { v: 1, width: 'narrow' } },
      },
      nodes: scenario.nodes.map((node, index) =>
        index === 0
          ? {
              ...node,
              data: {
                ...node.data,
                sceneMode: 'decision',
                presentation: { decision: { v: 1, width: 'wide' } },
              },
            }
          : node
      ),
    };
  });
  clearHistory();
  openScenarioDefaultsRequest.set(null);
  target = document.createElement('div');
  document.body.appendChild(target);
  component = mount(StyleLens as never, { target, props: { nodeId } });
  flushSync();
});

afterEach(() => {
  if (component) unmount(component);
  component = null;
  currentScenario.set(null);
  clearHistory();
  resetSettings();
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('StyleLens', () => {
  it('shows quiet field-level overrides and resets to the named next source in one undo step', () => {
    const lens = target.querySelector<HTMLElement>('[data-style-lens-decision]')!;
    expect(lens).toBeTruthy();
    expect(lens.querySelectorAll('.border-accent')).toHaveLength(1);

    const reset = [...lens.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.trim().startsWith('Reset to Scenario default')
    );
    expect(reset?.textContent).toContain('Narrow');
    reset!.click();
    flushSync();

    expect(get(currentScenario)?.nodes[0].data.presentation).toBeUndefined();
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0]?.type).toBe('node:update');

    undo();
    expect(get(currentScenario)?.nodes[0].data.presentation).toEqual({
      decision: { v: 1, width: 'wide' },
    });
  });

  it('requests the canonical Scenario defaults without mutating or recording history', () => {
    const before = structuredClone(get(currentScenario));
    const open = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Open Scenario defaults'
    );
    expect(open).toBeTruthy();

    open!.click();
    flushSync();

    expect(get(openScenarioDefaultsRequest)).toEqual({
      mode: 'decision',
      originSceneId: nodeId,
      sourceKind: 'style-lens',
      nonce: expect.any(Number),
    });
    expect(get(currentScenario)).toEqual(before);
    expect(get(historyStore).undoStack).toHaveLength(0);
  });

  it('names the actual Playground Scenario provenance and reset target', () => {
    if (component) unmount(component);
    const playground = createPlaygroundScenario();
    const short = playground.nodes.find((node) => node.data.title.startsWith('A1:'))!;
    currentScenario.set(playground);
    nodeId = short.id;
    target.replaceChildren();
    component = mount(StyleLens as never, { target, props: { nodeId } });
    flushSync();

    const lens = target.querySelector<HTMLElement>('[data-style-lens-decision]')!;
    expect(lens.textContent).toContain('Scenario default');
    const resets = [...lens.querySelectorAll<HTMLButtonElement>('button')].filter((button) =>
      button.textContent?.trim().startsWith('Reset to Scenario default')
    );
    expect(resets).toHaveLength(3);
    expect(resets.map((button) => button.textContent)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Comfortable'),
        expect.stringContaining('Relaxed'),
        expect.stringContaining('After Content'),
      ])
    );
  });

  it('offers Reading, Media and Back in a Mode with no Decision vocabulary', () => {
    currentScenario.update((scenario) =>
      scenario
        ? {
            ...scenario,
            nodes: scenario.nodes.map((node, index) =>
              index === 0 ? { ...node, data: { ...node.data, sceneMode: 'slides' as const } } : node
            ),
          }
        : scenario
    );
    flushSync();

    // The Decision vocabulary is still honestly absent — it is Decision's, not
    // every Mode's — but the Mode is no longer a dead end.
    expect(target.querySelector('[data-style-lens-decision]')).toBeNull();
    expect(target.querySelector('[data-style-lens-reading]')).toBeTruthy();
    expect(target.querySelector('[data-style-lens-media]')).toBeTruthy();
    expect(target.querySelector('[data-style-lens-back]')).toBeTruthy();
  });

  it('writes a Reading override for this Scene alone and resets it in one undo step', () => {
    const reading = target.querySelector<HTMLElement>('[data-style-lens-reading]')!;
    const large = [...reading.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Large'
    );
    large!.click();
    flushSync();

    expect(get(currentScenario)?.nodes[0].data.presentation?.reading).toEqual({
      v: 1,
      textSize: 'large',
    });
    expect(get(historyStore).undoStack).toHaveLength(1);

    undo();
    expect(get(currentScenario)?.nodes[0].data.presentation?.reading).toBeUndefined();
    // The Decision override this Scene already carried is untouched by a
    // Reading write — the aspects are independent.
    expect(get(currentScenario)?.nodes[0].data.presentation?.decision).toEqual({
      v: 1,
      width: 'wide',
    });
  });

  it('writes an explicit Back policy rather than an absent field', () => {
    const back = target.querySelector<HTMLElement>('[data-style-lens-back]')!;
    expect(back.textContent).toContain('Right now someone can go back from this Scene.');

    const deny = [...back.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Deny'
    );
    deny!.click();
    flushSync();

    expect(get(currentScenario)?.nodes[0].data.backPolicy).toBe('deny');
    expect(target.querySelector<HTMLElement>('[data-back-effective]')?.textContent).toContain(
      'cannot go back'
    );

    const inherit = [...back.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Inherit'
    );
    inherit!.click();
    flushSync();
    expect(get(currentScenario)?.nodes[0].data.backPolicy).toBe('inherit');
  });
});
