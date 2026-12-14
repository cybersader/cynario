import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { getNodeOutputs, type Scenario } from '@/types/scenario';
import { activeConfirm } from '@/stores/confirmStore';
import { currentScenario } from '@/stores/scenarioStore';
import { clearHistory, historyStore, undo } from '@/stores/historyStore';
import { selectedImageRegionId } from '@/lib/image/imageEditing';
import { selectedRegionId } from '@/lib/video/regionEditing';
import {
  deleteRegionTarget,
  duplicateRegionTarget,
  reconcileRegionSelection,
} from './regionActions';

function fixture(): Scenario {
  return {
    id: 'spatial-actions',
    version: '3.0',
    meta: {
      title: 'Spatial actions',
      created: '2026-01-01T00:00:00.000Z',
      modified: '2026-01-01T00:00:00.000Z',
    },
    startNodeId: 'image',
    nodes: [
      {
        id: 'image',
        type: 'start',
        position: { x: 0, y: 0 },
        data: {
          title: 'Image',
          content: '',
          sceneMode: 'image',
          outputs: [
            {
              id: 'image-region',
              type: 'button',
              label: 'Cabinet',
              presentations: {
                image: {
                  v: 2,
                  geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
                },
              },
            },
          ],
        },
      },
      {
        id: 'video',
        type: 'node',
        position: { x: 0, y: 100 },
        data: {
          title: 'Video',
          content: '',
          sceneMode: 'video',
          video: { src: '/fixture.mp4' },
          outputs: [
            {
              id: 'video-region',
              type: 'area',
              label: 'Console',
              presentations: {
                video: {
                  v: 1,
                  geometry: {
                    kind: 'polygon',
                    points: [
                      { x: 0.1, y: 0.2 },
                      { x: 0.4, y: 0.2 },
                      { x: 0.4, y: 0.45 },
                      { x: 0.1, y: 0.45 },
                    ],
                  },
                  start: 4,
                  end: 12,
                  pause: true,
                  reveal: 'hover',
                  color: 0,
                },
              },
            },
          ],
        },
      },
      {
        id: 'destination',
        type: 'outcome',
        position: { x: 300, y: 0 },
        data: { title: 'Done', content: '', outputs: [] },
      },
    ],
    edges: [
      {
        id: 'image-edge',
        source: 'image',
        sourceHandle: 'image-region',
        target: 'destination',
      },
    ],
  };
}

beforeEach(() => {
  currentScenario.set(fixture());
  clearHistory();
});

afterEach(() => {
  activeConfirm.set(null);
  currentScenario.set(null);
  selectedImageRegionId.set(null);
  selectedRegionId.set(null);
  clearHistory();
});

describe('shared region actions', () => {
  it('duplicates only Image presentation data with a fresh id, offset, and no Path', async () => {
    const id = await duplicateRegionTarget({
      nodeId: 'image',
      outputId: 'image-region',
      mediaKind: 'image',
    });

    expect(id).toBeTruthy();
    const scenario = get(currentScenario)!;
    const outputs = getNodeOutputs(scenario.nodes.find((node) => node.id === 'image')!);
    const duplicate = outputs.find((output) => output.id === id)!;
    expect(duplicate.id).not.toBe('image-region');
    expect(duplicate.label).toBe('Cabinet copy');
    expect(duplicate.presentations?.image?.geometry).toEqual({
      kind: 'rect',
      x: 0.12,
      y: 0.22,
      width: 0.3,
      height: 0.4,
    });
    expect(scenario.edges).toHaveLength(1);
    expect(scenario.edges.some((edge) => edge.sourceHandle === id)).toBe(false);
    expect(get(selectedImageRegionId)).toBe(id);
    expect(get(historyStore).undoStack.at(-1)?.type).toBe('output:add');
  });

  it('duplicates Video presentation timing with a fresh least-used color and no Path', async () => {
    const id = await duplicateRegionTarget({
      nodeId: 'video',
      outputId: 'video-region',
      mediaKind: 'video',
    });

    const scenario = get(currentScenario)!;
    const duplicate = getNodeOutputs(scenario.nodes.find((node) => node.id === 'video')!).find(
      (output) => output.id === id
    )!;
    expect(duplicate.presentations?.video).toMatchObject({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.12, y: 0.22 },
          { x: 0.42, y: 0.22 },
          { x: 0.42, y: 0.47 },
          { x: 0.12, y: 0.47 },
        ],
      },
      start: 4,
      end: 12,
      pause: true,
      reveal: 'hover',
      color: 1,
    });
    expect(scenario.edges.some((edge) => edge.sourceHandle === id)).toBe(false);
    expect(get(selectedRegionId)).toBe(id);
  });

  it('confirms connected deletion, removes the Path, and restores both through undo', async () => {
    const deletion = deleteRegionTarget({
      nodeId: 'image',
      outputId: 'image-region',
      mediaKind: 'image',
    });
    const confirm = get(activeConfirm);
    expect(confirm?.title).toBe('Delete connected region?');
    expect(confirm?.message).toContain('Path and the Rules/effects');
    confirm?.resolve(true);
    expect(await deletion).toBe(true);

    expect(get(currentScenario)?.edges).toHaveLength(0);
    expect(
      get(currentScenario) &&
        getNodeOutputs(get(currentScenario)!.nodes[0]).some(
          (output) => output.id === 'image-region'
        )
    ).toBe(false);

    undo();
    expect(get(currentScenario)?.edges.map((edge) => edge.id)).toEqual(['image-edge']);
    expect(
      get(currentScenario) &&
        getNodeOutputs(get(currentScenario)!.nodes[0]).some(
          (output) => output.id === 'image-region'
        )
    ).toBe(true);
  });

  it('clears a transient selected duplicate after undo removes its Output', async () => {
    const id = await duplicateRegionTarget({
      nodeId: 'video',
      outputId: 'video-region',
      mediaKind: 'video',
    });
    expect(get(selectedRegionId)).toBe(id);

    undo();
    reconcileRegionSelection(
      get(currentScenario)!.nodes.find((node) => node.id === 'video')!,
      'video'
    );
    expect(get(selectedRegionId)).toBeNull();
  });
});
