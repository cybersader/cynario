/**
 * Spoiler-safe Marketplace card projection. Browse cards consume listing metadata
 * only: source/trust, estimated play time, preview medium, and sanitized Scene
 * Mode presence. Scenario content is deliberately never traversed here.
 */

import {
  type MarketplaceEntry,
  type MarketplaceSource,
  type Trust,
  getAllSources,
  isShippedExample,
  TRUST_META,
  tagLabel,
} from '@/lib/marketplace';
import {
  sanitizeSceneModeSummary,
  type EffectiveSceneMode,
  type SceneModeSummary,
} from '@/lib/sceneModeSummary';
import { entryDurationMinutes } from './browseModel';
import { cleanDisplayText, resolveSourceName } from '@/lib/sourceName';

export interface AbstractCardPreview {
  /** Selects one of the app-owned abstract compositions; never scenario geometry. */
  variant: 0 | 1 | 2 | 3;
  /** Governed, sanitized Mode presence only. Counts are intentionally discarded. */
  modes: EffectiveSceneMode[];
}

export interface CardData {
  entry: MarketplaceEntry;
  /** Owning source metadata, used to bind remote cover URLs to the index origin. */
  source: MarketplaceSource | null;
  /** Lead tag, Title-cased (the eyebrow above the title). */
  leadTag: string;
  sourceName: string;
  trust: Trust;
  trustLabel: string;
  trustChip: string;
  abstractPreview: AbstractCardPreview;
  /** Listing preview medium derived only from thumbnail.kind — not Scene Mode. */
  previewMedia: 'video' | 'image' | null;
  /** Compatibility alias for the retired Astro card; active code uses previewMedia. */
  media: 'video' | 'image' | null;
  /** Sanitized publisher-declared Scene Mode metadata; never derived from content. */
  sceneModes: SceneModeSummary | null;
  /** True when an action has inline or remote source content to inspect on activation. */
  runnable: boolean;
  /** Bundled with the app; does not need a remote source fetch. */
  bundled: boolean;
  /** Display estimate from listing metadata only. */
  minsLabel: string | null;
}

function identityVariant(entry: Pick<MarketplaceEntry, 'source' | 'id'>): 0 | 1 | 2 | 3 {
  const identity = JSON.stringify([entry.source, entry.id]);
  let hash = 2166136261;
  for (let i = 0; i < identity.length; i += 1) {
    hash ^= identity.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 4) as 0 | 1 | 2 | 3;
}

function displayTerms(terms: string[]): string[] {
  if (!Array.isArray(terms)) return [];
  return [
    ...new Set(
      terms
        .filter((t) => typeof t === 'string')
        .map(cleanDisplayText)
        .filter(Boolean)
    ),
  ];
}

export function toCardData(
  entry: MarketplaceEntry,
  sources: MarketplaceSource[] = getAllSources()
): CardData {
  const shipped = isShippedExample(entry);
  // Build a display/search projection. Never rewrite the stored listing, its
  // source coordinate, signed payload or content URLs.
  entry = {
    ...entry,
    title: cleanDisplayText(entry.title),
    tags: displayTerms(entry.tags ?? []),
    ...(entry.categoryIds ? { categoryIds: displayTerms(entry.categoryIds) } : {}),
    ...(entry.publisherTags ? { publisherTags: displayTerms(entry.publisherTags) } : {}),
  };
  const source = sources.find((s) => s.id === entry.source);
  const trust: Trust = source?.trust ?? 'community';
  const meta = TRUST_META[trust];
  const sceneModes = sanitizeSceneModeSummary(entry.sceneModes);

  const previewMedia: CardData['previewMedia'] =
    entry.thumbnail?.kind === 'video'
      ? 'video'
      : entry.thumbnail?.kind === 'image'
        ? 'image'
        : null;

  const minutes = entryDurationMinutes(entry);
  return {
    entry,
    source: source ?? null,
    leadTag: entry.tags[0] ? tagLabel(entry.tags[0]) : 'Scenario',
    sourceName: source ? resolveSourceName(source).displayName : 'Unknown source',
    trust,
    trustLabel: meta.label,
    trustChip: meta.chip,
    abstractPreview: {
      variant: identityVariant(entry),
      modes: sceneModes?.modes.map(({ mode }) => mode) ?? [],
    },
    previewMedia,
    media: previewMedia,
    sceneModes,
    runnable: !!entry.content || !!entry.contentUrl,
    bundled: !!source?.builtin || shipped,
    minsLabel: minutes === null ? null : `${minutes} min`,
  };
}
