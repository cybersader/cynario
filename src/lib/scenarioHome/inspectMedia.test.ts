import { describe, expect, it, vi } from 'vitest';
import type { AssetRef } from '@/lib/assets/assetRef';
import type { Scenario } from '@/types/scenario';
import { inspectMedia } from './inspectMedia';

const verifiedHash = 'a'.repeat(64);
const missingHash = 'b'.repeat(64);
const ref = (hash: string) => `asset:sha256-${hash}` as AssetRef;

const scenario: Scenario = {
  id: 'media-home',
  version: '2',
  meta: {
    title: 'Media inspection',
    created: '2026-08-24T00:00:00.000Z',
    modified: '2026-08-24T00:00:00.000Z',
    cover: { image: ref(verifiedHash) },
  },
  nodes: [
    {
      id: 'media-scene',
      type: 'node',
      position: { x: 0, y: 0 },
      data: {
        title: 'Media',
        content: '',
        image: {
          v: 1,
          src: ref(missingHash),
          accessibility: { kind: 'decorative' },
        },
        video: {
          src: 'https://video.example/watch?id=secret',
          poster: ref(verifiedHash),
        },
      },
    },
  ],
  edges: [],
};

describe('Scenario Home media inspection', () => {
  it('verifies local refs through getAsset and labels null reads honestly', async () => {
    const readAsset = vi.fn(async (hash: string) =>
      hash === verifiedHash ? new Blob(['verified'], { type: 'image/png' }) : null
    );

    const result = await inspectMedia(scenario, { getAsset: readAsset });

    expect(readAsset).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: 'issues',
      verifiedLocalCount: 2,
      missingOrUnverifiedCount: 1,
      remoteCount: 1,
    });
    expect(result.local.find((item) => item.hash === missingHash)).toMatchObject({
      status: 'missing-or-unverified',
      label: 'Missing or unverified local media',
    });
  });

  it('classifies remote dependencies without fetching or exposing their query', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await inspectMedia(scenario, { getAsset: vi.fn(async () => null) });

    expect(result.remote).toEqual([
      {
        nodeId: 'media-scene',
        field: 'video.src',
        status: 'remote-not-checked',
        label: 'Remote media, not checked',
        protocol: 'https:',
        host: 'video.example',
      },
    ]);
    expect(JSON.stringify(result.remote)).not.toContain('secret');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
