/**
 * Unit pins for `placedChoiceIds` — the live-derived set of output ids a scene
 * PLACES inline via a `[label](choice:id)` marker (guarded-paths Design C). This
 * set is what suppresses a placed choice's duplicate button in the player +
 * preview, and — because it is derived, never stored — deleting the marker
 * demotes the choice back to a button for free.
 */
import { describe, it, expect } from 'vitest';
import {
  placedChoiceIds,
  placedInputIds,
  choiceMarkerOccurrences,
  buildChoiceMarker,
  insertMarkerAt,
} from './choiceMarkers';

describe('placedChoiceIds', () => {
  it('finds the id of a single placement marker', () => {
    const ids = placedChoiceIds('You could [slip out the back](choice:out-back) now.');
    expect(ids).toEqual(new Set(['out-back']));
  });

  it('finds multiple ids across the content', () => {
    const ids = placedChoiceIds('[Fight](choice:a) or [flee](choice:b_2), or [hide](choice:c-3).');
    expect(ids).toEqual(new Set(['a', 'b_2', 'c-3']));
  });

  it('dedups a repeated id', () => {
    const ids = placedChoiceIds('[here](choice:x) and again [there](choice:x)');
    expect([...ids]).toEqual(['x']);
    expect(ids.size).toBe(1);
  });

  it('ignores ordinary markdown links (not choice: markers)', () => {
    const ids = placedChoiceIds(
      '[docs](https://example.com) and [anchor](#top) and [rel](./page.md)'
    );
    expect(ids.size).toBe(0);
  });

  it('ignores a bad-charset id (over-long / illegal chars) — mirrors the engine cap', () => {
    const tooLong = 'a'.repeat(65);
    const ids = placedChoiceIds(`[x](choice:has space) [y](choice:${tooLong}) [z](choice:ok_1)`);
    expect(ids).toEqual(new Set(['ok_1']));
  });

  it('returns an empty set for empty / marker-free content (fast path)', () => {
    expect(placedChoiceIds('').size).toBe(0);
    expect(placedChoiceIds('Plain prose with no markers at all.').size).toBe(0);
  });

  it('does not confuse an input marker for a choice one', () => {
    expect(placedChoiceIds('[a](input:x) and [b](choice:y)')).toEqual(new Set(['y']));
  });
});

describe('placedInputIds', () => {
  it('finds the id of a single input placement marker', () => {
    const ids = placedInputIds('Enter [your answer](input:ans) below.');
    expect(ids).toEqual(new Set(['ans']));
  });

  it('finds multiple ids across the content', () => {
    const ids = placedInputIds('[a](input:one) then [b](input:two_2), [c](input:three-3).');
    expect(ids).toEqual(new Set(['one', 'two_2', 'three-3']));
  });

  it('dedups a repeated id', () => {
    const ids = placedInputIds('[here](input:x) and again [there](input:x)');
    expect([...ids]).toEqual(['x']);
  });

  it('ignores ordinary links and choice markers (not input: markers)', () => {
    const ids = placedInputIds('[docs](https://example.com) and [go](choice:pick)');
    expect(ids.size).toBe(0);
  });

  it('ignores a bad-charset id (over-long / illegal chars) — mirrors the engine cap', () => {
    const tooLong = 'a'.repeat(65);
    const ids = placedInputIds(`[x](input:has space) [y](input:${tooLong}) [z](input:ok_1)`);
    expect(ids).toEqual(new Set(['ok_1']));
  });

  it('returns an empty set for empty / marker-free content (fast path)', () => {
    expect(placedInputIds('').size).toBe(0);
    expect(placedInputIds('Plain prose with no markers at all.').size).toBe(0);
  });
});

describe('choiceMarkerOccurrences', () => {
  it('finds the single placement of an id, with span + baked label', () => {
    const content = 'You could [Continue →](choice:go) now.';
    const occ = choiceMarkerOccurrences(content, 'go');
    expect(occ).toHaveLength(1);
    expect(occ[0].label).toBe('Continue →');
    // The span round-trips to the exact marker source.
    expect(content.slice(occ[0].from, occ[0].to)).toBe('[Continue →](choice:go)');
  });

  it('returns every occurrence of ONE id in document order (multiple placements)', () => {
    const content = 'First [Go](choice:x), later [Go again](choice:x), end.';
    const occ = choiceMarkerOccurrences(content, 'x');
    expect(occ.map((o) => o.label)).toEqual(['Go', 'Go again']);
    expect(occ[0].from).toBeLessThan(occ[1].from);
    expect(content.slice(occ[1].from, occ[1].to)).toBe('[Go again](choice:x)');
  });

  it('scopes to the requested id — ignores other ids and input markers', () => {
    const content = '[A](choice:a) [B](choice:b) [C](input:a)';
    expect(choiceMarkerOccurrences(content, 'a')).toHaveLength(1);
    expect(choiceMarkerOccurrences(content, 'a')[0].label).toBe('A');
    expect(choiceMarkerOccurrences(content, 'b')[0].label).toBe('B');
  });

  it('extracts a baked label that differs from the output label (mismatch surface)', () => {
    const occ = choiceMarkerOccurrences('go [Continue on →](choice:c)', 'c');
    expect(occ[0].label).toBe('Continue on →');
  });

  it('returns empty for an unplaced id / empty / marker-free content', () => {
    expect(choiceMarkerOccurrences('[here](choice:x)', 'y')).toEqual([]);
    expect(choiceMarkerOccurrences('', 'x')).toEqual([]);
    expect(choiceMarkerOccurrences('plain prose', 'x')).toEqual([]);
  });
});

describe('buildChoiceMarker', () => {
  it('builds a parseable marker from an id + label', () => {
    const marker = buildChoiceMarker('go-1', 'Continue →');
    expect(marker).toBe('[Continue →](choice:go-1)');
    // Round-trips through the scanner it feeds.
    expect(choiceMarkerOccurrences(marker, 'go-1')).toHaveLength(1);
  });

  it('strips link-breaking chars so the marker always parses', () => {
    const marker = buildChoiceMarker('x', 'a [nested] label\nwrap');
    expect(marker).toBe('[a nested labelwrap](choice:x)');
    expect(placedChoiceIds(marker)).toEqual(new Set(['x']));
  });

  it('falls back to "choice" for an empty / whitespace / missing label', () => {
    expect(buildChoiceMarker('x', '')).toBe('[choice](choice:x)');
    expect(buildChoiceMarker('x', '   ')).toBe('[choice](choice:x)');
    expect(buildChoiceMarker('x', undefined)).toBe('[choice](choice:x)');
  });
});

describe('insertMarkerAt', () => {
  const M = '[Go](choice:g)';

  it('inserts exactly at a valid caret offset', () => {
    expect(insertMarkerAt('abcd', M, 2)).toBe(`ab${M}cd`);
    expect(insertMarkerAt('abcd', M, 0)).toBe(`${M}abcd`);
    expect(insertMarkerAt('abcd', M, 4)).toBe(`abcd${M}`);
  });

  it('appends on a blank line at the END when caret is null (never doc-start)', () => {
    expect(insertMarkerAt('First paragraph.', M, null)).toBe(`First paragraph.\n\n${M}\n`);
  });

  it('collapses trailing whitespace before the appended marker', () => {
    expect(insertMarkerAt('Done.\n\n  \n', M, null)).toBe(`Done.\n\n${M}\n`);
  });

  it('places the marker alone for empty content', () => {
    expect(insertMarkerAt('', M, null)).toBe(`${M}\n`);
    expect(insertMarkerAt('   \n', M, null)).toBe(`${M}\n`);
  });

  it('falls back to append for an out-of-range caret (fail-safe)', () => {
    expect(insertMarkerAt('abc', M, 99)).toBe(`abc\n\n${M}\n`);
    expect(insertMarkerAt('abc', M, -1)).toBe(`abc\n\n${M}\n`);
  });
});
