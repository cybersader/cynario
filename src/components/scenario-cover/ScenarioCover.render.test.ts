import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario } from '@/types/scenario';
import type { OwnedCoverObjectUrl } from '@/lib/assets/cover';

const coverApi = vi.hoisted(() => ({
  resolveCoverImage: vi.fn(),
}));

vi.mock('@/lib/assets/cover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/assets/cover')>();
  return { ...actual, resolveCoverImage: coverApi.resolveCoverImage };
});

import ScenarioCoverHarness from './ScenarioCoverHarness.test.svelte';

const REF_A = `asset:sha256-${'a'.repeat(64)}` as const;
const REF_B = `asset:sha256-${'b'.repeat(64)}` as const;

function scenario(
  id: string,
  cover?: Scenario['meta']['cover']
): Pick<Scenario, 'id' | 'meta' | 'nodes'> {
  return {
    id,
    meta: {
      title: id,
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
      ...(cover ? { cover } : {}),
    },
    nodes: [
      {
        id: 'scene',
        type: 'node',
        position: { x: 0, y: 0 },
        data: { title: 'Scene', content: '', sceneMode: 'video', outputs: [] },
      },
    ],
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
  coverApi.resolveCoverImage.mockReset();
  document.body.innerHTML = '';
});

describe('ScenarioCover renderer', () => {
  it('renders the deterministic fallback without attempting a remote or raw URL', () => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioCoverHarness as never, {
      target,
      props: { initial: scenario('fallback-scenario') },
    });
    flushSync();
    cleanup = () => unmount(component);

    expect(target.querySelector('[data-cover-fallback]')).not.toBeNull();
    expect(target.querySelector('[data-scenario-cover]')?.getAttribute('data-cover-kind')).toBe(
      'fallback'
    );
    expect(target.querySelector('img')).toBeNull();
    expect(coverApi.resolveCoverImage).not.toHaveBeenCalled();
  });

  it('renders a resolved local cover as decorative and applies focal-point object-position', async () => {
    const revoke = vi.fn();
    coverApi.resolveCoverImage.mockResolvedValue({
      url: 'blob:cover/focal',
      type: 'image/png',
      revoke,
    });
    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioCoverHarness as never, {
      target,
      props: {
        initial: scenario('custom-scenario', {
          image: REF_A,
          focalPoint: { x: 0.2, y: 0.75 },
        }),
      },
    });
    cleanup = () => unmount(component);

    await vi.waitFor(() => expect(target.querySelector('[data-cover-image]')).not.toBeNull());
    const image = target.querySelector<HTMLImageElement>('[data-cover-image]')!;
    expect(image.getAttribute('alt')).toBe('');
    expect(image.style.objectPosition).toBe('20% 75%');
    expect(target.querySelector('[data-scenario-cover]')?.getAttribute('data-cover-kind')).toBe(
      'custom'
    );
  });

  it('cancels stale resolutions and revokes URLs on replacement and unmount', async () => {
    const first = deferred<OwnedCoverObjectUrl | null>();
    const second = deferred<OwnedCoverObjectUrl | null>();
    const revokeFirst = vi.fn();
    const revokeSecond = vi.fn();
    coverApi.resolveCoverImage.mockImplementation((ref: string) =>
      ref === REF_A ? first.promise : second.promise
    );

    const target = document.createElement('div');
    document.body.appendChild(target);
    const component = mount(ScenarioCoverHarness as never, {
      target,
      props: { initial: scenario('race-scenario', { image: REF_A }) },
    }) as ReturnType<typeof mount> & {
      replace: (next: Pick<Scenario, 'id' | 'meta' | 'nodes'>) => void;
    };
    cleanup = () => unmount(component);

    await vi.waitFor(() => expect(coverApi.resolveCoverImage).toHaveBeenCalledWith(REF_A));
    flushSync(() => component.replace(scenario('race-scenario', { image: REF_B })));
    await vi.waitFor(() => expect(coverApi.resolveCoverImage).toHaveBeenCalledWith(REF_B));

    first.resolve({ url: 'blob:cover/stale', type: 'image/png', revoke: revokeFirst });
    second.resolve({ url: 'blob:cover/current', type: 'image/webp', revoke: revokeSecond });

    await vi.waitFor(() =>
      expect(target.querySelector<HTMLImageElement>('[data-cover-image]')?.src).toContain(
        'blob:cover/current'
      )
    );
    expect(target.innerHTML).not.toContain('blob:cover/stale');
    expect(revokeFirst).toHaveBeenCalledTimes(1);

    cleanup();
    cleanup = null;
    expect(revokeSecond).toHaveBeenCalledTimes(1);
  });
});
