import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { Scenario, ScenarioCover } from '@/types/scenario';

const coverApi = vi.hoisted(() => ({
  putCoverImage: vi.fn(),
  resolveCoverImage: vi.fn(),
}));

vi.mock('@/lib/assets/cover', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/assets/cover')>();
  return {
    ...actual,
    putCoverImage: coverApi.putCoverImage,
    resolveCoverImage: coverApi.resolveCoverImage,
  };
});

import ScenarioCoverEditor from './ScenarioCoverEditor.svelte';

const REF = `asset:sha256-${'c'.repeat(64)}` as const;

function scenario(cover?: ScenarioCover): Pick<Scenario, 'id' | 'meta' | 'nodes'> {
  return {
    id: 'editor-scenario',
    meta: {
      title: 'Editor scenario',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
      ...(cover ? { cover } : {}),
    },
    nodes: [],
  };
}

function selectFile(input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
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
  coverApi.putCoverImage.mockReset();
  coverApi.resolveCoverImage.mockReset();
  document.body.innerHTML = '';
});

function mountEditor(
  initial: Pick<Scenario, 'id' | 'meta' | 'nodes'>,
  onupdate = vi.fn<(cover: ScenarioCover | undefined) => void>()
) {
  coverApi.resolveCoverImage.mockResolvedValue(null);
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ScenarioCoverEditor as never, {
    target,
    props: { scenario: initial, onupdate },
  });
  cleanup = () => unmount(component);
  flushSync();
  return { target, onupdate };
}

describe('ScenarioCoverEditor', () => {
  it('offers local upload only and surfaces rejection after a clear loading state', async () => {
    const pending = deferred<{ error: string; code: 'invalid' }>();
    coverApi.putCoverImage.mockReturnValue(pending.promise);
    const { target, onupdate } = mountEditor(scenario());
    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;

    expect(target.querySelector('input[type="url"]')).toBeNull();
    expect(input.accept).toBe('image/png,image/jpeg,image/webp,image/avif');

    selectFile(input, new File(['not-an-image'], 'cover.svg', { type: 'image/svg+xml' }));
    await vi.waitFor(() => expect(target.textContent).toContain('Checking and storing locally…'));
    expect(input.disabled).toBe(true);

    pending.resolve({ error: 'Cover images must be passive raster files.', code: 'invalid' });
    await vi.waitFor(() =>
      expect(target.querySelector('[role="alert"]')?.textContent).toContain('passive raster')
    );
    expect(input.disabled).toBe(false);
    expect(target.textContent).toContain('Upload image');
    expect(onupdate).not.toHaveBeenCalled();
  });

  it('emits the canonical local ref and preserves the existing focal point on replacement', async () => {
    coverApi.putCoverImage.mockResolvedValue({
      ref: REF,
      hash: 'c'.repeat(64),
      size: 8,
      stored: 'created',
    });
    const { target, onupdate } = mountEditor(
      scenario({ image: `asset:sha256-${'a'.repeat(64)}`, focalPoint: { x: 0.2, y: 0.8 } })
    );
    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;

    selectFile(input, new File(['png'], 'cover.png', { type: 'image/png' }));
    await vi.waitFor(() =>
      expect(onupdate).toHaveBeenCalledWith({ image: REF, focalPoint: { x: 0.2, y: 0.8 } })
    );
    expect(input.value).toBe('');
  });

  it('removes the metadata cover through the update callback', () => {
    const { target, onupdate } = mountEditor(scenario({ image: REF }));
    const remove = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Remove'
    )!;

    remove.click();
    flushSync();
    expect(onupdate).toHaveBeenCalledWith(undefined);
  });

  it('progressively discloses crop controls and emits normalized focal-point updates', () => {
    const { target, onupdate } = mountEditor(
      scenario({ image: REF, focalPoint: { x: 0.5, y: 0.8 } })
    );
    const details = target.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('Adjust crop focus');

    details.open = true;
    const horizontal = target.querySelector<HTMLInputElement>(
      'input[aria-label="Cover horizontal focal point"]'
    )!;
    horizontal.value = '25';
    horizontal.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    expect(onupdate).toHaveBeenCalledWith({ image: REF, focalPoint: { x: 0.25, y: 0.8 } });
  });
});
