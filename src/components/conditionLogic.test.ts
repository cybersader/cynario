import { describe, it, expect } from 'vitest';
import {
  parseGuard,
  emitGuard,
  parseClause,
  clauseToAst,
  parseGroup,
  emitGroup,
  parseCondNode,
  newGroupNode,
  newClauseNode,
} from './conditionLogic';
import type { LogicNode } from '@/lib/logic/types';

describe('conditionLogic — bare boolean guard ("if <var>") edits visually', () => {
  it('parses a bare {var:x} truthiness guard as an is-true clause (not raw)', () => {
    const parsed = parseClause({ var: 'passed' });
    expect(parsed).toEqual({ varId: 'passed', op: 'isTrue', a: '', b: '' });
  });

  it('parseGuard on a bare {var:x} yields one is-true clause (no null / no eject)', () => {
    const p = parseGuard({ var: 'passed' });
    expect(p).not.toBeNull();
    expect(p!.clauses).toEqual([{ varId: 'passed', op: 'isTrue', a: '', b: '' }]);
  });

  it('re-emits the bare read canonically as {==:[{var},true]} (semantically identical)', () => {
    const p = parseGuard({ var: 'passed' })!;
    expect(emitGuard(p.join, p.clauses)).toEqual({ '==': [{ var: 'passed' }, true] });
  });

  it('parses a negated bare read {not:[{var:x}]} as is-false', () => {
    expect(parseClause({ not: [{ var: 'passed' }] })).toEqual({
      varId: 'passed',
      op: 'isFalse',
      a: '',
      b: '',
    });
  });

  it('parses the {"!":[{var:x}]} negation form as is-false too', () => {
    expect(parseClause({ '!': [{ var: 'passed' }] })).toEqual({
      varId: 'passed',
      op: 'isFalse',
      a: '',
      b: '',
    });
  });

  it('does not mistake {not:[{isEmpty:[…]}]} for a bare-read negation (stays notEmpty)', () => {
    expect(parseClause({ not: [{ isEmpty: [{ var: 'tags' }] }] })).toEqual({
      varId: 'tags',
      op: 'notEmpty',
      a: '',
      b: '',
    });
  });

  it('a bare read inside an and-group parses (every clause, not just the whole guard)', () => {
    const p = parseGuard({ and: [{ var: 'passed' }, { '<': [{ var: 'score' }, 1000] }] })!;
    expect(p.clauses).toEqual([
      { varId: 'passed', op: 'isTrue', a: '', b: '' },
      { varId: 'score', op: '<', a: 1000, b: '' },
    ]);
  });
});

describe('conditionLogic — function/expression operand round-trip', () => {
  it('parses a {fn,args} operand into a clause instead of bailing to raw', () => {
    const guard: LogicNode = { '>=': [{ var: 'hp' }, { fn: 'min', args: [{ var: 'cap' }, 10] }] };
    const parsed = parseClause(guard);
    expect(parsed).not.toBeNull();
    expect(parsed).toEqual({
      varId: 'hp',
      op: '>=',
      a: { fn: 'min', args: [{ var: 'cap' }, 10] },
      b: '',
    });
  });

  it('emits the same AST back from the parsed clause (round-trip)', () => {
    const guard: LogicNode = { '>=': [{ var: 'hp' }, { fn: 'min', args: [{ var: 'cap' }, 10] }] };
    const p = parseGuard(guard)!;
    expect(p).not.toBeNull();
    expect(emitGuard(p.join, p.clauses)).toEqual(guard);
  });

  it('round-trips a function operand inside an and-group', () => {
    const guard: LogicNode = {
      and: [
        { '>': [{ var: 'score' }, 30] },
        { '==': [{ var: 'tier' }, { fn: 'round', args: [{ var: 'raw' }] }] },
      ],
    };
    const p = parseGuard(guard)!;
    expect(p.clauses).toHaveLength(2);
    expect(emitGuard(p.join, p.clauses)).toEqual(guard);
  });

  it('keeps simple literal operands working', () => {
    const guard: LogicNode = { '>=': [{ var: 'score' }, 30] };
    const p = parseGuard(guard)!;
    expect(p.clauses[0]).toEqual({ varId: 'score', op: '>=', a: 30, b: '' });
    expect(emitGuard(p.join, p.clauses)).toEqual(guard);
  });

  it('clauseToAst builds a comparison with an expression operand', () => {
    expect(clauseToAst({ varId: 'hp', op: '>', a: { '+': [{ var: 'base' }, 5] }, b: '' })).toEqual({
      '>': [{ var: 'hp' }, { '+': [{ var: 'base' }, 5] }],
    });
  });
});

describe('conditionLogic — nested AND/OR group round-trip', () => {
  const vars = [
    { id: 'score', label: 'Score', type: 'number' as const },
    { id: 'a', label: 'A', type: 'boolean' as const },
    { id: 'b', label: 'B', type: 'boolean' as const },
  ];

  it('round-trips an OR-inside-AND guard (nested group ↔ AST)', () => {
    const guard: LogicNode = {
      and: [
        { '>': [{ var: 'score' }, 10] },
        { or: [{ '==': [{ var: 'a' }, true] }, { '==': [{ var: 'b' }, true] }] },
      ],
    };
    const g = parseGroup(guard)!;
    expect(g).not.toBeNull();
    expect(g.kind).toBe('group');
    expect(g.join).toBe('all');
    // second child is a nested OR group, not a flat clause
    expect(g.children[1]).toMatchObject({ kind: 'group', join: 'any' });
    expect(emitGroup(g)).toEqual(guard);
  });

  it('round-trips an AND-inside-OR guard (the mirror case)', () => {
    const guard: LogicNode = {
      or: [
        { '==': [{ var: 'a' }, true] },
        { and: [{ '>': [{ var: 'score' }, 2] }, { '<': [{ var: 'score' }, 8] }] },
      ],
    };
    expect(emitGroup(parseGroup(guard)!)).toEqual(guard);
  });

  it('round-trips a 3-level-deep guard', () => {
    const guard: LogicNode = {
      and: [
        { '>': [{ var: 'score' }, 10] },
        {
          or: [
            { '==': [{ var: 'a' }, true] },
            { and: [{ '==': [{ var: 'b' }, true] }, { '<': [{ var: 'score' }, 99] }] },
          ],
        },
      ],
    };
    expect(emitGroup(parseGroup(guard)!)).toEqual(guard);
  });

  it('round-trips a function/expression operand nested inside a group', () => {
    const guard: LogicNode = {
      and: [
        { '>': [{ var: 'score' }, 30] },
        {
          or: [
            { '==': [{ var: 'score' }, { fn: 'round', args: [{ var: 'score' }] }] },
            { '<': [{ var: 'score' }, 5] },
          ],
        },
      ],
    };
    expect(emitGroup(parseGroup(guard)!)).toEqual(guard);
  });

  it('is emit-compatible with the flat builder for depth-1 guards', () => {
    // Same clauses, both paths → byte-identical AST, so flipping the flag never
    // rewrites a simple guard.
    for (const guard of [
      { '>=': [{ var: 'score' }, 30] } as LogicNode,
      { and: [{ '>': [{ var: 'score' }, 1] }, { '==': [{ var: 'a' }, true] }] } as LogicNode,
      { or: [{ '==': [{ var: 'a' }, true] }, { '==': [{ var: 'b' }, false] }] } as LogicNode,
    ]) {
      const flat = parseGuard(guard)!;
      const grp = parseGroup(guard)!;
      expect(emitGroup(grp)).toEqual(emitGuard(flat.join, flat.clauses));
      expect(emitGroup(grp)).toEqual(guard);
    }
  });

  it('wraps a bare clause into an ALL root group and unwraps it on emit', () => {
    const guard: LogicNode = { '>=': [{ var: 'score' }, 30] };
    const g = parseGroup(guard)!;
    expect(g).toMatchObject({ kind: 'group', join: 'all' });
    expect(g.children).toHaveLength(1);
    expect(g.children[0]).toMatchObject({ kind: 'clause' });
    expect(emitGroup(g)).toEqual(guard); // no and/or wrapper for a single child
  });

  it('empty guard ↔ empty ALL group ↔ undefined', () => {
    const g = parseGroup(undefined)!;
    expect(g).toEqual({ kind: 'group', join: 'all', children: [] });
    expect(emitGroup(g)).toBeUndefined();
  });

  it('bails to null when a branch is not representable (→ raw hatch)', () => {
    expect(parseGroup({ and: [{ '>': [{ var: 'score' }, 1] }, 42] })).toBeNull();
    expect(parseCondNode(42 as unknown as LogicNode)).toBeNull();
    expect(parseGroup({ '&&': [1, 2] } as unknown as LogicNode)).toBeNull();
  });

  it('empty subgroups collapse away on emit (no dangling and/or)', () => {
    const g = parseGroup({ and: [{ '>': [{ var: 'score' }, 1] }] })!;
    // an empty child group must not appear in the emitted AST
    g.children.push({ kind: 'group', join: 'any', children: [] });
    expect(emitGroup(g)).toEqual({ '>': [{ var: 'score' }, 1] });
  });

  it('builds fresh clause/group nodes for the first declared variable', () => {
    expect(newClauseNode(vars)).toEqual({
      kind: 'clause',
      clause: { varId: 'score', op: '>', a: 0, b: 0 },
    });
    const ng = newGroupNode(vars);
    expect(ng).toMatchObject({ kind: 'group', join: 'any' });
    expect(ng.children).toHaveLength(1);
  });
});

/*
 * Representability coverage matrix (near-term ConditionBuilder audit, 2026-07-05).
 * The visual builder is SHAPE-DRIVEN: `parseClause` matches a fixed table of
 * canonical AST shapes; anything else returns null and the guard opens in the
 * raw-JSON hatch. This block is the EXECUTABLE INVENTORY of that table — the
 * SUPPORTED shapes double as a regression guard, and the GAPS document which
 * engine-permitted shapes still eject (so if one is later given visual support,
 * its test flips and forces this inventory + the roadmap row to be updated).
 * Feeds the held owner design-call: close gaps piecemeal vs move to an
 * expression-driven builder. See the roadmap "NEAR-TERM … shape-driven" row.
 */
describe('ConditionBuilder representability — SUPPORTED shapes round-trip', () => {
  const rt = (guard: LogicNode) => {
    const p = parseGuard(guard);
    expect(p, `should parse: ${JSON.stringify(guard)}`).not.toBeNull();
    expect(emitGuard(p!.join, p!.clauses)).toEqual(guard);
  };
  it('bare boolean + negation', () => {
    expect(parseClause({ var: 'passed' })).not.toBeNull();
    expect(parseClause({ not: [{ var: 'passed' }] })).not.toBeNull();
    expect(parseClause({ '!': [{ var: 'passed' }] })).not.toBeNull();
  });
  it('scalar comparisons round-trip', () => {
    for (const op of ['==', '!=', '>', '>=', '<', '<='])
      rt({ [op]: [{ var: 'score' }, 5] } as LogicNode);
  });
  it('between / contains / isEmpty / notEmpty round-trip', () => {
    rt({ between: [{ var: 'score' }, 1, 10] });
    rt({ contains: [{ var: 'tags' }, 'x'] });
    rt({ isEmpty: [{ var: 'tags' }] });
    rt({ not: [{ isEmpty: [{ var: 'tags' }] }] });
  });
  it('count comparisons (>, >=, <, ==) round-trip', () => {
    for (const op of ['>', '>=', '<', '=='])
      rt({ [op]: [{ count: { var: 'tags' } }, 2] } as LogicNode);
  });
  it('an expression OPERAND (RHS) survives the round-trip', () => {
    rt({ '>=': [{ var: 'hp' }, { fn: 'min', args: [{ var: 'cap' }, 10] }] });
  });
  it('and/or groups round-trip (byte-identical for canonical clauses)', () => {
    rt({ and: [{ '==': [{ var: 'passed' }, true] }, { '<': [{ var: 'score' }, 1000] }] });
    rt({ or: [{ '==': [{ var: 'a' }, true] }, { '==': [{ var: 'b' }, false] }] });
  });
  it('a bare boolean inside a group round-trips SEMANTICALLY (re-emits as ==true)', () => {
    // the one non-byte-identical case: the bare read canonicalises on emit.
    const p = parseGuard({ and: [{ var: 'passed' }, { '<': [{ var: 'score' }, 1000] }] })!;
    expect(emitGuard(p.join, p.clauses)).toEqual({
      and: [{ '==': [{ var: 'passed' }, true] }, { '<': [{ var: 'score' }, 1000] }],
    });
  });
});

describe('ConditionBuilder representability — `in` / membership (CLOSED 2026-07-05)', () => {
  it('parses `{in:[{var}, [values]]}` into an is-any-of clause (was the top gap)', () => {
    expect(parseClause({ in: [{ var: 'severity' }, ['High', 'Critical']] })).toEqual({
      varId: 'severity',
      op: 'in',
      a: ['High', 'Critical'],
      b: '',
    });
  });
  it('round-trips the membership set (enum + string members)', () => {
    for (const g of [
      { in: [{ var: 'severity' }, ['High', 'Critical']] },
      { in: [{ var: 'status' }, ['open', 'pending']] },
    ] as LogicNode[]) {
      const p = parseGuard(g)!;
      expect(emitGuard(p.join, p.clauses)).toEqual(g);
    }
  });
  it('an empty membership set round-trips (mid-authoring, always-false)', () => {
    const p = parseGuard({ in: [{ var: 'severity' }, []] })!;
    expect(p.clauses[0]).toEqual({ varId: 'severity', op: 'in', a: [], b: '' });
    expect(emitGuard(p.join, p.clauses)).toEqual({ in: [{ var: 'severity' }, []] });
  });
  it('a membership clause inside an and-group round-trips', () => {
    const g: LogicNode = {
      and: [{ in: [{ var: 'severity' }, ['High']] }, { '<': [{ var: 'score' }, 5] }],
    };
    const p = parseGuard(g)!;
    expect(emitGuard(p.join, p.clauses)).toEqual(g);
  });
});

describe('ConditionBuilder representability — GAPS that currently eject to raw', () => {
  // Each asserts CURRENT behaviour (null → raw hatch). Ranked by author-impact.
  it('GAP: `length` LHS (only `count` is recognised, though the engine aliases them)', () => {
    expect(parseClause({ '>': [{ length: [{ var: 'tags' }] }, 2] })).toBeNull();
  });
  it('GAP: count with `<=` / `!=` (only >, >=, <, == are mapped)', () => {
    expect(parseClause({ '<=': [{ count: { var: 'tags' } }, 2] })).toBeNull();
    expect(parseClause({ '!=': [{ count: { var: 'tags' } }, 2] })).toBeNull();
  });
  it('GAP: an EXPRESSION on the LHS (e.g. `score + 5 > 10`, `round(ratio) >= 1`)', () => {
    expect(parseClause({ '>': [{ '+': [{ var: 'score' }, 5] }, 10] })).toBeNull();
  });
  it('GAP: a negated COMPARISON — `not (score > 5)` (bare-var negation IS supported)', () => {
    expect(parseClause({ not: [{ '>': [{ var: 'score' }, 5] }] })).toBeNull();
  });
});
