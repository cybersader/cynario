/**
 * regionDeselectController — while a region is selected, only explicit region
 * interactions ([data-region-selection-keep]) and open portaled controls preserve
 * it. Blank stage/lens space, unrelated controls, iframe focus, and Escape clear.
 * Listeners exist only while a selection is live and tear down on deselect/dispose.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { getNodeOutputs, type ScenarioNode } from '@/types/scenario';
import { currentScenario, newScenario, addNode, addEdge } from '@/stores/scenarioStore';
import { historyStore, undo, redo } from '@/stores/historyStore';
import {
  selectedRegionId,
  regionDeselectController,
  regionSeekRequest,
  goToRegionInVideo,
  createRegion,
  updateRegion,
  renameRegion,
  deleteRegion,
} from './regionEditing';

let dispose: (() => void) | null = null;
beforeEach(() => {
  newScenario('video-region-editing');
});

afterEach(() => {
  dispose?.();
  dispose = null;
  selectedRegionId.set(null);
  regionSeekRequest.set(null);
  document.body.replaceChildren();
  vi.useRealTimers();
});

function makeDom() {
  const surface = document.createElement('div');
  surface.setAttribute('data-region-surface', '');

  const blank = document.createElement('div');
  surface.appendChild(blank);

  const keep = document.createElement('button');
  keep.setAttribute('data-region-selection-keep', '');
  const keepChild = document.createElement('span');
  keep.appendChild(keepChild);
  surface.appendChild(keep);

  const outside = document.createElement('button');
  document.body.append(surface, outside);
  return { surface, blank, keepChild, outside };
}

function makePopover(role: 'listbox' | 'dialog' | 'menu'): HTMLElement {
  const popover = document.createElement('div');
  popover.setAttribute('role', role);
  const item = document.createElement('div');
  popover.appendChild(item);
  document.body.appendChild(popover);
  return item;
}

const baseRegion = {
  v: 1 as const,
  geometry: { kind: 'rect' as const, x: 0.1, y: 0.15, width: 0.25, height: 0.2 },
  start: 4,
  end: 12,
};

function addVideoNode(): ScenarioNode {
  const node: ScenarioNode = {
    id: 'video',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Video',
      content: '',
      sceneMode: 'video',
      video: { src: '/fixture.mp4' },
      outputs: [],
    },
  };
  addNode(node);
  return get(currentScenario)!.nodes.find((candidate) => candidate.id === node.id)!;
}

function liveVideoNode(): ScenarioNode {
  return get(currentScenario)!.nodes.find((node) => node.id === 'video')!;
}

describe('canonical Video region Output operations', () => {
  it('records creation, geometry, and rename as field-level Output operations', () => {
    const node = addVideoNode();
    const beforeCreate = get(historyStore).undoStack.length;

    const id = createRegion(node, baseRegion);
    expect(get(historyStore).undoStack).toHaveLength(beforeCreate + 1);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('output:add');

    updateRegion(liveVideoNode(), id, {
      ...baseRegion,
      geometry: { ...baseRegion.geometry, x: 0.18 },
      pause: true,
    });
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('output:update');

    renameRegion(liveVideoNode(), id, 'Inspect the console');
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('output:update');
    expect(getNodeOutputs(liveVideoNode()).find((output) => output.id === id)?.label).toBe(
      'Inspect the console'
    );
  });

  it('removes a connected edge with the region and restores both through undo/redo', () => {
    const node = addVideoNode();
    const id = createRegion(node, baseRegion);
    addNode({
      id: 'destination',
      type: 'outcome',
      position: { x: 300, y: 0 },
      data: { title: 'Destination', content: '', outputs: [] },
    });
    addEdge({
      id: 'video-path',
      source: node.id,
      sourceHandle: id,
      target: 'destination',
    });

    deleteRegion(liveVideoNode(), id);

    expect(get(historyStore).undoStack.at(-1)?.type).toBe('output:remove');
    expect(getNodeOutputs(liveVideoNode()).some((output) => output.id === id)).toBe(false);
    expect(get(currentScenario)?.edges.some((edge) => edge.id === 'video-path')).toBe(false);

    undo();
    expect(getNodeOutputs(liveVideoNode()).some((output) => output.id === id)).toBe(true);
    expect(get(currentScenario)?.edges.some((edge) => edge.id === 'video-path')).toBe(true);

    redo();
    expect(getNodeOutputs(liveVideoNode()).some((output) => output.id === id)).toBe(false);
    expect(get(currentScenario)?.edges.some((edge) => edge.id === 'video-path')).toBe(false);
  });
});

describe('regionDeselectController', () => {
  it('clears selection on blank region-surface space', () => {
    const { blank } = makeDom();
    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    blank.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();
  });

  it('keeps selection for an explicit region interaction and its descendants', () => {
    const { keepChild } = makeDom();
    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    keepChild.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBe('r1');
  });

  it.each(['listbox', 'dialog', 'menu'] as const)('does not fight an open portaled %s', (role) => {
    makeDom();
    const item = makePopover(role);
    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    item.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBe('r1');
  });

  it('clears selection on an unrelated control', () => {
    const { outside } = makeDom();
    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();
  });

  it('clears selection on Escape', () => {
    makeDom();
    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();
  });

  it('clears selection when focus lands in the cross-origin Video iframe', () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    stage.setAttribute('data-video-authoring-stage', '');
    const iframe = document.createElement('iframe');
    stage.appendChild(iframe);
    document.body.appendChild(stage);

    selectedRegionId.set('r1');
    dispose = regionDeselectController();
    iframe.focus();
    window.dispatchEvent(new Event('blur'));
    vi.runAllTimers();

    expect(document.activeElement).toBe(iframe);
    expect(get(selectedRegionId)).toBeNull();
  });

  it('attaches listeners only while a selection is live', () => {
    const { outside } = makeDom();
    dispose = regionDeselectController();
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();

    selectedRegionId.set('r1');
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBeNull();
  });

  it('the disposer removes listeners', () => {
    const { outside } = makeDom();
    selectedRegionId.set('r1');
    const d = regionDeselectController();
    d();
    outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(get(selectedRegionId)).toBe('r1');
  });
});

describe('goToRegionInVideo', () => {
  it('selects the region through the SHARED selection bridge (no second mechanism)', () => {
    goToRegionInVideo('r1');
    expect(get(selectedRegionId)).toBe('r1');
    expect(get(regionSeekRequest)?.id).toBe('r1');
  });

  it('bumps the nonce so a repeat jump to the same region is still a fresh request', () => {
    goToRegionInVideo('r1');
    const first = get(regionSeekRequest)!;
    goToRegionInVideo('r1');
    const second = get(regionSeekRequest)!;
    expect(second.id).toBe('r1');
    expect(second.nonce).toBeGreaterThan(first.nonce);
  });

  it('re-targets selection and request together for a different region', () => {
    goToRegionInVideo('r1');
    goToRegionInVideo('r2');
    expect(get(selectedRegionId)).toBe('r2');
    expect(get(regionSeekRequest)?.id).toBe('r2');
  });
});
