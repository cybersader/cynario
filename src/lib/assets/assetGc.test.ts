/**
 * Deleting a Scenario used to leave its uploaded media on the device forever:
 * `deleteScenario` cleared everything else it owned, but `deleteAsset` was only
 * ever called to roll back an asset that had just been created. Video and image
 * uploads are a shipped feature and `preflightAssetStorage` exists because that
 * space runs out, so the leak was unbounded.
 *
 * The dangerous half of the fix is the collection itself, so most of what is
 * pinned here is what it must REFUSE to do.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Scenario } from '@/types/scenario';

const listAssets = vi.fn();
const deleteAsset = vi.fn();
vi.mock('./assetStore', () => ({
  listAssets: () => listAssets(),
  deleteAsset: (hash: string) => deleteAsset(hash),
}));

const { pruneOrphanedAssets } = await import('./assetGc');

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);
const HASH_ORPHAN = 'c'.repeat(64);

function scenarioWith(id: string, imageHash?: string): Scenario {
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
          ...(imageHash ? { image: { src: `asset:sha256-${imageHash}` } } : {}),
        },
      },
    ],
    edges: [],
  } as Scenario;
}

beforeEach(() => {
  listAssets.mockReset();
  deleteAsset.mockReset();
  deleteAsset.mockResolvedValue(true);
});

describe('what it collects', () => {
  it('removes only assets nothing in the library points at', async () => {
    listAssets.mockResolvedValue([
      { hash: HASH_A, size: 1, type: 'image/png' },
      { hash: HASH_ORPHAN, size: 1, type: 'image/png' },
    ]);

    const result = await pruneOrphanedAssets([scenarioWith('keeps-a', HASH_A)]);

    expect(result.deleted).toEqual([HASH_ORPHAN]);
    expect(result.kept).toBe(1);
    expect(deleteAsset).toHaveBeenCalledTimes(1);
    expect(deleteAsset).toHaveBeenCalledWith(HASH_ORPHAN);
  });

  it('keeps an asset two Scenarios share — content addressing means one record', async () => {
    listAssets.mockResolvedValue([{ hash: HASH_A, size: 1, type: 'image/png' }]);

    // The Scenario that "owned" it is gone; another still references it.
    const result = await pruneOrphanedAssets([scenarioWith('survivor', HASH_A)]);

    expect(result.deleted).toEqual([]);
    expect(deleteAsset).not.toHaveBeenCalled();
  });
});

describe('what it refuses to do', () => {
  it('collects NOTHING when the library reads as empty', async () => {
    listAssets.mockResolvedValue([{ hash: HASH_ORPHAN, size: 1, type: 'image/png' }]);

    const result = await pruneOrphanedAssets([]);

    // An empty library is likelier to mean the library failed to load than that
    // the author deleted everything — and it is a REACHABLE corruption state,
    // not a hypothetical. Collecting there would turn a recoverable index
    // problem into destroyed media.
    expect(result.skipped).toBe('empty-library');
    expect(deleteAsset).not.toHaveBeenCalled();
    expect(listAssets).not.toHaveBeenCalled();
  });

  it('collects nothing when the asset store cannot be read', async () => {
    listAssets.mockRejectedValue(new Error('IndexedDB unavailable'));

    const result = await pruneOrphanedAssets([scenarioWith('any', HASH_A)]);

    expect(result.skipped).toBe('store-unavailable');
    expect(deleteAsset).not.toHaveBeenCalled();
  });

  it('finishes the sweep when one record refuses to delete', async () => {
    listAssets.mockResolvedValue([
      { hash: HASH_ORPHAN, size: 1, type: 'image/png' },
      { hash: HASH_B, size: 1, type: 'image/png' },
    ]);
    deleteAsset.mockRejectedValueOnce(new Error('locked')).mockResolvedValue(true);

    const result = await pruneOrphanedAssets([scenarioWith('none')]);

    expect(result.deleted).toEqual([HASH_B]);
    expect(deleteAsset).toHaveBeenCalledTimes(2);
  });
});

describe('every field that can hold a reference counts', () => {
  it('sees video src, poster and the scenario cover, not just node images', async () => {
    const scenario = scenarioWith('rich');
    const videoHash = 'd'.repeat(64);
    const posterHash = 'e'.repeat(64);
    const coverHash = 'f'.repeat(64);
    scenario.nodes[0].data.video = {
      src: `asset:sha256-${videoHash}`,
      poster: `asset:sha256-${posterHash}`,
    } as never;
    scenario.meta.cover = { image: `asset:sha256-${coverHash}` } as never;

    listAssets.mockResolvedValue(
      [videoHash, posterHash, coverHash, HASH_ORPHAN].map((hash) => ({
        hash,
        size: 1,
        type: 'application/octet-stream',
      }))
    );

    const result = await pruneOrphanedAssets([scenario]);

    expect(result.deleted).toEqual([HASH_ORPHAN]);
    expect(result.kept).toBe(3);
  });
});
