import { describe, it, expect } from 'vitest';
import { renderMarkup } from './parser';
import type { EvalContext } from '../logic/types';

/**
 * `{% elsif %}` on Markdoc — flip blocker #1 for the engine consolidation.
 *
 * Markdoc has no `elsif` tag. Before the expansion, a chain that works on
 * legacy and remark hit Markdoc as an unknown tag, parse-errored, and REFUSED
 * the whole Scene — flipping the default would have turned a working construct
 * into a blank render. The shim now rewrites `{% elsif B %}` into the nested
 * `{% else /%}{% if B %}` form Markdoc can express, with one extra closer per
 * elsif, so the chain resolves identically on all three engines.
 */
const ctx = (vars: Record<string, unknown>) => ({ vars }) as EvalContext;
const ENGINES = ['legacy', 'markdoc', 'remark'] as const;

const CHAIN = '{% if a %}A-BRANCH{% elsif b %}B-BRANCH{% else %}Z-BRANCH{% endif %}';

describe('elsif resolves identically on every engine', () => {
  const expectBranch = (vars: Record<string, unknown>, winner: string) => {
    for (const engine of ENGINES) {
      const out = renderMarkup(engine, CHAIN, ctx(vars));
      expect(out, engine).toContain(winner);
      for (const loser of ['A-BRANCH', 'B-BRANCH', 'Z-BRANCH'].filter((b) => b !== winner)) {
        expect(out, engine).not.toContain(loser);
      }
      expect(out, engine).not.toContain('could not be rendered');
    }
  };

  it('takes the if branch', () => expectBranch({ a: true, b: false }, 'A-BRANCH'));
  it('takes the elsif branch', () => expectBranch({ a: false, b: true }, 'B-BRANCH'));
  it('takes the else branch', () => expectBranch({ a: false, b: false }, 'Z-BRANCH'));
});

describe('the expansion composes with the rest of the shim', () => {
  it('multi-elsif chains over comparison conditions, with trailing content', () => {
    const src = '{% if $n > 10 %}BIG{% elsif $n > 5 %}MID{% elsif $n > 1 %}SMALL{% endif %}TAIL';
    const expected: [number, string | null][] = [
      [20, 'BIG'],
      [7, 'MID'],
      [2, 'SMALL'],
      [0, null],
    ];
    for (const [n, winner] of expected) {
      const out = renderMarkup('markdoc', src, ctx({ n }));
      if (winner) expect(out, `n=${n}`).toContain(winner);
      for (const b of ['BIG', 'MID', 'SMALL'].filter((x) => x !== winner)) {
        expect(out, `n=${n}`).not.toContain(b);
      }
      // The extra closers all land: content after the chain always survives.
      expect(out, `n=${n}`).toContain('TAIL');
    }
  });

  it('nested chains close correctly', () => {
    const src =
      '{% if a %}{% if b %}INNER-B{% elsif c %}INNER-C{% endif %}{% elsif d %}OUTER-D{% endif %}END';
    const out = renderMarkup('markdoc', src, ctx({ a: true, b: false, c: true, d: false }));
    expect(out).toContain('INNER-C');
    expect(out).not.toContain('INNER-B');
    expect(out).not.toContain('OUTER-D');
    expect(out).toContain('END');
  });
});

describe('degenerate shapes stay fail-closed', () => {
  it('an orphan elsif refuses rather than leaking its body', () => {
    const out = renderMarkup('markdoc', '{% elsif b %}SECRET{% endif %}', ctx({ b: true }));
    expect(out).not.toContain('SECRET');
    expect(out).toContain('could not be rendered');
  });

  it('an unclosed chain refuses rather than leaking', () => {
    const out = renderMarkup(
      'markdoc',
      '{% if a %}X{% elsif b %}SECRET',
      ctx({ a: false, b: true })
    );
    expect(out).not.toContain('SECRET');
  });

  it('the nesting the expansion introduces is still counted by the depth cap', () => {
    // Enough elsifs to exceed MAX_TEMPLATE_DEPTH (32) once expanded into
    // nested ifs — the cap must see the EXPANDED source.
    const chain = '{% if a %}X' + '{% elsif b %}Y'.repeat(40) + '{% endif %}';
    const out = renderMarkup('markdoc', chain, ctx({ a: false, b: false }));
    expect(out).toContain('too complex to render');
  });
});
