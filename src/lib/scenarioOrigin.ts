export const SCENARIO_ORIGIN_FORMAT = 'scenario-origin/1' as const;
const STORAGE_PREFIX = 'cynario_scenario_origin_';

export type ScenarioOriginRelationship = 'saved-copy' | 'fork';

/**
 * Marketplace lineage stored separately from editable Scenario JSON.
 *
 * This is deliberately not protected-source provenance. It records product
 * behavior (which source entry a local copy came from), not a handling or
 * disclosure classification.
 */
export interface ScenarioOrigin {
  format: typeof SCENARIO_ORIGIN_FORMAT;
  classification: 'marketplace-origin';
  scenarioId: string;
  sourceId: string;
  entryId: string;
  relationship: ScenarioOriginRelationship;
  importedAt: string;
  derivedFromScenarioId?: string;
}

export interface CreateScenarioOriginInput {
  scenarioId: string;
  sourceId: string;
  entryId: string;
  relationship: ScenarioOriginRelationship;
  importedAt?: string;
  derivedFromScenarioId?: string;
}

export function createScenarioOrigin(input: CreateScenarioOriginInput): ScenarioOrigin {
  return validateScenarioOrigin({
    format: SCENARIO_ORIGIN_FORMAT,
    classification: 'marketplace-origin',
    scenarioId: input.scenarioId,
    sourceId: input.sourceId,
    entryId: input.entryId,
    relationship: input.relationship,
    importedAt: input.importedAt ?? new Date().toISOString(),
    ...(input.derivedFromScenarioId ? { derivedFromScenarioId: input.derivedFromScenarioId } : {}),
  });
}

/** Persist a validated marketplace-origin sidecar. Invalid input fails closed. */
export function saveScenarioOrigin(value: unknown): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const origin = validateScenarioOrigin(value);
    localStorage.setItem(originKey(origin.scenarioId), JSON.stringify(origin));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read one sidecar. Corrupt, unsupported, or key-mismatched records are removed
 * and treated as absent; historical scenarios are never guessed or backfilled.
 */
export function getScenarioOrigin(scenarioId: string): ScenarioOrigin | null {
  if (typeof localStorage === 'undefined') return null;
  let id: string;
  try {
    id = requireSafeText(scenarioId, 'scenario id');
  } catch {
    return null;
  }
  const key = originKey(id);
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const origin = validateScenarioOrigin(JSON.parse(raw));
    if (origin.scenarioId !== id) throw new Error('Scenario origin key does not match its record.');
    return origin;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

export function removeScenarioOrigin(scenarioId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(originKey(requireSafeText(scenarioId, 'scenario id')));
  } catch {
    // Invalid ids and unavailable storage both imply no usable sidecar.
  }
}

/**
 * Find one reusable Play origin deterministically by local import time and
 * Scenario ID. Callers may provide IDs proven equivalent by the current source
 * composition; the historical sidecar itself is returned unchanged and is never rewritten.
 */
export function findSavedScenarioOrigin(
  sourceId: string,
  entryId: string,
  equivalentSourceIds: readonly string[] = []
): ScenarioOrigin | null {
  if (typeof localStorage === 'undefined') return null;
  let exactSourceId: string;
  let exactEntryId: string;
  let equivalentIds: Set<string>;
  try {
    exactSourceId = requireSafeText(sourceId, 'source id');
    exactEntryId = requireSafeText(entryId, 'entry id');
    equivalentIds = new Set(
      equivalentSourceIds.map((id) => requireSafeText(id, 'equivalent source id'))
    );
  } catch {
    return null;
  }
  equivalentIds.add(exactSourceId);

  const matches: ScenarioOrigin[] = [];
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  for (const key of keys) {
    if (!key?.startsWith(STORAGE_PREFIX)) continue;
    const scenarioId = key.slice(STORAGE_PREFIX.length);
    const origin = getScenarioOrigin(scenarioId);
    if (
      origin?.relationship === 'saved-copy' &&
      origin.entryId === exactEntryId &&
      equivalentIds.has(origin.sourceId)
    ) {
      matches.push(origin);
    }
  }
  matches.sort((left, right) => {
    const timestampDifference = Date.parse(right.importedAt) - Date.parse(left.importedAt);
    if (timestampDifference !== 0) return timestampDifference;
    return left.scenarioId < right.scenarioId ? -1 : left.scenarioId > right.scenarioId ? 1 : 0;
  });
  return matches[0] ?? null;
}

/** Turn an explicit local duplicate into a fork while preserving source lineage. */
export function copyScenarioOriginAsFork(fromScenarioId: string, toScenarioId: string): boolean {
  const source = getScenarioOrigin(fromScenarioId);
  if (!source) return true;
  try {
    return saveScenarioOrigin(
      createScenarioOrigin({
        scenarioId: toScenarioId,
        sourceId: source.sourceId,
        entryId: source.entryId,
        relationship: 'fork',
        derivedFromScenarioId: fromScenarioId,
      })
    );
  } catch {
    return false;
  }
}

export function validateScenarioOrigin(value: unknown): ScenarioOrigin {
  const record = requireExactRecord(
    value,
    [
      'format',
      'classification',
      'scenarioId',
      'sourceId',
      'entryId',
      'relationship',
      'importedAt',
      'derivedFromScenarioId',
    ],
    ['derivedFromScenarioId']
  );
  if (record.format !== SCENARIO_ORIGIN_FORMAT) {
    throw new Error('Unsupported Scenario origin format.');
  }
  if (record.classification !== 'marketplace-origin') {
    throw new Error('Scenario origin classification is invalid.');
  }
  if (record.relationship !== 'saved-copy' && record.relationship !== 'fork') {
    throw new Error('Scenario origin relationship is invalid.');
  }

  const scenarioId = requireSafeText(record.scenarioId, 'scenario id');
  const derivedFromScenarioId =
    record.derivedFromScenarioId === undefined
      ? undefined
      : requireSafeText(record.derivedFromScenarioId, 'derived-from scenario id');
  if (record.relationship === 'saved-copy' && derivedFromScenarioId) {
    throw new Error('A saved copy cannot claim local fork lineage.');
  }
  if (derivedFromScenarioId === scenarioId) {
    throw new Error('A Scenario origin cannot derive from itself.');
  }

  return {
    format: SCENARIO_ORIGIN_FORMAT,
    classification: 'marketplace-origin',
    scenarioId,
    sourceId: requireSafeText(record.sourceId, 'source id'),
    entryId: requireSafeText(record.entryId, 'entry id'),
    relationship: record.relationship,
    importedAt: requireIsoTimestamp(record.importedAt),
    ...(derivedFromScenarioId ? { derivedFromScenarioId } : {}),
  };
}

function originKey(scenarioId: string): string {
  return `${STORAGE_PREFIX}${scenarioId}`;
}

function requireIsoTimestamp(value: unknown): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error('Scenario origin imported time is invalid.');
  }
  return value;
}

function requireSafeText(value: unknown, label: string): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > 512 ||
    Array.from(value).some((character) => {
      const code = character.charCodeAt(0);
      return code < 0x20 || code === 0x7f;
    })
  ) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

function requireExactRecord(
  value: unknown,
  allowed: string[],
  optional: string[] = []
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Scenario origin must be an object.');
  }
  const record = value as Record<string, unknown>;
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) throw new Error('Scenario origin contains an unsupported field.');
  }
  const optionalSet = new Set(optional);
  for (const key of allowed) {
    if (!optionalSet.has(key) && !Object.prototype.hasOwnProperty.call(record, key)) {
      throw new Error(`Scenario origin is missing ${key}.`);
    }
  }
  return record;
}
