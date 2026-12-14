import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import FacilitationLens from './FacilitationLens.svelte';
import { currentScenario, hasUnsavedChanges } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { PERSPECTIVE_CONTEXT_MAX_LENGTH, type Scenario } from '@/types/scenario';

const SCENE_ID = 'scene-facilitation';
let cleanup: (() => void) | null = null;

function fixture(): Scenario {
  return {
    id: 'scenario-facilitation-lens',
    version: '3.0',
    startNodeId: SCENE_ID,
    meta: {
      title: 'Facilitation lens',
      created: '2026-08-27T00:00:00.000Z',
      modified: '2026-08-27T00:00:00.000Z',
    },
    nodes: [
      {
        id: SCENE_ID,
        type: 'start',
        position: { x: 0, y: 0 },
        data: { title: 'Start', content: '', outputs: [] },
      },
    ],
    edges: [],
  };
}

function textarea(target: HTMLElement, field: string): HTMLTextAreaElement {
  return target.querySelector<HTMLTextAreaElement>(
    `[data-facilitation-field="${field}"] textarea`
  )!;
}

function input(element: HTMLTextAreaElement, value: string): void {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function blur(element: HTMLTextAreaElement): void {
  element.dispatchEvent(new FocusEvent('blur', { bubbles: true }));
  flushSync();
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
  hasUnsavedChanges.set(false);
  document.body.innerHTML = '';
});

describe('FacilitationLens', () => {
  it('keeps keystrokes local, commits once, clears with a wire-safe operation, and undoes exactly', () => {
    currentScenario.set(fixture());
    clearHistory();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(FacilitationLens as never, {
      target,
      props: { nodeId: SCENE_ID },
    });
    cleanup = () => unmount(component);
    flushSync();

    const perspective = textarea(target, 'perspectiveContext');
    input(perspective, 'The room is working from the incident bridge.');

    expect(get(historyStore).undoStack).toHaveLength(0);
    expect(get(currentScenario)?.nodes[0].data.perspectiveContext).toBeUndefined();

    blur(perspective);
    expect(get(currentScenario)?.nodes[0].data.perspectiveContext).toBe(
      'The room is working from the incident bridge.'
    );
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0].type).toBe('node:update');

    input(perspective, '   ');
    blur(perspective);
    expect(get(currentScenario)?.nodes[0].data.perspectiveContext).toBeUndefined();
    expect(get(historyStore).undoStack).toHaveLength(2);

    undo();
    expect(get(currentScenario)?.nodes[0].data.perspectiveContext).toBe(
      'The room is working from the incident bridge.'
    );
  });

  it('counts and enforces Unicode limits by code point rather than UTF-16 unit', () => {
    currentScenario.set(fixture());
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(FacilitationLens as never, {
      target,
      props: { nodeId: SCENE_ID },
    });
    cleanup = () => unmount(component);
    flushSync();

    const perspective = textarea(target, 'perspectiveContext');
    input(perspective, '😀'.repeat(PERSPECTIVE_CONTEXT_MAX_LENGTH + 1));

    expect(perspective.value).toBe('😀'.repeat(PERSPECTIVE_CONTEXT_MAX_LENGTH));
    expect(target.textContent).toContain(
      `${PERSPECTIVE_CONTEXT_MAX_LENGTH.toLocaleString()} / ${PERSPECTIVE_CONTEXT_MAX_LENGTH.toLocaleString()}`
    );

    blur(perspective);
    expect(get(currentScenario)?.nodes[0].data.perspectiveContext).toBe(
      '😀'.repeat(PERSPECTIVE_CONTEXT_MAX_LENGTH)
    );
  });

  it('states the portability and trust boundary without claiming confidentiality', () => {
    currentScenario.set(fixture());
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(FacilitationLens as never, {
      target,
      props: { nodeId: SCENE_ID },
    });
    cleanup = () => unmount(component);
    flushSync();

    expect(target.textContent).toContain('not a private channel');
    expect(target.textContent).toContain('omitted from the ordinary Player');
    expect(target.textContent).toContain('untrusted creator-authored reference data');
  });
});
