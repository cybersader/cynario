import { describe, expect, it } from 'vitest';
import {
  applyParticipantComfortPatch as patch,
  normalizeParticipantComfort as normalize,
  resolvePlayerLayout,
} from './presentationSettings';
import { parseDeck } from '@/lib/slides/parseDeck';
import { renderDeckSurfaceHtml } from '@/lib/slides/renderDeck';
import { SLIDE_SURFACE_CSS } from '@/lib/slides/briefingTheme';

describe('Viewer type overrides', () => {
  it('preserves legacy blended colors on switching to Standard and reloading', () => {
    const legacy = { v: 1, enabled: true, room: 'blended' };
    const standard = patch(legacy, { room: 'reading' });
    expect(normalize(JSON.parse(JSON.stringify(standard)))).toEqual({
      v: 1,
      enabled: true,
      room: 'reading',
      slideColors: 'app',
    });
    expect(patch(standard, { slideColors: 'slide' })).toEqual({
      v: 1,
      enabled: true,
      room: 'reading',
    });
    expect(patch(standard, { room: null })).toEqual({ v: 1, enabled: true, slideColors: 'app' });
  });
  it.each([undefined, 'authored', 'blended'] as const)(
    'resolves the default and prior Wide values as Wide: %s',
    (room) => expect(resolvePlayerLayout(normalize({ v: 1, enabled: true, room }))).toBe('wide')
  );

  it('persists the two scene types independently and resets without losing layout or choices', () => {
    const original = patch(undefined, {
      room: 'authored',
      slidesLayout: 'readable',
      choiceLayout: 'cards',
    });
    const sized = patch(original, { slidesTextSize: 'large', decisionTextSize: 'extra-large' });
    expect(normalize(sized)).toEqual(sized);
    expect(sized.decision?.textSize).toBe('extra-large');
    expect(sized.slides?.textSize).toBe('large');
    const slidesOnly = patch(sized, { decisionTextSize: 'standard' });
    expect(slidesOnly.decision).toEqual({ choiceLayout: 'cards' });
    expect(slidesOnly.slides).toEqual(sized.slides);
    expect(patch(slidesOnly, { slidesTextSize: 'standard' })).toEqual(original);
    expect(patch({ ...sized, enabled: false }, { room: 'authored' })).toEqual({
      v: 1,
      enabled: true,
      room: 'authored',
    });
    expect(normalize({ v: 1, enabled: true, slides: { textSize: 'custom' } })).toEqual({
      v: 1,
      enabled: false,
    });
  });
  it.each([
    ['theme: briefing-v1', '# Briefing', true],
    ['theme: briefing-v1', '<p style="color: red">Authored</p>', false],
    ['theme: white', '# Stock', false],
    [
      'theme: briefing-v1',
      '<div class="custom-diagram"><svg viewBox="0 0 100 50" width="400" height="200"><rect width="100" height="50"/></svg></div>\n\nA paragraph.',
      false,
    ],
  ] as const)(
    'applies Text size to every ordinary slide; compatibility only reports touch fit (%s / %s)',
    (head, body, compatible) => {
      const deck = parseDeck(`---\n${head}\n---\n${body}`);
      const position = { horizontal: 0, vertical: 0 };
      let capability;
      const result = renderDeckSurfaceHtml(deck, position, {
        runtimeDelivery: 'external',
        surfacePolicy: 'ordinary',
        viewerTextSize: 'extra-large',
        onTextCapability: (v) => {
          capability = v;
        },
      });
      expect(capability).toBe(compatible);
      const doc = new DOMParser().parseFromString(result, 'text/html');
      expect(doc.documentElement.dataset.viewText).toBe('extra-large');
      expect(doc.documentElement.dataset.cynarioRoom).toBeUndefined();
      expect(doc.querySelector('style, [style]')).toBeNull();
      expect(
        new DOMParser().parseFromString(
          renderDeckSurfaceHtml(deck, position, {
            surfacePolicy: 'facilitated',
            viewerTextSize: 'extra-large',
          }),
          'text/html'
        ).documentElement.dataset.viewText
      ).toBeUndefined();
    }
  );

  it.each([
    ['theme: briefing-v1', '<svg viewBox="0 0 10 10" width="200" height="200"></svg>\n\nText'],
    ['theme: white', '<div class="x" data-unknown="1"><svg viewBox="0 0 10 10"></svg></div>'],
    ['theme: briefing-v1', '# Briefing'],
  ] as const)('leaves the default output unchanged (%s / %s)', (head, body) => {
    const deck = parseDeck(`---\n${head}\n---\n${body}`);
    const position = { horizontal: 0, vertical: 0 };
    for (const runtimeDelivery of ['external', 'inline'] as const) {
      const base = { runtimeDelivery, surfacePolicy: 'ordinary' } as const;
      const plain = renderDeckSurfaceHtml(deck, position, base);
      expect(
        new DOMParser()
          .parseFromString(plain, 'text/html')
          .documentElement.hasAttribute('data-view-text')
      ).toBe(false);
      // No choice and Standard render the same document, with or without the
      // capability probe the Player used to pass.
      expect(renderDeckSurfaceHtml(deck, position, { ...base, viewerTextSize: 'standard' })).toBe(
        plain
      );
      expect(renderDeckSurfaceHtml(deck, position, { ...base, onTextCapability: () => {} })).toBe(
        plain
      );
      // A chosen size only adds the one root attribute.
      expect(
        renderDeckSurfaceHtml(deck, position, { ...base, viewerTextSize: 'large' }).replace(
          ' data-view-text="large"',
          ''
        )
      ).toBe(plain);
    }
  });

  it('scopes every new Text size rule to a chosen size, so default slides match no new rule', () => {
    const rules = SLIDE_SURFACE_CSS.split('\n').filter((line) =>
      line.includes('viewer-type-scale')
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule.startsWith(':root[data-view-text')).toBe(true);
    // Diagram labels keep their size: outer SVG undoes the content scale.
    expect(SLIDE_SURFACE_CSS).toContain(
      ':root[data-view-text] [data-slide-content] :not(svg) > svg { font-size: calc(1em / var(--viewer-type-scale)); }'
    );
  });
});
