import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { currentScenario } from '@/stores/scenarioStore';
import type { Scenario } from '@/types/scenario';
import PreviewPane from './PreviewPane.svelte';

let cleanup: (() => void) | null = null;

function value(withContinuation = false): Scenario {
  return {
    id: 'preview-outcome',
    version: '2',
    startNodeId: 'terminal',
    meta: {
      title: 'Preview outcome fixture',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    outcomeRules: [
      {
        id: 'ranked',
        ending: 'Runtime-only ranked ending',
        feedback: 'Runtime-only ranked feedback.',
      },
    ],
    nodes: [
      {
        id: 'terminal',
        type: 'outcome',
        position: { x: 0, y: 0 },
        data: {
          title: 'Terminal',
          content: 'Preview body',
          outputs: [],
          outcome: { type: 'success', score: 0, feedback: 'Node-local feedback.' },
        },
      },
      ...(withContinuation
        ? [
            {
              id: 'next',
              type: 'node' as const,
              position: { x: 100, y: 0 },
              data: { title: 'Next', content: '', outputs: [] },
            },
          ]
        : []),
    ],
    edges: withContinuation ? [{ id: 'continue', source: 'terminal', target: 'next' }] : [],
  };
}

function render(scenario: Scenario): HTMLElement {
  currentScenario.set(scenario);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(PreviewPane as never, { target, props: { nodeId: 'terminal' } });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  currentScenario.set(null);
});

describe('PreviewPane outcome honesty', () => {
  it('shows node-local terminal metadata without speculating about ranked rules', () => {
    const target = render(value());
    const summary = target.querySelector('[data-terminal-summary="success"]');
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toContain('Successful outcome');
    expect(summary?.textContent).toContain('Scenario complete');
    expect(summary?.textContent).toContain('Node-local feedback.');
    expect(summary?.textContent).toContain('Score: 0');
    expect(target.textContent).not.toContain('Runtime-only ranked ending');
    expect(target.textContent).not.toContain('Runtime-only ranked feedback.');
  });

  it('does not claim completion for a zero-output Scene with a handle-less continuation', () => {
    const target = render(value(true));
    expect(target.querySelector('[data-terminal-summary]')).toBeNull();
  });
});
