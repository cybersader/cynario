/**
 * EndingLens authoring regression coverage.
 *
 * Source-literal checks still pass when the named behaviour is deleted or made
 * unreachable. "The undo case is the valuable half: it is where a write path
 * that looks right usually turns out not to be." These tests therefore use the
 * rendered controls and verify both the scenario store write and its inverse.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import type { OutcomeData, Scenario } from '@/types/scenario';
import EndingLens from './EndingLens.svelte';

const initialOutcome: OutcomeData = {
  type: 'success',
  score: 7,
  feedback: 'Keep the service available.',
};

function scenario(): Scenario {
  return {
    id: 'ending-authoring',
    version: '3.0',
    meta: {
      title: 'Ending authoring fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    nodes: [
      {
        id: 'ending',
        type: 'outcome',
        position: { x: 0, y: 0 },
        data: {
          title: 'Service restored',
          content: '',
          outputs: [],
          outcome: structuredClone(initialOutcome),
        },
      },
    ],
    edges: [],
  };
}

let cleanup: (() => void) | null = null;

function renderLens(): HTMLElement {
  currentScenario.set(scenario());
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(EndingLens as never, { target, props: { nodeId: 'ending' } });
  flushSync();
  clearHistory();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

function authoredOutcome(): OutcomeData | undefined {
  return get(currentScenario)?.nodes.find((node) => node.id === 'ending')?.data.outcome;
}

function changeValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  control.value = value;
  control.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

function expectOneUndoToRestore(prior: OutcomeData): void {
  expect(get(historyStore).undoStack).toHaveLength(1);
  expect(undo()).toBe(true);
  flushSync();
  expect(authoredOutcome()).toEqual(prior);
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
});

describe('EndingLens authoring through the scenario store', () => {
  it('changes status and one undo restores the prior outcome', () => {
    const target = renderLens();
    const prior = structuredClone(initialOutcome);

    target.querySelector<HTMLButtonElement>('[data-ending-status="failure"]')!.click();
    flushSync();

    expect(authoredOutcome()).toEqual({ ...prior, type: 'failure' });
    expectOneUndoToRestore(prior);
  });

  it('changes score and one undo restores the prior outcome', () => {
    const target = renderLens();
    const prior = structuredClone(initialOutcome);

    changeValue(target.querySelector<HTMLInputElement>('[data-ending-score]')!, '-12');

    expect(authoredOutcome()).toEqual({ ...prior, score: -12 });
    expectOneUndoToRestore(prior);
  });

  it('changes closing feedback and one undo restores the prior outcome', () => {
    const target = renderLens();
    const prior = structuredClone(initialOutcome);

    changeValue(
      target.querySelector<HTMLTextAreaElement>('[data-ending-feedback]')!,
      'Contain the blast radius before restoring access.'
    );

    expect(authoredOutcome()).toEqual({
      ...prior,
      feedback: 'Contain the blast radius before restoring access.',
    });
    expectOneUndoToRestore(prior);
  });
});
