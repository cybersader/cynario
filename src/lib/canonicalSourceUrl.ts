/**
 * Canonical syntactic identity for a Marketplace source URL.
 *
 * The original trimmed URL remains the fetch/display value. This helper is only
 * for local comparisons: HTTP(S) only, fragments removed, WHATWG serialization,
 * queries and non-root trailing slashes preserved exactly.
 */
export function canonicalizeSourceUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}
