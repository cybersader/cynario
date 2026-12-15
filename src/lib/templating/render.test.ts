import { describe, it, expect } from 'vitest';
import { applyTemplate, encodeMarkdownLiteral, renderContent } from './render';
import type { EvalContext } from '../logic/types';

const ctx = (vars: Record<string, unknown>): EvalContext => ({ vars });

describe('applyTemplate — interpolation & filters', () => {
  it('interpolates a value', () => {
    expect(applyTemplate('Score: {{ score }}', ctx({ score: 30 }))).toBe('Score: 30');
  });
  it('applies allow-listed filters', () => {
    expect(applyTemplate('{{ name | upper }}', ctx({ name: 'ada' }))).toBe('ADA');
    expect(applyTemplate('{{ score | round:1 }}', ctx({ score: 3.14159 }))).toBe('3.1');
    expect(applyTemplate('{{ missing | default:none }}', ctx({}))).toBe('none');
  });
  it('ignores unknown filters (never executes them)', () => {
    expect(applyTemplate('{{ x | constructor }}', ctx({ x: 'safe' }))).toBe('safe');
  });
  it('resolves dot-paths, proto-safe', () => {
    expect(applyTemplate('{{ _visits.soc }}', ctx({ _visits: { soc: 2 } }))).toBe('2');
    expect(applyTemplate('{{ __proto__.polluted }}', ctx({}))).toBe('');
  });
  it('passes text through untouched when no tokens', () => {
    expect(applyTemplate('# Title\n\nplain', ctx({}))).toBe('# Title\n\nplain');
  });
});

describe('encodeMarkdownLiteral', () => {
  it('round-trips whitespace, Unicode, and syntax as exact structure-neutral text', () => {
    const value = `    leading  repeated spaces\tand tabs

# heading
- list
*em* [link](https://example.com) ![image](/x.png)
<script>x</script>
é 😀 trailing   `;
    const encoded = encodeMarkdownLiteral(value);
    const document = new DOMParser().parseFromString(renderContent(encoded, ctx({})), 'text/html');

    expect(document.body.firstElementChild?.textContent).toBe(value);
    expect(document.querySelectorAll('pre, code, a, img, h1, ul, ol, em, script')).toHaveLength(0);
    expect(encoded).toContain('leading');
    for (const structural of [
      '    ',
      '\t',
      '\n',
      '[link]',
      '# heading',
      '- list',
      '<script',
      '😀',
    ]) {
      expect(encoded).not.toContain(structural);
    }
  });

  it('stays linear for a large whitespace-and-punctuation-heavy value', () => {
    const value = '    # [x](https://example.com) 😀\n'.repeat(4_000);
    const started = performance.now();
    const encoded = encodeMarkdownLiteral(value);

    expect(performance.now() - started).toBeLessThan(500);
    expect(encoded.length).toBeGreaterThan(value.length);
    expect(encoded).toContain('example');
  });
});

describe('applyTemplate — conditionals', () => {
  it('if / else on truthiness', () => {
    const tpl = '{% if passed %}You passed{% else %}Try again{% endif %}';
    expect(applyTemplate(tpl, ctx({ passed: true }))).toBe('You passed');
    expect(applyTemplate(tpl, ctx({ passed: false }))).toBe('Try again');
  });
  it('elsif chain', () => {
    const tpl = '{% if a %}A{% elsif b %}B{% else %}C{% endif %}';
    expect(applyTemplate(tpl, ctx({ a: false, b: true }))).toBe('B');
    expect(applyTemplate(tpl, ctx({ a: false, b: false }))).toBe('C');
  });
  it('unless', () => {
    const tpl = '{% unless alarm %}calm{% endunless %}';
    expect(applyTemplate(tpl, ctx({ alarm: false }))).toBe('calm');
    expect(applyTemplate(tpl, ctx({ alarm: true }))).toBe('');
  });
  it('nested conditionals', () => {
    const tpl = '{% if a %}[{% if b %}both{% else %}a-only{% endif %}]{% endif %}';
    expect(applyTemplate(tpl, ctx({ a: true, b: true }))).toBe('[both]');
    expect(applyTemplate(tpl, ctx({ a: true, b: false }))).toBe('[a-only]');
    expect(applyTemplate(tpl, ctx({ a: false }))).toBe('');
  });
});

describe('renderContent — security (untrusted values + markdown)', () => {
  it('HTML-escapes interpolated values (no injection via state)', () => {
    const out = applyTemplate('{{ evil }}', ctx({ evil: '<img src=x onerror=alert(1)>' }));
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });
  it('full pipeline sanitizes raw HTML in the content too', () => {
    const out = renderContent('Hi {{ name }} <script>alert(1)</script>', ctx({ name: 'Ada' }));
    expect(out).toContain('Ada');
    expect(out.toLowerCase()).not.toContain('<script');
  });
  it('renders ordinary markdown after templating', () => {
    const out = renderContent('# {{ title }}', ctx({ title: 'Briefing' }));
    expect(out).toContain('<h1');
    expect(out).toContain('Briefing');
  });
});
