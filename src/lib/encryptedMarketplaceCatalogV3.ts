import type { CoverFocalPoint } from '@/types/scenario';
import { COVER_IMAGE_MIME_TYPES, type CoverImageMimeType } from './assets/cover';
import { ENCRYPTED_MARKETPLACE_MAX_CATALOG_BYTES } from './encryptedMarketplace';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
  validateEncryptedMarketplaceCatalogV2,
  type EncryptedMarketplaceCatalogV2,
  type EncryptedMarketplaceCatalogV2AssetObject,
  type EncryptedMarketplaceCatalogV2Entry,
  type EncryptedMarketplaceCatalogV2ScenarioObject,
  type EncryptedMarketplaceCatalogV2Source,
} from './encryptedMarketplaceCatalogV2';

export const ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT = 'encrypted-marketplace-catalog/3' as const;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const ASSET_REF_RE = /^asset:sha256-([0-9a-f]{64})$/;
const COVER_MIME_TYPES = new Set<string>(COVER_IMAGE_MIME_TYPES);

export type EncryptedMarketplaceCatalogV3Source = EncryptedMarketplaceCatalogV2Source;
export type EncryptedMarketplaceCatalogV3ScenarioObject =
  EncryptedMarketplaceCatalogV2ScenarioObject;
export type EncryptedMarketplaceCatalogV3AssetObject = EncryptedMarketplaceCatalogV2AssetObject;

export interface EncryptedMarketplaceCatalogV3Cover {
  image: `asset:sha256-${string}`;
  focalPoint: CoverFocalPoint;
}

export interface EncryptedMarketplaceCatalogV3Entry extends EncryptedMarketplaceCatalogV2Entry {
  cover?: EncryptedMarketplaceCatalogV3Cover;
}

export interface EncryptedMarketplaceCatalogV3 {
  format: typeof ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT;
  source: EncryptedMarketplaceCatalogV3Source;
  entries: EncryptedMarketplaceCatalogV3Entry[];
  objects: EncryptedMarketplaceCatalogV3ScenarioObject[];
  assets: EncryptedMarketplaceCatalogV3AssetObject[];
}

export class EncryptedMarketplaceCatalogV3ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptedMarketplaceCatalogV3ValidationError';
  }
}

export function parseEncryptedMarketplaceCatalogV3(
  input: string | Uint8Array
): EncryptedMarketplaceCatalogV3 {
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
  return validateEncryptedMarketplaceCatalogV3(parsed);
}

export function validateEncryptedMarketplaceCatalogV3(
  value: unknown
): EncryptedMarketplaceCatalogV3 {
  const catalog = requireExactRecord(value, 'catalog', [
    'format',
    'source',
    'entries',
    'objects',
    'assets',
  ]);
  if (catalog.format !== ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT) {
    throw catalogError('Unsupported encrypted marketplace catalog format.');
  }
  if (!Array.isArray(catalog.entries)) {
    throw catalogError('Catalog entries count is outside the supported range.');
  }

  const rawCovers: unknown[] = [];
  const v2Entries = catalog.entries.map((value) => {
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
        'cover',
      ],
      ['description', 'author', 'cover']
    );
    rawCovers.push(entry.cover);
    const { cover: _cover, ...v2Entry } = entry;
    return v2Entry;
  });

  let validatedV2: EncryptedMarketplaceCatalogV2;
  try {
    validatedV2 = validateEncryptedMarketplaceCatalogV2({
      format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
      source: catalog.source,
      entries: v2Entries,
      objects: catalog.objects,
      assets: catalog.assets,
    });
  } catch (error) {
    throw catalogError(
      error instanceof Error ? error.message : 'Encrypted marketplace catalog is invalid.'
    );
  }

  const assetByRef = new Map(validatedV2.assets.map((asset) => [asset.assetRef, asset]));
  const entries = validatedV2.entries.map((entry, index): EncryptedMarketplaceCatalogV3Entry => {
    const rawCover = rawCovers[index];
    if (rawCover === undefined) return entry;
    const cover = validateCover(rawCover);
    const descriptor = assetByRef.get(cover.image);
    if (!descriptor) {
      throw catalogError('Catalog entry cover references a missing asset descriptor.');
    }
    if (!COVER_MIME_TYPES.has(descriptor.mimeType)) {
      throw catalogError('Catalog entry cover asset MIME type is not a supported passive raster.');
    }
    if (!entry.requiredAssets.includes(cover.image)) {
      throw catalogError('Catalog entry cover must be included in requiredAssets.');
    }
    return { ...entry, cover };
  });

  return {
    format: ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
    source: validatedV2.source,
    entries,
    objects: validatedV2.objects,
    assets: validatedV2.assets,
  };
}

export function isEncryptedMarketplaceMediaCatalog(catalog: {
  format: string;
}): catalog is EncryptedMarketplaceCatalogV2 | EncryptedMarketplaceCatalogV3 {
  return (
    catalog.format === ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT ||
    catalog.format === ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT
  );
}

export function isProtectedCatalogCoverMimeType(value: string): value is CoverImageMimeType {
  return COVER_MIME_TYPES.has(value);
}

function validateCover(value: unknown): EncryptedMarketplaceCatalogV3Cover {
  const cover = requireExactRecord(value, 'catalog entry cover', ['image', 'focalPoint']);
  const image = requireAssetRef(cover.image);
  const point = requireExactRecord(cover.focalPoint, 'catalog entry cover focal point', ['x', 'y']);
  return {
    image,
    focalPoint: {
      x: requireFocalAxis(point.x, 'x'),
      y: requireFocalAxis(point.y, 'y'),
    },
  };
}

function requireAssetRef(value: unknown): `asset:sha256-${string}` {
  if (typeof value !== 'string' || !ASSET_REF_RE.test(value)) {
    throw catalogError('Catalog entry cover image must be a canonical SHA-256 asset reference.');
  }
  return value as `asset:sha256-${string}`;
}

function requireFocalAxis(value: unknown, axis: 'x' | 'y'): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw catalogError(
      `Catalog entry cover focal point ${axis} must be a finite number from 0 to 1.`
    );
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

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function catalogError(message: string): EncryptedMarketplaceCatalogV3ValidationError {
  return new EncryptedMarketplaceCatalogV3ValidationError(message);
}
