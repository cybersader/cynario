/**
 * Pure browse-model logic for the data-driven marketplace grid — the honest
 * core that the DOM-toggle browse could not do: merge/dedupe across sources,
 * cross-source filter, sort-across-all, facet counts over the merged set (with
 * the documented single-select tag semantic), and load-more pagination.
 */
import { describe, it, expect } from 'vitest';
import type { MarketplaceEntry } from '@/lib/marketplace';
import type { CardData } from './cardData';
import {
  mergeEntries,
  matchesFilter,
  matchesTrust,
  matchesCard,
  matchesMode,
  matchesDuration,
  modeFacetCounts,
  categoryFacetCounts,
  filterEntries,
  sortCards,
  durationBucket,
  FEATURED_SHELF_LIMIT,
  facetCounts,
  sourceCounts,
  buildShelves,
  paginate,
} from './browseModel';

function entry(over: Partial<MarketplaceEntry> & { id: string }): MarketplaceEntry {
  return {
    title: over.id,
    tags: [],
    source: 'examples',
    ...over,
  } as MarketplaceEntry;
}

/** Minimal CardData stub for sort tests (only the fields sortCards reads). */
function card(id: string, over: Partial<CardData> = {}): CardData {
  return {
    entry: entry({ id, title: id }),
    leadTag: 'X',
    sourceName: 'Examples',
    trust: 'official',
    trustLabel: 'Official',
    trustChip: '',
    abstractPreview: { variant: 0, modes: [] },
    previewMedia: null,
    media: null,
    sceneModes: null,
    runnable: true,
    minsLabel: '5-min',
    ...over,
  } as CardData;
}

describe('mergeEntries', () => {
  it('keeps equal ids from distinct sources and dedupes only exact coordinates', () => {
    const examples = [
      entry({ id: 'a', source: 'examples' }),
      entry({ id: 'b', source: 'examples' }),
    ];
    const remote = [
      entry({ id: 'b', source: 'remote' }),
      entry({ id: 'b', source: 'remote' }),
      entry({ id: 'c', source: 'remote' }),
    ];
    const merged = mergeEntries([examples, remote]);
    expect(merged.map((e) => `${e.source}:${e.id}`)).toEqual([
      'examples:a',
      'examples:b',
      'remote:b',
      'remote:c',
    ]);
  });

  it('returns an empty catalog for no lists', () => {
    expect(mergeEntries([])).toEqual([]);
  });
});

describe('matchesFilter / filterEntries', () => {
  const set = [
    entry({
      id: '1',
      title: 'Spot the Phish',
      tags: ['phishing', 'awareness'],
      source: 'examples',
    }),
    entry({
      id: '2',
      title: 'Evac Drill',
      tags: ['safety'],
      source: 'examples',
      description: 'muster point',
    }),
    entry({ id: '3', title: 'Onboarding', tags: ['onboarding'], source: 'remote' }),
  ];

  it('filters by source across the merged set', () => {
    expect(filterEntries(set, { query: '', tag: null, source: 'remote' }).map((e) => e.id)).toEqual(
      ['3']
    );
    expect(filterEntries(set, { query: '', tag: null, source: 'all' })).toHaveLength(3);
  });

  it('filters by tag', () => {
    expect(
      filterEntries(set, { query: '', tag: 'safety', source: 'all' }).map((e) => e.id)
    ).toEqual(['2']);
  });

  it('searches title, description, and tags case-insensitively', () => {
    expect(matchesFilter(set[0], { query: 'PHISH', tag: null, source: 'all' })).toBe(true); // title
    expect(matchesFilter(set[1], { query: 'muster', tag: null, source: 'all' })).toBe(true); // description
    expect(matchesFilter(set[0], { query: 'awareness', tag: null, source: 'all' })).toBe(true); // tag
    expect(matchesFilter(set[2], { query: 'phish', tag: null, source: 'all' })).toBe(false);
  });

  it('combines source + tag + text (all must pass)', () => {
    expect(
      filterEntries(set, { query: 'onboard', tag: 'onboarding', source: 'remote' }).map((e) => e.id)
    ).toEqual(['3']);
    expect(
      filterEntries(set, { query: 'onboard', tag: 'onboarding', source: 'examples' })
    ).toHaveLength(0);
  });
});

describe('matchesTrust', () => {
  it("passes everything when the tier is 'all'", () => {
    expect(matchesTrust('official', 'all')).toBe(true);
    expect(matchesTrust('community', 'all')).toBe(true);
    expect(matchesTrust('org', 'all')).toBe(true);
  });

  it('matches only the selected tier otherwise', () => {
    expect(matchesTrust('official', 'official')).toBe(true);
    expect(matchesTrust('community', 'official')).toBe(false);
    expect(matchesTrust('org', 'org')).toBe(true);
    expect(matchesTrust('official', 'org')).toBe(false);
  });
});

describe('matchesCard', () => {
  const c = card('1', {
    entry: entry({ id: '1', title: 'Spot the Phish', tags: ['phishing'], source: 'examples' }),
    trust: 'official',
  });

  it('composes the source/tag/text filter with the trust tier', () => {
    expect(
      matchesCard(c, { query: 'phish', tag: 'phishing', source: 'examples' }, 'official')
    ).toBe(true);
    // trust mismatch fails even when the text/tag/source filter passes
    expect(matchesCard(c, { query: 'phish', tag: null, source: 'all' }, 'community')).toBe(false);
    // 'all' trust never constrains
    expect(matchesCard(c, { query: '', tag: null, source: 'all' }, 'all')).toBe(true);
  });
});

describe('Scene Mode facets', () => {
  const decision = { mode: 'decision' as const, label: 'Decision', count: 2 };
  const video = { mode: 'video' as const, label: 'Video', count: 1 };
  const slides = { mode: 'slides' as const, label: 'Slides', count: 1 };
  const cards = [
    card('mixed', {
      entry: entry({ id: 'mixed', source: 'org', tags: ['awareness'] }),
      trust: 'org',
      sceneModes: {
        kind: 'mixed',
        totalScenes: 3,
        modes: [decision, video],
        text: 'Decision 2, Video 1',
      },
    }),
    card('slides', {
      entry: entry({ id: 'slides', source: 'org', tags: ['awareness'] }),
      trust: 'org',
      sceneModes: {
        kind: 'single',
        totalScenes: 1,
        modes: [slides],
        text: 'Slides',
      },
    }),
    card('unknown', {
      entry: entry({ id: 'unknown', source: 'remote', tags: ['awareness'] }),
      trust: 'community',
      sceneModes: null,
    }),
  ];

  it('matches a mixed scenario in every Mode it contains, never by preview media', () => {
    expect(matchesMode(cards[0], 'decision')).toBe(true);
    expect(matchesMode(cards[0], 'video')).toBe(true);
    expect(matchesMode(cards[0], 'slides')).toBe(false);
    expect(matchesMode(cards[2], 'video')).toBe(false);
    expect(matchesMode(cards[2], 'all')).toBe(true);
  });

  it('counts Modes with source/tag/trust applied and the Mode dimension cleared', () => {
    expect(modeFacetCounts(cards, { query: '', tag: 'awareness', source: 'org' }, 'org')).toEqual([
      { mode: 'decision', count: 1 },
      { mode: 'slides', count: 1 },
      { mode: 'video', count: 1 },
    ]);
  });
});

describe('Duration facets', () => {
  const short = card('short', {
    entry: entry({ id: 'short', estimatedMinutes: 55, durationMinutes: 10 }),
  });
  const medium = card('medium', {
    entry: entry({ id: 'medium', estimatedMinutes: 20, durationMinutes: 30 }),
  });
  const long = card('long', {
    entry: entry({ id: 'long', estimatedMinutes: 8, durationMinutes: 60 }),
  });
  const legacy = card('legacy', {
    entry: entry({ id: 'legacy', estimatedMinutes: 12 }),
  });

  it('buckets by DECLARED listing duration only — structural estimates never enter facets', () => {
    expect(matchesDuration(short, 'under-15')).toBe(true);
    expect(matchesDuration(medium, '15-45')).toBe(true);
    expect(matchesDuration(long, '45-plus')).toBe(true);
    expect(matchesDuration(short, '45-plus')).toBe(false);
    // A legacy estimate keeps powering the display label and sort, but a
    // listing with no declared duration belongs to no facet bucket.
    expect(matchesDuration(legacy, 'under-15')).toBe(false);
    expect(matchesDuration(legacy, '15-45')).toBe(false);
    expect(matchesDuration(legacy, '45-plus')).toBe(false);
    expect(matchesDuration(legacy, 'all')).toBe(true);
  });
});

describe('category facets', () => {
  const categories = ['phishing', 'incident-response', 'onboarding'];
  const cards = [
    card('featured', {
      entry: entry({
        id: 'featured',
        title: 'Featured phish',
        source: 'examples',
        tags: ['email'],
        categoryIds: ['phishing'],
      }),
      trust: 'official',
    }),
    card('remote', {
      entry: entry({
        id: 'remote',
        title: 'Remote response',
        source: 'remote',
        tags: ['incident-response', 'triage'],
      }),
      trust: 'community',
    }),
    card('onboarding', {
      entry: entry({
        id: 'onboarding',
        title: 'New starter',
        source: 'examples',
        tags: ['onboarding'],
      }),
      trust: 'official',
    }),
  ];

  it('reacts to search and source scope while clearing only the category dimension', () => {
    expect(
      categoryFacetCounts(cards, categories, {
        query: '',
        source: 'all',
        mode: 'all',
        trust: 'all',
        duration: 'all',
      })
    ).toEqual([
      { category: 'phishing', count: 1 },
      { category: 'incident-response', count: 1 },
      { category: 'onboarding', count: 1 },
    ]);

    expect(
      categoryFacetCounts(cards, categories, {
        query: 'remote',
        source: 'remote',
        mode: 'all',
        trust: 'all',
        duration: 'all',
      })
    ).toEqual([{ category: 'incident-response', count: 1 }]);
  });
});

describe('storefront shelves', () => {
  const cards = [
    card('featured', {
      entry: entry({
        id: 'featured',
        featured: true,
        published: '2026-08-08',
        updated: '2026-08-09',
      }),
    }),
    card('newest', {
      entry: entry({ id: 'newest', published: '2026-08-10' }),
    }),
    card('updated', {
      entry: entry({ id: 'updated', published: '2026-07-01', updated: '2026-08-10' }),
    }),
    card('legacy'),
    card('invalid', {
      entry: entry({
        id: 'invalid',
        published: 'not-a-date',
        updated: '<script>alert(1)</script>',
        featured: 'yes' as unknown as boolean,
      }),
    }),
  ];

  it('uses only valid optional listing metadata and keeps Browse all complete', () => {
    const shelves = buildShelves(cards);
    expect(shelves.featured.map((item) => item.entry.id)).toEqual(['featured']);
    expect(shelves.new.map((item) => item.entry.id)).toEqual(['newest', 'featured', 'updated']);
    expect(shelves.updated.map((item) => item.entry.id)).toEqual(['updated', 'featured']);
    expect(shelves.browse).toHaveLength(cards.length);
  });

  it('does not invent a curated shelf when featured metadata is absent', () => {
    const shelves = buildShelves([card('legacy')]);
    expect(shelves.featured).toEqual([]);
    expect(shelves.new).toEqual([]);
    expect(shelves.updated).toEqual([]);
  });

  it('never lets a non-Cynario source self-select into the attributed Featured shelf', () => {
    const communityNominated = card('community-nominated', {
      entry: entry({
        id: 'community-nominated',
        source: 'publisher.example',
        featured: true,
        published: '2026-08-01',
      }),
      trust: 'community',
    });
    const orgNominated = card('org-nominated', {
      entry: entry({ id: 'org-nominated', source: 'org-index', featured: true }),
      trust: 'org',
    });
    const officialPick = card('official-pick', {
      entry: entry({ id: 'official-pick', featured: true }),
    });

    const shelves = buildShelves([communityNominated, orgNominated, officialPick]);
    // "Picked by Cynario" is app-owned curation: publisher nominations from
    // community/org sources are ordinary listing data, never attributed supply.
    expect(shelves.featured.map((item) => item.entry.id)).toEqual(['official-pick']);
    expect(shelves.new.map((item) => item.entry.id)).toEqual(['community-nominated']);
    expect(shelves.browse).toHaveLength(3);
  });
});

describe('sortCards', () => {
  const order = ['a', 'b', 'c'];
  const cards = [
    card('c', {
      entry: entry({ id: 'c', estimatedMinutes: 2 }),
      minsLabel: '2-min',
    }),
    card('a', {
      entry: entry({ id: 'a', title: 'Zebra', estimatedMinutes: 8 }),
      minsLabel: '8-min',
    }),
    card('b', {
      entry: entry({ id: 'b', title: 'Apple', estimatedMinutes: 5 }),
      minsLabel: '5-min',
    }),
  ];

  it('recommended restores the canonical order', () => {
    expect(sortCards(cards, 'recommended', order).map((c) => c.entry.id)).toEqual(['a', 'b', 'c']);
  });

  it('title sorts A–Z', () => {
    // Case-insensitive: 'c' sorts before 'Zebra'.
    expect(sortCards(cards, 'title', order).map((c) => c.entry.title)).toEqual([
      'Apple',
      'c',
      'Zebra',
    ]);
  });

  it('keeps unknown durations last and stable in both directions', () => {
    const unknown = [card('unknown-a'), card('unknown-b')];
    for (const key of ['shortest', 'longest'] as const) {
      expect(sortCards([unknown[0], ...cards, unknown[1]], key, []).slice(-2)).toEqual(unknown);
    }
  });

  it('searches words unique to the visible editorial premise', () => {
    expect(
      matchesFilter(entry({ id: 'exercise', premise: 'Contain the spill' }), {
        query: 'the spill',
        source: 'all',
        tag: null,
      })
    ).toBe(true);
  });

  it('shortest sorts by ascending minutes', () => {
    expect(sortCards(cards, 'shortest', order).map((c) => c.entry.id)).toEqual(['c', 'b', 'a']);
  });

  it('longest sorts by descending listing time without inspecting content', () => {
    expect(sortCards(cards, 'longest', order).map((c) => c.entry.id)).toEqual(['a', 'b', 'c']);
  });

  it('does not mutate the input array', () => {
    const input = [...cards];
    sortCards(input, 'title', order);
    expect(input.map((c) => c.entry.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('listing shelf derivations', () => {
  it('buckets duration at the locked <15 / 15–45 / 45+ edges', () => {
    expect(durationBucket(undefined)).toBeNull();
    expect(durationBucket(0)).toBe('under-15');
    expect(durationBucket(14.99)).toBe('under-15');
    expect(durationBucket(15)).toBe('15-45');
    expect(durationBucket(45)).toBe('15-45');
    expect(durationBucket(45.01)).toBe('45-plus');
  });

  it('requires a real revision for Updated — equal-date and backdated entries are omitted', () => {
    const set = [
      card('same-day', {
        entry: entry({ id: 'same-day', published: '2026-08-09', updated: '2026-08-09' }),
      }),
      card('backdated', {
        entry: entry({ id: 'backdated', published: '2026-08-08', updated: '2026-08-07' }),
      }),
      card('updated-only', {
        entry: entry({ id: 'updated-only', updated: '2026-08-10' }),
      }),
      card('real-revision', {
        entry: entry({ id: 'real-revision', published: '2026-07-01', updated: '2026-08-10' }),
      }),
    ];

    const shelves = buildShelves(set);
    expect(shelves.updated.map((item) => item.entry.id)).toEqual(['real-revision']);
    expect(shelves.new.map((item) => item.entry.id)).toEqual([
      'same-day',
      'backdated',
      'real-revision',
    ]);
  });

  it('caps Featured supply in canonical catalog order', () => {
    const set = Array.from({ length: FEATURED_SHELF_LIMIT + 2 }, (_, index) =>
      card(`featured-${index}`, { entry: entry({ id: `featured-${index}`, featured: true }) })
    );

    expect(buildShelves(set).featured.map((item) => item.entry.id)).toEqual(
      set.slice(0, FEATURED_SHELF_LIMIT).map((item) => item.entry.id)
    );
  });
});

describe('facetCounts', () => {
  const tags = ['phishing', 'awareness', 'safety', 'onboarding'];
  const set = [
    entry({ id: '1', tags: ['phishing', 'awareness'], source: 'examples' }),
    entry({ id: '2', tags: ['phishing'], source: 'examples' }),
    entry({ id: '3', tags: ['safety'], source: 'remote' }),
  ];

  it('counts curated tags across the merged set, dropping zero counts', () => {
    const f = facetCounts(set, tags, { query: '', source: 'all' });
    expect(f).toEqual([
      { tag: 'phishing', count: 2 },
      { tag: 'awareness', count: 1 },
      { tag: 'safety', count: 1 },
    ]);
  });

  it('reflects the active source filter', () => {
    const f = facetCounts(set, tags, { query: '', source: 'remote' });
    expect(f).toEqual([{ tag: 'safety', count: 1 }]);
  });

  it('reflects the search query but ignores the active tag (single-select semantic)', () => {
    // Even though only phishing entries exist, counts are computed as if the tag
    // dimension were cleared, so awareness still shows within the phishing view.
    const f = facetCounts(set, tags, { query: 'phish', source: 'all' });
    expect(f).toEqual([
      { tag: 'phishing', count: 2 },
      { tag: 'awareness', count: 1 },
    ]);
  });
});

describe('sourceCounts', () => {
  it('counts entries per source', () => {
    const set = [
      entry({ id: '1', source: 'examples' }),
      entry({ id: '2', source: 'examples' }),
      entry({ id: '3', source: 'remote' }),
    ];
    expect(sourceCounts(set)).toEqual({ examples: 2, remote: 1 });
  });
});

describe('paginate', () => {
  const items = Array.from({ length: 30 }, (_, i) => i);

  it('windows to the shown count and reports remaining', () => {
    const p = paginate(items, 24);
    expect(p.visible).toHaveLength(24);
    expect(p.hasMore).toBe(true);
    expect(p.remaining).toBe(6);
  });

  it('has no more when everything fits', () => {
    const p = paginate(items.slice(0, 10), 24);
    expect(p.visible).toHaveLength(10);
    expect(p.hasMore).toBe(false);
    expect(p.remaining).toBe(0);
  });
});
