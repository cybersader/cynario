import { describe, expect, it } from 'vitest';
import { markerPlainText } from './choiceMarkers';

/**
 * Owner report (2026-08-05, screenshot): a canvas Scene card rendered
 * `[New path](choice:5d648b90-a556-4ebe-ac69-e91a19b2d857)` as literal text,
 * because the card printed `data.content` verbatim.
 */
describe('markerPlainText', () => {
  it('reduces a choice placement marker to its link text', () => {
    expect(markerPlainText('[New path](choice:5d648b90-a556-4ebe-ac69-e91a19b2d857)')).toBe(
      'New path'
    );
  });

  it('reduces an input placement marker to its link text', () => {
    expect(markerPlainText('Tell me [your name](input:who) please')).toBe(
      'Tell me your name please'
    );
  });

  it('handles several markers of both kinds in one Scene', () => {
    expect(markerPlainText('[Fight](choice:a) or [flee](choice:b), say [why](input:c).')).toBe(
      'Fight or flee, say why.'
    );
  });

  it('leaves ordinary markdown links alone — it is not a Markdown renderer', () => {
    const ordinary = 'See [the docs](https://example.com/guide) first.';
    expect(markerPlainText(ordinary)).toBe(ordinary);
  });

  it('leaves prose without markers untouched', () => {
    expect(markerPlainText('Just some scene text.')).toBe('Just some scene text.');
  });

  it('is safe on empty content', () => {
    expect(markerPlainText('')).toBe('');
  });

  it('is not confused by a marker whose label is empty', () => {
    expect(markerPlainText('before [](choice:x) after')).toBe('before  after');
  });

  it('is repeatable — the shared global regexes do not carry lastIndex between calls', () => {
    const input = '[A](choice:one) and [B](choice:two)';
    expect(markerPlainText(input)).toBe('A and B');
    expect(markerPlainText(input)).toBe('A and B');
    expect(markerPlainText(input)).toBe('A and B');
  });
});
