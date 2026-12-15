/**
 * The same collection rules as `assetGc.test.ts`, but against the REAL
 * `assetStore` on fake-indexeddb instead of a mock.
 *
 * Why both: the unit test mocks `listAssets`/`deleteAsset`, so it proves the
 * REASONING (what to keep, what to refuse) and nothing about the wiring. A
 * mocked collector that never actually reached IndexedDB would pass it happily.
 * This file puts real blobs in a real store and checks what survives — which is
 * the only version that can catch a wrong hash format, a store that silently
 * no-ops, or a delete that doesn't.
 *
 * Blob handling follows `assetStore.test.ts`: jsdom's Blob does not survive
 * Node's structuredClone, so fixtures use the Node-native one.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { Blob as NodeBlob } from 'node:buffer';
import { putAsset, listAssets } from './assetStore';
import { pruneOrphanedAssets } from './assetGc';
import type { Scenario } from '@/types/scenario';

const g = globalThis as { indexedDB?: unknown; Blob?: unknown };
const originalIdb = g.indexedDB;
const originalBlob = g.Blob;

beforeEach(() => {
  g.indexedDB = new IDBFactory();
  g.Blob = NodeBlob;
});
afterAll(() => {
  g.indexedDB = originalIdb;
  g.Blob = originalBlob;
});

async function store(bytes: string, type = 'image/png'): Promise<string> {
  const result = await putAsset(new Blob([bytes], { type }));
  // PutErr carries `error`; PutOk carries `hash`. Assert on the real shape.
  expect('error' in result ? result.error : null, `putAsset failed for ${bytes}`).toBeNull();
  return (result as { hash: string }).hash;
}

function scenarioReferencing(id: string, hashes: { image?: string; video?: string }): Scenario {
  return {
    id,
    version: '2',
    meta: { title: id, created: '2026-08-18T00:00:00Z', modified: '2026-08-18T00:00:00Z' },
    nodes: [
      {
        id: 'n1',
        type: 'node',
        position: { x: 0, y: 0 },
        data: {
          title: 'S',
          content: '',
          ...(hashes.image ? { image: { src: `asset:sha256-${hashes.image}` } } : {}),
          ...(hashes.video ? { video: { src: `asset:sha256-${hashes.video}` } } : {}),
        },
      },
    ],
    edges: [],
  } as Scenario;
}

const hashesInStore = async () => (await listAssets()).map((a) => a.hash).sort();

describe('against a real asset store', () => {
  it('deletes the orphan and leaves the referenced blob readable', async () => {
    const kept = await store('still-in-use');
    const orphan = await store('nobody-points-here');
    expect(await hashesInStore()).toHaveLength(2);

    const result = await pruneOrphanedAssets([scenarioReferencing('a', { image: kept })]);

    expect(result.deleted).toEqual([orphan]);
    expect(await hashesInStore()).toEqual([kept]);
  });

  it('keeps a blob two Scenarios share after one of them is gone', async () => {
    const shared = await store('shared-between-two');

    // The Scenario that uploaded it has been deleted; the other still uses it.
    const result = await pruneOrphanedAssets([scenarioReferencing('survivor', { image: shared })]);

    expect(result.deleted).toEqual([]);
    expect(await hashesInStore()).toEqual([shared]);
  });

  it('follows video references, not just images', async () => {
    const video = await store('a-video', 'video/mp4');
    const orphan = await store('an-orphan');

    const result = await pruneOrphanedAssets([scenarioReferencing('v', { video })]);

    expect(result.deleted).toEqual([orphan]);
    expect(await hashesInStore()).toEqual([video]);
  });

  it('touches NOTHING when the library reads as empty', async () => {
    const a = await store('one');
    const b = await store('two');
    const before = await hashesInStore();

    const result = await pruneOrphanedAssets([]);

    // The guard that matters most: an empty library is likelier to be a failed
    // load than a deleted library, so every one of these blobs must survive.
    expect(result.skipped).toBe('empty-library');
    expect(await hashesInStore()).toEqual(before);
    expect(before).toEqual([a, b].sort());
  });

  it('is idempotent — a second pass finds nothing left to do', async () => {
    const kept = await store('keep');
    await store('drop');

    const first = await pruneOrphanedAssets([scenarioReferencing('a', { image: kept })]);
    const second = await pruneOrphanedAssets([scenarioReferencing('a', { image: kept })]);

    expect(first.deleted).toHaveLength(1);
    expect(second.deleted).toEqual([]);
    expect(await hashesInStore()).toEqual([kept]);
  });
});
