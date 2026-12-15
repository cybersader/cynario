import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import type { Node, NodeEvents } from '@xyflow/svelte';
import type { Scenario } from '@/types/scenario';
import * as scenarioStore from '@/stores/scenarioStore';
import { clearHistory, historyStore, redo, undo } from '@/stores/historyStore';
import ScenarioBuilder from './ScenarioBuilder.svelte';

// Mount the real builder and capture the callback it actually passes to Flow.
// Geometry is covered in the production browser proof; this pins the event seam.
const { flowSpy } = vi.hoisted(() => ({ flowSpy: vi.fn() }));
vi.mock('@xyflow/svelte', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, SvelteFlow: flowSpy };
});

type DragStop = NonNullable<NodeEvents['onnodedragstop']>;
let root: HTMLDivElement;
let component: ReturnType<typeof mount> | undefined;

const fixture = (): Scenario => ({
  id: 'builder-drag-contract',
  version: '3.0',
  startNodeId: 'entry',
  meta: { title: 'Fictional drag check', created: '', modified: '' },
  nodes: ['entry', 'a', 'b'].map((id, i) => ({
    id,
    type: 'node',
    position: { x: i * 200, y: i * 100 },
    data: { title: id, content: 'Fictional practice station.', outputs: [] },
  })),
  edges: [],
});

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
    onchange: null,
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 200 }))
  );
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/builder');
  flowSpy.mockClear();
  root = document.createElement('div');
  document.body.appendChild(root);
});

afterEach(async () => {
  if (component) await unmount(component);
  component = undefined;
  root.remove();
  scenarioStore.currentScenario.set(null);
  scenarioStore.selectedNodeId.set(null);
  clearHistory();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mountedDragStop(): Promise<DragStop> {
  component = mount(ScenarioBuilder as never, { target: root });
  flushSync();
  scenarioStore.currentScenario.set(fixture());
  await tick();
  flushSync();
  clearHistory();
  expect(flowSpy).toHaveBeenCalled();
  const callback = flowSpy.mock.lastCall![1].onnodedragstop;
  expect(callback).toBeTypeOf('function');
  return callback;
}

const positions = () =>
  get(scenarioStore.currentScenario)!.nodes.map(({ id, position }) => ({ id, position }));
function event(nodes: Node[], targetNode: Node | null): Parameters<DragStop>[0] {
  // There is deliberately no `node` property: that was the broken click-event shape.
  return { event: new MouseEvent('mouseup'), targetNode, nodes };
}
function moved(id: string, x: number, y: number): Node {
  return { id, position: { x, y }, data: {} };
}

describe('builder drag completion uses the public all-nodes event', () => {
  it.each([false, true])(
    'persists %s selected-group mode with one move call and one undo/redo',
    async (group) => {
      const dragStop = await mountedDragStop();
      const before = positions();
      const nodes = group ? [moved('a', 240, 130), moved('b', 440, 230)] : [moved('a', 240, 130)];
      const payload = event(nodes, group ? null : nodes[0]);
      const move = vi.spyOn(scenarioStore, 'moveNodes');
      dragStop(payload);
      expect(move).toHaveBeenCalledExactlyOnceWith(
        nodes.map((node) => ({ nodeId: node.id, position: node.position }))
      );
      const after = positions();
      expect(after[0]).toEqual(before[0]);
      expect(after[1].position).toEqual({ x: 240, y: 130 });
      expect(after[2].position).toEqual(group ? { x: 440, y: 230 } : before[2].position);
      expect(get(historyStore).undoStack).toHaveLength(1);
      expect(get(historyStore).undoStack[0].type).toBe(group ? 'transaction' : 'node:move');
      undo();
      expect(positions()).toEqual(before);
      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(get(historyStore).redoStack).toHaveLength(1);
      redo();
      expect(positions()).toEqual(after);
      expect(get(historyStore).undoStack).toHaveLength(1);
      // The callback/store must not retain mutable flow position objects.
      nodes[0].position.x = 999;
      expect(positions()).toEqual(after);
    }
  );

  it.each(['empty', 'unchanged', 'unknown'] as const)(
    'records nothing for %s completion',
    async (kind) => {
      const dragStop = await mountedDragStop();
      const before = positions();
      const nodes =
        kind === 'empty'
          ? []
          : kind === 'unknown'
            ? [moved('ghost', 9, 9)]
            : [moved('a', 200, 100)];
      const move = vi.spyOn(scenarioStore, 'moveNodes');
      dragStop(event(nodes, null));
      expect(move).toHaveBeenCalledTimes(1);
      expect(positions()).toEqual(before);
      expect(get(historyStore).undoStack).toHaveLength(0);
    }
  );
});
