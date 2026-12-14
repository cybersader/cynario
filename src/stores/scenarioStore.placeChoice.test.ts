/**
 * Auto-place-on-add store path (dd-2026-07-09 core-model fix) — adding a routing
 * path AUTO-PLACES its `[label](choice:id)` marker so the box + its placement
 * land TOGETHER as ONE undoable action, and an existing choice can be placed
 * inline as one node:update. Exercises the REAL store path (addPlacedChoice /
 * placeChoiceMarker → recordOperation → undo/redo → executor).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';
import {
  currentScenario,
  newScenario,
  addNode,
  updateNodeData,
  addPlacedChoice,
  addPlacedInput,
  placeChoiceMarker,
} from './scenarioStore';
import { undo, redo } from './historyStore';
import { choiceMarkerOccurrences, inputMarkerOccurrences } from '@/lib/markup/choiceMarkers';

const makeNode = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: '', outputs: [] },
});

const node = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outputs = () => node().data.outputs ?? [];
const content = () => node().data.content ?? '';

function seed(c = '') {
  addNode(makeNode('n1'));
  updateNodeData('n1', { content: c });
}

beforeEach(() => newScenario('place-choice-test'));

describe('addPlacedChoice, box + marker together', () => {
  it('appends the marker at the END when there is no live caret, and adds the output', () => {
    seed('First paragraph.');
    const out = addPlacedChoice(
      'n1',
      { label: 'Continue' },
      { content: 'First paragraph.', at: null }
    );

    // the box exists as a routing button output
    expect(outputs().find((o) => o.id === out.id)).toMatchObject({
      id: out.id,
      type: 'button',
      label: 'Continue',
    });
    // …and its marker is PLACED in the content (appended on a blank line)
    expect(content()).toBe(`First paragraph.\n\n[Continue](choice:${out.id})\n`);
    expect(choiceMarkerOccurrences(content(), out.id)).toHaveLength(1);
  });

  it('inserts at the caret when the editor is focused (a live selection)', () => {
    seed('abcd');
    const out = addPlacedChoice('n1', { label: 'Go' }, { content: 'abcd', at: 2 });
    expect(content()).toBe(`ab[Go](choice:${out.id})cd`);
  });

  it('reverses BOTH the box and the marker with ONE undo, and redo restores both', () => {
    seed('body');
    const out = addPlacedChoice('n1', { label: 'Go' }, { content: 'body', at: null });
    expect(outputs()).toHaveLength(1);
    expect(content()).toContain(`(choice:${out.id})`);

    undo();
    // one Ctrl+Z removes the output AND the marker (single transaction)
    expect(outputs()).toHaveLength(0);
    expect(content()).toBe('body');

    redo();
    expect(outputs()).toHaveLength(1);
    expect(content()).toBe(`body\n\n[Go](choice:${out.id})\n`);
  });

  it('places against the LIVE content, not the (possibly stale) committed content', () => {
    seed('committed');
    // editor is ahead of the debounced store commit
    const out = addPlacedChoice('n1', { label: 'Go' }, { content: 'live typing', at: null });
    expect(content()).toBe(`live typing\n\n[Go](choice:${out.id})\n`);
  });
});

describe('placeChoiceMarker, place an existing choice', () => {
  it('inserts an existing output’s marker as one node:update (no new output)', () => {
    seed('prose');
    // an existing, unplaced choice
    const out = addPlacedChoice('n1', { label: 'Retreat' }, { content: 'prose', at: null });
    const before = content();
    expect(outputs()).toHaveLength(1);

    // place it AGAIN elsewhere — no new box, just another placement
    placeChoiceMarker('n1', out.id, 'Retreat', { content: before, at: 0 });
    expect(outputs()).toHaveLength(1); // still one output
    expect(choiceMarkerOccurrences(content(), out.id)).toHaveLength(2);
    expect(content().startsWith(`[Retreat](choice:${out.id})`)).toBe(true);
  });

  it('is one undo step', () => {
    seed('body');
    const out = addPlacedChoice('n1', { label: 'Go' }, { content: 'body', at: null });
    const afterAdd = content();
    placeChoiceMarker('n1', out.id, 'Go', { content: afterAdd, at: 0 });
    expect(choiceMarkerOccurrences(content(), out.id)).toHaveLength(2);

    undo(); // reverse only the place, not the add
    expect(choiceMarkerOccurrences(content(), out.id)).toHaveLength(1);
    expect(content()).toBe(afterAdd);
  });

  it('fail-closes on an unknown node (records nothing)', () => {
    seed('body');
    placeChoiceMarker('ghost', 'x', 'X', { content: 'body', at: null });
    expect(content()).toBe('body');
  });
});

describe('addPlacedInput, capture box + marker + wiring together (SLICE-3)', () => {
  const onExit = () => node().data.logic?.onExit ?? [];

  it('creates an input Output, wires the capture into onExit, AND places its marker', () => {
    seed('Prompt above.');
    const out = addPlacedInput('n1', { content: 'Prompt above.', at: null });

    // the box exists as a player-input output with a bound var
    const created = outputs().find((o) => o.id === out.id);
    expect(created?.type).toBe('text');
    expect(created?.input?.var).toBe('input1');
    // the value's path into state — a capture Action on the Scene onExit
    expect(onExit()).toContainEqual({ type: 'capture', var: 'input1', from: 'eventValue' });
    // …and its `[label](input:id)` marker is PLACED in the content
    expect(inputMarkerOccurrences(content(), out.id)).toHaveLength(1);
    expect(content()).toBe(`Prompt above.\n\n[Your answer](input:${out.id})\n`);
  });

  it('reverses the box, the marker, AND the capture wiring with ONE undo; redo restores all', () => {
    seed('body');
    const out = addPlacedInput('n1', { content: 'body', at: null });
    expect(outputs()).toHaveLength(1);
    expect(onExit()).toHaveLength(1);
    expect(content()).toContain(`(input:${out.id})`);

    undo();
    expect(outputs()).toHaveLength(0);
    expect(onExit()).toHaveLength(0);
    expect(content()).toBe('body');

    redo();
    expect(outputs()).toHaveLength(1);
    expect(onExit()).toHaveLength(1);
    expect(content()).toBe(`body\n\n[Your answer](input:${out.id})\n`);
  });

  it('inserts at the caret when the editor is focused', () => {
    seed('abcd');
    const out = addPlacedInput('n1', { content: 'abcd', at: 2 });
    expect(content()).toBe(`ab[Your answer](input:${out.id})cd`);
  });
});

describe('addPlacedInput, one-click "Multiple choice" (enum seed, BLOCKS-1)', () => {
  const onExit = () => node().data.logic?.onExit ?? [];

  it('seeds an ENUM capture with neutral starter options AND places its marker', () => {
    seed('Pick one.');
    const out = addPlacedInput('n1', { content: 'Pick one.', at: null }, 'Add multiple choice', {
      type: 'enum',
      label: 'Choose one',
      options: ['Option A', 'Option B', 'Option C'],
    });

    const created = outputs().find((o) => o.id === out.id);
    expect(created?.type).toBe('enum');
    expect(created?.label).toBe('Choose one');
    expect(created?.input?.options).toEqual(['Option A', 'Option B', 'Option C']);
    // still bound + captured through the SAME onExit path as a text capture
    expect(created?.input?.var).toBe('input1');
    expect(onExit()).toContainEqual({ type: 'capture', var: 'input1', from: 'eventValue' });
    // the `[Choose one](input:id)` marker is placed — the enum/multi render exists
    expect(content()).toBe(`Pick one.\n\n[Choose one](input:${out.id})\n`);
  });

  it('reverses the enum box, options, marker, AND capture wiring with ONE undo', () => {
    seed('body');
    const out = addPlacedInput('n1', { content: 'body', at: null }, 'Add multiple choice', {
      type: 'enum',
      label: 'Choose one',
      options: ['Option A', 'Option B', 'Option C'],
    });
    expect(outputs()).toHaveLength(1);
    expect(onExit()).toHaveLength(1);

    undo();
    expect(outputs()).toHaveLength(0);
    expect(onExit()).toHaveLength(0);
    expect(content()).toBe('body');

    redo();
    expect(outputs()).toHaveLength(1);
    expect(outputs()[0].input?.options).toEqual(['Option A', 'Option B', 'Option C']);
    expect(content()).toBe(`body\n\n[Choose one](input:${out.id})\n`);
  });
});
