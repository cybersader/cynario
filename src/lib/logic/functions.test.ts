import { describe, it, expect } from 'vitest';
import { evaluate, evaluateCondition, safeEvaluate, applyActions, validateAst } from './evaluate';
import { type EvalContext, type LogicNode, LogicError } from './types';

const ctx = (vars: Record<string, unknown>): EvalContext => ({ vars });
const fn = (name: string, ...args: LogicNode[]): LogicNode =>
  ({ fn: name, args } as unknown as LogicNode);

describe('fn dispatch — numeric functions', () => {
  it('round — happy, places, negative, no optional arg', () => {
    expect(evaluate(fn('round', 3.4), ctx({}))).toBe(3);
    expect(evaluate(fn('round', 3.5), ctx({}))).toBe(4);
    expect(evaluate(fn('round', 3.14159, 2), ctx({}))).toBe(3.14);
    expect(evaluate(fn('round', -2.5), ctx({}))).toBe(-2); // Math.round half-up
    expect(evaluate(fn('round'), ctx({}))).toBe(0); // missing arg → num(undefined)=0
  });
  it('floor / ceil / abs', () => {
    expect(evaluate(fn('floor', 3.9), ctx({}))).toBe(3);
    expect(evaluate(fn('ceil', 3.1), ctx({}))).toBe(4);
    expect(evaluate(fn('abs', -7), ctx({}))).toBe(7);
    expect(evaluate(fn('abs', 0), ctx({}))).toBe(0);
  });
  it('min / max — variadic, single, empty → 0', () => {
    expect(evaluate(fn('min', 3, 1, 2), ctx({}))).toBe(1);
    expect(evaluate(fn('max', 3, 1, 2), ctx({}))).toBe(3);
    expect(evaluate(fn('min', 5), ctx({}))).toBe(5);
    expect(evaluate(fn('min'), ctx({}))).toBe(0); // empty args → 0, not Infinity
    expect(evaluate(fn('max'), ctx({}))).toBe(0);
  });
  it('toNumber — happy + type-confusion fails closed to 0', () => {
    expect(evaluate(fn('toNumber', '42'), ctx({}))).toBe(42);
    expect(evaluate(fn('toNumber', '3.5'), ctx({}))).toBe(3.5);
    expect(evaluate(fn('toNumber', 'abc'), ctx({}))).toBe(0); // NaN-safe
    expect(evaluate(fn('toNumber', true), ctx({}))).toBe(1);
  });
});

describe('fn dispatch — string functions', () => {
  it('upper / lower / trim', () => {
    expect(evaluate(fn('upper', 'hi'), ctx({}))).toBe('HI');
    expect(evaluate(fn('lower', 'HI'), ctx({}))).toBe('hi');
    expect(evaluate(fn('trim', '  x  '), ctx({}))).toBe('x');
    expect(evaluate(fn('trim', ''), ctx({}))).toBe(''); // empty edge
  });
  it('upper coerces non-strings safely (no [object Object])', () => {
    expect(evaluate(fn('upper', 42), ctx({}))).toBe('42');
    expect(evaluate(fn('lower', null), ctx({}))).toBe('');
    expect(evaluate(fn('upper', true), ctx({}))).toBe('TRUE');
    // object value arrives via a var (object literals as args are op nodes);
    // coerces through OUR safe JSON path, never Object.prototype.toString.
    expect(evaluate(fn('upper', { var: 'obj' }), ctx({ obj: { a: 1 } }))).toBe('{"A":1}');
    expect(evaluate(fn('upper', [1, 2] as unknown as LogicNode), ctx({}))).toBe('[1,2]');
  });
  it('toString — happy + edge', () => {
    expect(evaluate(fn('toString', 42), ctx({}))).toBe('42');
    expect(evaluate(fn('toString', true), ctx({}))).toBe('true');
    expect(evaluate(fn('toString'), ctx({}))).toBe(''); // missing → ''
  });
  it('length — array, string, empty, wrong type → 0', () => {
    expect(evaluate(fn('length', [1, 2, 3] as unknown as LogicNode), ctx({}))).toBe(3);
    expect(evaluate(fn('length', 'hello'), ctx({}))).toBe(5);
    expect(evaluate(fn('length', '' as LogicNode), ctx({}))).toBe(0);
    expect(evaluate(fn('length', 42), ctx({}))).toBe(0); // type confusion → 0
    expect(evaluate(fn('length'), ctx({}))).toBe(0); // missing → 0
  });
  it('join — happy, custom sep, wrong type → "", empty', () => {
    expect(evaluate(fn('join', ['a', 'b', 'c'] as unknown as LogicNode), ctx({}))).toBe('a,b,c');
    expect(evaluate(fn('join', [1, 2] as unknown as LogicNode, '-'), ctx({}))).toBe('1-2');
    expect(evaluate(fn('join', [] as unknown as LogicNode), ctx({}))).toBe('');
    expect(evaluate(fn('join', 'x'), ctx({}))).toBe(''); // non-array → '' (fail closed)
    expect(evaluate(fn('join'), ctx({}))).toBe('');
  });
});

describe('fn dispatch — composition & vars', () => {
  it('args evaluate recursively (nested ops + vars)', () => {
    expect(evaluate(fn('round', { '/': [{ var: 'a' }, 3] }, 2), ctx({ a: 10 }))).toBe(3.33);
    expect(evaluate(fn('upper', { var: 'name' }), ctx({ name: 'soc' }))).toBe('SOC');
    expect(
      evaluate(fn('length', { var: 'picked' }), ctx({ picked: ['a', 'b', 'c', 'd'] }))
    ).toBe(4);
  });
  it('nested fn-in-fn', () => {
    expect(evaluate(fn('upper', fn('trim', '  hi  ')), ctx({}))).toBe('HI');
    expect(evaluate(fn('abs', fn('min', -5, -1)), ctx({}))).toBe(5);
  });
  it('validateAst accepts a clean fn AST', () => {
    expect(validateAst(fn('round', { var: 'x' }, 2)).ok).toBe(true);
    expect(validateAst(fn('upper', fn('trim', 'x'))).ok).toBe(true);
  });
});

describe('fn dispatch — HOSTILE inputs fail closed (never a JS built-in, never uncaught)', () => {
  it('unknown fn name throws LogicError', () => {
    expect(() => evaluate(fn('eval', 'x'), ctx({}))).toThrow(LogicError);
    expect(() => evaluate(fn('nope'), ctx({}))).toThrow(LogicError);
    expect(validateAst(fn('eval', 'x')).ok).toBe(false);
  });
  it('proto/built-in-named fn cannot reach a JS built-in (fails closed)', () => {
    // None of these are shipped functions; the allow-list Map returns undefined
    // for each (Maps have no prototype-key collision), so each fails closed.
    for (const attack of ['__proto__', 'constructor', 'valueOf', 'hasOwnProperty', 'prototype']) {
      expect(() => evaluate(fn(attack, 'x'), ctx({}))).toThrow(LogicError);
      expect(validateAst(fn(attack, 'x')).ok).toBe(false);
    }
  });
  it('shipped `toString` uses OUR safe impl, not Object.prototype.toString', () => {
    // toString IS a legitimate function; calling it must not reach the built-in
    // (which would yield "[object Object]") — it routes through our safe coercion.
    expect(evaluate(fn('toString', { var: 'o' }), ctx({ o: { a: 1 } }))).toBe('{"a":1}');
    expect(evaluate(fn('toString', 7), ctx({}))).toBe('7');
  });
  it('non-string fn name throws LogicError', () => {
    expect(() => evaluate({ fn: 1, args: [] } as unknown as LogicNode, ctx({}))).toThrow(LogicError);
    expect(() => evaluate({ fn: null, args: [] } as unknown as LogicNode, ctx({}))).toThrow(
      LogicError
    );
    expect(validateAst({ fn: 1, args: [] } as unknown as LogicNode).ok).toBe(false);
  });
  it('safeEvaluate / evaluateCondition swallow hostile fn nodes (never throw uncaught)', () => {
    expect(safeEvaluate(fn('eval', 'x'), ctx({}), 'safe')).toBe('safe');
    expect(evaluateCondition(fn('constructor'), ctx({}))).toBe(false);
  });
  it('prototype-pollution attempt through args does not pollute', () => {
    // arg is a var node trying to read a forbidden key — resolves to undefined,
    // str-coerced safely; Object.prototype stays clean.
    evaluate(fn('upper', { var: '__proto__.polluted' }), ctx({}));
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('NaN / Infinity never propagate out of numeric fns', () => {
    expect(evaluate(fn('round', { '/': [1, 0] }), ctx({}))).toBe(0); // div-by-zero→0
    expect(evaluate(fn('abs', 'oops'), ctx({}))).toBe(0);
    expect(evaluate(fn('round', 5, 1e9), ctx({}))).toBe(5); // places cap → finite
    expect(Number.isFinite(evaluate(fn('max', 'a', 'b') as never, ctx({})) as number)).toBe(true);
  });
  it('deep nesting is depth-capped (no stack blow / no uncaught)', () => {
    let deep: LogicNode = 1;
    for (let i = 0; i < 200; i++) deep = fn('abs', deep);
    expect(() => evaluate(deep, ctx({}))).toThrow(LogicError);
    expect(safeEvaluate(deep, ctx({}), 'safe')).toBe('safe');
    expect(validateAst(deep).ok).toBe(false);
  });
});

describe('effect-verb hardening — type-aware + fail-closed (no throw, no corruption)', () => {
  it('add to a list appends; add to a missing var seeds a list', () => {
    expect(applyActions([{ type: 'add', var: 'inv', value: 'key' }], ctx({})).inv).toEqual(['key']);
    expect(
      applyActions([{ type: 'add', var: 'inv', value: 'b' }], ctx({ inv: ['a'] })).inv
    ).toEqual(['a', 'b']);
  });
  it('add to a NON-list is a no-op (var untouched, not corrupted to a list)', () => {
    expect(applyActions([{ type: 'add', var: 'score', value: 'x' }], ctx({ score: 5 })).score).toBe(
      5
    );
    expect(applyActions([{ type: 'add', var: 's', value: 'x' }], ctx({ s: 'hi' })).s).toBe('hi');
  });
  it('remove from a list filters; remove from a NON-list is a no-op', () => {
    expect(
      applyActions([{ type: 'remove', var: 'inv', value: 'a' }], ctx({ inv: ['a', 'b'] })).inv
    ).toEqual(['b']);
    expect(
      applyActions([{ type: 'remove', var: 'score', value: 'a' }], ctx({ score: 5 })).score
    ).toBe(5);
  });
  it('clamp a number clamps; clamp a NON-number is a no-op', () => {
    expect(
      applyActions([{ type: 'clamp', var: 's', min: 0, max: 100 }], ctx({ s: 150 })).s
    ).toBe(100);
    expect(
      applyActions([{ type: 'clamp', var: 's', min: 0, max: 100 }], ctx({ s: 'abc' })).s
    ).toBe('abc'); // not coerced to 0
    expect(
      applyActions([{ type: 'clamp', var: 'lst', min: 0, max: 10 }], ctx({ lst: [1, 2, 3] })).lst
    ).toEqual([1, 2, 3]);
  });
});
