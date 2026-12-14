import {
  AES_GCM_TAG_BYTES,
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  EncryptedMarketplaceAuthenticationError,
  decryptMarketplaceChunk,
  deriveMarketplaceObjectKey,
  encryptMarketplaceChunk,
  streamedObjectChunkCount,
  streamedObjectChunkPlaintextLength,
  type MarketplaceObjectIdentity,
  type MarketplaceRootKey,
} from './encryptedMarketplace';
import { createIncrementalSha256 } from './crypto/incrementalSha256';

export interface MarketplaceStreamObjectContext {
  rootKey: MarketplaceRootKey;
  rootSalt: Uint8Array;
  identity: MarketplaceObjectIdentity;
  noncePrefix: Uint8Array;
  plaintextSize: number;
}

export interface MarketplaceChunkEncryptor {
  readonly chunkCount: number;
  encrypt(chunkIndex: number, plaintext: Uint8Array): Promise<Uint8Array>;
}

export interface MarketplaceChunkDecryptor {
  readonly chunkCount: number;
  decrypt(chunkIndex: number, ciphertext: Uint8Array): Promise<Uint8Array>;
}

export interface MarketplaceChunkSink {
  /** Consume or copy the bytes before resolving; Cynario clears them afterward. */
  write(chunkIndex: number, bytes: Uint8Array): Promise<void>;
  close?(): Promise<void>;
  abort?(reason: unknown): Promise<void>;
}

export interface MarketplaceStreamDigest {
  chunkCount: number;
  plaintextSize: number;
  ciphertextSize: number;
  plaintextSha256: string;
  ciphertextSha256: string;
}

/**
 * Build a reusable per-object encryptor. The HKDF object key is derived once;
 * every call remains one independent bounded Web Crypto AES-GCM operation.
 */
export async function createMarketplaceChunkEncryptor(
  context: MarketplaceStreamObjectContext
): Promise<MarketplaceChunkEncryptor> {
  const chunkCount = streamedObjectChunkCount(context.plaintextSize);
  const key = await deriveMarketplaceObjectKey(
    context.rootKey,
    context.rootSalt,
    context.identity,
    ['encrypt']
  );

  return {
    chunkCount,
    encrypt(chunkIndex: number, plaintext: Uint8Array): Promise<Uint8Array> {
      return encryptMarketplaceChunk({
        plaintext,
        key,
        identity: context.identity,
        noncePrefix: context.noncePrefix,
        totalPlaintextSize: context.plaintextSize,
        chunkIndex,
      });
    },
  };
}

/**
 * Build a reusable per-object decryptor. No plaintext is returned until the
 * current chunk's GCM tag and bound object/chunk metadata authenticate.
 */
export async function createMarketplaceChunkDecryptor(
  context: MarketplaceStreamObjectContext
): Promise<MarketplaceChunkDecryptor> {
  const chunkCount = streamedObjectChunkCount(context.plaintextSize);
  const key = await deriveMarketplaceObjectKey(
    context.rootKey,
    context.rootSalt,
    context.identity,
    ['decrypt']
  );

  return {
    chunkCount,
    decrypt(chunkIndex: number, ciphertext: Uint8Array): Promise<Uint8Array> {
      return decryptMarketplaceChunk({
        ciphertext,
        key,
        identity: context.identity,
        noncePrefix: context.noncePrefix,
        totalPlaintextSize: context.plaintextSize,
        chunkIndex,
      });
    },
  };
}

/** Encrypt a Blob one bounded slice at a time and write each authenticated chunk to a sink. */
export async function encryptMarketplaceBlob(input: {
  blob: Blob;
  context: MarketplaceStreamObjectContext;
  sink: MarketplaceChunkSink;
  signal?: AbortSignal;
}): Promise<MarketplaceStreamDigest> {
  if (
    !input.blob ||
    typeof input.blob.size !== 'number' ||
    typeof input.blob.slice !== 'function' ||
    input.blob.size !== input.context.plaintextSize
  ) {
    throw new TypeError('Marketplace Blob size does not match its declared plaintext size');
  }
  const encryptor = await createMarketplaceChunkEncryptor(input.context);
  const plaintextHash = await createIncrementalSha256();
  const ciphertextHash = await createIncrementalSha256();
  let ciphertextSize = 0;

  try {
    for (let chunkIndex = 0; chunkIndex < encryptor.chunkCount; chunkIndex += 1) {
      throwIfAborted(input.signal);
      const start = chunkIndex * ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
      const plaintext = new Uint8Array(
        await input.blob
          .slice(start, start + streamedObjectChunkPlaintextLength(input.blob.size, chunkIndex))
          .arrayBuffer()
      );
      try {
        throwIfAborted(input.signal);
        plaintextHash.update(plaintext);
        const ciphertext = await encryptor.encrypt(chunkIndex, plaintext);
        try {
          throwIfAborted(input.signal);
          ciphertextHash.update(ciphertext);
          ciphertextSize += ciphertext.byteLength;
          await input.sink.write(chunkIndex, ciphertext);
        } finally {
          ciphertext.fill(0);
        }
      } finally {
        plaintext.fill(0);
      }
    }
    throwIfAborted(input.signal);
    await input.sink.close?.();
    return {
      chunkCount: encryptor.chunkCount,
      plaintextSize: input.context.plaintextSize,
      ciphertextSize,
      plaintextSha256: plaintextHash.digestHex(),
      ciphertextSha256: ciphertextHash.digestHex(),
    };
  } catch (error) {
    await abortSink(input.sink, error);
    throw error;
  }
}

/**
 * Authenticate a declared sequence of encrypted chunks and stream verified
 * plaintext to a transactional sink. The sink is aborted on every failure.
 */
export async function decryptMarketplaceChunks(input: {
  context: MarketplaceStreamObjectContext;
  readChunk(chunkIndex: number, expectedCiphertextSize: number): Promise<Uint8Array>;
  sink: MarketplaceChunkSink;
  expectedPlaintextSha256?: string;
  expectedCiphertextSha256?: string;
  signal?: AbortSignal;
}): Promise<MarketplaceStreamDigest> {
  const decryptor = await createMarketplaceChunkDecryptor(input.context);
  const plaintextHash = await createIncrementalSha256();
  const ciphertextHash = await createIncrementalSha256();
  let ciphertextSize = 0;

  try {
    for (let chunkIndex = 0; chunkIndex < decryptor.chunkCount; chunkIndex += 1) {
      throwIfAborted(input.signal);
      const expectedPlaintextSize = streamedObjectChunkPlaintextLength(
        input.context.plaintextSize,
        chunkIndex
      );
      const ciphertext = new Uint8Array(
        await input.readChunk(chunkIndex, expectedPlaintextSize + AES_GCM_TAG_BYTES)
      );
      try {
        throwIfAborted(input.signal);
        ciphertextHash.update(ciphertext);
        ciphertextSize += ciphertext.byteLength;
        const plaintext = await decryptor.decrypt(chunkIndex, ciphertext);
        try {
          throwIfAborted(input.signal);
          plaintextHash.update(plaintext);
          await input.sink.write(chunkIndex, plaintext);
        } finally {
          plaintext.fill(0);
        }
      } finally {
        ciphertext.fill(0);
      }
    }

    throwIfAborted(input.signal);
    const digest: MarketplaceStreamDigest = {
      chunkCount: decryptor.chunkCount,
      plaintextSize: input.context.plaintextSize,
      ciphertextSize,
      plaintextSha256: plaintextHash.digestHex(),
      ciphertextSha256: ciphertextHash.digestHex(),
    };
    assertExpectedHash(digest.plaintextSha256, input.expectedPlaintextSha256, 'plaintext');
    assertExpectedHash(digest.ciphertextSha256, input.expectedCiphertextSha256, 'ciphertext');
    await input.sink.close?.();
    return digest;
  } catch (error) {
    await abortSink(input.sink, error);
    throw error;
  }
}

function assertExpectedHash(actual: string, expected: string | undefined, kind: string): void {
  if (expected === undefined) return;
  if (!/^[0-9a-f]{64}$/.test(expected) || actual !== expected) {
    throw new EncryptedMarketplaceAuthenticationError(
      `Encrypted marketplace ${kind} hash does not match`
    );
  }
}

async function abortSink(sink: MarketplaceChunkSink, reason: unknown): Promise<void> {
  try {
    await sink.abort?.(reason);
  } catch {
    // Preserve the cryptographic, cancellation, or source error that triggered cleanup.
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
}
