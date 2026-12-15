/**
 * The author-set Scenario version, `meta.contentVersion` (for example "1.2" or "Spring 2027").
 *
 * It is plain, one-line text that run reports and run exports show next to the run. It is not
 * the file format version (`Scenario.version`), and nothing compares or sorts it. Older Scenarios
 * have none, which stays valid.
 */

/** Longest accepted version text, in characters. */
export const CONTENT_VERSION_MAX_LENGTH = 40;

// C0 and C1 controls (tabs and line breaks included) plus the Unicode line and paragraph
// separators. The version is one line of plain text.
// eslint-disable-next-line no-control-regex
const DISALLOWED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** Why a stored `meta.contentVersion` is refused, or null when it is acceptable. */
export function contentVersionProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== 'string') return 'meta.contentVersion must be a string';
  if (value.trim() !== value || value === '')
    return 'meta.contentVersion must not be empty or start or end with spaces';
  if (DISALLOWED.test(value)) return 'meta.contentVersion must be one line of plain text';
  if ([...value].length > CONTENT_VERSION_MAX_LENGTH)
    return `meta.contentVersion must be at most ${CONTENT_VERSION_MAX_LENGTH} characters`;
  return null;
}

/**
 * Clean what an author typed into a value safe to store: controls become spaces, runs of spaces
 * collapse, the ends are trimmed and the text is cut to the length cap. Empty means "no version"
 * and returns undefined so the key is left out of the Scenario.
 */
export function normalizeContentVersion(input: string): string | undefined {
  const cleaned = input
    .replace(new RegExp(DISALLOWED.source, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const capped = [...cleaned].slice(0, CONTENT_VERSION_MAX_LENGTH).join('').trim();
  return capped === '' ? undefined : capped;
}

/** The stored version when it is acceptable, otherwise null. Readers never show a bad value. */
export function readContentVersion(value: unknown): string | null {
  return typeof value === 'string' && contentVersionProblem(value) === null ? value : null;
}
