import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import type { ImageSceneConfig, Output } from '@/types/scenario';
import type { ResolvedImageScene } from '@/lib/image/imageScene';
import ImageScene from './ImageScene.svelte';

let cleanup: (() => void) | null = null;
const output: Output = { id: 'door', type: 'button', label: 'Open door' };
const config: ImageSceneConfig = {
  v: 1,
  src: `asset:sha256-${'b'.repeat(64)}`,
  accessibility: { kind: 'decorative' },
};
const resolved: ResolvedImageScene = {
  url: 'blob:image-play',
  type: 'image/webp',
  width: 1600,
  height: 900,
  revoke: vi.fn(),
};
const region = {
  v: 1 as const,
  geometry: { kind: 'rect' as const, x: 0.2, y: 0.1, width: 0.3, height: 0.4 },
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
});

describe('ImageScene playback', () => {
  it('uses decorative alt and activates through the supplied original Output callback', () => {
    const advanceVia = vi.fn();
    const target = render({
      mode: 'play',
      config,
      resolved,
      hotspots: [{ output, gate: { visible: true, enabled: true }, region }],
      advanceVia,
    });
    expect(target.querySelector('img')?.getAttribute('alt')).toBe('');
    target.querySelector<HTMLButtonElement>('button[data-image-region-id="door"]')!.click();
    expect(advanceVia).toHaveBeenCalledWith(output);
    expect(target.querySelector('[data-image-authoring-toolbar]')).toBeNull();
    expect(target.querySelector('[data-image-source-editor]')).toBeNull();
  });

  it('uses the configured description as alt text', () => {
    const target = render({
      mode: 'play',
      config: {
        ...config,
        accessibility: { kind: 'described', description: 'A labelled equipment rack.' },
      },
      resolved,
      hotspots: [],
    });
    expect(target.querySelector('img')?.getAttribute('alt')).toBe('A labelled equipment rack.');
  });

  it('natively disables a presenter-locked hotspot', () => {
    const advanceVia = vi.fn();
    const target = render({
      mode: 'play',
      config,
      resolved,
      interactionLocked: true,
      hotspots: [{ output, gate: { visible: true, enabled: true }, region }],
      advanceVia,
    });
    const hotspot = target.querySelector<HTMLButtonElement>('button[data-image-region-id="door"]')!;
    expect(hotspot.disabled).toBe(true);
    expect(hotspot.getAttribute('aria-disabled')).toBe('true');
    hotspot.click();
    expect(advanceVia).not.toHaveBeenCalled();
  });

  it('keeps a disabled hotspot native, described, and inert', () => {
    const advanceVia = vi.fn();
    const target = render({
      mode: 'play',
      config,
      resolved,
      hotspots: [
        { output, gate: { visible: true, enabled: false, reason: 'Find the key first' }, region },
      ],
      advanceVia,
    });
    const hotspot = target.querySelector<HTMLButtonElement>('button[data-image-region-id="door"]')!;
    expect(hotspot.getAttribute('aria-disabled')).toBe('true');
    expect(hotspot.getAttribute('aria-describedby')).toBeTruthy();
    hotspot.click();
    expect(advanceVia).not.toHaveBeenCalled();
    expect(target.textContent).toContain('Find the key first');
  });
});
