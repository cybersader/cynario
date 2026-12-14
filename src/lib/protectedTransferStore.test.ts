import { describe, expect, it } from 'vitest';
import {
  ProtectedTransferStoreError,
  createProtectedTransferStaging,
  type ProtectedTransferDirectoryLike,
} from './protectedTransferStore';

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
    return new File([new Uint8Array(this.bytes).buffer], 'opaque.bin');
  }
}

class FakeDirectoryHandle implements ProtectedTransferDirectoryLike {
  directories = new Map<string, FakeDirectoryHandle>();
  files = new Map<string, FakeFileHandle>();
  nextFileFailure: unknown = null;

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
    created.failWith = this.nextFileFailure;
    this.files.set(name, created);
    return created;
  }

  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.directories.delete(name)) {
      throw new DOMException('Missing entry', 'NotFoundError');
    }
  }
}

const deterministicRandom = (length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, index) => index);

describe('protected transfer staging', () => {
  it('uses a bounded memory fallback and clears it on removal', async () => {
    const staged = await createProtectedTransferStaging({
      plaintextSize: 5,
      opfsRoot: null,
      memoryLimitBytes: 5,
    });
    expect(staged.kind).toBe('memory');
    await staged.sink.write(0, new Uint8Array([1, 2]));
    await staged.sink.write(1, new Uint8Array([3, 4, 5]));
    await staged.sink.close?.();
    expect(new Uint8Array(await (await staged.getBlob('video/mp4')).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4, 5])
    );
    await staged.remove();
    await expect(staged.getBlob('video/mp4')).rejects.toMatchObject({ code: 'invalid-state' });
  });

  it('refuses a large fallback when OPFS is unavailable', async () => {
    await expect(
      createProtectedTransferStaging({
        plaintextSize: 6,
        opfsRoot: null,
        memoryLimitBytes: 5,
      })
    ).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('writes OPFS chunks in order under an opaque name and removes the file', async () => {
    const root = new FakeDirectoryHandle();
    const staged = await createProtectedTransferStaging({
      plaintextSize: 4,
      opfsRoot: root,
      randomBytes: deterministicRandom,
    });
    expect(staged.kind).toBe('opfs');
    await staged.sink.write(0, new Uint8Array([9, 8]));
    await staged.sink.write(1, new Uint8Array([7, 6]));
    await staged.sink.close?.();
    expect(new Uint8Array(await (await staged.getBlob('video/mp4')).arrayBuffer())).toEqual(
      new Uint8Array([9, 8, 7, 6])
    );
    const directory = root.directories.get('cynario-protected-transfers');
    const names = [...(directory?.files.keys() ?? [])];
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^transfer-[A-Za-z0-9_-]+\.bin$/);
    await staged.remove();
    expect(directory?.files.size).toBe(0);
  });

  it('rejects reordering and classifies quota failures', async () => {
    const memory = await createProtectedTransferStaging({ plaintextSize: 2, opfsRoot: null });
    await expect(memory.sink.write(1, new Uint8Array([1]))).rejects.toBeInstanceOf(
      ProtectedTransferStoreError
    );

    const root = new FakeDirectoryHandle();
    const directory = await root.getDirectoryHandle('cynario-protected-transfers', {
      create: true,
    });
    directory.nextFileFailure = new DOMException('No space', 'QuotaExceededError');
    const staged = await createProtectedTransferStaging({
      plaintextSize: 1,
      opfsRoot: root,
      randomBytes: deterministicRandom,
    });
    await expect(staged.sink.write(0, new Uint8Array([1]))).rejects.toMatchObject({
      code: 'quota-exceeded',
    });
    await staged.sink.abort?.(new Error('failed'));
    expect(directory.files.size).toBe(0);
  });
});
