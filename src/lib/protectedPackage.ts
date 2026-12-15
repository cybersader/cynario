import { Zip, ZipPassThrough } from 'fflate';
import { createDeterministicZipMtime } from './zipMtime';

const PACKAGE_PATH_RE = /^[A-Za-z0-9._/-]+$/;
const MAX_PACKAGE_PATH_CHARS = 512;

export interface ProtectedPackageSink {
  /** Write one complete bounded static object. Paths are source-relative. */
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason: unknown): Promise<void>;
}

export interface ProtectedPackageByteSink {
  /** Consume or copy bytes before resolving; the ZIP adapter clears its copy. */
  write(bytes: Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort(reason: unknown): Promise<void>;
}

export class ProtectedPackageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtectedPackageError';
  }
}

export function validateProtectedPackagePath(path: string): string {
  if (
    typeof path !== 'string' ||
    path.length < 1 ||
    path.length > MAX_PACKAGE_PATH_CHARS ||
    !PACKAGE_PATH_RE.test(path) ||
    path.startsWith('/') ||
    path.endsWith('/') ||
    path.includes('\\')
  ) {
    throw new ProtectedPackageError('Protected package path is invalid.');
  }
  const segments = path.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new ProtectedPackageError('Protected package path is unsafe.');
  }
  return path;
}

/**
 * Adapt bounded static files to a streaming ZIP transport. The ZIP is only an
 * interchange copy of the canonical directory tree; encrypted media stays
 * uncompressed and the output is serialized through the supplied byte sink.
 */
export function createProtectedPackageZipSink(
  output: ProtectedPackageByteSink
): ProtectedPackageSink {
  const paths = new Set<string>();
  let state: 'open' | 'closing' | 'closed' | 'aborted' = 'open';
  let outputQueue = Promise.resolve();
  let resolveFinal!: () => void;
  let rejectFinal!: (reason: unknown) => void;
  const finalOutput = new Promise<void>((resolve, reject) => {
    resolveFinal = resolve;
    rejectFinal = reject;
  });
  void finalOutput.catch(() => undefined);

  const zip = new Zip((error, data, final) => {
    if (error) {
      rejectFinal(error);
      return;
    }
    const copy = new Uint8Array(data);
    outputQueue = outputQueue.then(async () => {
      try {
        await output.write(copy);
      } finally {
        copy.fill(0);
      }
    });
    if (final) {
      outputQueue.then(() => output.close()).then(resolveFinal, rejectFinal);
    }
  });

  const fail = async (reason: unknown): Promise<void> => {
    if (state === 'closed' || state === 'aborted') return;
    state = 'aborted';
    zip.terminate();
    rejectFinal(reason);
    await abortByteSink(output, reason);
  };

  return {
    async writeFile(path: string, bytes: Uint8Array): Promise<void> {
      if (state !== 'open') throw new ProtectedPackageError('Protected package is not open.');
      try {
        const normalizedPath = validateProtectedPackagePath(path);
        if (paths.has(normalizedPath)) {
          throw new ProtectedPackageError('Protected package paths must be unique.');
        }
        if (!isUint8Array(bytes)) {
          throw new ProtectedPackageError('Protected package file content must be bytes.');
        }
        paths.add(normalizedPath);
        const file = new ZipPassThrough(normalizedPath);
        file.mtime = createDeterministicZipMtime();
        zip.add(file);
        file.push(new Uint8Array(bytes), true);
        await outputQueue;
      } catch (error) {
        await fail(error);
        throw error;
      }
    },

    async close(): Promise<void> {
      if (state === 'closed') return;
      if (state !== 'open') throw new ProtectedPackageError('Protected package cannot close.');
      state = 'closing';
      zip.end();
      try {
        await finalOutput;
        state = 'closed';
      } catch (error) {
        await fail(error);
        throw error;
      }
    },

    async abort(reason: unknown): Promise<void> {
      await fail(reason);
    },
  };
}

/** Small capability fallback only; callers must set an explicit byte budget. */
export function createBoundedBlobByteSink(maxBytes: number): ProtectedPackageByteSink & {
  getBlob(type?: string): Blob;
  readonly size: number;
} {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new ProtectedPackageError('Blob package budget is invalid.');
  }
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  let state: 'open' | 'closed' | 'aborted' = 'open';

  return {
    get size(): number {
      return byteLength;
    },
    async write(bytes: Uint8Array): Promise<void> {
      if (state !== 'open') throw new ProtectedPackageError('Blob package sink is not open.');
      if (!isUint8Array(bytes)) throw new ProtectedPackageError('Blob package data must be bytes.');
      const nextSize = byteLength + bytes.byteLength;
      if (!Number.isSafeInteger(nextSize) || nextSize > maxBytes) {
        throw new ProtectedPackageError('Protected package exceeds the in-memory byte budget.');
      }
      chunks.push(new Uint8Array(bytes));
      byteLength = nextSize;
    },
    async close(): Promise<void> {
      if (state === 'aborted') throw new ProtectedPackageError('Blob package sink was aborted.');
      state = 'closed';
    },
    async abort(): Promise<void> {
      if (state === 'aborted') return;
      state = 'aborted';
      for (const chunk of chunks) chunk.fill(0);
      chunks.length = 0;
      byteLength = 0;
    },
    getBlob(type = 'application/zip'): Blob {
      if (state !== 'closed') throw new ProtectedPackageError('Blob package is not complete.');
      return new Blob(
        chunks.map((chunk) => new Uint8Array(chunk).buffer),
        { type }
      );
    },
  };
}

async function abortByteSink(output: ProtectedPackageByteSink, reason: unknown): Promise<void> {
  try {
    await output.abort(reason);
  } catch {
    // Preserve the package error that required cleanup.
  }
}

function isUint8Array(value: unknown): value is Uint8Array {
  return Object.prototype.toString.call(value) === '[object Uint8Array]';
}
