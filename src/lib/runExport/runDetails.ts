/**
 * Facilitator name and participant roles for one run, typed by the facilitator on the review page.
 *
 * Stored only in this browser, next to the run, and never inside the evidence bundle (whose bytes
 * and checksums stay exactly as recorded). Nothing here is verified, so every surface that shows
 * these values labels them "Typed by the facilitator".
 */
import { EMPTY_RUN_DETAILS, type RunTypedDetails } from './runExport';

export const RUN_DETAILS_FORMAT = 'cynario-run-details/1' as const;
export const RUN_DETAILS_LIMITS = Object.freeze({
  facilitator: 80,
  roles: 24,
  role: 60,
  count: 999,
});

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

export function runDetailsStorageKey(scenarioId: string, runId: string): string | null {
  return SAFE_ID.test(scenarioId) && SAFE_ID.test(runId)
    ? `cynario_run_details_${scenarioId}_${runId}`
    : null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  // Strip control and bidi override characters; collapse whitespace.
  const text = Array.from(value, (char) => {
    const code = char.codePointAt(0)!;
    const hidden =
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    return hidden ? ' ' : char;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text.slice(0, max) : null;
}

/** Normalise typed input: trims, caps lengths, splits roles on commas or new lines. */
export function normalizeRunDetails(input: {
  facilitator?: unknown;
  participantCount?: unknown;
  participantRoles?: unknown;
}): RunTypedDetails {
  const facilitator = cleanText(input.facilitator, RUN_DETAILS_LIMITS.facilitator);
  const rawCount =
    typeof input.participantCount === 'string' && input.participantCount.trim()
      ? Number(input.participantCount)
      : input.participantCount;
  const participantCount =
    typeof rawCount === 'number' &&
    Number.isInteger(rawCount) &&
    rawCount >= 0 &&
    rawCount <= RUN_DETAILS_LIMITS.count
      ? rawCount
      : null;
  const list = Array.isArray(input.participantRoles)
    ? input.participantRoles
    : typeof input.participantRoles === 'string'
      ? input.participantRoles.split(/[,\n]/)
      : [];
  const participantRoles = list
    .map((role) => cleanText(role, RUN_DETAILS_LIMITS.role))
    .filter((role): role is string => role !== null)
    .slice(0, RUN_DETAILS_LIMITS.roles);
  return { facilitator, participantCount, participantRoles };
}

export function readRunDetails(
  scenarioId: string,
  runId: string,
  storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage
): RunTypedDetails {
  const key = runDetailsStorageKey(scenarioId, runId);
  if (!key || !storage) return EMPTY_RUN_DETAILS;
  try {
    const raw = storage.getItem(key);
    if (!raw || raw.length > 8 * 1024) return EMPTY_RUN_DETAILS;
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (!value || value.format !== RUN_DETAILS_FORMAT) return EMPTY_RUN_DETAILS;
    return normalizeRunDetails(value);
  } catch {
    return EMPTY_RUN_DETAILS;
  }
}

/** Save (or, when every field is empty, remove) the typed details. Returns false on failure. */
export function writeRunDetails(
  scenarioId: string,
  runId: string,
  details: RunTypedDetails,
  storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage
): boolean {
  const key = runDetailsStorageKey(scenarioId, runId);
  if (!key || !storage) return false;
  const clean = normalizeRunDetails(details);
  try {
    if (!clean.facilitator && clean.participantCount === null && !clean.participantRoles.length)
      storage.removeItem(key);
    else storage.setItem(key, JSON.stringify({ format: RUN_DETAILS_FORMAT, ...clean }));
    return true;
  } catch {
    return false;
  }
}

export function deleteRunDetails(
  scenarioId: string,
  runId: string,
  storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage
): void {
  const key = runDetailsStorageKey(scenarioId, runId);
  if (!key || !storage) return;
  try {
    storage.removeItem(key);
  } catch {
    /* Best effort. */
  }
}
