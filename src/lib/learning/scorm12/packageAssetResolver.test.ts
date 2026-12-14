import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashBlob } from '@/lib/assets/assetRef';
import type { PackageAssetManifestV1 } from './types';
import { createScorm12PackageAssetResolver } from './packageAssetResolver';

const created: string[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  created.length = 0;
});

async function fixture(type = 'video/mp4') {
  const blob = new Blob(['package bytes'], { type });
  const hash = await hashBlob(blob);
  const manifest: PackageAssetManifestV1 = {
    format: 'cynario-assets/1',
    assets: [
      {
        hash,
        path: `content/assets/${hash}`,
        type,
        size: blob.size,
        sha256: hash,
        uses: [],
      },
    ],
  };
  return { blob, hash, manifest };
}

describe('SCORM package asset resolver', () => {
  it('fetches only the closed package path, verifies bytes, caches, and revokes', async () => {
    const { blob, hash, manifest } = await fixture();
    const fetcherMock = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(await blob.arrayBuffer(), {
          status: 200,
          headers: { 'content-type': blob.type },
        })
    );
    const fetcher = fetcherMock as unknown as typeof fetch;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const url = `blob:owned-${created.length}`;
      created.push(url);
      return url;
    });
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const resolver = createScorm12PackageAssetResolver(manifest, {
      baseUrl: 'https://lms.example/course/index.html',
      fetch: fetcher,
    });

    const first = await resolver.resolve(`asset:sha256-${hash}`, { types: ['video/mp4'] });
    const second = await resolver.resolve(`asset:sha256-${hash}`);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcherMock.mock.calls[0]?.[0])).toBe(
      `https://lms.example/course/content/assets/${hash}`
    );
    expect(first).not.toBe(second);
    expect(first?.url).toBe('blob:owned-0');
    expect(second?.url).toBe('blob:owned-1');
    expect(first).toMatchObject({ hash, size: blob.size, type: 'video/mp4' });

    first?.revoke();
    second?.revoke();
    const third = await resolver.resolve(`asset:sha256-${hash}`);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(third?.url).toBe('blob:owned-2');
    expect(third).not.toBe(first);

    resolver.dispose?.();
    expect(revoke).toHaveBeenCalledWith('blob:owned-0');
    expect(revoke).toHaveBeenCalledWith('blob:owned-1');
    expect(revoke).toHaveBeenCalledWith('blob:owned-2');
  });

  it('accepts generic octet-stream delivery for a manifest-typed extensionless asset', async () => {
    const { blob, hash, manifest } = await fixture('image/png');
    const fetcher = vi.fn(
      async () =>
        new Response(await blob.arrayBuffer(), {
          headers: { 'content-type': 'application/octet-stream' },
        })
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:package-image');
    const resolver = createScorm12PackageAssetResolver(manifest, {
      baseUrl: 'https://lms.example/course/index.html',
      fetch: fetcher as unknown as typeof fetch,
    });

    await expect(
      resolver.resolve(`asset:sha256-${hash}`, { types: ['image/png'] })
    ).resolves.toMatchObject({
      type: 'image/png',
      size: blob.size,
    });
  });

  it('fails closed for malformed refs, undeclared assets, MIME mismatch, and corrupt bytes', async () => {
    const { hash, manifest } = await fixture();
    const fetcher = vi.fn(async () => new Response(new Blob(['tampered'], { type: 'video/mp4' })));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:never');
    const resolver = createScorm12PackageAssetResolver(manifest, {
      baseUrl: 'https://lms.example/course/index.html',
      fetch: fetcher,
    });

    expect(await resolver.resolve(`asset:sha256-${hash.toUpperCase()}`)).toBeNull();
    expect(await resolver.resolve(`asset:sha256-${'f'.repeat(64)}`)).toBeNull();
    expect(await resolver.resolve(`asset:sha256-${hash}`, { types: ['image/png'] })).toBeNull();
    expect(await resolver.resolve(`asset:sha256-${hash}`)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
