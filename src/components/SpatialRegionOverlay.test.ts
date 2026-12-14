import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import { get } from 'svelte/store';
import type { Output } from '@/types/scenario';
import { regionActionMenu } from '@/lib/spatial/regionActions';
import SpatialRegionOverlay from './SpatialRegionOverlay.svelte';

let cleanup: (() => void) | null = null;
function render(props: Record<string, unknown>) {
  const target = document.createElement('div');
  target.style.width = '400px';
  target.style.height = '200px';
  target.style.position = 'relative';
  document.body.appendChild(target);
  const component = mount(SpatialRegionOverlay as never, { target, props });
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
  regionActionMenu.set(null);
  vi.restoreAllMocks();
});

const output: Output = { id: 'hotspot-1', type: 'button', label: 'Open cabinet' };
const region = {
  v: 2 as const,
  geometry: { kind: 'rect' as const, x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
};

describe('SpatialRegionOverlay', () => {
  it('renders native gated buttons in Output order and delegates only enabled activation', () => {
    const advanceVia = vi.fn();
    const target = render({
      mode: 'play',
      advanceVia,
      hotspots: [
        { output, gate: { visible: true, enabled: true }, region },
        {
          output: { id: 'disabled', type: 'button', label: 'Locked panel' },
          gate: { visible: true, enabled: false, reason: 'Need badge' },
          region: { ...region, geometry: { ...region.geometry, x: 0.5 } },
        },
      ],
    });
    const buttons = [...target.querySelectorAll<HTMLButtonElement>('button[data-image-region-id]')];
    expect(buttons.map((button) => button.dataset.imageRegionId)).toEqual([
      'hotspot-1',
      'disabled',
    ]);
    buttons[0].click();
    buttons[1].click();
    expect(advanceVia).toHaveBeenCalledOnce();
    expect(advanceVia).toHaveBeenCalledWith(output);
    expect(buttons[1].getAttribute('aria-disabled')).toBe('true');
    expect(buttons[1].getAttribute('aria-describedby')).toBeTruthy();
    expect(target.textContent).toContain('Need badge');
  });

  it('projects polygon paint and native hit clipping from the same normalized points', () => {
    const advanceVia = vi.fn();
    const polygon = {
      v: 2 as const,
      geometry: {
        kind: 'polygon' as const,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.4, y: 0.8 },
        ],
      },
    };
    const target = render({
      mode: 'play',
      advanceVia,
      hotspots: [{ output, gate: { visible: true, enabled: true }, region: polygon }],
    });
    const button = target.querySelector<HTMLButtonElement>(
      'button[data-image-region-id="hotspot-1"]'
    )!;
    expect(button.style.clipPath).toBe('polygon(0% 0%, 100% 0%, 42.857143% 100%)');
    expect(button.style.left).toBe('10%');
    expect(button.style.width).toBe('70%');
    expect(target.querySelector('polygon')?.getAttribute('points')).toBe('10,20 80,20 40,80');
    button.click();
    expect(advanceVia).toHaveBeenCalledWith(output);
  });

  it('exposes shared keyboard vertex handles for the selected polygon in Browse', () => {
    const onUpdateRegion = vi.fn();
    const polygon = {
      v: 2 as const,
      geometry: {
        kind: 'polygon' as const,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.4, y: 0.8 },
        ],
      },
    };
    const target = render({
      mode: 'edit',
      authoringTool: 'browse',
      selectedId: output.id,
      onUpdateRegion,
      hotspots: [{ output, gate: { visible: true, enabled: true }, region: polygon }],
    });
    const handles = target.querySelectorAll<HTMLButtonElement>('[data-spatial-vertex-index]');
    expect(handles).toHaveLength(3);
    handles[0].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
    );
    expect(onUpdateRegion).toHaveBeenCalledWith(output.id, {
      kind: 'polygon',
      points: [
        { x: 0.101, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.4, y: 0.8 },
      ],
    });
  });

  it('renders a deterministic accessible reason when a disabled gate omits one', () => {
    const target = render({
      mode: 'play',
      hotspots: [{ output, gate: { visible: true, enabled: false }, region }],
    });
    const button = target.querySelector<HTMLButtonElement>(
      'button[data-image-region-id="hotspot-1"]'
    )!;
    const describedBy = button.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(target.querySelector(`#${describedBy}`)?.textContent).toBe(
      'This choice is unavailable until its requirement is met.'
    );
  });

  it('never renders a gate-hidden hotspot even if a caller passes one', () => {
    const target = render({
      mode: 'play',
      hotspots: [{ output, gate: { visible: false, enabled: false }, region }],
    });
    expect(target.querySelector('button[data-image-region-id="hotspot-1"]')).toBeNull();
  });

  it('opens the shared authoring menu from right-click and the Context Menu key', () => {
    const onSelectRegion = vi.fn();
    const target = render({
      mode: 'edit',
      nodeId: 'image-node',
      onSelectRegion,
      hotspots: [{ output, gate: { visible: true, enabled: true }, region }],
    });
    const button = target.querySelector<HTMLButtonElement>(
      'button[data-image-region-id="hotspot-1"]'
    )!;

    button.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 90 })
    );
    expect(onSelectRegion).toHaveBeenCalledWith('hotspot-1');
    expect(get(regionActionMenu)?.target).toEqual({
      nodeId: 'image-node',
      outputId: 'hotspot-1',
      mediaKind: 'image',
    });

    regionActionMenu.set(null);
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true }));
    expect(get(regionActionMenu)?.target.outputId).toBe('hotspot-1');
  });

  it('normalizes desktop rectangle drawing to the exact overlay box', () => {
    const onCreateRegion = vi.fn();
    const target = render({ mode: 'edit', authoringTool: 'rectangle', onCreateRegion });
    const overlay = target.querySelector<HTMLElement>('[data-spatial-region-overlay]')!;
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 500,
      bottom: 250,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        button: 0,
        clientX: 140,
        clientY: 70,
      })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: 300, clientY: 170 })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: 300, clientY: 170 })
    );
    expect(onCreateRegion).toHaveBeenCalledWith({
      kind: 'rect',
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.5,
    });
  });

  it('cancels an interrupted drawing gesture without creating a region', () => {
    const onCreateRegion = vi.fn();
    const target = render({ mode: 'edit', authoringTool: 'rectangle', onCreateRegion });
    const overlay = target.querySelector<HTMLElement>('[data-spatial-region-overlay]')!;
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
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
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 7,
        button: 0,
        clientX: 40,
        clientY: 20,
      })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointermove', {
        bubbles: true,
        pointerId: 7,
        clientX: 240,
        clientY: 120,
      })
    );
    overlay.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 7 }));
    expect(onCreateRegion).not.toHaveBeenCalled();
    expect(target.querySelector('[data-image-region-draft]')).toBeNull();
  });

  it('supports deliberate touch drawing while the rectangle tool is armed', () => {
    const onCreateRegion = vi.fn();
    const target = render({ mode: 'edit', authoringTool: 'rectangle', onCreateRegion });
    const overlay = target.querySelector<HTMLElement>('[data-spatial-region-overlay]')!;
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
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
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'touch',
        clientX: 40,
        clientY: 20,
      })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 1,
        pointerType: 'touch',
        clientX: 200,
        clientY: 100,
      })
    );
    expect(onCreateRegion).toHaveBeenCalledWith({
      kind: 'rect',
      x: 0.1,
      y: 0.1,
      width: 0.4,
      height: 0.4,
    });
  });

  it('builds a click-point polygon with visible undo, finish, cancel, and keyboard controls', () => {
    const onCreateRegion = vi.fn();
    const target = render({ mode: 'edit', authoringTool: 'polygon', onCreateRegion });
    const overlay = target.querySelector<HTMLElement>('[data-spatial-region-overlay]')!;
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 500,
      bottom: 250,
      width: 400,
      height: 200,
      toJSON: () => ({}),
    });

    for (const [clientX, clientY] of [
      [140, 70],
      [420, 70],
      [260, 210],
    ]) {
      overlay.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          pointerId: 1,
          button: 0,
          clientX,
          clientY,
        })
      );
    }
    flushSync();

    expect(target.querySelector('[data-image-polygon-draft]')).not.toBeNull();
    expect(target.querySelector('[data-polygon-draft-controls]')?.textContent).toContain(
      '3/64 points'
    );
    expect(target.textContent).toContain('Undo point');
    expect(target.textContent).toContain('Finish polygon');
    expect(target.textContent).toContain('Cancel');

    overlay.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    );
    expect(onCreateRegion).toHaveBeenCalledWith({
      kind: 'polygon',
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.8, y: 0.1 },
        { x: 0.4, y: 0.8 },
      ],
    });
  });

  it('undoes and cancels a point-polygon draft without persisting it', () => {
    const onCreateRegion = vi.fn();
    const target = render({ mode: 'edit', authoringTool: 'polygon', onCreateRegion });
    const overlay = target.querySelector<HTMLElement>('[data-spatial-region-overlay]')!;
    vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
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
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 40, clientY: 20 })
    );
    overlay.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: 200, clientY: 20 })
    );
    flushSync();
    overlay.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
    );
    flushSync();
    expect(target.querySelector('[data-polygon-draft-controls]')?.textContent).toContain(
      '1/64 points'
    );

    overlay.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    flushSync();
    expect(target.querySelector('[data-polygon-draft-controls]')).toBeNull();
    expect(onCreateRegion).not.toHaveBeenCalled();
  });
});
