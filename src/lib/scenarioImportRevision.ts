import { getScenarioOrigin, type ScenarioOrigin } from './scenarioOrigin';
import {
  parseOptionalPublisherSourceIdentity,
  type PublisherSourceIdentity,
} from './sourceIdentity';

export const SCENARIO_IMPORT_REVISION_FORMAT = 'scenario-import-revision/1' as const;
export const SCENARIO_IMPORT_REVISION_CLASSIFICATION = 'marketplace-import-revision' as const;
const STORAGE_PREFIX = 'cynario_scenario_import_revision_';

export interface ScenarioImportRevision {
  format: typeof SCENARIO_IMPORT_REVISION_FORMAT;
  classification: typeof SCENARIO_IMPORT_REVISION_CLASSIFICATION;
  scenarioId: string;
  originSourceId: string;
  originEntryId: string;
  publisherSourceId: string;
  publisherRevision: string;
}

export interface CreateScenarioImportRevisionInput extends PublisherSourceIdentity {
  scenarioId: string;
}

/** Create import-time revision lineage only for an existing direct Marketplace saved copy. */
export function createScenarioImportRevision(
  input: CreateScenarioImportRevisionInput
): ScenarioImportRevision {
  const scenarioId = requireSafeId(input.scenarioId, 'scenario id');
  const origin = getScenarioOrigin(scenarioId);
  if (!origin || origin.relationship !== 'saved-copy') {
    throw new Error('Scenario import revision requires a saved-copy origin.');
  }
  return validateScenarioImportRevision({
    format: SCENARIO_IMPORT_REVISION_FORMAT,
    classification: SCENARIO_IMPORT_REVISION_CLASSIFICATION,
    scenarioId,
    originSourceId: origin.sourceId,
    originEntryId: origin.entryId,
    publisherSourceId: input.sourceId,
    publisherRevision: input.revision,
  });
}

/** Persist a new direct-import companion. Fork companions are created only by the copy helper. */
export function saveScenarioImportRevision(value: unknown): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const record = validateScenarioImportRevision(value);
    const origin = getBoundOrigin(record);
    if (!origin || origin.relationship !== 'saved-copy') return false;
    localStorage.setItem(importRevisionKey(record.scenarioId), JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/**
 * Read one exact companion. Corrupt, unsupported, orphaned, key-mismatched, or
 * coordinate-mismatched records are discarded without touching Scenario/origin data.
 */
export function getScenarioImportRevision(scenarioId: string): ScenarioImportRevision | null {
  if (typeof localStorage === 'undefined') return null;
  let id: string;
  try {
    id = requireSafeId(scenarioId, 'scenario id');
  } catch {
    return null;
  }
  const key = importRevisionKey(id);
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    const record = validateScenarioImportRevision(JSON.parse(raw));
    if (record.scenarioId !== id) {
      throw new Error('Scenario import revision key does not match its record.');
    }
    if (!getBoundOrigin(record)) {
      throw new Error('Scenario import revision does not match its origin.');
    }
    return record;
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

export function removeScenarioImportRevision(scenarioId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(importRevisionKey(requireSafeId(scenarioId, 'scenario id')));
  } catch {
    // Invalid IDs and unavailable storage already imply no usable companion.
  }
}

/**
 * Copy valid import-time lineage after storage has created the destination fork origin.
 * The fork relationship keeps the duplicate excluded from reusable saved-copy selection.
 */
export function copyScenarioImportRevision(fromScenarioId: string, toScenarioId: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const sourceId = requireSafeId(fromScenarioId, 'source scenario id');
    const source = getScenarioImportRevision(sourceId);
    if (!source) return true;
    const destinationId = requireSafeId(toScenarioId, 'destination scenario id');
    const destinationOrigin = getScenarioOrigin(destinationId);
    if (
      !destinationOrigin ||
      destinationOrigin.relationship !== 'fork' ||
      destinationOrigin.derivedFromScenarioId !== sourceId ||
      destinationOrigin.sourceId !== source.originSourceId ||
      destinationOrigin.entryId !== source.originEntryId
    ) {
      return false;
    }
    const copied = validateScenarioImportRevision({ ...source, scenarioId: destinationId });
    localStorage.setItem(importRevisionKey(destinationId), JSON.stringify(copied));
    return true;
  } catch {
    return false;
  }
}

export function validateScenarioImportRevision(value: unknown): ScenarioImportRevision {
  const record = requireExactRecord(value);
  if (record.format !== SCENARIO_IMPORT_REVISION_FORMAT) {
    throw new Error('Unsupported Scenario import revision format.');
  }
  if (record.classification !== SCENARIO_IMPORT_REVISION_CLASSIFICATION) {
    throw new Error('Scenario import revision classification is invalid.');
  }
  const publisherIdentity = parseOptionalPublisherSourceIdentity(
    record.publisherSourceId,
    record.publisherRevision,
    Object.prototype.hasOwnProperty.call(record, 'publisherSourceId'),
    Object.prototype.hasOwnProperty.call(record, 'publisherRevision')
  );
  if (!publisherIdentity.ok || !publisherIdentity.identity) {
    throw new Error('Scenario import revision publisher identity is invalid.');
  }

  return {
    format: SCENARIO_IMPORT_REVISION_FORMAT,
    classification: SCENARIO_IMPORT_REVISION_CLASSIFICATION,
    scenarioId: requireSafeId(record.scenarioId, 'scenario id'),
    originSourceId: requireSafeId(record.originSourceId, 'origin source id'),
    originEntryId: requireSafeId(record.originEntryId, 'origin entry id'),
    publisherSourceId: publisherIdentity.identity.sourceId,
    publisherRevision: publisherIdentity.identity.revision,
  };
}

function getBoundOrigin(record: ScenarioImportRevision): ScenarioOrigin | null {
  const origin = getScenarioOrigin(record.scenarioId);
  if (
    !origin ||
    origin.sourceId !== record.originSourceId ||
    origin.entryId !== record.originEntryId
  ) {
    return null;
  }
  return origin;
}

function importRevisionKey(scenarioId: string): string {
  return `${STORAGE_PREFIX}${scenarioId}`;
}

function requireSafeId(value: unknown, label: string): string {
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

function requireExactRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Scenario import revision must be an object.');
  }
  const record = value as Record<string, unknown>;
  const fields = [
    'format',
    'classification',
    'scenarioId',
    'originSourceId',
    'originEntryId',
    'publisherSourceId',
    'publisherRevision',
  ];
  const allowed = new Set(fields);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new Error('Scenario import revision contains an unsupported field.');
    }
  }
  for (const key of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      throw new Error(`Scenario import revision is missing ${key}.`);
    }
  }
  return record;
}
