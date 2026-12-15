/**
 * Lens trace tests — the edit-time "why you see this" narrator (R4). Verifies
 * the state snapshot (initials + computed), visible/hidden/disabled verdicts,
 * the why-string for an AND-computed condition, and guarded-branch traces. The
 * engine (gateOutput/safeEvaluate) is REUSED, so these also pin that the trace
 * never disagrees with the runtime's own decision.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, ScenarioNode, ScenarioEdge } from '../../types/scenario';
import {
  buildStateSnapshot,
  lensTraceForNode,
  describeCondition,
  displayLogicValue,
} from './lensTrace';

function scenario(partial: Partial<Scenario>): Scenario {
  return {
    id: 's',
    version: '2.0',
    meta: { title: 't', created: '', modified: '' },
    nodes: [],
    edges: [],
    ...partial,
  };
}
function node(id: string, data: Partial<ScenarioNode['data']> = {}): ScenarioNode {
  return { id, type: 'node', position: { x: 0, y: 0 }, data: { title: id, content: '', ...data } };
}
function edge(
  id: string,
  source: string,
  target: string,
  handle: string | undefined,
  data: ScenarioEdge['data']
): ScenarioEdge {
  return { id, source, target, sourceHandle: handle, data };
}

/** score=7 (<10) so dangerHigh=false; passed=true, hasKey=false at start. */
function dangerScenario(): Scenario {
  return scenario({
    variables: [
      { id: 'score', label: 'Score', type: 'number', initial: 7 },
      { id: 'max', label: 'Max', type: 'number', initial: 20 },
      { id: 'passed', label: 'Passed', type: 'boolean', initial: true },
      { id: 'hasKey', label: 'Has key', type: 'boolean', initial: false },
    ],
    computed: [
      {
        id: 'dangerHigh',
        label: 'Danger high',
        type: 'boolean',
        expr: { and: [{ '>': [{ var: 'score' }, 10] }, { var: 'passed' }] },
      },
    ],
    nodes: [node('n1', { outputs: [{ id: 'c1', type: 'button', label: 'Act now' }] }), node('n2')],
    edges: [
      edge('e1', 'n1', 'n2', 'c1', {
        logic: { visibility: { condition: { var: 'dangerHigh' }, gate: 'show' } },
      }),
    ],
  });
}

// ── helpers ──────────────────────────────────────────────────────────────────

describe('displayLogicValue', () => {
  it('formats primitives for the strip', () => {
    expect(displayLogicValue(7)).toBe('7');
    expect(displayLogicValue(true)).toBe('true');
    expect(displayLogicValue(false)).toBe('false');
    expect(displayLogicValue('')).toBe('""');
    expect(displayLogicValue('hi')).toBe('"hi"');
    expect(displayLogicValue(null)).toBe('None');
    expect(displayLogicValue([1, 2])).toBe('[2]');
  });
});

describe('describeCondition', () => {
  it('renders boolean connectives as words, comparisons as symbols', () => {
    expect(describeCondition({ and: [{ '>': [{ var: 'score' }, 10] }, { var: 'passed' }] })).toBe(
      'score > 10 AND passed'
    );
    expect(describeCondition({ or: [{ var: 'a' }, { var: 'b' }] })).toBe('a OR b');
    expect(describeCondition({ not: [{ var: 'passed' }] })).toBe('not passed');
  });
});

// ── state snapshot (initials + computed) ─────────────────────────────────────

describe('buildStateSnapshot', () => {
  it('lists variables then computed values, resolved at start', () => {
    const snap = buildStateSnapshot(dangerScenario());
    const byId = Object.fromEntries(snap.cells.map((c) => [c.id, c]));
    expect(snap.cells.map((c) => c.id)).toEqual(['score', 'max', 'passed', 'hasKey', 'dangerHigh']);
    expect(byId.score.display).toBe('7');
    expect(byId.passed.display).toBe('true');
    expect(byId.dangerHigh.computed).toBe(true);
    // dangerHigh = score>10 AND passed = false at start
    expect(byId.dangerHigh.value).toBe(false);
    expect(byId.dangerHigh.display).toBe('false');
  });
});

// ── verdicts: visible / hidden + the AND-computed why-string ──────────────────

describe('lensTraceForNode — choice visibility', () => {
  it('hidden by a computed AND condition: verdict + expanded why-string', () => {
    const s = dangerScenario();
    const { verdicts } = lensTraceForNode(s, s.nodes[0]);
    expect(verdicts).toHaveLength(1);
    const v = verdicts[0];
    expect(v.kind).toBe('choice');
    expect(v.visible).toBe(false);
    // one-hop computed expansion + resolved value + verdict phrase
    expect(v.condition).toBe('dangerHigh = score > 10 AND passed');
    expect(v.conditionValue).toBe(false);
    expect(v.why).toBe('dangerHigh = score > 10 AND passed → false → hidden');
    // the operand breakdown expands the computed one hop
    expect(v.inputs.map((i) => i.expr)).toEqual(['score > 10', 'passed']);
    expect(v.inputs.find((i) => i.expr === 'score > 10')!.truthy).toBe(false);
    expect(v.inputs.find((i) => i.expr === 'passed')!.truthy).toBe(true);
    // each operand carries its bare var names (remediation click-targets) + raw AST
    expect(v.inputs.find((i) => i.expr === 'score > 10')!.vars).toEqual(['score']);
    expect(v.inputs.find((i) => i.expr === 'passed')!.vars).toEqual(['passed']);
    expect(v.inputs.find((i) => i.expr === 'score > 10')!.node).toEqual({
      '>': [{ var: 'score' }, 10],
    });
  });

  it('shown when the condition passes: no why', () => {
    const s = dangerScenario();
    s.variables![0].initial = 15; // score=15 → dangerHigh true
    const { verdicts } = lensTraceForNode(s, s.nodes[0]);
    expect(verdicts[0].visible).toBe(true);
    expect(verdicts[0].why).toBeUndefined();
  });

  it('an ungated choice is visible with no condition/why', () => {
    const s = scenario({
      nodes: [node('n1', { outputs: [{ id: 'c1', type: 'button', label: 'Go' }] }), node('n2')],
      edges: [edge('e1', 'n1', 'n2', 'c1', undefined)],
    });
    const v = lensTraceForNode(s, s.nodes[0]).verdicts[0];
    expect(v.visible).toBe(true);
    expect(v.condition).toBeUndefined();
    expect(v.why).toBeUndefined();
    expect(v.inputs).toEqual([]);
  });

  it('a disable/require gate stays visible-but-disabled, surfacing the reason', () => {
    const s = scenario({
      variables: [{ id: 'hasKey', label: 'Has key', type: 'boolean', initial: false }],
      nodes: [node('n1', { outputs: [{ id: 'c1', type: 'button', label: 'Unlock' }] }), node('n2')],
      edges: [
        edge('e1', 'n1', 'n2', 'c1', {
          logic: {
            visibility: { condition: { var: 'hasKey' }, gate: 'require', reason: 'Need the key' },
          },
        }),
      ],
    });
    const v = lensTraceForNode(s, s.nodes[0]).verdicts[0];
    expect(v.visible).toBe(true);
    expect(v.enabled).toBe(false);
    expect(v.reason).toBe('Need the key');
    expect(v.why).toBe('hasKey → false → disabled: Need the key');
  });
});

// ── verdicts: guarded eventless branches ─────────────────────────────────────

describe('lensTraceForNode — branch guards', () => {
  it('a guarded eventless branch that fails traces "branch not taken"', () => {
    const s = scenario({
      variables: [{ id: 'score', label: 'Score', type: 'number', initial: 3 }],
      nodes: [node('n1'), node('win', { title: 'Victory' })],
      edges: [
        edge('e1', 'n1', 'win', undefined, {
          logic: { guard: { '>': [{ var: 'score' }, 10] } },
        }),
      ],
    });
    const verdicts = lensTraceForNode(s, s.nodes[0]).verdicts;
    expect(verdicts).toHaveLength(1);
    const v = verdicts[0];
    expect(v.kind).toBe('branch');
    expect(v.label).toBe('→ Victory');
    expect(v.enabled).toBe(false);
    expect(v.why).toBe('score > 10 → false → branch not taken');
  });

  it('does not double-list a guarded CHOICE edge as a branch', () => {
    const s = scenario({
      variables: [{ id: 'score', label: 'Score', type: 'number', initial: 3 }],
      nodes: [node('n1', { outputs: [{ id: 'c1', type: 'button', label: 'Go' }] }), node('n2')],
      edges: [edge('e1', 'n1', 'n2', 'c1', { logic: { guard: { '>': [{ var: 'score' }, 10] } } })],
    });
    const verdicts = lensTraceForNode(s, s.nodes[0]).verdicts;
    // one choice verdict, no separate branch verdict for the same handle edge
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0].kind).toBe('choice');
  });
});
