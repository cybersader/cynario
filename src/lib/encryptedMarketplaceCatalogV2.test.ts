import { describe, expect, it } from 'vitest';
import {
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES,
  encodeBase64Url,
  encryptedObjectCiphertextSize,
  objectChunkCount,
  streamedObjectChunkCount,
  streamedObjectCiphertextSize,
} from './encryptedMarketplace';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
  mediaChunkPath,
  mediaObjectPath,
  parseEncryptedMarketplaceCatalogV2,
  scenarioObjectPath,
  validateEncryptedMarketplaceCatalogV2,
  type EncryptedMarketplaceCatalogV2,
} from './encryptedMarketplaceCatalogV2';
import { validateEncryptedMarketplaceCatalog } from './encryptedMarketplacePublish';

const ASSET_REF = `asset:sha256-${'11'.repeat(32)}` as const;
const NONCE = encodeBase64Url(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));

function validCatalog(
  assetSize = ENCRYPTED_MARKETPLACE_CHUNK_BYTES + 5
): EncryptedMarketplaceCatalogV2 {
  const scenarioSize = 321;
  return {
    format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
    source: {
      id: 'protected.source',
      revision: 'r2',
      name: 'Protected source',
      trust: 'org',
    },
    entries: [
      {
        ref: { sourceId: 'protected.source', scenarioId: 'scenario-one' },
        title: 'Scenario one',
        tags: [],
        estimatedMinutes: 5,
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'video', label: 'Video', count: 1 }],
          text: 'Video',
        },
        objectId: 'scenario-object',
        requiredAssets: [ASSET_REF],
        mediaBytes: assetSize,
      },
    ],
    objects: [
      {
        sourceId: 'protected.source',
        objectId: 'scenario-object',
        kind: 'scenario',
        path: scenarioObjectPath('scenario-object'),
        plaintextSize: scenarioSize,
        ciphertextSize: encryptedObjectCiphertextSize(scenarioSize),
        ciphertextSha256: '22'.repeat(32),
        chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
        chunkCount: objectChunkCount(scenarioSize),
        noncePrefix: NONCE,
      },
    ],
    assets: [
      {
        sourceId: 'protected.source',
        objectId: 'asset-object',
        kind: 'asset',
        path: mediaObjectPath('asset-object'),
        assetRef: ASSET_REF,
        mimeType: 'video/mp4',
        plaintextSize: assetSize,
        ciphertextSize: streamedObjectCiphertextSize(assetSize),
        ciphertextSha256: '33'.repeat(32),
        chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
        chunkCount: streamedObjectChunkCount(assetSize),
        noncePrefix: NONCE,
      },
    ],
  };
}

describe('encrypted marketplace catalog v2', () => {
  it('accepts strict media-capable catalogs and deterministic relative paths', () => {
    const catalog = validCatalog();
    expect(validateEncryptedMarketplaceCatalogV2(catalog)).toEqual(catalog);
    expect(parseEncryptedMarketplaceCatalogV2(JSON.stringify(catalog))).toEqual(catalog);
    expect(scenarioObjectPath('opaque_id-1')).toBe('objects/opaque_id-1.cynenc');
    expect(mediaObjectPath('opaque_id-1')).toBe('objects/opaque_id-1');
    expect(mediaChunkPath('opaque_id-1', 9)).toBe('objects/opaque_id-1/00000009.cynenc');
  });

  it('accepts media above the legacy one-shot object ceiling', () => {
    const size = ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES + 1;
    expect(validateEncryptedMarketplaceCatalogV2(validCatalog(size)).assets[0]).toMatchObject({
      plaintextSize: size,
      chunkCount: streamedObjectChunkCount(size),
    });
  });

  it('keeps v1 and v2 parsers fail-closed across versions', () => {
    const v2 = validCatalog();
    expect(() => validateEncryptedMarketplaceCatalog(v2)).toThrow();
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({ ...v2, format: 'encrypted-marketplace-catalog/1' })
    ).toThrow(/Unsupported/);
  });

  it('rejects arbitrary paths, remote URLs, dangerous MIME, and impossible framing', () => {
    const catalog = validCatalog();
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], path: 'https://cdn.example/media.cynenc' }],
      })
    ).toThrow(/deterministic source-relative path/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], mimeType: 'image/svg+xml' }],
      })
    ).toThrow(/MIME type/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], chunkCount: catalog.assets[0].chunkCount + 1 }],
      })
    ).toThrow(/chunk count/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], ciphertextSize: catalog.assets[0].ciphertextSize - 1 }],
      })
    ).toThrow(/ciphertext size/);
  });

  it('rejects missing, duplicate, and unreferenced graph members', () => {
    const catalog = validCatalog();
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        entries: [{ ...catalog.entries[0], requiredAssets: [] }],
      })
    ).toThrow(/media byte total/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            requiredAssets: [ASSET_REF, ASSET_REF],
            mediaBytes: catalog.assets[0].plaintextSize * 2,
          },
        ],
      })
    ).toThrow(/must be unique/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            requiredAssets: [`asset:sha256-${'44'.repeat(32)}`],
          },
        ],
      })
    ).toThrow(/missing asset/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [
          ...catalog.assets,
          {
            ...catalog.assets[0],
            objectId: 'unreferenced-asset',
            path: mediaObjectPath('unreferenced-asset'),
            assetRef: `asset:sha256-${'55'.repeat(32)}`,
          },
        ],
      })
    ).toThrow(/unreferenced asset/);
  });

  it('rejects unsupported fields, mixed source IDs, and non-canonical hashes', () => {
    const catalog = validCatalog();
    expect(() => validateEncryptedMarketplaceCatalogV2({ ...catalog, unexpected: true })).toThrow(
      /unsupported field/
    );
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], sourceId: 'other.source' }],
      })
    ).toThrow(/source id/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...catalog,
        assets: [{ ...catalog.assets[0], ciphertextSha256: 'AA'.repeat(32) }],
      })
    ).toThrow(/lowercase SHA-256/);
  });
});
