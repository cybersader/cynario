import { afterEach, describe, expect, it } from 'vitest';
import {
  ProtectedPackageBrowserError,
  createDirectoryPackageSink,
  createFileHandleByteSink,
  createOpfsStagedPackage,
} from './protectedPackageBrowser';

class FakeFileHandle {
  bytes = new Uint8Array();
  failWith: unknown = null;

  async createWritable() {
    const chunks: Uint8Array[] = [];
    return {
      write: async (data: ArrayBuffer | Blob | string) => {
        if (this.failWith) throw this.failWith;
        if (typeof data === 'string') chunks.push(new TextEncoder().encode(data));
        else if (data instanceof Blob) chunks.push(new Uint8Array(await data.arrayBuffer()));
        else chunks.push(new Uint8Array(data));
      },
      close: async () => {
        const size = chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
        this.bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          this.bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      },
      abort: async () => {
        chunks.length = 0;
      },
    };
  }

  async getFile(): Promise<File> {
    return new File([new Uint8Array(this.bytes).buffer], 'staged.zip', {
      type: 'application/zip',
    });
  }
}

class FakeDirectoryHandle {
  directories = new Map<string, FakeDirectoryHandle>();
  files = new Map<string, FakeFileHandle>();

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.directories.get(name);
    if (existing) return existing;
    if (!options.create) throw new DOMException('Missing directory', 'NotFoundError');
    const created = new FakeDirectoryHandle();
    this.directories.set(name, created);
    return created;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}) {
    const existing = this.files.get(name);
    if (existing) return existing;
    if (!options.create) throw new DOMException('Missing file', 'NotFoundError');
    const created = new FakeFileHandle();
    this.files.set(name, created);
    return created;
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.directories.delete(name)) {
      throw new DOMException('Missing entry', 'NotFoundError');
    }
  }
}

const originalStorage = Object.getOwnPropertyDescriptor(navigator, 'storage');

afterEach(() => {
  if (originalStorage) Object.defineProperty(navigator, 'storage', originalStorage);
  else delete (navigator as { storage?: unknown }).storage;
});

describe('browser protected package sinks', () => {
  it('writes the canonical directory tree and removes partial files on abort', async () => {
    const root = new FakeDirectoryHandle();
    const sink = createDirectoryPackageSink(root as unknown as FileSystemDirectoryHandle);
    await sink.writeFile('objects/opaque/00000000.cynenc', new Uint8Array([1, 2, 3]));
    const objects = root.directories.get('objects');
    const opaque = objects?.directories.get('opaque');
    expect(opaque?.files.get('00000000.cynenc')?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    await sink.abort(new Error('cancelled'));
    expect(opaque?.files.has('00000000.cynenc')).toBe(false);
  });

  it('refuses to overwrite an existing directory member', async () => {
    const root = new FakeDirectoryHandle();
    root.files.set('index.json', new FakeFileHandle());
    const sink = createDirectoryPackageSink(root as unknown as FileSystemDirectoryHandle);
    await expect(sink.writeFile('index.json', new Uint8Array([1]))).rejects.toBeInstanceOf(
      ProtectedPackageBrowserError
    );
    expect(root.files.get('index.json')?.bytes).toHaveLength(0);
  });

  it('stages ZIP output in OPFS and deletes it explicitly', async () => {
    const root = new FakeDirectoryHandle();
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { getDirectory: async () => root },
    });
    const staged = await createOpfsStagedPackage('opaque-package-id');
    await staged.sink.write(new Uint8Array([4, 5, 6]));
    await staged.sink.close();
    expect((await staged.getFile()).size).toBe(3);
    await staged.remove();
    expect(
      root.directories.get('cynario-protected-packages')?.files.has('package-opaque-package-id.zip')
    ).toBe(false);
  });

  it('classifies quota failures from a user-selected writable file', async () => {
    const handle = new FakeFileHandle();
    handle.failWith = new DOMException('No space', 'QuotaExceededError');
    const sink = await createFileHandleByteSink(handle as unknown as FileSystemFileHandle);
    await expect(sink.write(new Uint8Array([1]))).rejects.toMatchObject({
      code: 'quota-exceeded',
    });
  });
});
