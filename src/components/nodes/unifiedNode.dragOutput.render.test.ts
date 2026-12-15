import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount, flushSync, tick } from 'svelte';
import { get } from 'svelte/store';
import { SvelteFlow } from '@xyflow/svelte';
import type { Scenario } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { cancelConnection, connectionState, startConnection } from '@/stores/connectionStore';
import { settings } from '@/stores/settingsStore';
import {
  connectCanvasHandles,
  finishAddOutputDrag,
  isValidCanvasConnection,
} from '@/lib/canvasConnections';
import UnifiedNode from './UnifiedNode.svelte';

let component: ReturnType<typeof mount> | null = null;
let root: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        queueMicrotask(() =>
          this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver)
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
    }
  );
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(220);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(120);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      toJSON() {},
    };
  });
  const scenario: Scenario = {
    id: 'real-flow-drag',
    version: '2',
    startNodeId: 'source',
    meta: { title: 'Drag', created: '', modified: '' },
    nodes: ['source', 'target'].map((id, i) => ({
      id,
      type: 'node',
      position: { x: 100 + i * 400, y: 100 },
      data: { title: id, content: 'Body', outputs: [] },
    })),
    edges: [],
  };
  currentScenario.set(scenario);
  clearHistory();
  root = document.createElement('div');
  document.body.appendChild(root);
});

afterEach(async () => {
  if (component) await unmount(component);
  component = null;
  root.remove();
  currentScenario.set(null);
  clearHistory();
  cancelConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
});

async function mountFlow() {
  component = mount(SvelteFlow as never, {
    target: root,
    props: {
      nodes: get(currentScenario)!.nodes,
      edges: [],
      nodeTypes: { node: UnifiedNode },
      onconnect: connectCanvasHandles,
      onconnectend: finishAddOutputDrag,
      isValidConnection: isValidCanvasConnection,
      connectionRadius: 0,
      autoPanOnConnect: false,
    },
  });
  flushSync();
  await tick();
  flushSync();
  return root.querySelector<HTMLElement>(
    '.svelte-flow__node[data-id="source"] [data-testid="node-add-path"]'
  )!;
}

function mouse(el: Element, name: string, x: number, y: number) {
  el.dispatchEvent(
    new MouseEvent(name, {
      bubbles: true,
      cancelable: true,
      button: 0,
      detail: 1,
      clientX: x,
      clientY: y,
    })
  );
  flushSync();
}

const outputs = () => getNodeOutputs(get(currentScenario)!.nodes[0]);

describe('one full-target + path control with the real connection engine', () => {
  it.each(['source', 'target'] as const)(
    'projects click and drag target validity with entry %s without writing',
    async (entryId) => {
      currentScenario.update((s) => ({ ...s!, startNodeId: entryId }));
      const button = await mountFlow();
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => button,
      });
      const source = root.querySelector('.svelte-flow__node[data-id="source"] .unified-node')!;
      const target = root.querySelector('.svelte-flow__node[data-id="target"] .unified-node')!;
      const expectFeedback = (active: boolean) => {
        expect(source.classList.contains('connection-active')).toBe(active);
        expect(target.classList.contains('connection-active')).toBe(active);
        expect(source.classList.contains('valid-connection-target')).toBe(false);
        expect(target.classList.contains('valid-connection-target')).toBe(
          active && entryId !== 'target'
        );
      };
      expectFeedback(false);
      startConnection('source', 'existing', 'Existing path');
      flushSync();
      expectFeedback(true);
      cancelConnection();
      flushSync();
      expectFeedback(false);
      mouse(button, 'mousedown', 200, 120);
      mouse(button, 'mousemove', 203, 120);
      expectFeedback(false); // Press jitter is not an active connection.
      mouse(button, 'mousemove', 210, 120);
      expectFeedback(true); // Actual XYHandle state, not the click-connect store.
      expect(get(connectionState).isConnecting).toBe(false);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      flushSync();
      expectFeedback(false);
      expect(outputs()).toHaveLength(0);
      expect(get(historyStore).undoStack).toHaveLength(0);
    }
  );

  it.each(['TB', 'LR'] as const)(
    'contains one native button and no extra button role under %s',
    async (direction) => {
      settings.update((s) => ({ ...s, layoutDirection: direction }));
      const button = await mountFlow();
      const handle = button.closest('.svelte-flow__handle')!;
      expect(handle).not.toBeNull();
      expect(handle.getAttribute('role')).toBe('presentation');
      expect(handle.getAttribute('tabindex')).toBeNull();
      expect(handle.getAttribute('aria-label')).toBeNull();
      expect(handle.getAttribute('data-handlepos')).toBe(direction === 'LR' ? 'right' : 'bottom');
      expect(handle.querySelectorAll('button')).toHaveLength(1);
      expect(handle.textContent?.trim()).toBe('path');
    }
  );

  it.each([0, 3, 4])('treats %ipx jitter as one click, not a drag', async (jitter) => {
    const button = await mountFlow();
    mouse(button, 'mousedown', 200, 120);
    mouse(button, 'mousemove', 200 + jitter, 120);
    mouse(button, 'mouseup', 200 + jitter, 120);
    mouse(button, 'click', 200 + jitter, 120);
    expect(outputs()).toHaveLength(1);
    expect(get(currentScenario)!.edges).toHaveLength(0);
    expect(get(connectionState).isConnecting).toBe(true);
    expect(get(historyStore).undoStack).toHaveLength(1);
  });

  it.each([5, 10])('suppresses the trailing click after a %ipx self-drag', async (distance) => {
    const button = await mountFlow();
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });
    mouse(button, 'mousedown', 200, 120);
    mouse(button, 'mousemove', 200 + distance, 120);
    mouse(button, 'mouseup', 200 + distance, 120);
    mouse(button, 'click', 200 + distance, 120);
    expect(outputs()).toHaveLength(0);
    expect(get(currentScenario)!.edges).toHaveLength(0);
    expect(get(historyStore).undoStack).toHaveLength(0);
  });

  it.each(['Escape', 'pointercancel', 'lostpointercapture', 'touchcancel', 'unmount'] as const)(
    'cancels %s without writes or stuck gesture listeners',
    async (reason) => {
      const button = await mountFlow();
      const target = root.querySelector('.svelte-flow__node[data-id="target"] p')!;
      Object.defineProperty(document, 'elementFromPoint', {
        configurable: true,
        value: () => target,
      });
      mouse(button, 'mousedown', 200, 120);
      mouse(target, 'mousemove', 600, 150);
      expect(root.querySelectorAll('.connection-active')).toHaveLength(2);
      expect(root.querySelectorAll('.valid-connection-target')).toHaveLength(1);
      if (reason === 'Escape')
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      else if (reason === 'unmount') {
        await unmount(component!);
        component = null;
      } else if (reason === 'touchcancel')
        button.dispatchEvent(
          new TouchEvent(reason, { bubbles: true, touches: [], changedTouches: [] })
        );
      else button.dispatchEvent(new Event(reason, { bubbles: true }));
      mouse(target, 'mouseup', 600, 150);
      mouse(button, 'click', 200, 120);
      expect(outputs()).toHaveLength(0);
      expect(get(currentScenario)!.edges).toHaveLength(0);
      expect(get(historyStore).undoStack).toHaveLength(0);
      expect(root.querySelector('.svelte-flow__connection')).toBeNull();
      expect(root.querySelector('.connection-active')).toBeNull();
      expect(root.querySelector('.valid-connection-target')).toBeNull();
      if (reason !== 'unmount') {
        mouse(button, 'mousedown', 200, 120);
        mouse(button, 'mouseup', 200, 120);
        mouse(button, 'click', 200, 120);
        expect(outputs()).toHaveLength(1);
      }
    }
  );

  it('lets normal implicit capture release reach the engine end callback', async () => {
    const button = await mountFlow();
    const target = root.querySelector('.svelte-flow__node[data-id="target"] p')!;
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => target,
    });
    mouse(button, 'mousedown', 200, 120);
    mouse(target, 'mousemove', 600, 150);
    button.dispatchEvent(new Event('pointerup', { bubbles: true }));
    button.dispatchEvent(new Event('lostpointercapture', { bubbles: true }));
    mouse(target, 'mouseup', 600, 150);
    mouse(button, 'click', 200, 120);
    expect(outputs()).toHaveLength(1);
    expect(get(currentScenario)!.edges).toHaveLength(1);
    expect(get(historyStore).undoStack).toHaveLength(1);
    undo();
    expect(outputs()).toHaveLength(0);
    expect(get(currentScenario)!.edges).toHaveLength(0);
  });

  it('stands aside even when its previous drag left a suppressed pointer click', async () => {
    const button = await mountFlow();
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => button,
    });
    mouse(button, 'mousedown', 200, 120);
    mouse(button, 'mousemove', 205, 120);
    mouse(button, 'mouseup', 205, 120);
    startConnection('target', 'existing', 'Existing path');
    flushSync();
    const reachedCard = vi.fn();
    root.addEventListener('click', reachedCard);
    mouse(button, 'click', 205, 120);
    expect(reachedCard).toHaveBeenCalledOnce();
    expect(outputs()).toHaveLength(0);
    expect(get(connectionState).sourceOutputId).toBe('existing');
  });

  it('does not start a drag or create a path while another connection is armed', async () => {
    const button = await mountFlow();
    startConnection('target', 'existing', 'Existing path');
    flushSync();
    mouse(button, 'mousedown', 200, 120);
    mouse(button, 'mousemove', 600, 150);
    mouse(button, 'mouseup', 600, 150);
    const reachedCard = vi.fn();
    root.addEventListener('click', reachedCard);
    mouse(button.querySelector('span')!, 'click', 200, 120);
    expect(reachedCard).toHaveBeenCalledOnce();
    expect(outputs()).toHaveLength(0);
    expect(get(connectionState).sourceOutputId).toBe('existing');
  });
});

describe('real Svelte Flow + handle drag', () => {
  it.each(['body', 'handle', 'self', 'empty', 'entry'] as const)(
    'handles a zero-output Scene drag onto %s without extra outputs or edges',
    async (dropTarget) => {
      if (dropTarget === 'self' || dropTarget === 'entry') {
        currentScenario.update((s) => ({ ...s!, startNodeId: 'target' }));
      }
      const onconnectend = vi.fn(finishAddOutputDrag);
      component = mount(SvelteFlow as never, {
        target: root,
        props: {
          nodes: get(currentScenario)!.nodes,
          edges: [],
          nodeTypes: { node: UnifiedNode },
          onconnect: connectCanvasHandles,
          onconnectend,
          isValidConnection: isValidCanvasConnection,
          connectionRadius: 0,
          autoPanOnConnect: false,
        },
      });
      flushSync();
      await tick();
      flushSync();
      const handle = root.querySelector<HTMLElement>(
        '[data-nodeid="source"][data-testid="node-add-output-handle"]'
      )!;
      const target = root.querySelector<HTMLElement>(
        dropTarget === 'empty'
          ? '.svelte-flow__pane'
          : dropTarget === 'body' || dropTarget === 'entry'
            ? '.svelte-flow__node[data-id="target"] .unified-node p'
            : `.svelte-flow__node[data-id="${dropTarget === 'self' ? 'source' : 'target'}"] .svelte-flow__handle.target`
      )!;
      expect(handle).not.toBeNull();
      expect(handle.textContent?.trim()).toBe('path');
      expect(handle.classList.contains('source')).toBe(true);
      const hitTest = vi.fn(() => target);
      Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: hitTest });
      handle
        .querySelector(dropTarget === 'body' ? 'svg' : 'span')!
        .dispatchEvent(
          new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200, clientY: 120 })
        );
      target.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: 600, clientY: 150 })
      );
      target.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 600, clientY: 150 })
      );
      flushSync();
      expect(onconnectend).toHaveBeenCalledOnce();
      expect(onconnectend.mock.calls[0][1].isValid).toBe(dropTarget === 'handle' ? true : null);
      mouse(handle.querySelector('button')!, 'click', 600, 150);
      expect(get(connectionState).isConnecting).toBe(false);
      const scenario = get(currentScenario)!;
      if (dropTarget === 'self' || dropTarget === 'empty' || dropTarget === 'entry') {
        expect(getNodeOutputs(scenario.nodes[0])).toHaveLength(0);
        expect(scenario.edges).toHaveLength(0);
        expect(get(historyStore).undoStack).toHaveLength(0);
        expect(root.querySelector('.svelte-flow__edge')).toBeNull();
        return;
      }
      expect(getNodeOutputs(scenario.nodes[0])).toHaveLength(1);
      expect(scenario.edges).toHaveLength(1);
      expect(scenario.edges[0].sourceHandle).toBe(getNodeOutputs(scenario.nodes[0])[0].id);
      expect(get(historyStore).undoStack).toHaveLength(1);
      undo();
      expect(getNodeOutputs(get(currentScenario)!.nodes[0])).toHaveLength(0);
      expect(get(currentScenario)!.edges).toHaveLength(0);
      delete (document as unknown as { elementFromPoint?: unknown }).elementFromPoint;
    }
  );
});
