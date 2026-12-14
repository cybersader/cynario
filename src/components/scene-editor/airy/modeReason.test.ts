/**
 * A gated Mode must say WHICH thing blocks it.
 *
 * Owner report: "Mode-conversion warnings are opaque — 'a path is guarded by
 * logic — only custom keeps per-path guards' doesn't say WHERE the problem is."
 * A Scene can have several paths and only one carries the condition, so the old
 * wording left the author hunting through them.
 */
import { describe, it, expect } from 'vitest';
import { getMode } from './modes';
import type { Scenario, ScenarioNode } from '@/types/scenario';

function scene(outputs: { id: string; label?: string; type?: string }[]): ScenarioNode {
  return {
    id: 'n1',
    type: 'node',
    position: { x: 0, y: 0 },
    data: {
      title: 'Scene',
      content: '',
      outputs: outputs.map((o, i) => ({
        id: o.id,
        type: (o.type ?? 'button') as never,
        label: o.label ?? '',
        order: i,
      })),
    },
  } as ScenarioNode;
}

function scenarioWith(node: ScenarioNode, edges: Scenario['edges'] = []): Scenario {
  return {
    id: 's1',
    version: '2',
    meta: { title: 'S', created: '2026-08-18T00:00:00Z', modified: '2026-08-18T00:00:00Z' },
    nodes: [node],
    edges,
    startNodeId: 'n1',
  } as Scenario;
}

/** The reason a given Mode gives for refusing this Scene. */
function reasonFor(modeId: string, node: ScenarioNode, scenario: Scenario): string {
  const mode = getMode(modeId as never);
  const fit = mode.fitCheck(node, scenario);
  expect(fit.ok, `${modeId} unexpectedly accepted this Scene`).toBe(false);
  return (fit as { reason: string }).reason;
}

const guardEdge = (sourceHandle: string) => [
  {
    id: 'e1',
    source: 'n1',
    target: 'n2',
    sourceHandle,
    data: { logic: { guard: { '>': [{ var: 'score' }, 1] } } },
  },
];

describe('a guarded path', () => {
  it('is named by the choice it leaves from', () => {
    const node = scene([
      { id: 'a', label: 'Call the SOC' },
      { id: 'b', label: 'Ignore it' },
    ]);
    const reason = reasonFor('slides', node, scenarioWith(node, guardEdge('b') as never));

    expect(reason).toContain('“Ignore it”');
    expect(reason).toContain('Only Custom keeps per-path logic');
    // The other choice must not be implicated.
    expect(reason).not.toContain('Call the SOC');
  });

  it('degrades to a phrase rather than empty quotes when the choice is unlabelled', () => {
    const node = scene([{ id: 'a', label: '' }]);
    const reason = reasonFor('slides', node, scenarioWith(node, guardEdge('a') as never));

    expect(reason).toContain('an unnamed choice');
    expect(reason).not.toContain('“”');
  });

  it('keeps the old generic wording when nothing nameable survives', () => {
    // A guarded edge whose sourceHandle matches no output — real data can drift.
    const node = scene([{ id: 'a', label: 'Somewhere' }]);
    const reason = reasonFor('slides', node, scenarioWith(node, guardEdge('gone') as never));

    expect(reason).toBe('a path has a filter condition. Only Custom keeps per-path logic');
  });
});

describe('an input-capturing choice', () => {
  it('is named too', () => {
    const node = scene([
      { id: 'a', label: 'Continue' },
      { id: 'b', label: 'Your name', type: 'text' },
    ]);
    const reason = reasonFor('slides', node, scenarioWith(node));

    expect(reason).toContain('“Your name”');
    expect(reason).toContain('Only Custom holds input fields');
  });
});
