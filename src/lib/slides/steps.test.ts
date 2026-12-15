// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderAudienceSlideBody, validateAudienceHtml } from '@/lib/presentation/audience/surface';
import { parseDeck } from './parseDeck';
import { getSlidesPositionState, isSlidesPositionInDeck } from './presenterAdapter';
import { projectSlideMarkup, slideStepMarkup } from './steps';
import { renderDeckSurfaceHtml } from './renderDeck';

const source =
  '# Briefing\n\n<v-click>Radio</v-click>\n\n<v-clicks>\n\n- One\n- Two\n\n</v-clicks>\n\n<!-- private facilitator prompt -->';
const initial = { horizontal: 0, vertical: 0 };

describe('portable Slides NG steps', () => {
  it('keeps physical slide ordinals separate from reversible reveal navigation', () => {
    const deck = parseDeck(`${source}\n\n---\n\n# Finish`);
    let position = initial;
    for (let i = 0; i <= 3; i++) {
      const state = getSlidesPositionState(deck, position)!;
      expect(state.ordinal).toBe(1);
      expect(state.total).toBe(2);
      expect(state.currentNote).toBe('private facilitator prompt');
      const publicBody = renderAudienceSlideBody(state.current.content, i)!;
      expect(publicBody).not.toBeNull();
      expect(publicBody).not.toMatch(/fragment|facilitator/);
      for (const [index, text] of ['Radio', 'One', 'Two'].entries()) {
        expect(publicBody.includes(text)).toBe(index < i);
      }
      const target = state.next!;
      expect(getSlidesPositionState(deck, target)!.previous).toEqual(position);
      position = target;
    }
    expect(position).toEqual({ horizontal: 1, vertical: 0 });
    expect(isSlidesPositionInDeck(deck, { ...initial, step: 4 })).toBe(false);
  });

  it('applies upstream annotations before sanitizing and groups equal explicit indices', () => {
    const raw = slideStepMarkup(
      'First\n\nSecret\n\n<!-- element class="fragment" data-fragment-index="3" onclick="bad()" -->\n\n<span class="fragment" data-fragment-index="3">Together</span>'
    );
    const first = projectSlideMarkup(raw, 0);
    expect(first.count).toBe(1);
    expect(first.html).toContain('First');
    expect(first.html).not.toMatch(/Secret|Together/);
    const next = projectSlideMarkup(raw, 1);
    expect(next.html).toContain('Secret');
    expect(next.html).toContain('Together');
    expect(next.html).not.toMatch(/onclick|fragment/);
  });

  it('keeps the audience wire manifest closed even after a step becomes visible', () => {
    expect(renderAudienceSlideBody('<v-click><img src="./private.png"></v-click>', 1)).toBeNull();
    expect(
      renderAudienceSlideBody('<v-click><aside class="notes">private</aside></v-click>', 1)
    ).toBeNull();
    expect(renderAudienceSlideBody('<span class="fragment fade-out">private</span>', 1)).toBeNull();
    expect(renderAudienceSlideBody('<p><v-click><p>private</p></v-click></p>')).toBeNull();
    expect(renderAudienceSlideBody('<v-click>future</v-click>', NaN)).toBeNull();
    expect(validateAudienceHtml('<span class="fragment">future</span>')).toBeNull();
  });
  it('never shows future text early when the parser repairs reveal markup', () => {
    for (const src of [
      'Intro <v-click>\n\nSECRET\n\n</v-click>',
      '<p>Intro <v-click><div>SECRET</div></v-click></p>',
      '<v-click>A <v-click>B</v-click> SECRETC</v-click>',
    ]) {
      const raw = slideStepMarkup(src);
      const first = projectSlideMarkup(raw, 0);
      expect(first.html).not.toMatch(/SECRET/);
      expect(first.count).toBeGreaterThanOrEqual(1);
      expect(projectSlideMarkup(raw, first.count).html).toMatch(/SECRET/);
    }
  });

  it('fails closed on very large annotated slides instead of stalling', () => {
    const big = '<b>'.repeat(12000) + '<!-- element .x -->';
    const started = performance.now();
    expect(slideStepMarkup(big)).toBe('');
    expect(performance.now() - started).toBeLessThan(100);
  });
});

describe('Fit all reserved build steps', () => {
  const list = '<ul data-build><li>One</li><li>Two</li><li>Three</li></ul>';
  const render = (step: number, fitAll: boolean) => {
    const deck = parseDeck(`# Who gets called\n\n${list}`);
    const html = renderDeckSurfaceHtml(
      deck,
      step ? { horizontal: 0, vertical: 0, step } : { horizontal: 0, vertical: 0 },
      { fitAll, surfacePolicy: 'ordinary' }
    );
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return [...doc.querySelectorAll('[data-slide-content] li')];
  };

  it('keeps later steps in place, hidden from readers and focus, only under Fit all', () => {
    for (let step = 0; step <= 3; step++) {
      const items = render(step, true);
      expect(items.map((li) => li.textContent)).toEqual(['One', 'Two', 'Three']);
      items.forEach((li, i) => {
        const future = i >= step;
        expect(li.hasAttribute('data-step-reserved')).toBe(future);
        expect(li.getAttribute('aria-hidden')).toBe(future ? 'true' : null);
        expect(li.hasAttribute('inert')).toBe(future);
      });
    }
  });

  it('leaves Keep shape and Fill page projection unchanged', () => {
    for (let step = 0; step <= 3; step++) {
      const items = render(step, false);
      expect(items).toHaveLength(step);
      expect(items.some((li) => li.hasAttribute('data-step-reserved'))).toBe(false);
    }
  });

  it('reserves nothing on a slide without steps and nothing on its last step', () => {
    const plain = projectSlideMarkup(slideStepMarkup(`# Plain\n\n- One`), 0, false, true);
    expect(plain.html).not.toMatch(/data-step-reserved/);
    expect(render(3, true).some((li) => li.hasAttribute('data-step-reserved'))).toBe(false);
  });
});
