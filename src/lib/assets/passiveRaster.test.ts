import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_PASSIVE_RASTER_BYTES,
  inspectPassiveRaster,
  resolvePassiveRaster,
  validDecodedRasterDimensions,
} from './passiveRaster';

function blob(bytes: number[] | string, type: string): Blob {
  return new NodeBlob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], {
    type,
  }) as unknown as Blob;
}

const PNG = blob([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0], 'image/png');
const REF = `asset:sha256-${'a'.repeat(64)}`;

it('accepts supported raster magic and rejects active/mismatched/oversize content', async () => {
  expect(await inspectPassiveRaster(PNG)).toEqual({ ok: true, value: { type: 'image/png' } });
  expect((await inspectPassiveRaster(blob('<svg/>', 'image/svg+xml'))).ok).toBe(false);
  expect((await inspectPassiveRaster(blob([0xff, 0xd8, 0xff], 'image/png'))).ok).toBe(false);
  expect(
    (await inspectPassiveRaster({ ...PNG, size: MAX_PASSIVE_RASTER_BYTES + 1 } as Blob)).ok
  ).toBe(false);
});

it('rejects animated raster container markers', async () => {
  const apng = blob(
    [
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 8, 0x61, 0x63, 0x54, 0x4c, 0, 0, 0,
      2, 0, 0, 0, 0, 0, 0, 0, 0,
    ],
    'image/png'
  );
  const animatedWebp = blob(
    [
      0x52, 0x49, 0x46, 0x46, 0x0c, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x41, 0x4e, 0x49, 0x4d, 0, 0,
      0, 0,
    ],
    'image/webp'
  );
  const animatedAvif = blob(
    [0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x73, 0, 0, 0, 0],
    'image/avif'
  );
  expect((await inspectPassiveRaster(apng)).ok).toBe(false);
  expect((await inspectPassiveRaster(animatedWebp)).ok).toBe(false);
  expect((await inspectPassiveRaster(animatedAvif)).ok).toBe(false);
});

describe('decoded limits', () => {
  it('accepts bounded dimensions and rejects oversized dimensions/pixels', () => {
    expect(validDecodedRasterDimensions({ width: 8192, height: 1 })).toEqual({
      width: 8192,
      height: 1,
    });
    expect(validDecodedRasterDimensions({ width: 8193, height: 1 })).toBeNull();
    expect(validDecodedRasterDimensions({ width: 8000, height: 6000 })).toBeNull();
    expect(validDecodedRasterDimensions({ width: 0, height: 10 })).toBeNull();
  });
});

it('resolves only canonical refs and returns an owned URL plus intrinsic dimensions', async () => {
  const create = vi.fn(() => 'blob:raster/1');
  const revoke = vi.fn();
  const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  try {
    const getAssetFn = vi.fn(async () => PNG);
    expect(await resolvePassiveRaster('https://example.com/image.png', { getAssetFn })).toBeNull();
    expect(getAssetFn).not.toHaveBeenCalled();
    const resolved = await resolvePassiveRaster(REF, {
      getAssetFn,
      decodeDimensions: async () => ({ width: 1920, height: 1080 }),
    });
    expect(resolved).toMatchObject({
      url: 'blob:raster/1',
      width: 1920,
      height: 1080,
      type: 'image/png',
    });
    resolved!.revoke();
    resolved!.revoke();
    expect(revoke).toHaveBeenCalledTimes(1);
  } finally {
    if (createDescriptor) Object.defineProperty(URL, 'createObjectURL', createDescriptor);
    else delete (URL as { createObjectURL?: unknown }).createObjectURL;
    if (revokeDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor);
    else delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  }
});
