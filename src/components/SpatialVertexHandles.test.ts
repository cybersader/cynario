import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import SpatialVertexHandles from './SpatialVertexHandles.svelte';

let cleanup: (() => void) | null = null;
const geometry = {
  kind: 'polygon' as const,
  points: [
    { x: 0.1, y: 0.1 },
    { x: 0.8, y: 0.1 },
    { x: 0.4, y: 0.8 },
  ],
};

function render(onCommit = vi.fn()) {
  const target = document.createElement('div');
  target.style.width = '400px';
  target.style.height = '200px';
  document.body.appendChild(target);
  const component = mount(SpatialVertexHandles as never, {
    target,
    props: { geometry, minimumSpan: 0.03, label: 'Cabinet', onCommit },
  });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
  };
  return { target, onCommit };
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('SpatialVertexHandles', () => {
  it('keeps pointer movement local and commits exactly once when the drag settles', () => {
    const { target, onCommit } = render();
    const root = target.querySelector<HTMLElement>('[data-spatial-vertex-handles]')!;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 200,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });
    const handle = target.querySelector<HTMLButtonElement>('[data-spatial-vertex-index="0"]')!;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 7,
        button: 0,
        clientX: 40,
        clientY: 20,
      })
    );
    root.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 160, clientY: 80 })
    );
    root.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 200, clientY: 100 })
    );
    expect(onCommit).not.toHaveBeenCalled();

    root.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: 200, clientY: 100 })
    );
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith({
      kind: 'polygon',
      points: [
        { x: 0.5, y: 0.5 },
        { x: 0.8, y: 0.1 },
        { x: 0.4, y: 0.8 },
      ],
    });
  });

  it('reverts an in-flight pointer edit on Escape', () => {
    const { target, onCommit } = render();
    const root = target.querySelector<HTMLElement>('[data-spatial-vertex-handles]')!;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 200,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });
    const handle = target.querySelector<HTMLButtonElement>('[data-spatial-vertex-index="0"]')!;
    handle.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 3,
        button: 0,
        clientX: 40,
        clientY: 20,
      })
    );
    root.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 3, clientX: 200, clientY: 100 })
    );
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    root.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 3, clientX: 200, clientY: 100 })
    );
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('supports precise and accelerated Arrow-key nudging', () => {
    const { target, onCommit } = render();
    const handle = target.querySelector<HTMLButtonElement>('[data-spatial-vertex-index="0"]')!;
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    handle.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(onCommit.mock.calls[0]![0].points[0]).toEqual({ x: 0.101, y: 0.1 });
    expect(onCommit.mock.calls[1]![0].points[0]).toEqual({ x: 0.1, y: 0.11 });
  });
});
