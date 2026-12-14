import { describe, it, expect } from 'vitest';
import {
  evaluate,
  evaluateCondition,
  safeEvaluate,
  applyActions,
  validateAst,
  truthy,
} from './evaluate';
import { type Action, type EvalContext, type LogicNode, LogicError, MAX_DEPTH } from './types';

const ctx = (vars: Record<string, unknown>): EvalContext => ({ vars });

describe('evaluate — primitives & vars', () => {
  it('returns primitives', () => {
    expect(evaluate(5, ctx({}))).toBe(5);
    expect(evaluate('hi', ctx({}))).toBe('hi');
    expect(evaluate(true, ctx({}))).toBe(true);
  });
  it('resolves vars, dot-paths, and defaults', () => {
    expect(evaluate({ var: 'score' }, ctx({ score: 30 }))).toBe(30);
    expect(evaluate({ var: '_visits.soc' }, ctx({ _visits: { soc: 2 } }))).toBe(2);
    expect(evaluate({ var: ['missing', 0] }, ctx({}))).toBe(0);
    expect(evaluate({ var: 'missing' }, ctx({}))).toBeUndefined();
  });
});

describe('evaluate — operators', () => {
  it('comparisons', () => {
    expect(evaluate({ '>=': [{ var: 'score' }, 50] }, ctx({ score: 80 }))).toBe(true);
    expect(evaluate({ '<': [{ var: 'n' }, 3] }, ctx({ n: 3 }))).toBe(false);
    expect(evaluate({ '==': [{ var: 'g' }, 'A'] }, ctx({ g: 'A' }))).toBe(true);
  });
  it('and / or / not', () => {
    expect(evaluate({ and: [true, { '>': [2, 1] }] }, ctx({}))).toBe(true);
    expect(evaluate({ or: [false, false] }, ctx({}))).toBe(false);
    expect(evaluate({ '!': [{ var: 'flag' }] }, ctx({ flag: false }))).toBe(true);
  });
  it('in / contains / isEmpty / between', () => {
    expect(evaluate({ in: ['key', { var: 'inv' }] }, ctx({ inv: ['key', 'card'] }))).toBe(true);
    expect(evaluate({ contains: [{ var: 's' }, 'ell'] }, ctx({ s: 'hello' }))).toBe(true);
    expect(evaluate({ isEmpty: [{ var: 'inv' }] }, ctx({ inv: [] }))).toBe(true);
    expect(evaluate({ between: [5, 1, 10] }, ctx({}))).toBe(true);
  });
  it('count / length — list, string, empty, missing → 0', () => {
    expect(evaluate({ count: [{ var: 'picked' }] }, ctx({ picked: ['a', 'b', 'c'] }))).toBe(3);
    expect(evaluate({ length: [{ var: 'picked' }] }, ctx({ picked: ['a', 'b'] }))).toBe(2);
    expect(evaluate({ count: [{ var: 's' }] }, ctx({ s: 'hello' }))).toBe(5);
    expect(evaluate({ count: [{ var: 'picked' }] }, ctx({ picked: [] }))).toBe(0);
    expect(evaluate({ count: [{ var: 'missing' }] }, ctx({}))).toBe(0); // not a list/string
    // the load-bearing case: "pick between 2 and 4"
    expect(
      evaluateCondition(
        { between: [{ count: [{ var: 'picked' }] }, 2, 4] },
        ctx({ picked: ['a', 'b', 'c'] })
      )
    ).toBe(true);
    expect(
      evaluateCondition({ between: [{ count: [{ var: 'picked' }] }, 2, 4] }, ctx({ picked: ['a'] }))
    ).toBe(false);
  });
  it('if / elif / else', () => {
    const grade: LogicNode = {
      if: [{ '>=': [{ var: 'score' }, 90] }, 'A', { '>=': [{ var: 'score' }, 75] }, 'B', 'C'],
    };
    expect(evaluate(grade, ctx({ score: 95 }))).toBe('A');
    expect(evaluate(grade, ctx({ score: 80 }))).toBe('B');
    expect(evaluate(grade, ctx({ score: 10 }))).toBe('C');
  });
  it('arithmetic incl. divide-by-zero → 0 (no NaN/Infinity)', () => {
    expect(evaluate({ '+': [{ var: 'score' }, 10] }, ctx({ score: 5 }))).toBe(15);
    expect(evaluate({ '/': [10, 0] }, ctx({}))).toBe(0);
    expect(evaluate({ '%': [10, 0] }, ctx({}))).toBe(0);
    expect(evaluate({ min: [3, 1, 2] }, ctx({}))).toBe(1);
  });
});

describe('truthy rule', () => {
  it('false for false/null/undefined/0/""/[]', () => {
    for (const v of [false, null, undefined, 0, '', []]) expect(truthy(v)).toBe(false);
  });
  it('true otherwise', () => {
    for (const v of [true, 1, 'x', [0], {}]) expect(truthy(v)).toBe(true);
  });
});

describe('applyActions — pure mutations', () => {
  it('set / inc / dec / toggle / flags', () => {
    let v = applyActions([{ type: 'set', var: 'score', value: 0 }], ctx({}));
    v = applyActions([{ type: 'inc', var: 'score', value: 10 }], ctx(v));
    expect(v.score).toBe(10);
    v = applyActions([{ type: 'dec', var: 'score' }], ctx(v));
    expect(v.score).toBe(9);
    v = applyActions([{ type: 'toggle', var: 'alarm' }], ctx(v));
    expect(v.alarm).toBe(true);
    v = applyActions([{ type: 'clearFlag', var: 'alarm' }], ctx(v));
    expect(v.alarm).toBe(false);
  });
  it('add / remove / clamp', () => {
    let v = applyActions([{ type: 'add', var: 'inv', value: 'key' }], ctx({}));
    expect(v.inv).toEqual(['key']);
    v = applyActions([{ type: 'remove', var: 'inv', value: 'key' }], ctx(v));
    expect(v.inv).toEqual([]);
    v = applyActions([{ type: 'clamp', var: 's', min: 0, max: 100 }], ctx({ s: 150 }));
    expect(v.s).toBe(100);
  });
  it('does not mutate the input vars (immutability)', () => {
    const orig = { score: 1 };
    applyActions([{ type: 'inc', var: 'score' }], ctx(orig));
    expect(orig.score).toBe(1);
  });
  it('capture writes the recorded eventValue into the named var', () => {
    const v = applyActions([{ type: 'capture', var: 'answer', from: 'eventValue' }], {
      vars: {},
      eventValue: 42,
    });
    expect(v.answer).toBe(42);
  });
  it('capture with no recorded payload leaves the var untouched', () => {
    const v = applyActions([{ type: 'capture', var: 'answer', from: 'eventValue' }], {
      vars: { answer: 'prior' },
    });
    expect(v.answer).toBe('prior');
  });
  it('rejects writes to reserved `_`-prefixed (read-only implicit) keys', () => {
    const v = applyActions(
      [
        { type: 'set', var: '_visits', value: { hacked: 1 } } as never,
        { type: 'capture', var: '_path', from: 'eventValue' } as never,
        { type: 'set', var: 'ok', value: 1 },
      ],
      { vars: {}, eventValue: ['x'] }
    );
    expect(Object.prototype.hasOwnProperty.call(v, '_visits')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(v, '_path')).toBe(false);
    expect(v.ok).toBe(1); // a normal write still lands
  });
});

describe('applyActions — record-once roll key uniqueness (P3 RNG stream position)', () => {
  // Drive the record-once hooks exactly like the play-log layer: an rng that
  // COUNTS its draws, plus an onRecord that stamps into a per-step map keyed by
  // the effect's record key (`id ?? var`). The invariant that keeps replay
  // bit-for-bit: surviving `roll` records == rng draws consumed (playLog's
  // `countRolls` positions the stream by counting surviving roll records).
  function runRolls(actions: Action[]) {
    let draws = 0;
    const rng = () => {
      draws++;
      return 0; // deterministic: floor(0 * range) = 0 → draws the low bound
    };
    const records: Record<string, { kind: string; value: unknown }> = {};
    const onRecord = (id: string, value: unknown, kind: 'capture' | 'roll' | 'timer') => {
      records[id] = { kind, value };
    };
    applyActions(actions, { vars: {}, rng, onRecord });
    const rollRecords = Object.values(records).filter((r) => r.kind === 'roll').length;
    return { draws, rollRecords };
  }

  it('two same-var rolls with NO id collide — one surviving record but two draws (stream desync)', () => {
    // Pre-fix hazard: both key on `var:'x'`; the second overwrites the first in
    // the shared step map, yet the rng advanced twice. countRolls would then
    // report 1 and shift the seeded stream for every later transition. This is
    // exactly the shape the gate now refuses.
    const { draws, rollRecords } = runRolls([
      { type: 'roll', var: 'x', min: 1, max: 6 },
      { type: 'roll', var: 'x', min: 1, max: 6 },
    ]);
    expect(draws).toBe(2);
    expect(rollRecords).toBe(1); // collision — record count < draw count
  });

  it('two rolls with DISTINCT ids record independently — records == draws (stream stays aligned)', () => {
    const { draws, rollRecords } = runRolls([
      { type: 'roll', var: 'x', min: 1, max: 6, id: 'rec-a' },
      { type: 'roll', var: 'x', min: 1, max: 6, id: 'rec-b' },
    ]);
    expect(draws).toBe(2);
    expect(rollRecords).toBe(2); // fixed — record count matches draw count
  });
});

describe('SECURITY — hostile inputs', () => {
  it('rejects operators not on the allow-list', () => {
    expect(() => evaluate({ eval: ['x'] } as LogicNode, ctx({}))).toThrow(LogicError);
    expect(evaluateCondition({ map: [[1, 2], { var: 'x' }] } as LogicNode, ctx({}))).toBe(false);
    expect(validateAst({ map: [] } as LogicNode).ok).toBe(false);
  });
  it('no prototype-pollution via var resolution', () => {
    expect(evaluate({ var: '__proto__.polluted' } as LogicNode, ctx({}))).toBeUndefined();
    expect(evaluate({ var: 'constructor' } as LogicNode, ctx({}))).toBeUndefined();
  });
  it('actions cannot write forbidden keys', () => {
    const v = applyActions([{ type: 'set', var: '__proto__', value: 1 }], ctx({}));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(v, '__proto__')).toBe(false);
  });
  it('does not crash on a non-string / missing / null-entry var (P4 belt-and-suspenders)', () => {
    // The gate rejects these, but applyActions also runs on resume/replay of a
    // drifted log — `a.var.startsWith` would throw a TypeError that escapes
    // through startSession/rebuildStateFromLog and white-screens the player.
    let v!: Record<string, unknown>;
    expect(() => {
      v = applyActions(
        [
          { type: 'inc', var: { evil: true } } as never, // non-string var (the P4 crash vector)
          { type: 'set', var: '', value: 9 } as never, // empty var
          { type: 'set' } as never, // missing var entirely
          null as never, // hostile null entry
          { type: 'set', var: 'ok', value: 1 }, // a good write still lands
        ],
        ctx({})
      );
    }).not.toThrow();
    expect(v.ok).toBe(1);
    // no key was ever fabricated from a coerced object/empty var
    expect(Object.prototype.hasOwnProperty.call(v, '[object Object]')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(v, '')).toBe(false);
  });
  it('depth cap stops deep nesting', () => {
    let deep: LogicNode = 1;
    for (let i = 0; i < MAX_DEPTH + 5; i++) deep = { '+': [deep, 1] };
    expect(() => evaluate(deep, ctx({}))).toThrow(LogicError);
    expect(safeEvaluate(deep, ctx({}), 'safe')).toBe('safe');
    expect(validateAst(deep).ok).toBe(false);
  });
  it('validateAst passes a clean AST', () => {
    expect(
      validateAst({ and: [{ '>=': [{ var: 'score' }, 50] }, { '!': [{ var: 'flag' }] }] }).ok
    ).toBe(true);
  });
});

describe('authoring examples (gamification doc)', () => {
  it('attempts counter caps retries (cycle-safe)', () => {
    const gate: LogicNode = { '<': [{ var: 'tries' }, 3] };
    expect(evaluateCondition(gate, ctx({ tries: 2 }))).toBe(true);
    expect(evaluateCondition(gate, ctx({ tries: 3 }))).toBe(false);
  });
  it('inventory flag shows a choice', () => {
    const vis: LogicNode = {
      and: [{ in: ['siem', { var: 'inv' }] }, { '==': [{ var: 'isolated' }, true] }],
    };
    expect(evaluateCondition(vis, ctx({ inv: ['siem'], isolated: true }))).toBe(true);
    expect(evaluateCondition(vis, ctx({ inv: [], isolated: true }))).toBe(false);
  });
});
