import { afterEach, describe, expect, it } from 'vitest';
import { BRIEFING_THEME_CSS, SLIDE_SURFACE_CSS } from './briefingTheme';

const mounted: Element[] = [];

function mount(content: string) {
  const style = document.createElement('style');
  style.textContent = BRIEFING_THEME_CSS;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'reveal';
  root.innerHTML = `<div class="slides"><section><div data-slide-content>${content}</div></section></div>`;
  document.body.append(root);
  mounted.push(style, root);
  return {
    element: (selector: string) => root.querySelector<HTMLElement>(selector)!,
    css: (selector: string) => getComputedStyle(root.querySelector(selector)!),
    rules: [...style.sheet!.cssRules].filter(
      (rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE
    ),
  };
}

afterEach(() => {
  for (const element of mounted.splice(0)) element.remove();
});

// DOM/CSS declaration regressions only: this environment does not measure layout,
// rendered contrast, browser zoom or assistive-technology behavior.
describe('briefing timestamp and prose-boundary styling', () => {
  it('uses strong, bounded, wrapping time text rather than a live clock or tiny caption', () => {
    const { element, css, rules } = mount(
      '<p class="briefing-kicker">Practice checkpoint, <strong class="briefing-time">T+12 minutes</strong></p>'
    );
    const time = css('.briefing-time');
    expect(time.display).toBe('inline-block');
    expect(time.color).toBe('rgb(23, 42, 48)');
    expect(time.fontWeight).toBe('700');
    expect(time.fontVariantNumeric).toBe('tabular-nums');
    expect(time.letterSpacing).toBe('normal');
    expect(time.maxWidth).toBe('100%');
    expect(time.boxSizing).toBe('border-box');
    expect(element('.briefing-time').textContent).toBe('T+12 minutes');
    const rule = rules.find((rule) => rule.selectorText === '.reveal .briefing-time')!;
    // The test DOM does not retain max() font sizes; assert the trusted source
    // declaration, not a simulated pixel size or a claimed browser type floor.
    const declaration = /\.reveal \.briefing-time \{([^}]+)\}/.exec(BRIEFING_THEME_CSS)![1];
    expect(declaration).toContain('font-size: max(1rem, 1.2em);');
    expect(declaration).toContain('background: var(--briefing-accent-soft);');
    expect(declaration).toContain('border: 1px solid var(--briefing-accent-line);');
    expect(rule.style.getPropertyValue('white-space')).toBe('');
    expect(rule.style.getPropertyValue('height')).toBe('');
    expect(rule.style.getPropertyValue('overflow')).toBe('');
  });

  it('owns paragraph → callout → paragraph gaps on the incoming block only', () => {
    const { css } = mount(
      '<p id="before">A recorded observation.</p><aside class="briefing-callout"><strong>Evidence</strong><p class="briefing-caption">A bounded finding.</p></aside><p id="after">A question for review.</p>'
    );
    expect(css('#before').marginTop).toBe('0px');
    expect(css('#before').marginBottom).toBe('0px');
    expect(css('.briefing-callout').marginTop).toBe('0.85em');
    expect(css('.briefing-callout').marginBottom).toBe('0px');
    expect(css('#after').marginTop).toBe('0.85em');
    expect(css('#after').marginBottom).toBe('0px');
    expect(css('.briefing-callout').padding).toBe('0.65em 1em');
    expect(css('.briefing-callout > strong').marginTop).toBe('0px');
    expect(css('.briefing-callout > strong').marginBottom).toBe('0px');
    expect(css('.briefing-caption').marginTop).toBe('0.35em');
    expect(css('.briefing-caption').marginBottom).toBe('0px');
  });

  it('keeps the first and last paragraphs flush inside nested scene/callout boundaries', () => {
    const { css } = mount(
      '<div class="briefing-scene"><aside class="briefing-callout"><p id="first" class="briefing-lead">A first observation.</p><p id="last" class="briefing-caption">A remaining uncertainty.</p></aside><p id="followup">A follow-up question.</p></div><p id="outside">The next paragraph.</p><aside class="notes">A hidden presenter note.</aside>'
    );
    expect(css('.briefing-scene').padding).toBe('0px');
    expect(css('.briefing-scene').marginTop).toBe('0px');
    expect(css('.briefing-scene').marginBottom).toBe('0px');
    expect(css('.briefing-callout').marginTop).toBe('0px');
    expect(css('.briefing-callout').marginBottom).toBe('0px');
    expect(css('#first').marginTop).toBe('0px');
    expect(css('#first').marginBottom).toBe('0px');
    expect(css('#last').marginTop).toBe('0.85em');
    expect(css('#last').marginBottom).toBe('0px');
    expect(css('#followup').marginTop).toBe('0.85em');
    expect(css('#followup').marginBottom).toBe('0px');
    expect(css('#outside').marginTop).toBe('0.85em');
    expect(css('#outside').marginBottom).toBe('0px');
  });

  it('keeps the kicker with its heading and gives paragraph/list boundaries one gap', () => {
    const { css } = mount(
      '<p class="briefing-kicker">Practice review</p><h1>A useful handoff</h1><p id="intro">Record the next action.</p><ul><li>Identify an owner.</li><li>State a review trigger.</li></ul><p id="outro">Review what remains open.</p>'
    );
    expect(css('.briefing-kicker').marginBottom).toBe('0px');
    expect(css('h1').marginTop).toBe('0.2em');
    expect(css('h1').marginBottom).toBe('0px');
    expect(css('#intro').marginTop).toBe('0.85em');
    expect(css('#intro').marginBottom).toBe('0px');
    expect(css('ul').marginTop).toBe('0.85em');
    expect(css('ul').marginBottom).toBe('0px');
    expect(css('#outro').marginTop).toBe('0.85em');
    expect(css('ul').paddingLeft).toBe('1.3em');
    expect(css('li + li').marginTop).toBe('0.45em');
  });

  it('does not apply prose-boundary resets to diagram, fact or timeline internals or notes', () => {
    const { element, rules } = mount(
      '<div class="briefing-flow"><div class="briefing-flow-inputs"><div class="briefing-entity"><h3 id="entity-heading">Practice source</h3><p id="entity-copy">A supporting description.</p></div></div><p id="link" class="briefing-link">A stated relationship.</p></div><dl class="briefing-facts"><dt id="fact-label">Observation</dt><dd id="fact-value">A bounded statement.</dd></dl><ol class="briefing-timeline"><li id="event"><strong>Next</strong><p id="event-copy">A review step.</p></li></ol><aside class="notes">A presenter note.</aside>'
    );
    const boundaries = rules.filter((rule) => rule.selectorText.includes('[data-slide-content]'));
    expect(boundaries).toHaveLength(3);
    for (const selector of [
      '.briefing-flow-inputs',
      '.briefing-entity',
      '#entity-heading',
      '#entity-copy',
      '#link',
      '#fact-label',
      '#fact-value',
      '#event',
      '#event-copy',
      '.notes',
    ]) {
      for (const rule of boundaries)
        expect(element(selector).matches(rule.selectorText)).toBe(false);
    }
    expect(BRIEFING_THEME_CSS).toContain('clamp(1.125rem, 2.45vw, 1.375rem)');
    expect(BRIEFING_THEME_CSS).toContain('font-size: max(1rem, .85em)');
    expect(BRIEFING_THEME_CSS).not.toMatch(/overflow:\s*hidden|white-space:\s*nowrap|\bzoom\s*:/);
    expect(SLIDE_SURFACE_CSS).toContain(
      '[data-slide-scroll] { height: 100%; padding: clamp(20px, 3.5vw, 34px); overflow-y: auto; }'
    );
  });
});
