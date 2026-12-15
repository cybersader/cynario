/**
 * MARKDOC GFM PIPE TABLES — the third consolidation flip blocker.
 *
 * MEASURED BEFORE THE FIX (2026-08-08): `Markdoc.parse` ALREADY emitted real
 * `table` / `thead` / `tbody` / `tr` / `th` / `td` NODE types for a pipe table
 * (markdown-it's GFM table rule is on by default), with `attributes.align` =
 * `'left' | 'center' | 'right'` on an aligned column and NO `align` key on an
 * unaligned one. The hand-walked renderer in markdoc.ts simply had no case for
 * any of them, so all six fell through `renderNode`'s `default:` (which keeps a
 * node's children) and the table collapsed into one run of concatenated cell
 * text — `| Name | Role |\n| --- | --- |\n| Ana | Lead |` rendered as the
 * single string `NameRoleAnaLead`. A WORKING legacy construct turning into
 * garbled prose on the target engine is exactly the kind of regression the flip
 * cannot ship with, so the renderer cases below are the fix and this file pins
 * them.
 *
 * WHAT THIS FILE GUARDS
 *   1. structure — the same semantic HTML legacy produces (asserted against
 *      legacy's own output for the same source, tag-for-tag).
 *   2. alignment carried as a CLASS, never `style` (FORBID_ATTR drops `style`
 *      and we do not relax the sink) and never a guessed value.
 *   3. the constructs an author will actually put INSIDE a cell — a `{% if %}`
 *      conditional and a `[l](choice:id)` / `[l](input:id)` placement marker —
 *      keep working, and a FALSE condition inside a cell still hides its body.
 *   4. hostile shapes stay bounded and escaped: a table at the byte cap, a
 *      table over it, jagged/empty rows, raw HTML and a hostile binding VALUE
 *      in a cell.
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, type ChoiceRenderState } from './parser';
import type { EvalContext } from '@/lib/logic/types';

/** Same gate resolver shape the cross-engine corpus uses. */
const CHOICES = (id: string): ChoiceRenderState | null => {
  if (id === 'o1' || id === 'i1') return 'live';
  if (id === 'd1') return 'disabled';
  if (id === 'h1') return 'hidden';
  return null;
};

const VARS: Record<string, unknown> = {
  flag: true,
  off: false,
  name: 'Ana',
  // a hostile VALUE: it must never be re-read as markup.
  evilHtml: '<img src=x onerror=alert(1)>',
};

const md = (src: string) =>
  renderMarkup('markdoc', src, { vars: { ...VARS } } as EvalContext, CHOICES);
const legacy = (src: string) =>
  renderMarkup('legacy', src, { vars: { ...VARS } } as EvalContext, CHOICES);

/** Structural comparison: tag sequence only, whitespace and attributes dropped. */
const tagSkeleton = (html: string) =>
  (html.match(/<\/?[a-z]+/g) ?? []).map((t) => t.replace('<', '').replace('/', '/')).join(' ');

const SECRET = 'SECRET';
const REFUSED = 'could not be rendered safely';
const TOO_COMPLEX = 'too complex to render';

// ── 1. structure ────────────────────────────────────────────────────────────

describe('markdoc renders GFM pipe tables', () => {
  const SRC = `| Name | Role |
| --- | --- |
| Ana | Lead |
| Bo | Dev |
`;

  it('emits semantic table markup instead of concatenated cell text', () => {
    const out = md(SRC);
    // The pre-fix behaviour, pinned as the thing that must NOT come back.
    expect(out).not.toContain('NameRoleAnaLead');
    expect(out).toBe(
      '<table>' +
        '<thead><tr><th>Name</th><th>Role</th></tr></thead>' +
        '<tbody>' +
        '<tr><td>Ana</td><td>Lead</td></tr>' +
        '<tr><td>Bo</td><td>Dev</td></tr>' +
        '</tbody>' +
        '</table>'
    );
  });

  it('matches legacy tag-for-tag (structure is the parity goal)', () => {
    expect(tagSkeleton(md(SRC))).toBe(tagSkeleton(legacy(SRC)));
  });

  it('a header-only table emits thead and no empty tbody (as legacy does)', () => {
    const src = '| A | B |\n| --- | --- |\n';
    expect(md(src)).toBe('<table><thead><tr><th>A</th><th>B</th></tr></thead></table>');
    expect(tagSkeleton(md(src))).toBe(tagSkeleton(legacy(src)));
  });

  it('renders inline formatting and escaped pipes inside a cell', () => {
    const out = md('| A |\n| --- |\n| **b** `c` a\\|b |\n');
    expect(out).toContain('<td><strong>b</strong> <code>c</code> a|b</td>');
  });
});

// ── 2. alignment → class, never style ───────────────────────────────────────

describe('markdoc table alignment is carried by a class', () => {
  const SRC = `| L | C | R |
| :--- | :--: | ----: |
| 1 | 2 | 3 |
`;

  it('maps :--- / :--: / ---: onto align-left / align-center / align-right', () => {
    const out = md(SRC);
    expect(out).toContain('<th class="align-left">L</th>');
    expect(out).toContain('<th class="align-center">C</th>');
    expect(out).toContain('<th class="align-right">R</th>');
    expect(out).toContain('<td class="align-left">1</td>');
    expect(out).toContain('<td class="align-center">2</td>');
    expect(out).toContain('<td class="align-right">3</td>');
  });

  it('never emits a style attribute (the sink drops it; we do not fight it)', () => {
    expect(md(SRC)).not.toContain('style=');
  });

  it('an unaligned column carries no class at all', () => {
    const out = md('| A | B |\n| --- | --- |\n| 1 | 2 |\n');
    expect(out).not.toContain('class=');
  });

  it('the class survives the sanitize sink', () => {
    // `md()` IS the sanitized output — this asserts the sink kept `class`,
    // which is what makes a class (rather than `style`) the right carrier.
    expect(md(SRC)).toMatch(/<th class="align-left">/);
  });
});

// ── 3. constructs inside a cell ─────────────────────────────────────────────

describe('markdoc: conditionals and placement markers inside a table cell', () => {
  it('a TRUE conditional in a cell renders its then-branch', () => {
    expect(md('| A |\n| --- |\n| {% if flag %}YES{% else %}NO{% endif %} |\n')).toContain(
      '<td>YES</td>'
    );
  });

  it('a FALSE conditional in a cell hides its body and takes the else-branch', () => {
    const out = md(`| A |\n| --- |\n| {% if off %}${SECRET}{% else %}NO{% endif %} |\n`);
    expect(out).not.toContain(SECRET);
    expect(out).toContain('<td>NO</td>');
  });

  it('a live [l](choice:id) marker in a cell keeps its id-carrying affordance', () => {
    const out = md('| A |\n| --- |\n| [Go](choice:o1) |\n');
    expect(out).toContain('<td><a href="#" data-choice-id="o1" class="cy-choice">Go</a></td>');
  });

  it('a gated-disabled marker in a cell is inert and carries NO id', () => {
    const out = md('| A |\n| --- |\n| [Later](choice:d1) |\n');
    expect(out).toContain('cy-choice-disabled');
    expect(out).not.toContain('data-choice-id');
  });

  it('a gated-hidden marker in a cell degrades to plain cell text', () => {
    expect(md('| A |\n| --- |\n| [Nope](choice:h1) |\n')).toContain('<td>Nope</td>');
  });

  it('a dangling marker id in a cell is the inert broken span, never a link', () => {
    const out = md('| A |\n| --- |\n| [Ghost](choice:nope) |\n');
    expect(out).toContain('cy-choice-broken');
    expect(out).not.toContain('data-choice-id');
  });

  it('an [l](input:id) marker in a cell emits the block input slot', () => {
    expect(md('| A |\n| --- |\n| [Type](input:i1) |\n')).toContain(
      '<div class="cy-input-slot" data-input-id="i1"></div>'
    );
  });

  it('a table inside a TRUE conditional renders; inside a FALSE one it does not', () => {
    expect(md('{% if flag %}\n| A |\n| --- |\n| 1 |\n{% /if %}\n')).toContain('<td>1</td>');
    const hidden = md(`{% if off %}\n| A |\n| --- |\n| ${SECRET} |\n{% /if %}\n`);
    expect(hidden).not.toContain(SECRET);
    expect(hidden).not.toContain('<table>');
  });

  it('a conditional SPANNING two cells fails closed rather than leaking', () => {
    // Measured: the opener and closer land in different cells, Markdoc cannot
    // pair them, and the parse-error guard refuses the whole scene. Legacy
    // renders empty cells instead. Either way the gated text never appears —
    // that is the property under test.
    const out = md(`| A | B |\n| --- | --- |\n| {% if off %} | ${SECRET}{% endif %} |\n`);
    expect(out).not.toContain(SECRET);
    expect(out.includes(REFUSED) || out.includes(TOO_COMPLEX)).toBe(true);
  });

  it('a mis-cased conditional in a cell is WITHHELD, exactly as outside a table', () => {
    // Markdoc would print the tag literally inside the cell, so the Scene is
    // withheld: neutral notice, no tag source, no gated body.
    const out = md('| A |\n| --- |\n| {% If flag %}XBODY{% endif %} |\n');
    expect(out).toContain(REFUSED);
    expect(out).not.toContain('XBODY');
    expect(out).not.toContain('If flag');
  });
});

// ── 4. escaping + hostile shapes ────────────────────────────────────────────

describe('markdoc tables: untrusted content stays escaped and bounded', () => {
  it('an interpolated value in a cell goes through the escape path', () => {
    const out = md('| A |\n| --- |\n| {% $evilHtml %} |\n');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).not.toContain('<img');
    // `onerror` DOES appear — as inert visible TEXT inside the escaped literal.
    // The property is that it is never an ATTRIBUTE on a real element.
    expect(out).not.toMatch(/<[a-z]+[^>]*onerror/i);
  });

  it('a plain binding in a cell resolves through the sandbox', () => {
    expect(md('| A |\n| --- |\n| {% $name %} |\n')).toContain('<td>Ana</td>');
  });

  it('raw HTML typed into a cell is escaped to literal text (engine-wide rule)', () => {
    const out = md('| A |\n| --- |\n| <img src=x onerror=alert(1)> |\n');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('jagged rows and empty cells render as a well-formed table (same as legacy)', () => {
    const src = '| A | B | C |\n| --- | --- | --- |\n| 1 |\n| 1 | 2 | 3 | 4 |\n|  |  |  |\n';
    // Short row PADDED to 3 cells, long row TRUNCATED to 3, blank row = 3 empties.
    expect(md(src)).toBe(
      '<table><thead><tr><th>A</th><th>B</th><th>C</th></tr></thead><tbody>' +
        '<tr><td>1</td><td></td><td></td></tr>' +
        '<tr><td>1</td><td>2</td><td>3</td></tr>' +
        '<tr><td></td><td></td><td></td></tr>' +
        '</tbody></table>'
    );
    expect(tagSkeleton(md(src))).toBe(tagSkeleton(legacy(src)));
  });

  it('a table with thousands of cells stays inside the EXISTING DoS caps', () => {
    // Just under MAX_SOURCE_BYTES (100_000): ~5.5k rows / ~22k cells. A table
    // adds no `{%`/`{{` tokens and no tag nesting, so the byte cap is the
    // binding one — the table cases must not need a cap of their own.
    let src = '| a | b | c | d |\n| --- | --- | --- | --- |\n';
    while (src.length < 99_000) src += '| 1 | 2 | 3 | 4 |\n';
    expect(src.length).toBeLessThan(100_000);
    const started = Date.now();
    const out = md(src);
    const elapsed = Date.now() - started;
    expect(out.startsWith('<table>')).toBe(true);
    expect(out).not.toContain(TOO_COMPLEX);
    // Bounded: measured ~0.5s at the cap, comparable to legacy on the same
    // source. A generous ceiling — this asserts "no super-linear blow-up",
    // not a performance target.
    expect(elapsed).toBeLessThan(15_000);
  });

  it('a table OVER the byte cap still refuses before Markdoc.parse', () => {
    let src = '| a | b | c | d |\n| --- | --- | --- | --- |\n';
    while (src.length < 120_000) src += '| 1 | 2 | 3 | 4 |\n';
    expect(md(src)).toContain(TOO_COMPLEX);
  });
});
