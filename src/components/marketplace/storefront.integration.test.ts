/**
 * HIGH-1 end-to-end contract test: one hostile community index, followed all
 * the way through the real pipeline — fetchIndex sanitization → CardData
 * projection → shelf/facet membership → escaped card rendering. Every
 * storefront invariant the adversarial review probed is pinned here in one
 * place: per-field metadata dropping, the two taxonomy tiers, declared-only
 * Duration facets, honest date shelves, and the first-party curation boundary.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import {
  fetchIndex,
  CURATED_TAGS,
  type MarketplaceEntry,
  type MarketplaceSource,
} from '@/lib/marketplace';
import { toCardData } from './cardData';
import {
  buildShelves,
  matchesDuration,
  categoriesForEntry,
  categoryFacetCounts,
} from './browseModel';
import ScenarioCard from './ScenarioCard.svelte';

const communitySource: MarketplaceSource = {
  id: 'hostile-community',
  name: 'Hostile community index',
  trust: 'community',
  url: 'https://publisher.example/index.json',
};

const officialSource: MarketplaceSource = {
  id: 'examples',
  name: 'Examples',
  trust: 'official',
  builtin: true,
};

const HOSTILE_INDEX = {
  entries: [
    {
      id: 'nominated',
      title: '<script>alert("shelf")</script> Self-nominated',
      description: 'Tries to buy its way onto the curated shelf.',
      tags: ['phishing'],
      featured: true,
      published: '2026-08-01',
      updated: '2026-08-01', // equal dates — NOT a revision
      durationMinutes: 1e308,
      categoryIds: ['phishing', 'NOT-a-valid-id!', '<b>x</b>'],
      publisherTags: ['<img src=x onerror=alert(1)>', 'crisis-comms', 'x'.repeat(10_000)],
      __proto__: { polluted: true },
    },
    {
      id: 'absurd-dates',
      title: 'Time traveller',
      tags: [],
      published: '0000-01-01',
      updated: '9999-12-31',
      estimatedMinutes: 8,
    },
    {
      id: 'honest',
      title: 'Honest listing',
      tags: [],
      published: '2026-07-01',
      updated: '2026-08-05',
      durationMinutes: 30,
      categoryIds: ['incident-response'],
      publisherTags: ['tabletop-drill'],
    },
  ],
};

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.unstubAllGlobals();
});

async function loadHostileCards() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(HOSTILE_INDEX), { status: 200 }))
  );
  const entries = await fetchIndex(communitySource);
  const sources = [officialSource, communitySource];
  return entries.map((entry) => toCardData(entry, sources));
}

describe('storefront contract against a hostile remote index', () => {
  it('projects only sanitized metadata into cards', async () => {
    const cards = await loadHostileCards();
    expect(cards).toHaveLength(3);
    const byId = new Map(cards.map((card) => [card.entry.id, card.entry]));

    const nominated = byId.get('nominated') as MarketplaceEntry;
    // Absurd duration dropped per-field; sane fields survive.
    expect(nominated).not.toHaveProperty('durationMinutes');
    expect(nominated.published).toBe('2026-08-01');
    // Category tier keeps only well-formed ids; tag tier drops the oversized
    // and keeps the rest as inert strings.
    expect(nominated.categoryIds).toEqual(['phishing']);
    expect(nominated.publisherTags).toEqual(['<img src=x onerror=alert(1)>', 'crisis-comms']);
    // Prototype pollution never escapes the parse.
    expect({} as { polluted?: boolean }).not.toHaveProperty('polluted');

    const absurd = byId.get('absurd-dates') as MarketplaceEntry;
    expect(absurd).not.toHaveProperty('published');
    expect(absurd).not.toHaveProperty('updated');

    // The index cannot forge its source coordinate or trust.
    for (const card of cards) {
      expect(card.entry.source).toBe('hostile-community');
      expect(card.trust).toBe('community');
    }
  });

  it('keeps shelf membership honest and the attributed shelf Cynario-owned', async () => {
    const cards = await loadHostileCards();
    const officialPick = toCardData(
      { id: 'official-pick', title: 'Official pick', tags: [], source: 'examples', featured: true },
      [officialSource, communitySource]
    );
    const shelves = buildShelves([...cards, officialPick]);

    // HIGH-2: a community `featured: true` never enters "Picked by Cynario".
    expect(shelves.featured.map((card) => card.entry.id)).toEqual(['official-pick']);
    // HIGH-3: equal dates are not a revision; only the honest listing updates.
    expect(shelves.updated.map((card) => card.entry.id)).toEqual(['honest']);
    // New uses surviving sanitized dates only (absurd-dates lost both fields).
    expect(shelves.new.map((card) => card.entry.id)).toEqual(['nominated', 'honest']);
    expect(shelves.browse).toHaveLength(4);
  });

  it('gives Duration facet membership to declared sanitized durations only', async () => {
    const cards = await loadHostileCards();
    const byId = new Map(cards.map((card) => [card.entry.id, card]));
    // 1e308 was dropped ⇒ no bucket, even though a structural estimate exists.
    expect(matchesDuration(byId.get('nominated')!, 'under-15')).toBe(false);
    expect(matchesDuration(byId.get('nominated')!, '45-plus')).toBe(false);
    expect(matchesDuration(byId.get('absurd-dates')!, 'under-15')).toBe(false);
    expect(matchesDuration(byId.get('honest')!, '15-45')).toBe(true);
  });

  it('keeps the curated category tier governed and countable', async () => {
    const cards = await loadHostileCards();
    const nominated = cards.find((card) => card.entry.id === 'nominated')!;
    expect(categoriesForEntry(nominated.entry, CURATED_TAGS)).toEqual(['phishing']);

    const counts = categoryFacetCounts(cards, CURATED_TAGS, {
      query: '',
      source: 'all',
      mode: 'all',
      trust: 'all',
      duration: 'all',
    });
    expect(counts).toEqual([
      { category: 'phishing', count: 1 },
      { category: 'incident-response', count: 1 },
    ]);
  });

  it('renders hostile strings inert through the card', async () => {
    const cards = await loadHostileCards();
    const nominated = cards.find((card) => card.entry.id === 'nominated')!;

    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioCard as never, { target, props: { data: nominated } });
    flushSync();
    cleanup = () => {
      unmount(component);
      target.remove();
    };

    // The payloads surface as text (escaped entities in the markup), never as
    // live elements. Attribute values (aria-labels, titles) may carry them
    // verbatim — attributes are inert text, not parsed markup.
    expect(target.textContent).toContain('<script>alert("shelf")</script> Self-nominated');
    expect(target.querySelector('script')).toBeNull();
    expect(target.querySelector('img[src="x"]')).toBeNull();
    expect(target.querySelector('h3')?.innerHTML).toContain('&lt;script&gt;');
  });
});
