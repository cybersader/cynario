import { describe, expect, it } from 'vitest';
import { fitTouchBriefing, readSlideHeight } from './touchFit';
import { parseDeck } from './parseDeck';
import { renderDeckSurfaceHtml, type RenderOptions } from './renderDeck';

const token = 'a'.repeat(32);
const report = { type: 'cynario:slide-height', token, height: 250 };
describe('standalone touch briefing geometry', () => {
  it('accepts only the exact document capability and one bounded integer', () => {
    expect(readSlideHeight(report, token)).toBe(250);
    expect(readSlideHeight({ ...report, height: 32768 }, token)).toBe(32768);
    for (const bad of [
      null,
      [],
      123,
      '100',
      { ...report, token: 'old' },
      { ...report, type: 'other' },
      { ...report, text: 'unused' },
      Object.assign(Object.create({ height: 120 }), { type: report.type, token, extra: 1 }),
      ...[0, -1, 1.5, NaN, Infinity, 32769, '200'].map((height) => ({ ...report, height })),
    ]) {
      expect(readSlideHeight(bad, token)).toBeUndefined();
    }
  });
  it('never stretches sparse content or exceeds a positive usable budget', () => {
    expect(fitTouchBriefing(384, 600, 135)).toBe(135);
    expect(fitTouchBriefing(384, 600, 42)).toBe(120);
    expect(fitTouchBriefing(384, 499.9, 32768)).toBe(499);
    expect(fitTouchBriefing(384, 96, 120)).toBe(96);
    expect(fitTouchBriefing(384, 600)).toBe(216);
    expect(fitTouchBriefing(0, 0)).toBe(120);
    expect(fitTouchBriefing(NaN, NaN)).toBe(120);
  });
  it('issues no measurement script for protected content, locked, inline, or facilitated delivery', () => {
    const doc = (body: string, opts: RenderOptions = {}, theme = 'briefing-v1') =>
      new DOMParser().parseFromString(
        renderDeckSurfaceHtml(
          parseDeck(`---\ntheme: ${theme}\n---\n\n${body}`),
          { horizontal: 0, vertical: 0 },
          { surfacePolicy: 'ordinary', runtimeDelivery: 'external', slideFitToken: token, ...opts }
        ),
        'text/html'
      );
    expect(
      doc('# Safe').querySelector('script[data-slide-fit]')?.getAttribute('data-slide-fit')
    ).toBe(token);
    for (const d of [
      doc('![Diagram](/image.png)'),
      doc('<p style="color: red">Authored</p>'),
      doc('<div class="custom">Preserve</div>'),
      doc('# Stock', {}, 'white'),
      doc('# Locked', { contentInteractionLocked: true }),
      doc('# Inline', { runtimeDelivery: 'inline' }),
      doc('# Facilitated', { surfacePolicy: 'facilitated' }),
      doc('# No token', { slideFitToken: undefined }),
      doc('# Invalid token', { slideFitToken: 'bad' }),
    ]) {
      expect(d.querySelector('script[data-slide-fit],html[data-cynario-auto-fit]')).toBeNull();
    }
  });
});
