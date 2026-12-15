/**
 * Ending authoring — a Scene with NO outputs is an ending (owner-decided
 * 2026-08-05), and its status/score/feedback are authored through the existing
 * field-level `updateNodeData` helper.
 *
 * Before the Ending lens there was no write path for `data.outcome` at all, so
 * this pins the contract the lens depends on: the write lands, it is a single
 * undoable step, and it does not disturb sibling data keys.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { currentScenario, newScenario, addNode, addOutput, updateNodeData } from './scenarioStore';
import { undo, redo } from './historyStore';

const makeNode = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: 'Closing text', outputs: [] },
});

const node = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outcome = () => node().data.outcome;

beforeEach(() => {
  newScenario('ending-test');
  addNode(makeNode('n1'));
});

describe('a scene with no outputs is an ending', () => {
  it('starts with no outputs and no outcome', () => {
    expect(getNodeOutputs(node())).toHaveLength(0);
    expect(outcome()).toBeUndefined();
  });

  it('stops being an ending once it has a path', () => {
    addOutput('n1', { id: 'o1', label: 'Continue' });
    expect(getNodeOutputs(node())).toHaveLength(1);
  });
});

describe('authoring an ending', () => {
  it('sets a status', () => {
    updateNodeData('n1', { outcome: { type: 'success' } });
    expect(outcome()).toEqual({ type: 'success' });
  });

  it('adds a score and feedback alongside the status', () => {
    updateNodeData('n1', { outcome: { type: 'failure' } });
    updateNodeData('n1', { outcome: { ...outcome()!, score: 25 } });
    updateNodeData('n1', { outcome: { ...outcome()!, feedback: 'Verify the sender next time.' } });
    expect(outcome()).toEqual({
      type: 'failure',
      score: 25,
      feedback: 'Verify the sender next time.',
    });
  });

  it('clears back to unspecified', () => {
    updateNodeData('n1', { outcome: { type: 'neutral' } });
    updateNodeData('n1', { outcome: undefined });
    expect(outcome()).toBeUndefined();
  });

  it('leaves sibling data keys untouched', () => {
    updateNodeData('n1', { outcome: { type: 'success', score: 90 } });
    expect(node().data.title).toBe('n1');
    expect(node().data.content).toBe('Closing text');
  });
});

describe('ending edits are ordinary undoable history', () => {
  it('undo reverses a status, redo restores it', () => {
    updateNodeData('n1', { outcome: { type: 'success' } });
    expect(outcome()).toEqual({ type: 'success' });

    undo();
    expect(outcome()).toBeUndefined();

    redo();
    expect(outcome()).toEqual({ type: 'success' });
  });

  it('undo reverses a score without losing the status', () => {
    updateNodeData('n1', { outcome: { type: 'success' } });
    updateNodeData('n1', { outcome: { type: 'success', score: 80 } });
    expect(outcome()).toEqual({ type: 'success', score: 80 });

    undo();
    expect(outcome()).toEqual({ type: 'success' });
  });
});
