import { describe, it, expect } from 'vitest';
import { renderMarkup } from './parser';
import type { EvalContext } from '@/lib/logic/types';

/**
 * Markdoc comparison support.
 *
 * Markdoc's value grammar has NO infix operators — `{% if $score >= 50 %}` is a
 * parse error, which the fail-closed guard turned into a blanket REFUSAL. Since
 * Cynario's scoring model leans on score-threshold conditionals, that refusal
 * blocked the engine. The pre-parse shim now rewrites the infix form into the
 * `name(arg, arg)` CALL form Markdoc *can* express, and `FN_TO_OP` routes the
 * call onto an operator the sandbox (src/lib/logic/evaluate.ts) already has —
 * so the evaluation still happens in the sandbox, never in Markdoc.
 *
 * Anything the shim cannot read confidently must still FAIL CLOSED (hide).
 */
/** The binding namespace `renderMarkup` builds its MarkupContext from. */
function ctx(vars: Record<string, unknown>): EvalContext {
  return { vars } as EvalContext;
}

const REFUSED = 'could not be rendered safely';
const md = (src: string, vars: Record<string, unknown>) => renderMarkup('markdoc', src, ctx(vars));

/** 'SHOW' | 'hide' | 'REFUSE' — the only three outcomes that matter here. */
function outcome(src: string, vars: Record<string, unknown>): string {
  const out = md(src, vars);
  if (out.includes(REFUSED)) return 'REFUSE';
  return out.includes('SHOW') ? 'SHOW' : 'hide';
}

const body = (cond: string) => `{% if ${cond} %}SHOW{% endif %}`;

/** The sanitize sink entity-escapes text (`>` → `&gt;`), so visible-literal
 *  assertions compare against the DECODED output. */
const decoded = (html: string) =>
  html
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');

describe('markdoc: infix comparisons evaluate in the sandbox', () => {
  // One TRUE case and one FALSE case per operator. Before the shim EVERY row
  // here was 'REFUSE'.
  const rows: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    // condition            TRUE vars          FALSE vars
    ['$score >= 50', { score: 50 }, { score: 49 }],
    ['$score > 50', { score: 51 }, { score: 50 }],
    ['$score <= 50', { score: 50 }, { score: 51 }],
    ['$score < 50', { score: 49 }, { score: 50 }],
    ['$score == 50', { score: 50 }, { score: 51 }],
    ['$score != 50', { score: 51 }, { score: 50 }],
  ];

  for (const [cond, trueVars, falseVars] of rows) {
    it(`evaluates ${cond}`, () => {
      expect(outcome(body(cond), trueVars), `${cond} @ true`).toBe('SHOW');
      expect(outcome(body(cond), falseVars), `${cond} @ false`).toBe('hide');
    });
  }

  it('accepts the bare (unsigiled) legacy operand style too', () => {
    expect(outcome(body('score >= 50'), { score: 80 })).toBe('SHOW');
    expect(outcome(body('score >= 50'), { score: 10 })).toBe('hide');
  });

  it('reads dotted paths, including reserved engine state', () => {
    expect(outcome(body('$_visits.n1 >= 2'), { _visits: { n1: 3 } })).toBe('SHOW');
    expect(outcome(body('$_visits.n1 >= 2'), { _visits: { n1: 1 } })).toBe('hide');
    expect(outcome(body('stats.hp < 10'), { stats: { hp: 4 } })).toBe('SHOW');
  });

  it('reads negative and decimal literals', () => {
    expect(outcome(body('$delta <= -2'), { delta: -5 })).toBe('SHOW');
    expect(outcome(body('$delta <= -2'), { delta: 0 })).toBe('hide');
    expect(outcome(body('$ratio > 0.5'), { ratio: 0.75 })).toBe('SHOW');
    expect(outcome(body('$ratio > 0.5'), { ratio: 0.25 })).toBe('hide');
  });

  it('reads quoted string operands (both quote styles)', () => {
    expect(outcome(body('$role == "analyst"'), { role: 'analyst' })).toBe('SHOW');
    expect(outcome(body('$role == "analyst"'), { role: 'manager' })).toBe('hide');
    expect(outcome(body("$role != 'analyst'"), { role: 'manager' })).toBe('SHOW');
  });

  it('reads true/false/null operands', () => {
    expect(outcome(body('$flag == true'), { flag: true })).toBe('SHOW');
    expect(outcome(body('$flag == true'), { flag: false })).toBe('hide');
    expect(outcome(body('$flag != null'), { flag: 0 })).toBe('SHOW');
    expect(outcome(body('$missing == null'), {})).toBe('hide'); // absent → undefined, not null
  });

  it('compares two variables', () => {
    expect(outcome(body('$score >= $target'), { score: 9, target: 5 })).toBe('SHOW');
    expect(outcome(body('$score >= $target'), { score: 1, target: 5 })).toBe('hide');
  });

  it('drives the else branch as well', () => {
    const src = '{% if $score >= 50 %}PASS{% else %}FAIL{% endif %}';
    expect(md(src, { score: 80 })).toContain('PASS');
    expect(md(src, { score: 80 })).not.toContain('FAIL');
    expect(md(src, { score: 10 })).toContain('FAIL');
    expect(md(src, { score: 10 })).not.toContain('PASS');
  });
});

describe('markdoc: not / unless', () => {
  it('evaluates `{% if not X %}`', () => {
    expect(outcome(body('not $flag'), { flag: false })).toBe('SHOW');
    expect(outcome(body('not $flag'), { flag: true })).toBe('hide');
    expect(outcome(body('not reported'), {})).toBe('SHOW'); // missing → falsy
  });

  it('negates a comparison', () => {
    expect(outcome(body('not $score >= 50'), { score: 10 })).toBe('SHOW');
    expect(outcome(body('not $score >= 50'), { score: 80 })).toBe('hide');
  });

  it('evaluates an opening `{% unless X %}`', () => {
    const src = '{% unless $flag %}SHOW{% endunless %}';
    expect(outcome(src, { flag: false })).toBe('SHOW');
    expect(outcome(src, { flag: true })).toBe('hide');
  });

  it('evaluates `{% unless %}` over a comparison', () => {
    const src = '{% unless $score >= 50 %}SHOW{% endunless %}';
    expect(outcome(src, { score: 10 })).toBe('SHOW');
    expect(outcome(src, { score: 80 })).toBe('hide');
  });
});

describe('markdoc: the allow-list stays closed', () => {
  it('a form outside Markdoc grammar that the shim cannot express is WITHHELD', () => {
    // Infix `and`/`or` are NOT invented by the shim. Markdoc would print the
    // tag literally, so the Scene is withheld: the neutral notice, never the
    // gated body and never the tag source.
    for (const cond of ['$a and $b', '$a or $b', '$score >= 50 and $flag']) {
      const out = md(body(cond), { a: 1, b: 1, score: 80, flag: true });
      expect(out, cond).toContain(REFUSED);
      expect(out, cond).not.toContain('SHOW');
      expect(decoded(out), cond).not.toContain(cond);
    }
  });

  it('an operand it cannot read is never GUESSED — the Scene is withheld', () => {
    // The property that matters is unchanged: the shim never evaluates a guess.
    // The failure mode is the neutral withheld notice (no tag source, no body).
    for (const cond of [
      '$score >= 5 0', // ambiguous rhs
      '$score >= .5', // Markdoc rejects a leading-dot number
      '$score >= "un\\"terminated', // backslash/quote shapes are not accepted
      '$a[0] >= 1', // computed access is not an operand
    ]) {
      const out = md(body(cond), { score: 80, a: [9] });
      expect(out, cond).toContain(REFUSED);
      expect(out, cond).not.toContain('SHOW');
      expect(decoded(out), cond).not.toContain('% if $');
    }
  });

  it('does not allow-list an arbitrary function name — the Scene is withheld', () => {
    // UPDATED (review repair, 2026-08-08): the own-key gate now runs at the
    // SHIM, so an unknown call name never even reaches toLogicNode. The old
    // behaviour hid the body silently — the author's content deleted with no
    // signal. The property that matters is unchanged: `concat` never EXECUTES
    // and never evaluates; the Scene is now withheld with the neutral notice.
    const out = md(body('concat($a, $b)'), { a: 1, b: 1 });
    expect(out).toContain(REFUSED);
    expect(out).not.toContain('concat');
    expect(out).not.toContain('SHOW');
    // Inside a larger expression the whole condition is unreadable → same answer.
    const nested = md(body('$score >= concat($a, $b)'), { score: 9, a: 1, b: 1 });
    expect(nested).toContain(REFUSED);
    expect(nested).not.toContain('concat');
  });

  it('does not resolve an inherited member as an operator — the Scene is withheld', () => {
    // The call name is author-controlled; a plain index into FN_TO_OP would
    // reach Object.prototype. The own-key gate keeps every one of these from
    // ever resolving or executing — and the Scene is withheld, not leaked.
    for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      const out = md(body(`${name}($a)`), { a: 1 });
      expect(out, name).toContain(REFUSED);
      expect(out, name).not.toContain(`${name}($a)`);
      expect(out, name).not.toContain('SHOW');
    }
  });

  it('cannot read a forbidden key through an operand path', () => {
    expect(outcome(body('$__proto__.polluted == true'), {})).toBe('hide');
    expect(outcome(body('not $__proto__.polluted'), {})).toBe('SHOW'); // resolves to undefined
  });

  it('cannot be used to smuggle markup out of a string operand', () => {
    const out = md('{% if $role == "<img src=x onerror=alert(1)>" %}SHOW{% endif %}', {
      role: '<img src=x onerror=alert(1)>',
    });
    expect(out).toContain('SHOW');
    expect(out).not.toContain('onerror');
    expect(out).not.toContain('<img');
  });

  it('keeps the DoS caps on the REWRITTEN source', () => {
    const TOO_COMPLEX = 'too complex to render';
    // Over the source cap before the shim can do any per-condition work.
    expect(md('{% if $a >= 1 %}x{% endif %}'.repeat(20_000), { a: 5 })).toContain(TOO_COMPLEX);
    // Over the token cap (each `{% %}` is one token) — counted after rewriting.
    expect(md('{% if $a >= 1 %}x{% endif %}'.repeat(300), { a: 5 })).toContain(TOO_COMPLEX);
    // Over the nesting-depth cap — the rewrite preserves tag nesting.
    const deep = '{% if $a >= 1 %}'.repeat(40) + 'x' + '{% endif %}'.repeat(40);
    expect(md(deep, { a: 5 })).toContain(TOO_COMPLEX);
  });

  it('preserves the self-closing tag shape', () => {
    // `/ %}` is not valid Markdoc — a rewritten self-closing tag must still end
    // `/%}`, or the parse-error guard would refuse the whole render.
    const out = renderMarkup('markdoc', 'A {% if $score >= 50 /%} B', ctx({ score: 80 }));
    expect(out).not.toContain(REFUSED);
    expect(out).toContain('A');
    expect(out).toContain('B');
  });

  it('rewrites a long condition in bounded time', () => {
    // Pathological operands (no match, maximum lazy scanning) must stay linear.
    const hostile = `{% if ${'a'.repeat(5000)} >= ${'b'.repeat(5000)} %}SHOW{% endif %}`.repeat(50);
    const t0 = Date.now();
    const out = md(hostile, {});
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(out).not.toContain('SHOW');
  });
});
