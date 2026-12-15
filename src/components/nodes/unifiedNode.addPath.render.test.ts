/**
 * Canvas add-path affordance (the "+ path" control on a Scene card).
 *
 * A Scene with NO outputs remains an ENDING. The card carries an explicit
 * "+ path" target that CREATES an output for click-to-connect, or creates and
 * connects only on a valid drop when dragged.
 *
 * These mount the REAL UnifiedNode against the REAL store transaction
 * (addPlacedChoice → historyStore), the pathsLens.oplog harness pattern.
 * Handle and its flow context are stubbed here; its child native button still
 * renders. The real-engine companion suite covers gesture arbitration.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { historyStore, undo, clearHistory } from '@/stores/historyStore';
import { settings } from '@/stores/settingsStore';
import { connectionState, startConnection, cancelConnection } from '@/stores/connectionStore';
import type { Scenario, ScenarioNode, Output, NodeData } from '@/types/scenario';
import { choiceMarkerOccurrences } from '@/lib/markup/choiceMarkers';
import UnifiedNode from './UnifiedNode.svelte';
import { ADD_OUTPUT_HANDLE } from '@/lib/canvasConnections';

const { handleSpy } = vi.hoisted(() => ({ handleSpy: vi.fn() }));
handleSpy.mockImplementation((anchor, props) => props.children?.(anchor));
vi.mock('@xyflow/svelte', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, Handle: handleSpy, useStore: () => ({}) };
});

const sceneNode = (id: string, outputs: Output[] = [], content = ''): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: `Scene ${id}`, content, outputs },
});

function seed(nodes: ScenarioNode[]): Scenario {
  const scenario: Scenario = {
    id: 'scn-add-path',
    version: '2',
    meta: { title: 'add path', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges: [],
  };
  currentScenario.set(scenario);
  return scenario;
}

let cleanup: (() => void) | null = null;

/** Mount the card inside a wrapper standing in for Svelte Flow's node wrapper. */
function mountCard(node: ScenarioNode) {
  const wrapper = document.createElement('div');
  document.body.appendChild(wrapper);
  const comp = mount(UnifiedNode as never, {
    target: wrapper,
    props: { id: node.id, type: node.type, data: node.data as NodeData, selected: false },
  });
  cleanup = () => {
    unmount(comp);
    wrapper.remove();
  };
  flushSync();
  const button = wrapper.querySelector<HTMLButtonElement>('[data-testid="node-add-path"]');
  return { wrapper, button };
}

function clickAndReport(el: Element) {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  el.dispatchEvent(event);
  flushSync();
  return event;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
  cancelConnection();
  handleSpy.mockClear();
});

const node0 = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outputs0 = () => node0().data.outputs ?? [];
const ops = () => get(historyStore).undoStack.length;

describe('canvas "+ path" affordance', () => {
  it.each(['TB', 'LR'] as const)(
    'renders the + drag handle with and without outputs under %s, preserving existing handles',
    (direction) => {
      settings.update((s) => ({ ...s, layoutDirection: direction }));
      for (const existing of [[], [{ id: 'c1', type: 'button' as const, label: 'Go', order: 0 }]]) {
        const node = sceneNode('n1', existing);
        seed([node]);
        handleSpy.mockClear();
        mountCard(node);
        const props = handleSpy.mock.calls.map((call) => call[1]);
        const plus = props.find((p) => p.id === ADD_OUTPUT_HANDLE);
        expect(plus).toBeDefined();
        expect(plus.type).toBe('source');
        expect(plus.position).toBe(direction === 'LR' ? 'right' : 'bottom');
        expect(plus.isConnectableStart).toBe(true);
        expect(plus.isConnectableEnd).toBe(false);
        expect(plus.style).not.toContain('pointer-events: none');
        if (existing.length) expect(props.some((p) => p.id === 'c1')).toBe(true);
        expect(outputs0()).toHaveLength(existing.length);
        expect(ops()).toBe(0);
        cleanup?.();
        cleanup = null;
      }
    }
  );
  it('renders one path target on a Scene with NO outputs', () => {
    const node = sceneNode('n1');
    seed([node]);
    const { wrapper, button } = mountCard(node);

    // No per-output block yet; the unified click/drag target still renders.
    expect(wrapper.querySelector('.node-outputs')).toBeNull();
    expect(button).not.toBeNull();
    expect(button!.textContent?.trim()).toBe('path');
    expect(button!.getAttribute('aria-label')).toBe('Add path');
  });

  it('has one native labeled target inside a presentational full-target Handle', () => {
    const node = sceneNode('n1');
    seed([node]);
    const { wrapper, button } = mountCard(node);
    const plus = handleSpy.mock.calls
      .map((call) => call[1])
      .find((p) => p.id === ADD_OUTPUT_HANDLE);
    expect(wrapper.querySelectorAll('[data-testid="node-add-path"]')).toHaveLength(1);
    expect(plus.role).toBe('presentation');
    expect(plus['aria-label']).toBeUndefined();
    expect(plus.tabindex).toBeUndefined();
    expect(button!.tagName).toBe('BUTTON');
    expect(button!.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
    expect(button!.title).toContain('drag');
  });

  it.each(['svg', 'span'])('creates exactly once when clicking its %s child', (selector) => {
    const node = sceneNode('n1');
    seed([node]);
    const { button } = mountCard(node);
    clickAndReport(button!.querySelector(selector)!);
    expect(outputs0()).toHaveLength(1);
    expect(ops()).toBe(1);
  });

  it('keeps explicitly click-created output and marker when destination selection is canceled', () => {
    const node = sceneNode('n1', [], 'Opening prose.');
    seed([node]);
    const { button } = mountCard(node);
    clickAndReport(button!);
    cancelConnection();
    expect(outputs0()).toHaveLength(1);
    expect(choiceMarkerOccurrences(node0().data.content ?? '', outputs0()[0].id)).toHaveLength(1);
    expect(get(currentScenario)!.edges).toHaveLength(0);
    expect(ops()).toBe(1);
  });

  it('creates one placed output and immediately arms it for click-to-connect', () => {
    const node = sceneNode('n1', [], 'Opening prose.');
    seed([node]);
    clearHistory();
    const { button } = mountCard(node);

    clickAndReport(button!);

    expect(outputs0()).toHaveLength(1);
    const created = outputs0()[0];
    expect(created).toMatchObject({ type: 'button', label: 'New path' });
    // the box AND its `[label](choice:id)` tie land together
    expect(choiceMarkerOccurrences(node0().data.content ?? '', created.id)).toHaveLength(1);
    expect(get(connectionState)).toMatchObject({
      isConnecting: true,
      sourceNodeId: 'n1',
      sourceOutputId: created.id,
      sourceOutputLabel: 'New path',
    });
    // The output + marker remain a SINGLE undo step; arming is transient UI state.
    expect(ops()).toBe(1);
    undo();
    expect(outputs0()).toHaveLength(0);
    expect(node0().data.content).toBe('Opening prose.');
  });

  it('makes the outputs block (and so a source handle) render on the next paint', () => {
    const node = sceneNode('n1');
    seed([node]);
    const { button } = mountCard(node);
    clickAndReport(button!);

    // Svelte Flow re-feeds the card its node data; re-mount with what the store
    // now holds — the outputs block, and with it a source handle, is there.
    cleanup?.();
    cleanup = null;
    const { wrapper } = mountCard(node0());
    expect(wrapper.querySelector('.node-outputs')).not.toBeNull();
    expect(wrapper.textContent).toContain('New path');
  });

  it('does not steal the node click / double-click', () => {
    const node = sceneNode('n1');
    seed([node]);
    const { wrapper, button } = mountCard(node);

    // Svelte Flow's NodeWrapper listens with `onclick={onSelectNodeHandler}`
    // (→ the builder's onnodeclick: select, and its double-click-to-open
    // detection). Svelte delegates click and breaks the propagation walk the
    // moment `cancelBubble` is set, so "the node click never fires" is exactly
    // "the event never gets out of the card" — which a probe outside it sees.
    const escaped: string[] = [];
    const probe = (e: Event) => escaped.push((e.target as HTMLElement).tagName);
    document.addEventListener('click', probe);

    clickAndReport(button!);
    expect(escaped).toEqual([]); // stopped: the node click/dbl-click is untouched

    // control: a click on the card body is left alone and reaches the wrapper
    clickAndReport(wrapper.querySelector('.unified-node')!);
    document.removeEventListener('click', probe);
    expect(escaped).toEqual(['DIV']);
  });

  it('carries Svelte Flow\'s "nodrag" class so a press never starts a node drag', () => {
    const node = sceneNode('n1');
    seed([node]);
    const { button } = mountCard(node);

    expect(button!.classList.contains('nodrag')).toBe(true);
  });

  it('is present in the single click-to-connect mode', () => {
    expect(get(settings).connectionMode).toBe('click-to-connect');
    const node = sceneNode('n1');
    seed([node]);
    const { button } = mountCard(node);
    expect(button).not.toBeNull();
  });

  // Node cards have TWO anatomies: `.output-pill` under top-to-bottom, and
  // `.lr-output-row` in a right-hand column under left-to-right
  // (`useOutputColumnAnatomy`). This test used to query the pill only, so it
  // silently covered whichever anatomy happened to be the default — and broke
  // the moment left-to-right became it (owner call, 2026-08-18). Both are the
  // same connection target, so both are exercised, with the direction set
  // explicitly rather than inherited from a default that can move again.
  it.each([
    ['TB', '.output-pill'],
    ['LR', '.lr-output-row'],
  ] as const)('starts a connection from the %s output target', (direction, selector) => {
    settings.update((s) => ({ ...s, layoutDirection: direction }));
    const node = sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }]);
    seed([node]);
    const { wrapper } = mountCard(node);

    const target = wrapper.querySelector(selector);
    expect(target, `no ${selector} rendered under ${direction}`).not.toBeNull();
    clickAndReport(target!);

    expect(get(connectionState)).toMatchObject({
      isConnecting: true,
      sourceNodeId: 'n1',
      sourceOutputId: 'c1',
      sourceOutputLabel: 'Go',
    });
  });

  it('stands aside mid-connection so click-to-connect can complete on this card', () => {
    // Review finding (wave 3): the whole card is a connect target while a
    // click-to-connect is in flight, and ScenarioBuilder's node click handler is
    // what COMPLETES it. Swallowing this click stranded the connection AND wrote
    // a stray path into the target Scene.
    const node = sceneNode('n1', []);
    seed([node]);
    clearHistory();
    startConnection('n0', 'c0', 'Go');
    const { button } = mountCard(node);

    const event = clickAndReport(button!);

    expect(outputs0()).toHaveLength(0); // no stray path written
    expect(ops()).toBe(0); // nothing recorded to undo
    expect(event.cancelBubble).toBe(false); // the click reached the card
    cancelConnection();
  });

  it.each([
    ['TB', '.output-pill'],
    ['LR', '.lr-output-row'],
  ] as const)('keeps %s output targets standing aside mid-connection', (direction, selector) => {
    settings.update((s) => ({ ...s, layoutDirection: direction }));
    const node = sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }]);
    seed([node]);
    startConnection('n0', 'c0', 'Existing path');
    const { wrapper } = mountCard(node);
    const reachedCard = vi.fn();
    document.addEventListener('click', reachedCard);
    clickAndReport(wrapper.querySelector(selector)!);
    document.removeEventListener('click', reachedCard);
    expect(reachedCard).toHaveBeenCalledOnce();
    expect(get(connectionState).sourceOutputId).toBe('c0');
    expect(outputs0()).toHaveLength(1);
    expect(ops()).toBe(0);
  });

  it('still adds another path on a Scene that already has outputs', () => {
    const node = sceneNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }]);
    seed([node]);
    clearHistory();
    const { button } = mountCard(node);

    clickAndReport(button!);

    expect(outputs0()).toHaveLength(2);
    expect(ops()).toBe(1);
  });
});
