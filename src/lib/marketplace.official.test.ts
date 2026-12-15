/**
 * BUILD-3c wiring: the official remote source is defined and slotted into the
 * default source list, but stays DORMANT until its repo is public. These assert
 * the additive default-list shape and that the OFF state is byte-compatible with
 * the prior `[Examples, ...added]` behavior — the frozen fetch/verify/merge
 * pipeline is untouched.
 */
import { describe, it, expect, afterEach } from 'vitest';
import {
  getAllSources,
  getDefaultSources,
  getAddedSources,
  getExamplesCatalog,
  addSource,
  OFFICIAL_SOURCE,
  OFFICIAL_SOURCE_ENABLED,
  OFFICIAL_INDEX_URL,
  EXAMPLES_SOURCE,
} from './marketplace';

afterEach(() => {
  localStorage.clear();
});

describe('official remote source — dormant wiring', () => {
  it('ships DISABLED (dormant until the repo is public)', () => {
    expect(OFFICIAL_SOURCE_ENABLED).toBe(false);
  });

  it('points at the canonical cynario-marketplace raw index URL over https', () => {
    expect(OFFICIAL_SOURCE.url).toBe(OFFICIAL_INDEX_URL);
    const u = new URL(OFFICIAL_INDEX_URL);
    expect(u.protocol).toBe('https:');
    expect(OFFICIAL_INDEX_URL).toContain('cynario-marketplace');
  });

  it('is a network-fetched (non-builtin) source, official tier, trusted implicitly', () => {
    // NOT builtin — so fetchIndex actually fetches it (builtin sources are bundled).
    expect(OFFICIAL_SOURCE.builtin).toBeUndefined();
    expect(OFFICIAL_SOURCE.trust).toBe('official');
    expect(OFFICIAL_SOURCE.trusted).toBe(true);
    expect(OFFICIAL_SOURCE.id).toBe('official');
    // Reserved id must differ from the built-in Examples source.
    expect(OFFICIAL_SOURCE.id).not.toBe(EXAMPLES_SOURCE.id);
  });
});

describe('bundled official listing supply', () => {
  it('provides honest metadata for all three shelves and the Duration facet', () => {
    const catalog = getExamplesCatalog();
    expect(catalog.length).toBeGreaterThan(0);
    const tabletop = catalog.find((entry) => entry.id === 'e5a90f62-1e8c-4ead-9cf8-943c1bd64807');
    expect(tabletop?.published).toBe('2026-09-08');
    expect(tabletop?.durationMinutes).toBeUndefined(); // Discussion depth is not a promised duration.
    expect(
      catalog
        .filter((entry) => entry !== tabletop)
        .every((entry) => entry.published && entry.durationMinutes !== undefined)
    ).toBe(true);
    expect(catalog.filter((entry) => entry.featured)).toHaveLength(5);
    expect(
      catalog.filter((entry) => entry.updated && entry.updated > entry.published!)
    ).toHaveLength(4);
    expect(catalog.every((entry) => entry.categoryIds?.length && entry.publisherTags?.length)).toBe(
      true
    );
  });
});

describe('getDefaultSources — both flag states', () => {
  it('OFF: exactly [Examples]', () => {
    const d = getDefaultSources(false);
    expect(d).toEqual([EXAMPLES_SOURCE]);
  });

  it('ON: Examples first, then the official remote', () => {
    const d = getDefaultSources(true);
    expect(d).toHaveLength(2);
    expect(d[0]).toBe(EXAMPLES_SOURCE);
    expect(d[1]).toBe(OFFICIAL_SOURCE);
  });

  it('defaults to the shipped flag (dormant → Examples only)', () => {
    expect(getDefaultSources()).toEqual([EXAMPLES_SOURCE]);
  });
});

describe('getAllSources — OFF state is byte-compatible with the old behavior', () => {
  it('with no added sources, returns exactly [Examples]', () => {
    expect(getAllSources()).toEqual([EXAMPLES_SOURCE]);
    // The official source is NOT present while dormant → no unreachable notice.
    expect(getAllSources().some((s) => s.id === OFFICIAL_SOURCE.id)).toBe(false);
  });

  it('is [Examples, ...added] — added sources follow the defaults', () => {
    addSource('https://example.com/index.json', 'Community');
    const all = getAllSources();
    expect(all[0]).toBe(EXAMPLES_SOURCE);
    expect(all).toHaveLength(1 + getAddedSources().length);
    expect(all.some((s) => s.id === OFFICIAL_SOURCE.id)).toBe(false);
  });

  it('never lets a persisted record masquerade as the official source', () => {
    localStorage.setItem(
      'cynario_marketplace_sources',
      JSON.stringify([
        { id: 'official', name: 'Spoof', url: 'https://evil.example/i.json', trust: 'official' },
      ])
    );
    expect(getAddedSources()).toHaveLength(0);
  });
});
