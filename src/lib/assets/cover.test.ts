import { Blob as NodeBlob } from 'node:buffer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const assetStore = vi.hoisted(() => ({
  getAsset: vi.fn(),
  putAsset: vi.fn(),
}));

vi.mock('./assetStore', () => assetStore);

import {
  COVER_IMAGE_MIME_TYPES,
  inspectCoverImage,
  normalizeCoverFocalPoint,
  putCoverImage,
  resolveCoverImage,
} from './cover';

const HASH = 'a'.repeat(64);
const REF = `asset:sha256-${HASH}`;

function blob(bytes: number[] | string, type: string): Blob {
  return new NodeBlob([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], {
    type,
  }) as unknown as Blob;
}

const fixtures = {
  png: blob([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0], 'image/png'),
  jpeg: blob([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0], 'image/jpeg'),
  webp: blob(
    [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0, 0, 0],
    'image/webp'
  ),
  avif: blob(
    [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0, 0, 0, 0],
    'image/avif'
  ),
};

beforeEach(() => {
  assetStore.getAsset.mockReset();
  assetStore.putAsset.mockReset();
});

describe('inspectCoverImage — MIME plus magic-byte boundary', () => {
  it.each([
    ['PNG', fixtures.png, 'image/png'],
    ['JPEG', fixtures.jpeg, 'image/jpeg'],
    ['WebP', fixtures.webp, 'image/webp'],
    ['AVIF', fixtures.avif, 'image/avif'],
  ])('accepts passive raster %s', async (_label, file, expectedType) => {
    await expect(inspectCoverImage(file)).resolves.toEqual({
      ok: true,
      value: { type: expectedType },
    });
  });

  it.each([
    ['SVG', blob('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', 'image/svg+xml')],
    ['HTML', blob('<!doctype html><html></html>', 'text/html')],
    ['SVG mislabeled as PNG', blob('<svg></svg>', 'image/png')],
    ['HTML mislabeled as JPEG', blob('<html></html>', 'image/jpeg')],
  ])('rejects active content (%s)', async (_label, file) => {
    const result = await inspectCoverImage(file);
    expect(result.ok).toBe(false);
  });

  it('rejects raster bytes whose declared MIME does not match their signature', async () => {
    const mislabeled = blob([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0], 'image/png');
    const result = await inspectCoverImage(mislabeled);
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toMatch(/type mismatch/i);
  });
});

describe('putCoverImage', () => {
  it('stores an inspected raster through putAsset with the narrow cover allowlist', async () => {
    assetStore.putAsset.mockResolvedValue({
      ref: REF,
      hash: HASH,
      size: fixtures.png.size,
      stored: 'created',
    });

    await expect(putCoverImage(fixtures.png)).resolves.toMatchObject({ ref: REF });
    expect(assetStore.putAsset).toHaveBeenCalledWith(fixtures.png, {
      allow: COVER_IMAGE_MIME_TYPES,
    });
  });

  it('does not call the broad asset store for SVG/HTML or bad magic bytes', async () => {
    await expect(putCoverImage(blob('<svg></svg>', 'image/svg+xml'))).resolves.toMatchObject({
      code: 'invalid',
    });
    await expect(putCoverImage(blob('<html></html>', 'image/png'))).resolves.toMatchObject({
      code: 'invalid',
    });
    expect(assetStore.putAsset).not.toHaveBeenCalled();
  });
});

describe('resolveCoverImage — owned object URL contract', () => {
  it('resolves hash-verified raster bytes and revokes the owned URL exactly once', async () => {
    assetStore.getAsset.mockResolvedValue(fixtures.png);
    const create = vi.fn(() => 'blob:cover/1');
    const revoke = vi.fn();
    const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
    const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });

    try {
      const resolved = await resolveCoverImage(REF);
      expect(assetStore.getAsset).toHaveBeenCalledWith(HASH);
      expect(resolved).toMatchObject({ url: 'blob:cover/1', type: 'image/png' });
      resolved!.revoke();
      resolved!.revoke();
      expect(revoke).toHaveBeenCalledTimes(1);
      expect(revoke).toHaveBeenCalledWith('blob:cover/1');
    } finally {
      if (createDescriptor) Object.defineProperty(URL, 'createObjectURL', createDescriptor);
      else delete (URL as { createObjectURL?: unknown }).createObjectURL;
      if (revokeDescriptor) Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor);
      else delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    }
  });

  it('fails closed before object-URL creation for malformed refs or non-raster stored blobs', async () => {
    expect(await resolveCoverImage('https://example.com/cover.png')).toBeNull();
    expect(assetStore.getAsset).not.toHaveBeenCalled();

    assetStore.getAsset.mockResolvedValue(blob('<svg></svg>', 'image/svg+xml'));
    expect(await resolveCoverImage(REF)).toBeNull();
  });
});

describe('normalizeCoverFocalPoint', () => {
  it('defaults missing/non-finite axes and clamps finite axes into 0..1', () => {
    expect(normalizeCoverFocalPoint(undefined)).toEqual({ x: 0.5, y: 0.5 });
    expect(normalizeCoverFocalPoint({ x: -2, y: 4 })).toEqual({ x: 0, y: 1 });
    expect(normalizeCoverFocalPoint({ x: Number.NaN, y: 0.25 })).toEqual({ x: 0.5, y: 0.25 });
    expect(normalizeCoverFocalPoint({ x: 0.2, y: Infinity })).toEqual({ x: 0.2, y: 0.5 });
  });
});
