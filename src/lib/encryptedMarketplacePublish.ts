import type { Scenario } from '@/types/scenario';
import {
  AES_GCM_NONCE_BYTES,
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_FORMAT,
  ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES,
  ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES,
  encodeBase64Url,
  encryptMarketplaceObject,
  sha256BytesHex,
  validateEncryptedMarketplaceBootstrap,
  validateEncryptedMarketplaceObjectDescriptor,
  wrapCatalogRootKey,
  canonicalEncryptedMarketplaceBootstrapBytes,
  type EncryptedMarketplaceBootstrap,
  type EncryptedMarketplaceObject,
  type EncryptedMarketplaceObjectDescriptor,
} from './encryptedMarketplace';
import {
  ARGON2_SALT_BYTES,
  DEFAULT_ARGON2ID_PARAMETERS,
  deriveArgon2idHashWasm,
  type Argon2idDeriver,
  type Argon2idParameters,
} from './encryptedMarketplaceArgon2';
import { FEDERATION_MAX_ENTRY_CHARS, type PublishSourceMeta } from './federationPublish';
import {
  ENCRYPTED_MARKETPLACE_CLIENT_CATALOG_BYTES,
  ENCRYPTED_MARKETPLACE_CLIENT_OBJECT_BYTES,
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
export * from './encryptedMarketplaceCatalogLimits';
import { canonicalScenarioBytes, deriveFields, type Trust } from './marketplace';
import { signBytesWithIdentity, validatePublisherIdentity, type Identity } from './identity';
import {
  sanitizeSceneModeSummary,
  summarizeSceneModes,
  type SceneModeSummary,
} from './sceneModeSummary';
import { validateScenario } from './validateScenario';
import { prepareScenarioForEmission } from './storage';
import {
  mediaChunkPath,
  mediaObjectPath,
  scenarioObjectPath,
  validateProtectedMediaMimeType,
} from './encryptedMarketplaceCatalogV2';
import {
  ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
  isProtectedCatalogCoverMimeType,
  validateEncryptedMarketplaceCatalogV3,
  type EncryptedMarketplaceCatalogV3,
  type EncryptedMarketplaceCatalogV3AssetObject,
  type EncryptedMarketplaceCatalogV3Entry,
  type EncryptedMarketplaceCatalogV3ScenarioObject,
} from './encryptedMarketplaceCatalogV3';
import { encryptMarketplaceBlob } from './encryptedMarketplaceStream';
import { scenarioAssetDependencies, scenarioAssetHashes } from './assets/scenarioBundle';
import { isValidHash } from './assets/assetRef';
import { inspectCoverImage, normalizeCoverFocalPoint } from './assets/cover';
import { inspectPassiveRaster, validatePassiveRasterBlob } from './assets/passiveRaster';
import type { ProtectedPackageSink } from './protectedPackage';
import {
  SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES,
  parseOptionalSourceLifecyclePublication,
  signSourceLifecycleStatement,
  type SourceLifecycleStatement,
} from './sourceLifecycle';

export const ENCRYPTED_MARKETPLACE_CATALOG_FORMAT = 'encrypted-marketplace-catalog/1' as const;
export const ENCRYPTED_MARKETPLACE_MIN_PASSPHRASE_CHARS = 16;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const OPAQUE_ID_BYTES = 16;
const PASSWORD_SLOT_ID = 'password-primary';

export interface ProtectedPublishSourceMeta extends PublishSourceMeta {
  id: string;
  revision: string;
}

export interface SourceQualifiedEncryptedObjectDescriptor extends EncryptedMarketplaceObjectDescriptor {
  sourceId: string;
  kind: 'scenario';
}

export interface EncryptedMarketplaceCatalogEntry {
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
}

export interface EncryptedMarketplaceCatalog {
  format: typeof ENCRYPTED_MARKETPLACE_CATALOG_FORMAT;
  source: {
    id: string;
    revision: string;
    name: string;
    trust: Exclude<Trust, 'official'>;
    note?: string;
  };
  entries: EncryptedMarketplaceCatalogEntry[];
  objects: SourceQualifiedEncryptedObjectDescriptor[];
}

export interface ProtectedPublishedFile {
  path: string;
  content: string | Uint8Array;
}

export interface ProtectedPublishOptions {
  passphrase: string;
  identity?: Identity | null;
  keyId?: string;
  deriveArgon2id?: Argon2idDeriver;
  parameters?: Argon2idParameters;
  randomBytes?: (length: number) => Uint8Array;
}

export interface ProtectedPublishResult {
  files: ProtectedPublishedFile[];
  bootstrap: EncryptedMarketplaceBootstrap;
  catalog: EncryptedMarketplaceCatalog;
  publicKey?: string;
  signed: boolean;
  lifecycle?: SourceLifecycleStatement;
  mediaIncluded: false;
  warnings: string[];
}

export interface ProtectedMediaPublishOptions extends ProtectedPublishOptions {
  sink: ProtectedPackageSink;
  resolveAsset(hash: string): Promise<Blob | null>;
  decodeImageDimensions?: (
    url: string,
    blob: Blob
  ) => Promise<{ width: number; height: number } | null>;
  signal?: AbortSignal;
}

export interface ProtectedMediaPublishResult {
  bootstrap: EncryptedMarketplaceBootstrap;
  catalog: EncryptedMarketplaceCatalogV3;
  publicKey?: string;
  signed: boolean;
  lifecycle?: SourceLifecycleStatement;
  mediaIncluded: boolean;
  mediaBytes: number;
}

export class EncryptedMarketplaceCatalogValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncryptedMarketplaceCatalogValidationError';
  }
}

export function assertProtectedPublisherPassphrase(passphrase: string): string {
  if (typeof passphrase !== 'string') {
    throw new Error('Protected publisher passphrase must be a string');
  }
  const normalized = passphrase.normalize('NFC');
  if (Array.from(normalized).length < ENCRYPTED_MARKETPLACE_MIN_PASSPHRASE_CHARS) {
    throw new Error(
      `Protected publisher passphrases must be at least ${ENCRYPTED_MARKETPLACE_MIN_PASSPHRASE_CHARS} characters to reduce offline-guessing risk.`
    );
  }
  return passphrase;
}

async function prepareProtectedLifecycle(
  meta: ProtectedPublishSourceMeta,
  source: EncryptedMarketplaceCatalog['source'],
  identity: Identity | null,
  keyId?: string
): Promise<SourceLifecycleStatement | undefined> {
  const publication = parseOptionalSourceLifecyclePublication(
    meta.lifecycle,
    Object.prototype.hasOwnProperty.call(meta, 'lifecycle')
  );
  if (!publication.ok) {
    throw new Error(`Invalid source lifecycle publication: ${publication.reason}.`);
  }
  if (!publication.publication) return undefined;
  if (!identity) {
    throw new Error('A publisher signing identity is required for lifecycle publication.');
  }
  return signSourceLifecycleStatement({
    sourceId: source.id,
    revision: source.revision,
    publication: publication.publication,
    identity,
    keyId,
  });
}

function serializeLifecycleSidecar(lifecycle: SourceLifecycleStatement): string {
  const text = JSON.stringify(lifecycle, null, 2);
  if (textEncoder.encode(text).byteLength > SOURCE_LIFECYCLE_SIDECAR_MAX_BYTES) {
    throw new Error('Protected lifecycle sidecar exceeds the 16 KiB byte limit.');
  }
  return text;
}

export async function publishProtectedSource(
  scenarios: Scenario[],
  meta: ProtectedPublishSourceMeta,
  baseUrl: string,
  options: ProtectedPublishOptions
): Promise<ProtectedPublishResult> {
  if (!Array.isArray(scenarios)) throw new Error('scenarios must be an array');
  if (scenarios.length < 1) throw new Error('At least one scenario is required');
  if (scenarios.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES) {
    throw new Error(
      `Protected sources support at most ${ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES} scenarios.`
    );
  }

  if (!options || typeof options !== 'object') {
    throw new Error('Protected publisher options are required');
  }
  const source = validatePublisherSourceMeta(meta);
  const base = normalizeProtectedPublisherBaseUrl(baseUrl);
  const identity = options.identity ?? null;
  const keyId =
    options.keyId === undefined ? undefined : requireSafeString(options.keyId, 'keyId', 256);
  if (keyId && !identity) throw new Error('keyId requires a federation signing identity');
  if (identity) await validatePublisherIdentity(identity);
  const lifecycle = await prepareProtectedLifecycle(meta, source, identity, keyId);
  const passphrase = assertProtectedPublisherPassphrase(options.passphrase);
  const deriveArgon2id = options.deriveArgon2id ?? deriveArgon2idHashWasm;
  const parameters = { ...(options.parameters ?? DEFAULT_ARGON2ID_PARAMETERS) };
  const randomBytes = options.randomBytes ?? secureRandomBytes;

  const canonicalScenarios = scenarios.map(prepareScenarioForEmission);
  validateSelectedScenarios(canonicalScenarios);

  const rootKey = requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES);
  const rootSalt = requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES);
  const usedObjectIds = new Set<string>();
  const files: ProtectedPublishedFile[] = [];
  const entries: EncryptedMarketplaceCatalogEntry[] = [];
  const objects: SourceQualifiedEncryptedObjectDescriptor[] = [];

  try {
    const slot = await wrapCatalogRootKey(
      {
        sourceId: source.id,
        slotId: PASSWORD_SLOT_ID,
        passphrase,
        rootKey,
        parameters,
        salt: requireRandomBytes(randomBytes, ARGON2_SALT_BYTES),
        nonce: requireRandomBytes(randomBytes, AES_GCM_NONCE_BYTES),
      },
      deriveArgon2id
    );

    for (const scenario of canonicalScenarios) {
      const objectId = nextOpaqueObjectId(randomBytes, usedObjectIds);
      const plaintextText = canonicalScenarioBytes(scenario);
      if (plaintextText.length > FEDERATION_MAX_ENTRY_CHARS) {
        throw new Error(
          `Scenario ${JSON.stringify(scenario.id)} exceeds the protected client character limit.`
        );
      }
      const plaintext = textEncoder.encode(plaintextText);
      if (
        plaintext.byteLength > ENCRYPTED_MARKETPLACE_CLIENT_OBJECT_BYTES ||
        plaintext.byteLength > ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES
      ) {
        throw new Error(
          `Scenario ${JSON.stringify(scenario.id)} exceeds the protected client byte limit.`
        );
      }

      const encrypted = await encryptMarketplaceObject({
        plaintext,
        rootKey,
        rootSalt,
        identity: { sourceId: source.id, objectId, kind: 'scenario' },
        noncePrefix: requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES),
      });
      const descriptor = await sourceQualifiedScenarioDescriptor(
        source.id,
        objectId,
        descriptorUrl(base, objectId),
        encrypted
      );
      const summary = sanitizeSceneModeSummary(summarizeSceneModes(scenario));
      if (!summary)
        throw new Error(`Scenario ${JSON.stringify(scenario.id)} has an invalid mode summary.`);

      entries.push({
        ref: { sourceId: source.id, scenarioId: scenario.id },
        title: scenario.meta.title,
        ...(scenario.meta.description ? { description: scenario.meta.description } : {}),
        tags: [...(scenario.meta.tags ?? [])],
        ...(scenario.meta.author ? { author: scenario.meta.author } : {}),
        estimatedMinutes: deriveFields(scenario).estimatedMinutes,
        sceneModes: summary,
        objectId,
      });
      objects.push(descriptor);
      files.push({ path: objectPath(objectId), content: encrypted.ciphertext });
    }

    if (objects.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS) {
      throw new Error(
        `Protected sources support at most ${ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS} objects.`
      );
    }

    const catalog = validateEncryptedMarketplaceCatalog({
      format: ENCRYPTED_MARKETPLACE_CATALOG_FORMAT,
      source,
      entries,
      objects,
    });
    const catalogPlaintext = textEncoder.encode(JSON.stringify(catalog));
    if (catalogPlaintext.byteLength > ENCRYPTED_MARKETPLACE_CLIENT_CATALOG_BYTES) {
      throw new Error('Protected marketplace catalog exceeds the client byte limit.');
    }

    const catalogObjectId = nextOpaqueObjectId(randomBytes, usedObjectIds);
    const encryptedCatalog = await encryptMarketplaceObject({
      plaintext: catalogPlaintext,
      rootKey,
      rootSalt,
      identity: { sourceId: source.id, objectId: catalogObjectId, kind: 'catalog' },
      noncePrefix: requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES),
    });
    const catalogDescriptor = await objectDescriptor(
      catalogObjectId,
      'catalog',
      descriptorUrl(base, catalogObjectId),
      encryptedCatalog
    );

    let bootstrap: EncryptedMarketplaceBootstrap = validateEncryptedMarketplaceBootstrap({
      format: ENCRYPTED_MARKETPLACE_FORMAT,
      sourceId: source.id,
      revision: source.revision,
      rootSalt: encodeBase64Url(rootSalt),
      keySlots: [slot],
      catalog: catalogDescriptor,
    });
    if (identity) {
      const value = await signBytesWithIdentity(
        canonicalEncryptedMarketplaceBootstrapBytes(bootstrap),
        identity
      );
      bootstrap = validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        signature: {
          algorithm: 'Ed25519',
          value,
          ...(keyId ? { keyId } : {}),
        },
      });
    }

    const indexText = JSON.stringify(bootstrap, null, 2);
    if (textEncoder.encode(indexText).byteLength > ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES) {
      throw new Error('Protected marketplace bootstrap exceeds the client byte limit.');
    }

    files.unshift({ path: objectPath(catalogObjectId), content: encryptedCatalog.ciphertext });
    if (lifecycle) {
      const lifecycleText = serializeLifecycleSidecar(lifecycle);
      files.push({ path: 'lifecycle.json', content: lifecycleText });
      files.push({ path: 'index.json', content: indexText });
    } else {
      files.unshift({ path: 'index.json', content: indexText });
    }

    return {
      files,
      bootstrap,
      catalog,
      ...(identity ? { publicKey: identity.publicKey } : {}),
      signed: !!identity,
      ...(lifecycle ? { lifecycle } : {}),
      mediaIncluded: false,
      warnings: [
        'Media sidecars are not included in protected publisher v1; scenario media references remain unchanged.',
      ],
    };
  } finally {
    rootKey.fill(0);
  }
}

/**
 * Publish catalog v3 directly into a transactional static-package sink. Media
 * is deduplicated by its existing content address and written as independently
 * authenticated source-relative chunk files; index.json is always written last.
 */
export async function publishProtectedSourceWithMedia(
  scenarios: Scenario[],
  meta: ProtectedPublishSourceMeta,
  options: ProtectedMediaPublishOptions
): Promise<ProtectedMediaPublishResult> {
  if (!Array.isArray(scenarios)) throw new Error('scenarios must be an array');
  if (scenarios.length < 1) throw new Error('At least one scenario is required');
  if (scenarios.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES) {
    throw new Error(
      `Protected sources support at most ${ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES} scenarios.`
    );
  }
  if (!options || typeof options !== 'object') {
    throw new Error('Protected publisher options are required');
  }
  if (
    !options.sink ||
    typeof options.sink.writeFile !== 'function' ||
    typeof options.sink.close !== 'function' ||
    typeof options.sink.abort !== 'function'
  ) {
    throw new Error('A transactional protected package sink is required');
  }
  if (typeof options.resolveAsset !== 'function') {
    throw new Error('A protected asset resolver is required');
  }

  const source = validatePublisherSourceMeta(meta);
  const identity = options.identity ?? null;
  const keyId =
    options.keyId === undefined ? undefined : requireSafeString(options.keyId, 'keyId', 256);
  if (keyId && !identity) throw new Error('keyId requires a federation signing identity');
  if (identity) await validatePublisherIdentity(identity);
  const lifecycle = await prepareProtectedLifecycle(meta, source, identity, keyId);
  const passphrase = assertProtectedPublisherPassphrase(options.passphrase);
  const deriveArgon2id = options.deriveArgon2id ?? deriveArgon2idHashWasm;
  const parameters = { ...(options.parameters ?? DEFAULT_ARGON2ID_PARAMETERS) };
  const randomBytes = options.randomBytes ?? secureRandomBytes;
  const canonicalScenarios = scenarios.map(prepareScenarioForEmission);
  validateSelectedScenarios(canonicalScenarios);

  const assetBlobs = new Map<string, Blob>();
  try {
    for (const scenario of canonicalScenarios) {
      for (const dependency of scenarioAssetDependencies(scenario)) {
        let blob = assetBlobs.get(dependency.hash);
        if (!blob) {
          throwIfAborted(options.signal);
          const resolved = await options.resolveAsset(dependency.hash);
          if (!resolved) {
            throw new Error(
              `Missing protected asset ${dependency.hash} referenced by Scenario ${JSON.stringify(
                scenario.meta.title
              )}, Scene ${JSON.stringify(dependency.nodeId)} (${dependency.field}).`
            );
          }
          blob = resolved;
          validateProtectedMediaMimeType(blob.type);
          assetBlobs.set(dependency.hash, blob);
        }
        if (dependency.field === 'meta.cover.image') {
          if (!isProtectedCatalogCoverMimeType(blob.type)) {
            throw new Error('Protected Scenario covers must be PNG, JPEG, WebP, or AVIF.');
          }
          const coverInspection = await inspectCoverImage(blob);
          if (!coverInspection.ok) {
            throw new Error(`Protected Scenario cover is invalid: ${coverInspection.error}`);
          }
        } else if (dependency.field === 'image.src') {
          const imageInspection = await inspectPassiveRaster(blob);
          if (!imageInspection.ok) {
            throw new Error(`Protected Image Scene raster is invalid: ${imageInspection.error}`);
          }
          const decoded = await validatePassiveRasterBlob(blob, {
            ...(options.decodeImageDimensions
              ? { decodeDimensions: options.decodeImageDimensions }
              : {}),
          });
          if (!decoded) {
            throw new Error(
              'Protected Image Scene raster could not be decoded within the supported dimension limits.'
            );
          }
        }
      }
    }
  } catch (error) {
    await abortPackageSink(options.sink, error);
    throw error;
  }

  const rootKey = requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES);
  const rootSalt = requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES);
  const usedObjectIds = new Set<string>();
  const entries: EncryptedMarketplaceCatalogV3Entry[] = [];
  const objects: EncryptedMarketplaceCatalogV3ScenarioObject[] = [];
  const assets: EncryptedMarketplaceCatalogV3AssetObject[] = [];
  const assetByHash = new Map<string, EncryptedMarketplaceCatalogV3AssetObject>();
  let mediaBytes = 0;

  try {
    const slot = await wrapCatalogRootKey(
      {
        sourceId: source.id,
        slotId: PASSWORD_SLOT_ID,
        passphrase,
        rootKey,
        parameters,
        salt: requireRandomBytes(randomBytes, ARGON2_SALT_BYTES),
        nonce: requireRandomBytes(randomBytes, AES_GCM_NONCE_BYTES),
      },
      deriveArgon2id
    );

    for (const [hash, blob] of assetBlobs) {
      throwIfAborted(options.signal);
      if (!isValidHash(hash)) throw new Error('Protected asset hash is invalid.');
      const objectId = nextOpaqueObjectId(randomBytes, usedObjectIds);
      const noncePrefix = requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES);
      const digest = await encryptMarketplaceBlob({
        blob,
        context: {
          rootKey,
          rootSalt,
          identity: { sourceId: source.id, objectId, kind: 'asset' },
          noncePrefix,
          plaintextSize: blob.size,
        },
        sink: {
          write: (chunkIndex, bytes) =>
            options.sink.writeFile(mediaChunkPath(objectId, chunkIndex), bytes),
          close: async () => undefined,
        },
        signal: options.signal,
      });
      if (digest.plaintextSha256 !== hash) {
        throw new Error(`Protected asset ${hash} does not match its content address.`);
      }
      const descriptor: EncryptedMarketplaceCatalogV3AssetObject = {
        sourceId: source.id,
        objectId,
        kind: 'asset',
        path: mediaObjectPath(objectId),
        assetRef: `asset:sha256-${hash}`,
        mimeType: blob.type,
        plaintextSize: blob.size,
        ciphertextSize: digest.ciphertextSize,
        ciphertextSha256: digest.ciphertextSha256,
        chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
        chunkCount: digest.chunkCount,
        noncePrefix: encodeBase64Url(noncePrefix),
      };
      assets.push(descriptor);
      assetByHash.set(hash, descriptor);
      mediaBytes = addSafeBytes(mediaBytes, blob.size);
    }

    for (const scenario of canonicalScenarios) {
      throwIfAborted(options.signal);
      const objectId = nextOpaqueObjectId(randomBytes, usedObjectIds);
      const plaintextText = canonicalScenarioBytes(scenario);
      if (plaintextText.length > FEDERATION_MAX_ENTRY_CHARS) {
        throw new Error(
          `Scenario ${JSON.stringify(scenario.id)} exceeds the protected client character limit.`
        );
      }
      const plaintext = textEncoder.encode(plaintextText);
      if (
        plaintext.byteLength > ENCRYPTED_MARKETPLACE_CLIENT_OBJECT_BYTES ||
        plaintext.byteLength > ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES
      ) {
        throw new Error(
          `Scenario ${JSON.stringify(scenario.id)} exceeds the protected client byte limit.`
        );
      }
      const encrypted = await encryptMarketplaceObject({
        plaintext,
        rootKey,
        rootSalt,
        identity: { sourceId: source.id, objectId, kind: 'scenario' },
        noncePrefix: requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES),
      });
      const path = scenarioObjectPath(objectId);
      await options.sink.writeFile(path, encrypted.ciphertext);
      objects.push({
        sourceId: source.id,
        objectId,
        kind: 'scenario',
        path,
        plaintextSize: encrypted.plaintextSize,
        ciphertextSize: encrypted.ciphertext.byteLength,
        ciphertextSha256: await sha256BytesHex(encrypted.ciphertext),
        chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
        chunkCount: encrypted.chunkCount,
        noncePrefix: encodeBase64Url(encrypted.noncePrefix),
      });

      const summary = sanitizeSceneModeSummary(summarizeSceneModes(scenario));
      if (!summary) {
        throw new Error(`Scenario ${JSON.stringify(scenario.id)} has an invalid mode summary.`);
      }
      const assetHashes = scenarioAssetHashes(scenario);
      const requiredAssets = assetHashes.map((hash) => `asset:sha256-${hash}`);
      const scenarioMediaBytes = assetHashes.reduce((total, hash) => {
        const asset = assetByHash.get(hash);
        if (!asset) throw new Error(`Scenario ${JSON.stringify(scenario.id)} has a missing asset.`);
        return addSafeBytes(total, asset.plaintextSize);
      }, 0);
      entries.push({
        ref: { sourceId: source.id, scenarioId: scenario.id },
        title: scenario.meta.title,
        ...(scenario.meta.description ? { description: scenario.meta.description } : {}),
        tags: [...(scenario.meta.tags ?? [])],
        ...(scenario.meta.author ? { author: scenario.meta.author } : {}),
        estimatedMinutes: deriveFields(scenario).estimatedMinutes,
        sceneModes: summary,
        objectId,
        requiredAssets,
        mediaBytes: scenarioMediaBytes,
        ...(scenario.meta.cover
          ? {
              cover: {
                image: scenario.meta.cover.image,
                focalPoint: normalizeCoverFocalPoint(scenario.meta.cover.focalPoint),
              },
            }
          : {}),
      });
    }

    const catalog = validateEncryptedMarketplaceCatalogV3({
      format: ENCRYPTED_MARKETPLACE_CATALOG_V3_FORMAT,
      source,
      entries,
      objects,
      assets,
    });
    const catalogPlaintext = textEncoder.encode(JSON.stringify(catalog));
    if (catalogPlaintext.byteLength > ENCRYPTED_MARKETPLACE_CLIENT_CATALOG_BYTES) {
      throw new Error('Protected marketplace catalog exceeds the client byte limit.');
    }
    const catalogObjectId = nextOpaqueObjectId(randomBytes, usedObjectIds);
    const encryptedCatalog = await encryptMarketplaceObject({
      plaintext: catalogPlaintext,
      rootKey,
      rootSalt,
      identity: { sourceId: source.id, objectId: catalogObjectId, kind: 'catalog' },
      noncePrefix: requireRandomBytes(randomBytes, ENCRYPTED_MARKETPLACE_NONCE_PREFIX_BYTES),
    });
    const catalogPath = scenarioObjectPath(catalogObjectId);
    await options.sink.writeFile(catalogPath, encryptedCatalog.ciphertext);
    const catalogDescriptor = await objectDescriptor(
      catalogObjectId,
      'catalog',
      catalogPath,
      encryptedCatalog
    );

    let bootstrap: EncryptedMarketplaceBootstrap = validateEncryptedMarketplaceBootstrap({
      format: ENCRYPTED_MARKETPLACE_FORMAT,
      sourceId: source.id,
      revision: source.revision,
      rootSalt: encodeBase64Url(rootSalt),
      keySlots: [slot],
      catalog: catalogDescriptor,
    });
    if (identity) {
      const value = await signBytesWithIdentity(
        canonicalEncryptedMarketplaceBootstrapBytes(bootstrap),
        identity
      );
      bootstrap = validateEncryptedMarketplaceBootstrap({
        ...bootstrap,
        signature: {
          algorithm: 'Ed25519',
          value,
          ...(keyId ? { keyId } : {}),
        },
      });
    }
    const indexBytes = textEncoder.encode(JSON.stringify(bootstrap, null, 2));
    if (indexBytes.byteLength > ENCRYPTED_MARKETPLACE_MAX_BOOTSTRAP_BYTES) {
      throw new Error('Protected marketplace bootstrap exceeds the client byte limit.');
    }
    throwIfAborted(options.signal);
    if (lifecycle) {
      await options.sink.writeFile(
        'lifecycle.json',
        textEncoder.encode(serializeLifecycleSidecar(lifecycle))
      );
    }
    await options.sink.writeFile('index.json', indexBytes);
    await options.sink.close();

    return {
      bootstrap,
      catalog,
      ...(identity ? { publicKey: identity.publicKey } : {}),
      signed: !!identity,
      ...(lifecycle ? { lifecycle } : {}),
      mediaIncluded: assets.length > 0,
      mediaBytes,
    };
  } catch (error) {
    await abortPackageSink(options.sink, error);
    throw error;
  } finally {
    rootKey.fill(0);
  }
}

export function parseEncryptedMarketplaceCatalog(
  input: string | Uint8Array
): EncryptedMarketplaceCatalog {
  let bytes: Uint8Array;
  if (typeof input === 'string') {
    bytes = textEncoder.encode(input);
  } else if (isUint8Array(input)) {
    bytes = input;
  } else {
    throw catalogError('Encrypted marketplace catalog must be UTF-8 bytes or text.');
  }
  if (bytes.byteLength > ENCRYPTED_MARKETPLACE_CLIENT_CATALOG_BYTES) {
    throw catalogError('Encrypted marketplace catalog exceeds the byte limit.');
  }

  let text: string;
  try {
    text = typeof input === 'string' ? input : textDecoder.decode(bytes);
  } catch {
    throw catalogError('Encrypted marketplace catalog is not valid UTF-8.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw catalogError('Encrypted marketplace catalog is not valid JSON.');
  }
  return validateEncryptedMarketplaceCatalog(parsed);
}

export function validateEncryptedMarketplaceCatalog(value: unknown): EncryptedMarketplaceCatalog {
  const catalog = requireExactRecord(value, 'catalog', ['format', 'source', 'entries', 'objects']);
  if (catalog.format !== ENCRYPTED_MARKETPLACE_CATALOG_FORMAT) {
    throw catalogError('Unsupported encrypted marketplace catalog format.');
  }

  const rawSource = requireExactRecord(
    catalog.source,
    'catalog source',
    ['id', 'revision', 'name', 'trust', 'note'],
    ['note']
  );
  const source = {
    id: requireSafePathSegment(rawSource.id, 'source id', 256),
    revision: requireSafeString(rawSource.revision, 'source revision', 256),
    name: requireSafeString(
      rawSource.name,
      'source name',
      ENCRYPTED_MARKETPLACE_MAX_SOURCE_NAME_CHARS
    ),
    trust: requirePublishedTrust(rawSource.trust),
    ...(rawSource.note === undefined
      ? {}
      : {
          note: requireSafeString(
            rawSource.note,
            'source note',
            ENCRYPTED_MARKETPLACE_MAX_SOURCE_NOTE_CHARS,
            true
          ),
        }),
  };

  if (
    !Array.isArray(catalog.entries) ||
    catalog.entries.length < 1 ||
    catalog.entries.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_ENTRIES
  ) {
    throw catalogError('Catalog entry count is outside the supported range.');
  }
  if (
    !Array.isArray(catalog.objects) ||
    catalog.objects.length < 1 ||
    catalog.objects.length > ENCRYPTED_MARKETPLACE_MAX_CATALOG_OBJECTS
  ) {
    throw catalogError('Catalog object count is outside the supported range.');
  }

  const objects = catalog.objects.map((item) => validateCatalogScenarioObject(item, source.id));
  const objectById = new Map<string, SourceQualifiedEncryptedObjectDescriptor>();
  for (const object of objects) {
    if (objectById.has(object.objectId)) throw catalogError('Catalog object IDs must be unique.');
    objectById.set(object.objectId, object);
  }

  const scenarioIds = new Set<string>();
  const referencedObjects = new Set<string>();
  const entries = catalog.entries.map((item) => {
    const entry = validateCatalogEntry(item, source.id);
    if (scenarioIds.has(entry.ref.scenarioId))
      throw catalogError('Catalog scenario IDs must be unique.');
    scenarioIds.add(entry.ref.scenarioId);
    if (!objectById.has(entry.objectId))
      throw catalogError('Catalog entry references a missing object.');
    if (referencedObjects.has(entry.objectId))
      throw catalogError('Catalog objects must map to one entry.');
    referencedObjects.add(entry.objectId);
    return entry;
  });
  if (referencedObjects.size !== objects.length) {
    throw catalogError('Catalog contains unreferenced scenario objects.');
  }

  return {
    format: ENCRYPTED_MARKETPLACE_CATALOG_FORMAT,
    source,
    entries,
    objects,
  };
}

function validatePublisherSourceMeta(
  meta: ProtectedPublishSourceMeta
): EncryptedMarketplaceCatalog['source'] {
  if (!meta || typeof meta !== 'object') throw new Error('Protected source metadata is required');
  return {
    id: requireSafePathSegment(meta.id, 'source id', 256),
    revision: requireSafeString(meta.revision, 'source revision', 256),
    name: requireSafeString(meta.name, 'source name', ENCRYPTED_MARKETPLACE_MAX_SOURCE_NAME_CHARS),
    trust: requirePublishedTrust(meta.trust ?? 'community'),
    ...(meta.note === undefined
      ? {}
      : {
          note: requireSafeString(
            meta.note,
            'source note',
            ENCRYPTED_MARKETPLACE_MAX_SOURCE_NOTE_CHARS,
            true
          ),
        }),
  };
}

function validateSelectedScenarios(scenarios: Scenario[]): void {
  const ids = new Set<string>();
  for (const scenario of scenarios) {
    const valid = validateScenario(scenario);
    if (!valid.ok) {
      throw new Error(`Scenario validation failed: ${valid.errors[0] ?? 'invalid scenario'}`);
    }
    if (!scenario?.meta || typeof scenario.meta !== 'object') {
      throw new Error('Scenario metadata is required');
    }
    const id = requireSafePathSegment(scenario.id, 'scenario id', 256);
    if (ids.has(id)) throw new Error(`Duplicate scenario id: ${JSON.stringify(id)}`);
    ids.add(id);
    requireSafeString(scenario.meta.title, 'scenario title', ENCRYPTED_MARKETPLACE_MAX_TITLE_CHARS);
    if (scenario.meta.description !== undefined) {
      requireSafeString(
        scenario.meta.description,
        'scenario description',
        ENCRYPTED_MARKETPLACE_MAX_DESCRIPTION_CHARS,
        true
      );
    }
    if (scenario.meta.author !== undefined) {
      requireSafeString(
        scenario.meta.author,
        'scenario author',
        ENCRYPTED_MARKETPLACE_MAX_AUTHOR_CHARS,
        true
      );
    }
    validateTags(scenario.meta.tags ?? []);
  }
}

function validateCatalogEntry(value: unknown, sourceId: string): EncryptedMarketplaceCatalogEntry {
  const entry = requireExactRecord(
    value,
    'catalog entry',
    ['ref', 'title', 'description', 'tags', 'author', 'estimatedMinutes', 'sceneModes', 'objectId'],
    ['description', 'author']
  );
  const ref = requireExactRecord(entry.ref, 'catalog entry ref', ['sourceId', 'scenarioId']);
  const refSourceId = requireSafePathSegment(ref.sourceId, 'entry source id', 256);
  if (refSourceId !== sourceId)
    throw catalogError('Catalog entry source id does not match its source.');
  const scenarioId = requireSafePathSegment(ref.scenarioId, 'scenario id', 256);
  const tags = validateTags(entry.tags);
  if (
    !Number.isSafeInteger(entry.estimatedMinutes) ||
    (entry.estimatedMinutes as number) < 0 ||
    (entry.estimatedMinutes as number) > 100_000
  ) {
    throw catalogError('Catalog estimated minutes is outside the supported range.');
  }
  const sanitizedSummary = validateCatalogSceneModeSummary(entry.sceneModes);

  return {
    ref: { sourceId, scenarioId },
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
    tags,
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
    estimatedMinutes: entry.estimatedMinutes as number,
    sceneModes: sanitizedSummary,
    objectId: requireSafePathSegment(entry.objectId, 'entry object id', 256),
  };
}

function validateCatalogSceneModeSummary(value: unknown): SceneModeSummary {
  const summary = requireExactRecord(value, 'Catalog Scene Mode summary', [
    'kind',
    'totalScenes',
    'modes',
    'text',
  ]);
  if (!Array.isArray(summary.modes)) {
    throw catalogError('Catalog Scene Mode summary is invalid.');
  }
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

function validateCatalogScenarioObject(
  value: unknown,
  sourceId: string
): SourceQualifiedEncryptedObjectDescriptor {
  const raw = requireExactRecord(value, 'catalog object', [
    'sourceId',
    'objectId',
    'kind',
    'url',
    'plaintextSize',
    'ciphertextSize',
    'ciphertextSha256',
    'chunkSize',
    'chunkCount',
    'noncePrefix',
  ]);
  const descriptorSourceId = requireSafePathSegment(raw.sourceId, 'object source id', 256);
  if (descriptorSourceId !== sourceId)
    throw catalogError('Catalog object source id does not match its source.');
  const descriptor = validateEncryptedMarketplaceObjectDescriptor(raw, 'scenario');
  const objectId = requireSafePathSegment(descriptor.objectId, 'object id', 256);
  if (descriptor.plaintextSize > ENCRYPTED_MARKETPLACE_CLIENT_OBJECT_BYTES) {
    throw catalogError('Catalog scenario object exceeds the client byte limit.');
  }
  return { sourceId, ...descriptor, objectId, kind: 'scenario' };
}

async function sourceQualifiedScenarioDescriptor(
  sourceId: string,
  objectId: string,
  url: string,
  encrypted: EncryptedMarketplaceObject
): Promise<SourceQualifiedEncryptedObjectDescriptor> {
  const descriptor = await objectDescriptor(objectId, 'scenario', url, encrypted);
  return { sourceId, ...descriptor, kind: 'scenario' };
}

async function objectDescriptor(
  objectId: string,
  kind: 'catalog' | 'scenario',
  url: string,
  encrypted: EncryptedMarketplaceObject
): Promise<EncryptedMarketplaceObjectDescriptor> {
  return validateEncryptedMarketplaceObjectDescriptor(
    {
      objectId,
      kind,
      url,
      plaintextSize: encrypted.plaintextSize,
      ciphertextSize: encrypted.ciphertext.byteLength,
      ciphertextSha256: await sha256BytesHex(encrypted.ciphertext),
      chunkSize: ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
      chunkCount: encrypted.chunkCount,
      noncePrefix: encodeBase64Url(encrypted.noncePrefix),
    },
    kind
  );
}

function nextOpaqueObjectId(
  randomBytes: (length: number) => Uint8Array,
  used: Set<string>
): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const objectId = encodeBase64Url(requireRandomBytes(randomBytes, OPAQUE_ID_BYTES));
    if (!used.has(objectId)) {
      used.add(objectId);
      return objectId;
    }
  }
  throw new Error('Secure randomness produced repeated object identifiers.');
}

function objectPath(objectId: string): string {
  return `objects/${objectId}.cynenc`;
}

function descriptorUrl(baseUrl: string, objectId: string): string {
  return new URL(objectPath(objectId), `${baseUrl}/`).toString();
}

function normalizeProtectedPublisherBaseUrl(raw: string): string {
  if (typeof raw !== 'string') throw new Error('baseUrl must be an absolute http(s) URL');
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error('baseUrl must be an absolute http(s) URL');
  }
  if (
    (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('baseUrl must be a credential-free http(s) URL without query or fragment');
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed.toString().replace(/\/$/, '');
}

function requirePublishedTrust(value: unknown): Exclude<Trust, 'official'> {
  if (value !== 'community' && value !== 'org') {
    throw catalogError('Published source trust must be community or org.');
  }
  return value;
}

function validateTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > ENCRYPTED_MARKETPLACE_MAX_TAGS) {
    throw catalogError('Scenario tags are outside the supported range.');
  }
  return value.map((tag) =>
    requireSafeString(tag, 'scenario tag', ENCRYPTED_MARKETPLACE_MAX_TAG_CHARS)
  );
}

function requireSafePathSegment(value: unknown, label: string, maximumLength: number): string {
  const result = requireSafeString(value, label, maximumLength);
  if (
    result === '.' ||
    result === '..' ||
    result.includes('/') ||
    result.includes('\\') ||
    /^[a-zA-Z]:/.test(result)
  ) {
    throw catalogError(`${label} must be a safe single identifier segment.`);
  }
  return result;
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

function requireRandomBytes(
  randomBytes: (length: number) => Uint8Array,
  length: number
): Uint8Array {
  const value = randomBytes(length);
  if (!isUint8Array(value) || value.byteLength !== length) {
    throw new Error(`Random byte provider must return exactly ${length} bytes.`);
  }
  return new Uint8Array(value);
}

function secureRandomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length));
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

function addSafeBytes(left: number, right: number): number {
  const total = left + right;
  if (!Number.isSafeInteger(total)) throw new Error('Protected media byte total is too large.');
  return total;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}

async function abortPackageSink(sink: ProtectedPackageSink, reason: unknown): Promise<void> {
  try {
    await sink.abort(reason);
  } catch {
    // Preserve the publication error that required package cleanup.
  }
}

function catalogError(message: string): EncryptedMarketplaceCatalogValidationError {
  return new EncryptedMarketplaceCatalogValidationError(message);
}
