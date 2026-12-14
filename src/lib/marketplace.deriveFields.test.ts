/**
 * deriveFields — the marketplace read-model's "scoring" capability flag.
 * Regression + the 2026-07-05 fix: `set score = score + 1` now counts (not just
 * inc/dec), and actions are read through the COMPOSE normalizers so a rule-
 * stacked scenario (enter[]/exit[]/rules[]) is seen, not only legacy onEnter/etc.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario, NodeLogic, EdgeLogic, ScenarioVariable } from '@/types/scenario';
import type { Action } from '@/lib/logic/types';
import { deriveFields } from './marketplace';

const NUM: ScenarioVariable = { id: 'score', label: 'Score', type: 'number', initial: 0 };
const BOOL: ScenarioVariable = { id: 'flag', label: 'Flag', type: 'boolean', initial: false };

function scen(opts: {
  vars?: ScenarioVariable[];
  nodeLogic?: NodeLogic;
  edgeLogic?: EdgeLogic;
}): Scenario {
  return {
    id: 's',
    version: '2.0',
    meta: { title: 't', created: '', modified: '' },
    variables: opts.vars ?? [NUM],
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'n1',
          content: '',
          outputs: [{ id: 'o', type: 'button', label: 'go' }],
          ...(opts.nodeLogic ? { logic: opts.nodeLogic } : {}),
        },
      },
      { id: 'n2', type: 'node', position: { x: 0, y: 0 }, data: { title: 'n2', content: '' } },
    ],
    edges: [
      {
        id: 'e',
        source: 'n1',
        target: 'n2',
        sourceHandle: 'o',
        data: opts.edgeLogic ? { logic: opts.edgeLogic } : undefined,
      },
    ],
  };
}
const isScored = (s: Scenario) => deriveFields(s).caps.includes('scoring');
const A = (a: Action): Action[] => [a];

describe('deriveFields — scoring detection', () => {
  it('inc / dec on a number var → scored (regression)', () => {
    expect(isScored(scen({ nodeLogic: { onEnter: A({ type: 'inc', var: 'score' }) } }))).toBe(true);
    expect(isScored(scen({ nodeLogic: { onEnter: A({ type: 'dec', var: 'score' }) } }))).toBe(true);
  });

  it('`set score = score + 1` now counts (the reported gap)', () => {
    const set: Action = { type: 'set', var: 'score', value: { '+': [{ var: 'score' }, 1] } };
    expect(isScored(scen({ nodeLogic: { onEnter: A(set) } }))).toBe(true);
  });

  it('`clamp` on a number var counts (score management)', () => {
    const clamp: Action = { type: 'clamp', var: 'score', min: 0, max: 100 };
    expect(isScored(scen({ nodeLogic: { onExit: A(clamp) } }))).toBe(true);
  });

  it('`roll` into a number var is NOT scoring (randomness, not decision-scoring)', () => {
    const roll: Action = { type: 'roll', var: 'score', min: 1, max: 6 };
    expect(isScored(scen({ nodeLogic: { onEnter: A(roll) } }))).toBe(false);
  });

  it('a flag/boolean mutation is not scoring', () => {
    expect(
      isScored(
        scen({ vars: [NUM, BOOL], nodeLogic: { onEnter: A({ type: 'setFlag', var: 'flag' }) } })
      )
    ).toBe(false);
  });

  it('no number variables → not scored even with a `set`', () => {
    expect(
      isScored(scen({ vars: [BOOL], nodeLogic: { onEnter: A({ type: 'setFlag', var: 'flag' }) } }))
    ).toBe(false);
  });

  it('COMPOSE: an action inside a node enter[] rule is seen (legacy walk would miss it)', () => {
    const logic: NodeLogic = { enter: [{ id: 'r1', do: A({ type: 'inc', var: 'score' }) }] };
    expect(isScored(scen({ nodeLogic: logic }))).toBe(true);
  });

  it('COMPOSE: an action inside an edge rules[] stack is seen', () => {
    const set: Action = { type: 'set', var: 'score', value: { '+': [{ var: 'score' }, 5] } };
    const logic: EdgeLogic = { rules: [{ id: 'c1', do: A(set) }] };
    expect(isScored(scen({ edgeLogic: logic }))).toBe(true);
  });

  it('a scenario with no mutations → not scored', () => {
    expect(isScored(scen({}))).toBe(false);
  });
});
