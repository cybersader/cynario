import {
  ProtectedPackageError,
  validateProtectedPackagePath,
  type ProtectedPackageByteSink,
  type ProtectedPackageSink,
} from './protectedPackage';

interface WritableFileLike {
  write(data: ArrayBuffer | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

interface FileHandleLike {
  createWritable(options?: { keepExistingData?: boolean }): Promise<WritableFileLike>;
  getFile(): Promise<File>;
}

interface DirectoryHandleLike {
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
}

export type ProtectedPackageBrowserErrorCode =
  | 'unavailable'
  | 'path-exists'
  | 'quota-exceeded'
  | 'write-failed';

export class ProtectedPackageBrowserError extends Error {
  constructor(
    readonly code: ProtectedPackageBrowserErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'ProtectedPackageBrowserError';
  }
}

export interface OpfsStagedPackage {
  sink: ProtectedPackageByteSink;
  getFile(): Promise<File>;
  remove(): Promise<void>;
}

export function opfsAvailable(): boolean {
  if (typeof navigator === 'undefined') return false;
  const storage = navigator.storage as StorageManager & {
    getDirectory?: () => Promise<FileSystemDirectoryHandle>;
  };
  return typeof storage?.getDirectory === 'function';
}

/** Stage a ZIP incrementally in browser-managed OPFS under an opaque filename. */
export async function createOpfsStagedPackage(packageId: string): Promise<OpfsStagedPackage> {
  const safeId = requireOpaqueName(packageId);
  if (!opfsAvailable()) {
    throw new ProtectedPackageBrowserError('unavailable', 'OPFS package staging is unavailable.');
  }
  const storage = navigator.storage as StorageManager & {
    getDirectory: () => Promise<FileSystemDirectoryHandle>;
  };
  const root = (await storage.getDirectory()) as unknown as DirectoryHandleLike;
  const staging = await root.getDirectoryHandle('cynario-protected-packages', { create: true });
  const filename = `package-${safeId}.zip`;
  if (await directoryFileExists(staging, filename)) {
    throw new ProtectedPackageBrowserError(
      'path-exists',
      'A staged protected package with this ID already exists.'
    );
  }
  const handle = await staging.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable({ keepExistingData: false });
  let state: 'open' | 'closed' | 'aborted' = 'open';

  const remove = async (): Promise<void> => {
    await removeEntryBestEffort(staging, filename);
  };

  return {
    sink: {
      async write(bytes: Uint8Array): Promise<void> {
        if (state !== 'open') throw new ProtectedPackageError('OPFS package sink is not open.');
        try {
          await writable.write(new Uint8Array(bytes).buffer);
        } catch (error) {
          throw browserWriteError(error);
        }
      },
      async close(): Promise<void> {
        if (state === 'closed') return;
        if (state !== 'open') throw new ProtectedPackageError('OPFS package sink was aborted.');
        try {
          await writable.close();
          state = 'closed';
        } catch (error) {
          state = 'aborted';
          await remove();
          throw browserWriteError(error);
        }
      },
      async abort(reason: unknown): Promise<void> {
        if (state === 'closed' || state === 'aborted') return;
        state = 'aborted';
        try {
          await writable.abort?.(reason);
        } catch {
          // Removing the staged path is the authoritative cleanup.
        }
        await remove();
      },
    },
    async getFile(): Promise<File> {
      if (state !== 'closed') throw new ProtectedPackageError('OPFS package is not complete.');
      return handle.getFile();
    },
    remove,
  };
}

/** Stream ZIP bytes directly to a user-selected writable file handle. */
export async function createFileHandleByteSink(
  handle: FileSystemFileHandle
): Promise<ProtectedPackageByteSink> {
  const fileHandle = handle as unknown as FileHandleLike;
  const writable = await fileHandle.createWritable({ keepExistingData: false });
  let state: 'open' | 'closed' | 'aborted' = 'open';
  return {
    async write(bytes: Uint8Array): Promise<void> {
      if (state !== 'open') throw new ProtectedPackageError('File package sink is not open.');
      try {
        await writable.write(new Uint8Array(bytes).buffer);
      } catch (error) {
        throw browserWriteError(error);
      }
    },
    async close(): Promise<void> {
      if (state === 'closed') return;
      if (state !== 'open') throw new ProtectedPackageError('File package sink was aborted.');
      try {
        await writable.close();
        state = 'closed';
      } catch (error) {
        state = 'aborted';
        throw browserWriteError(error);
      }
    },
    async abort(reason: unknown): Promise<void> {
      if (state === 'closed' || state === 'aborted') return;
      state = 'aborted';
      try {
        await writable.abort?.(reason);
      } catch {
        // The browser owns cleanup of a user-selected partial file.
      }
    },
  };
}

/** Write the canonical static directory directly without producing a ZIP. */
export function createDirectoryPackageSink(root: FileSystemDirectoryHandle): ProtectedPackageSink {
  const directory = root as unknown as DirectoryHandleLike;
  const createdFiles: string[] = [];
  const paths = new Set<string>();
  let state: 'open' | 'closed' | 'aborted' = 'open';
  const cleanup = async (): Promise<void> => {
    for (const path of [...createdFiles].reverse()) {
      await removeFileBestEffort(directory, path);
    }
    createdFiles.length = 0;
  };

  return {
    async writeFile(path: string, bytes: Uint8Array): Promise<void> {
      if (state !== 'open') throw new ProtectedPackageError('Directory package is not open.');
      try {
        const normalized = validateProtectedPackagePath(path);
        if (paths.has(normalized)) {
          throw new ProtectedPackageError('Protected package paths must be unique.');
        }
        if (await directoryFileExists(directory, normalized)) {
          throw new ProtectedPackageBrowserError(
            'path-exists',
            `Protected package path already exists: ${normalized}`
          );
        }
        paths.add(normalized);
        const { parent, filename } = await resolveParent(directory, normalized, true);
        const handle = await parent.getFileHandle(filename, { create: true });
        const writable = await handle.createWritable({ keepExistingData: false });
        try {
          await writable.write(new Uint8Array(bytes).buffer);
          await writable.close();
          createdFiles.push(normalized);
        } catch (error) {
          try {
            await writable.abort?.(error);
          } catch {
            // The exact file path is removed below.
          }
          await removeFileBestEffort(directory, normalized);
          throw browserWriteError(error);
        }
      } catch (error) {
        state = 'aborted';
        await cleanup();
        throw error;
      }
    },
    async close(): Promise<void> {
      if (state === 'aborted') throw new ProtectedPackageError('Directory package was aborted.');
      state = 'closed';
    },
    async abort(): Promise<void> {
      if (state === 'aborted') return;
      state = 'aborted';
      await cleanup();
    },
  };
}

async function directoryFileExists(root: DirectoryHandleLike, path: string): Promise<boolean> {
  try {
    const { parent, filename } = await resolveParent(root, path, false);
    await parent.getFileHandle(filename, { create: false });
    return true;
  } catch (error) {
    if (isNotFoundError(error)) return false;
    throw error;
  }
}

async function resolveParent(
  root: DirectoryHandleLike,
  path: string,
  create: boolean
): Promise<{ parent: DirectoryHandleLike; filename: string }> {
  const segments = validateProtectedPackagePath(path).split('/');
  const filename = segments.pop();
  if (!filename) throw new ProtectedPackageError('Protected package filename is missing.');
  let parent = root;
  for (const segment of segments) {
    parent = await parent.getDirectoryHandle(segment, { create });
  }
  return { parent, filename };
}

async function removeFileBestEffort(root: DirectoryHandleLike, path: string): Promise<void> {
  try {
    const { parent, filename } = await resolveParent(root, path, false);
    await parent.removeEntry(filename);
  } catch {
    // Idempotent cleanup; missing parents/files are already clean.
  }
}

async function removeEntryBestEffort(directory: DirectoryHandleLike, name: string): Promise<void> {
  try {
    await directory.removeEntry(name);
  } catch {
    // Missing stale output is already clean.
  }
}

function requireOpaqueName(value: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    throw new ProtectedPackageBrowserError('write-failed', 'Protected package ID is invalid.');
  }
  return value;
}

function browserWriteError(error: unknown): ProtectedPackageBrowserError {
  if (isQuotaExceededError(error)) {
    return new ProtectedPackageBrowserError(
      'quota-exceeded',
      'The browser does not have enough storage for this protected package.'
    );
  }
  return new ProtectedPackageBrowserError(
    'write-failed',
    'The protected package could not be written.'
  );
}

function isQuotaExceededError(error: unknown): boolean {
  return errorName(error) === 'QuotaExceededError';
}

function isNotFoundError(error: unknown): boolean {
  return errorName(error) === 'NotFoundError';
}

function errorName(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'name' in error
    ? String((error as { name?: unknown }).name)
    : undefined;
}
