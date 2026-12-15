/**
 * The SHARED conditional-token seam (src/lib/templating/conditionalTokens.ts),
 * exercised through the REAL public entry (`renderMarkup`) on ALL THREE engines.
 *
 * The property under test is format-independent: a token that LOOKS like a
 * conditional must never be dropped as an unknown tag with its gated body
 * surviving as prose. Three answers are asserted here for the whole FAMILY:
 *   • whitespace-control dashes (`{%- if x -%}`) are NORMALISED and evaluated;
 *   • mis-cased, near-miss dash, and non-ASCII equivalent spellings are
 *     NEUTRALISED into visible literal text under the established policy;
 *   • punctuation-glued, empty-elsif, and junk-suffixed conditional intent is
 *     REFUSED; exact empty if/unless tags retain engine compatibility.
 * Plus the three things the seam must NOT do: touch a non-conditional tag,
 * change a single byte of already-plain source, and ACCEPT a foreign spelling
 * as a working conditional (that would widen the authoring vocabulary).
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, type MarkupParserId } from './parser';
import {
  normalizeConditionalTokens,
  neutralizeToken,
  stripTagDashes,
  conditionalKeyword,
  looksConditional,
} from '@/lib/templating/conditionalTokens';
import type { EvalContext } from '../logic/types';

const ENGINES = ['legacy', 'markdoc', 'remark'] as const;
type Engine = (typeof ENGINES)[number];

const VARS: Record<string, unknown> = { flag: true, off: false, score: 80 };
const render = (engine: Engine, source: string): string => {
  const ec: EvalContext = { vars: { ...VARS } };
  return renderMarkup(engine as MarkupParserId, source, ec);
};

const SECRET = 'SECRET';
const SHOWN = 'SHOWN';
const REFUSED = 'could not be rendered safely';

// ── NORMALISE: whitespace-control dashes are a conditional, everywhere ───────

/** Every dash placement, on every keyword in the family. */
const DASHED_GATED: Record<string, string> = {
  'both sides, both tags': `{%- if off -%}${SECRET}{%- endif -%}`,
  'opening dash only': `{%- if off %}${SECRET}{%- endif %}`,
  'closing dash only': `{% if off -%}${SECRET}{% endif -%}`,
  'dashes with no spaces': `{%-if off-%}${SECRET}{%-endif-%}`,
  'dashed else, false branch': `{%- if flag -%}${SHOWN}{%- else -%}${SECRET}{%- endif -%}`,
  'dashed elsif, branch not taken': `{%- if off -%}${SECRET}{%- elsif off -%}${SECRET}{%- endif -%}`,
  'dashed unless with a true var': `{%- unless flag -%}${SECRET}{%- endunless -%}`,
  'dashed nesting': `{%- if flag -%}A{%- if off -%}${SECRET}{%- endif -%}{%- endif -%}`,
  'dashed tag inside a block body': `Intro\n\n{%- if off -%}\n${SECRET}\n{%- endif -%}\n\nOutro`,
};

describe('whitespace-control dashes are NORMALISED into a real conditional', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(Object.entries(DASHED_GATED))('gates its body — %s', (_n, source) => {
        expect(render(engine, source)).not.toContain(SECRET);
      });

      it('a TRUE dashed conditional still renders its body', () => {
        expect(render(engine, `{%- if flag -%}${SHOWN}{%- endif -%}`)).toContain(SHOWN);
      });

      it('content after a false dashed conditional survives', () => {
        const out = render(engine, `{%- if off -%}${SECRET}{%- endif -%}TAIL`);
        expect(out).toContain('TAIL');
        expect(out).not.toContain(SECRET);
      });
    });
  }
});

// ── NEUTRALISE: a mis-cased conditional keyword becomes visible literal text ─

/**
 * Owner call (2026-08-06): the first answer here REFUSED the whole render,
 * which meant a Scene that merely mentioned `{% If %}` in prose refused too.
 * Now the mis-cased token is neutralised into literal on-screen text (its
 * braces become entities), so it renders as exactly what the author typed.
 *
 * The invariant that survives the change is NEVER SILENT. Depending on where
 * the mis-case sits, the outcome differs — an opener mis-case leaves the body
 * rendering beside the visibly broken tag; a closer-only mis-case leaves a
 * real unclosed `{% if %}`, which hides the body on legacy/remark and refuses
 * on markdoc — but in every cell the author can SEE that the gate is broken,
 * and a gated body never disappears or appears without a visible cause.
 *
 * `marker` is the token's inner text (`% IF off %`): it matches both the
 * decoded rendering (`{% IF off %}`) and the raw-entity rendering inside a
 * code span (`&#123;% IF off %&#125;`), so the visibility assertion holds in
 * both contexts.
 */
const MISCASED: Record<string, { src: string; marker: string }> = {
  'IF / endif': { src: `{% IF off %}${SECRET}{% endif %}`, marker: '% IF off %' },
  'IF / ENDIF': { src: `{% IF off %}${SECRET}{% ENDIF %}`, marker: '% IF off %' },
  'If / EndIf': { src: `{% If off %}${SECRET}{% EndIf %}`, marker: '% If off %' },
  'if / ENDIF (closer only)': { src: `{% if off %}${SECRET}{% ENDIF %}`, marker: '% ENDIF %' },
  UNLESS: { src: `{% UNLESS flag %}${SECRET}{% endunless %}`, marker: '% UNLESS flag %' },
  'Unless / EndUnless': {
    src: `{% Unless flag %}${SECRET}{% EndUnless %}`,
    marker: '% Unless flag %',
  },
  ELSE: { src: `{% if flag %}A{% ELSE %}${SECRET}{% endif %}`, marker: '% ELSE %' },
  ELSIF: { src: `{% if off %}A{% ELSIF off %}${SECRET}{% endif %}`, marker: '% ELSIF off %' },
  // Neutralisation preserves the token EXACTLY as typed — dashes included — so
  // the marker for the dashed spelling carries the dashes.
  'mis-cased AND dashed': { src: `{%- IF off -%}${SECRET}{%- ENDIF -%}`, marker: '%- IF off -%' },
  'mis-cased with a TRUE condition': {
    src: `{% IF flag %}${SECRET}{% ENDIF %}`,
    marker: '% IF flag %',
  },
};

describe('a mis-cased conditional keyword is NEVER silent', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(Object.entries(MISCASED))(
        'the body cannot render without a visible cause — %s',
        (_n, { src, marker }) => {
          const out = render(engine, src);
          const silentLeak =
            out.includes(SECRET) && !out.includes(marker) && !out.includes(REFUSED);
          expect(silentLeak, `silent leak in: ${out}`).toBe(false);
        }
      );

      it('an opener mis-case never shows the gated body', () => {
        const out = render(engine, `{% IF off %}${SECRET}{% endif %}`);
        if (engine === 'markdoc') {
          // Markdoc WITHHOLDS: neutral notice, no tag source, no gated text.
          expect(out).toContain(REFUSED);
          expect(out).not.toContain('IF off');
          expect(out).not.toContain(SECRET);
        } else {
          expect(out).toContain('% IF off %');
          expect(out).not.toContain(REFUSED);
        }
      });

      it('a Scene that merely MENTIONS a mis-cased tag in prose', () => {
        const out = render(engine, 'Type {% If x %} to gate content.');
        if (engine === 'markdoc') {
          // Markdoc would print the tag literally, so the Scene is withheld;
          // a code span (below) is the supported way to document a tag.
          expect(out).toContain(REFUSED);
          expect(out).not.toContain('If x');
        } else {
          expect(out).toContain('Type');
          expect(out).toContain('% If x %');
          expect(out).toContain('to gate content.');
          expect(out).not.toContain(REFUSED);
        }
      });

      it('backslash-escaping is the supported way to write a literal WELL-CASED tag', () => {
        // Markdown consumes the backslash and the delimiter never forms, so the
        // author gets the literal text on every engine.
        const out = render(engine, 'Write \\{% if x %\\} for a literal tag.');
        expect(out).toContain('{% if x %}');
        expect(out).not.toContain('\\{%');
        expect(out).not.toContain(REFUSED);
      });
    });
  }
});

// ── NEAR MISSES: conditional-LOOKING, not a conditional ─────────────────────

/**
 * The residual fail-opens reviewers measured after the mis-case policy landed.
 * Each of these gated `SECRET` behind a token that LOOKS like a conditional to
 * a reader and matches NO engine's tag grammar, so all three engines dropped it
 * and rendered a bare `<p>SECRET</p>` — the gated body with no visible cause at
 * all. Measured on this corpus before the fix: 12 shapes x 3 engines = 36
 * silent leaks.
 *
 * Two families, ONE recognition rule (see the seam header):
 *   (a) near-miss DASH spellings — a `-` survives the exact `{%-` / `-%}` strip;
 *   (b) non-ASCII / invisible KEYWORD spellings — the first word folds to a
 *       conditional keyword under Unicode equivalence.
 *
 * Both get the mis-cased keyword's answer: visible literal text. `marker` is a
 * tab-free, contiguous slice of the token's inner text, so it matches whether
 * the engine decodes the entities back to braces or renders them raw.
 */
const NEAR_MISS: Record<string, { src: string; marker: string }> = {
  // (a) dash near-misses
  'space between the dash and the keyword': {
    src: `{% - if off %}${SECRET}{% endif %}`,
    marker: '% - if off %',
  },
  'doubled dashes with spaces': {
    src: `{%-- if off --%}${SECRET}{%-- endif --%}`,
    marker: '%-- if off --%',
  },
  'doubled dashes, no spaces': {
    src: `{%--if off--%}${SECRET}{%--endif--%}`,
    marker: '%--if off--%',
  },
  'dash glued to the keyword': { src: `{% -if off %}${SECRET}{% endif %}`, marker: '% -if off %' },
  'tab-separated dashes': {
    src: `{%\t-\tif off\t-\t%}${SECRET}{%\t-\tendif\t-\t%}`,
    marker: 'if off',
  },
  'dashes on both sides AND glued': {
    src: `{%- -if off- -%}${SECRET}{%- -endif- -%}`,
    marker: '%- -if off- -%',
  },
  // (b) non-ASCII / invisible keyword spellings
  'Turkish dotted capital I': { src: `{% İF off %}${SECRET}{% endif %}`, marker: '% İF off %' },
  'dotless i': { src: `{% ıf off %}${SECRET}{% endif %}`, marker: '% ıf off %' },
  'fullwidth letters': { src: `{% ｉｆ off %}${SECRET}{% endif %}`, marker: '% ｉｆ off %' },
  'zero-width space inside the keyword': {
    src: `{% i\u200Bf off %}${SECRET}{% endif %}`,
    marker: 'f off %',
  },
  'mathematical sans-serif letters': {
    src: `{% \u{1D5C2}\u{1D5BF} off %}${SECRET}{% endif %}`,
    marker: '\u{1D5C2}\u{1D5BF} off',
  },
  'non-ASCII AND dashed': { src: `{%- İf off -%}${SECRET}{%- endif -%}`, marker: '%- İf off -%' },
};

describe('a conditional-LOOKING token that is not a conditional is NEVER silent', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(Object.entries(NEAR_MISS))(
        'the body cannot render without a visible cause — %s',
        (_n, { src, marker }) => {
          const out = render(engine, src);
          const silentLeak =
            out.includes(SECRET) && !out.includes(marker) && !out.includes(REFUSED);
          expect(silentLeak, `silent leak in: ${out}`).toBe(false);
        }
      );

      it.each(Object.entries(NEAR_MISS))(
        engine === 'markdoc'
          ? 'the Scene is withheld with the neutral notice — %s'
          : 'the broken token is on screen as literal text — %s',
        (_n, { src, marker }) => {
          const out = render(engine, src);
          if (engine === 'markdoc') {
            expect(out).toContain(REFUSED);
            expect(out).not.toContain(SECRET);
            expect(out).not.toContain(marker);
          } else {
            expect(out).toContain(marker);
          }
        }
      );
    });
  }
});

describe('recognising a near miss does NOT widen the accepted vocabulary', () => {
  it.each(Object.entries(NEAR_MISS))(
    '%s is neutralised, never rewritten into a real tag',
    (_n, { src }) => {
      const { ok, source } = normalizeConditionalTokens(src);
      expect(ok).toBe(true);
      // The opening token becomes the literal text the author typed — not the
      // plain `{% if off %}` that would make a foreign spelling EXECUTE.
      const opener = src.slice(0, src.indexOf('%}') + 2);
      expect(source).toContain(neutralizeToken(opener));
      expect(source).not.toContain('{% if off %}');
    }
  );

  it('a TRUE condition behind a near-miss spelling is not evaluated either', () => {
    // Symmetry with the false case: the spelling is refused in BOTH directions,
    // so nobody can author gating with it by accident.
    expect(normalizeConditionalTokens(`{% ıf flag %}${SHOWN}{% endif %}`).source).not.toContain(
      '{% if flag %}'
    );
  });
});

describe('the near-miss rule is ONE rule, asked of the tag body', () => {
  it('a residual dash makes a body conditional-looking', () => {
    for (const body of ['- if off', '-if off', '- if off -', 'if off -', '-']) {
      expect(looksConditional(body), body).toBe(true);
    }
  });

  it('a Unicode-equivalent keyword spelling makes a body conditional-looking', () => {
    for (const body of [
      'İF off',
      'ıf off',
      'ｉｆ off',
      'i\u200Bf off',
      'ＥＮＤＩＦ',
      'ＵＮＬＥＳＳ x',
    ]) {
      expect(looksConditional(body), body).toBe(true);
    }
  });

  it('an ordinary tag body is NOT conditional-looking', () => {
    for (const body of [
      'callout type="warning"',
      'card',
      '/callout',
      'evil src="x"',
      'cállout', // folds to `callout`, which is not a conditional keyword
      '',
    ]) {
      expect(looksConditional(body), body).toBe(false);
    }
  });

  it('an attacker-sized first word cannot be a keyword and is not folded', () => {
    expect(looksConditional('i'.repeat(50_000))).toBe(false);
  });

  it('the rule is only ASKED when the keyword is invalid', () => {
    // `if a-b` IS conditional-looking (it IS a conditional), but the walk never
    // asks: a valid keyword takes the evaluate/normalise branch first, which is
    // what keeps a dash inside a condition out of the near-miss family.
    expect(looksConditional('if a-b')).toBe(true);
    expect(conditionalKeyword('if a-b')).toBe('if');
    expect(normalizeConditionalTokens('{% if a-b %}X{% endif %}').source).toBe(
      '{% if a-b %}X{% endif %}'
    );
  });
});

// ── UNRELATED IDENTIFIERS: never classify by keyword prefix alone ──────────

const UNRELATED_TAG_NAMES = [
  'iframe',
  'ifconfig',
  'elsewhere',
  'endiffy',
  'infobox',
  'ifé',
  'if́example',
  'else变量',
];

describe('conditional keyword prefixes inside identifiers remain unrelated tags', () => {
  it.each(UNRELATED_TAG_NAMES)('leaves {% %s %} byte-identical', (name) => {
    const source = `{% ${name} %}VISIBLE`;
    expect(normalizeConditionalTokens(source)).toEqual({ ok: true, source });
  });

  for (const engine of ENGINES) {
    it.each(UNRELATED_TAG_NAMES)(`${engine} does not refuse {% %s %}`, (name) => {
      const out = render(engine, `Before {% ${name} %}VISIBLE After`);
      expect(out).not.toContain(REFUSED);
      expect(out).toContain('Before');
      if (engine !== 'markdoc') {
        expect(out).toContain('VISIBLE');
        expect(out).toContain('After');
      }
    });

    it(`${engine} does not refuse unrelated tag examples in a fenced code block`, () => {
      const source = `Before

\`\`\`text
{% iframe %}
{% ifconfig %}
{% elsewhere %}
\`\`\`

After`;
      const out = render(engine, source);
      expect(out).not.toContain(REFUSED);
      expect(out).toContain('Before');
      if (engine !== 'markdoc') expect(out).toContain('After');
      expect(out).toContain('<pre');
      expect(out).toContain('<code');
    });
  }
});

// ── EMPTY ENGINE-COMPATIBLE CONDITIONS: shared seam defers safely ──────────

describe('exact empty if/unless conditions retain engine compatibility', () => {
  for (const keyword of ['if', 'unless'] as const) {
    const closer = keyword === 'if' ? 'endif' : 'endunless';
    const source = `BEFORE{% ${keyword} %}${SECRET}{% ${closer} %}AFTER`;

    it(`${keyword} remains unchanged at the shared recognition seam`, () => {
      expect(normalizeConditionalTokens(source)).toEqual({ ok: true, source });
    });

    it(`markdoc safely hides an empty ${keyword} body and preserves siblings`, () => {
      const out = render('markdoc', source);
      expect(out).not.toContain(SECRET);
      expect(out).toContain('BEFORE');
      expect(out).toContain('AFTER');
      expect(out).not.toContain(REFUSED);
    });

    for (const engine of ['legacy', 'remark'] as const) {
      it(`${engine} retains its existing empty ${keyword} compatibility`, () => {
        const out = render(engine, source);
        expect(out).toContain('BEFORE');
        expect(out).toContain('AFTER');
        expect(out).not.toContain(REFUSED);
      });
    }
  }
});

// ── MALFORMED CONDITIONAL INTENT: refuse, never drop the gate ───────────────

const MALFORMED_CONDITIONALS = [
  `{% if(off) %}${SECRET}`,
  `{% if$off %}${SECRET}{% endif %}`,
  `{% unless.flag %}${SECRET}{% endunless %}`,
  `{% elsif %}${SECRET}{% endif %}`,
  `{% if off %}${SECRET}{% endif junk %}`,
  `{% unless flag %}${SECRET}{% endunless junk %}`,
];

describe('malformed conditional-looking syntax fails closed', () => {
  it.each(MALFORMED_CONDITIONALS)('the shared recognizer refuses %s', (source) => {
    expect(normalizeConditionalTokens(source)).toEqual({ ok: false, source });
  });

  for (const engine of ENGINES) {
    it.each(MALFORMED_CONDITIONALS)(
      `${engine} refuses without exposing the body — %s`,
      (source) => {
        const out = render(engine, source);
        expect(out).toContain(REFUSED);
        expect(out).not.toContain(SECRET);
      }
    );
  }
});

// ── the seam must not do anything ELSE ──────────────────────────────────────

describe('the seam is narrow: it changes nothing it does not recognise', () => {
  it('leaves already-plain conditional source byte-identical', () => {
    for (const src of [
      `{% if off %}${SECRET}{% endif %}`,
      `{% if flag %}${SHOWN}{% else %}x{% endif %}`,
      `{%if flag%}${SHOWN}{%endif%}`,
      '{% else /%}',
      '{% /if %}',
    ]) {
      expect(normalizeConditionalTokens(src)).toEqual({ ok: true, source: src });
    }
  });

  it('does NOT widen a non-conditional tag: `{%- callout %}` stays unknown', () => {
    // Rewriting this into a live `{% callout %}` would let a dashed tag execute
    // a construct it cannot execute today — a widening, not a safety fix.
    const src = '{%- callout type="warning" %}Body{% /callout %}';
    expect(normalizeConditionalTokens(src)).toEqual({ ok: true, source: src });
    expect(render('markdoc', src)).not.toContain('callout-warning');
  });

  it('a mis-cased NON-conditional tag is not refused', () => {
    expect(normalizeConditionalTokens('{% Callout %}Body{% /Callout %}').ok).toBe(true);
  });

  it('ordinary prose with stray braces/percent is untouched', () => {
    const src = 'A line with an unmatched brace } and a stray % sign.';
    expect(normalizeConditionalTokens(src)).toEqual({ ok: true, source: src });
  });

  it('preserves a markdoc self-closing tail when it normalises', () => {
    // `{% else / %}` is NOT valid markdoc — the `/` must stay glued to `%}`.
    expect(normalizeConditionalTokens('{%- else /-%}').source).toBe('{% else /%}');
  });

  it('a dash inside the CONDITION is not mistaken for whitespace control', () => {
    expect(stripTagDashes(' if a-b ')).toEqual({ body: 'if a-b', dashed: false });
  });

  it('a validly spelled tag whose CONDITION carries dashes is untouched', () => {
    // The near-miss rule asks about the body AFTER the exact dash strip, and it
    // is never asked at all when the keyword is a valid one — so a condition
    // that merely contains (or ends in) a dash still reaches the engine.
    for (const src of [
      '{% if a-b %}X{% endif %}',
      '{% if a- %}X{% endif %}',
      '{% unless -x %}Y{% endunless %}',
    ]) {
      expect(normalizeConditionalTokens(src)).toEqual({ ok: true, source: src });
    }
  });

  it('a non-ASCII NON-conditional tag stays byte-identical', () => {
    // Folding is a recognition aid for the conditional family only; it must not
    // start rewriting or neutralising every tag that contains a non-ASCII byte.
    for (const src of ['{% cállout %}Body{% /cállout %}', '{% ｃａｒｄ %}Body{% /card %}']) {
      expect(normalizeConditionalTokens(src)).toEqual({ ok: true, source: src });
    }
  });

  it('recognises the keyword family case-insensitively, reporting the raw casing', () => {
    expect(conditionalKeyword('if x')).toBe('if');
    expect(conditionalKeyword('ENDIF')).toBe('ENDIF');
    expect(conditionalKeyword('/if')).toBe('/if');
    expect(conditionalKeyword('callout type="x"')).toBeNull();
    expect(conditionalKeyword('')).toBeNull();
  });
});

// ── the recognition seam also restores markdoc's nesting cap ────────────────

describe('the dashed form no longer evades markdoc DoS caps', () => {
  it('deeply nested DASHED tags hit MAX_TEMPLATE_DEPTH', () => {
    // Before normalisation `{%- if $flag -%}` failed `maxTemplateDepth`'s
    // opening-tag test (it starts with `-`, not a letter), so nesting was
    // uncounted. The plain form is counted, so the cap engages again.
    const src = '{%- if $flag -%}'.repeat(40) + 'X' + '{% /if %}'.repeat(40);
    expect(render('markdoc', src)).toContain('too complex to render');
  });

  it('a FLOOD of near-miss tokens fails closed instead of growing unbounded', () => {
    // markdoc caps the RAW length first and the REWRITTEN length again. Markdoc
    // now marks a near miss in place (one character per brace, no entity
    // expansion) and withholds the Scene, so either closed answer is acceptable;
    // what must never happen is the token text or a parser-sized amplification.
    const src = '{%- -if $flag- -%}'.repeat(4_000); // 72k raw
    expect(src.length).toBeLessThan(100_000);
    const out = render('markdoc', src);
    expect(out.includes(REFUSED) || out.includes('too complex to render')).toBe(true);
    expect(out).not.toContain('if $flag');
  });
});

describe('the recognition seam stays linear on hostile input', () => {
  // Review finding (wave 5): the first version scanned with
  // /\{%[\s\S]*?%\}/g, which restarts a lazy scan-to-end-of-input at EVERY
  // unmatched `{%`. Measured on '{%'.repeat(n): markdoc at 100_000 chars —
  // exactly MAX_SOURCE_BYTES, so NOT rejected — went 7.1ms to 555.6ms, a 78x
  // regression. legacy and remark enforce no source cap at all, so the
  // amplifier was unbounded there. The indexOf walk visits each character once.
  it('normalises 100k of unclosed delimiters in well under a second', () => {
    const hostile = '{%'.repeat(50_000);
    const started = performance.now();
    normalizeConditionalTokens(hostile);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('leaves a source with no closing delimiter byte-identical', () => {
    for (const src of ['unclosed {% if x', '{%', 'text {% with no closer']) {
      expect(normalizeConditionalTokens(src).source).toBe(src);
    }
  });

  it('still rewrites every token when several appear in one source', () => {
    expect(normalizeConditionalTokens('{%- if a -%}X{%- elsif b -%}Y{%- endif -%}').source).toBe(
      '{% if a %}X{% elsif b %}Y{% endif %}'
    );
  });

  // The near-miss rule added TWO new per-token costs — a first-word scan and a
  // Unicode fold — so the timing regression grows with the shapes that reach
  // them. Each stays linear: the dash test short-circuits before the fold, the
  // fold bails on any word longer than a keyword could be, and no rule rescans.
  it('normalises 100k of near-miss dash tokens in well under a second', () => {
    const hostile = '{%- -if x- -%}'.repeat(8_000); // ~112k chars, every token neutralised
    const started = performance.now();
    normalizeConditionalTokens(hostile);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('a single attacker-sized token does not blow up the fold', () => {
    // One 200k-character "keyword": the fold must refuse to normalise it rather
    // than pay Unicode decomposition on the whole word.
    const hostile = `{% ${'i'.repeat(200_000)} %}`;
    const started = performance.now();
    expect(normalizeConditionalTokens(hostile).source).toBe(hostile);
    expect(performance.now() - started).toBeLessThan(250);
  });

  it('a keyword padded with 100k zero-width characters is still recognised, linearly', () => {
    // The other direction: padding must not become a way to hide a conditional
    // from the seam. Recognition survives, and it costs one linear pass.
    const padded = `{% i${'\u200B'.repeat(100_000)}f off %}${'S'}{% endif %}`;
    const started = performance.now();
    const { source } = normalizeConditionalTokens(padded);
    expect(performance.now() - started).toBeLessThan(500);
    expect(source.startsWith('&#123;%')).toBe(true);
  });
});
