import { describe, it, expect } from 'vitest';
import { remarkParser } from './remark';
import { safeEvaluate, truthy, allVarsResolve } from '../logic/evaluate';
import { sanitizeHtml } from '../sanitize';
import { escapeHtml } from '../templating/render';
import type { MarkupContext } from './parser';
import type { EvalContext } from '../logic/types';

// Reconstruct the exact MarkupContext the registry hands the variant (see
// parser.ts makeMarkupContext). Built with relative imports so vitest doesn't
// need the `@/` alias that parser.ts uses. Bindings route through the real
// sandbox (safeEvaluate) and the real DOMPurify sink (sanitizeHtml).
const render = (src: string, vars: Record<string, unknown> = {}): string => {
  const ec: EvalContext = { vars };
  const ctx: MarkupContext = {
    eval: ec,
    evaluate: (node, fallback = null) => safeEvaluate(node, ec, fallback),
    truthy,
    varsResolve: (node) => allVarsResolve(node, ec),
    escape: escapeHtml,
    sanitize: sanitizeHtml,
  };
  return remarkParser.render(src, ctx);
};

describe('remark variant — markdown structure', () => {
  it('renders headings and emphasis', () => {
    const out = render('# Title\n\nsome **bold** text');
    expect(out).toContain('<h1');
    expect(out).toContain('Title');
    expect(out).toContain('<strong>bold</strong>');
  });

  it('renders [[ ]] wiki links as anchors', () => {
    const out = render('See [[SOC Floor]] now');
    expect(out).toContain('<a');
    expect(out).toContain('href="#/page/soc_floor"');
    expect(out).toContain('SOC Floor');
  });

  it('renders [[Page|Alias]] with the alias as link text', () => {
    const out = render('[[Real Page|Click here]]');
    expect(out).toContain('href="#/page/real_page"');
    expect(out).toContain('Click here');
  });
});

describe('remark variant — interpolation through the sandbox', () => {
  it('interpolates a binding value', () => {
    expect(render('Score: {{ score }}', { score: 30 })).toContain('Score: 30');
  });

  it('applies allow-listed filters', () => {
    expect(render('{{ name | upper }}', { name: 'ada' })).toContain('ADA');
  });

  it('resolves proto-safe dot-paths (pollution attempt yields nothing)', () => {
    expect(render('{{ _visits.soc }}', { _visits: { soc: 2 } })).toContain('2');
    expect(render('x{{ __proto__.polluted }}y')).toContain('xy');
  });

  it('renders if / elsif / else conditionals', () => {
    const tpl = '{% if a %}A{% elsif b %}B{% else %}C{% endif %}';
    expect(render(tpl, { a: false, b: true })).toContain('B');
    expect(render(tpl, { a: false, b: false })).toContain('C');
  });
});

describe('remark variant — security (untrusted content + values)', () => {
  it('strips raw HTML in the source (fail closed at remark-rehype + sink)', () => {
    const out = render('Hi <script>alert(1)</script> there');
    expect(out.toLowerCase()).not.toContain('<script');
    expect(out).toContain('Hi');
  });

  it('escapes interpolated values — no XSS via state', () => {
    const out = render('{{ evil }}', { evil: '<img src=x onerror=alert(1)>' });
    // The value is entity-escaped to inert text — no live <img>/handler is emitted.
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('never evaluates a value as logic/markup engine', () => {
    // A value that looks like a template/expression stays inert text.
    const out = render('{{ payload }}', { payload: '{{ 7*7 }}' });
    expect(out).not.toContain('49');
    expect(out).toContain('7*7');
  });
});
