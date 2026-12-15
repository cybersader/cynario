import { beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';
import {
  addNode,
  addPlacedChoice,
  currentScenario,
  newScenario,
  replaceScenarioSource,
  updateNodeData,
} from './scenarioStore';
import { historyStore, redo, undo } from './historyStore';

const scene = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: 'notebook', outputs: [] },
});
const current = () => get(currentScenario)!;
const read = (id: string) => current().nodes.find((node) => node.id === id)!.data;
const depth = () => get(historyStore).undoStack.length;

beforeEach(() => {
  newScenario('Search fixture');
  addNode(scene('one'));
  addNode(scene('two'));
});

describe('Replace Scene source through scenarioStore', () => {
  it('applies every change and marker mirror in one history step, and redoes the same edits', () => {
    const choice = addPlacedChoice(
      'one',
      { label: 'Open notebook' },
      { content: 'notebook', at: null }
    );
    const source = read('one').content;
    const before = depth();
    expect(
      replaceScenarioSource(current().id, [
        { sceneId: 'one', before: source, after: source.replaceAll('notebook', 'ledger') },
        { sceneId: 'two', before: 'notebook', after: 'ledger' },
      ])
    ).toBe(true);
    expect(depth()).toBe(before + 1);
    expect(read('one').outputs?.find(({ id }) => id === choice.id)?.label).toBe('Open ledger');
    expect(read('two').content).toBe('ledger');
    undo();
    expect(read('one').content).toBe(source);
    expect(read('one').outputs?.find(({ id }) => id === choice.id)?.label).toBe('Open notebook');
    expect(read('two').content).toBe('notebook');
    redo();
    expect(read('one').content).toContain('Open ledger');
    expect(read('one').outputs?.find(({ id }) => id === choice.id)?.label).toBe('Open ledger');
    expect(read('two').content).toBe('ledger');
  });

  it('rejects the entire plan when any source is stale or the scenario no longer matches', () => {
    const edits = [
      { sceneId: 'one', before: 'notebook', after: 'ledger' },
      { sceneId: 'two', before: 'notebook', after: 'ledger' },
    ];
    expect(replaceScenarioSource('different-scenario', edits)).toBe(false);
    updateNodeData('two', { content: 'changed meanwhile' });
    const before = depth();
    expect(replaceScenarioSource(current().id, edits)).toBe(false);
    expect(depth()).toBe(before);
    expect(read('one').content).toBe('notebook');
    expect(read('two').content).toBe('changed meanwhile');
  });
});
