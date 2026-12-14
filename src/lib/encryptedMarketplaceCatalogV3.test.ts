import { describe, expect, it } from 'vitest';
import {
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  encodeBase64Url,
  encryptedObjectCiphertextSize,
  objectChunkCount,
  streamedObjectChunkCount,
  streamedObjectCiphertextSize,
} from './encryptedMarketplace';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
  mediaObjectPath,
  scenarioObjectPath,
  validateEncryptedMarketplaceCatalogV2,
} from './encryptedMarketplaceCatalogV2';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
  parseEncryptedMarketplaceCatalogV3,
  validateEncryptedMarketplaceCatalogV3,
  type EncryptedMarketplaceCatalogV3,
} from './encryptedMarketplaceCatalogV3';
import { validateEncryptedMarketplaceCatalog } from './encryptedMarketplacePublish';

const COVER_REF = `asset:sha256-${'11'.repeat(32)}` as const;
const MEDIA_REF = `asset:sha256-${'22'.repeat(32)}` as const;
const NONCE = encodeBase64Url(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));

function scenarioObject(objectId: string, hashByte: string) {
  const plaintextSize = 321;
  return {
    sourceId: 'protected.source',
    objectId,
    kind: 'scenario' as const,
    path: scenarioObjectPath(objectId),
    plaintextSize,
    ciphertextSize: encryptedObjectCiphertextSize(plaintextSize),
    ciphertextSha256: hashByte.repeat(64),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount: objectChunkCount(plaintextSize),
    noncePrefix: NONCE,
  };
}

function assetObject(
  objectId: string,
  assetRef: `asset:sha256-${string}`,
  mimeType: string,
  hashByte: string
) {
  const plaintextSize = 512;
  return {
    sourceId: 'protected.source',
    objectId,
    kind: 'asset' as const,
    path: mediaObjectPath(objectId),
    assetRef,
    mimeType,
    plaintextSize,
    ciphertextSize: streamedObjectCiphertextSize(plaintextSize),
    ciphertextSha256: hashByte.repeat(64),
    chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
    chunkCount: streamedObjectChunkCount(plaintextSize),
    noncePrefix: NONCE,
  };
}

function entry(
  scenarioId: string,
  objectId: string,
  requiredAssets: `asset:sha256-${string}`[],
  mediaBytes: number
) {
  return {
    ref: { sourceId: 'protected.source', scenarioId },
    title: 'Scenario one',
    tags: [],
    estimatedMinutes: 5,
    sceneModes: {
      kind: 'single' as const,
      totalScenes: 1,
      modes: [{ mode: 'video' as const, label: 'Video', count: 1 }],
      text: 'Video',
    },
    objectId,
    requiredAssets,
    mediaBytes,
  };
}

function validCatalog(): EncryptedMarketplaceCatalogV3 {
  const coverAsset = assetObject('cover-object', COVER_REF, 'image/png', '4');
  return {
    format: ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
    source: {
      id: 'protected.source',
      revision: 'r3',
      name: 'Protected source',
      trust: 'org',
    },
    entries: [
      {
        ...entry('scenario-one', 'scenario-object', [COVER_REF], coverAsset.plaintextSize),
        cover: { image: COVER_REF, focalPoint: { x: 0.25, y: 0.75 } },
      },
    ],
    objects: [scenarioObject('scenario-object', '3')],
    assets: [coverAsset],
  };
}

describe('encrypted marketplace catalog v3 covers', () => {
  it('accepts an exact cover projection backed by a listed passive-raster descriptor', () => {
    const catalog = validCatalog();
    expect(validateEncryptedMarketplaceCatalogV3(catalog)).toEqual(catalog);
    expect(parseEncryptedMarketplaceCatalogV3(JSON.stringify(catalog))).toEqual(catalog);
  });

  it('keeps v1 and v2 exact validators unchanged across the new version', () => {
    const v3 = validCatalog();
    expect(() => validateEncryptedMarketplaceCatalog(v3)).toThrow(/unsupported/i);
    expect(() =>
      validateEncryptedMarketplaceCatalogV2({
        ...v3,
        format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
      })
    ).toThrow(/unsupported field/i);
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...v3,
        format: ENCRYPTED_MARKETPLACE_CATALOG_V2_FORMAT,
      })
    ).toThrow(/Unsupported/);
  });

  it('rejects unknown cover fields and malformed focal points', () => {
    const catalog = validCatalog();
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            cover: { ...catalog.entries[0].cover, href: 'https://example.com/cover.png' },
          },
        ],
      })
    ).toThrow(/unsupported field/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            cover: { image: COVER_REF, focalPoint: { x: Number.NaN, y: 0.5 } },
          },
        ],
      })
    ).toThrow(/focal point x/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            cover: { image: COVER_REF, focalPoint: { x: 0.5 } },
          },
        ],
      })
    ).toThrow(/missing a required field/);
  });

  it('rejects a missing cover descriptor and unsafe raster MIME', () => {
    const catalog = validCatalog();
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            cover: { image: MEDIA_REF, focalPoint: { x: 0.5, y: 0.5 } },
          },
        ],
      })
    ).toThrow(/missing asset descriptor/);
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        assets: [{ ...catalog.assets[0], mimeType: 'video/mp4' }],
      })
    ).toThrow(/passive raster/);
  });

  it('rejects duplicate refs and a cover omitted from requiredAssets', () => {
    const catalog = validCatalog();
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            requiredAssets: [COVER_REF, COVER_REF],
            mediaBytes: catalog.assets[0].plaintextSize * 2,
          },
        ],
      })
    ).toThrow(/must be unique/);

    const videoAsset = assetObject('video-object', MEDIA_REF, 'video/mp4', '5');
    expect(() =>
      validateEncryptedMarketplaceCatalogV3({
        ...catalog,
        entries: [
          {
            ...catalog.entries[0],
            requiredAssets: [MEDIA_REF],
            mediaBytes: videoAsset.plaintextSize,
          },
          entry(
            'scenario-two',
            'scenario-object-two',
            [COVER_REF],
            catalog.assets[0].plaintextSize
          ),
        ],
        objects: [...catalog.objects, scenarioObject('scenario-object-two', '6')],
        assets: [catalog.assets[0], videoAsset],
      })
    ).toThrow(/included in requiredAssets/);
  });
});
