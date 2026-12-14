/**
 * Markdoc VALUE FILTERS in interpolation position (consolidation flip blocker #4).
 *
 * Legacy/remark filter with a PIPE (`{{ score | round }}`). Markdoc's value
 * grammar has no pipe — it has CALLS — so the same seven filters are reached as
 * `{% round($score) %}`. This file pins three things:
 *
 *   1. THE LIVE BUG. Before this, a Function in interpolation position fell
 *      through `renderText` to `String(content)` and the reader saw the literal
 *      text `[object Object]` — engine internals on the page.
 *   2. NO DRIFT. Markdoc dispatches into the SAME `FILTERS` table + `applyFilter`
 *      policy legacy uses (src/lib/templating/render.ts), so a filter cannot mean
 *      two different things on two engines. The parity rows compare the two
 *      engines' output directly rather than restating expected strings.
 *   3. FAIL CLOSED, VISIBLY. The filter allow-list is CLOSED and SEPARATE from
 *      the condition table (`FN_TO_OP`); anything outside it — unknown name,
 *      nested call, `$var` in the argument slot, wrong arity — renders as the
 *      literal source the author typed (the owner's 2026-08-06 visible-skip
 *      policy), never silently and never as internals.
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup } from './parser';
import { applyTemplate } from '@/lib/templating/render';
import { FILTER_NAMES } from '@/components/scene-editor/airy/markupCapabilities';
import type { EvalContext } from '@/lib/logic/types';

const ctx = (vars: Record<string, unknown>) => ({ vars }) as EvalContext;
const md = (src: string, vars: Record<string, unknown> = {}) =>
  renderMarkup('markdoc', src, ctx(vars));

/** The sanitize sink entity-escapes text; compare against the DECODED output. */
const decoded = (html: string) =>
  html
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');

/** Strip block wrappers so a row can assert on the rendered TEXT. */
const text = (html: string) => decoded(html).replace(/<[^>]*>/g, '');

describe('markdoc: the [object Object] regression', () => {
  it('a filter call no longer prints engine internals', () => {
    const out = md('Hello {% upper($name) %}!', { name: 'ana' });
    expect(out).not.toContain('[object Object]');
    expect(text(out)).toBe('Hello ANA!');
  });

  it('an UNKNOWN function in interpolation position prints no internals either', () => {
    const out = md('Hello {% shout($name) %}!', { name: 'ana' });
    expect(out).not.toContain('[object Object]');
    // visible skip: the author's own source, beside the surviving sentence.
    expect(text(out)).toBe('Hello {% shout($name) %}!');
  });

  it('every shape that is not an expressible filter is echoed, never [object Object]', () => {
    const rows = [
      '{% upper() %}', // no argument
      '{% upper($a, 1, 2) %}', // over the arity bound
      '{% upper(lower($a)) %}', // nested call — outside the one-level bound
      '{% default($a, $b) %}', // `$var` in the ARGUMENT slot (legacy takes a literal)
      '{% constructor($a) %}', // proto-named: the Map allow-list never resolves it
      '{% toString($a) %}',
      '{% equals($a, 1) %}', // a CONDITION fn — not a filter (separate allow-lists)
    ];
    for (const src of rows) {
      const out = md(src, { a: 'x', b: 'y' });
      expect(out, src).not.toContain('[object Object]');
      expect(text(out), src).toContain('{%');
    }
  });
});

describe('markdoc: the seven filters, reusing the legacy implementations', () => {
  const vars = { name: 'ada', shout: 'ADA', score: 3.7, delta: -4, title: 'a long scene title' };

  const rows: Array<[filter: string, markdoc: string, legacy: string]> = [
    ['upper', '{% upper($name) %}', '{{ name | upper }}'],
    ['lower', '{% lower($shout) %}', '{{ shout | lower }}'],
    ['capitalize', '{% capitalize($name) %}', '{{ name | capitalize }}'],
    ['round', '{% round($score) %}', '{{ score | round }}'],
    ['abs', '{% abs($delta) %}', '{{ delta | abs }}'],
    ['truncate', '{% truncate($title, 6) %}', '{{ title | truncate:6 }}'],
    ['default', '{% default($missing, "friend") %}', '{{ missing | default:friend }}'],
  ];

  it('covers every FILTER_NAMES entry (the closed list, not a hand-picked subset)', () => {
    expect(rows.map(([f]) => f).sort()).toEqual([...FILTER_NAMES].sort());
  });

  for (const [filter, mdSrc, legacySrc] of rows) {
    it(`${filter} produces the SAME value markdoc and legacy`, () => {
      const mdOut = text(md(mdSrc, vars));
      expect(mdOut, mdSrc).not.toContain('[object Object]');
      expect(mdOut, mdSrc).not.toContain('{%');
      // The parity assertion: same table, same policy, so same answer.
      expect(mdOut).toBe(decoded(applyTemplate(legacySrc, ctx(vars))));
    });
  }

  it('a filter reads the sandbox, so an unresolvable path filters an empty value', () => {
    expect(text(md('{% upper($nope) %}', {}))).toBe('');
    expect(text(md('{% default($nope, "friend") %}', {}))).toBe('friend');
  });

  it('filters compose with the rest of the engine (inside a construct and a conditional)', () => {
    expect(text(md('{% callout type="note" %}Hi {% upper($n) %}{% /callout %}', { n: 'a' }))).toBe(
      'Hi A'
    );
    expect(text(md('{% if $on %}Hi {% upper($n) %}{% endif %}', { on: true, n: 'a' }))).toBe(
      'Hi A'
    );
    expect(text(md('{% if $on %}Hi {% upper($n) %}{% endif %}', { on: false, n: 'a' }))).toBe('');
  });
});

describe('markdoc: the filter surface widens nothing', () => {
  it('escape-then-render survives the filter — a value can never inject markup', () => {
    const out = md('{% upper($n) %}', { n: '<img src=x onerror=alert(1)>' });
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;IMG');
  });

  it('a filter name is NOT usable as a condition — the Scene is withheld', () => {
    // `upper` is a filter, never an operator. The allow-lists stay separate:
    // the condition shim's own-key gate rejects the name at the SHIM, and
    // Markdoc would print the tag literally, so the Scene is withheld with the
    // neutral notice instead of silently deleting (or showing) the body.
    const out = md('{% if upper($n) %}SHOW{% endif %}', { n: 'x' });
    expect(out).toContain('could not be rendered');
    expect(out).not.toContain('upper($n)');
    expect(out).not.toContain('SHOW');
  });

  it('the pipe form stays LEGACY grammar — markdoc leaves it literal', () => {
    // Deliberate: markdoc speaks its own function form; syntax conversion of
    // existing fixtures is a separate migration, not a second grammar here.
    expect(decoded(md('{{ name | upper }}', { name: 'ada' }))).toContain('{{ name | upper }}');
    expect(md('{{ name | upper }}', { name: 'ada' })).not.toContain('ADA');
  });

  it('the echo of an unreadable call is bounded, not an unbounded AST dump', () => {
    const deep = `{% a(${'b('.repeat(40)}$x${')'.repeat(40)}) %}`;
    const out = text(md(deep, { x: 1 }));
    expect(out).not.toContain('[object Object]');
    expect(out.length).toBeLessThan(200);
  });
});

describe('markdoc: filter interpolations do not consume the nesting budget', () => {
  // A filter call starts with a letter and carries no closer, so the naive
  // depth counter treated every one as a permanently-open tag: 33 of them in a
  // Scene tripped MAX_TEMPLATE_DEPTH and refused the whole render.
  it('40 filter calls in one Scene render', () => {
    const src = Array.from({ length: 40 }, () => '{% upper($n) %}').join(' ');
    const out = md(src, { n: 'a' });
    expect(out).not.toContain('too complex to render');
    expect(text(out).replace(/\s/g, '')).toBe('A'.repeat(40));
  });

  it('but nested CONDITIONAL tags still hit the depth cap', () => {
    const src = '{% if $a %}'.repeat(40) + 'x' + '{% /if %}'.repeat(40);
    expect(md(src, { a: true })).toContain('too complex to render');
  });
});

describe('markdoc: a function in ATTRIBUTE position prints no internals either', () => {
  it('a construct attribute falls back instead of stringifying the AST node', () => {
    const out = md('{% callout type=upper($t) %}hi{% /callout %}', { t: 'note' });
    expect(out).not.toContain('[object Object]');
    expect(out).toContain('hi');
  });
});
