import type { MarketplaceChunkSink } from './encryptedMarketplaceStream';
import { encodeBase64Url } from './encryptedMarketplace';

export const PROTECTED_TRANSFER_MEMORY_FALLBACK_BYTES = 32 * 1024 * 1024;

interface WritableFileLike {
  write(data: ArrayBuffer | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface FileHandleLike {
  createWritable(options?: { keepExistingData?: boolean }): Promise<WritableFileLike>;
  getFile(): Promise<File>;
}

export interface ProtectedTransferDirectoryLike {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean }
  ): Promise<ProtectedTransferDirectoryLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

export type ProtectedTransferStoreErrorCode =
  | 'unavailable'
  | 'quota-exceeded'
  | 'write-failed'
  | 'invalid-state';

export class ProtectedTransferStoreError extends Error {
  constructor(
    readonly code: ProtectedTransferStoreErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'ProtectedTransferStoreError';
  }
}

export interface ProtectedTransferStaging {
  kind: 'opfs' | 'memory';
  sink: MarketplaceChunkSink;
  getBlob(mimeType: string): Promise<Blob>;
  remove(): Promise<void>;
}

export interface CreateProtectedTransferStagingOptions {
  plaintextSize: number;
  memoryLimitBytes?: number;
  opfsRoot?: ProtectedTransferDirectoryLike | null;
  randomBytes?: (length: number) => Uint8Array;
}

/**
 * Create a transactional plaintext staging target. OPFS is preferred; the
 * bounded memory path is only available when the declared asset fits its cap.
 */
export async function createProtectedTransferStaging(
  options: CreateProtectedTransferStagingOptions
): Promise<ProtectedTransferStaging> {
  const plaintextSize = requirePlaintextSize(options.plaintextSize);
  const memoryLimit = requireMemoryLimit(
    options.memoryLimitBytes ?? PROTECTED_TRANSFER_MEMORY_FALLBACK_BYTES
  );
  const root = options.opfsRoot === undefined ? await browserOpfsRoot() : options.opfsRoot;
  if (root) {
    return createOpfsTransferStaging(root, plaintextSize, options.randomBytes ?? secureRandomBytes);
  }
  if (plaintextSize > memoryLimit) {
    throw new ProtectedTransferStoreError(
      'unavailable',
      'This browser cannot stage protected media of this size without OPFS.'
    );
  }
  return createMemoryTransferStaging(plaintextSize);
}

async function createOpfsTransferStaging(
  root: ProtectedTransferDirectoryLike,
  plaintextSize: number,
  randomBytes: (length: number) => Uint8Array
): Promise<ProtectedTransferStaging> {
  let directory: ProtectedTransferDirectoryLike;
  let filename = '';
  try {
    directory = await root.getDirectoryHandle('cynario-protected-transfers', { create: true });
    filename = `transfer-${encodeBase64Url(requireRandomBytes(randomBytes, 16))}.bin`;
    const handle = await directory.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable({ keepExistingData: false });
    let state: 'open' | 'closed' | 'aborted' = 'open';
    let nextChunk = 0;
    let written = 0;

    const remove = async (): Promise<void> => {
      state = 'aborted';
      await removeEntryBestEffort(directory, filename);
    };

    return {
      kind: 'opfs',
      sink: {
        async write(chunkIndex, bytes) {
          if (state !== 'open' || chunkIndex !== nextChunk) {
            throw new ProtectedTransferStoreError(
              'invalid-state',
              'Protected media chunks must be written once in order.'
            );
          }
          const nextSize = written + bytes.byteLength;
          if (!Number.isSafeInteger(nextSize) || nextSize > plaintextSize) {
            throw new ProtectedTransferStoreError(
              'write-failed',
              'Protected media exceeds its declared plaintext size.'
            );
          }
          try {
            await writable.write(new Uint8Array(bytes).buffer);
          } catch (error) {
            throw transferWriteError(error);
          }
          written = nextSize;
          nextChunk += 1;
        },
        async close() {
          if (state === 'closed') return;
          if (state !== 'open' || written !== plaintextSize) {
            throw new ProtectedTransferStoreError(
              'invalid-state',
              'Protected media staging is incomplete.'
            );
          }
          try {
            await writable.close();
            state = 'closed';
          } catch (error) {
            state = 'aborted';
            await remove();
            throw transferWriteError(error);
          }
        },
        async abort(reason) {
          if (state === 'aborted') return;
          state = 'aborted';
          try {
            await writable.abort?.(reason);
          } catch {
            // Removing the opaque staged file is the authoritative cleanup.
          }
          await remove();
        },
      },
      async getBlob(mimeType) {
        if (state !== 'closed') {
          throw new ProtectedTransferStoreError(
            'invalid-state',
            'Protected media staging is not complete.'
          );
        }
        const file = await handle.getFile();
        return file.slice(0, file.size, mimeType);
      },
      remove,
    };
  } catch (error) {
    if (filename) await removeEntryBestEffort(directory!, filename);
    throw transferWriteError(error);
  }
}

function createMemoryTransferStaging(plaintextSize: number): ProtectedTransferStaging {
  const chunks: Uint8Array[] = [];
  let state: 'open' | 'closed' | 'aborted' = 'open';
  let nextChunk = 0;
  let written = 0;

  const remove = async (): Promise<void> => {
    state = 'aborted';
    for (const chunk of chunks) chunk.fill(0);
    chunks.length = 0;
  };

  return {
    kind: 'memory',
    sink: {
      async write(chunkIndex, bytes) {
        if (state !== 'open' || chunkIndex !== nextChunk) {
          throw new ProtectedTransferStoreError(
            'invalid-state',
            'Protected media chunks must be written once in order.'
          );
        }
        const nextSize = written + bytes.byteLength;
        if (!Number.isSafeInteger(nextSize) || nextSize > plaintextSize) {
          throw new ProtectedTransferStoreError(
            'write-failed',
            'Protected media exceeds its declared plaintext size.'
          );
        }
        chunks.push(new Uint8Array(bytes));
        written = nextSize;
        nextChunk += 1;
      },
      async close() {
        if (state === 'closed') return;
        if (state !== 'open' || written !== plaintextSize) {
          throw new ProtectedTransferStoreError(
            'invalid-state',
            'Protected media staging is incomplete.'
          );
        }
        state = 'closed';
      },
      async abort() {
        if (state === 'aborted') return;
        state = 'aborted';
        await remove();
      },
    },
    async getBlob(mimeType) {
      if (state !== 'closed') {
        throw new ProtectedTransferStoreError(
          'invalid-state',
          'Protected media staging is not complete.'
        );
      }
      const bytes = new Uint8Array(written);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new Blob([bytes.buffer], { type: mimeType });
    },
    remove,
  };
}

async function browserOpfsRoot(): Promise<ProtectedTransferDirectoryLike | null> {
  try {
    if (typeof navigator === 'undefined') return null;
    const storage = navigator.storage as StorageManager & {
      getDirectory?: () => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof storage?.getDirectory !== 'function') return null;
    return (await storage.getDirectory()) as unknown as ProtectedTransferDirectoryLike;
  } catch {
    return null;
  }
}

function requirePlaintextSize(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ProtectedTransferStoreError(
      'write-failed',
      'Protected media plaintext size is invalid.'
    );
  }
  return value;
}

function requireMemoryLimit(value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ProtectedTransferStoreError(
      'write-failed',
      'Protected media memory limit is invalid.'
    );
  }
  return value;
}

function requireRandomBytes(
  randomBytes: (length: number) => Uint8Array,
  length: number
): Uint8Array {
  const bytes = randomBytes(length);
  if (
    Object.prototype.toString.call(bytes) !== '[object Uint8Array]' ||
    bytes.byteLength !== length
  ) {
    throw new ProtectedTransferStoreError(
      'write-failed',
      'Protected transfer randomness is invalid.'
    );
  }
  return new Uint8Array(bytes);
}

function secureRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function removeEntryBestEffort(
  directory: ProtectedTransferDirectoryLike,
  name: string
): Promise<void> {
  try {
    await directory.removeEntry(name);
  } catch {
    // Missing staged output is already clean.
  }
}

function transferWriteError(error: unknown): ProtectedTransferStoreError {
  if (error instanceof ProtectedTransferStoreError) return error;
  if (errorName(error) === 'QuotaExceededError') {
    return new ProtectedTransferStoreError(
      'quota-exceeded',
      'The browser does not have enough storage for this protected media.'
    );
  }
  return new ProtectedTransferStoreError(
    'write-failed',
    'The protected media could not be staged.'
  );
}

function errorName(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'name' in error
    ? String((error as { name?: unknown }).name)
    : undefined;
}
