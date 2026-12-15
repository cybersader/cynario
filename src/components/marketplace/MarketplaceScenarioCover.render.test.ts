import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';
import type { OwnedCoverObjectUrl } from '@/lib/assets/cover';

const coverApi = vi.hoisted(() => ({
  loadMarketplaceCover: vi.fn(),
}));

vi.mock('@/lib/marketplaceCover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/marketplaceCover')>();
  return { ...actual, loadMarketplaceCover: coverApi.loadMarketplaceCover };
});

import MarketplaceScenarioCoverHarness from './MarketplaceScenarioCoverHarness.test.svelte';

const source: MarketplaceSource = {
  id: 'remote',
  name: 'Remote',
  trust: 'community',
  url: 'https://publisher.example/index.json',
};

function entry(overrides: Partial<MarketplaceEntry> = {}): MarketplaceEntry {
  return {
    id: 'entry',
    title: 'Listing title',
    tags: [],
    source: source.id,
    sceneModes: {
      kind: 'single',
      totalScenes: 99,
      modes: [{ mode: 'video', label: 'Injected label', count: 99 }],
      text: 'Injected count',
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  coverApi.loadMarketplaceCover.mockReset();
  document.body.innerHTML = '';
});

describe('MarketplaceScenarioCover', () => {
  it('uses the shared spoiler-safe fallback without promoting a legacy thumbnail', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(MarketplaceScenarioCoverHarness as never, {
      target,
      props: { initial: entry({ thumbnail: { kind: 'image', ref: 'legacy.png' } }), source },
    });
    flushSync();
    cleanup = () => unmount(component);

    expect(target.querySelector('[data-cover-fallback]')).not.toBeNull();
    expect(target.querySelector('[data-cover-mode="video"]')).not.toBeNull();
    expect(target.querySelector('img')).toBeNull();
    expect(target.innerHTML).not.toContain('legacy.png');
    expect(target.innerHTML).not.toContain('Injected');
    expect(coverApi.loadMarketplaceCover).not.toHaveBeenCalled();
  });

  it('renders only a verified Blob URL and applies the public focal point', async () => {
    const revoke = vi.fn();
    coverApi.loadMarketplaceCover.mockResolvedValue({
      url: 'blob:marketplace/verified',
      type: 'image/png',
      revoke,
    });
    const target = document.createElement('div');
    document.body.appendChild(target);
    const covered = entry({
      cover: {
        url: 'https://publisher.example/assets/cover',
        sha256: 'a'.repeat(64),
        mimeType: 'image/png',
        focalPoint: { x: 0.15, y: 0.85 },
      },
    });
    const component = mount(MarketplaceScenarioCoverHarness as never, {
      target,
      props: { initial: covered, source },
    });
    cleanup = () => unmount(component);

    await vi.waitFor(() => expect(target.querySelector('[data-cover-image]')).not.toBeNull());
    const image = target.querySelector<HTMLImageElement>('[data-cover-image]')!;
    expect(image.getAttribute('src')).toBe('blob:marketplace/verified');
    expect(image.getAttribute('src')).not.toBe(covered.cover?.url);
    expect(image.style.objectPosition).toBe('15% 85%');
  });

  it('revokes stale and current Blob URLs across replacement races and unmount', async () => {
    const first = deferred<OwnedCoverObjectUrl | null>();
    const second = deferred<OwnedCoverObjectUrl | null>();
    const revokeFirst = vi.fn();
    const revokeSecond = vi.fn();
    coverApi.loadMarketplaceCover
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(MarketplaceScenarioCoverHarness as never, {
      target,
      props: {
        initial: entry({
          cover: {
            url: 'https://publisher.example/assets/a',
            sha256: 'a'.repeat(64),
            mimeType: 'image/png',
          },
        }),
        source,
      },
    }) as ReturnType<typeof mount> & { replace: (next: MarketplaceEntry) => void };
    cleanup = () => unmount(component);

    await vi.waitFor(() => expect(coverApi.loadMarketplaceCover).toHaveBeenCalledTimes(1));
    flushSync(() =>
      component.replace(
        entry({
          cover: {
            url: 'https://publisher.example/assets/b',
            sha256: 'b'.repeat(64),
            mimeType: 'image/webp',
          },
        })
      )
    );
    await vi.waitFor(() => expect(coverApi.loadMarketplaceCover).toHaveBeenCalledTimes(2));

    first.resolve({ url: 'blob:marketplace/stale', type: 'image/png', revoke: revokeFirst });
    second.resolve({ url: 'blob:marketplace/current', type: 'image/webp', revoke: revokeSecond });
    await vi.waitFor(() =>
      expect(target.querySelector<HTMLImageElement>('[data-cover-image]')?.src).toContain(
        'blob:marketplace/current'
      )
    );
    expect(target.innerHTML).not.toContain('blob:marketplace/stale');
    expect(revokeFirst).toHaveBeenCalledTimes(1);

    cleanup();
    cleanup = null;
    expect(revokeSecond).toHaveBeenCalledTimes(1);
  });
});
