import { writable } from 'svelte/store';
import type { ImageRegionV2, ImageSceneConfig, Output } from '@/types/scenario';
import { addOutput, removeOutput, updateNodeData, updateOutput } from '@/stores/scenarioStore';

/** Cross-tree bridge shared by the Image stage and its contributed Regions lens. */
export const selectedImageRegionId = writable<string | null>(null);

export function selectImageRegion(id: string | null): void {
  selectedImageRegionId.set(id);
}

export function createImageRegion(
  nodeId: string,
  geometry: ImageRegionV2['geometry'],
  label = 'New region'
): Output {
  return addOutput(nodeId, {
    type: 'button',
    label,
    presentations: { image: { v: 2, geometry } },
  });
}

export function renameImageRegion(nodeId: string, outputId: string, label: string): void {
  updateOutput(nodeId, outputId, { label });
}

export function updateImageRegionGeometry(
  nodeId: string,
  output: Output,
  geometry: ImageRegionV2['geometry']
): void {
  updateOutput(nodeId, output.id, {
    presentations: {
      ...output.presentations,
      image: { v: 2, geometry },
    },
  });
}

export function deleteImageRegion(nodeId: string, outputId: string): void {
  removeOutput(nodeId, outputId);
  selectedImageRegionId.update((selected) => (selected === outputId ? null : selected));
}

export function updateImageSceneConfig(nodeId: string, image: ImageSceneConfig | undefined): void {
  updateNodeData(nodeId, { image });
}
