import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDeck } from './parseDeck';
import { renderDeckHtml, renderDeckSurfaceHtml } from './renderDeck';
import { CONTROLLED_REVEAL_SCRIPT, REVEAL_JS, availableThemes } from './revealAssets';
import { SLIDES_RUNTIME_ASSETS } from './revealAssets.generated';

const DECK = parseDeck('# First\n\n--\n\n## Selected\n\n---\n\n# Last');
const POSITION = { horizontal: 0, vertical: 1 };

function documentFor(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

function runtimeMember(url: string): string {
  expect(url).toMatch(/^\/runtime\/slides-[A-Za-z0-9_-]+\.(?:js|css)$/);
  return readFileSync(resolve(process.cwd(), 'public/runtime', basename(url)), 'utf8');
}

function externalBodies(doc: Document): string[] {
  expect(doc.querySelector('style, script:not([src])')).toBeNull();
  expect(doc.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(4);
  for (const link of doc.querySelectorAll('link[rel="stylesheet"]')) {
    expect(runtimeMember(link.getAttribute('href') ?? '')).not.toMatch(/@import|https?:\/\//);
  }
  return [...doc.querySelectorAll('script')].map((script) => {
    expect(script.textContent).toBe('');
    return runtimeMember(script.getAttribute('src') ?? '');
  });
}

function expectInline(html: string, scriptCount: number): void {
  const doc = documentFor(html);
  expect(doc.querySelector('script[src], link[href]')).toBeNull();
  expect(doc.querySelectorAll('style')).toHaveLength(4);
  expect(doc.querySelectorAll('script:not([src])')).toHaveLength(scriptCount);
  expect(html).not.toMatch(/@import|url\(['"]?(?:https?:|\/fonts\/)/);
}

describe('explicit Slides runtime delivery', () => {
  for (const theme of availableThemes()) {
    it(`${theme}: defaults to inline for previews and every facilitated surface`, () => {
      expectInline(renderDeckHtml(DECK, { theme }), 2);
      expectInline(renderDeckSurfaceHtml(DECK, POSITION, { theme }), 1);
      const baseline = renderDeckSurfaceHtml(DECK, POSITION, {
        theme,
        surfacePolicy: 'facilitated',
      });
      expectInline(baseline, 1);
      expect(documentFor(baseline).querySelector('script')?.textContent).toBe(
        CONTROLLED_REVEAL_SCRIPT
      );
      expect(
        renderDeckSurfaceHtml(DECK, POSITION, {
          theme,
          surfacePolicy: 'facilitated',
          runtimeDelivery: 'external',
        })
      ).toBe(baseline);
    });

    it(`${theme}: externalizes only opted-in ordinary deck and selected-surface documents`, () => {
      const full = documentFor(renderDeckHtml(DECK, { theme, runtimeDelivery: 'external' }));
      const scripts = externalBodies(full);
      expect(scripts).toHaveLength(2);
      expect(scripts[0]).toBe(REVEAL_JS);
      expect(scripts[1]).toContain('Reveal.initialize(');
      expect(scripts[1]).toContain('scrollActivationWidth: null');
      expect(full.querySelectorAll('.slides > section')).toHaveLength(2);
      expect(full.querySelectorAll('.slides section')).toHaveLength(4);

      const html = renderDeckSurfaceHtml(DECK, POSITION, {
        theme,
        surfacePolicy: 'ordinary',
        runtimeDelivery: 'external',
        transition: 'zoom',
        embedded: false,
      });
      const surface = documentFor(html);
      expect(externalBodies(surface)).toEqual([CONTROLLED_REVEAL_SCRIPT]);
      expect(surface.querySelectorAll('.slides section')).toHaveLength(1);
      expect(surface.querySelector('[data-slide-content]')?.textContent).toContain('Selected');
      expect(surface.querySelector('.slides')?.textContent).not.toMatch(/First|Last/);
      expect(surface.documentElement.dataset.cynarioEmbedded).toBe('false');
      expect(surface.documentElement.dataset.cynarioTransition).toBe('zoom');
      expect(surface.documentElement.dataset.cynarioSurfacePolicy).toBe('ordinary');
    });
  }

  it('uses embedded font bytes in external ordinary CSS, including package-compatible legacy options', () => {
    const doc = documentFor(
      renderDeckSurfaceHtml(DECK, POSITION, {
        surfacePolicy: 'ordinary',
        runtimeDelivery: 'external',
        fontBase: './fonts/',
      })
    );
    expect(
      doc.querySelector(`link[href="/runtime/${SLIDES_RUNTIME_ASSETS.fonts}"]`)
    ).not.toBeNull();
    const fonts = runtimeMember(`/runtime/${SLIDES_RUNTIME_ASSETS.fonts}`);
    expect(fonts).toContain("url('data:font/woff2;base64,");
    expect(fonts).toContain("--r-main-font: 'Inter'");
    expect(fonts).not.toMatch(/url\(['"](?:\.\/|\/)fonts\//);
  });

  it('normalizes hostile theme and transition inputs without changing executable external bytes', () => {
    const payload = '"><script src="https://example.com/evil.js"></script>';
    for (const html of [
      renderDeckHtml(DECK, { runtimeDelivery: 'external', theme: payload, transition: payload }),
      renderDeckSurfaceHtml(DECK, POSITION, {
        runtimeDelivery: 'external',
        surfacePolicy: 'ordinary',
        theme: payload,
        transition: payload,
      }),
    ]) {
      expect(html).toContain(SLIDES_RUNTIME_ASSETS['theme-black']);
      expect(html).not.toMatch(/example\.com|evil\.js/);
      const doc = documentFor(html);
      expect(doc.documentElement.dataset.cynarioTransition).toBe('slide');
      externalBodies(doc);
    }
  });
});

describe('Fit all slide size attribute', () => {
  const fitAllOf = (html: string) =>
    documentFor(html)
      .documentElement.getAttributeNames()
      .filter((n) => n.includes('fit'));

  it('emits only the fixed valueless attribute, and only for Fit all', () => {
    for (const surfacePolicy of ['ordinary', 'facilitated'] as const) {
      for (const runtimeDelivery of ['inline', 'external'] as const) {
        const base = { surfacePolicy, runtimeDelivery };
        expect(fitAllOf(renderDeckSurfaceHtml(DECK, POSITION, base))).toEqual([]);
        expect(fitAllOf(renderDeckSurfaceHtml(DECK, POSITION, { ...base, fitAll: false }))).toEqual(
          []
        );
        const html = renderDeckSurfaceHtml(DECK, POSITION, { ...base, fitAll: true });
        expect(fitAllOf(html)).toEqual(['data-cynario-fit-all']);
        expect(documentFor(html).documentElement.getAttribute('data-cynario-fit-all')).toBe('');
      }
    }
  });

  it('ignores non-boolean truthy values', () => {
    const html = renderDeckSurfaceHtml(DECK, POSITION, {
      fitAll: '"><script>' as unknown as boolean,
    });
    expect(fitAllOf(html)).toEqual([]);
  });

  it('ships the Fit all logic in the controlled frame script', () => {
    expect(CONTROLLED_REVEAL_SCRIPT).toContain("hasAttribute('data-cynario-fit-all')");
  });
});
