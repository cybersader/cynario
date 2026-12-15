import type {
  CampaignProvenanceStatus,
  EncryptedCampaignSession,
} from './encryptedMarketplaceConsumer';

export const SCENARIO_PROVENANCE_FORMAT = 'scenario-provenance/1' as const;
const STORAGE_PREFIX = 'cynario_scenario_provenance_';
const HEX_32_BYTES = /^[0-9a-f]{64}$/;

export interface ProtectedScenarioProvenance {
  format: typeof SCENARIO_PROVENANCE_FORMAT;
  classification: 'protected-source';
  scenarioId: string;
  sourceUrl: string;
  sourceId: string;
  revision: string;
  originalScenarioId: string;
  importedAt: string;
  publisher: {
    status: CampaignProvenanceStatus;
    keyId?: string;
    publicKey?: string;
    fingerprint?: string;
  };
  derivedFromScenarioId?: string;
}

export function createProtectedScenarioProvenance(
  session: EncryptedCampaignSession,
  scenarioId: string,
  originalScenarioId: string,
  importedAt = new Date().toISOString()
): ProtectedScenarioProvenance {
  return validateProtectedScenarioProvenance({
    format: SCENARIO_PROVENANCE_FORMAT,
    classification: 'protected-source',
    scenarioId,
    sourceUrl: session.prepared.sourceUrl,
    sourceId: session.prepared.bootstrap.sourceId,
    revision: session.prepared.bootstrap.revision,
    originalScenarioId,
    importedAt,
    publisher: {
      status: session.prepared.provenance.status,
      ...(session.prepared.provenance.keyId ? { keyId: session.prepared.provenance.keyId } : {}),
      ...(session.prepared.provenance.publicKey
        ? { publicKey: session.prepared.provenance.publicKey }
        : {}),
      ...(session.prepared.provenance.fingerprint
        ? { fingerprint: session.prepared.provenance.fingerprint }
        : {}),
    },
  });
}

/** Persist non-author-editable origin metadata separately from Scenario JSON. */
export function saveScenarioProvenance(record: ProtectedScenarioProvenance): boolean {
  if (typeof localStorage === 'undefined') return false;
  const validated = validateProtectedScenarioProvenance(record);
  try {
    localStorage.setItem(provenanceKey(validated.scenarioId), JSON.stringify(validated));
    return true;
  } catch {
    return false;
  }
}

export type ScenarioProvenanceReadResult =
  | { status: 'ready'; provenance: ProtectedScenarioProvenance }
  | { status: 'missing' }
  | { status: 'corrupt' }
  | { status: 'storage-unavailable' };

/** Detailed, non-destructive read for fail-closed transfer policy decisions. */
export function readScenarioProvenance(scenarioId: string): ScenarioProvenanceReadResult {
  if (typeof localStorage === 'undefined') return { status: 'storage-unavailable' };

  let id: string;
  try {
    id = requireSafeText(scenarioId, 'scenario id', 256);
  } catch {
    return { status: 'corrupt' };
  }

  let raw: string | null;
  try {
    raw = localStorage.getItem(provenanceKey(id));
  } catch {
    return { status: 'storage-unavailable' };
  }
  if (raw === null) return { status: 'missing' };

  try {
    const provenance = validateProtectedScenarioProvenance(JSON.parse(raw));
    if (provenance.scenarioId !== id) return { status: 'corrupt' };
    return { status: 'ready', provenance };
  } catch {
    return { status: 'corrupt' };
  }
}

export function getScenarioProvenance(scenarioId: string): ProtectedScenarioProvenance | null {
  const result = readScenarioProvenance(scenarioId);
  if (result.status === 'ready') return result.provenance;
  if (result.status === 'corrupt') removeScenarioProvenance(scenarioId);
  return null;
}

export function removeScenarioProvenance(scenarioId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(provenanceKey(requireSafeText(scenarioId, 'scenario id', 256)));
  } catch {
    // Invalid IDs and unavailable storage already imply no usable provenance record.
  }
}

/** Propagate the protected-source handling classification to an explicit duplicate. */
export function copyScenarioProvenance(fromScenarioId: string, toScenarioId: string): boolean {
  const source = getScenarioProvenance(fromScenarioId);
  if (!source) return true;
  return saveScenarioProvenance({
    ...source,
    scenarioId: requireSafeText(toScenarioId, 'scenario id', 256),
    derivedFromScenarioId: requireSafeText(fromScenarioId, 'source scenario id', 256),
  });
}

export function validateProtectedScenarioProvenance(value: unknown): ProtectedScenarioProvenance {
  const record = requireExactRecord(
    value,
    'provenance',
    [
      'format',
      'classification',
      'scenarioId',
      'sourceUrl',
      'sourceId',
      'revision',
      'originalScenarioId',
      'importedAt',
      'publisher',
      'derivedFromScenarioId',
    ],
    ['derivedFromScenarioId']
  );
  if (record.format !== SCENARIO_PROVENANCE_FORMAT) {
    throw new Error('Unsupported Scenario provenance format.');
  }
  if (record.classification !== 'protected-source') {
    throw new Error('Scenario provenance classification is invalid.');
  }
  const publisherRecord = requireExactRecord(
    record.publisher,
    'publisher provenance',
    ['status', 'keyId', 'publicKey', 'fingerprint'],
    ['keyId', 'publicKey', 'fingerprint']
  );
  const status = requirePublisherStatus(publisherRecord.status);
  const publicKey = optionalHex(publisherRecord.publicKey, 'publisher public key');
  const fingerprint = optionalHex(publisherRecord.fingerprint, 'publisher fingerprint');
  if (status === 'verified-pinned-signature') {
    if (!publicKey || !fingerprint) {
      throw new Error('Verified publisher provenance requires its pinned key and fingerprint.');
    }
  } else if (publicKey || fingerprint) {
    throw new Error('Unverified publisher provenance cannot carry a verified key identity.');
  }

  return {
    format: SCENARIO_PROVENANCE_FORMAT,
    classification: 'protected-source',
    scenarioId: requireSafeText(record.scenarioId, 'scenario id', 256),
    sourceUrl: normalizeProtectedScenarioSourceUrl(record.sourceUrl),
    sourceId: requireSafeText(record.sourceId, 'source id', 256),
    revision: requireSafeText(record.revision, 'source revision', 256),
    originalScenarioId: requireSafeText(record.originalScenarioId, 'original scenario id', 256),
    importedAt: requireIsoTimestamp(record.importedAt, 'imported time'),
    publisher: {
      status,
      ...(publisherRecord.keyId === undefined
        ? {}
        : { keyId: requireSafeText(publisherRecord.keyId, 'publisher key id', 256) }),
      ...(publicKey ? { publicKey } : {}),
      ...(fingerprint ? { fingerprint } : {}),
    },
    ...(record.derivedFromScenarioId === undefined
      ? {}
      : {
          derivedFromScenarioId: requireSafeText(
            record.derivedFromScenarioId,
            'derived-from scenario id',
            256
          ),
        }),
  };
}

function provenanceKey(scenarioId: string): string {
  return `${STORAGE_PREFIX}${scenarioId}`;
}

function requirePublisherStatus(value: unknown): CampaignProvenanceStatus {
  if (
    value !== 'verified-pinned-signature' &&
    value !== 'unverified-signature' &&
    value !== 'unsigned'
  ) {
    throw new Error('Publisher provenance status is invalid.');
  }
  return value;
}

function optionalHex(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !HEX_32_BYTES.test(value)) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

function requireIsoTimestamp(value: unknown, label: string): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error(`${label} is invalid.`);
  }
  return value;
}

export function normalizeProtectedScenarioSourceUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096) {
    throw new Error('Protected source URL is invalid.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Protected source URL is invalid.');
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== 'https:' && !isLoopbackHost(url.hostname))
  ) {
    throw new Error('Protected source URL is invalid.');
  }
  return url.href;
}

function requireSafeText(value: unknown, label: string, maximumLength: number): string {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > maximumLength ||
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
  label: string,
  allowed: string[],
  optional: string[] = []
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  const record = value as Record<string, unknown>;
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedSet.has(key)) throw new Error(`${label} contains an unsupported field.`);
  }
  const optionalSet = new Set(optional);
  for (const key of allowed) {
    if (!optionalSet.has(key) && !Object.prototype.hasOwnProperty.call(record, key)) {
      throw new Error(`${label} is missing ${key}.`);
    }
  }
  return record;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]') {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}
