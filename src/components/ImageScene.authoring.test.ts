import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { ImageSceneConfig } from '@/types/scenario';
import type { ResolvedImageScene } from '@/lib/image/imageScene';
import ImageScene from './ImageScene.svelte';

let cleanup: (() => void) | null = null;
const config: ImageSceneConfig = {
  v: 1,
  src: `asset:sha256-${'a'.repeat(64)}`,
  accessibility: { kind: 'described', description: 'A portrait control panel.' },
};
const resolved: ResolvedImageScene = {
  url: 'blob:image-scene',
  type: 'image/png',
  width: 800,
  height: 1200,
  revoke: vi.fn(),
};

function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ImageScene as never, { target, props });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
  vi.restoreAllMocks();
});

describe('ImageScene authoring', () => {
  it('fits the stage to intrinsic portrait ratio and exposes stable spatial authoring tools', () => {
    const target = render({
      mode: 'edit',
      config,
      resolved,
      authoringViewportWidth: 800,
      authoringViewportHeight: 500,
    });
    const stage = target.querySelector<HTMLElement>('[data-image-stage]')!;
    expect(stage.dataset.intrinsicWidth).toBe('800');
    expect(stage.dataset.intrinsicHeight).toBe('1200');
    expect(Number.parseFloat(stage.style.width)).toBeCloseTo(285.33, 1);
    expect(Number.parseFloat(stage.style.height)).toBeCloseTo(428, 1);
    expect(target.textContent).toContain('Browse');
    expect(target.textContent).toContain('Rectangle');
    expect(target.textContent).toContain('Polygon');
    expect(target.textContent).toContain('Lasso');
    expect(target.textContent).toContain('Manage regions');
    expect(target.querySelector('img')?.getAttribute('alt')).toBe('A portrait control panel.');
    expect(stage.matches('[data-image-media-plane]')).toBe(true);
    expect(stage.parentElement?.matches('[data-image-stage-shell]')).toBe(true);
    expect(stage.querySelector('[data-image-stage-raster]')).not.toBeNull();
    expect(stage.querySelector('[data-spatial-region-overlay]')).not.toBeNull();

    const before = { width: stage.style.width, height: stage.style.height };
    const draw = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Rectangle'
    )!;
    draw.click();
    flushSync();
    expect({ width: stage.style.width, height: stage.style.height }).toEqual(before);
    expect(target.querySelector<HTMLDetailsElement>('[data-image-source-editor]')?.open).toBe(
      false
    );
  });

  it('requires an explicit accessibility declaration before a chosen file can commit', () => {
    const target = render({ mode: 'edit', config: null, resolved: null });
    expect(target.querySelector<HTMLDetailsElement>('[data-image-source-editor]')?.open).toBe(true);
    const file = new File(['png'], 'scene.png', { type: 'image/png' });
    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    const commit = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Use this image')
    )!;
    expect(commit.disabled).toBe(true);
    const decorative = target.querySelector<HTMLInputElement>('input[value="decorative"]')!;
    decorative.click();
    flushSync();
    expect(commit.disabled).toBe(false);
  });

  it('keeps manually opened image details open while choosing a replacement file', () => {
    const target = render({ mode: 'edit', config, resolved });
    const details = target.querySelector<HTMLDetailsElement>('[data-image-source-editor]')!;
    expect(details.open).toBe(false);

    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    flushSync();

    const file = new File(['png'], 'replacement.png', { type: 'image/png' });
    const input = target.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();

    expect(details.open).toBe(true);
    expect(target.textContent).toContain('replacement.png');
    expect(target.querySelector<HTMLInputElement>('input[value="decorative"]')).not.toBeNull();
  });

  it('renders missing-image fallback while preserving the source editor', () => {
    const target = render({ mode: 'edit', config, resolved: null, resolving: false });
    expect(target.textContent).toContain('This image is unavailable on this device');
    expect(target.textContent).toContain('regions remain ordinary choices below');
    expect(target.querySelector('[data-image-source-editor]')).not.toBeNull();
  });
});
