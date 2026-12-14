import { createSHA256 } from 'hash-wasm';

export interface IncrementalSha256 {
  update(bytes: Uint8Array): void;
  digestHex(): string;
}

/**
 * Incremental SHA-256 adapter for large browser objects.
 *
 * Web Crypto's digest API is whole-value only. This adapter keeps Cynario's
 * hashing bounded to the caller's current chunk while reusing the already
 * pinned, locally bundled hash-wasm dependency. Callers still own their source
 * buffers and cancellation policy.
 */
export async function createIncrementalSha256(): Promise<IncrementalSha256> {
  const hasher = (await createSHA256()).init();
  let finalized = false;

  return {
    update(bytes: Uint8Array): void {
      if (finalized) throw new Error('SHA-256 hasher is already finalized');
      if (!isUint8Array(bytes)) throw new TypeError('SHA-256 input must be bytes');
      hasher.update(bytes);
    },
    digestHex(): string {
      if (finalized) throw new Error('SHA-256 hasher is already finalized');
      finalized = true;
      return hasher.digest('hex');
    },
  };
}

/** Hash a Blob without calling its whole-value arrayBuffer() method. */
export async function sha256BlobHex(blob: Blob, signal?: AbortSignal): Promise<string> {
  if (!blob || typeof blob.size !== 'number' || typeof blob.slice !== 'function') {
    throw new TypeError('SHA-256 input must be a Blob');
  }
  const hasher = await createIncrementalSha256();

  if (typeof blob.stream === 'function') {
    const reader = blob.stream().getReader();
    try {
      while (true) {
        if (signal?.aborted) throw abortError();
        const { value, done } = await reader.read();
        if (done) break;
        if (value?.byteLength) hasher.update(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // The stream may already be errored or detached; there is no resource to retain.
      }
    }
  } else {
    const fallbackChunkBytes = 1024 * 1024;
    for (let offset = 0; offset < blob.size; offset += fallbackChunkBytes) {
      if (signal?.aborted) throw abortError();
      const chunk = blob.slice(offset, Math.min(offset + fallbackChunkBytes, blob.size));
      if (typeof chunk.arrayBuffer !== 'function') {
        throw new TypeError('SHA-256 input must support streamed or sliced reads');
      }
      hasher.update(new Uint8Array(await chunk.arrayBuffer()));
    }
  }

  if (signal?.aborted) throw abortError();
  return hasher.digestHex();
}

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted.', 'AbortError');
}
