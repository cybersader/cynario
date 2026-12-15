import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { getNodeOutputs, type Scenario, type ScenarioNode } from '@/types/scenario';
import { currentScenario, hasUnsavedChanges } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo, redo } from '@/stores/historyStore';
import {
  ADD_OUTPUT_HANDLE,
  connectCanvasHandles,
  finishAddOutputDrag,
  isValidCanvasConnection,
} from './canvasConnections';

const scene = (id: string): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: id, content: 'Scene prose.', outputs: [] },
});
const source = () => get(currentScenario)!.nodes.find((node) => node.id === 'source')!;
const outputs = () => getNodeOutputs(source());
const edges = () => get(currentScenario)!.edges;
const connect = (sourceHandle = ADD_OUTPUT_HANDLE, target = 'target') =>
  connectCanvasHandles({ source: 'source', sourceHandle, target, targetHandle: null });
const dragState = () => ({
  isValid: false,
  fromHandle: { nodeId: 'source', id: ADD_OUTPUT_HANDLE, type: 'source' as const },
});

beforeEach(() => {
  const scenario: Scenario = {
    id: 'drag-add-output',
    version: '2',
    meta: { title: 'Drag', created: '', modified: '' },
    startNodeId: 'entry',
    nodes: [scene('entry'), scene('source'), scene('target')],
    edges: [],
  };
  currentScenario.set(scenario);
  hasUnsavedChanges.set(false);
  clearHistory();
});
afterEach(() => {
  currentScenario.set(null);
  clearHistory();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('canvas + source handle', () => {
  it('adds exactly one placed output and edge from a zero-output Scene in one undoable step', () => {
    expect(outputs()).toHaveLength(0);
    const edge = connect();
    expect(outputs()).toHaveLength(1);
    expect(edges()).toEqual([edge]);
    expect(edge).toMatchObject({
      source: 'source',
      target: 'target',
      sourceHandle: outputs()[0].id,
    });
    expect(edge?.sourceHandle).not.toBe(ADD_OUTPUT_HANDLE);
    expect(source().data.content).toContain(`(choice:${outputs()[0].id})`);
    expect(get(historyStore).undoStack).toHaveLength(1);
    expect(get(historyStore).undoStack[0].type).toBe('transaction');
    expect(get(hasUnsavedChanges)).toBe(true);

    undo();
    expect(outputs()).toHaveLength(0);
    expect(edges()).toHaveLength(0);
    expect(source().data.content).toBe('Scene prose.');
    expect(get(historyStore).undoStack).toHaveLength(0);

    redo();
    expect(outputs()).toHaveLength(1);
    expect(edges()).toEqual([edge]);
  });

  it('adds another output without altering an existing output or its connection', () => {
    const original = { id: 'existing', type: 'button' as const, label: 'Go', order: 0 };
    currentScenario.update((s) => ({
      ...s!,
      nodes: s!.nodes.map((n) =>
        n.id === 'source' ? { ...n, data: { ...n.data, outputs: [original] } } : n
      ),
    }));
    const existingEdge = connect('existing');
    const newEdge = connect();
    expect(outputs()).toHaveLength(2);
    expect(outputs()[0]).toEqual(original);
    expect(outputs()[1].order).toBe(1);
    expect(edges()).toEqual([existingEdge, newEdge]);
    undo();
    expect(outputs()).toEqual([original]);
    expect(edges()).toEqual([existingEdge]);
  });

  it.each(['source', 'entry', 'missing'])(
    'rejects invalid new-output target %s without recording',
    (target) => {
      expect(
        isValidCanvasConnection({ source: 'source', sourceHandle: ADD_OUTPUT_HANDLE, target })
      ).toBe(false);
      expect(connect(ADD_OUTPUT_HANDLE, target)).toBeNull();
      expect(outputs()).toHaveLength(0);
      expect(edges()).toHaveLength(0);
      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(get(hasUnsavedChanges)).toBe(false);
    }
  );

  it('keeps existing per-output handle connections as edge-only operations', () => {
    connect('existing');
    expect(outputs()).toHaveLength(0);
    expect(edges()[0].sourceHandle).toBe('existing');
    expect(get(historyStore).undoStack[0].type).toBe('edge:add');
    undo();
    expect(edges()).toHaveLength(0);
  });
});

function dropOnScene(id: string) {
  const wrapper = document.createElement('div');
  wrapper.className = 'svelte-flow__node';
  wrapper.dataset.id = id;
  const content = document.createElement('p');
  wrapper.appendChild(content);
  document.body.appendChild(wrapper);
  const event = new MouseEvent('mouseup', { bubbles: true });
  content.dispatchEvent(event);
  return event;
}

describe('canvas + drag completion', () => {
  it('dropping onto Scene content creates the output and edge, not just drops on a tiny target handle', () => {
    finishAddOutputDrag(dropOnScene('target'), dragState());
    expect(outputs()).toHaveLength(1);
    expect(edges()).toHaveLength(1);
    undo();
    expect(outputs()).toHaveLength(0);
    expect(edges()).toHaveLength(0);
  });

  it('does nothing on empty canvas', () => {
    const event = new MouseEvent('mouseup', { bubbles: true });
    document.body.dispatchEvent(event);
    expect(finishAddOutputDrag(event, dragState())).toBeNull();
    expect(outputs()).toHaveLength(0);
    expect(edges()).toHaveLength(0);
    expect(get(historyStore).undoStack).toHaveLength(0);
  });

  it('does not duplicate a valid handle drop already processed by onconnect', () => {
    connect();
    finishAddOutputDrag(dropOnScene('target'), { ...dragState(), isValid: true });
    expect(outputs()).toHaveLength(1);
    expect(edges()).toHaveLength(1);
    expect(get(historyStore).undoStack).toHaveLength(1);
  });

  it('ignores a canceled drag and existing-output drags on the Scene body', () => {
    const event = dropOnScene('target');
    finishAddOutputDrag(event, { isValid: false, fromHandle: null });
    finishAddOutputDrag(event, {
      ...dragState(),
      fromHandle: { ...dragState().fromHandle, id: 'existing' },
    });
    expect(outputs()).toHaveLength(0);
    expect(edges()).toHaveLength(0);
  });

  it('hit-tests the touch release instead of using the original touch-start target', () => {
    dropOnScene('target');
    const target = document.querySelector('p')!;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: vi.fn(() => target),
    });
    const event = new Event('touchend') as TouchEvent;
    Object.defineProperty(event, 'changedTouches', { value: [{ clientX: 10, clientY: 20 }] });
    document.body.dispatchEvent(event);
    finishAddOutputDrag(event, dragState());
    expect(document.elementFromPoint).toHaveBeenCalledWith(10, 20);
    expect(outputs()).toHaveLength(1);
    expect(edges()).toHaveLength(1);
    delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
  });
});
