import type { Trust } from './marketplace';
import { sanitizeSceneModeSummary, type SceneModeSummary } from './sceneModeSummary';
import {
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_CATALOG_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_STREAM_BYTES,
  ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
  decodeBase64Url,
  encodeBase64Url,
  encryptedObjectCiphertextSize,
  objectChunkCount,
  streamedObjectChunkCount,
  streamedObjectCiphertextSize,
} from './encryptedMarketplace';
import {
  ENCRYPTED_MARKETPLACE_MAX_AUTHOR_CHARS,
  ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES,
  ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS,
  ENCRYPTED_MARKETPLACE_MAX_DESCRIPTION_CHARS,
  ENCRYPTED_MARKETPLACE_MAX_SOURCE_NAME_CHARS,
  ENCRYPTED_MARKETPLACE_MAX_SOURCE_NOTE_CHARS,
  ENCRYPTED_MARKETPLACE_MAX_TAG_CHARS,
  ENCRYPTED_MARKETPLACE_MAX_TAGS,
  ENCRYPTED_MARKETPLACE_MAX_TITLE_CHARS,
} from './encryptedMarketplaceCatalogLimits';

export const ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT = 'encrypted-marketplace-catalog/2' as const;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const HASH_RE = /^[0-9a-f]{64}$/;
const ASSET_REF_RE = /^asset:sha256-([0-9a-f]{64})$/;
const OBJECT_ID_RE = /^[A-Za-z0-9_-]{1,256}$/;
const SAFE_MEDIA_MIME_TYPES = new Set([
  'image/avif',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'video/ogg',
  'video/quicktime',
  'video/webm',
]);

export interface EncryptedMarketplaceCatalogV2Source {
  id: string;
  revision: string;
  name: string;
  trust: Exclude<Trust, 'official'>;
  note?: string;
}

export interface EncryptedMarketplaceCatalogV2Entry {
  ref: {
    sourceId: string;
    scenarioId: string;
  };
  title: string;
  description?: string;
  tags: string[];
  author?: string;
  estimatedMinutes: number;
  sceneModes: SceneModeSummary;
  objectId: string;
  requiredAssets: string[];
  mediaBytes: number;
}

export interface EncryptedMarketplaceCatalogV2ScenarioObject {
  sourceId: string;
  objectId: string;
  kind: 'scenario';
  path: string;
  plaintextSize: number;
  ciphertextSize: number;
  ciphertextSha256: string;
  chunkSize: typeof ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
  chunkCount: number;
  noncePrefix: string;
}

export interface EncryptedMarketplaceCatalogV2AssetObject {
  sourceId: string;
  objectId: string;
  kind: 'asset';
  path: string;
  assetRef: `asset:sha256-${string}`;
  mimeType: string;
  plaintextSize: number;
  ciphertextSize: number;
  ciphertextSha256: string;
  chunkSize: typeof ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
  chunkCount: number;
  noncePrefix: string;
}

export interface EncryptedMarketplaceCatalogV2 {
  format: typeof ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT;
  source: EncryptedMarketplaceCatalogV2Source;
  entries: EncryptedMarketplaceCatalogV2Entry[];
  objects: EncryptedMarketplaceCatalogV2ScenarioObject[];
  assets: EncryptedMarketplaceCatalogV2AssetObject[];
}

export class EncryptedMarketplaceCatalogV2ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptedMarketplaceCatalogV2ValidationError';
  }
}

export function scenarioObjectPath(objectId: string): string {
  return `objects/${requireObjectId(objectId, 'object id')}.cynenc`;
}

export function mediaObjectPath(objectId: string): string {
  return `objects/${requireObjectId(objectId, 'object id')}`;
}

export function mediaChunkPath(objectId: string, chunkIndex: number): string {
  if (!Number.isSafeInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 0xffffffff) {
    throw catalogError('Media chunk index is outside the supported range.');
  }
  return `${mediaObjectPath(objectId)}/${chunkIndex.toString().padStart(8, '0')}.cynenc`;
}

export function parseEncryptedMarketplaceCatalogV2(
  input: string | Uint8Array
): EncryptedMarketplaceCatalogV2 {
  let bytes: Uint8Array;
  if (typeof input === 'string') bytes = textEncoder.encode(input);
  else if (isUint8Array(input)) bytes = input;
  else throw catalogError('Encrypted marketplace catalog must be UTF-8 bytes or text.');
  if (bytes.byteLength > ENCRYPTED_MARKETPLACE_MAX_CATALOG_BYTES) {
    throw catalogError('Encrypted marketplace catalog exceeds the byte limit.');
  }

  let parsed: unknown;
  try {
    const text = typeof input === 'string' ? input : textDecoder.decode(bytes);
    parsed = JSON.parse(text);
  } catch {
    throw catalogError('Encrypted marketplace catalog is not valid UTF-8 JSON.');
  }
  return validateEncryptedMarketplaceCatalogV2(parsed);
}

export function validateEncryptedMarketplaceCatalogV2(
  value: unknown
): EncryptedMarketplaceCatalogV2 {
  const catalog = requireExactRecord(value, 'catalog', [
    'format',
    'source',
    'entries',
    'objects',
    'assets',
  ]);
  if (catalog.format !== ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT) {
    throw catalogError('Unsupported encrypted marketplace catalog format.');
  }
  const source = validateSource(catalog.source);
  const rawEntries = requireBoundedArray(
    catalog.entries,
    'Catalog entries',
    1,
    ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES
  );
  const rawObjects = requireBoundedArray(
    catalog.objects,
    'Catalog scenario objects',
    1,
    ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS
  );
  const rawAssets = requireBoundedArray(
    catalog.assets,
    'Catalog asset objects',
    0,
    ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS
  );
  if (rawObjects.length + rawAssets.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS) {
    throw catalogError('Catalog object count is outside the supported range.');
  }

  const objects = rawObjects.map((item) => validateScenarioObject(item, source.id));
  const assets = rawAssets.map((item) => validateAssetObject(item, source.id));
  const objectIds = new Set<string>();
  const paths = new Set<string>();
  for (const object of [...objects, ...assets]) {
    if (objectIds.has(object.objectId)) throw catalogError('Catalog object IDs must be unique.');
    if (paths.has(object.path)) throw catalogError('Catalog object paths must be unique.');
    objectIds.add(object.objectId);
    paths.add(object.path);
  }

  const assetByRef = new Map<string, EncryptedMarketplaceCatalogV2AssetObject>();
  for (const asset of assets) {
    if (assetByRef.has(asset.assetRef)) throw catalogError('Catalog asset refs must be unique.');
    assetByRef.set(asset.assetRef, asset);
  }
  const scenarioObjectIds = new Set(objects.map((object) => object.objectId));
  const scenarioIds = new Set<string>();
  const usedScenarioObjects = new Set<string>();
  const usedAssets = new Set<string>();
  const entries = rawEntries.map((item) => {
    const entry = validateEntry(item, source.id);
    if (scenarioIds.has(entry.ref.scenarioId)) {
      throw catalogError('Catalog scenario IDs must be unique.');
    }
    if (!scenarioObjectIds.has(entry.objectId)) {
      throw catalogError('Catalog entry references a missing scenario object.');
    }
    if (usedScenarioObjects.has(entry.objectId)) {
      throw catalogError('Catalog scenario objects must map to one entry.');
    }
    scenarioIds.add(entry.ref.scenarioId);
    usedScenarioObjects.add(entry.objectId);

    let mediaBytes = 0;
    const entryAssets = new Set<string>();
    for (const assetRef of entry.requiredAssets) {
      if (entryAssets.has(assetRef)) {
        throw catalogError('Catalog entry asset refs must be unique.');
      }
      const asset = assetByRef.get(assetRef);
      if (!asset) throw catalogError('Catalog entry references a missing asset object.');
      entryAssets.add(assetRef);
      usedAssets.add(assetRef);
      mediaBytes = safeAdd(mediaBytes, asset.plaintextSize, 'Catalog media byte total');
    }
    if (entry.mediaBytes !== mediaBytes) {
      throw catalogError('Catalog entry media byte total does not match its assets.');
    }
    return entry;
  });

  if (usedScenarioObjects.size !== objects.length) {
    throw catalogError('Catalog contains unreferenced scenario objects.');
  }
  if (usedAssets.size !== assets.length) {
    throw catalogError('Catalog contains unreferenced asset objects.');
  }

  return {
    format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
    source,
    entries,
    objects,
    assets,
  };
}

function validateSource(value: unknown): EncryptedMarketplaceCatalogV2Source {
  const source = requireExactRecord(
    value,
    'catalog source',
    ['id', 'revision', 'name', 'trust', 'note'],
    ['note']
  );
  return {
    id: requirePathSegment(source.id, 'source id', 256),
    revision: requireSafeString(source.revision, 'source revision', 256),
    name: requireSafeString(
      source.name,
      'source name',
      ENCRYPTED_MARKETPLACE_MAX_SOURCE_NAME_CHARS
    ),
    trust: requireTrust(source.trust),
    ...(source.note === undefined
      ? {}
      : {
          note: requireSafeString(
            source.note,
            'source note',
            ENCRYPTED_MARKETPLACE_MAX_SOURCE_NOTE_CHARS,
            true
          ),
        }),
  };
}

function validateEntry(value: unknown, sourceId: string): EncryptedMarketplaceCatalogV2Entry {
  const entry = requireExactRecord(
    value,
    'catalog entry',
    [
      'ref',
      'title',
      'description',
      'tags',
      'author',
      'estimatedMinutes',
      'sceneModes',
      'objectId',
      'requiredAssets',
      'mediaBytes',
    ],
    ['description', 'author']
  );
  const ref = requireExactRecord(entry.ref, 'catalog entry ref', ['sourceId', 'scenarioId']);
  if (ref.sourceId !== sourceId) throw catalogError('Catalog entry source id does not match.');
  const requiredAssets = requireBoundedArray(
    entry.requiredAssets,
    'Catalog entry assets',
    0,
    ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS
  ).map(requireAssetRef);
  return {
    ref: {
      sourceId,
      scenarioId: requirePathSegment(ref.scenarioId, 'scenario id', 256),
    },
    title: requireSafeString(entry.title, 'entry title', ENCRYPTED_MARKETPLACE_MAX_TITLE_CHARS),
    ...(entry.description === undefined
      ? {}
      : {
          description: requireSafeString(
            entry.description,
            'entry description',
            ENCRYPTED_MARKETPLACE_MAX_DESCRIPTION_CHARS,
            true
          ),
        }),
    tags: validateTags(entry.tags),
    ...(entry.author === undefined
      ? {}
      : {
          author: requireSafeString(
            entry.author,
            'entry author',
            ENCRYPTED_MARKETPLACE_MAX_AUTHOR_CHARS,
            true
          ),
        }),
    estimatedMinutes: requireInteger(entry.estimatedMinutes, 0, 100_000, 'estimated minutes'),
    sceneModes: validateSceneModeSummary(entry.sceneModes),
    objectId: requireObjectId(entry.objectId, 'entry object id'),
    requiredAssets,
    mediaBytes: requireInteger(
      entry.mediaBytes,
      0,
      ENCRYPTED_MARKETPLACE_MAX_STREAM_BYTES,
      'media bytes'
    ),
  };
}

function validateScenarioObject(
  value: unknown,
  sourceId: string
): EncryptedMarketplaceCatalogV2ScenarioObject {
  const object = requireExactRecord(value, 'catalog scenario object', [
    'sourceId',
    'objectId',
    'kind',
    'path',
    'plaintextSize',
    'ciphertextSize',
    'ciphertextSha256',
    'chunkSize',
    'chunkCount',
    'noncePrefix',
  ]);
  if (object.sourceId !== sourceId) throw catalogError('Scenario object source id does not match.');
  if (object.kind !== 'scenario') throw catalogError('Scenario object kind is invalid.');
  const objectId = requireObjectId(object.objectId, 'scenario object id');
  const path = requireExactPath(object.path, scenarioObjectPath(objectId), 'scenario object path');
  const plaintextSize = requireInteger(
    object.plaintextSize,
    0,
    ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES,
    'scenario plaintext size'
  );
  const ciphertextSize = requireInteger(
    object.ciphertextSize,
    16,
    ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES + 1024,
    'scenario ciphertext size'
  );
  if (ciphertextSize !== encryptedObjectCiphertextSize(plaintextSize)) {
    throw catalogError('Scenario object ciphertext size does not match chunk framing.');
  }
  if (object.chunkSize !== ENCRYPTED_MARKETPLACE_CHUNK_BYTES) {
    throw catalogError('Scenario object chunk size is unsupported.');
  }
  const chunkCount = requireInteger(object.chunkCount, 1, 0xffffffff, 'scenario chunk count');
  if (chunkCount !== objectChunkCount(plaintextSize)) {
    throw catalogError('Scenario object chunk count does not match plaintext size.');
  }
  return {
    sourceId,
    objectId,
    kind: 'scenario',
    path,
    plaintextSize,
    ciphertextSize,
    ciphertextSha256: requireHash(object.ciphertextSha256, 'scenario ciphertext hash'),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount,
    noncePrefix: requireNoncePrefix(object.noncePrefix),
  };
}

function validateAssetObject(
  value: unknown,
  sourceId: string
): EncryptedMarketplaceCatalogV2AssetObject {
  const object = requireExactRecord(value, 'catalog asset object', [
    'sourceId',
    'objectId',
    'kind',
    'path',
    'assetRef',
    'mimeType',
    'plaintextSize',
    'ciphertextSize',
    'ciphertextSha256',
    'chunkSize',
    'chunkCount',
    'noncePrefix',
  ]);
  if (object.sourceId !== sourceId) throw catalogError('Asset object source id does not match.');
  if (object.kind !== 'asset') throw catalogError('Asset object kind is invalid.');
  const objectId = requireObjectId(object.objectId, 'asset object id');
  const path = requireExactPath(object.path, mediaObjectPath(objectId), 'asset object path');
  const plaintextSize = requireInteger(
    object.plaintextSize,
    1,
    ENCRYPTED_MARKETPLACE_MAX_STREAM_BYTES,
    'asset plaintext size'
  );
  const ciphertextSize = requireInteger(
    object.ciphertextSize,
    17,
    Number.MAX_SAFE_INTEGER,
    'asset ciphertext size'
  );
  if (ciphertextSize !== streamedObjectCiphertextSize(plaintextSize)) {
    throw catalogError('Asset object ciphertext size does not match chunk framing.');
  }
  if (object.chunkSize !== ENCRYPTED_MARKETPLACE_CHUNK_BYTES) {
    throw catalogError('Asset object chunk size is unsupported.');
  }
  const chunkCount = requireInteger(object.chunkCount, 1, 0xffffffff, 'asset chunk count');
  if (chunkCount !== streamedObjectChunkCount(plaintextSize)) {
    throw catalogError('Asset object chunk count does not match plaintext size.');
  }
  return {
    sourceId,
    objectId,
    kind: 'asset',
    path,
    assetRef: requireAssetRef(object.assetRef),
    mimeType: validateProtectedMediaMimeType(object.mimeType),
    plaintextSize,
    ciphertextSize,
    ciphertextSha256: requireHash(object.ciphertextSha256, 'asset ciphertext hash'),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount,
    noncePrefix: requireNoncePrefix(object.noncePrefix),
  };
}

function validateSceneModeSummary(value: unknown): SceneModeSummary {
  const summary = requireExactRecord(value, 'Catalog Scene Mode summary', [
    'kind',
    'totalScenes',
    'modes',
    'text',
  ]);
  if (!Array.isArray(summary.modes)) throw catalogError('Catalog Scene Mode summary is invalid.');
  for (const mode of summary.modes) {
    requireExactRecord(mode, 'Catalog Scene Mode count', ['mode', 'label', 'count']);
  }
  const sanitized = sanitizeSceneModeSummary(summary);
  if (
    !sanitized ||
    summary.kind !== sanitized.kind ||
    summary.totalScenes !== sanitized.totalScenes ||
    summary.text !== sanitized.text ||
    summary.modes.length !== sanitized.modes.length ||
    summary.modes.some((mode, index) => {
      const record = mode as Record<string, unknown>;
      const expected = sanitized.modes[index];
      return (
        record.mode !== expected.mode ||
        record.label !== expected.label ||
        record.count !== expected.count
      );
    })
  ) {
    throw catalogError('Catalog Scene Mode summary is invalid.');
  }
  return sanitized;
}

function validateTags(value: unknown): string[] {
  return requireBoundedArray(value, 'Scenario tags', 0, ENCRYPTED_MARKETPLACE_MAX_TAGS).map((tag) =>
    requireSafeString(tag, 'scenario tag', ENCRYPTED_MARKETPLACE_MAX_TAG_CHARS)
  );
}

function requireAssetRef(value: unknown): `asset:sha256-${string}` {
  if (typeof value !== 'string' || !ASSET_REF_RE.test(value)) {
    throw catalogError('Asset ref must be a canonical SHA-256 asset reference.');
  }
  return value as `asset:sha256-${string}`;
}

export function validateProtectedMediaMimeType(value: unknown): string {
  if (typeof value !== 'string' || !SAFE_MEDIA_MIME_TYPES.has(value)) {
    throw catalogError('Asset MIME type is not supported for protected media.');
  }
  return value;
}

function requireHash(value: unknown, label: string): string {
  if (typeof value !== 'string' || !HASH_RE.test(value)) {
    throw catalogError(`${label} must be lowercase SHA-256 hex.`);
  }
  return value;
}

function requireNoncePrefix(value: unknown): string {
  if (typeof value !== 'string') throw catalogError('Object nonce prefix is invalid.');
  try {
    const bytes = decodeBase64Url(value);
    if (bytes.byteLength !== ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES) throw new Error();
    return encodeBase64Url(bytes);
  } catch {
    throw catalogError('Object nonce prefix is invalid.');
  }
}

function requireObjectId(value: unknown, label: string): string {
  if (typeof value !== 'string' || !OBJECT_ID_RE.test(value) || value === '.' || value === '..') {
    throw catalogError(`${label} is invalid.`);
  }
  return value;
}

function requirePathSegment(value: unknown, label: string, maximumLength: number): string {
  const result = requireSafeString(value, label, maximumLength);
  if (result === '.' || result === '..' || result.includes('/') || result.includes('\\')) {
    throw catalogError(`${label} must be a safe single identifier segment.`);
  }
  return result;
}

function requireExactPath(value: unknown, expected: string, label: string): string {
  if (value !== expected)
    throw catalogError(`${label} is not the deterministic source-relative path.`);
  return expected;
}

function requireTrust(value: unknown): Exclude<Trust, 'official'> {
  if (value !== 'community' && value !== 'org') {
    throw catalogError('Published source trust must be community or org.');
  }
  return value;
}

function requireSafeString(
  value: unknown,
  label: string,
  maximumLength: number,
  allowEmpty = false
): string {
  if (
    typeof value !== 'string' ||
    (!allowEmpty && !value.trim()) ||
    value.length > maximumLength ||
    hasControlCharacters(value)
  ) {
    throw catalogError(`${label} is invalid.`);
  }
  return value;
}

function requireInteger(value: unknown, minimum: number, maximum: number, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw catalogError(`${label} is outside the supported range.`);
  }
  return value as number;
}

function requireBoundedArray(
  value: unknown,
  label: string,
  minimum: number,
  maximum: number
): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    throw catalogError(`${label} count is outside the supported range.`);
  }
  return value;
}

function requireExactRecord(
  value: unknown,
  label: string,
  allowedKeys: string[],
  optionalKeys: string[] = []
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw catalogError(`${label} must be an object.`);
  }
  const record = value as Record<string, unknown>;
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw catalogError(`${label} contains an unsupported field.`);
  }
  const optional = new Set(optionalKeys);
  for (const key of allowedKeys) {
    if (!optional.has(key) && !Object.prototype.hasOwnProperty.call(record, key)) {
      throw catalogError(`${label} is missing a required field.`);
    }
  }
  return record;
}

function safeAdd(left: number, right: number, label: string): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) throw catalogError(`${label} exceeds safe integer range.`);
  return result;
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function catalogError(message: string): EncryptedMarketplaceCatalogV2ValidationError {
  return new EncryptedMarketplaceCatalogV2ValidationError(message);
}
