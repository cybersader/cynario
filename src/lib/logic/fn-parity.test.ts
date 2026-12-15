/**
 * Parity + hostile-input tests for the ONE audited function core.
 *
 * The allow-listed function set is declared in three tables (ALLOWED_FNS in
 * types.ts, ALLOWED_FN_IMPLS in evaluate.ts, FN_SIGNATURES in formula.ts) and
 * aliased by the templating filter layer (FILTER_CORE_TARGETS in
 * templating/render.ts). This file is the drift alarm: the tables must stay
 * identical, every filter alias must target a real core impl, and hostile
 * filter input must fail closed (never crash) on BOTH render engines.
 */
import { describe, it, expect } from 'vitest';
import { ALLOWED_FNS } from './types';
import { ALLOWED_FN_IMPLS } from './evaluate';
import { FN_SIGNATURES } from './formula';
import {
  FILTERS,
  FILTER_CORE_TARGETS,
  applyFilter,
  applyTemplate,
  renderContent,
} from '../templating/render';
import { renderMarkup } from '../markup/parser';
import type { EvalContext } from './types';

const ctx = (vars: Record<string, unknown>): EvalContext => ({ vars });

describe('function allow-list parity (three tables + filter aliases)', () => {
  const fns = [...ALLOWED_FNS].sort();

  it('ALLOWED_FNS ≡ ALLOWED_FN_IMPLS keys', () => {
    expect([...ALLOWED_FN_IMPLS.keys()].sort()).toEqual(fns);
  });
  it('ALLOWED_FNS ≡ FN_SIGNATURES names', () => {
    expect(FN_SIGNATURES.map((s) => s.name).sort()).toEqual(fns);
  });
  it('every filter alias targets an audited core impl', () => {
    for (const [alias, target] of Object.entries(FILTER_CORE_TARGETS)) {
      expect(ALLOWED_FN_IMPLS.has(target), `${alias} → ${target}`).toBe(true);
      expect(FILTERS.has(alias)).toBe(true);
    }
  });
  it('core-backed filters produce the core impl result, not a reimplementation', () => {
    for (const [alias, target] of Object.entries(FILTER_CORE_TARGETS)) {
      const impl = ALLOWED_FN_IMPLS.get(target)!;
      expect(applyFilter(alias, 3.14159, '2')).toEqual(impl([3.14159, '2']));
      expect(applyFilter(alias, 'Mixed Case')).toEqual(impl(['Mixed Case']));
    }
  });
});

describe('filter round follows the audited core semantics (clamped scaling, not toFixed)', () => {
  it('clamps hostile places instead of throwing (old toFixed path crashed)', () => {
    // toFixed(200) / toFixed(1e9) threw RangeError; the core caps places at 100.
    expect(applyFilter('round', 1.5, '200')).toBe(1.5);
    expect(applyFilter('round', 1.5, '1000000000')).toBe(1.5);
    expect(applyFilter('round', 2.7, '-5')).toBe(3); // negative places → plain round
  });
  it('pins the (tiny) user-visible delta from the old toFixed behavior', () => {
    // Old filter: Number((-0.5).toFixed(0)) === -1 (round half away from zero).
    // Audited core: Math.round(-0.5) === -0 → renders as "0". Core semantics win.
    expect(Object.is(applyFilter('round', -0.5), -0)).toBe(true);
    expect(applyTemplate('{{ x | round }}', ctx({ x: -0.5 }))).toBe('0');
  });
});

describe('hostile filter input on BOTH render engines (fail-closed, never crash)', () => {
  const hostile: [string, Record<string, unknown>, string][] = [
    ['{{ x | round:200 }}', { x: 1.5 }, '1.5'],
    ['{{ x | round:1000000000 }}', { x: 1.5 }, '1.5'],
    ['{{ x | nosuchfilter }}', { x: 'kept' }, 'kept'], // unknown → unfiltered value
    ['{{ x | constructor }}', { x: 'kept' }, 'kept'], // proto-named → unfiltered value
    ['{{ x | toString }}', { x: 'kept' }, 'kept'], // proto-named, not an aliased filter
  ];

  it('legacy engine (renderContent) renders the safe value', () => {
    for (const [tpl, vars, expected] of hostile) {
      let html = '';
      expect(() => (html = renderContent(tpl, ctx(vars)))).not.toThrow();
      expect(html).toContain(expected);
    }
  });
  it('remark engine (renderMarkup) renders the safe value', () => {
    for (const [tpl, vars, expected] of hostile) {
      let html = '';
      expect(() => (html = renderMarkup('remark', tpl, ctx(vars)))).not.toThrow();
      expect(html).toContain(expected);
    }
  });
  it('a throwing filter can never crash the player (future-divergence guard)', () => {
    FILTERS.set('__test_throws', () => {
      throw new Error('boom');
    });
    try {
      expect(applyTemplate('{{ x | __test_throws }}', ctx({ x: 'kept' }))).toBe('kept');
    } finally {
      FILTERS.delete('__test_throws');
    }
  });
});
