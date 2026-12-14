/**
 * IndexedDB-backed tests for the asset store.
 *
 * jsdom provides no IndexedDB, so we install `fake-indexeddb` as the global
 * `indexedDB` for this file only (a fresh IDBFactory per test isolates state),
 * and restore the original in afterAll so no other test file is affected.
 * Covers put/get round-trip, dedup/idempotency, verify-on-read (tamper →
 * delete + null), delete/has/list, the MIME + size sinks, and graceful
 * degradation when IndexedDB is absent.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
// Real browsers persist Blobs in IndexedDB natively. Under vitest's jsdom env,
// fake-indexeddb structured-clones the stored value, and jsdom's Blob does NOT
// survive Node's structuredClone (the read-back value loses .arrayBuffer). A
// Node-native Blob (node:buffer) clones cleanly, so we build test fixtures with
// it — the store code under test is unchanged and correct for browsers.
import { Blob as NodeBlob } from 'node:buffer';
import {
  putAsset,
  getAsset,
  hasAsset,
  deleteAsset,
  listAssets,
  assetObjectUrl,
  hashBlob,
  assetRef,
  preflightAssetStorage,
  requestPersistentAssetStorage,
} from './assetStore';

const g = globalThis as { indexedDB?: unknown; Blob?: unknown };
const originalIdb = g.indexedDB;
const originalBlob = g.Blob;

beforeEach(() => {
  // Fresh, empty DB per test.
  g.indexedDB = new IDBFactory();
  // Route Blob construction through the Node-native impl so stored blobs
  // survive fake-indexeddb's structuredClone (see file header). TS still sees
  // the DOM Blob type, so the store's `Blob` signatures type-check unchanged.
  g.Blob = NodeBlob;
});

afterAll(() => {
  g.indexedDB = originalIdb;
  g.Blob = originalBlob;
});

function videoBlob(bytes: string, type = 'video/mp4'): Blob {
  return new Blob([bytes], { type });
}

/** Raw write bypassing putAsset — used to seed a tampered/corrupt record. */
function rawPut(record: {
  hash: string;
  blob: Blob;
  type: string;
  size: number;
  createdAt: string;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('cynario-assets', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('assets')) {
        db.createObjectStore('assets', { keyPath: 'hash' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('assets', 'readwrite');
      tx.objectStore('assets').put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

describe('OPFS-backed persistence', () => {
  it('keeps durable bytes readable and removes them with the asset record', async () => {
    const files = new Map<string, Blob>();
    const directory = {
      async getFileHandle(name: string) {
        return {
          async createWritable() {
            const parts: BlobPart[] = [];
            return {
              async write(value: BlobPart) {
                parts.push(value);
              },
              async close() {
                files.set(name, new Blob(parts));
              },
              async abort() {
                files.delete(name);
              },
            };
          },
          async getFile() {
            const file = files.get(name);
            if (!file) throw new DOMException('Missing asset', 'NotFoundError');
            return file as File;
          },
        };
      },
      async removeEntry(name: string) {
        files.delete(name);
      },
    };
    const root = {
      async getDirectoryHandle() {
        return directory;
      },
    };
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { getDirectory: async () => root },
    });

    try {
      const created = await putAsset(videoBlob('disk-backed-video'));
      if (!('ref' in created)) throw new Error('put failed');
      expect(files.get(`${created.hash}.bin`)?.size).toBe(created.size);
      await expect(getAsset(created.hash)).resolves.toMatchObject({ size: created.size });
      await expect(deleteAsset(created.hash)).resolves.toBe(true);
      expect(files).toHaveLength(0);
    } finally {
      if (original) Object.defineProperty(navigator, 'storage', original);
      else delete (navigator as { storage?: unknown }).storage;
    }
  });
});

describe('putAsset → getAsset round-trip', () => {
  it('stores a video and reads identical bytes back', async () => {
    const blob = videoBlob('video-bytes-here');
    const res = await putAsset(blob);
    expect('ref' in res).toBe(true);
    if (!('ref' in res)) return;
    const hash = await hashBlob(blob);
    expect(res.hash).toBe(hash);
    expect(res.ref).toBe(assetRef(hash));
    expect(res.size).toBe(blob.size);

    const got = await getAsset(hash);
    expect(got).not.toBeNull();
    expect(await got!.text()).toBe('video-bytes-here');
    expect(await hasAsset(hash)).toBe(true);
  });

  it('is idempotent: same bytes twice → one record, success both times', async () => {
    const blob = videoBlob('dedup-me');
    const a = await putAsset(blob);
    const b = await putAsset(new Blob(['dedup-me'], { type: 'video/mp4' }));
    expect('ref' in a && 'ref' in b).toBe(true);
    if ('ref' in a && 'ref' in b) expect(a.hash).toBe(b.hash);
    const list = await listAssets();
    expect(list.length).toBe(1);
  });
});

describe('verify-on-read (fail-closed integrity)', () => {
  it('deletes and returns null when the stored blob no longer matches its hash', async () => {
    const blob = videoBlob('genuine-bytes');
    const res = await putAsset(blob);
    expect('ref' in res).toBe(true);
    if (!('ref' in res)) return;
    const hash = res.hash;

    // Tamper: overwrite the record's blob with different bytes, same key.
    await rawPut({
      hash,
      blob: new Blob(['TAMPERED'], { type: 'video/mp4' }),
      type: 'video/mp4',
      size: 8,
      createdAt: new Date().toISOString(),
    });

    const got = await getAsset(hash);
    expect(got).toBeNull(); // fail-closed: never serve unverified bytes
    // and the poisoned record is purged
    expect(await hasAsset(hash)).toBe(false);
  });
});

describe('delete / list', () => {
  it('deleteAsset removes a record', async () => {
    const res = await putAsset(videoBlob('to-delete'));
    if (!('ref' in res)) throw new Error('put failed');
    expect(await deleteAsset(res.hash)).toBe(true);
    expect(await hasAsset(res.hash)).toBe(false);
    expect(await getAsset(res.hash)).toBeNull();
  });

  it('listAssets returns summaries (hash/size/type) without blobs', async () => {
    await putAsset(videoBlob('one'));
    await putAsset(new Blob([new Uint8Array(10)], { type: 'image/png' }));
    const list = await listAssets();
    expect(list.length).toBe(2);
    for (const row of list) {
      expect(row).toHaveProperty('hash');
      expect(row).toHaveProperty('size');
      expect(row).toHaveProperty('type');
      expect(row).not.toHaveProperty('blob');
    }
  });
});

describe('write-sink validation (trust boundary)', () => {
  it('rejects a disallowed MIME type', async () => {
    const res = await putAsset(new Blob(['%PDF'], { type: 'application/pdf' }));
    expect('error' in res).toBe(true);
    if ('error' in res) expect(res.error).toMatch(/Unsupported/);
    expect((await listAssets()).length).toBe(0);
  });

  it('rejects a blob with no MIME type (fail-closed)', async () => {
    const res = await putAsset(new Blob(['x']));
    expect('error' in res).toBe(true);
  });

  it('rejects an oversized blob before hashing/storing', async () => {
    const res = await putAsset(videoBlob('tiny'), { maxBytes: 2 });
    expect('error' in res).toBe(true);
    if ('error' in res) expect(res.error).toMatch(/too large/);
    expect((await listAssets()).length).toBe(0);
  });

  it('rejects an empty blob', async () => {
    const res = await putAsset(new Blob([], { type: 'video/mp4' }));
    expect('error' in res).toBe(true);
  });

  it('honors a widened allowlist', async () => {
    const res = await putAsset(new Blob(['ID3'], { type: 'audio/mpeg' }), {
      allow: ['audio/'],
    });
    expect('ref' in res).toBe(true);
  });

  it('supports an explicit no-cap write while enforcing the expected content hash', async () => {
    const blob = videoBlob('protected-media');
    const hash = await hashBlob(blob);
    const accepted = await putAsset(blob, { maxBytes: null, expectedHash: hash });
    expect(accepted).toMatchObject({ hash });

    const rejected = await putAsset(videoBlob('different-media'), {
      maxBytes: null,
      expectedHash: hash,
    });
    expect(rejected).toMatchObject({ code: 'integrity-mismatch' });
    expect(await listAssets()).toHaveLength(1);
  });
});

describe('assetObjectUrl (revoke contract is the caller’s)', () => {
  it('returns an object URL for a stored asset, null for a missing one', async () => {
    const created: string[] = [];
    const realCreate = URL.createObjectURL;
    // jsdom may not implement createObjectURL — stub it deterministically.
    (URL as { createObjectURL: (b: Blob) => string }).createObjectURL = () => {
      const u = `blob:mock/${created.length}`;
      created.push(u);
      return u;
    };
    try {
      const res = await putAsset(videoBlob('play-me'));
      if (!('ref' in res)) throw new Error('put failed');
      const url = await assetObjectUrl(res.hash);
      expect(url).toMatch(/^blob:mock\//);
      const missing = await assetObjectUrl('b'.repeat(64));
      expect(missing).toBeNull();
    } finally {
      (URL as { createObjectURL: unknown }).createObjectURL = realCreate;
    }
  });
});

describe('storage preflight and persistence', () => {
  it('reserves headroom and reports available or insufficient capacity', async () => {
    const storage = {
      estimate: vi.fn(async () => ({ usage: 100 * 1024 * 1024, quota: 1024 * 1024 * 1024 })),
      persisted: vi.fn(async () => false),
      persist: vi.fn(async () => true),
    };
    const original = Object.getOwnPropertyDescriptor(navigator, 'storage');
    Object.defineProperty(navigator, 'storage', { configurable: true, value: storage });
    try {
      await expect(preflightAssetStorage(100 * 1024 * 1024)).resolves.toMatchObject({
        status: 'available',
        reserveBytes: 64 * 1024 * 1024,
      });
      await expect(preflightAssetStorage(900 * 1024 * 1024)).resolves.toMatchObject({
        status: 'insufficient',
      });
      await expect(requestPersistentAssetStorage()).resolves.toBe(true);
      expect(storage.persist).toHaveBeenCalledOnce();
    } finally {
      if (original) Object.defineProperty(navigator, 'storage', original);
      else delete (navigator as { storage?: unknown }).storage;
    }
  });
});

describe('graceful degradation without IndexedDB', () => {
  it('all methods resolve to null/false/error, never throw', async () => {
    const saved = (globalThis as { indexedDB?: unknown }).indexedDB;
    // Simulate an environment with no IndexedDB.
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
    try {
      const put = await putAsset(videoBlob('x'));
      expect('error' in put).toBe(true);
      expect(await getAsset('a'.repeat(64))).toBeNull();
      expect(await hasAsset('a'.repeat(64))).toBe(false);
      expect(await deleteAsset('a'.repeat(64))).toBe(false);
      expect(await listAssets()).toEqual([]);
      expect(await assetObjectUrl('a'.repeat(64))).toBeNull();
    } finally {
      (globalThis as { indexedDB?: unknown }).indexedDB = saved;
    }
  });
});
