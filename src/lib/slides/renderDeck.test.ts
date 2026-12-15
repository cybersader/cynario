/**
 * Slide-deck renderer — the iframe srcdoc must make ZERO external requests.
 *
 * Stock reveal.js themes (simple/night/league) ship `@import`s pulling weights
 * from fonts.googleapis.com/gstatic.com. Air-gapped, and once the app's CSP
 * drops those hosts, those requests silently fail — decks fall back to a
 * random system font instead of Cynario's own Inter/JetBrains Mono. The fix:
 * strip the imports at generation time (generate-reveal-assets.mjs) and point
 * every theme at the self-hosted `public/fonts/*.woff2` faces instead. See
 * knowledge-base/01-working/dd-2026-07-11-container-distribution-design.md §6.
 */
import { describe, it, expect } from 'vitest';
import type { EvalContext } from '@/lib/logic/types';
import { resolveTextBindingSurfaces, resolveTextBindings } from '@/lib/markup/parser';
import { parseDeck, parseDeckTemplate, resolveDeckTemplate } from './parseDeck';
import type { SlidesPosition } from './presenterAdapter';
import { renderDeckHtml, renderDeckSurfaceHtml, serializeInlineScriptJson } from './renderDeck';
import { CONTROLLED_REVEAL_SCRIPT, REVEAL_JS, availableThemes, themeCss } from './revealAssets';
import { BRIEFING_THEME_CSS } from './briefingTheme';
import { BRIEFING_SYNTHETIC_DECK, BRIEFING_SYNTHETIC_SURFACES } from './briefingDemo';
import { SLIDES_DESIGN_GUIDANCE } from './authoringGuide';

const DECK = parseDeck('# Slide one\n\n---\n\n# Slide two\n\nSome content.');

describe('briefing-v1 portable semantic preset', () => {
  const source = `---\ntheme: briefing-v1\n---\n<p class="briefing-kicker">Synthetic exercise</p>\n<h1>Keep the decision clear</h1>\n<p class="briefing-lead">A readable account.</p>\n<div class="briefing-grid"><div class="briefing-card"><h3>Compare</h3><p>Two reversible actions.</p></div></div>\n<aside class="briefing-callout briefing-callout--evidence"><strong>Evidence</strong><p>Recorded observation.</p></aside>\n<aside class="briefing-callout briefing-callout--risk">Uncertainty remains.</aside>\n<ol class="briefing-timeline"><li>Observe</li><li>Decide</li></ol>\n<p style="color:red" onclick="alert(1)">No authored CSS</p>`;
  it('retains the frozen semantic vocabulary without authored styles or active handlers', () => {
    const doc = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(parseDeck(source), { horizontal: 0, vertical: 0 }),
      'text/html'
    );
    for (const name of [
      'briefing-kicker',
      'briefing-lead',
      'briefing-grid',
      'briefing-card',
      'briefing-callout',
      'briefing-callout--evidence',
      'briefing-callout--risk',
      'briefing-timeline',
    ])
      expect(doc.querySelector(`.${name}`)).not.toBeNull();
    expect(
      doc.querySelector('[data-slide-content] [style], [data-slide-content] [onclick]')
    ).toBeNull();
    expect(doc.documentElement.dataset.cynarioTheme).toBe('briefing-v1');
  });
  it('uses the same request-free theme and canonical script for ordinary and controlled surfaces', () => {
    const deck = parseDeck(source);
    const ordinary = renderDeckSurfaceHtml(
      deck,
      { horizontal: 0, vertical: 0 },
      { surfacePolicy: 'ordinary' }
    );
    const controlled = renderDeckSurfaceHtml(
      deck,
      { horizontal: 0, vertical: 0 },
      { surfacePolicy: 'facilitated', contentInteractionLocked: true }
    );
    expect(scriptBodies(ordinary)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
    expect(scriptBodies(controlled)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
    for (const html of [ordinary, controlled]) {
      expect(html).not.toContain('@font-face');
      expect(html).not.toMatch(/url\(['"]?https?:|\/fonts\//);
      expect(html).toContain('clamp(1.125rem, 2.45vw, 1.375rem)');
      expect(html).toContain('More below. Scroll inside the slide.');
    }
    const locked = new DOMParser().parseFromString(controlled, 'text/html');
    expect(locked.querySelector('[data-slide-content]')?.hasAttribute('inert')).toBe(true);
    expect(locked.querySelector('[data-slide-scroll]')?.hasAttribute('inert')).toBe(false);
  });
});

describe('briefing compositions shared by guidance and the public synthetic demo', () => {
  const template = parseDeckTemplate(BRIEFING_SYNTHETIC_DECK);
  const context: EvalContext = { vars: {} };
  const deck = resolveDeckTemplate(
    template,
    (source) => resolveTextBindings('legacy', source, context),
    (surfaces) => resolveTextBindingSurfaces('legacy', surfaces, context)
  );
  const positions: SlidesPosition[] = [
    { horizontal: 0, vertical: 0 },
    { horizontal: 1, vertical: 0 },
    { horizontal: 1, vertical: 1 },
    { horizontal: 2, vertical: 0 },
  ];

  it('ships four guide examples identical to the demo surfaces and keeps its authored topology', () => {
    const examples = [...SLIDES_DESIGN_GUIDANCE.matchAll(/```html\n([\s\S]*?)\n```/g)].map(
      (match) => match[1]
    );
    expect(examples).toEqual([...BRIEFING_SYNTHETIC_SURFACES]);
    expect(deck.head.theme).toBe('briefing-v1');
    expect(deck.slides.map((slide) => slide.stack.length)).toEqual([1, 2, 1]);
    expect(deck.slides[0].stack[0].content).not.toContain('Ask which setup checks');
    expect(deck.slides[0].stack[0].note).toContain('Ask which setup checks are complete.');
    expect(SLIDES_DESIGN_GUIDANCE).not.toContain(String.fromCharCode(0x2014));
    expect(SLIDES_DESIGN_GUIDANCE).toContain('Do not switch engines for appearance.');
    expect(SLIDES_DESIGN_GUIDANCE).toContain('Markdoc Slides conditionals are unsupported.');
    expect(SLIDES_DESIGN_GUIDANCE).toContain('not discovered by native asset bundling');
  });

  for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
    it(`${surfacePolicy}: renders every composition as real text without new execution or assets`, () => {
      const expectedHeadings = [
        'Before the workshop opens',
        'How the workshop gets access',
        'Coverage for the first session',
        'What the setup check recorded',
      ];
      for (const [index, position] of positions.entries()) {
        const html = renderDeckSurfaceHtml(deck, position, {
          surfacePolicy,
          contentInteractionLocked: surfacePolicy === 'facilitated',
        });
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const content = doc.querySelector('[data-slide-content]');
        expect(content?.querySelector('h1, h2')?.textContent).toBe(expectedHeadings[index]);
        expect(content?.querySelector('img, svg, style, script, [style], [onclick]')).toBeNull();
        expect(content?.querySelector('.briefing-card')).toBeNull();
        expect(content?.hasAttribute('inert')).toBe(surfacePolicy === 'facilitated');
        expect(doc.querySelector('[data-slide-scroll]')?.getAttribute('tabindex')).toBe('0');
        expect(doc.querySelector('[data-slide-scroll]')?.getAttribute('role')).toBe('region');
        expect(doc.querySelector('[data-slide-scroll]')?.hasAttribute('inert')).toBe(false);
        expect(doc.querySelectorAll('.slides section')).toHaveLength(1);
        expect(scriptBodies(html)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
        expect(html).not.toMatch(/@font-face|url\(['"]?https?:|\/fonts\//);
        expect(html).toContain('More below. Scroll inside the slide.');
      }
    });
  }

  it('keeps the shared hub once and spells out every relationship in actual caption text', () => {
    const doc = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(deck, positions[1]),
      'text/html'
    );
    const flow = doc.querySelector('.briefing-flow');
    expect([...(flow?.children ?? [])].map((element) => element.className)).toEqual([
      'briefing-flow-inputs',
      'briefing-flow-hub',
      'briefing-flow-outputs',
    ]);
    expect(flow?.querySelectorAll('.briefing-flow-hub .briefing-entity')).toHaveLength(1);
    expect([...(flow?.querySelectorAll('h3') ?? [])].map((element) => element.textContent)).toEqual(
      [
        'Training accounts',
        'Lab devices',
        'Practice directory',
        'Workshop portal',
        'Exercise console',
      ]
    );
    expect(doc.querySelector('.briefing-caption')?.textContent).toBe(
      'Training accounts and lab devices send sign-in requests to the practice directory. The directory authenticates access to the workshop portal and exercise console.'
    );
    expect(flow?.closest('.briefing-accent--violet')).not.toBeNull();
  });

  it('preserves fact label/value order and chronological observations without card wrappers', () => {
    const facts = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(deck, positions[2]),
      'text/html'
    );
    expect(
      [...(facts.querySelector('.briefing-facts')?.children ?? [])].map(
        (element) => element.tagName
      )
    ).toEqual(['DT', 'DD', 'DT', 'DD', 'DT', 'DD', 'DT', 'DD']);
    expect(facts.querySelector('mark')?.textContent).toBe('Training account sign-in');
    const timeline = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(deck, positions[3]),
      'text/html'
    );
    expect(
      [...timeline.querySelectorAll('.briefing-timeline > li > strong')].map(
        (element) => element.textContent
      )
    ).toEqual(['07:32', '07:36', '07:40']);
    expect(timeline.querySelector('.briefing-timeline--compact')).not.toBeNull();
    expect(timeline.querySelector('.briefing-callout--evidence > strong')?.textContent).toBe(
      'Evidence limit'
    );
    expect(timeline.querySelector('.briefing-callout--evidence > p')?.textContent).toBe(
      'A loaded page does not establish that a learner can sign in.'
    );
  });

  it('retains the one-hop label, Unicode and static SVG but strips authored CSS and active content', () => {
    const source = `---\ntheme: briefing-v1\n---
<div class="briefing-accent--blue">
  <div class="briefing-relationship">
    <div class="briefing-entity"><h3><span aria-hidden="true">○</span> Practice directory</h3></div>
    <p class="briefing-link">The practice directory authenticates access to the workshop portal.</p>
    <div class="briefing-entity"><h3>Workshop portal</h3></div>
  </div>
  <p style="display:none" onclick="alert(1)"><mark>Visible supporting fact</mark></p>
  <style>.briefing-entity { display:none }</style>
  <svg viewBox="0 0 24 24" onload="sentinel()"><text>Authored graphic</text><use href="https://example.invalid/graphic.svg#part"/></svg>
</div>`;
    const doc = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(parseDeck(source), { horizontal: 0, vertical: 0 }),
      'text/html'
    );
    const content = doc.querySelector('[data-slide-content]');
    expect(content?.querySelector('.briefing-link')?.textContent).toBe(
      'The practice directory authenticates access to the workshop portal.'
    );
    expect(content?.querySelector('span[aria-hidden="true"]')?.textContent).toBe('○');
    expect(content?.querySelector('mark')?.textContent).toBe('Visible supporting fact');
    expect(content?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(content?.querySelector('svg text')?.textContent).toBe('Authored graphic');
    expect(content?.querySelector('use, style, script, [style], [onclick], [onload]')).toBeNull();
  });

  it('declares constrained container accents and readable single-column fallbacks', () => {
    for (const accent of ['blue', 'violet', 'amber']) {
      expect(BRIEFING_THEME_CSS).toContain(`.reveal .briefing-accent--${accent} {`);
    }
    expect(BRIEFING_THEME_CSS).toContain('background: var(--briefing-accent-soft)');
    expect(BRIEFING_THEME_CSS).toMatch(
      /@media \(max-width: 580px\)\s*{\s*\.reveal \.briefing-grid, \.reveal \.briefing-facts, \.reveal \.briefing-relationship, \.reveal \.briefing-flow\s*{\s*grid-template-columns: minmax\(0, 1fr\)/
    );
    expect(BRIEFING_THEME_CSS).toContain(
      '.reveal .briefing-callout--risk { border-color: #986016;'
    );
    expect(BRIEFING_THEME_CSS).toContain('grid-template-columns: 5ch minmax(0, 1fr)');
    expect(BRIEFING_THEME_CSS).toContain(
      '.reveal .briefing-timeline--compact > li { grid-template-columns: minmax(0, 1fr);'
    );
    expect(BRIEFING_THEME_CSS).not.toMatch(/content:\s*['"][^'"]+['"]/);
  });
});

describe('renderDeckHtml — no external font requests, any theme', () => {
  for (const theme of availableThemes()) {
    it(`${theme}: carries no fonts.googleapis.com / fonts.gstatic.com reference`, () => {
      const html = renderDeckHtml(DECK, { theme });
      expect(html).not.toMatch(/fonts\.googleapis\.com/);
      expect(html).not.toMatch(/fonts\.gstatic\.com/);
      expect(html).not.toMatch(/@import/);
    });

    it(`${theme}: carries the local Inter/JetBrains Mono @font-face + var override`, () => {
      const html = renderDeckHtml(DECK, { theme });
      expect(html).toContain("url('data:font/woff2;base64,");
      expect(html).toContain("font-family: 'JetBrains Mono'");
      expect(html).not.toMatch(/url\(['"](?:\.\/|\/)fonts\//);
      expect(html).toContain("--r-main-font: 'Inter'");
      expect(html).toContain("--r-code-font: 'JetBrains Mono'");
    });
  }
});

/**
 * Regression (owner report 2026-08-05, "the A2 slides mode scene didn't work").
 *
 * reveal.js auto-switches to its SCROLL view whenever the presentation is
 * narrower than `scrollActivationWidth` (stock default 435px) — which the Scene
 * editor's ~440px preview rail always is once margins are taken off. That view
 * touches `sessionStorage`, and sessionStorage THROWS a SecurityError inside our
 * opaque-origin `allow-scripts` sandbox. Activation aborts mid-flight and the
 * deck is left with `.loading-scroll-mode` (visibility:hidden) on the viewport,
 * 0×0 controls, and `Reveal.next()` a no-op — a dead Slides Scene.
 *
 * The rendered doc must therefore never leave the auto-activation enabled.
 */
function initConfig(html: string): string {
  const at = html.lastIndexOf('Reveal.initialize(');
  expect(at).toBeGreaterThan(-1);
  return html.slice(at);
}

function scriptBodies(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
}

describe('renderDeckHtml — no narrow-viewport scroll view (sandbox-safe)', () => {
  it('disables reveal scroll-view auto-activation', () => {
    expect(initConfig(renderDeckHtml(DECK))).toMatch(/scrollActivationWidth:\s*null/);
  });

  it('never re-enables it with a numeric width, at any theme', () => {
    for (const theme of availableThemes()) {
      const config = initConfig(renderDeckHtml(DECK, { theme }));
      expect(config).not.toMatch(/scrollActivationWidth:\s*\d/);
      expect(config).not.toMatch(/view:\s*['"]scroll['"]/);
    }
  });
});

describe('renderDeckSurfaceHtml — controlled target-only surface', () => {
  const STACKED = parseDeck(`---
theme: night
transition: zoom
---
# First

--

## Selected

<!-- notes: private note -->

---

# Final`);

  function slidesMarkup(html: string): string {
    const match = html.match(
      /<div class="reveal"><div class="slides">([\s\S]*?)<\/div><\/div>\n<script>/
    );
    expect(match).not.toBeNull();
    return match?.[1] ?? '';
  }

  it('renders only the validated selected SubSlide as one Reveal surface', () => {
    const html = renderDeckSurfaceHtml(
      STACKED,
      { horizontal: 0, vertical: 1 },
      {
        fontBase: '/package/fonts/',
      }
    );
    const markup = slidesMarkup(html);

    expect(markup).toContain('<h2>Selected</h2>');
    expect(markup).not.toContain('private note');
    expect(markup).not.toContain('First');
    expect(markup).not.toContain('Final');
    expect(markup.match(/<section>/g)).toHaveLength(1);
    expect(html).toContain(`<style>${themeCss('night')}</style>`);
    expect(html).not.toContain('@font-face');
    expect(html).not.toMatch(/\/fonts\//);
    expect(html).toContain('--r-main-font: system-ui, sans-serif');
    expect(html).toContain('--r-code-font: ui-monospace, monospace');
    expect(html).toContain('data-cynario-transition="zoom"');
    expect(scriptBodies(html)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
  });

  it('neutralizes only rendered fragment attributes while preserving literal prose and code examples', () => {
    const literalInline = '<span class="fragment" data-fragment-index="7">literal inline</span>';
    const literalBlock = '<em class="fragment" data-fragment-index="8">literal block</em>';
    const fragments = parseDeck(
      `# Surface\n\n<span class="fragment fade-in" data-fragment-index="2">Later fact</span>\n\n<span class="fragment">Final fact</span>\n\nLiteral example: \`${literalInline}\`.\n\n\`\`\`html\n${literalBlock}\n\`\`\``
    );
    const html = renderDeckSurfaceHtml(fragments, { horizontal: 0, vertical: 0 });
    const document = new DOMParser().parseFromString(html, 'text/html');
    const surface = document.querySelector('.slides > section');
    const code = [...(surface?.querySelectorAll('code') ?? [])].map(
      (element) => element.textContent
    );

    expect(surface?.textContent).not.toContain('Later fact');
    expect(surface?.textContent).not.toContain('Final fact');
    expect(surface?.querySelector('.fragment, [data-fragment-index]')).toBeNull();
    expect(renderDeckSurfaceHtml(fragments, { horizontal: 0, vertical: 0, step: 1 })).toContain(
      'Later fact'
    );
    expect(code).toContain(literalInline);
    expect(code).toContain(`${literalBlock}\n`);
  });

  it('renders injected separators only inside the selected authored section and exposes no phantom target', () => {
    const authored = '# First\n\n{{value}}\n\n---\n\n# Last';
    const runtime = resolveDeckTemplate(parseDeckTemplate(authored), (source) =>
      source.replace('{{value}}', 'before\n\n---\n\nphantom horizontal\n\n--\n\nphantom vertical')
    );
    const first = slidesMarkup(renderDeckSurfaceHtml(runtime, { horizontal: 0, vertical: 0 }));
    const last = slidesMarkup(renderDeckSurfaceHtml(runtime, { horizontal: 1, vertical: 0 }));

    expect(first).toContain('<hr>');
    expect(first).toContain('phantom horizontal');
    expect(first).toContain('phantom vertical');
    expect(first.match(/<section>/g)).toHaveLength(1);
    expect(last).toContain('<h1>Last</h1>');
    expect(last).not.toContain('phantom');
    expect(() => renderDeckSurfaceHtml(runtime, { horizontal: 2, vertical: 0 })).toThrowError(
      RangeError
    );
    expect(() => renderDeckSurfaceHtml(runtime, { horizontal: 0, vertical: 1 })).toThrowError(
      RangeError
    );
  });

  it('keeps a Markdoc runtime wrapper-breakout value inert on ordinary and controlled paths', () => {
    const payload = '</section><section id=phantom><h1>Injected</h1>';
    const ctx: EvalContext = { vars: { payload } };
    const template = parseDeckTemplate(
      '# First\n\n{% $payload %}\n\n<section id="authored-phantom">Authored safe text</section>\n\n---\n\n# Last'
    );
    const runtime = resolveDeckTemplate(
      template,
      (source) => resolveTextBindings('markdoc', source, ctx),
      (surfaces) => resolveTextBindingSurfaces('markdoc', surfaces, ctx)
    );
    const ordinary = new DOMParser().parseFromString(renderDeckHtml(runtime), 'text/html');
    const controlled = new DOMParser().parseFromString(
      renderDeckSurfaceHtml(runtime, { horizontal: 0, vertical: 0 }),
      'text/html'
    );

    expect(ordinary.querySelectorAll('.slides > section')).toHaveLength(2);
    expect(ordinary.querySelectorAll('.slides section')).toHaveLength(2);
    expect(controlled.querySelectorAll('.slides > section')).toHaveLength(1);
    expect(controlled.querySelectorAll('.slides section')).toHaveLength(1);
    expect(ordinary.querySelector('#phantom')).toBeNull();
    expect(ordinary.querySelector('#authored-phantom')).toBeNull();
    expect(controlled.querySelector('#phantom')).toBeNull();
    expect(controlled.querySelector('#authored-phantom')).toBeNull();
    expect(ordinary.querySelector('.slides > section')?.textContent).toContain(payload);
    expect(ordinary.querySelector('.slides > section')?.textContent).toContain(
      'Authored safe text'
    );
    expect(controlled.querySelector('.slides > section')?.textContent).toContain(payload);
    expect(controlled.querySelector('.slides > section')?.textContent).toContain(
      'Authored safe text'
    );
  });

  it('keeps one canonical controlled script across every supported configuration', () => {
    for (const theme of availableThemes()) {
      for (const transition of ['none', 'fade', 'slide', 'convex', 'concave', 'zoom']) {
        for (const embedded of [true, false]) {
          const html = renderDeckSurfaceHtml(
            STACKED,
            { horizontal: 0, vertical: 1 },
            { theme, transition, embedded }
          );
          expect(scriptBodies(html)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
          expect(html).toContain(`data-cynario-embedded="${embedded}"`);
          expect(html).toContain(`data-cynario-transition="${transition}"`);
        }
      }
    }
  });

  it('normalizes adversarial transitions without changing executable bytes', () => {
    const authored = 'zoom bad" data-breakout="true"><script>alert(1)</script>';
    const html = renderDeckSurfaceHtml(
      STACKED,
      { horizontal: 0, vertical: 1 },
      {
        transition: authored,
      }
    );

    expect(scriptBodies(html)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
    expect(html).toContain('data-cynario-transition="slide"');
    expect(html).not.toContain('data-breakout');
    expect(html).not.toContain('alert(1)');
  });

  it('allow-lists and script-boundary-serializes ordinary transition inputs', () => {
    const payload = '</script><script id="runtime-injected">globalThis.pwned=true</script><script>';
    const runtimeDeck = {
      ...STACKED,
      head: { ...STACKED.head, transition: payload },
    };
    const lineSeparators = `${String.fromCharCode(0x2028)}${String.fromCharCode(0x2029)}`;
    const serialized = serializeInlineScriptJson(`${payload}&${lineSeparators}`);
    expect(JSON.parse(serialized)).toBe(`${payload}&${lineSeparators}`);
    for (const boundary of ['<', '>', '&', ...lineSeparators]) {
      expect(serialized).not.toContain(boundary);
    }

    for (const html of [
      renderDeckHtml(runtimeDeck),
      renderDeckHtml(STACKED, { transition: payload }),
    ]) {
      const document = new DOMParser().parseFromString(html, 'text/html');
      expect(document.querySelectorAll('script')).toHaveLength(2);
      expect(document.querySelector('#runtime-injected')).toBeNull();
      expect(scriptBodies(html)).toHaveLength(2);
      expect(initConfig(html)).toMatch(/transition:\s*"slide"/);
      expect(html).not.toContain('globalThis.pwned');
      expect(html).not.toContain('</script><script id="runtime-injected"');
    }
  });

  it('preserves every valid transition on ordinary and controlled paths', () => {
    for (const transition of ['none', 'fade', 'slide', 'convex', 'concave', 'zoom']) {
      const ordinary = renderDeckHtml(STACKED, { transition });
      const controlled = renderDeckSurfaceHtml(
        STACKED,
        { horizontal: 0, vertical: 1 },
        { transition }
      );

      expect(initConfig(ordinary)).toContain(`transition: "${transition}"`);
      expect(controlled).toContain(`data-cynario-transition="${transition}"`);
      expect(scriptBodies(ordinary)).toHaveLength(2);
      expect(scriptBodies(controlled)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
    }
  });

  it('removes every controlled theme font source and ignores fontBase', () => {
    for (const theme of availableThemes()) {
      const html = renderDeckSurfaceHtml(
        STACKED,
        { horizontal: 0, vertical: 1 },
        { theme, fontBase: '/package/fonts/' }
      );
      expect(html).not.toContain('@font-face');
      expect(html).not.toContain('data:font');
      expect(html).not.toMatch(/\/fonts\//);
      expect(html).not.toMatch(/fonts\.(?:googleapis|gstatic)\.com/);
    }
  });

  it('preserves local fonts for ordinary and package target-only surfaces', () => {
    const ordinary = renderDeckSurfaceHtml(
      STACKED,
      { horizontal: 0, vertical: 0 },
      { surfacePolicy: 'ordinary' }
    );
    const packaged = renderDeckSurfaceHtml(
      STACKED,
      { horizontal: 0, vertical: 0 },
      { surfacePolicy: 'ordinary', fontBase: './fonts/' }
    );

    expect(ordinary).toContain('data-cynario-surface-policy="ordinary"');
    expect(ordinary).toContain("url('data:font/woff2;base64,");
    expect(ordinary).toContain("--r-main-font: 'Inter'");
    expect(ordinary).not.toMatch(/url\(['"](?:\.\/|\/)fonts\//);
    expect(packaged).toContain("url('data:font/woff2;base64,");
    expect(packaged).not.toMatch(/url\(['"](?:\.\/|\/)fonts\//);
  });

  it('keeps raw Reveal authorization separate on the ordinary path', () => {
    const ordinary = scriptBodies(renderDeckHtml(STACKED));
    expect(ordinary).toHaveLength(2);
    expect(ordinary[0]).toBe(REVEAL_JS);
    expect(ordinary).not.toContain(CONTROLLED_REVEAL_SCRIPT);
  });

  it('refuses malformed, missing, and non-safe targets', () => {
    expect(() => renderDeckSurfaceHtml(STACKED, { horizontal: 0, vertical: 2 })).toThrowError(
      RangeError
    );
    expect(() =>
      renderDeckSurfaceHtml(STACKED, {
        horizontal: 0,
        vertical: 1,
        fragment: 0,
      } as SlidesPosition)
    ).toThrowError(RangeError);
    expect(() =>
      renderDeckSurfaceHtml(STACKED, { horizontal: Number.MAX_SAFE_INTEGER + 1, vertical: 0 })
    ).toThrowError(RangeError);
  });

  it('disables every Reveal navigation input and all fragment stepping', () => {
    const config = initConfig(renderDeckSurfaceHtml(STACKED, { horizontal: 1, vertical: 0 }));
    expect(config).toMatch(/controls:\s*false/);
    expect(config).toMatch(/progress:\s*false/);
    expect(config).toMatch(/keyboard:\s*false/);
    expect(config).toMatch(/touch:\s*false/);
    expect(config).toMatch(/fragments:\s*false/);
    expect(config).toMatch(/scrollActivationWidth:\s*null/);
    expect(config).toContain('Reveal.slide(0, 0)');
    expect(config).not.toContain('Reveal.slide(0, 0, 0)');
  });

  it('adds no position bridge and disables Reveal postMessage handling/events', () => {
    const config = initConfig(renderDeckSurfaceHtml(STACKED, { horizontal: 0, vertical: 0 }));
    expect(config).toMatch(/postMessage:\s*false/);
    expect(config).toMatch(/postMessageEvents:\s*false/);
    expect(config).not.toMatch(/\.postMessage\s*\(/);
  });

  it('leaves the ordinary full-deck path interactive and complete', () => {
    const html = renderDeckHtml(STACKED);
    const markup = slidesMarkup(html);
    const config = initConfig(html);

    expect(markup).toContain('First');
    expect(markup).toContain('Selected');
    expect(markup).toContain('Final');
    expect(config).toMatch(/controls:\s*true/);
    expect(config).toMatch(/progress:\s*true/);
    expect(config).toMatch(/keyboardCondition:\s*'focused'/);
    expect(config).not.toContain('Reveal.slide(0, 0, 0)');
  });
});
