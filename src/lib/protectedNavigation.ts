interface CampaignArrival {
  sourceId?: string;
  saved?: string;
  visit?: string;
  borrowed?: boolean;
  entry?: string | null;
}

// The parser-blocking head script gets these same constants as data attributes.
// Expiry in the key permits cleanup without reading any other storage values.
export const VISIT_PREFIX = 'cynario:protected-visit:';
export const VISIT_TTL_MS = 15 * 60 * 1000;
const visitPattern =
  /^(\d{13})\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function liveVisit(id: string): boolean {
  const expiry = Number(visitPattern.exec(id)?.[1]);
  const now = Date.now();
  return expiry > now && expiry <= now + VISIT_TTL_MS;
}

export function pruneProtectedVisits(): void {
  try {
    const storage = sessionStorage;
    // Discard the superseded, unbounded one-slot handoff, if present.
    storage.removeItem('cynario:protected-navigation');
    for (let i = storage.length - 1; i >= 0; --i) {
      const key = storage.key(i);
      if (key?.startsWith(VISIT_PREFIX) && !liveVisit(key.slice(VISIT_PREFIX.length)))
        storage.removeItem(key);
    }
  } catch {
    /* Storage may be denied; there is no network fallback. */
  }
}

/** The initial same-origin about:blank child has no application scripts. Remove
 * its cloned source slots before navigating it to Player. Never mutate the issuer. */
export function clearClonedProtectedCheckpoints(childStorage: Storage): void {
  for (const key of Object.keys(childStorage)) {
    if (
      key.startsWith(VISIT_PREFIX) ||
      key === 'cynario:protected-navigation' ||
      key === 'cynario_source_replacement_prefill'
    )
      childStorage.removeItem(key);
  }
}

export function readProtectedVisit(id: string): string | null {
  if (id === 'memory-only') {
    const key = Symbol.for('cynario.protected-arrival');
    const value = Reflect.get(document.documentElement, key);
    Reflect.deleteProperty(document.documentElement, key);
    return typeof value === 'string' ? value : null;
  }
  try {
    if (liveVisit(id)) return sessionStorage.getItem(VISIT_PREFIX + id);
    discardProtectedVisit(id);
  } catch {
    /* Unavailable or expired. */
  }
  return null;
}

export function discardProtectedVisit(id: string | undefined): void {
  if (!id || id === 'memory-only') return;
  try {
    sessionStorage.removeItem(VISIT_PREFIX + id);
  } catch {
    /* May be denied. */
  }
}

export function readCampaignArrival(): CampaignArrival {
  return history.state?.campaign ?? {};
}

export function isProtectedReference(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,256}$/.test(value);
}
