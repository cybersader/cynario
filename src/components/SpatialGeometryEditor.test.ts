import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import SpatialGeometryEditor from './SpatialGeometryEditor.svelte';

let cleanup: (() => void) | null = null;

function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(SpatialGeometryEditor as never, { target, props });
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

describe('SpatialGeometryEditor', () => {
  it('commits a valid rectangle percentage edit and rejects an overflowing edge', () => {
    const onCommit = vi.fn();
    const target = render({
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      minimumSpan: 0.03,
      label: 'Cabinet',
      onCommit,
    });
    const x = target.querySelector<HTMLInputElement>('input[aria-label="x percentage: Cabinet"]')!;
    x.value = '20';
    x.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onCommit).toHaveBeenCalledWith({
      kind: 'rect',
      x: 0.2,
      y: 0.2,
      width: 0.3,
      height: 0.4,
    });

    const width = target.querySelector<HTMLInputElement>(
      'input[aria-label="width percentage: Cabinet"]'
    )!;
    width.value = '95';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(target.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });

  it('edits polygon points and exposes bounded insert/remove controls', () => {
    const onCommit = vi.fn();
    const target = render({
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.5, y: 0.8 },
        ],
      },
      minimumSpan: 0.03,
      label: 'Console',
      onCommit,
    });
    expect(target.querySelector('[data-polygon-vertex-editor]')?.textContent).toContain('3/64');
    expect(target.querySelectorAll('input[type="number"]')).toHaveLength(6);
    expect(
      [...target.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove vertex"]')].every(
        (button) => button.disabled
      )
    ).toBe(true);

    const x = target.querySelector<HTMLInputElement>(
      'input[aria-label="Vertex 1 X percentage: Console"]'
    )!;
    x.value = '25';
    x.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onCommit).toHaveBeenCalledWith({
      kind: 'polygon',
      points: [
        { x: 0.25, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.5, y: 0.8 },
      ],
    });

    target.querySelector<HTMLButtonElement>('button[aria-label="Insert vertex after 1"]')!.click();
    expect(onCommit.mock.calls.at(-1)?.[0]).toEqual({
      kind: 'polygon',
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.5, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.5, y: 0.8 },
      ],
    });
  });

  it('removes a polygon point only while at least three remain', () => {
    const onCommit = vi.fn();
    const target = render({
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.8, y: 0.8 },
          { x: 0.2, y: 0.8 },
        ],
      },
      minimumSpan: 0.03,
      onCommit,
    });
    const remove = target.querySelector<HTMLButtonElement>('button[aria-label="Remove vertex 2"]')!;
    expect(remove.disabled).toBe(false);
    remove.click();
    expect(onCommit).toHaveBeenCalledWith({
      kind: 'polygon',
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
    });
  });
});
