import { afterEach, describe, expect, it, vi } from 'vitest';
import { hashBlob } from './assets/assetRef';
import {
  loadMarketplaceCover,
  MarketplaceShelfCovers,
  sanitizeMarketplaceCover,
  type MarketplaceCover,
} from './marketplaceCover';
import { marketplaceCoverFallbackScenario } from './marketplaceCoverFallback';
import { scenarioCoverFallbackDescriptor } from './scenarioCoverFallback';

const SOURCE = { url: 'https://publisher.example/catalog/index.json' };

function pngBlob(payload = 'cover'): Blob {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), payload], {
    type: 'image/png',
  });
}

async function coverFor(
  blob: Blob,
  overrides: Partial<MarketplaceCover> = {}
): Promise<MarketplaceCover> {
  return {
    url: 'https://publisher.example/assets/cover',
    sha256: await hashBlob(blob),
    mimeType: 'image/png',
    ...overrides,
  };
}

const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectUrl,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectUrl,
  });
});

describe('marketplace cover fallback identity', () => {
  it('keeps palette and geometry stable for a source-qualified listing across metadata updates', () => {
    const first = scenarioCoverFallbackDescriptor(
      marketplaceCoverFallbackScenario({
        id: 'listing-alpha',
        source: 'publisher-one',
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'decision', label: 'Decision', count: 1 }],
          text: 'Decision',
        },
      })
    );
    const updated = scenarioCoverFallbackDescriptor(
      marketplaceCoverFallbackScenario({
        id: 'listing-alpha',
        source: 'publisher-one',
        sceneModes: {
          kind: 'single',
          totalScenes: 1,
          modes: [{ mode: 'video', label: 'Video', count: 1 }],
          text: 'Video',
        },
      })
    );
    const visualDescriptor = (descriptor: ReturnType<typeof scenarioCoverFallbackDescriptor>) => {
      const { modes: _modes, signature: _signature, ...visual } = descriptor;
      return visual;
    };

    expect(visualDescriptor(updated)).toEqual(visualDescriptor(first));
  });
});

describe('sanitizeMarketplaceCover', () => {
  it('requires an absolute same-origin http(s) URL and strict passive-raster metadata', () => {
    expect(
      sanitizeMarketplaceCover(
        {
          url: 'https://publisher.example/cover.avif',
          sha256: 'a'.repeat(64),
          mimeType: 'image/avif',
          focalPoint: { x: 0.2, y: 0.8 },
        },
        SOURCE.url
      )
    ).toEqual({
      url: 'https://publisher.example/cover.avif',
      sha256: 'a'.repeat(64),
      mimeType: 'image/avif',
      focalPoint: { x: 0.2, y: 0.8 },
    });

    expect(
      sanitizeMarketplaceCover(
        {
          url: 'https://publisher.example/cover.png',
          sha256: 'a'.repeat(64),
          mimeType: 'image/png',
          focalPoint: { x: -1, y: 3 },
        },
        SOURCE.url
      )
    ).toBeUndefined();
    expect(
      sanitizeMarketplaceCover(
        {
          url: 'https://publisher.example/cover.png',
          sha256: 'a'.repeat(64),
          mimeType: 'image/png',
          focalPoint: { x: 0.5, y: 0.5, extra: true },
        },
        SOURCE.url
      )
    ).toBeUndefined();

    expect(
      sanitizeMarketplaceCover(
        { url: './cover.png', sha256: 'a'.repeat(64), mimeType: 'image/png' },
        SOURCE.url
      )
    ).toBeUndefined();
    expect(
      sanitizeMarketplaceCover(
        { url: 'https://cdn.example/x.png', sha256: 'a'.repeat(64), mimeType: 'image/png' },
        SOURCE.url
      )
    ).toBeUndefined();
    expect(
      sanitizeMarketplaceCover(
        {
          url: 'https://publisher.example/x.svg',
          sha256: 'a'.repeat(64),
          mimeType: 'image/svg+xml',
        },
        SOURCE.url
      )
    ).toBeUndefined();
  });
});

describe('MarketplaceShelfCovers', () => {
  it('reuses only the exact verified bytes, never contacting the source on a disclosure miss', async () => {
    const blob = pngBlob();
    const cover = await coverFor(blob);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const fetchFn = vi.fn(
      async () => new Response(bytes, { headers: { 'content-type': 'image/png' } })
    );
    vi.stubGlobal('fetch', fetchFn);
    let next = 0;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: () => `blob:cover-${++next}`,
    });
    const cache = new MarketplaceShelfCovers();
    const signal = new AbortController().signal;
    const load = (value: unknown, id = 'source', index = SOURCE.url, only = true) =>
      cache.load(value, id, index, only, signal);
    expect(await load(cover)).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect((await load(cover, 'source', SOURCE.url, false))?.url).toBe('blob:cover-1');
    expect((await load(cover))?.url).toBe('blob:cover-2');
    for (const change of [
      { sha256: '0'.repeat(64) },
      { mimeType: 'image/jpeg' },
      { url: `${cover.url}-other` },
    ]) {
      expect(await load({ ...cover, ...change })).toBeNull();
    }
    expect(await load(cover, 'other')).toBeNull();
    expect(await load(cover, 'source', SOURCE.url + '?other')).toBeNull();
    expect(await load(cover, 'source', 'https://other.example/index.json')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });
});

describe('loadMarketplaceCover', () => {
  it('uses a bounded credential-free manual-redirect fetch and returns an owned Blob URL', async () => {
    const blob = pngBlob();
    const cover = await coverFor(blob, { focalPoint: { x: 0.25, y: 0.75 } });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const fetchFn = vi.fn(
      async () => new Response(bytes, { headers: { 'content-type': 'image/png; charset=binary' } })
    );
    const createObjectURL = vi.fn(() => 'blob:verified-cover');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    const resolved = await loadMarketplaceCover(cover, SOURCE, { fetchFn });

    expect(resolved?.url).toBe('blob:verified-cover');
    expect(fetchFn).toHaveBeenCalledWith(
      cover.url,
      expect.objectContaining({
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'manual',
        signal: expect.any(AbortSignal),
      })
    );
    resolved?.revoke();
    resolved?.revoke();
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it('fails closed on redirects, response-origin changes, timeout, oversize, MIME mismatch, magic mismatch, and hash mismatch', async () => {
    const blob = pngBlob('expected');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const cover = await coverFor(blob);

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        fetchFn: async () => new Response(null, { status: 302, headers: { location: cover.url } }),
      })
    ).resolves.toBeNull();

    const crossOriginResponse = new Response(bytes, { headers: { 'content-type': 'image/png' } });
    Object.defineProperty(crossOriginResponse, 'url', {
      configurable: true,
      value: 'https://cdn.example/cover.png',
    });
    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        fetchFn: async () => crossOriginResponse,
      })
    ).resolves.toBeNull();

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        timeoutMs: 5,
        fetchFn: (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
              once: true,
            });
          }),
      })
    ).resolves.toBeNull();

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        maxBytes: 8,
        fetchFn: async () =>
          new Response(blob, {
            headers: { 'content-type': 'image/png', 'content-length': '999' },
          }),
      })
    ).resolves.toBeNull();

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        fetchFn: async () => new Response(blob, { headers: { 'content-type': 'image/jpeg' } }),
      })
    ).resolves.toBeNull();

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        fetchFn: async () =>
          new Response(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0x00])]), {
            headers: { 'content-type': 'image/png' },
          }),
      })
    ).resolves.toBeNull();

    await expect(
      loadMarketplaceCover(cover, SOURCE, {
        fetchFn: async () =>
          new Response(pngBlob('different'), { headers: { 'content-type': 'image/png' } }),
      })
    ).resolves.toBeNull();
  });

  it('never fetches a cross-origin or SVG projection', async () => {
    const fetchFn = vi.fn();
    await expect(
      loadMarketplaceCover(
        {
          url: 'https://cdn.example/cover.png',
          sha256: 'a'.repeat(64),
          mimeType: 'image/png',
        },
        SOURCE,
        { fetchFn }
      )
    ).resolves.toBeNull();
    await expect(
      loadMarketplaceCover(
        {
          url: 'https://publisher.example/cover.svg',
          sha256: 'a'.repeat(64),
          mimeType: 'image/svg+xml',
        },
        SOURCE,
        { fetchFn }
      )
    ).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
