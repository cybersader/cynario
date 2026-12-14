import { afterEach, describe, expect, it } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { get } from 'svelte/store';
import { currentScenario } from '@/stores/scenarioStore';
import { regionActionMenu, regionFocusRequest } from '@/lib/spatial/regionActions';
import { selectedImageRegionId } from '@/lib/image/imageEditing';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import { SCHEMA_VERSION } from '@/types/schemaVersion';
import ImageRegionsLens from './ImageRegionsLens.svelte';

let cleanup: (() => void) | null = null;
function scenario(): Scenario {
  return {
    id: 'scenario',
    version: SCHEMA_VERSION,
    meta: {
      title: 'Image test',
      created: new Date(0).toISOString(),
      modified: new Date(0).toISOString(),
    },
    startNodeId: 'node',
    nodes: [
      {
        id: 'node',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Inspect',
          content: '',
          sceneMode: 'image',
          outputs: [
            {
              id: 'valid',
              type: 'button',
              label: 'Cabinet',
              presentations: {
                image: {
                  v: 2,
                  geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                },
              },
            },
            {
              id: 'broken',
              type: 'button',
              label: 'Broken choice',
              presentations: {
                image: { v: 2, geometry: { kind: 'rect', x: 0.9, y: 0, width: 0.2, height: 0.2 } },
              },
            },
          ],
        },
      },
    ],
    edges: [],
  };
}

function render() {
  currentScenario.set(scenario());
  const target = document.createElement('div');
  document.body.appendChild(target);
  const component = mount(ImageRegionsLens as never, { target, props: { nodeId: 'node' } });
  flushSync();
  cleanup = () => {
    unmount(component);
    target.remove();
    currentScenario.set(null);
    regionActionMenu.set(null);
    regionFocusRequest.set(null);
    selectedImageRegionId.set(null);
  };
  return target;
}

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('ImageRegionsLens', () => {
  it('shows label, four numeric percentage fields, actions, and ordinary lens guidance', () => {
    const target = render();
    expect(target.textContent).toContain('Use Paths for destinations and Rules for visibility');
    expect(target.querySelector('input[aria-label="Region label"]')).not.toBeNull();
    expect(target.querySelectorAll('input[type="number"]')).toHaveLength(4);
    expect(target.querySelector('button[aria-label^="Actions for region"]')).not.toBeNull();
  });

  it('keeps native context menus on editable fields and restores card focus safely', () => {
    const target = render();
    const input = target.querySelector<HTMLInputElement>('input[aria-label="Region label"]')!;
    const inputMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    input.dispatchEvent(inputMenu);
    expect(inputMenu.defaultPrevented).toBe(false);
    expect(get(regionActionMenu)).toBeNull();

    const row = target.querySelector<HTMLElement>('[data-image-region-row="valid"]')!;
    expect(row.tabIndex).toBe(-1);
    const rowMenu = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 20,
      clientY: 30,
    });
    row.dispatchEvent(rowMenu);
    expect(rowMenu.defaultPrevented).toBe(true);
    expect(get(regionActionMenu)?.trigger).toBe(row);
  });

  it('consumes a one-shot focus request after revealing the requested label', async () => {
    const target = render();
    regionFocusRequest.set({ nodeId: 'node', outputId: 'valid', mediaKind: 'image', nonce: 7 });
    flushSync();
    await tick();
    flushSync();
    expect(document.activeElement).toBe(
      target.querySelector<HTMLInputElement>('input[aria-label="Region label"]')
    );
    expect(get(regionFocusRequest)).toBeNull();
  });

  it('creates a centered polygon without pointer input and selects it for editing', () => {
    const target = render();
    const add = [...target.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Add polygon'
    )!;
    add.click();
    flushSync();

    const value = get(currentScenario)!;
    const node = value.nodes.find((candidate) => candidate.id === 'node')!;
    const created = getNodeOutputs(node).at(-1)!;
    expect(created.label).toBe('New polygon');
    expect(created.presentations?.image).toEqual({
      v: 2,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.5, y: 0.3 },
          { x: 0.7, y: 0.68 },
          { x: 0.3, y: 0.68 },
        ],
      },
    });
    expect(get(selectedImageRegionId)).toBe(created.id);
    expect(target.querySelector('[data-polygon-vertex-editor]')).not.toBeNull();
  });

  it('surfaces invalid presentation cleanup without deleting the Output itself', () => {
    const target = render();
    expect(target.textContent).toContain('Invalid presentations');
    expect(target.textContent).toContain('falls back to an ordinary button');
    const cleanupButton = [...target.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('Remove geometry')
    )!;
    cleanupButton.click();
    flushSync();
    expect(target.textContent).not.toContain('Invalid presentations');
  });
});
