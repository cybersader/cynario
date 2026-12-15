/**
 * Descriptive, path-safe filename stems for run exports (owner decision 2026-12-03, "Descriptive
 * when safe"): `harbor-drill-v2-2026-12-03-solo-participant-7c4a92`.
 *
 * Every part comes from the export being saved and nowhere else: a caller passes only fields that
 * file itself discloses, so a stem never reveals more than its own contents. Missing or unusable
 * parts are dropped, never looked up elsewhere. Participant names, answers and other free text a
 * person typed are never parts. The stem keeps to lowercase ASCII letters, digits and hyphens, so
 * it is safe as a file name on Windows, macOS, Linux, phones and synced folders.
 *
 * Layout: [title] [vVersion] [date] [solo|presented] [label] [short id]. Without a usable title
 * the stem starts with `cynario-run`, so it is never empty or a bare date.
 */

export interface RunExportNameParts {
  /** Scenario title as this export shows it; null when the export withholds or lacks it. */
  readonly title?: string | null;
  /** Author-set Scenario version as this export shows it. */
  readonly contentVersion?: string | null;
  /** ISO 8601 time the run started, as recorded in this export. */
  readonly startedAt?: string | null;
  readonly kind?: 'solo' | 'presented' | null;
  /** What the file is, for example `participant`, `full-facilitator`, `raw-evidence`. */
  readonly label: string;
  /** The run id; only a short, distinguishing part appears. */
  readonly runId: string;
}

const MAX_TITLE = 48;
const MAX_VERSION = 16;
/** Whole stem, extension excluded; well under every common file name limit. */
export const MAX_RUN_EXPORT_STEM = 120;

/** Lowercase ASCII slug: accents folded, everything else a single hyphen, ends trimmed. */
export function exportSlug(text: string | null | undefined, max: number): string {
  if (typeof text !== 'string') return '';
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (slug.length <= max) return slug;
  const cut = slug.slice(0, max);
  // Prefer ending at a word boundary when one is reasonably close.
  const boundary = cut.lastIndexOf('-');
  return (boundary >= max / 2 ? cut.slice(0, boundary) : cut).replace(/-+$/, '');
}

function versionPart(version: string | null | undefined): string {
  const slug = exportSlug(version, MAX_VERSION);
  if (!slug) return '';
  // "2" or "1.2" read as v2 / v1-2; "Spring 2027" stays spring-2027; "v3" is not doubled.
  return /^[0-9]/.test(slug) ? `v${slug}` : slug;
}

/**
 * UTC calendar date (YYYY-MM-DD) of an ISO time, or '' when it does not parse. UTC, like every
 * time inside the exports, so a name does not depend on the device's time zone and matches the
 * file's own timestamps.
 */
export function exportDate(iso: string | null | undefined): string {
  if (typeof iso !== 'string' || iso.length === 0) return '';
  const time = new Date(iso);
  if (Number.isNaN(time.getTime())) return '';
  const date = time.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-([0-9a-f]{12})$/i;

/**
 * A short id that tells runs apart. For a UUID it is the last 6 hex digits, taken from the random
 * final group: never the shared start of the id, and searchable in the file. Any other id is
 * hashed (FNV-1a, 8 hex digits) so a common prefix such as `run-` cannot become the short id.
 */
export function shortRunId(runId: string): string {
  const uuid = UUID.exec(runId);
  if (uuid) return uuid[1].slice(-6).toLowerCase();
  let hash = 0x811c9dc5;
  for (const char of runId) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function runExportStem(parts: RunExportNameParts): string {
  const title = exportSlug(parts.title, MAX_TITLE);
  const tail = [
    exportDate(parts.startedAt),
    parts.kind ?? '',
    exportSlug(parts.label, 40),
    shortRunId(parts.runId),
  ].filter(Boolean);
  const head = [title || 'cynario-run', title ? versionPart(parts.contentVersion) : ''].filter(
    Boolean
  );
  let stem = [...head, ...tail].join('-');
  if (stem.length > MAX_RUN_EXPORT_STEM) {
    // Shorten the title, never the date, audience or id that tell files apart.
    const rest = [head[1], ...tail].filter(Boolean).join('-');
    const room = MAX_RUN_EXPORT_STEM - rest.length - 1;
    const shortTitle = room > 0 ? exportSlug(head[0], room) : '';
    stem = [shortTitle || 'cynario-run', rest].join('-').slice(0, MAX_RUN_EXPORT_STEM);
  }
  return stem;
}
