import {
  AES_GCM_TAG_BYTES,
  decodeBase64Url,
  streamedObjectChunkPlaintextLength,
} from './encryptedMarketplace';
import { mediaChunkPath, validateProtectedMediaMimeType } from './encryptedMarketplaceCatalogV2';
import { isEncryptedMarketplaceMediaCatalog } from './encryptedMarketplaceCatalogV3';
import {
  encryptedCampaignScenarioMedia,
  type EncryptedCampaignSession,
  type RestoreEncryptedCampaignOptions,
} from './encryptedMarketplaceConsumer';
import {
  createMarketplaceChunkDecryptor,
  decryptMarketplaceChunks,
} from './encryptedMarketplaceStream';
import { readBoundedBinaryResponse } from './http/readBoundedBinaryResponse';
import { parseAssetRef } from './assets/assetRef';
import {
  deleteAsset,
  getAsset,
  preflightAssetStorage,
  putAsset,
  requestPersistentAssetStorage,
} from './assets/assetStore';
import {
  createProtectedTransferStaging,
  type CreateProtectedTransferStagingOptions,
  type ProtectedTransferStaging,
} from './protectedTransferStore';

const MEDIA_FETCH_TIMEOUT_MS = 30_000;
const SNIFF_BYTES = 64;

export type EncryptedMarketplaceMediaTransferErrorCode =
  | 'storage-insufficient'
  | 'storage-unavailable'
  | 'object-url-invalid'
  | 'object-fetch-failed'
  | 'object-integrity-failed'
  | 'media-type-mismatch'
  | 'asset-commit-failed';

export class EncryptedMarketplaceMediaTransferError extends Error {
  constructor(
    readonly code: EncryptedMarketplaceMediaTransferErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'EncryptedMarketplaceMediaTransferError';
  }
}

export interface EncryptedMarketplaceMediaProgress {
  assetIndex: number;
  assetCount: number;
  assetRef: string;
  chunkIndex: number;
  chunkCount: number;
  receivedCiphertextBytes: number;
  totalCiphertextBytes: number;
}

export interface TransferEncryptedCampaignMediaOptions extends RestoreEncryptedCampaignOptions {
  requestPersistence?: boolean;
  onProgress?(progress: EncryptedMarketplaceMediaProgress): void;
  createStaging?(options: CreateProtectedTransferStagingOptions): Promise<ProtectedTransferStaging>;
}

export interface TransferEncryptedCampaignMediaResult {
  requiredAssets: number;
  transferredAssets: number;
  reusedAssets: number;
  mediaBytes: number;
  /** Content addresses created by this transfer, for caller-side transaction rollback. */
  createdAssetHashes: readonly string[];
  persistence?: boolean | null;
}

export interface VerifyEncryptedCampaignMediaAvailabilityResult {
  assets: number;
  authenticatedChunks: number;
  mediaBytes: number;
}

/**
 * Verify that every declared protected asset is reachable and that its first
 * and final chunks authenticate. This is a bounded hosted-package check, not a
 * claim that every media byte was downloaded again.
 */
export async function verifyEncryptedCampaignMediaAvailability(
  session: EncryptedCampaignSession,
  options: RestoreEncryptedCampaignOptions = {}
): Promise<VerifyEncryptedCampaignMediaAvailabilityResult> {
  if (!isEncryptedMarketplaceMediaCatalog(session.catalog)) {
    return { assets: 0, authenticatedChunks: 0, mediaBytes: 0 };
  }

  let authenticatedChunks = 0;
  let mediaBytes = 0;
  for (const asset of session.catalog.assets) {
    throwIfAborted(options.signal);
    const decryptor = await createMarketplaceChunkDecryptor({
      rootKey: session.rootKey,
      rootSalt: decodeBase64Url(session.prepared.bootstrap.rootSalt),
      identity: {
        sourceId: session.prepared.bootstrap.sourceId,
        objectId: asset.objectId,
        kind: 'asset',
      },
      noncePrefix: decodeBase64Url(asset.noncePrefix),
      plaintextSize: asset.plaintextSize,
    });
    const edgeChunks = new Set([0, asset.chunkCount - 1]);
    for (const chunkIndex of edgeChunks) {
      const expectedBytes =
        streamedObjectChunkPlaintextLength(asset.plaintextSize, chunkIndex) + AES_GCM_TAG_BYTES;
      const ciphertext = await fetchMediaChunk(
        session,
        mediaChunkPath(asset.objectId, chunkIndex),
        expectedBytes,
        options
      );
      try {
        const plaintext = await decryptor.decrypt(chunkIndex, ciphertext);
        plaintext.fill(0);
        authenticatedChunks += 1;
      } finally {
        ciphertext.fill(0);
      }
    }
    mediaBytes = safeAdd(mediaBytes, asset.plaintextSize);
  }

  return {
    assets: session.catalog.assets.length,
    authenticatedChunks,
    mediaBytes,
  };
}

/**
 * Authenticate, decrypt, sniff, and commit every media dependency for one
 * already-inspected Scenario. Newly committed assets are rolled back if any
 * later dependency fails; verified pre-existing assets are never removed.
 */
export async function transferEncryptedCampaignScenarioMedia(
  session: EncryptedCampaignSession,
  scenarioId: string,
  options: TransferEncryptedCampaignMediaOptions = {}
): Promise<TransferEncryptedCampaignMediaResult> {
  const declared = encryptedCampaignScenarioMedia(session, scenarioId);
  if (declared.assets.length === 0) {
    return {
      requiredAssets: 0,
      transferredAssets: 0,
      reusedAssets: 0,
      mediaBytes: 0,
      createdAssetHashes: [],
    };
  }

  const missing = [];
  let reusedAssets = 0;
  let missingBytes = 0;
  let largestMissingAsset = 0;
  for (const asset of declared.assets) {
    const parsed = parseAssetRef(asset.assetRef);
    if (!parsed) {
      throw transferError('object-integrity-failed', 'Protected asset reference is invalid.');
    }
    const existing = await getAsset(parsed.hash);
    if (existing) {
      reusedAssets += 1;
      continue;
    }
    missing.push({ asset, hash: parsed.hash });
    missingBytes = safeAdd(missingBytes, asset.plaintextSize);
    largestMissingAsset = Math.max(largestMissingAsset, asset.plaintextSize);
  }

  if (missing.length === 0) {
    return {
      requiredAssets: declared.assets.length,
      transferredAssets: 0,
      reusedAssets,
      mediaBytes: declared.mediaBytes,
      createdAssetHashes: [],
    };
  }

  const preflight = await preflightAssetStorage(safeAdd(missingBytes, largestMissingAsset));
  if (preflight.status === 'insufficient') {
    throw transferError(
      'storage-insufficient',
      'The browser does not have enough storage for this protected media.'
    );
  }
  const persistence = options.requestPersistence
    ? await requestPersistentAssetStorage()
    : undefined;
  const createStaging = options.createStaging ?? createProtectedTransferStaging;
  const createdHashes: string[] = [];
  let transferredAssets = 0;

  try {
    for (let assetIndex = 0; assetIndex < missing.length; assetIndex += 1) {
      throwIfAborted(options.signal);
      const { asset, hash } = missing[assetIndex];
      const mimeType = validateProtectedMediaMimeType(asset.mimeType);
      const staging = await createStaging({ plaintextSize: asset.plaintextSize });
      try {
        let receivedCiphertextBytes = 0;
        await decryptMarketplaceChunks({
          context: {
            rootKey: session.rootKey,
            rootSalt: decodeBase64Url(session.prepared.bootstrap.rootSalt),
            identity: {
              sourceId: session.prepared.bootstrap.sourceId,
              objectId: asset.objectId,
              kind: 'asset',
            },
            noncePrefix: decodeBase64Url(asset.noncePrefix),
            plaintextSize: asset.plaintextSize,
          },
          readChunk: async (chunkIndex, expectedCiphertextSize) => {
            const ciphertext = await fetchMediaChunk(
              session,
              mediaChunkPath(asset.objectId, chunkIndex),
              expectedCiphertextSize,
              options
            );
            receivedCiphertextBytes = safeAdd(receivedCiphertextBytes, ciphertext.byteLength);
            options.onProgress?.({
              assetIndex,
              assetCount: missing.length,
              assetRef: asset.assetRef,
              chunkIndex,
              chunkCount: asset.chunkCount,
              receivedCiphertextBytes,
              totalCiphertextBytes: asset.ciphertextSize,
            });
            return ciphertext;
          },
          sink: staging.sink,
          expectedPlaintextSha256: hash,
          expectedCiphertextSha256: asset.ciphertextSha256,
          signal: options.signal,
        });

        const blob = await staging.getBlob(mimeType);
        if (blob.size !== asset.plaintextSize) {
          throw transferError(
            'object-integrity-failed',
            'Protected media size does not match its catalog.'
          );
        }
        if (!(await protectedMediaMatchesMime(blob, mimeType))) {
          throw transferError(
            'media-type-mismatch',
            'Protected media bytes do not match their declared passive media type.'
          );
        }
        const committed = await putAsset(blob, {
          maxBytes: null,
          expectedHash: hash,
          allow: [mimeType],
        });
        if ('error' in committed) {
          const code =
            committed.code === 'quota-exceeded'
              ? 'storage-insufficient'
              : committed.code === 'unavailable'
                ? 'storage-unavailable'
                : 'asset-commit-failed';
          throw transferError(code, committed.error);
        }
        if (committed.stored === 'created') createdHashes.push(hash);
        transferredAssets += 1;
      } finally {
        await staging.remove();
      }
    }

    return {
      requiredAssets: declared.assets.length,
      transferredAssets,
      reusedAssets,
      mediaBytes: declared.mediaBytes,
      createdAssetHashes: [...createdHashes],
      ...(options.requestPersistence ? { persistence } : {}),
    };
  } catch (error) {
    for (const hash of createdHashes.reverse()) await deleteAsset(hash);
    throw error;
  }
}

/** Remove only assets that this completed transfer newly created. */
export async function rollbackTransferredEncryptedCampaignMedia(
  result: Pick<TransferEncryptedCampaignMediaResult, 'createdAssetHashes'>
): Promise<void> {
  for (const hash of [...result.createdAssetHashes].reverse()) await deleteAsset(hash);
}

async function fetchMediaChunk(
  session: EncryptedCampaignSession,
  path: string,
  expectedBytes: number,
  options: RestoreEncryptedCampaignOptions
): Promise<Uint8Array> {
  const url = resolveMediaUrl(session, path);
  const lease = await fetchMediaResponse(url, options.fetchFn, options.signal);
  try {
    if (!lease.response.ok || lease.response.type === 'opaqueredirect') {
      void lease.response.body?.cancel();
      throw transferError('object-fetch-failed', 'Protected media chunk was not available.');
    }
    assertResponseOrigin(lease.response, session.prepared.origin, url);
    return await readBoundedBinaryResponse(lease.response, {
      maxBytes: expectedBytes,
      expectedBytes,
    });
  } catch (error) {
    if (error instanceof EncryptedMarketplaceMediaTransferError) throw error;
    throw transferError('object-fetch-failed', 'Protected media chunk could not be read safely.');
  } finally {
    lease.release();
  }
}

function resolveMediaUrl(session: EncryptedCampaignSession, path: string): string {
  let resolved: URL;
  try {
    resolved = new URL(path, session.prepared.sourceUrl);
  } catch {
    throw transferError('object-url-invalid', 'Protected media path is invalid.');
  }
  if (
    (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') ||
    resolved.username ||
    resolved.password ||
    resolved.hash ||
    resolved.origin !== session.prepared.origin ||
    (resolved.protocol !== 'https:' && !isLoopbackHost(resolved.hostname))
  ) {
    throw transferError(
      'object-url-invalid',
      'Protected media path is outside the authenticated source origin.'
    );
  }
  return resolved.href;
}

interface MediaResponseLease {
  response: Response;
  release(): void;
}

async function fetchMediaResponse(
  url: string,
  fetchFn: typeof fetch = fetch,
  externalSignal?: AbortSignal
): Promise<MediaResponseLease> {
  const controller = new AbortController();
  const onAbort = (): void => controller.abort(externalSignal?.reason);
  if (externalSignal?.aborted) controller.abort(externalSignal.reason);
  else externalSignal?.addEventListener('abort', onAbort, { once: true });
  const timeout = setTimeout(() => controller.abort(), MEDIA_FETCH_TIMEOUT_MS);
  const release = (): void => {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onAbort);
  };
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { accept: 'application/octet-stream' },
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'manual',
      signal: controller.signal,
    });
    return { response, release };
  } catch {
    release();
    throw transferError('object-fetch-failed', 'Protected media chunk could not be fetched.');
  }
}

function assertResponseOrigin(response: Response, origin: string, requestedUrl: string): void {
  let finalUrl: URL;
  try {
    finalUrl = new URL(response.url || requestedUrl);
  } catch {
    throw transferError('object-url-invalid', 'Protected media response URL is invalid.');
  }
  if (finalUrl.origin !== origin) {
    void response.body?.cancel();
    throw transferError(
      'object-url-invalid',
      'Protected media redirect left the authenticated source origin.'
    );
  }
}

export async function protectedMediaMatchesMime(blob: Blob, mimeType: string): Promise<boolean> {
  const type = validateProtectedMediaMimeType(mimeType);
  const bytes = new Uint8Array(await blob.slice(0, SNIFF_BYTES).arrayBuffer());
  switch (type) {
    case 'image/png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'image/gif':
      return ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a';
    case 'image/webp':
      return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
    case 'image/avif':
      return (
        isIsoBmff(bytes) && isoBrands(bytes).some((brand) => brand === 'avif' || brand === 'avis')
      );
    case 'video/webm':
      return startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case 'video/ogg':
      return ascii(bytes, 0, 4) === 'OggS';
    case 'video/quicktime':
      return isIsoBmff(bytes) && isoBrands(bytes).includes('qt  ');
    case 'video/mp4':
      return isIsoBmff(bytes) && !isoBrands(bytes).includes('qt  ');
    default:
      return false;
  }
}

function isIsoBmff(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && ascii(bytes, 4, 4) === 'ftyp';
}

function isoBrands(bytes: Uint8Array): string[] {
  if (!isIsoBmff(bytes)) return [];
  const declaredSize = readUint32(bytes, 0);
  const end = Math.min(bytes.byteLength, declaredSize >= 16 ? declaredSize : bytes.byteLength);
  const brands = [ascii(bytes, 8, 4)];
  for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(bytes, offset, 4));
  return brands;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] * 0x1000000 +
    bytes[offset + 1] * 0x10000 +
    bytes[offset + 2] * 0x100 +
    bytes[offset + 3]
  );
}

function startsWith(bytes: Uint8Array, prefix: number[]): boolean {
  return prefix.every((value, index) => bytes[index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  if (offset + length > bytes.byteLength) return '';
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function safeAdd(left: number, right: number): number {
  const total = left + right;
  if (!Number.isSafeInteger(total)) {
    throw transferError('object-integrity-failed', 'Protected media byte total is too large.');
  }
  return total;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || host === '[::1]') {
    return true;
  }
  return /^127(?:\.\d{1,3}){3}$/.test(host);
}

function transferError(
  code: EncryptedMarketplaceMediaTransferErrorCode,
  message: string
): EncryptedMarketplaceMediaTransferError {
  return new EncryptedMarketplaceMediaTransferError(code, message);
}
