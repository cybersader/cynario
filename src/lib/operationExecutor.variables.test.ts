/**
 * Variable operations — apply/inverse round-trips through the undo executor.
 * Mirrors operationExecutor.computed.test.ts: add/update/remove are plain
 * list edits; rename rewrites the entry's own id AND every reference (markup
 * tokens, edge guards, action write-targets, computed exprs) as ONE
 * operation; every inverse restores the exact prior state.
 */
import { describe, it, expect } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type {
  VariableAddOperation,
  VariableUpdateOperation,
  VariableRemoveOperation,
  VariableRenameOperation,
} from '@/types/operations';
import { applyOperation, applyInverseOperation } from './operationExecutor';

const base = (): Scenario => ({
  id: 'scn',
  version: '2',
  meta: { title: 'T', created: '2026-01-01', modified: '2026-01-01' },
  nodes: [
    {
      id: 'n1',
      type: 'node',
      position: { x: 0, y: 0 },
      data: { title: 'S', content: 'HP: {{ score }} {% if score %}alive{% endif %}' },
    },
  ],
  edges: [
    {
      id: 'e1',
      source: 'n1',
      target: 'n1',
      data: {
        logic: {
          guard: { '>': [{ var: 'score' }, 10] },
          onChoice: [{ type: 'add', var: 'score', value: 5 }],
        },
      },
    },
  ],
  variables: [
    { id: 'score', label: 'score', type: 'number', initial: 0 },
    { id: 'other', label: 'Other', type: 'boolean', initial: false },
  ],
  computed: [
    { id: 'dangerHigh', label: 'dangerHigh', type: 'boolean', expr: { '>': [{ var: 'score' }, 10] } },
  ],
});

const stamp = { id: 'op1', timestamp: 0, scenarioId: 'scn' } as const;

describe('variable:add / variable:update / variable:remove round-trip through the executor', () => {
  it('variable:add appends the declaration; inverse removes it exactly', () => {
    const op: VariableAddOperation = {
      ...stamp,
      type: 'variable:add',
      payload: { variable: { id: 'lives', label: 'Lives', type: 'number', initial: 3 } },
      inverse: { variableId: 'lives' },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.variables?.map((v) => v.id)).toEqual(['score', 'other', 'lives']);
    expect(s1.variables?.[2]).toEqual({ id: 'lives', label: 'Lives', type: 'number', initial: 3 });
    // undo restores the exact original scenario
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('variable:add onto a scenario with no variables[] creates the list; inverse empties it', () => {
    const s0: Scenario = { ...base(), variables: undefined };
    const op: VariableAddOperation = {
      ...stamp,
      type: 'variable:add',
      payload: { variable: { id: 'lives', label: 'Lives', type: 'number', initial: 3 } },
      inverse: { variableId: 'lives' },
    };
    const s1 = applyOperation(s0, op);
    expect(s1.variables?.map((v) => v.id)).toEqual(['lives']);
    expect(applyInverseOperation(s1, op).variables).toEqual([]);
  });

  it('variable:update patches the touched keys and pins the id; inverse restores prior values', () => {
    const op: VariableUpdateOperation = {
      ...stamp,
      type: 'variable:update',
      payload: { variableId: 'score', updates: { label: 'Points', initial: 100 } },
      inverse: { variableId: 'score', previousState: { label: 'score', initial: 0 } },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.variables?.[0]).toEqual({ id: 'score', label: 'Points', type: 'number', initial: 100 });
    expect(s1.variables?.[1]).toEqual(base().variables?.[1]); // untouched entry intact
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('variable:update on a missing id is a no-op both ways', () => {
    const op: VariableUpdateOperation = {
      ...stamp,
      type: 'variable:update',
      payload: { variableId: 'ghost', updates: { label: 'x' } },
      inverse: { variableId: 'ghost', previousState: { label: 'y' } },
    };
    expect(applyOperation(base(), op)).toEqual(base());
    expect(applyInverseOperation(base(), op)).toEqual(base());
  });

  it('variable:remove deletes the entry; inverse restores it at its declared position', () => {
    const op: VariableRemoveOperation = {
      ...stamp,
      type: 'variable:remove',
      payload: { variableId: 'score' },
      inverse: { variable: { id: 'score', label: 'score', type: 'number', initial: 0 }, index: 0 },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.variables?.map((v) => v.id)).toEqual(['other']);
    // undo puts it back at index 0 — the list round-trips byte-exact
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('variable:remove inverse clamps an out-of-range index instead of leaving a hole', () => {
    const op: VariableRemoveOperation = {
      ...stamp,
      type: 'variable:remove',
      payload: { variableId: 'score' },
      inverse: { variable: { id: 'score', label: 'score', type: 'number', initial: 0 }, index: 99 },
    };
    const s1 = applyOperation(base(), op);
    const s2 = applyInverseOperation(s1, op);
    expect(s2.variables?.map((v) => v.id)).toEqual(['other', 'score']);
  });
});

describe('variable:rename round-trips through the executor', () => {
  it('renames the entry AND rewrites markup + guard + action + computed references; inverse restores everything', () => {
    const op: VariableRenameOperation = {
      ...stamp,
      type: 'variable:rename',
      payload: { from: 'score', to: 'points' },
      inverse: { from: 'points', to: 'score' },
    };
    const s1 = applyOperation(base(), op);
    // the declaration itself follows (label mirrored the id, so it follows too)
    expect(s1.variables?.map((v) => v.id)).toEqual(['points', 'other']);
    expect(s1.variables?.[0].label).toBe('points');
    expect(s1.variables?.[1].label).toBe('Other'); // non-mirroring label untouched
    // markup binding + conditional token rewritten — no orphaned {{ score }}
    expect(s1.nodes[0].data.content).toBe('HP: {{ points }} {% if points %}alive{% endif %}');
    // edge guard + choice-action write target rewritten
    expect(s1.edges[0].data?.logic?.guard).toEqual({ '>': [{ var: 'points' }, 10] });
    expect(s1.edges[0].data?.logic?.onChoice).toEqual([{ type: 'add', var: 'points', value: 5 }]);
    // computed expression referencing the variable follows
    expect(s1.computed?.[0].expr).toEqual({ '>': [{ var: 'points' }, 10] });
    // undo = the exact reverse rename
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });
});
