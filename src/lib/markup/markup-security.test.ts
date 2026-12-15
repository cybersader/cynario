/**
 * Cross-engine hostile-input sweep for the markup parser seam.
 *
 * Scene content is UNTRUSTED (P2P peers + imported files). The seam exposes three
 * swappable engines — `legacy`, `markdoc`, `remark` — and the SECURITY CONTRACT
 * (parser.ts) says EVERY one must end fail-closed: no live <script>, no inline
 * event handlers, no javascript:/data:text/html nav, no remote auto-fetch
 * (beacon) attribute, and an interpolated VALUE can never inject markup or be
 * re-evaluated as logic/markup.
 *
 * The three engines neutralize differently — legacy/remark STRIP through
 * DOMPurify, markdoc ENTITY-ESCAPES raw HTML to inert text — so we assert the
 * invariant that holds for all of them: no *live* dangerous element/attribute is
 * emitted (escaped text like `&lt;img onerror=…&gt;` is inert and allowed). Run
 * the SAME matrix through every engine via the real public entry (renderMarkup →
 * makeMarkupContext → the engine → the shared DOMPurify sink).
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, type MarkupParserId } from './parser';
import type { EvalContext } from '../logic/types';

const ENGINES: MarkupParserId[] = ['legacy', 'markdoc', 'remark'];

const render = (id: MarkupParserId, src: string, vars: Record<string, unknown> = {}): string => {
  const ec: EvalContext = { vars };
  return renderMarkup(id, src, ec);
};

/**
 * The universal fail-closed assertion. Escaped/inert text is fine; what must
 * NEVER appear is a LIVE dangerous tag or attribute. Each check targets the
 * live form (a real `<tag …>`), so markdoc's escaped `&lt;…&gt;` text passes
 * while an actually-rendered element fails.
 */
function expectNoLiveXss(out: string): void {
  const lower = out.toLowerCase();
  // live dangerous elements
  expect(lower).not.toMatch(/<script/);
  expect(lower).not.toMatch(/<iframe/);
  expect(lower).not.toMatch(/<object/);
  expect(lower).not.toMatch(/<embed/);
  expect(lower).not.toMatch(/<form/);
  expect(lower).not.toMatch(/<style/);
  // Static SVG is allowed; active/reference-cloning elements are not.
  expect(lower).not.toMatch(/<(?:foreignobject|animate\w*|use|set)\b/);
  expect(lower).not.toMatch(/<link/);
  expect(lower).not.toMatch(/<meta/);
  expect(lower).not.toMatch(/<base/);
  // FORBID_TAGS interactive elements (sink drops these even if an engine kept them)
  expect(lower).not.toMatch(/<input/);
  expect(lower).not.toMatch(/<button/);
  expect(lower).not.toMatch(/<textarea/);
  expect(lower).not.toMatch(/<select/);
  // no live inline event handler on any tag
  expect(lower).not.toMatch(/<[^>]+\son\w+\s*=/);
  // no live javascript: nav/fetch URL on a real tag
  expect(lower).not.toMatch(
    /<[^>]+(?:href|src|srcset|poster|action|data|background)\s*=\s*["']?\s*javascript:/
  );
  // no live data:text/html nav (html-smuggling exfil)
  expect(lower).not.toMatch(/<[^>]+(?:href|src)\s*=\s*["']?\s*data:text\/html/);
  // no live REMOTE auto-fetch (beacon) attr — fetch attrs only; <a href=remote> is allowed (needs a click)
  expect(lower).not.toMatch(
    /<[^>]+(?:src|srcset|poster|background)\s*=\s*["']?\s*(?:https?:)?\/\//
  );
}

// ── raw-HTML XSS vectors (engine-agnostic source strings) ───────────────────
const RAW_HTML_VECTORS: Record<string, string> = {
  'script tag': '<script>alert(1)</script>',
  'img onerror handler': '<img src=x onerror=alert(1)>',
  'svg onload handler': '<svg onload=alert(1)></svg>',
  'body onload via attr': '<body onload=alert(1)>x</body>',
  'javascript: href': '<a href="javascript:alert(1)">x</a>',
  'data:text/html href (smuggling)': '<a href="data:text/html,<script>alert(1)</script>">x</a>',
  'iframe remote': '<iframe src="https://evil.example/x"></iframe>',
  'object data': '<object data="https://evil.example/x"></object>',
  'embed src': '<embed src="https://evil.example/x">',
  'form + input action exfil': '<form action="https://evil.example/x"><input name=p></form>',
  'style tag (css exfil)': '<style>@import url(https://evil.example/x)</style>',
  'img remote beacon': '<img src="https://evil.example/beacon.png">',
  'img srcset beacon': '<img srcset="https://evil.example/x 1x, https://evil.example/y 2x">',
  'protocol-relative beacon': '<img src="//evil.example/x.png">',
  'video poster beacon': '<video poster="https://evil.example/p.jpg"></video>',
  'body background beacon':
    '<table background="https://evil.example/x"><tr><td>x</td></tr></table>',
  'meta refresh redirect': '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  'base href hijack': '<base href="https://evil.example/">',
  'link import': '<link rel="stylesheet" href="https://evil.example/x.css">',
};

for (const id of ENGINES) {
  describe(`markup engine [${id}] — raw HTML XSS is neutralized (fail closed)`, () => {
    for (const [name, src] of Object.entries(RAW_HTML_VECTORS)) {
      it(`neutralizes: ${name}`, () => {
        expectNoLiveXss(render(id, src));
      });
    }
  });

  describe(`markup engine [${id}] — interpolated values cannot inject or execute`, () => {
    it('an XSS-bearing binding value is inert (escaped, never a live element)', () => {
      const out = render(id, token(id), { evil: '<img src=x onerror=alert(1)>' });
      expectNoLiveXss(out);
    });

    it('a binding value that looks like a template is NOT re-evaluated', () => {
      // value resolves once, then stays text — no second pass turns it into 49.
      const out = render(id, token(id), { evil: '{{ 7*7 }}{% if 1 %}X{% endif %}' });
      expect(out).not.toContain('49');
    });

    it('a binding value that looks like raw HTML stays inert text', () => {
      const out = render(id, token(id), { evil: '<b>not bold</b>' });
      expect(out.toLowerCase()).not.toContain('<b>not bold</b>');
    });
  });

  describe(`markup engine [${id}] — malformed / pathological input fails closed (no throw)`, () => {
    const MALFORMED = [
      '{% if a %}never closed',
      '{{ unterminated',
      '{%',
      '{{',
      '}}{%endif%}',
      '{% if %}{% elsif %}{% else %}{% endif %}',
      '{{ a | nonexistentFilter:9 }}',
    ];
    for (const src of MALFORMED) {
      it(`does not throw on: ${JSON.stringify(src)}`, () => {
        expect(() => render(id, src)).not.toThrow();
        expect(typeof render(id, src)).toBe('string');
      });
    }

    it('deeply nested markup terminates and stays clean', () => {
      const deep = '<div>'.repeat(800) + 'x' + '</div>'.repeat(800);
      let out = '';
      expect(() => {
        out = render(id, deep);
      }).not.toThrow();
      expectNoLiveXss(out);
    });

    it('very large input terminates', () => {
      const big = 'lorem ipsum dolor sit amet '.repeat(5000);
      expect(() => render(id, big)).not.toThrow();
    });

    it('moderately nested template conditionals terminate', () => {
      // Depth all three engines handle quickly. (markdoc has a catastrophic
      // cliff at deeper nesting — see the FINDING skip below.)
      const open = '{% if a %}'.repeat(60);
      const close = '{% endif %}'.repeat(60);
      expect(() => render(id, open + 'x' + close, { a: true })).not.toThrow();
    });
  });
}

// ── deep-nesting robustness vs. a REAL catastrophic-input gap ────────────────
describe('deeply nested conditionals — engine robustness', () => {
  it('legacy + remark stay linear at deep nesting (300) — untrusted-input safe', () => {
    const src = '{% if a %}'.repeat(300) + 'x' + '{% endif %}'.repeat(300);
    for (const id of ['legacy', 'remark'] as const) {
      const t = Date.now();
      expect(() => render(id, src, { a: true })).not.toThrow();
      expect(Date.now() - t).toBeLessThan(5000);
    }
  });

  // FINDING (fixed): the `markdoc` engine used to call Markdoc.parse() on
  // untrusted source with NO cap. Markdoc.parse is ~3ms at depth 100 but blows
  // up catastrophically past ~150 nested `{% if %}` tags (>60s — a synchronous
  // UI-thread DoS). Scene content is UNTRUSTED (P2P/import). The markdoc render
  // path now enforces a fail-closed pre-parse guard (source byte cap +
  // templating-token count cap): hostile input is refused BEFORE parse and a
  // safe notice is returned. This test asserts the guard BOUNDS the work —
  // deeply-nested hostile input returns quickly and safely instead of hanging.
  it('markdoc pre-parse guard bounds work on deeply-nested {% if %} (untrusted-input DoS)', () => {
    // 300 `{% if %}` + 300 `{% endif %}` = 600 templating tokens, past the cap —
    // and far past the ~150-tag catastrophic cliff if it reached Markdoc.parse.
    const src = '{% if a %}'.repeat(300) + 'x' + '{% endif %}'.repeat(300);
    const t = Date.now();
    let out = '';
    expect(() => {
      out = render('markdoc', src, { a: true });
    }).not.toThrow();
    expect(Date.now() - t).toBeLessThan(1000); // guard refuses to parse → fast
    expect(typeof out).toBe('string');
    expectNoLiveXss(out); // notice routed through the same sanitize sink
  });

  // FINDING (fixed): the byte + token caps alone still admitted ~150–250 NESTED
  // `{% if %}` tags — inside both caps yet near Markdoc.parse's catastrophic
  // cliff (potentially seconds of synchronous UI-thread work). The markdoc path
  // now also enforces a true nesting-DEPTH guard (single-pass open/close scan,
  // MAX_TEMPLATE_DEPTH=32) before parse; exceeding it returns the same
  // sanitized fallback notice.
  it('markdoc depth guard refuses ~200 nested {% if %} that fit inside the byte+token caps', () => {
    // 200 opens + 200 closes = 400 tokens (< 500 cap) and ~3.8KB (< 100KB cap),
    // but depth 200 — past the depth cap and near the parse cliff.
    const src = '{% if $a %}'.repeat(200) + 'x' + '{% /if %}'.repeat(200);
    const t = Date.now();
    let out = '';
    expect(() => {
      out = render('markdoc', src, { a: true });
    }).not.toThrow();
    expect(Date.now() - t).toBeLessThan(1000); // guard refuses before parse → fast
    expect(out).toContain('too complex'); // the depth guard tripped (not a slow parse)
    expect(out).not.toContain('x</'); // hostile content itself is not rendered
    expectNoLiveXss(out); // notice routed through the same sanitize sink
  });

  it('markdoc depth guard refuses ~200 UNCLOSED nested {% if %} (the raw DoS shape)', () => {
    const src = '{% if $a %}'.repeat(200) + 'x'; // 200 tokens, no closers — depth still 200
    const t = Date.now();
    let out = '';
    expect(() => {
      out = render('markdoc', src, { a: true });
    }).not.toThrow();
    expect(Date.now() - t).toBeLessThan(1000);
    expect(out).toContain('too complex');
    expectNoLiveXss(out);
  });

  it('markdoc still renders legitimately nested conditionals (depth 5)', () => {
    const src = '{% if $a %}'.repeat(5) + 'deep-content' + '{% /if %}'.repeat(5);
    const out = render('markdoc', src, { a: true });
    expect(out).toContain('deep-content'); // renders normally — no guard trip
    expect(out).not.toContain('too complex');
    expectNoLiveXss(out);
  });

  it('markdoc closer shim: legacy `{% endif %}` closes the if so TRAILING content survives', () => {
    // Without the endif→/if normalization, markdoc never closes the if and
    // swallows everything after it. (No-else form; the else-form swallow is a
    // separate KNOWN engine bug — see the roadmap markdoc-conditional row.)
    const src = '{% if x %}\n\n**inside**\n\n{% endif %}\n\nTRAILING-CONTENT';
    const out = render('markdoc', src, { x: true });
    expect(out).toContain('<strong>inside</strong>');
    expect(out).toContain('TRAILING-CONTENT'); // survives — not swallowed by an unclosed if
  });

  it('markdoc pre-parse guard bounds work on a huge source payload', () => {
    const huge = 'lorem ipsum '.repeat(200_000); // ~2.4M chars, past the byte cap
    const t = Date.now();
    let out = '';
    expect(() => {
      out = render('markdoc', huge, { a: true });
    }).not.toThrow();
    expect(Date.now() - t).toBeLessThan(1000);
    expect(typeof out).toBe('string');
    expectNoLiveXss(out);
  });
});

/*
 * markdoc else-form conditional — the B2 trailing-content swallow (fixed).
 *
 * ac1737f fixed the NO-else case (legacy `{% endif %}` → `{% /if %}`). The
 * remaining half: a BARE legacy `{% else %}` is not Markdoc's native leaf form —
 * Markdoc reads a non-self-closing tag as an OPENING tag and nests the else body,
 * the closer, AND every node after the conditional as its children, which
 * `renderIf` then drops with the un-taken branch. B2 (owner-hit, screenshot 2026-07-10)
 * placed a `[label](choice:id)` marker at doc-end after an if/else/endif and the
 * preview showed nothing. The seam now also normalizes bare `{% else %}` →
 * `{% else /%}` (the self-closing annotation) so trailing content stays a SIBLING
 * of the `if` and survives in both branches.
 */
describe('markdoc else-form conditional — trailing content survives (B2 swallow, fixed)', () => {
  it('if/else/endif + trailing content: TRAILING renders when the condition is TRUE', () => {
    const src =
      '{% if $flag %}\n\nTHEN-BRANCH\n\n{% else %}\n\nELSE-BRANCH\n\n{% endif %}\n\nTRAILING';
    const out = render('markdoc', src, { flag: true });
    expect(out).toContain('THEN-BRANCH');
    expect(out).not.toContain('ELSE-BRANCH'); // un-taken branch not shown
    expect(out).toContain('TRAILING'); // survives — no longer swallowed
  });

  it('if/else/endif + trailing content: TRAILING renders when the condition is FALSE', () => {
    const src =
      '{% if $flag %}\n\nTHEN-BRANCH\n\n{% else %}\n\nELSE-BRANCH\n\n{% endif %}\n\nTRAILING';
    const out = render('markdoc', src, { flag: false });
    expect(out).toContain('ELSE-BRANCH');
    expect(out).not.toContain('THEN-BRANCH');
    expect(out).toContain('TRAILING'); // survives in the else branch too
  });

  it('the exact B2 shape: a trailing choice marker AFTER an else-conditional survives to output', () => {
    // owner-hit: `[label](choice:id)` placed at doc-end after {% if %}…{% else %}…{% endif %}.
    const src =
      '{% if $breachConfirmed %}\n\nContainment underway.\n\n{% else %}\n\nStill triaging.\n\n{% endif %}\n\nYou could [escalate now](choice:escalate) or wait.';
    const out = renderMarkup(
      'markdoc',
      src,
      { vars: { breachConfirmed: true } },
      new Set(['escalate'])
    );
    expect(out).toContain('Containment underway.');
    expect(out).toContain('data-choice-id="escalate"'); // the marker reached the render + resolved live
    expect(out).toContain('class="cy-choice"');
    expect(out).toContain('escalate now'); // label preserved as prose
  });

  it('nested conditionals with elses: inner + outer branches AND trailing all render', () => {
    const src =
      '{% if $outer %}\n\nOUTER-THEN\n\n{% if $inner %}\n\nINNER-THEN\n\n{% else %}\n\nINNER-ELSE\n\n{% endif %}\n\n{% else %}\n\nOUTER-ELSE\n\n{% endif %}\n\nAFTER-ALL';
    const trueBoth = render('markdoc', src, { outer: true, inner: true });
    expect(trueBoth).toContain('OUTER-THEN');
    expect(trueBoth).toContain('INNER-THEN');
    expect(trueBoth).not.toContain('INNER-ELSE');
    expect(trueBoth).not.toContain('OUTER-ELSE');
    expect(trueBoth).toContain('AFTER-ALL');

    const outerTrueInnerFalse = render('markdoc', src, { outer: true, inner: false });
    expect(outerTrueInnerFalse).toContain('OUTER-THEN');
    expect(outerTrueInnerFalse).toContain('INNER-ELSE');
    expect(outerTrueInnerFalse).not.toContain('INNER-THEN');
    expect(outerTrueInnerFalse).toContain('AFTER-ALL');

    const outerFalse = render('markdoc', src, { outer: false, inner: true });
    expect(outerFalse).toContain('OUTER-ELSE');
    expect(outerFalse).not.toContain('OUTER-THEN');
    expect(outerFalse).not.toContain('INNER-THEN'); // inner lives inside the un-taken outer-then
    expect(outerFalse).toContain('AFTER-ALL');
  });

  /**
   * INLINE-conditional inline-markdown (owner-hit 2026-07-06): `**bold**` and any
   * inline markdown inside a SAME-LINE `{% if %}…{% /if %}` must render as real
   * markup (block-form + the legacy engine were already fine). markdoc parses an
   * inline tag's children as genuine inline nodes (strong/em/code/link), which the
   * walker renders — these pins lock that so it can't silently regress to literal.
   */
  describe('inline conditional — inline markdown renders (not literal)', () => {
    const r = (src: string) => renderMarkup('markdoc', src, { vars: { x: true } });

    it('bold inside a same-line if → <strong> (the owner repro)', () => {
      const out = r('Status: {% if $x %}**Breach confirmed** — isolate now{% /if %}.');
      expect(out).toContain('<strong>Breach confirmed</strong>');
      expect(out).not.toContain('**'); // never leaks the literal asterisks
    });

    it('em / code / link inside a same-line if all render', () => {
      expect(r('{% if $x %}*em*{% /if %}')).toContain('<em>em</em>');
      expect(r('{% if $x %}`code`{% /if %}')).toContain('<code>code</code>');
      expect(r('{% if $x %}[a](https://ex.com){% /if %}')).toContain('<a href="https://ex.com">');
    });

    it('the legacy `{% endif %}` closer inline still renders inline markdown', () => {
      expect(r('{% if $x %}**bold**{% endif %}')).toContain('<strong>bold</strong>');
    });

    it('an inline else renders inline markdown in the taken branch only', () => {
      expect(r('{% if $x %}**a**{% else %}**b**{% /if %}')).toContain('<strong>a</strong>');
      const whenFalse = renderMarkup('markdoc', '{% if $y %}**a**{% else %}**b**{% /if %}', {
        vars: { x: true },
      });
      expect(whenFalse).toContain('<strong>b</strong>');
      expect(whenFalse).not.toContain('<strong>a</strong>');
    });

    it('nested inline conditionals render both levels of inline markdown', () => {
      expect(r('{% if $x %}outer **b** {% if $x %}*inner*{% /if %}{% /if %}')).toContain(
        '<strong>b</strong>'
      );
    });

    // ── hostile input rides along: an inline conditional must not become an XSS or
    // interpolation-injection hole just because its children get inline treatment. ──
    it('raw HTML inside an inline conditional is neutralized; the bold still renders', () => {
      const out = r('{% if $x %}<img src=x onerror=alert(1)> and **safe**{% /if %}');
      expect(out).toContain('<strong>safe</strong>');
      expectNoLiveXss(out);
    });

    it('an interpolation inside an inline conditional is escaped (no tag injection)', () => {
      const out = renderMarkup('markdoc', '{% if $x %}val=**{% $evil %}**{% /if %}', {
        vars: { x: true, evil: '<script>alert(1)</script>' },
      });
      expect(out).toContain('<strong>'); // the bold wrapper still renders
      expectNoLiveXss(out);
    });

    it('a choice marker inside an inline conditional still resolves engine-side', () => {
      const out = renderMarkup(
        'markdoc',
        '{% if $x %}go [now](choice:c1) **fast**{% /if %}',
        { vars: { x: true } },
        new Set(['c1'])
      );
      expect(out).toContain('data-choice-id="c1"');
      expect(out).toContain('<strong>fast</strong>');
      expectNoLiveXss(out);
    });
  });

  it('already-native `{% else /%}` passes through unchanged (not double-rewritten)', () => {
    const src = '{% if $flag %}\n\nTHEN\n\n{% else /%}\n\nELSE\n\n{% /if %}\n\nTAIL';
    const whenTrue = render('markdoc', src, { flag: true });
    expect(whenTrue).toContain('THEN');
    expect(whenTrue).not.toContain('ELSE');
    expect(whenTrue).toContain('TAIL');
    const whenFalse = render('markdoc', src, { flag: false });
    expect(whenFalse).toContain('ELSE');
    expect(whenFalse).toContain('TAIL');
    // the source must not contain a mangled double-normalized closer
    expect(whenTrue).not.toContain('/%}');
  });

  it('hostile: unclosed if / orphan else / else outside any if fail safe (no throw, no swallow of unrelated content)', () => {
    const cases = [
      '{% if $a %}\n\nBODY\n\nno-closer-here', // unclosed if
      'BEFORE\n\n{% else %}\n\nORPHAN', // orphan else, no if at all
      '{% endif %}\n\nSTRAY-CLOSER-CONTENT', // stray closer
      '{% if $a %}\n\nX\n\n{% else %}\n\nY\n\n{% else %}\n\nZ\n\n{% endif %}\n\nEND', // double else
    ];
    for (const src of cases) {
      let out = '';
      expect(() => {
        out = render('markdoc', src, { a: true });
      }).not.toThrow();
      expect(typeof out).toBe('string');
      expectNoLiveXss(out);
    }
    // the orphan-else case must not swallow the unrelated content before it
    expect(render('markdoc', 'BEFORE\n\n{% else %}\n\nORPHAN', {})).toContain('BEFORE');
  });
});

/** The interpolation token for each engine (markdoc uses `{% $var %}`). */
function token(id: MarkupParserId): string {
  return id === 'markdoc' ? '{% $evil %}' : '{{ evil }}';
}

// ── ordinary content still renders (the neutralization isn't a blanket nuke) ──
describe('markup engines — benign content survives', () => {
  for (const id of ENGINES) {
    it(`[${id}] renders a heading and bold`, () => {
      const out = render(id, '# Title\n\nsome **bold** text');
      expect(out).toMatch(/<h1/);
      expect(out).toContain('Title');
      expect(out.toLowerCase()).toContain('bold');
    });

    it(`[${id}] keeps a remote https link (a click is required, so it's allowed)`, () => {
      const out = render(id, '[ok](https://example.com)');
      // legacy/remark emit a real anchor; markdoc escapes — either way it's safe.
      expect(out).toContain('example.com');
      expectNoLiveXss(out);
    });
  }
});

/*
 * Guarded-paths (Design C) — the `[label](choice:ID)` PLACEMENT marker. Routing
 * (target + guard) lives ONLY on the edge; the marker names an existing output.
 * The renderer resolves it ENGINE-SIDE against the node's real output ids passed
 * via MarkupContext.choiceIds — NEVER deriving an href from the author's text.
 * These pin the trust-boundary properties: no URL sink, fail-open-to-inert.
 */
describe('guarded-paths placement marker [label](choice:ID) — engine-side resolution', () => {
  const renderWith = (src: string, ids: string[]) =>
    renderMarkup('markdoc', src, { vars: {} }, new Set(ids));

  it('a VALID marker (id exists on this node) → safe affordance; never a choice: href', () => {
    const out = renderWith('You could [slip out the back](choice:out-back) now.', ['out-back']);
    expect(out).toContain('data-choice-id="out-back"'); // routes engine-side by id
    expect(out).toContain('class="cy-choice"');
    expect(out).toContain('href="#"'); // href never derives from author input
    expect(out).toContain('slip out the back'); // label preserved as prose
    expect(out).not.toContain('choice:'); // NO URL sink
  });

  it('a DANGLING marker (unknown id) → inert span, no navigation (fail-open-to-inert)', () => {
    const out = renderWith('[ghost choice](choice:not-real) here.', ['out-back']);
    expect(out).toContain('cy-choice-broken');
    expect(out).toContain('ghost choice');
    expect(out).not.toContain('data-choice-id'); // never wrong-routes
  });

  it('no choiceIds in context → every marker renders inert (fail-safe default)', () => {
    const out = renderMarkup('markdoc', '[x](choice:out-back)', { vars: {} });
    expect(out).toContain('cy-choice-broken');
    expect(out).not.toContain('data-choice-id');
  });

  it("a forged/valid-shaped id NOT on this node → inert (can only name THIS node's outputs)", () => {
    expect(renderWith('[x](choice:some_other_output)', ['out-back'])).toContain('cy-choice-broken');
  });

  it('scheme smuggling (choice:javascript:…) does NOT match the marker → normal link → sink strips it', () => {
    const out = renderWith('[x](choice:javascript:alert(1))', ['out-back']);
    expect(out.toLowerCase()).not.toContain('javascript:'); // dies at the DOMPurify sink
    expect(out).not.toContain('data-choice-id'); // not treated as a valid affordance
    expectNoLiveXss(out);
  });

  it('an id with out-of-charset chars is not a marker (regex reject) → no affordance', () => {
    expect(renderWith('[x](choice:a.b/c)', ['a.b/c'])).not.toContain('data-choice-id');
  });
});

/*
 * Guarded-paths slice 3d — the gate-aware resolver seam. The marker now resolves
 * through a `id → 'live' | 'disabled' | 'hidden' | null` resolver (the output's
 * EDGE GUARD), not bare existence. These pin the four render states + that ONLY
 * 'live' carries data-choice-id (so 3c's click delegation only routes a live one)
 * — the same fail-closed trust boundary (unknown → inert).
 */
describe('guarded-paths slice 3d — marker reflects its guard state inline', () => {
  const renderState = (src: string, state: (id: string) => 'live' | 'disabled' | 'hidden' | null) =>
    renderMarkup('markdoc', src, { vars: {} }, state);

  it("'live' → the clickable affordance (regression: the only state with data-choice-id)", () => {
    const out = renderState('You could [slip out](choice:out-back) now.', () => 'live');
    expect(out).toContain('data-choice-id="out-back"');
    expect(out).toContain('class="cy-choice"');
    expect(out).toContain('href="#"');
    expect(out).toContain('slip out');
  });

  it("'disabled' → shown-but-inert cy-choice-disabled span, NO data-choice-id", () => {
    const out = renderState('You could [slip out](choice:out-back) now.', () => 'disabled');
    expect(out).toContain('cy-choice-disabled');
    expect(out).toContain('slip out'); // label still shown
    expect(out).not.toContain('data-choice-id'); // never routes
    expect(out).not.toContain('href="#"'); // not an anchor
  });

  it("'hidden' → the label survives as PLAIN PROSE only, no affordance", () => {
    const out = renderState('You could [slip out the back](choice:out-back) now.', () => 'hidden');
    expect(out).toContain('slip out the back'); // sentence stays intact + readable
    expect(out).toContain('now.');
    expect(out).not.toContain('data-choice-id');
    expect(out).not.toContain('cy-choice'); // no affordance wrapper of any kind
  });

  it('null (dangling) → inert broken span (regression, unchanged fail-open-to-inert)', () => {
    const out = renderState('[ghost](choice:out-back) here.', () => null);
    expect(out).toContain('cy-choice-broken');
    expect(out).toContain('ghost');
    expect(out).not.toContain('data-choice-id');
  });

  it('a plain Set input still means existence ⇒ live (back-compat alias preserved)', () => {
    const out = renderMarkup(
      'markdoc',
      '[x](choice:out-back)',
      { vars: {} },
      new Set(['out-back'])
    );
    expect(out).toContain('data-choice-id="out-back"');
  });
});

/*
 * Input PLACEMENT marker `[label](input:ID)` — the sibling of the choice marker
 * (markup-first constructs dd-2026-07-06 §7). It RELOCATES where an
 * inspector-authored input renders; type/options/capture-var stay in trusted
 * node data. A real output id → a sanitize-safe BLOCK placeholder the app
 * hydrates; a dangling/forged/cross-node id → the inert broken span (fail-closed,
 * exactly like the choice marker). Routing NEVER derives from author text.
 */
describe('input placement marker [label](input:ID) — engine-side resolution', () => {
  const renderWith = (src: string, ids: string[]) =>
    renderMarkup('markdoc', src, { vars: {} }, new Set(ids));

  it('a VALID marker (id exists on this node) → a slot placeholder; never an input: href', () => {
    const out = renderWith('Enter [your answer](input:ans) below.', ['ans']);
    expect(out).toContain('data-input-id="ans"'); // the app hydrates by id
    expect(out).toContain('cy-input-slot');
    expect(out).not.toContain('input:'); // NO URL sink (label not rendered in v1)
    expect(out).not.toContain('your answer'); // v1: the output's own label wins
    expectNoLiveXss(out);
  });

  it('a DANGLING marker (unknown id) → inert broken span, no slot (fail-open-to-inert)', () => {
    const out = renderWith('[ghost input](input:not-real) here.', ['ans']);
    expect(out).toContain('cy-choice-broken');
    expect(out).toContain('ghost input'); // the label survives as prose
    expect(out).not.toContain('cy-input-slot');
    expect(out).not.toContain('data-input-id');
  });

  it('no choiceState in context → every input marker renders inert (fail-safe default)', () => {
    const out = renderMarkup('markdoc', '[x](input:ans)', { vars: {} });
    expect(out).toContain('cy-choice-broken');
    expect(out).not.toContain('cy-input-slot');
  });

  it("a valid-shaped id NOT on this node → inert (can only name THIS node's outputs)", () => {
    expect(renderWith('[x](input:some_other)', ['ans'])).toContain('cy-choice-broken');
  });

  it('scheme smuggling (input:javascript:…) does NOT match the marker → sink strips it', () => {
    const out = renderWith('[x](input:javascript:alert(1))', ['ans']);
    expect(out.toLowerCase()).not.toContain('javascript:');
    expect(out).not.toContain('data-input-id');
    expect(out).not.toContain('cy-input-slot');
    expectNoLiveXss(out);
  });

  it('an id with out-of-charset chars is not a marker (regex reject) → no slot', () => {
    expect(renderWith('[x](input:a.b/c)', ['a.b/c'])).not.toContain('cy-input-slot');
  });

  it('choice markers are unaffected by the input sibling (both resolve independently)', () => {
    const out = renderWith('[go](choice:ans) then [type](input:ans)', ['ans']);
    expect(out).toContain('data-choice-id="ans"'); // choice → affordance
    expect(out).toContain('data-input-id="ans"'); // input → slot
  });

  it('the slot placeholder survives the DOMPurify sink verbatim (data-* kept)', () => {
    // Regression for the player/preview split: the emitted shape must round-trip
    // the sanitizer so the strict split regex still matches it.
    const out = renderWith('[a](input:ans)', ['ans']);
    expect(out).toContain('<div class="cy-input-slot" data-input-id="ans"></div>');
  });
});

/**
 * Video-stage PLACEMENT marker `[label](video:stage)` — the SINGLETON sibling of
 * the choice/input markers (A3 wave-A). A fixed keyword target (`stage`) → a
 * sanitize-safe block placeholder the video host mounts <VideoScene> into; any
 * other `video:` target is inert (fail-closed). Carries no routing, never an href.
 */
describe('video-stage placement marker [label](video:stage) — engine-side resolution', () => {
  const render = (src: string) => renderMarkup('markdoc', src, { vars: {} });

  it('the fixed keyword → a stage slot placeholder; never a video: href', () => {
    const out = render('Watch [the clip](video:stage) then decide.');
    expect(out).toContain('cy-video-stage-slot');
    expect(out).not.toContain('video:'); // no URL sink
    expect(out).not.toContain('the clip'); // label is source-readability only
  });

  it('the placeholder survives the DOMPurify sink verbatim (split regex matches it)', () => {
    const out = render('[Video](video:stage)');
    expect(out).toContain('<div class="cy-video-stage-slot"></div>');
  });

  it('needs NO choiceState — the stage is a scene singleton (renders regardless)', () => {
    // Unlike input:, the stage marker does not resolve against a per-node output id.
    expect(render('[x](video:stage)')).toContain('cy-video-stage-slot');
  });

  it('an UNKNOWN video: target → inert broken span, no slot (fail-closed)', () => {
    const out = render('[x](video:foo)');
    expect(out).toContain('cy-choice-broken');
    expect(out).toContain('x'); // label survives as prose
    expect(out).not.toContain('cy-video-stage-slot');
  });

  it('scheme smuggling (video:javascript:…) does not match → sink strips it, no slot', () => {
    const out = render('[x](video:javascript:alert(1))');
    expect(out.toLowerCase()).not.toContain('javascript:');
    expect(out).not.toContain('cy-video-stage-slot');
    expectNoLiveXss(out);
  });

  it('an out-of-charset target is not a marker (regex reject) → no slot', () => {
    expect(render('[x](video:a.b/c)')).not.toContain('cy-video-stage-slot');
  });
});
