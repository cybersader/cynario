/**
 * WITHHOLD + WARN for the Markdoc engine.
 *
 * Whenever Markdoc would print a conditional-family tag as literal prose (a
 * hidden character in the opener, infix `and`/`or`, a near-miss spelling, an
 * orphan closer), the participant sees the shared neutral notice instead of
 * the Scene body: no gated text and no tag source. The author gets an editor
 * warning (`markdocTagIssues`) naming the tag and its location.
 *
 * Legitimate Markdoc output is byte-identical, and code spans / fences that
 * contain `{%` keep rendering as code.
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, resolveTextBindings, resolveTextBindingSurfaces } from './parser';
import { markdocTagIssues, markdocTextTagIssues, markdocTextWithholds } from './markdoc';
import { parseDeckTemplate, resolveDeckTemplate } from '@/lib/slides/parseDeck';
import { REFUSAL_NOTICE_TEXT } from '@/lib/templating/conditionalTokens';
import type { EvalContext } from '@/lib/logic/types';

const REFUSED = 'could not be rendered safely';
const SECRET = 'SECRET';
const VARS = { a: true, b: true, off: false, flag: true, name: 'Ada' };
const ctx = (): EvalContext => ({ vars: { ...VARS } });
const md = (src: string): string => renderMarkup('markdoc', src, ctx());
const decode = (html: string): string =>
  html
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#123;/g, '{')
    .replace(/&#125;/g, '}')
    .replace(/&#37;/g, '%');

/** The withheld answer: notice present, no gated body, no tag source. */
function expectWithheld(src: string, tagText: string): void {
  const out = md(src);
  expect(out, src).toContain(REFUSED);
  expect(out, src).not.toContain(SECRET);
  expect(decode(out), src).not.toContain('{%');
  expect(decode(out), src).not.toContain(tagText);
}

describe('invisible characters in a conditional opener are withheld', () => {
  const INVISIBLE: Record<string, string> = {
    'ZWSP inside the keyword': '\u200B',
    'word joiner inside the keyword': '\u2060',
    'BOM inside the keyword': '\uFEFF',
    'soft hyphen inside the keyword': '\u00AD',
    'zero-width non-joiner inside the keyword': '\u200C',
  };
  it.each(Object.entries(INVISIBLE))('%s', (_n, ch) => {
    expectWithheld(`Intro\n\n{% i${ch}f off %}${SECRET}{% endif %}`, 'off');
  });

  it('ZWSP right after the opener delimiter', () => {
    expectWithheld(`{%\u200B if off %}${SECRET}{% endif %}`, 'if off');
  });

  it('ZWSP between the opener braces, with and without a closer', () => {
    expectWithheld(`{\u200B% if off %}${SECRET}{% endif %}`, 'if off');
    expectWithheld(`{\u200B% if off %}${SECRET}`, 'if off');
  });
});

describe('infix and/or is withheld and NOT added as syntax', () => {
  it.each([
    ['and', `{% if $a and $b %}${SECRET}{% endif %}`],
    ['or', `{% if $a or $b %}${SECRET}{% endif %}`],
    ['mixed', `{% if $a and $b or $off %}${SECRET}{% endif %}`],
  ])('infix %s', (_n, src) => {
    expectWithheld(src, 'and');
    expect(decode(md(src))).not.toContain(' or ');
  });

  it('one bad block among good ones withholds the whole Scene', () => {
    const src = [
      '{% if $flag %}Good{% endif %}',
      '',
      `{% if $a and $b %}${SECRET}{% endif %}`,
      '',
      'Tail',
    ].join('\n');
    const out = md(src);
    expect(out).toContain(REFUSED);
    expect(out).not.toContain('Good');
    expect(out).not.toContain('Tail');
    expect(out).not.toContain(SECRET);
  });

  it('native Markdoc and() still works (the supported spelling)', () => {
    expect(md(`{% if and($a, $b) %}YES{% endif %}`)).toContain('YES');
    expect(md(`{% if and($a, $off) %}YES{% endif %}`)).not.toContain('YES');
  });
});

describe('nested and else branches', () => {
  it('a broken conditional nested inside a good one is withheld', () => {
    expectWithheld(`{% if $flag %}A{% if $a and $b %}${SECRET}{% endif %}B{% endif %}`, 'and');
  });

  it('a broken conditional inside an else branch is withheld', () => {
    expectWithheld(
      `{% if $off %}X{% else %}{% i\u200Bf $off %}${SECRET}{% endif %}{% endif %}`,
      'f $off'
    );
  });

  it('a good nested if/else keeps rendering the taken branch', () => {
    const out = md(`{% if $flag %}{% if $off %}NO{% else %}YES{% endif %}{% endif %}`);
    expect(out).toContain('YES');
    expect(out).not.toContain('NO');
    expect(out).not.toContain(REFUSED);
  });
});

describe('legitimate Markdoc output is unchanged', () => {
  it.each([
    ['a plain conditional', '{% if $flag %}Shown{% endif %}\n\nAfter', '<p>Shown</p>'],
    ['a false conditional', '{% if $off %}Hidden{% endif %}\n\nAfter', '<p>After</p>'],
    ['an interpolation', 'Hello {% $name %}.', 'Hello Ada.'],
    ['a non-conditional unknown tag', '{% iframe /%}\n\nText', 'Text'],
  ])('%s', (_n, src, expected) => {
    const out = md(src);
    expect(out).toContain(expected);
    expect(out).not.toContain(REFUSED);
    expect(markdocTagIssues(src)).toEqual([]);
  });

  it('a legitimate conditional renders byte-identically across calls', () => {
    const src = '# T\n\n{% if $flag %}**Bold** body{% else %}no{% endif %}\n\n- item';
    const out = md(src);
    expect(out).toBe(md(src));
    expect(out).toContain('<strong>Bold</strong> body');
    expect(out).not.toContain(REFUSED);
  });

  it('a backslash-escaped literal tag is still the supported literal', () => {
    const out = md('Write \\{% if x %\\} for a literal tag.');
    expect(decode(out)).toContain('{% if x %}');
    expect(out).not.toContain(REFUSED);
  });
});

describe('code spans and fences containing {% keep rendering as code', () => {
  it('an inline code span shows the tag exactly', () => {
    const out = md('Use `{% if $a and $b %}` carefully.');
    expect(out).toContain('<code>');
    expect(decode(out)).toContain('{% if $a and $b %}');
    expect(out).not.toContain(REFUSED);
  });

  it('a code span with a mis-cased tag shows the tag exactly', () => {
    const out = md('Type `{% If x %}` to see.');
    expect(decode(out)).toContain('{% If x %}');
    expect(out).not.toContain(REFUSED);
  });

  it('a fenced block shows the tags exactly', () => {
    const src = '```\n{% if $a or $b %}\nbody\n{% endif %}\n```\n';
    const out = md(src);
    expect(out).toContain('<pre');
    expect(decode(out)).toContain('{% if $a or $b %}');
    expect(out).not.toContain(REFUSED);
    expect(markdocTagIssues(src)).toEqual([]);
  });
});

describe('the author warning names the bad tag and its location', () => {
  it('infix and: token, offsets, and 1-based line', () => {
    const src = `Intro\n\n{% if $a and $b %}${SECRET}{% endif %}`;
    const issues = markdocTagIssues(src);
    expect(issues.length).toBeGreaterThan(0);
    const [first] = issues;
    expect(first.token).toBe('{% if $a and $b %}');
    expect(first.line).toBe(3);
    expect(src.slice(first.from, first.to)).toBe(first.token);
    expect(first.reason).toBe('unreadable-condition');
  });

  it('a hidden character is reported with its offsets', () => {
    const src = `{\u200B% if off %}${SECRET}{% endif %}`;
    const issues = markdocTagIssues(src);
    expect(issues.length).toBeGreaterThan(0);
    const hidden = issues.find((i) => i.from === 0);
    expect(hidden, JSON.stringify(issues)).toBeDefined();
    expect(hidden!.line).toBe(1);
  });

  it('a ZWSP keyword is reported on its own line', () => {
    const src = `Line one\n\nLine three\n\n{% i\u200Bf off %}${SECRET}{% endif %}`;
    const issues = markdocTagIssues(src);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.line >= 5)).toBe(true);
    expect(src.slice(issues[0].from, issues[0].to)).toBe(issues[0].token);
  });

  it('reports nothing for a Scene that renders normally', () => {
    expect(markdocTagIssues('Plain text')).toEqual([]);
    expect(markdocTagIssues('{% if $flag %}ok{% endif %}')).toEqual([]);
    expect(markdocTagIssues('Use `{% if $a and $b %}` here.')).toEqual([]);
  });
});

describe('Markdoc text surfaces (titles, labels) are withheld per surface', () => {
  it('a conditional-family token in a text surface is withheld', () => {
    for (const text of [
      `Title {% if $off %}${SECRET}{% endif %}`,
      `Title {% i\u200Bf $off %}${SECRET}`,
      `Title {\u200B% if x %}`,
    ]) {
      expect(markdocTextWithholds(text), text).toBe(true);
      expect(resolveTextBindings('markdoc', text, ctx()), text).toBe(REFUSAL_NOTICE_TEXT);
    }
  });

  it('interpolation and plain text still resolve', () => {
    expect(resolveTextBindings('markdoc', 'Hi {% $name %}', ctx())).toBe('Hi Ada');
    expect(resolveTextBindings('markdoc', 'Plain', ctx())).toBe('Plain');
    expect(markdocTextWithholds('Escaped \\{% if x %\\}')).toBe(false);
  });

  it('withholding keeps the surface count', () => {
    const out = resolveTextBindingSurfaces(
      'markdoc',
      ['ok', `{% if $a and $b %}${SECRET}{% endif %}`, 'Hi {% $name %}'],
      ctx()
    );
    expect(out).toEqual(['ok', REFUSAL_NOTICE_TEXT, 'Hi Ada']);
  });
});

// Review finding: blank-looking characters OTHER than Default_Ignorable ones.
// Zs spaces are whitespace to Markdoc INSIDE a tag (legitimate), but split the
// `{%` delimiter; U+2800 (Braille blank) is not whitespace anywhere.
describe('blank-looking characters that split or hide an opener are withheld', () => {
  const BLANK: Record<string, string> = {
    NBSP: ' ',
    'hair space': ' ',
    'Braille blank': '⠀',
    'ideographic space': '　',
    'ASCII space': ' ',
    tab: '\t',
  };
  it.each(Object.entries(BLANK))('%s between the braces of opener and closer', (_n, ch) => {
    const src = `{${ch}% if off %}${SECRET}{${ch}% /if %}`;
    expectWithheld(src, 'if off');
    const issues = markdocTagIssues(src);
    expect(issues.length, JSON.stringify(issues)).toBeGreaterThan(0);
    expect(issues[0].from).toBe(0);
    expect(src.slice(issues[0].from, issues[0].to)).toBe(issues[0].token);
  });

  it('Braille blank right after `{%` (not whitespace to Markdoc) is withheld', () => {
    const src = `{%⠀if off %}${SECRET}{%⠀/if %}`;
    expectWithheld(src, 'if off');
    expect(markdocTagIssues(src).length).toBeGreaterThan(0);
  });

  it('Zs whitespace INSIDE a well-formed tag is still legitimate Markdoc', () => {
    for (const ch of [' ', '　', ' ']) {
      const src = `{%${ch}if $flag${ch}%}ok{% /if %}`;
      expect(md(src)).toBe(md('{% if $flag %}ok{% /if %}'));
      expect(markdocTagIssues(src)).toEqual([]);
    }
  });

  it('a spaced brace pair in honest prose that is not a tag still renders', () => {
    expect(md('Discount { % off } today')).not.toContain(REFUSED);
    expect(markdocTagIssues('Discount { % off } today')).toEqual([]);
  });
});

// Review finding: text surfaces must be code-aware and their withhold warned.
describe('Markdoc text surfaces keep code spans and fences as code', () => {
  it('a code span or fence with `{%` is not withheld', () => {
    const span = 'Use `{% if $a %}` syntax';
    const fence = '```\n{% if $a %}\nx\n{% /if %}\n```';
    const brokenInCode = 'Use `{% if $a and $b %}` and `{⠀% if x %}`';
    for (const text of [span, fence, brokenInCode]) {
      expect(markdocTextWithholds(text), text).toBe(false);
      expect(resolveTextBindings('markdoc', text, ctx()), text).not.toBe(REFUSAL_NOTICE_TEXT);
      expect(markdocTextTagIssues(text), text).toEqual([]);
    }
  });

  it('a conditional outside code in the same surface still withholds', () => {
    expect(markdocTextWithholds('Use `{% if $a %}` or {% if $off %}SECRET{% /if %}')).toBe(true);
    expect(markdocTextWithholds('{ % if off %}SECRET')).toBe(true);
  });

  it('the review Slides deck: code slide renders, gated slide is withheld and warned', () => {
    const deck =
      '# Syntax\n\nUse `{% if $a %}` to gate.\n\n---\n\n# Two\n\n{% if $off %}SECRET{% /if %}';
    const out = resolveDeckTemplate(
      parseDeckTemplate(deck),
      (source) => resolveTextBindings('markdoc', source, ctx()),
      (surfaces) => resolveTextBindingSurfaces('markdoc', surfaces, ctx())
    );
    const bodies = out.slides.flatMap((s) => s.stack.map((sub) => JSON.stringify(sub)));
    expect(bodies[0]).toContain('{% if $a %}');
    expect(bodies[0]).not.toContain(REFUSAL_NOTICE_TEXT);
    expect(bodies[1]).toContain(REFUSAL_NOTICE_TEXT);
    expect(bodies[1]).not.toContain(SECRET);
    const issues = markdocTextTagIssues(deck);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.line >= 9)).toBe(true);
    expect(issues.map((i) => i.token)).toContain('{% if $off %}');
    expect(issues[0].reason).toBe('text-surface-condition');
  });
});
