export const CYNARIO_CANONICAL_JSON = 'cynario-canonical-json/1' as const;

/**
 * Cynario's small deterministic JSON encoding: object keys sort
 * lexicographically, arrays preserve order, and only finite JSON values are
 * accepted. This is a project contract, not an RFC 8785/JCS claim.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new TypeError('Canonical JSON only supports finite numbers.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(',')}}`;
  }
  throw new TypeError('Canonical JSON only supports JSON values.');
}

/** Strip non-JSON object properties with the platform JSON contract, then parse. */
export function jsonValue(value: unknown): unknown {
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new TypeError('Value is not JSON serializable.');
  return JSON.parse(serialized) as unknown;
}
