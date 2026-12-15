import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import {
  ENCRYPTED_MARKETPLACE_CHUNK_BYTES,
  ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES,
  ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES,
  EncryptedMarketplaceAuthenticationError,
  encryptedObjectCiphertextSize,
  encryptMarketplaceObject,
  streamedObjectChunkCount,
  type MarketplaceObjectIdentity,
} from './encryptedMarketplace';
import {
  createMarketplaceChunkDecryptor,
  createMarketplaceChunkEncryptor,
  decryptMarketplaceChunks,
  encryptMarketplaceBlob,
  type MarketplaceChunkSink,
} from './encryptedMarketplaceStream';

const identity: MarketplaceObjectIdentity = {
  sourceId: 'stream.source',
  objectId: 'stream-object',
  kind: 'asset',
};
const rootKey = Uint8Array.from({ length: ENCRYPTED_MARKETPLACE_ROOT_KEY_BYTES }, (_, i) => i);
const rootSalt = Uint8Array.from(
  { length: ENCRYPTED_MARKETPLACE_ROOT_SALT_BYTES },
  (_, i) => 255 - i
);
const noncePrefix = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

function bytes(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => (index * 31 + 17) & 0xff);
}

function streamableBlob(value: Uint8Array): Blob {
  return new NodeBlob([new Uint8Array(value).buffer]) as unknown as Blob;
}

function collectingSink() {
  const chunks: Uint8Array[] = [];
  const close = vi.fn(async () => undefined);
  const abort = vi.fn(async () => undefined);
  const sink: MarketplaceChunkSink = {
    async write(_chunkIndex, value) {
      chunks.push(new Uint8Array(value));
    },
    close,
    abort,
  };
  return { chunks, close, abort, sink };
}

function concatenate(chunks: Uint8Array[]): Uint8Array {
  const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

describe('streamed encrypted marketplace objects', () => {
  it('is byte-identical to the one-shot object framing', async () => {
    const plaintext = bytes(ENCRYPTED_MARKETPLACE_CHUNK_BYTES + 47);
    const oneShot = await encryptMarketplaceObject({
      plaintext,
      rootKey,
      rootSalt,
      identity,
      noncePrefix,
    });
    const encryptor = await createMarketplaceChunkEncryptor({
      rootKey,
      rootSalt,
      identity,
      noncePrefix,
      plaintextSize: plaintext.byteLength,
    });
    const streamed: Uint8Array[] = [];
    for (let index = 0; index < encryptor.chunkCount; index += 1) {
      const start = index * ENCRYPTED_MARKETPLACE_CHUNK_BYTES;
      streamed.push(
        await encryptor.encrypt(
          index,
          plaintext.subarray(
            start,
            Math.min(start + ENCRYPTED_MARKETPLACE_CHUNK_BYTES, plaintext.length)
          )
        )
      );
    }
    expect(concatenate(streamed)).toEqual(oneShot.ciphertext);
  });

  it('encrypts and decrypts a Blob through bounded transactional sinks', async () => {
    const plaintext = bytes(ENCRYPTED_MARKETPLACE_CHUNK_BYTES * 2 + 19);
    const encrypted = collectingSink();
    const context = {
      rootKey,
      rootSalt,
      identity,
      noncePrefix,
      plaintextSize: plaintext.byteLength,
    };
    const blob = streamableBlob(plaintext);
    Object.defineProperty(blob, 'arrayBuffer', {
      value: () => {
        throw new Error('whole-value read was used');
      },
    });
    const encryptedDigest = await encryptMarketplaceBlob({
      blob,
      context,
      sink: encrypted.sink,
    });
    expect(encrypted.chunks).toHaveLength(3);
    expect(encrypted.close).toHaveBeenCalledOnce();
    expect(encrypted.abort).not.toHaveBeenCalled();

    const decrypted = collectingSink();
    const decryptedDigest = await decryptMarketplaceChunks({
      context,
      readChunk: async (index, expectedSize) => {
        expect(encrypted.chunks[index]).toHaveLength(expectedSize);
        return encrypted.chunks[index];
      },
      sink: decrypted.sink,
      expectedPlaintextSha256: encryptedDigest.plaintextSha256,
      expectedCiphertextSha256: encryptedDigest.ciphertextSha256,
    });
    expect(concatenate(decrypted.chunks)).toEqual(plaintext);
    expect(decryptedDigest).toEqual(encryptedDigest);
    expect(decrypted.close).toHaveBeenCalledOnce();
    expect(decrypted.abort).not.toHaveBeenCalled();
  });

  it('accepts large declared streamed media while preserving the legacy one-shot ceiling', async () => {
    const declaredSize = ENCRYPTED_MARKETPLACE_MAX_OBJECT_BYTES + 1;
    expect(streamedObjectChunkCount(declaredSize)).toBeGreaterThan(1);
    await expect(
      createMarketplaceChunkEncryptor({
        rootKey,
        rootSalt,
        identity,
        noncePrefix,
        plaintextSize: declaredSize,
      })
    ).resolves.toMatchObject({ chunkCount: streamedObjectChunkCount(declaredSize) });
    expect(() => encryptedObjectCiphertextSize(declaredSize)).toThrow(
      /outside the supported range/
    );
  });

  it('fails closed for tampering, wrong chunk indexes, truncation, and reordering', async () => {
    const plaintext = bytes(ENCRYPTED_MARKETPLACE_CHUNK_BYTES + 9);
    const context = {
      rootKey,
      rootSalt,
      identity,
      noncePrefix,
      plaintextSize: plaintext.byteLength,
    };
    const encryptor = await createMarketplaceChunkEncryptor(context);
    const first = await encryptor.encrypt(
      0,
      plaintext.subarray(0, ENCRYPTED_MARKETPLACE_CHUNK_BYTES)
    );
    const second = await encryptor.encrypt(
      1,
      plaintext.subarray(ENCRYPTED_MARKETPLACE_CHUNK_BYTES)
    );
    const decryptor = await createMarketplaceChunkDecryptor(context);

    const tampered = new Uint8Array(first);
    tampered[0] ^= 1;
    await expect(decryptor.decrypt(0, tampered)).rejects.toBeInstanceOf(
      EncryptedMarketplaceAuthenticationError
    );
    await expect(decryptor.decrypt(0, first.subarray(0, first.length - 1))).rejects.toBeInstanceOf(
      EncryptedMarketplaceAuthenticationError
    );
    await expect(decryptor.decrypt(0, second)).rejects.toBeInstanceOf(
      EncryptedMarketplaceAuthenticationError
    );
    await expect(decryptor.decrypt(1, first)).rejects.toBeInstanceOf(
      EncryptedMarketplaceAuthenticationError
    );
  });

  it('aborts partial output on cancellation or final hash mismatch', async () => {
    const plaintext = bytes(32);
    const encrypted = collectingSink();
    const context = {
      rootKey,
      rootSalt,
      identity,
      noncePrefix,
      plaintextSize: plaintext.byteLength,
    };
    await encryptMarketplaceBlob({
      blob: streamableBlob(plaintext),
      context,
      sink: encrypted.sink,
    });

    const cancelled = collectingSink();
    const controller = new AbortController();
    controller.abort();
    await expect(
      decryptMarketplaceChunks({
        context,
        readChunk: async (index) => encrypted.chunks[index],
        sink: cancelled.sink,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled.close).not.toHaveBeenCalled();
    expect(cancelled.abort).toHaveBeenCalledOnce();

    const mismatched = collectingSink();
    await expect(
      decryptMarketplaceChunks({
        context,
        readChunk: async (index) => encrypted.chunks[index],
        sink: mismatched.sink,
        expectedPlaintextSha256: '00'.repeat(32),
      })
    ).rejects.toBeInstanceOf(EncryptedMarketplaceAuthenticationError);
    expect(mismatched.close).not.toHaveBeenCalled();
    expect(mismatched.abort).toHaveBeenCalledOnce();
  });
});
