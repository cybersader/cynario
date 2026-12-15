import { describe, it, expect } from 'vitest';
import { renderMarkup } from './parser';
import type { EvalContext } from '@/lib/logic/types';

/**
 * Markdoc conditionals used to fail OPEN.
 *
 * `evalCondition` fails closed, but only for a condition Markdoc managed to
 * parse into an `if` tag. A condition it cannot express never becomes a tag at
 * all — it parses to an `error` node and the body survives as an ordinary
 * sibling, so content the author gated away RENDERED.
 *
 * Measured before the fix, with n = 1:
 *   legacy  → hidden      (correct)
 *   remark  → hidden      (correct)
 *   markdoc → "SHOW"      (leak)
 */
/** The binding namespace `renderMarkup` builds its MarkupContext from. */
function ctx(vars: Record<string, unknown>): EvalContext {
  return { vars } as EvalContext;
}

const REFUSED = 'could not be rendered safely';

describe('markdoc conditionals fail closed', () => {
  it('does not leak the body of a comparison', () => {
    // THE leak invariant, unchanged: a false comparison never emits its body.
    // (It used to REFUSE the whole render because Markdoc's grammar has no infix
    // operators; the shim now rewrites it to `gt($n, 5)` and the sandbox
    // evaluates it — so a false condition hides, and a true one shows.)
    const out = renderMarkup('markdoc', '{% if $n > 5 %}SECRET{% endif %}', ctx({ n: 1 }));
    expect(out).not.toContain('SECRET');
    expect(out).not.toContain(REFUSED);
    expect(renderMarkup('markdoc', '{% if $n > 5 %}SECRET{% endif %}', ctx({ n: 9 }))).toContain(
      'SECRET'
    );
  });

  it('does not leak the body of an opening {% unless %}', () => {
    // The legacy→Markdoc shim used to rewrite the CLOSER only, so the opening
    // tag had no Markdoc equivalent and the body rendered unconditionally. It
    // now becomes `{% if not($flag) %}` — evaluated, not leaked.
    const out = renderMarkup(
      'markdoc',
      '{% unless $flag %}SECRET{% endunless %}',
      ctx({ flag: true })
    );
    expect(out).not.toContain('SECRET');
    expect(out).not.toContain(REFUSED);
    expect(
      renderMarkup('markdoc', '{% unless $flag %}SECRET{% endunless %}', ctx({ flag: false }))
    ).toContain('SECRET');
  });

  it('a condition NEITHER Markdoc nor the shim can express is WITHHELD', () => {
    // Infix `and`/`or` remain outside the shim's grammar. Markdoc would print
    // the tag literally, so the participant sees the neutral withheld notice:
    // no gated text and no tag source. The author gets an editor warning
    // (markdocTagIssues) naming the tag and its line.
    for (const [src, marker] of [
      ['{% if $a and $b %}SECRET{% endif %}', '% if $a and $b %'],
      ['{% if $a or $b %}SECRET{% endif %}', '% if $a or $b %'],
      ['{% if $n > 5 and $a %}SECRET{% endif %}', '% if $n > 5 and $a %'],
    ] as const) {
      const out = renderMarkup('markdoc', src, ctx({ a: 1, b: 1, n: 9 }));
      const decoded = out.replace(/&gt;/g, '>').replace(/&lt;/g, '<');
      expect(out, src).toContain(REFUSED);
      expect(out, src).not.toContain('SECRET');
      expect(decoded, src).not.toContain(marker);
    }
  });

  it('an EMPTY condition hides its body but lets the siblings render', () => {
    // `{% if %}` / `{% unless %}` have nothing to show the author and nothing
    // to evaluate — they parse as a literal `false` (unwrapped for `unless`
    // too: negating an absent condition into "show" is the GAP 6/7 inversion).
    for (const src of [
      'BEFORE{% if %}SECRET{% endif %}AFTER',
      'BEFORE{% unless %}SECRET{% endunless %}AFTER',
    ]) {
      const out = renderMarkup('markdoc', src, ctx({}));
      expect(out, src).not.toContain('SECRET');
      expect(out, src).toContain('BEFORE');
      expect(out, src).toContain('AFTER');
      expect(out, src).not.toContain(REFUSED);
    }
  });

  it('still renders a condition it CAN express, both ways', () => {
    const shown = renderMarkup(
      'markdoc',
      '{% if $flag %}YES{% else %}NO{% endif %}',
      ctx({ flag: true })
    );
    expect(shown).toContain('YES');
    expect(shown).not.toContain('NO');
    expect(shown).not.toContain(REFUSED);

    const hidden = renderMarkup(
      'markdoc',
      '{% if $flag %}YES{% else %}NO{% endif %}',
      ctx({ flag: false })
    );
    expect(hidden).toContain('NO');
    expect(hidden).not.toContain('YES');
  });

  it('does not refuse ordinary content that has no conditional at all', () => {
    // The rule is narrowed to conditional sources on purpose: a markdown quirk
    // elsewhere in a Scene must still render, or this becomes a regression.
    for (const src of [
      'Go [onward](choice:o-1) now.',
      'Plain **prose** with a [link](https://example.com).',
      'A line with an unmatched brace } and a stray % sign.',
    ]) {
      expect(renderMarkup('markdoc', src, ctx({}))).not.toContain(REFUSED);
    }
  });

  it('legacy and remark were never affected — they hide it correctly', () => {
    for (const engine of ['legacy', 'remark'] as const) {
      const out = renderMarkup(engine, '{% if n > 5 %}SECRET{% endif %}', ctx({ n: 1 }));
      expect(out, engine).not.toContain('SECRET');
      expect(out, engine).not.toContain(REFUSED);
    }
  });
});
