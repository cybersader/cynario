/**
 * Computed-value operations — apply/inverse round-trips through the undo
 * executor (add / update / remove-with-position / rename-with-references).
 */
import { describe, it, expect } from 'vitest';
import type { Scenario } from '@/types/scenario';
import type {
  ComputedAddOperation,
  ComputedUpdateOperation,
  ComputedRemoveOperation,
  ComputedRenameOperation,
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
      data: { title: 'S', content: '{% if dangerHigh %}RUN{% endif %}' },
    },
  ],
  edges: [
    {
      id: 'e1',
      source: 'n1',
      target: 'n1',
      data: { logic: { guard: { '==': [{ var: 'dangerHigh' }, true] } } },
    },
  ],
  variables: [{ id: 'score', label: 'score', type: 'number', initial: 0 }],
  computed: [
    { id: 'dangerHigh', label: 'dangerHigh', type: 'boolean', expr: { '>': [{ var: 'score' }, 10] } },
    { id: 'second', label: 'second', type: 'boolean', expr: { var: 'dangerHigh' } },
  ],
});

const stamp = { id: 'op1', timestamp: 0, scenarioId: 'scn' } as const;

describe('computed operations round-trip through the executor', () => {
  it('computed:add appends; inverse removes', () => {
    const op: ComputedAddOperation = {
      ...stamp,
      type: 'computed:add',
      payload: { computed: { id: 'extra', label: 'extra', type: 'number', expr: 1 } },
      inverse: { computedId: 'extra' },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.computed?.map((c) => c.id)).toEqual(['dangerHigh', 'second', 'extra']);
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('computed:update patches (id immutable); inverse restores previous state', () => {
    const op: ComputedUpdateOperation = {
      ...stamp,
      type: 'computed:update',
      payload: { computedId: 'dangerHigh', updates: { expr: { '>': [{ var: 'score' }, 99] }, type: 'boolean' } },
      inverse: {
        computedId: 'dangerHigh',
        previousState: { expr: { '>': [{ var: 'score' }, 10] }, type: 'boolean' },
      },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.computed?.[0].expr).toEqual({ '>': [{ var: 'score' }, 99] });
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });

  it('computed:remove deletes; inverse restores at the declared position (order = chaining semantics)', () => {
    const op: ComputedRemoveOperation = {
      ...stamp,
      type: 'computed:remove',
      payload: { computedId: 'dangerHigh' },
      inverse: { computed: base().computed![0], index: 0 },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.computed?.map((c) => c.id)).toEqual(['second']);
    const s2 = applyInverseOperation(s1, op);
    expect(s2.computed?.map((c) => c.id)).toEqual(['dangerHigh', 'second']);
    expect(s2).toEqual(base());
  });

  it('computed:rename renames the entry AND rewrites markup + AST references; inverse restores everything', () => {
    const op: ComputedRenameOperation = {
      ...stamp,
      type: 'computed:rename',
      payload: { from: 'dangerHigh', to: 'riskHigh' },
      inverse: { from: 'riskHigh', to: 'dangerHigh' },
    };
    const s1 = applyOperation(base(), op);
    expect(s1.computed?.[0].id).toBe('riskHigh');
    expect(s1.computed?.[0].label).toBe('riskHigh'); // label mirrored the id
    expect(s1.nodes[0].data.content).toBe('{% if riskHigh %}RUN{% endif %}');
    expect(s1.edges[0].data?.logic?.guard).toEqual({ '==': [{ var: 'riskHigh' }, true] });
    expect(s1.computed?.[1].expr).toEqual({ var: 'riskHigh' }); // chained computed follows
    expect(applyInverseOperation(s1, op)).toEqual(base());
  });
});
