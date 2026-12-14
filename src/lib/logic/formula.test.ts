import { describe, it, expect } from 'vitest';
import {
  parseFormula,
  emitFormula,
  tryParseFormula,
  FormulaError,
} from './formula';
import { validateAst } from './evaluate';
import type { LogicNode } from './types';

describe('parseFormula — happy path (allow-list mapping)', () => {
  it('maps a comparison to {op:[l,r]}', () => {
    expect(parseFormula('score >= 30')).toEqual({ '>=': [{ var: 'score' }, 30] });
  });
  it('maps === / !== to our == / !=', () => {
    expect(parseFormula('a === 1')).toEqual({ '==': [{ var: 'a' }, 1] });
    expect(parseFormula('a !== 1')).toEqual({ '!=': [{ var: 'a' }, 1] });
  });
  it('maps && / || to and / or', () => {
    expect(parseFormula('a && b')).toEqual({ and: [{ var: 'a' }, { var: 'b' }] });
    expect(parseFormula('a || b')).toEqual({ or: [{ var: 'a' }, { var: 'b' }] });
  });
  it('maps unary - and !', () => {
    expect(parseFormula('-x')).toEqual({ '-': [{ var: 'x' }] });
    expect(parseFormula('!flag')).toEqual({ '!': [{ var: 'flag' }] });
  });
  it('maps an allow-listed function call to {fn,args}', () => {
    expect(parseFormula('min(score, 10)')).toEqual({
      fn: 'min',
      args: [{ var: 'score' }, 10],
    });
  });
  it('maps a non-computed member chain to a dotted var', () => {
    expect(parseFormula('a.b.c')).toEqual({ var: 'a.b.c' });
  });
  it('maps literals (string/number/bool/null)', () => {
    expect(parseFormula('"hi"')).toEqual('hi');
    expect(parseFormula('42')).toEqual(42);
    expect(parseFormula('true')).toEqual(true);
    expect(parseFormula('null')).toEqual(null);
  });
  it('maps an array literal element-wise', () => {
    expect(parseFormula('[1, 2, 3]')).toEqual([1, 2, 3]);
  });
  it('maps a ternary to {if:[...]}', () => {
    expect(parseFormula('a > 1 ? 10 : 0')).toEqual({
      if: [{ '>': [{ var: 'a' }, 1] }, 10, 0],
    });
  });
  it('nests arithmetic with precedence', () => {
    expect(parseFormula('score + 5 * 2')).toEqual({
      '+': [{ var: 'score' }, { '*': [5, 2] }],
    });
  });
  it('always returns an AST that passes validateAst', () => {
    const ast = parseFormula('max(round(hp / 2), 1)');
    expect(validateAst(ast).ok).toBe(true);
  });
});

describe('parseFormula — hostile / disallowed (fail closed)', () => {
  const hostile: [string, string][] = [
    ['computed member access', 'a[b]'],
    ['unknown function', 'evil(1)'],
    ['bitwise or', 'a | b'],
    ['exponent', '2 ** 8'],
    ['nullish coalescing', 'a ?? b'],
    ['left shift', 'a << 2'],
    ['prototype identifier', '__proto__'],
    ['constructor identifier', 'constructor'],
    ['prototype member', 'a.constructor'],
    ['proto member', 'a.__proto__'],
    ['assignment', 'a = 5'],
    ['sequence', 'a, b'],
    ['this', 'this'],
    ['unary plus', '+x'],
    ['bitwise not', '~x'],
    ['unbalanced parens', 'min(a, b'],
    ['stray open paren', '('],
    ['empty', '   '],
  ];
  for (const [label, src] of hostile) {
    it(`rejects ${label}: ${src}`, () => {
      expect(() => parseFormula(src)).toThrow(FormulaError);
    });
  }

  it('rejects an AST deeper than the depth cap', () => {
    // 70 nested calls exceeds MAX_DEPTH (64) → validateAst rejects → FormulaError.
    const deep = 'min('.repeat(70) + '1' + ')'.repeat(70);
    expect(() => parseFormula(deep)).toThrow(FormulaError);
  });

  it('a computed-member attack never produces a usable AST', () => {
    const r = tryParseFormula('obj[key].x');
    expect(r.ast).toBeUndefined();
    expect(r.error).toBeTruthy();
  });
});

describe('parseFormula <-> emitFormula round-trip', () => {
  const texts = [
    'score >= 30',
    'a && b',
    'a || b',
    'min(score, 10)',
    'max(round(hp / 2), 1)',
    'a.b.c',
    '"hi"',
    '42',
    'true',
    'null',
    '-x',
    '!flag',
    '[1, 2, 3]',
    'a > 1 ? 10 : 0',
    'score + 5 * 2',
  ];
  for (const text of texts) {
    it(`text -> ast -> text is stable: ${text}`, () => {
      const ast = parseFormula(text);
      const back = emitFormula(ast);
      // Re-parsing the emitted text yields the identical AST.
      expect(parseFormula(back)).toEqual(ast);
    });
  }

  it('ast -> text -> ast is identity for parser-produced ASTs', () => {
    const asts: LogicNode[] = [
      { '>=': [{ var: 'score' }, 30] },
      { fn: 'min', args: [{ var: 'a' }, 10] },
      { and: [{ var: 'a' }, { var: 'b' }] },
      { if: [{ '>': [{ var: 'a' }, 1] }, 10, 0] },
    ];
    for (const ast of asts) {
      expect(parseFormula(emitFormula(ast))).toEqual(ast);
    }
  });

  it('emits a function operand readably (ConditionBuilder operand round-trip)', () => {
    const operand: LogicNode = { fn: 'min', args: [{ var: 'hp' }, 5] };
    const text = emitFormula(operand);
    expect(text).toBe('min(hp, 5)');
    expect(parseFormula(text)).toEqual(operand);
  });
});
