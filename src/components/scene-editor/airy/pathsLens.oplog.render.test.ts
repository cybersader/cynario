/**
 * Op-log acceptance tests for the Paths lens (P6 + P13). These pinned SceneSource
 * before dd-2026-07-07, L2 moved the choices section into the rail's Paths lens;
 * they now mount PathsLens directly (the same store-op paths, one home over).
 *
 * P6 — one author gesture = one undo step:
 *   • removeChoice routes through the store's output:remove op — the output AND
 *     its edge drop atomically, undoable in ONE step (was edge:remove +
 *     node:update = two steps, whose partial undo could restore a choice without
 *     its edge).
 *   • "New scene" (createTargetNode) wraps node:add + edge:add in a transaction —
 *     ONE undo step for the whole gesture (the ComputedEditor precedent).
 *
 * P13 — N keystrokes = 1 op:
 *   • the choice-label field commits on change (blur/Enter), so typing a label
 *     records ONE op, not one-per-keystroke that floods the 100-op history.
 *
 * These exercise the REAL store path (PathsLens → store ops → historyStore),
 * mirroring the sceneChips render harness.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, unmount, flushSync } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { historyStore, undo, redo, clearHistory } from '@/stores/historyStore';
import type { Scenario, ScenarioNode, ScenarioEdge, Output } from '@/types/scenario';
import PathsLens from './PathsLens.svelte';

// ── fixtures / harness ───────────────────────────────────────────────────────

function baseScenario(nodes: ScenarioNode[], edges: ScenarioEdge[] = []): Scenario {
  return {
    id: 'scn-oplog',
    version: '2',
    meta: { title: 'oplog', created: '2026-01-01T00:00:00Z', modified: '2026-01-01T00:00:00Z' },
    nodes,
    edges,
  };
}

const choiceNode = (id: string, outputs: Output[] = []): ScenarioNode => ({
  id,
  type: 'node',
  position: { x: 0, y: 0 },
  data: { title: `Scene ${id}`, content: '', outputs },
});

let cleanup: (() => void) | null = null;

function mountSource(props: Record<string, unknown> = {}) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const comp = mount(PathsLens as never, { target, props: { nodeId: 'n1', ...props } });
  cleanup = () => {
    unmount(comp);
    target.remove();
  };
  flushSync();
  return { target };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  clearHistory();
});

const ops = () => get(historyStore).undoStack.length;
const node0 = () => get(currentScenario)!.nodes.find((n) => n.id === 'n1')!;
const outputs0 = () => node0().data.outputs ?? [];
const edges = () => get(currentScenario)!.edges;

// ── P6, removeChoice = ONE undo step (output + edge together) ────────────────

describe('P6 — removeChoice collapses to ONE undo step', () => {
  it('drops the output and its edge atomically; undo restores both', () => {
    currentScenario.set(
      baseScenario(
        [choiceNode('n1', [{ id: 'c1', type: 'button', label: 'Go', order: 0 }]), choiceNode('n2')],
        [{ id: 'e1', source: 'n1', sourceHandle: 'c1', target: 'n2' }]
      )
    );
    const { target } = mountSource();
    clearHistory();

    const removeBtn = target.querySelector<HTMLButtonElement>('button[aria-label="Remove path"]')!;
    expect(removeBtn).toBeTruthy();
    removeBtn.click();
    flushSync();

    // one gesture = one op (a single output:remove, NOT edge:remove + node:update)
    expect(ops()).toBe(1);
    expect(get(historyStore).undoStack[0].type).toBe('output:remove');
    expect(outputs0().some((o) => o.id === 'c1')).toBe(false);
    expect(edges().some((e) => e.sourceHandle === 'c1')).toBe(false);

    // ONE undo restores BOTH the output and its edge (never a choice sans edge)
    undo();
    expect(outputs0().some((o) => o.id === 'c1')).toBe(true);
    expect(
      edges().some((e) => e.source === 'n1' && e.sourceHandle === 'c1' && e.target === 'n2')
    ).toBe(true);

    // and redo re-collapses cleanly
    redo();
    expect(outputs0().some((o) => o.id === 'c1')).toBe(false);
    expect(edges().length).toBe(0);
  });
});

// ── P6, "New scene" = ONE undo step (node + edge in a transaction) ───────────

describe('P6 — createTargetNode ("New scene") collapses to ONE undo step', () => {
  it('creates a target node + its edge as one gesture; undo removes both', () => {
    currentScenario.set(
      baseScenario([choiceNode('n1', [{ id: 'c1', type: 'button', label: 'Escape', order: 0 }])])
    );
    const { target } = mountSource();
    clearHistory();

    // open the connect picker on the unconnected choice
    const connect = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('connect')
    )!;
    expect(connect).toBeTruthy();
    connect.click();
    flushSync();

    const newScene = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      (b.textContent ?? '').includes('New scene')
    )!;
    expect(newScene).toBeTruthy();
    newScene.click();
    flushSync();

    // one transaction op for the whole gesture (node:add + edge:add)
    expect(ops()).toBe(1);
    expect(get(historyStore).undoStack[0].type).toBe('transaction');
    expect(get(currentScenario)!.nodes.length).toBe(2);
    expect(edges().length).toBe(1);
    expect(edges()[0]).toMatchObject({ source: 'n1', sourceHandle: 'c1' });

    // ONE undo removes BOTH the node and the edge
    undo();
    expect(get(currentScenario)!.nodes.length).toBe(1);
    expect(edges().length).toBe(0);
  });
});

// ── P13, typing a label = ONE op (commit on change, not per keystroke) ───────

describe('P13 — typing a choice label records ONE op', () => {
  it('keystrokes record nothing; the change commits a single output:update', () => {
    currentScenario.set(
      baseScenario([choiceNode('n1', [{ id: 'c1', type: 'button', label: '', order: 0 }])])
    );
    const { target } = mountSource();
    clearHistory();

    const label = target.querySelector<HTMLInputElement>('input[placeholder="Path label…"]')!;
    expect(label).toBeTruthy();

    // simulate N keystrokes — each fires an input event; none should record an op
    for (const partial of ['E', 'Es', 'Esc', 'Esca', 'Escap', 'Escape']) {
      label.value = partial;
      label.dispatchEvent(new Event('input', { bubbles: true }));
    }
    flushSync();
    expect(ops()).toBe(0); // the per-keystroke flood is gone

    // blur / Enter commits exactly ONE op
    label.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(ops()).toBe(1);
    expect(get(historyStore).undoStack[0].type).toBe('output:update');
    expect(outputs0().find((o) => o.id === 'c1')!.label).toBe('Escape');

    // and it undoes back to the empty label in one step
    undo();
    expect(outputs0().find((o) => o.id === 'c1')!.label).toBe('');
  });
});
