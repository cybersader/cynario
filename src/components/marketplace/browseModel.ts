/**
 * Pure, SSR-safe browse logic for the data-driven marketplace grid.
 *
 * The marketplace browse island renders its card grid FROM the merged catalog
 * (built-in Examples + any remote sources) rather than toggling the visibility
 * of server-rendered DOM cards. These functions are the honest core of that:
 * merge/dedupe, filter (search + tag + source), sort across the whole set,
 * facet counts over the merged set, and simple pagination. Kept pure so they're
 * unit-testable and shared between SSR (first paint) and hydration.
 *
 * FACET-COUNT SEMANTIC (chosen, documented): tag-facet counts reflect the
 * active SOURCE filter and SEARCH query, but IGNORE the currently-selected tag.
 * Tags are single-select here, so a count answers "how many would this tag show
 * within the current source/search view" — selecting one tag must not zero out
 * the others. This is the standard faceted-search semantic (count a facet as if
 * its own dimension were cleared).
 */

import type { MarketplaceEntry, Trust } from '@/lib/marketplace';
import type { CardData } from './cardData';
import { SCENE_MODE_ORDER, type EffectiveSceneMode } from '@/lib/sceneModeSummary';

/** Initial Discover presentation, independent of deployment configuration. */
export const SHELF_DEFAULTS = {
  featured: { visible: true, open: true },
  new: { visible: true, open: false },
  updated: { visible: true, open: false },
  browse: { visible: true, open: true },
};

export interface BrowseFilter {
  /** Free-text query over title + description + tags. */
  query: string;
  /** Active curated tag, or null for "All". */
  tag: string | null;
  /** Source id to filter to, or 'all'. */
  source: string;
}

export type SortKey = 'recommended' | 'title' | 'shortest' | 'longest';
export type DurationFilter = 'all' | 'under-15' | '15-45' | '45-plus';

/**
 * Curated categories are a governed first tier. New indexes declare them in
 * sanitized `categoryIds`; legacy entries fall back to the curated values
 * already carried in `tags`. Only the supplied taxonomy is returned, so
 * publisher freeform tags can never promote themselves into the category rail.
 */
export function categoriesForEntry(entry: MarketplaceEntry, curatedCategories: string[]): string[] {
  const declared = Array.isArray(entry.categoryIds)
    ? entry.categoryIds.filter((value): value is string => typeof value === 'string')
    : [];
  const source = declared.length > 0 ? declared : Array.isArray(entry.tags) ? entry.tags : [];
  const present = new Set(source);
  return curatedCategories.filter((category) => present.has(category));
}

/**
 * DISPLAY/SORT duration projection only: new metadata wins, legacy estimates
 * keep working. Duration FACET membership never uses this — a listing without
 * declared `durationMinutes` belongs to no duration bucket (see durationBucket).
 */
export function entryDurationMinutes(entry: MarketplaceEntry): number | null {
  const candidate = entry.durationMinutes ?? entry.estimatedMinutes;
  return typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0
    ? candidate
    : null;
}

/** Duration facet membership from publisher-DECLARED listing metadata only. */
export function matchesDuration(card: CardData, active: DurationFilter): boolean {
  if (active === 'all') return true;
  return durationBucket(card.entry.durationMinutes) === active;
}

/**
 * Merge per-source entry lists into one catalog, deduping only exact
 * source+entry coordinates. Equal ids from different publishers stay distinct.
 */
export function mergeEntries(lists: MarketplaceEntry[][]): MarketplaceEntry[] {
  const seen = new Set<string>();
  const merged: MarketplaceEntry[] = [];
  for (const list of lists) {
    for (const entry of list) {
      const coordinate = JSON.stringify([entry.source, entry.id]);
      if (seen.has(coordinate)) continue;
      seen.add(coordinate);
      merged.push(entry);
    }
  }
  return merged;
}

/** True if an entry passes the source + tag + text filter. */
export function matchesFilter(entry: MarketplaceEntry, f: BrowseFilter): boolean {
  const tags = Array.isArray(entry.tags)
    ? entry.tags.filter((value): value is string => typeof value === 'string')
    : [];
  const declaredCategories = Array.isArray(entry.categoryIds)
    ? entry.categoryIds.filter((value): value is string => typeof value === 'string')
    : [];
  const publisherTags = Array.isArray(entry.publisherTags)
    ? entry.publisherTags.filter((value): value is string => typeof value === 'string')
    : [];
  const categoryValues = declaredCategories.length > 0 ? declaredCategories : tags;
  const okSource = f.source === 'all' || entry.source === f.source;
  const okTag = !f.tag || categoryValues.includes(f.tag);
  const q = f.query.trim().toLowerCase();
  const okText =
    !q ||
    `${entry.title} ${entry.premise ?? ''} ${entry.description ?? ''} ${entry.author ?? ''} ${declaredCategories.join(' ')} ${publisherTags.join(' ')} ${tags.join(' ')}`
      .toLowerCase()
      .includes(q);
  return okSource && okTag && okText;
}

export function filterEntries(entries: MarketplaceEntry[], f: BrowseFilter): MarketplaceEntry[] {
  return entries.filter((e) => matchesFilter(e, f));
}

/**
 * Trust-tier facet (the left rail's trust filter). `'all'` passes everything;
 * otherwise a card's SOURCE trust must match. Operates on the already-resolved
 * card trust (CardData.trust) so it composes with the source/tag/text filter
 * without re-resolving source→trust in the hot path.
 */
export function matchesTrust(trust: Trust, active: Trust | 'all'): boolean {
  return active === 'all' || trust === active;
}

/**
 * Combined card predicate: the source/tag/text filter AND the trust-tier filter.
 * Operates on a CardData (carries the resolved `.trust`), so the left rail can
 * compute the same HONEST facet counts the mobile controls use — each facet
 * counted with its OWN dimension cleared (pass `tag:null` / `source:'all'` /
 * `trust:'all'` for the dimension being counted). See browseModel header + the
 * facetCounts semantic note.
 */
export function matchesCard(card: CardData, f: BrowseFilter, trust: Trust | 'all'): boolean {
  return matchesFilter(card.entry, f) && matchesTrust(card.trust, trust);
}

/** Mixed scenarios match every Mode they actually contain; thumbnail media is irrelevant. */
export function matchesMode(card: CardData, mode: EffectiveSceneMode | 'all'): boolean {
  return mode === 'all' || !!card.sceneModes?.modes.some((item) => item.mode === mode);
}

/** Mode counts honor every other active browse dimension and clear only Mode itself. */
export function modeFacetCounts(
  cards: CardData[],
  filter: BrowseFilter,
  trust: Trust | 'all'
): { mode: EffectiveSceneMode; count: number }[] {
  const eligible = cards.filter((card) => matchesCard(card, filter, trust));
  return SCENE_MODE_ORDER.map((mode) => ({
    mode,
    count: eligible.filter((card) => matchesMode(card, mode)).length,
  })).filter((item) => item.count > 0);
}

export type MarketplaceDurationBucket = 'under-15' | '15-45' | '45-plus';

/** Duration facet buckets from publisher-declared listing metadata only. */
export function durationBucket(minutes: number | undefined): MarketplaceDurationBucket | null {
  if (minutes === undefined || !Number.isFinite(minutes) || minutes < 0) return null;
  if (minutes < 15) return 'under-15';
  if (minutes <= 45) return '15-45';
  return '45-plus';
}

export const FEATURED_SHELF_LIMIT = 6;

/** Category counts honor every other active dimension and clear Category itself. */
export function categoryFacetCounts(
  cards: CardData[],
  curatedCategories: string[],
  scope: {
    query: string;
    source: string;
    mode: EffectiveSceneMode | 'all';
    trust: Trust | 'all';
    duration: DurationFilter;
  }
): { category: string; count: number }[] {
  const eligible = cards.filter(
    (card) =>
      matchesCard(card, { query: scope.query, tag: null, source: scope.source }, scope.trust) &&
      matchesMode(card, scope.mode) &&
      matchesDuration(card, scope.duration)
  );
  return curatedCategories
    .map((category) => ({
      category,
      count: eligible.filter((card) =>
        categoriesForEntry(card.entry, curatedCategories).includes(category)
      ).length,
    }))
    .filter((item) => item.count > 0);
}

/**
 * Sort cards across the WHOLE set. 'recommended' restores the given canonical
 * order (the merged catalog's natural order — Examples/playable first).
 */
export function sortCards(cards: CardData[], key: SortKey, recommendedOrder: string[]): CardData[] {
  const arr = [...cards];
  if (key === 'title') {
    arr.sort((a, b) => a.entry.title.toLowerCase().localeCompare(b.entry.title.toLowerCase()));
  } else if (key === 'shortest' || key === 'longest') {
    arr.sort((a, b) => {
      const left = entryDurationMinutes(a.entry),
        right = entryDurationMinutes(b.entry);
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      return key === 'shortest' ? left - right : right - left;
    });
  } else {
    const rank = new Map(recommendedOrder.map((id, i) => [id, i]));
    const position = (card: CardData) =>
      rank.get(`${card.entry.source}:${card.entry.id}`) ??
      rank.get(card.entry.id) ??
      Number.MAX_SAFE_INTEGER;
    arr.sort((a, b) => position(a) - position(b));
  }
  return arr;
}

/**
 * Honest facet counts across the merged set: each curated tag's count within
 * the current source + search view, ignoring the active tag (see file header).
 * Curated tags with a zero count in the current view are dropped.
 */
export function facetCounts(
  entries: MarketplaceEntry[],
  curatedTags: string[],
  scope: { query: string; source: string }
): { tag: string; count: number }[] {
  const base = entries.filter((e) =>
    matchesFilter(e, { query: scope.query, source: scope.source, tag: null })
  );
  return curatedTags
    .map((tag) => ({ tag, count: base.filter((e) => e.tags.includes(tag)).length }))
    .filter((f) => f.count > 0);
}

/** Per-source entry counts across a merged catalog (for the source picker). */
export function sourceCounts(entries: MarketplaceEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.source] = (counts[e.source] ?? 0) + 1;
  return counts;
}

export interface StorefrontShelves {
  featured: CardData[];
  new: CardData[];
  updated: CardData[];
  browse: CardData[];
}

export { visibleSourceNames } from './sourceQualifier';

/**
 * THE honest shelf derivation (single source of truth for shelf membership).
 *
 * Featured is the Cynario-ATTRIBUTED shelf ("Picked by Cynario"): only
 * official-trust supply — content bundled with the app or served by the
 * Cynario-operated index — may enter it. A community/org source declaring
 * `featured: true` is publisher nomination data, never first-party curation
 * (parsers already forbid non-app sources from claiming official trust).
 *
 * Date shelves use sanitizer-validated calendar dates; Updated additionally
 * requires a real revision (`updated > published` — equal or backdated dates
 * are not an update). Missing metadata omits an entry from a shelf, never
 * invents membership; Browse all always stays complete.
 */
export function buildShelves(cards: CardData[], limit = FEATURED_SHELF_LIMIT): StorefrontShelves {
  // Sanitizers already validate these upstream; the shape guard here is
  // defense-in-depth so an unsanitized caller can never rank garbage strings.
  const validDate = (value: unknown): value is string =>
    typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const newestBy = (field: 'published' | 'updated', candidates: CardData[]) =>
    [...candidates].sort((a, b) => b.entry[field]!.localeCompare(a.entry[field]!)).slice(0, limit);

  return {
    featured: cards
      .filter((card) => card.trust === 'official' && card.entry.featured === true)
      .slice(0, limit),
    new: newestBy(
      'published',
      cards.filter((card) => validDate(card.entry.published))
    ),
    updated: newestBy(
      'updated',
      cards.filter(
        (card) =>
          validDate(card.entry.published) &&
          validDate(card.entry.updated) &&
          card.entry.updated > card.entry.published
      )
    ),
    browse: [...cards],
  };
}

/** Simple "load more" windowing — no virtualization, just honest pages. */
export function paginate<T>(
  items: T[],
  shown: number
): { visible: T[]; hasMore: boolean; remaining: number } {
  const visible = items.slice(0, shown);
  return {
    visible,
    hasMore: items.length > shown,
    remaining: Math.max(0, items.length - shown),
  };
}
