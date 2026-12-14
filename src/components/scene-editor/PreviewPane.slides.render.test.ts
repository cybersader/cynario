import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { resetSettings, settings, updateSetting } from '@/stores/settingsStore';
import { EMPTY_PREVIEW_VIEW, previewViewStore } from '@/lib/presentation/previewView';
import { sceneKey } from '@/lib/presentation/viewCascade';
import type { Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import PreviewPane from './PreviewPane.svelte';

const mounted: Array<{ component: ReturnType<typeof mount>; target: HTMLElement }> = [];

function fixture(
  id = 'slides-preview-controls',
  content = '# First\n\n--\n\n## Vertical\n\n---\n\n# Final'
): Scenario {
  return {
    id,
    version: SCHEMA_VERSION,
    startNodeId: 'slides',
    meta: {
      title: 'Slides preview controls',
      created: '2026-09-02T00:00:00.000Z',
      modified: '2026-09-02T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'slides',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Inspect the deck',
          content,
          sceneMode: 'slides',
          outputs: [],
        },
      },
    ],
    edges: [],
  };
}

function render(value: Scenario): HTMLElement {
  currentScenario.set(value);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PreviewPane as never, {
    target,
    props: { nodeId: 'slides' },
  });
  flushSync();
  mounted.push({ component, target });
  return target;
}

function button(target: HTMLElement, label: string): HTMLButtonElement {
  const match = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === label
  );
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}

/** The newest slide document: during a switch it loads behind the visible one. */
function selectedSlideText(target: HTMLElement): string {
  const srcdoc = [...target.querySelectorAll<HTMLIFrameElement>('iframe')].at(-1)?.srcdoc;
  if (!srcdoc) throw new Error('Missing Slides preview iframe');
  const rendered = new DOMParser().parseFromString(srcdoc, 'text/html');
  rendered.querySelectorAll('script, style').forEach((element) => element.remove());
  const selected = rendered.querySelectorAll('.slides > section');
  expect(selected).toHaveLength(1);
  return selected[0]?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

beforeEach(() => {
  resetSettings();
  previewViewStore.set(EMPTY_PREVIEW_VIEW);
});

afterEach(async () => {
  while (mounted.length > 0) {
    const item = mounted.pop()!;
    await unmount(item.component);
    item.target.remove();
  }
  currentScenario.set(null);
  localStorage.clear();
  sessionStorage.clear();
});

describe('PreviewPane Slides inspection controls', () => {
  it('matches Player slide-choice text and cards without changing saved settings', () => {
    const value = fixture('slide-choice-parity', '# Final');
    value.nodes[0].data.outputs = [
      { id: 'a', label: 'First option' },
      { id: 'b', label: 'Second option' },
    ];
    value.edges = ['a', 'b'].map((id) => ({
      id,
      source: 'slides',
      target: 'slides',
      sourceHandle: id,
    }));
    updateSetting('viewCascade', { v: 1, decision: { textSize: 'large' } });
    updateSetting('participantComfort', {
      v: 1,
      enabled: true,
      decision: { choiceLayout: 'cards' },
    });
    // Fit all reserves the final choice band before the iframe signals its load.
    previewViewStore.set({
      ...EMPTY_PREVIEW_VIEW,
      screen: 'scaled-laptop',
      values: { slideSize: 'fit-all' },
    });
    const before = structuredClone(get(settings));
    const target = render(value);
    const main = target.querySelector<HTMLElement>('[data-preview-screen-content]')!;
    expect(main.style.getPropertyValue('--cy-view-choice-scale')).toBe('1.3');
    expect(main.querySelector('.choice-cards-grid')).not.toBeNull();
    expect(get(settings)).toEqual(before);

    updateSetting('viewCascade', {
      v: 1,
      decision: { textSize: 'large' },
      scenes: { [sceneKey(value.id, 'slides')]: { choiceTextSize: 'extra-large', at: 1 } },
    });
    flushSync();
    expect(main.style.getPropertyValue('--cy-view-choice-scale')).toBe('1.6');
    expect(get(currentScenario)).toEqual(value);
  });

  it('navigates authored H/V surfaces by pointer and focused keyboard without mutating Scenario state', () => {
    const value = fixture();
    const before = structuredClone(value);
    const target = render(value);
    const navigation = target.querySelector<HTMLElement>('[data-slides-navigation]')!;
    const stage = target.querySelector<HTMLElement>('[data-slides-stage]')!;
    const localStorageBefore = [...Array(localStorage.length)].map((_, index) => [
      localStorage.key(index),
      localStorage.getItem(localStorage.key(index) ?? ''),
    ]);
    const sessionStorageBefore = [...Array(sessionStorage.length)].map((_, index) => [
      sessionStorage.key(index),
      sessionStorage.getItem(sessionStorage.key(index) ?? ''),
    ]);

    expect(navigation).not.toBeNull();
    expect(navigation.textContent?.replace(/\s+/g, ' ')).toContain('Slide 1 of 3');
    expect(target.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(selectedSlideText(target)).toBe('First');

    button(target, 'Next slide').click();
    flushSync();
    expect(selectedSlideText(target)).toBe('Vertical');
    expect(navigation.textContent?.replace(/\s+/g, ' ')).toContain('Slide 2 of 3');

    stage.focus();
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    flushSync();
    expect(selectedSlideText(target)).toBe('Final');
    expect(navigation.textContent?.replace(/\s+/g, ' ')).toContain('Slide 3 of 3');

    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    flushSync();
    expect(selectedSlideText(target)).toBe('Final');
    expect(navigation.textContent?.replace(/\s+/g, ' ')).toContain('Slide 3 of 3');

    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    flushSync();
    expect(selectedSlideText(target)).toBe('First');
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    flushSync();
    expect(selectedSlideText(target)).toBe('Vertical');
    expect(get(currentScenario)).toBe(value);
    expect(get(currentScenario)).toEqual(before);
    expect(
      [...Array(localStorage.length)].map((_, index) => [
        localStorage.key(index),
        localStorage.getItem(localStorage.key(index) ?? ''),
      ])
    ).toEqual(localStorageBefore);
    expect(
      [...Array(sessionStorage.length)].map((_, index) => [
        sessionStorage.key(index),
        sessionStorage.getItem(sessionStorage.key(index) ?? ''),
      ])
    ).toEqual(sessionStorageBefore);
  });

  it('resets a still-valid H/V coordinate when the preview navigation identity changes', () => {
    const target = render(fixture());
    button(target, 'Next slide').click();
    flushSync();
    expect(selectedSlideText(target)).toBe('Vertical');

    currentScenario.set(
      fixture(
        'slides-preview-replacement',
        '# Replacement first\n\n--\n\n## Replacement vertical\n\n---\n\n# Replacement final'
      )
    );
    flushSync();

    expect(selectedSlideText(target)).toBe('Replacement first');
    expect(
      target.querySelector('[data-slides-navigation]')?.textContent?.replace(/\s+/g, ' ')
    ).toContain('Slide 1 of 3');
  });
});
