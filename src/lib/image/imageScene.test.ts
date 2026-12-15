import { describe, expect, it, vi } from 'vitest';
import type { Output, ScenarioNode } from '@/types/scenario';

const stores = vi.hoisted(() => ({ putAsset: vi.fn() }));
vi.mock('@/lib/assets/assetStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/assets/assetStore')>()),
  putAsset: stores.putAsset,
}));

import { imageConfigFor, imageRegionFor, imageRegionsFor, putImageSceneRaster } from './imageScene';

const REF = `asset:sha256-${'a'.repeat(64)}` as const;

function node(image: unknown, outputs: Output[] = []): ScenarioNode {
  return {
    id: 'n',
    type: 'node',
    position: { x: 0, y: 0 },
    data: { title: 'Image', content: '', image: image as never, outputs },
  };
}

describe('Image config and region coercion', () => {
  it('accepts only canonical local configs with complete accessibility', () => {
    expect(imageConfigFor(node({ v: 1, src: REF, accessibility: { kind: 'decorative' } }))).toEqual(
      {
        v: 1,
        src: REF,
        accessibility: { kind: 'decorative' },
      }
    );
    expect(
      imageConfigFor(
        node({ v: 1, src: REF, accessibility: { kind: 'described', description: 'Rack' } })
      )?.accessibility
    ).toEqual({ kind: 'described', description: 'Rack' });
    expect(
      imageConfigFor(
        node({
          v: 1,
          src: REF,
          accessibility: { kind: 'described', description: 'First row\nSecond row' },
        })
      )?.accessibility
    ).toEqual({ kind: 'described', description: 'First row\nSecond row' });
    expect(
      imageConfigFor(
        node({ v: 1, src: 'https://example.com/a.png', accessibility: { kind: 'decorative' } })
      )
    ).toBeNull();
    expect(
      imageConfigFor(
        node({ v: 1, src: REF, accessibility: { kind: 'described', description: ' Rack ' } })
      )
    ).toBeNull();
    expect(
      imageConfigFor(
        node({
          v: 1,
          src: REF,
          accessibility: { kind: 'decorative' },
          remoteFallback: 'https://evil.invalid/a.png',
        })
      )
    ).toBeNull();
  });

  it('accepts canonical normalized geometry only on ordinary button Outputs', () => {
    const output: Output = {
      id: 'o',
      type: 'button',
      presentations: {
        image: { v: 2, geometry: { kind: 'rect', x: 0, y: 0.2, width: 0.5, height: 0.8 } },
      },
    };
    expect(imageRegionFor(output)).toEqual(output.presentations!.image);
    expect(
      imageRegionFor({
        ...output,
        presentations: {
          image: {
            v: 2,
            geometry: {
              kind: 'polygon',
              points: [
                { x: 0.1, y: 0.1 },
                { x: 0.8, y: 0.1 },
                { x: 0.4, y: 0.8 },
              ],
            },
          },
        },
      })
    ).toEqual({
      v: 2,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.4, y: 0.8 },
        ],
      },
    });
    expect(imageRegionFor({ ...output, type: 'area' })).toBeNull();
    expect(
      imageRegionFor({
        ...output,
        presentations: {
          image: { v: 2, geometry: { kind: 'rect', x: 0, y: 0, width: 0.02, height: 0.4 } },
        },
      })
    ).toBeNull();
    expect(
      imageRegionFor({
        ...output,
        presentations: {
          image: { v: 2, geometry: { kind: 'rect', x: 0.8, y: 0, width: 0.3, height: 1 } },
        },
      })
    ).toBeNull();
    expect(
      imageRegionFor({
        ...output,
        presentations: {
          image: {
            ...output.presentations!.image!,
            reveal: true,
          } as never,
        },
      })
    ).toBeNull();
    expect(
      imageRegionFor({
        ...output,
        presentations: {
          image: {
            v: 2,
            geometry: { ...output.presentations!.image!.geometry, crop: 'cover' } as never,
          },
        },
      })
    ).toBeNull();
    expect(imageRegionsFor(node(undefined, [output])).get('o')).toEqual(
      output.presentations!.image
    );
  });
});

it('stores only inspected passive rasters with the Image limits', async () => {
  const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], {
    type: 'image/png',
  });
  stores.putAsset.mockResolvedValue({
    ref: REF,
    hash: 'a'.repeat(64),
    size: png.size,
    stored: 'created',
  });
  await expect(putImageSceneRaster(png)).resolves.toMatchObject({ ref: REF });
  expect(stores.putAsset).toHaveBeenCalledWith(
    png,
    expect.objectContaining({ maxBytes: 25 * 1024 * 1024 })
  );
});
