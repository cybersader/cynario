/**
 * Thumbnail resolution for the editor's inline images.
 *
 * The properties worth pinning are the security ones: a local asset goes
 * through the passive-raster trust boundary and gets its object URL revoked; a
 * remote source is NOT resolved until the reader approves that host, and never
 * at all without a scenario to scope the approval to.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ThumbnailCache, remoteHostOf } from './imageThumbnails';

const ASSET = `asset:sha256-${'a'.repeat(64)}`;
const OTHER_ASSET = `asset:sha256-${'b'.repeat(64)}`;

function owned(url = 'blob:fake', revoke = vi.fn()) {
  return { url, width: 120, height: 80, type: 'image/png' as const, revoke };
}

/** Let the cache's in-flight resolution settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  sessionStorage.clear();
});

describe('remoteHostOf', () => {
  it('recognises http and https hosts', () => {
    expect(remoteHostOf('https://example.com/a.png')).toBe('example.com');
    expect(remoteHostOf('http://cdn.example.org:8080/a.png')).toBe('cdn.example.org');
  });

  it('rejects anything that is not a web fetch', () => {
    expect(remoteHostOf('asset:sha256-abc')).toBeNull();
    expect(remoteHostOf('data:image/png;base64,AAAA')).toBeNull();
    expect(remoteHostOf('./relative.png')).toBeNull();
    expect(remoteHostOf('javascript:alert(1)')).toBeNull();
    expect(remoteHostOf('')).toBeNull();
  });
});

describe('local assets', () => {
  it('reports pending, then ready once the trust boundary clears it', async () => {
    const resolveAsset = vi.fn().mockResolvedValue(owned('blob:one'));
    const onResolved = vi.fn();
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved, resolveAsset });

    expect(cache.get(ASSET)).toEqual({ kind: 'pending' });
    await settle();

    expect(onResolved).toHaveBeenCalled();
    expect(cache.get(ASSET)).toEqual({
      kind: 'ready',
      url: 'blob:one',
      width: 120,
      height: 80,
    });
  });

  it('resolves each ref exactly once', async () => {
    const resolveAsset = vi.fn().mockResolvedValue(owned());
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {}, resolveAsset });

    cache.get(ASSET);
    cache.get(ASSET);
    await settle();
    cache.get(ASSET);

    expect(resolveAsset).toHaveBeenCalledTimes(1);
  });

  it('reports unavailable when the asset is missing or fails the trust check', async () => {
    const cache = new ThumbnailCache({
      scenarioId: 's1',
      onResolved: () => {},
      resolveAsset: vi.fn().mockResolvedValue(null),
    });
    cache.get(ASSET);
    await settle();
    expect(cache.get(ASSET)).toEqual({ kind: 'unavailable' });
  });

  it('survives a resolver that throws', async () => {
    const cache = new ThumbnailCache({
      scenarioId: 's1',
      onResolved: () => {},
      resolveAsset: vi.fn().mockRejectedValue(new Error('boom')),
    });
    cache.get(ASSET);
    await settle();
    expect(cache.get(ASSET)).toEqual({ kind: 'unavailable' });
  });

  it('revokes every object URL it owns on dispose', async () => {
    const revokeA = vi.fn();
    const revokeB = vi.fn();
    const resolveAsset = vi
      .fn()
      .mockResolvedValueOnce(owned('blob:a', revokeA))
      .mockResolvedValueOnce(owned('blob:b', revokeB));
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {}, resolveAsset });

    cache.get(ASSET);
    cache.get(OTHER_ASSET);
    await settle();
    cache.dispose();

    expect(revokeA).toHaveBeenCalledTimes(1);
    expect(revokeB).toHaveBeenCalledTimes(1);
  });

  it('revokes a resolution that lands after disposal instead of leaking it', async () => {
    const revoke = vi.fn();
    const cache = new ThumbnailCache({
      scenarioId: 's1',
      onResolved: () => {},
      resolveAsset: vi.fn().mockResolvedValue(owned('blob:late', revoke)),
    });
    cache.get(ASSET);
    cache.dispose();
    await settle();
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});

describe('remote sources — nothing is fetched before consent', () => {
  it('withholds the URL until the host is approved', () => {
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    expect(cache.get('https://example.com/a.png')).toEqual({
      kind: 'needs-consent',
      host: 'example.com',
    });
  });

  it('never calls the asset resolver for a remote source', () => {
    const resolveAsset = vi.fn();
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {}, resolveAsset });
    cache.get('https://example.com/a.png');
    expect(resolveAsset).not.toHaveBeenCalled();
  });

  it('releases the URL once the host is approved, and tells the view', () => {
    const onResolved = vi.fn();
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved });
    cache.get('https://example.com/a.png');

    cache.approveHost('example.com');

    expect(onResolved).toHaveBeenCalled();
    expect(cache.get('https://example.com/a.png')).toMatchObject({
      kind: 'ready',
      url: 'https://example.com/a.png',
    });
  });

  it('scopes approval to one host — a different host still gates', () => {
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    cache.get('https://example.com/a.png');
    cache.get('https://tracker.test/b.png');

    cache.approveHost('example.com');

    expect(cache.get('https://example.com/a.png')).toMatchObject({ kind: 'ready' });
    expect(cache.get('https://tracker.test/b.png')).toEqual({
      kind: 'needs-consent',
      host: 'tracker.test',
    });
  });

  it('honours an approval already remembered this session', () => {
    const first = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    first.get('https://example.com/a.png');
    first.approveHost('example.com');

    // A fresh editor for the same Scenario should not ask again.
    const second = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    expect(second.get('https://example.com/a.png')).toMatchObject({ kind: 'ready' });
  });

  it('does not leak consent to another Scenario', () => {
    const a = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    a.get('https://example.com/a.png');
    a.approveHost('example.com');

    const b = new ThumbnailCache({ scenarioId: 's2', onResolved: () => {} });
    expect(b.get('https://example.com/a.png')).toEqual({
      kind: 'needs-consent',
      host: 'example.com',
    });
  });

  it('fails closed with no scenario to scope consent to', () => {
    const cache = new ThumbnailCache({ scenarioId: null, onResolved: () => {} });
    expect(cache.get('https://example.com/a.png')).toMatchObject({ kind: 'needs-consent' });
    cache.approveHost('example.com');
    expect(cache.get('https://example.com/a.png')).toMatchObject({ kind: 'needs-consent' });
  });
});

describe('everything else', () => {
  it('skips sources this layer does not preview', () => {
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    expect(cache.get('./local-file.png')).toEqual({ kind: 'skip' });
    expect(cache.get('data:image/png;base64,AAAA')).toEqual({ kind: 'skip' });
  });

  it('goes inert after disposal', () => {
    const cache = new ThumbnailCache({ scenarioId: 's1', onResolved: () => {} });
    cache.dispose();
    expect(cache.get(ASSET)).toEqual({ kind: 'skip' });
    expect(cache.get('https://example.com/a.png')).toEqual({ kind: 'skip' });
  });
});
