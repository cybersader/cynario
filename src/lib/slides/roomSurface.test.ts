import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { BRIEFING_SYNTHETIC_DECK } from './briefingDemo';
import { BRIEFING_THEME_CSS, SLIDE_SURFACE_CSS } from './briefingTheme';
import { parseDeck } from './parseDeck';
import { renderDeckSurfaceHtml, type RenderOptions } from './renderDeck';
import { SLIDES_RUNTIME_ASSETS } from './revealAssets.generated';

const position = { horizontal: 0, vertical: 0 };
const source = (body: string, head = 'theme: briefing-v1') => `---\n${head}\n---\n${body}`;
function render(markdown: string, options: RenderOptions) {
  return new DOMParser().parseFromString(
    renderDeckSurfaceHtml(parseDeck(markdown), position, options),
    'text/html'
  );
}

describe('opt-in Room slide colors', () => {
  for (const roomCanvas of ['light', 'dark'] as const) {
    it(`${roomCanvas}: inline and CSP external surfaces select the same trusted palette`, () => {
      const deck = parseDeck(BRIEFING_SYNTHETIC_DECK);
      for (const [horizontal, slide] of deck.slides.entries()) {
        for (const vertical of slide.stack.keys()) {
          const doc = (options: RenderOptions) =>
            new DOMParser().parseFromString(
              renderDeckSurfaceHtml(deck, { horizontal, vertical }, options),
              'text/html'
            );
          const ordinary = doc({
            roomCanvas,
            runtimeDelivery: 'external',
            surfacePolicy: 'ordinary',
          });
          const inline = doc({ roomCanvas });
          const authored = doc({});
          expect(authored.documentElement.dataset.cynarioRoom).toBeUndefined();
          for (const matched of [ordinary, inline]) {
            expect(matched.documentElement.dataset.cynarioRoom).toBe(roomCanvas);
            expect(matched.querySelector('[data-slide-content]')!.innerHTML).toBe(
              authored.querySelector('[data-slide-content]')!.innerHTML
            );
          }
          expect(ordinary.querySelector('style, [style], script:not([src])')).toBeNull();
          expect(
            ordinary.querySelector(
              `link[href="/runtime/${SLIDES_RUNTIME_ASSETS['theme-briefing-v1']}"]`
            )
          ).not.toBeNull();
          expect(inline.querySelector('script[src], link[href]')).toBeNull();
        }
      }
      expect(
        readFileSync(`public/runtime/${SLIDES_RUNTIME_ASSETS['theme-briefing-v1']}`, 'utf8')
      ).toContain(BRIEFING_THEME_CSS);
    });
  }
  it('applies app colors to stock, overridden and custom surfaces; SVG paint is never targeted', () => {
    for (const [markdown, options] of [
      [source('# Stock', 'theme: white'), {}],
      [source('# Stock', 'theme: white'), { theme: 'briefing-v1' }],
      [source('# Briefing'), { theme: 'night' }],
      [source('<p class="custom-brand">Custom</p>'), {}],
      [source('<svg viewBox="0 0 4 4"><rect width="4" height="4" fill="#d64541"/></svg>'), {}],
    ] as const) {
      const opts = { ...options, runtimeDelivery: 'external', surfacePolicy: 'ordinary' } as const;
      for (const roomCanvas of ['soft-light', 'dusk', 'high-contrast'] as const) {
        const matched = render(markdown, { ...opts, roomCanvas });
        const authored = render(markdown, opts);
        expect(matched.documentElement.dataset.cynarioRoom).toBe(roomCanvas);
        expect(matched.querySelector('[data-slide-content]')!.innerHTML).toBe(
          authored.querySelector('[data-slide-content]')!.innerHTML
        );
      }
    }
    expect(SLIDE_SURFACE_CSS).not.toMatch(/cynario-room[^{]*\b(svg|rect|path|circle|img|video)\b/);
  });
  it('keeps body, secondary and link colors at 4.5:1 or better on each Appearance canvas', () => {
    const canvases: Record<string, string> = {
      light: '#fafafa',
      'soft-light': '#e8e4d9',
      dark: '#09090b',
      dusk: '#2b303e',
      'high-contrast': '#070b10',
    };
    const sheet = document.createElement('style');
    sheet.textContent = SLIDE_SURFACE_CSS;
    document.head.append(sheet);
    try {
      const rules = [...sheet.sheet!.cssRules] as CSSStyleRule[];
      const value = (selector: string, token: string) =>
        rules
          .find((r) => r.selectorText === selector)!
          .style.getPropertyValue(token)
          .trim();
      const luminance = (hex: string) => {
        expect(hex).toMatch(/^#[\da-f]{6}$/i);
        return [1, 3, 5].reduce((sum, pos, i) => {
          const c = parseInt(hex.slice(pos, pos + 2), 16) / 255;
          return (
            sum +
            [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
          );
        }, 0);
      };
      const readable = (ink: string, paint: string) => {
        const [lo, hi] = [luminance(ink), luminance(paint)].sort((a, b) => a - b);
        expect((hi + 0.05) / (lo + 0.05), `${ink} on ${paint}`).toBeGreaterThanOrEqual(4.5);
      };
      for (const [tone, canvas] of Object.entries(canvases)) {
        const selector = `:root[data-cynario-room="${tone}"]`;
        for (const token of ['--r-main-color', '--room-muted', '--r-link-color']) {
          readable(value(selector, token), canvas);
          readable(value(selector, token), value(selector, '--room-inset'));
        }
      }
    } finally {
      sheet.remove();
    }
  });
  it('never accepts an arbitrary palette value or an authored opt-in', () => {
    const markup = source('<div data-cynario-room="dark">Body</div>');
    expect(render(markup, {}).documentElement.dataset.cynarioRoom).toBeUndefined();
    const doc = render(source('Body'), { roomCanvas: 'arbitrary' as 'dark' });
    expect(doc.documentElement.dataset.cynarioRoom).toBeUndefined();
    expect(doc.documentElement.outerHTML).not.toContain('arbitrary');
  });
});
