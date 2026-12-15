import type { MarketplaceSource } from '@/lib/marketplace';
import { cleanDisplayText, resolveSourceName } from '@/lib/sourceName';
import type { CardData } from './cardData';

function group<T>(rows: Iterable<T>, key: (row: T) => string) {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row),
      members = map.get(k);
    if (members) members.push(row);
    else map.set(k, [row]);
  }
  return map;
}

/** Only this projection crosses from a configured address into a card. Ports,
 * userinfo, paths (even ordinary words), search and fragments are all private. */
export function asciiHostname(raw: string): string | undefined {
  try {
    const { protocol, hostname } = new URL(raw);
    if (
      (protocol === 'http:' || protocol === 'https:') &&
      /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])$/.test(hostname)
    )
      return hostname.replace(/\.$/, '') || undefined;
  } catch {
    /* Malformed records use a local ordinal, never a piece of the input. */
  }
  return undefined;
}

const comparisonKey = (s: string) =>
  cleanDisplayText(s).normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
// Screen readers get comma separators; reserve that spelling as well as the
// visible middle dot, including when punctuation came from a publisher name.
const labelKey = (s: string) => comparisonKey(s).replace(/\s*[·,]\s*/gu, ',');

interface CatalogOrigin {
  order: number;
  hint: string;
}

/** Coordinates for presentation only. Use the complete collection in subscription
 * order, including sources without visible entries. Removing a subscription can
 * renumber later sources; changing a shelf, filter, or page cannot. */
export function catalogOrigins(collection: MarketplaceSource[]): Map<string, CatalogOrigin> {
  const origins = new Map<string, CatalogOrigin>();
  const counts = new Map<string, number>();
  const records = collection.map((source, i) => {
    const host = source.url ? asciiHostname(source.url) : undefined;
    const file = !source.url && Array.isArray(source.bundledEntries);
    const key = host ? `host:${host}` : file ? 'file' : 'other';
    const ordinal = (counts.get(key) ?? 0) + 1;
    counts.set(key, ordinal);
    const origin = { order: i + 1, hint: `Source ${i + 1}` };
    origins.set(source.id, origin);
    return { source, host, file, ordinal, origin };
  });
  const year = new Date().getFullYear();
  for (const named of group(records, (r) =>
    comparisonKey(resolveSourceName(r.source).displayName)
  ).values()) {
    const urls = named.filter((r) => r.host);
    for (const [host, peers] of group(urls, (r) => r.host!))
      for (const r of peers) r.origin.hint = peers.length === 1 ? host : `${host} (${r.ordinal})`;
    const files = named.filter((r) => r.file);
    for (const [day, peers] of group(files, (r) => {
      if (!r.source.localImportedAt) return '';
      const d = new Date(r.source.localImportedAt);
      return d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        ...(d.getFullYear() !== year ? { year: 'numeric' } : {}),
      });
    }))
      for (const r of peers) {
        const time =
          day && peers.length > 1
            ? ', ' +
              new Date(r.source.localImportedAt!).toLocaleTimeString('en-GB', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : '';
        r.origin.hint = day ? `File, added ${day}${time}` : `File ${r.ordinal}`;
      }
    for (const peers of group(files, (r) => r.origin.hint).values())
      if (peers.length > 1) for (const r of peers) r.origin.hint += `, File ${r.ordinal}`;
  }
  return origins;
}

/** A source may literally be named after another source's generated label.
 * Mark collisions on final labels, then propagate if a literal also claims an
 * assigned ordinal. Each ID enters the queue at most once; suffixed labels are
 * mutually distinct because their last component is the unique collection rank. */
function distinguishFinalLabels(labels: Map<string, string>, order: (id: string) => number) {
  const owners = group(labels.keys(), (id) => labelKey(labels.get(id)!));
  const queue = [...owners.values()].filter((ids) => ids.length > 1).flat();
  const marked = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i],
      next = `${labels.get(id)} (${order(id)})`;
    labels.set(id, next);
    for (const other of owners.get(labelKey(next)) ?? [])
      if (!marked.has(other)) {
        marked.add(other);
        queue.push(other);
      }
  }
}

/** Number distinct entries within one catalog before sorting, filtering or slicing.
 * Presentation only: links, source coordinates, ranking and search keep their original values. */
export function listingTitles(cards: CardData[]): Map<CardData, string> {
  const result = new Map<CardData, string>();
  for (const catalog of group(cards, (c) => c.entry.source).values()) {
    const entries = new Map(catalog.map((c) => [c.entry.id, c.entry.title]));
    const order = new Map([...entries.keys()].map((id, i) => [id, i + 1]));
    for (const peers of group(entries.keys(), (id) => comparisonKey(entries.get(id)!)).values()) {
      if (peers.length > 1)
        peers.forEach((id, i) => entries.set(id, `${entries.get(id)} (${i + 1})`));
    }
    // A literal publisher title can itself look like a generated title.
    distinguishFinalLabels(entries, (id) => order.get(id)!);
    for (const c of catalog)
      if (entries.get(c.entry.id) !== c.entry.title) result.set(c, entries.get(c.entry.id)!);
  }
  return result;
}

/** Visibility decides whether to disambiguate, never how ordinals are assigned. */
export function visibleSourceNames(
  cards: CardData[],
  origins: Map<string, CatalogOrigin>,
  titles?: Map<CardData, string>
): Map<CardData, string> {
  const output = new Map<CardData, string>();
  const missing = new Map<string, CatalogOrigin>();
  const origin = (id: string) => {
    const known = origins.get(id) ?? missing.get(id);
    if (known) return known;
    // A transient listing can precede its source metadata during hydration.
    const order = origins.size + missing.size + 1,
      fallback = { order, hint: `Source ${order}` };
    missing.set(id, fallback);
    return fallback;
  };
  for (const title of group(new Set(cards), (c) =>
    comparisonKey(titles?.get(c) ?? c.entry.title)
  ).values()) {
    if (title.length < 2) continue;
    const sources = [...new Map(title.map((c) => [c.entry.source, c])).values()];
    const labels = new Map<string, string>();
    for (const peers of group(sources, (c) => comparisonKey(c.sourceName)).values()) {
      for (const c of peers)
        labels.set(
          c.entry.source,
          peers.length > 1 ? `${c.sourceName}, ${origin(c.entry.source).hint}` : c.sourceName
        );
    }
    distinguishFinalLabels(labels, (id) => origin(id).order);
    for (const c of title) output.set(c, labels.get(c.entry.source)!);
  }
  return output;
}

/** Management, not discovery: show only the protocol, host and path. Never assign the input URL to a display attribute. */
export function sourceAddress(raw?: string): string | undefined {
  if (!raw || !asciiHostname(raw)) return undefined;
  const u = new URL(raw);
  return `${u.protocol}//${u.host}${u.pathname}`;
}

export function sourceOrigin(raw?: string): string | undefined {
  return raw && asciiHostname(raw) ? new URL(raw).origin : undefined;
}
export function disclosedAddress(raw: string): string {
  const u = new URL(raw);
  return `${u.origin}${u.pathname}${u.search}${u.hash}`;
}
export function rowName(s: MarketplaceSource): string {
  const n = resolveSourceName(s).displayName;
  return /^https?:\/\//i.test(n) ? (asciiHostname(n) ?? 'Unnamed source') : n;
}
export function removalLabels(sources: MarketplaceSource[]): Map<string, string> {
  const labels = new Map(sources.map((s) => [s.id, rowName(s)]));
  const ranks = new Map(sources.map((s, i) => [s.id, i + 1]));
  const files = sources.filter((s) => !s.url && s.bundledEntries);
  for (const peers of group(sources, (s) => labelKey(rowName(s))).values())
    if (peers.length > 1) {
      const hosts = group(peers, (s) => (s.url ? (asciiHostname(s.url) ?? '') : ''));
      for (const s of peers) {
        const host = s.url && asciiHostname(s.url),
          fileIndex = files.indexOf(s);
        const hint = host
          ? hosts.get(host)!.length > 1
            ? `${host} (${ranks.get(s.id)})`
            : host
          : fileIndex >= 0
            ? `File ${fileIndex + 1}`
            : `Source ${ranks.get(s.id)}`;
        labels.set(s.id, `${rowName(s)}, ${hint}`);
      }
    }
  distinguishFinalLabels(labels, (id) => ranks.get(id)!);
  return labels;
}
