/**
 * Label MIRRORING (two-way, A3 wave-A) — a placed marker's [label] and its
 * output's `label` are two views of ONE name, kept in sync through the store:
 *   • direction A — a lens rename (updateOutput { label }) rewrites the output's
 *     placed marker label(s) in the SAME node's content, as ONE undo step.
 *   • direction B — a markup label edit (updateNodeData { content }) syncs the
 *     output label (the box) back, as ONE undo step.
 * Both directions are loop-guarded (a raw transaction, never re-entering the other
 * direction) so a single user action is a single undoable step.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';
import {
  currentScenario,
  newScenario,
  addNode,
  addOutput,
  updateNodeData,
  updateOutput,
  addPlacedChoice,
  addPlacedInput,
} from './scenarioStore';
import { undo, redo } from './historyStore';
import { choiceMarkerOccurrences, firstMarkerLabel } from '@/lib/markup/choiceMarkers';

const makeNode = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: '', outputs: [] },
});

const node = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outputs = () => node().data.outputs ?? [];
const content = () => node().data.content ?? '';
const labelOf = (id: string) => outputs().find((o) => o.id === id)?.label;

beforeEach(() => newScenario('mirror-test'));

describe('direction A: lens rename → marker label', () => {
  it('rewrites the placed choice marker label when the output is renamed', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Old' }, { content: 'Body.', at: null });
    expect(content()).toContain(`[Old](choice:${out.id})`);

    updateOutput('n1', out.id, { label: 'New name' });
    expect(labelOf(out.id)).toBe('New name');
    expect(content()).toContain(`[New name](choice:${out.id})`);
    expect(content()).not.toContain('[Old]');
  });

  it('rewrites EVERY occurrence of the marker (multi-placement)', () => {
    addNode(makeNode('n1'));
    const out = addOutput('n1', { label: 'Old', type: 'button' });
    updateNodeData('n1', {
      content: `[Old](choice:${out.id}) and again [Old](choice:${out.id})`,
    });
    updateOutput('n1', out.id, { label: 'Fresh' });
    expect(choiceMarkerOccurrences(content(), out.id).map((o) => o.label)).toEqual([
      'Fresh',
      'Fresh',
    ]);
  });

  it('rewrites an input marker label too (both sinks covered)', () => {
    addNode(makeNode('n1'));
    const out = addPlacedInput('n1', { content: 'Q.', at: null });
    updateOutput('n1', out.id, { label: 'Your reply' });
    expect(firstMarkerLabel(content(), out.id)).toBe('Your reply');
  });

  it('is ONE undo step: reverses the label AND the markers together, redo restores both', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Old' }, { content: 'Body.', at: null });
    updateOutput('n1', out.id, { label: 'New' });
    expect(content()).toContain('[New]');

    undo();
    expect(labelOf(out.id)).toBe('Old');
    expect(content()).toContain(`[Old](choice:${out.id})`);
    expect(content()).not.toContain('[New]');

    redo();
    expect(labelOf(out.id)).toBe('New');
    expect(content()).toContain('[New]');
  });

  it('a rename of an UNPLACED output leaves content untouched (fast path, no churn)', () => {
    addNode(makeNode('n1'));
    updateNodeData('n1', { content: 'No markers here.' });
    const out = addOutput('n1', { label: 'Solo', type: 'button' });
    updateOutput('n1', out.id, { label: 'Renamed' });
    expect(content()).toBe('No markers here.');
    expect(labelOf(out.id)).toBe('Renamed');
  });

  it('a non-label output update never rewrites markers', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Keep' }, { content: 'Body.', at: null });
    const before = content();
    updateOutput('n1', out.id, { type: 'button' });
    expect(content()).toBe(before);
  });
});

describe('direction B: markup label edit → output label (the box)', () => {
  it('syncs the output label when the marker label is edited in markup', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Old' }, { content: 'Body.', at: null });
    // Simulate a hand-edit of the marker text in the editor.
    updateNodeData('n1', { content: content().replace('[Old]', '[Edited]') });
    expect(labelOf(out.id)).toBe('Edited');
  });

  it('is ONE undo step: reverses the box sync together with the content edit', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Old' }, { content: 'Body.', at: null });
    const edited = content().replace('[Old]', '[Edited]');
    updateNodeData('n1', { content: edited });
    expect(labelOf(out.id)).toBe('Edited');

    undo();
    expect(labelOf(out.id)).toBe('Old');
    expect(content()).toContain('[Old]');

    redo();
    expect(labelOf(out.id)).toBe('Edited');
  });

  it('does NOT blank the box when the marker label is emptied', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Keep' }, { content: 'Body.', at: null });
    updateNodeData('n1', { content: content().replace('[Keep]', '[]') });
    expect(labelOf(out.id)).toBe('Keep'); // untouched (empty marker label skipped)
  });

  it('a content edit that does not touch a marker label leaves outputs untouched', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Stay' }, { content: 'Body.', at: null });
    updateNodeData('n1', { content: `More prose. ${content()}` });
    expect(labelOf(out.id)).toBe('Stay');
  });
});

describe('loop guard, the two directions settle in one step', () => {
  it('renaming then re-committing the same content produces no drift and no extra history', () => {
    addNode(makeNode('n1'));
    const out = addPlacedChoice('n1', { label: 'Old' }, { content: 'Body.', at: null });
    updateOutput('n1', out.id, { label: 'Final' });
    // Marker + box agree…
    expect(labelOf(out.id)).toBe('Final');
    expect(firstMarkerLabel(content(), out.id)).toBe('Final');
    // …and re-committing the identical content is a no-op sync (no relabel, stable).
    updateNodeData('n1', { content: content() });
    expect(labelOf(out.id)).toBe('Final');
    expect(firstMarkerLabel(content(), out.id)).toBe('Final');
  });
});
