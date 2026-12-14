/**
 * Export a marketplace source BUNDLE — the PRODUCER side of marketplace-as-file.
 *
 * The recipient side already ships (parseSourceFile / addSourceFromFile /
 * bundledEntries in marketplace.ts). This module builds the file those functions
 * accept: a source index whose `entries` carry the full scenario `content`
 * INLINE (zero-infra — no URL, no network). Take N scenarios from My Scenarios,
 * name the bundle, download one JSON file; a recipient adds it at
 * /marketplace/sources, grants trust, and the cards appear in browse.
 *
 * The file shape is EXACTLY what parseSourceFile accepts (verified against its
 * gate + sanitizeBundleEntries): `{ cynario, source:{name,trust,note}, entries }`.
 * Entry metadata is derived through the SAME exported helper the bundled catalog
 * uses (deriveFields) — never reimplemented here.
 *
 * Integrity/authenticity: per-entry `hash`/`sig`/`publicKey` are produced with
 * the shipped SIGN half (makePublishArtifact) so they are byte-correct against
 * resolveContent's verify contract. For an INLINE-content entry resolveContent
 * returns the content directly (it never re-fetches), so these fields are not
 * verified on this path — they are carried for provenance + forward-compat with
 * a URL-served re-publish, and cost one cheap hash/sign per scenario.
 */

import {
  deriveFields,
  makePublishArtifact,
  type MarketplaceEntry,
  type Trust,
} from '@/lib/marketplace';
import { getOrCreateIdentity } from '@/lib/identity';
import type { Scenario } from '@/types/scenario';
import { summarizeSceneModes } from '@/lib/sceneModeSummary';
import { prepareScenarioForEmission } from '@/lib/storage';

/** Display copy for Marketplace source files, independent of their on-disk format. */
export const BUNDLE_VOCAB = {
  noun: 'source',
  title: 'Make a Marketplace source',
  action: 'Make a source…',
} as const;

/** Metadata the author supplies for a bundle (the small export sheet). */
export interface BundleMeta {
  /** Bundle name — becomes the SOURCE name the recipient sees. */
  name: string;
  /** One-line description — carried as the source `note`. */
  description?: string;
  /** Who assembled the bundle (folded into the note; entries fall back to it). */
  author?: string;
}

/**
 * The on-disk source-bundle file. This is precisely the shape parseSourceFile
 * locates: a `source` block (name/trust/note — never `official`, the gate
 * forces community/org) plus an `entries` array of full inline entries.
 */
export interface SourceBundleFile {
  /** Format marker (informational — the gate is lenient and doesn't require it). */
  cynario: 'marketplace/1';
  source: { name: string; trust: Trust; note?: string };
  entries: MarketplaceEntry[];
}

export interface BuildBundleOptions {
  /**
   * Sign + hash each entry with the on-demand publisher identity. Default true —
   * the plumbing is cheap. Signing fails closed if a present persisted identity
   * is malformed or incoherent; callers can explicitly request an unsigned
   * bundle with `sign: false`.
   */
  sign?: boolean;
}

/** Largest bundle the recipient's gate will parse (chars). Mirrors MARKETPLACE's
 *  MAX_SOURCE_FILE_CHARS in marketplace.ts — kept in sync manually since that
 *  const is module-private. Exceeding it means the file will be REFUSED on add. */
export const MAX_BUNDLE_CHARS = 5_000_000;
/** Above this we WARN (but never block) — the file is large but still importable. */
export const BUNDLE_WARN_CHARS = 1_500_000;

/**
 * Build one inline entry from a scenario. `source` is left blank — the recipient
 * stamps it when the source is created (addSourceFromFile). Derived display
 * fields come from deriveFields (the shared helper), so a bundle card reads the
 * same numbers as any other marketplace card.
 */
async function buildEntry(
  scenario: Scenario,
  fallbackAuthor: string | undefined,
  identity: Awaited<ReturnType<typeof getOrCreateIdentity>> | null
): Promise<MarketplaceEntry> {
  const derived = deriveFields(scenario);
  const entry: MarketplaceEntry = {
    id: scenario.id,
    title: scenario.meta.title,
    description: scenario.meta.description || undefined,
    tags: scenario.meta.tags ?? [],
    author: scenario.meta.author || fallbackAuthor || undefined,
    // Stamped by the recipient's addSourceFromFile; blank in the file.
    source: '',
    estimatedMinutes: derived.estimatedMinutes,
    sceneModes: summarizeSceneModes(scenario),
    thumbnail: { kind: 'auto' },
    // The whole point of a FILE bundle: the playable scenario travels inline.
    content: scenario,
  };
  if (identity) {
    const art = await makePublishArtifact(scenario, identity);
    entry.hash = art.hash;
    entry.sig = art.sig;
    entry.publicKey = art.publicKey;
  }
  return entry;
}

/** Compose the source `note`: description first, then "by <author>" if given. */
function bundleNote(meta: BundleMeta, count: number): string {
  const parts: string[] = [];
  const desc = meta.description?.trim();
  if (desc) parts.push(desc);
  const author = meta.author?.trim();
  if (author) parts.push(`by ${author}`);
  if (parts.length === 0) {
    parts.push(`${count} scenario${count === 1 ? '' : 's'}`);
  }
  return parts.join(', ');
}

/**
 * Build a complete, importable source-bundle file from the selected scenarios.
 * Async because signing each entry is async. A requested signed export refuses
 * malformed or incoherent identity state instead of silently changing identity
 * or downgrading the output to unsigned.
 */
export async function buildSourceBundle(
  scenarios: Scenario[],
  meta: BundleMeta,
  opts: BuildBundleOptions = {}
): Promise<SourceBundleFile> {
  const sign = opts.sign !== false;
  const identity = sign ? await getOrCreateIdentity() : null;

  const author = meta.author?.trim() || undefined;
  const entries: MarketplaceEntry[] = [];
  for (const scenario of scenarios) {
    entries.push(await buildEntry(prepareScenarioForEmission(scenario), author, identity));
  }

  return {
    cynario: 'marketplace/1',
    // A bundle can only ever suggest community trust — the gate reserves
    // `official`, and the recipient adds it UNtrusted regardless.
    source: {
      name: meta.name.trim() || 'Untitled source',
      trust: 'community',
      note: bundleNote(meta, entries.length),
    },
    entries,
  };
}

/** Serialize a bundle to the JSON text that gets downloaded / parsed. */
export function serializeBundle(bundle: SourceBundleFile): string {
  return JSON.stringify(bundle, null, 2);
}

/** UTF-8 byte size of a string (SSR-safe — no Blob dependency). */
export function byteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

export { formatBytes } from './formatBytes';

/** Slug a bundle name into a safe download filename. */
export function bundleFilename(name: string): string {
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'bundle';
  return `${slug}.cynario-bundle.json`;
}

/** Trigger a browser download of a bundle file. No-op outside the browser. */
export function downloadBundle(bundle: SourceBundleFile, name: string): void {
  if (typeof document === 'undefined') return;
  const text = serializeBundle(bundle);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = bundleFilename(name);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
