/**
 * The Debug Panel shows the values in play, not just undo/redo.
 *
 * Owner report: "Debug panel doesn't show the current Scene STATE — it shows
 * undo/redo history + Copy State, not the live bindings/variable state of the
 * Scene you are looking at."
 *
 * "Current" is ambiguous in the builder, so the panel shows STARTING values
 * always and the SAVED RUN alongside them only when a persisted playthrough
 * exists — rather than picking one and labelling it wrongly.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { saveLog, startSession } from '@/lib/runtime/playLog';
import DebugPanel from './DebugPanel.svelte';
import { currentScenario, selectedNodeId } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';

function scenario(): Scenario {
  return {
    id: 'scn-debug',
    version: '2',
    meta: { title: 'Debug', created: '2026-08-18T00:00:00Z', modified: '2026-08-18T00:00:00Z' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Opening move', content: '' },
      },
    ],
    edges: [],
    startNodeId: 'n1',
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 7 },
      { id: 'alerted', label: 'Alerted', type: 'boolean', initial: false },
    ],
    computed: [
      {
        id: 'highScore',
        label: 'High score',
        type: 'boolean',
        expr: { '>': [{ var: 'score' }, 5] },
      },
    ],
  } as Scenario;
}

let cleanup: (() => void) | null = null;
function mountPanel() {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const c = mount(DebugPanel as never, { target, props: { onclose: () => {} } });
  flushSync();
  cleanup = () => {
    unmount(c);
    target.remove();
  };
  return target;
}

const text = (t: HTMLElement) => (t.textContent ?? '').replace(/\s+/g, ' ');

beforeEach(() => {
  localStorage.clear();
  currentScenario.set(scenario());
  selectedNodeId.set('n1');
});
afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
  selectedNodeId.set(null);
  localStorage.clear();
});

describe('the Scene state section', () => {
  it('names the Scene you are looking at', () => {
    expect(text(mountPanel())).toContain('Scene state: Opening move');
  });

  it('shows each declared variable with its starting value', () => {
    const t = text(mountPanel());
    expect(t).toContain('Score');
    expect(t).toContain('7');
    expect(t).toContain('Alerted');
    expect(t).toContain('false');
  });

  it('evaluates computed values rather than listing their definitions', () => {
    // score starts at 7, so highScore (score > 5) is true. A panel that printed
    // the expression instead would be no help at all.
    const t = text(mountPanel());
    expect(t).toContain('High score');
    expect(t).toContain('computed');
    expect(t).toContain('true');
  });

  it('says so plainly when there is nothing to show', () => {
    currentScenario.set({ ...scenario(), variables: [], computed: [] } as Scenario);
    expect(text(mountPanel())).toContain('declares no variables or computed values');
  });
});

describe('what it does not claim', () => {
  it('offers no saved-run column when no playthrough is persisted', () => {
    // Inventing a "current" value with no run behind it would be a lie the
    // author would act on.
    const panel = mountPanel();
    expect(text(panel)).toContain('Starting value');
    expect(panel.querySelector('.saved-value')).toBeNull();
  });

  it('shows the saved run beside the starting value once one exists', () => {
    const scn = scenario();
    scn.nodes[0].data.logic = { onEnter: [{ type: 'set', var: 'score', value: 42 }] };
    currentScenario.set(scn);
    expect(saveLog(startSession(scn).log)).toBe(true);

    const panel = mountPanel();
    expect(text(panel)).toContain('Starting and saved values');
    const row = [...panel.querySelectorAll('.status-row')].find(
      (row) => row.firstElementChild?.textContent?.trim() === 'Score'
    );
    expect(row?.lastElementChild?.firstChild?.textContent?.trim()).toBe('7');
    expect(row?.querySelector('.saved-value')?.textContent).toBe('42');
  });
});
