import { get } from 'svelte/store';
import { beforeEach, expect, it, vi } from 'vitest';

const operations = vi.hoisted(() => ({
  addOutput: vi.fn((_nodeId, output) => ({ id: 'new', ...output })),
  removeOutput: vi.fn(),
  updateNodeData: vi.fn(),
  updateOutput: vi.fn(),
}));
vi.mock('@/stores/scenarioStore', () => operations);

import {
  createImageRegion,
  deleteImageRegion,
  renameImageRegion,
  selectedImageRegionId,
  selectImageRegion,
  updateImageRegionGeometry,
  updateImageSceneConfig,
} from './imageEditing';

beforeEach(() => {
  vi.clearAllMocks();
  selectedImageRegionId.set(null);
});

it('delegates create, rename, geometry, config, and delete to canonical store operations', () => {
  const geometry = { kind: 'rect' as const, x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
  createImageRegion('node', geometry, 'Inspect');
  expect(operations.addOutput).toHaveBeenCalledWith('node', {
    type: 'button',
    label: 'Inspect',
    presentations: { image: { v: 2, geometry } },
  });

  renameImageRegion('node', 'out', 'Renamed');
  expect(operations.updateOutput).toHaveBeenCalledWith('node', 'out', { label: 'Renamed' });

  updateImageRegionGeometry(
    'node',
    {
      id: 'out',
      presentations: {
        image: { v: 2, geometry },
        futureMode: { v: 1, placement: 'preserve-me' },
      } as never,
      metadata: { future: true },
    },
    { ...geometry, x: 0.2 }
  );
  expect(operations.updateOutput).toHaveBeenLastCalledWith('node', 'out', {
    presentations: {
      futureMode: { v: 1, placement: 'preserve-me' },
      image: { v: 2, geometry: { ...geometry, x: 0.2 } },
    },
  });

  const image = {
    v: 1 as const,
    src: `asset:sha256-${'a'.repeat(64)}` as const,
    accessibility: { kind: 'decorative' as const },
  };
  updateImageSceneConfig('node', image);
  expect(operations.updateNodeData).toHaveBeenCalledWith('node', { image });
  updateImageSceneConfig('node', undefined);
  expect(operations.updateNodeData).toHaveBeenLastCalledWith('node', { image: undefined });

  selectImageRegion('out');
  deleteImageRegion('node', 'out');
  expect(operations.removeOutput).toHaveBeenCalledWith('node', 'out');
  expect(get(selectedImageRegionId)).toBeNull();
});
