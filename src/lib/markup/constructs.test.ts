/**
 * STATIC CONSTRUCT registry — render-layer unit + dispatch pins (markup-first
 * constructs C1). Two properties matter most:
 *   1. `callout` is BYTE-IDENTICAL to the pre-registry hardcoded render — the
 *      generalization must not shift a single character of existing output.
 *   2. every construct escapes its attrs (a hostile `type`/`tone` can never
 *      inject) and the markdoc tag allow-list is registry-derived + fail-closed.
 * We assert both at the unit level (STATIC_CONSTRUCTS[tag].render) AND through
 * the real public entry (renderMarkup → the markdoc engine → the DOMPurify sink).
 */
import { describe, it, expect } from 'vitest';
import { STATIC_CONSTRUCTS, STATIC_CONSTRUCT_TAGS } from './constructs';
import { renderMarkup } from './parser';
import type { MarkupContext } from './parser';
import type { EvalContext } from '../logic/types';

/** A stub context exercising the render contract: escape + $var resolution. */
function stubCtx(vars: Record<string, unknown> = {}): MarkupContext {
  const escape = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return {
    eval: { vars },
    evaluate: (node) => {
      const n = node as { var?: string };
      return n && typeof n === 'object' && 'var' in n ? (vars[n.var as string] ?? null) : null;
    },
    truthy: (v) => !!v,
    varsResolve: (node) => {
      const n = node as { var?: string };
      return n && typeof n === 'object' && 'var' in n
        ? Object.prototype.hasOwnProperty.call(vars, n.var as string)
        : true;
    },
    escape,
    sanitize: (h) => h,
  };
}

describe('STATIC_CONSTRUCTS — the registry shape', () => {
  it('exposes callout + card, and the tag list mirrors the map keys', () => {
    expect(STATIC_CONSTRUCT_TAGS).toEqual(['callout', 'card']);
    expect(STATIC_CONSTRUCTS.callout.tag).toBe('callout');
    expect(STATIC_CONSTRUCTS.card.tag).toBe('card');
  });
});

describe('callout render — byte-identical to the pre-registry output', () => {
  const ctx = stubCtx({ dynType: 'warning' });

  it('default type is "note", emitted exactly as before', () => {
    expect(STATIC_CONSTRUCTS.callout.render(undefined, 'BODY', ctx)).toBe(
      '<div class="callout callout-note">BODY</div>'
    );
    expect(STATIC_CONSTRUCTS.callout.render({}, 'BODY', ctx)).toBe(
      '<div class="callout callout-note">BODY</div>'
    );
  });

  it('an explicit type is used verbatim', () => {
    expect(STATIC_CONSTRUCTS.callout.render({ type: 'warning' }, 'x', ctx)).toBe(
      '<div class="callout callout-warning">x</div>'
    );
  });

  it('a $var type resolves through the sandbox (same attrValue behavior)', () => {
    const varAttr = { $$mdtype: 'Variable', path: ['dynType'] };
    expect(STATIC_CONSTRUCTS.callout.render({ type: varAttr }, 'x', ctx)).toBe(
      '<div class="callout callout-warning">x</div>'
    );
  });

  it('a hostile type attr is escaped, never injected', () => {
    const out = STATIC_CONSTRUCTS.callout.render(
      { type: 'x"><script>alert(1)</script>' },
      'y',
      ctx
    );
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
    // the quote that would break out of class="" is escaped too
    expect(out).toContain('callout-x&quot;&gt;');
  });
});

describe('card render — minimal bordered surface, escaped tone', () => {
  const ctx = stubCtx();

  it('default tone is "plain"', () => {
    expect(STATIC_CONSTRUCTS.card.render(undefined, 'BODY', ctx)).toBe(
      '<div class="card card-plain">BODY</div>'
    );
  });

  it('an explicit tone is used verbatim', () => {
    expect(STATIC_CONSTRUCTS.card.render({ tone: 'plain' }, 'x', ctx)).toBe(
      '<div class="card card-plain">x</div>'
    );
  });

  it('a hostile tone attr is escaped, never injected', () => {
    const out = STATIC_CONSTRUCTS.card.render(
      { tone: 'x"><img src=x onerror=alert(1)>' },
      'y',
      ctx
    );
    expect(out).not.toMatch(/<img/i);
    expect(out).toContain('&lt;img');
    expect(out).toContain('card-x&quot;&gt;');
  });
});

// ── dispatch through the real markdoc engine (allow-list + fail-closed) ──────
const render = (src: string, vars: Record<string, unknown> = {}) => {
  const ec: EvalContext = { vars };
  return renderMarkup('markdoc', src, ec);
};

describe('markdoc dispatch — registry drives the tag allow-list', () => {
  it('a registered {% callout %} renders (existing behavior preserved)', () => {
    const out = render('{% callout type="warning" %}\nBe **careful**.\n{% /callout %}');
    expect(out).toContain('callout callout-warning');
    expect(out).toContain('<strong>careful</strong>');
  });

  it('a registered {% card %} renders as a bordered surface', () => {
    const out = render('{% card %}\nGrouped **content**.\n{% /card %}');
    expect(out).toContain('class="card card-plain"');
    expect(out).toContain('<strong>content</strong>');
  });

  it('{% card tone="plain" %} renders the tone class', () => {
    expect(render('{% card tone="plain" %}\nx\n{% /card %}')).toContain('card card-plain');
  });

  it('an UNREGISTERED tag is dropped (fail-closed — no output leaks)', () => {
    const out = render('{% whatever %}\nsecret **body**\n{% /whatever %}');
    expect(out).not.toContain('whatever');
    expect(out).not.toContain('<strong>body</strong>'); // children dropped with the tag
  });

  it('a hostile construct attr through the full pipe is inert (escaped + sink)', () => {
    const out = render('{% callout type="x><script>alert(1)</script>" %}\nz\n{% /callout %}');
    expect(out.toLowerCase()).not.toContain('<script>');
  });
});
