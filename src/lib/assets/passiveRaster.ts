import { parseAssetRef } from './assetRef';
import { getAsset } from './assetStore';

export const PASSIVE_RASTER_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
] as const;

export type PassiveRasterMimeType = (typeof PASSIVE_RASTER_MIME_TYPES)[number];

export const MAX_PASSIVE_RASTER_BYTES = 25 * 1024 * 1024;
export const MAX_PASSIVE_RASTER_DIMENSION = 8192;
export const MAX_PASSIVE_RASTER_PIXELS = 40_000_000;

export interface PassiveRasterInspection {
  type: PassiveRasterMimeType;
}

export type PassiveRasterInspectionResult =
  | { ok: true; value: PassiveRasterInspection }
  | { ok: false; error: string };

export interface DecodedRasterDimensions {
  width: number;
  height: number;
}

export interface OwnedPassiveRasterObjectUrl extends DecodedRasterDimensions {
  url: string;
  type: PassiveRasterMimeType;
  revoke: () => void;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function readU32Be(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] * 0x1000000 +
    bytes[offset + 1] * 0x10000 +
    bytes[offset + 2] * 0x100 +
    bytes[offset + 3]
  );
}

export function sniffPassiveRasterMimeType(bytes: Uint8Array): PassiveRasterMimeType | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    return 'image/webp';
  }
  if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
    const boxSize = readU32Be(bytes, 0);
    if (boxSize >= 16) {
      const majorBrand = ascii(bytes, 8, 4);
      if (majorBrand === 'avif') return 'image/avif';
      const inspectedBoxBytes = Math.min(boxSize, bytes.length);
      for (let offset = 16; offset + 4 <= inspectedBoxBytes; offset += 4) {
        const compatibleBrand = ascii(bytes, offset, 4);
        if (compatibleBrand === 'avif') return 'image/avif';
      }
    }
  }
  return null;
}

function hasAnimatedPng(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = readU32Be(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    offset += 12 + length;
  }
  return false;
}

function hasAnimatedWebP(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const type = ascii(bytes, offset, 4);
    const length =
      bytes[offset + 4] |
      (bytes[offset + 5] << 8) |
      (bytes[offset + 6] << 16) |
      (bytes[offset + 7] << 24);
    if (type === 'ANIM' || type === 'ANMF') return true;
    offset += 8 + length + (length % 2);
  }
  return false;
}

async function hasAnimatedRasterContainer(
  blob: Blob,
  type: PassiveRasterMimeType
): Promise<boolean> {
  if (type === 'image/avif') {
    const bytes = new Uint8Array(await blob.slice(0, Math.min(blob.size, 4096)).arrayBuffer());
    if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
      const boxSize = readU32Be(bytes, 0);
      const inspectedBoxBytes = Math.min(boxSize, bytes.length);
      if (ascii(bytes, 8, 4) === 'avis') return true;
      for (let offset = 16; offset + 4 <= inspectedBoxBytes; offset += 4) {
        if (ascii(bytes, offset, 4) === 'avis') return true;
      }
    }
    return false;
  }
  if (type === 'image/png' || type === 'image/webp') {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return type === 'image/png' ? hasAnimatedPng(bytes) : hasAnimatedWebP(bytes);
  }
  return false;
}

export async function inspectPassiveRaster(
  blob: Blob,
  options: { maxBytes?: number | null } = {}
): Promise<PassiveRasterInspectionResult> {
  if (
    !blob ||
    typeof blob.slice !== 'function' ||
    typeof blob.size !== 'number' ||
    blob.size <= 0
  ) {
    return { ok: false, error: 'Image is empty or unreadable.' };
  }
  const maxBytes = options.maxBytes === undefined ? MAX_PASSIVE_RASTER_BYTES : options.maxBytes;
  if (maxBytes !== null && blob.size > maxBytes) {
    return { ok: false, error: 'Image is too large (maximum 25 MiB).' };
  }

  const declaredType = (blob.type ?? '').toLowerCase();
  if (!PASSIVE_RASTER_MIME_TYPES.includes(declaredType as PassiveRasterMimeType)) {
    return { ok: false, error: 'Images must be PNG, JPEG, WebP, or AVIF passive raster files.' };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  } catch {
    return { ok: false, error: 'Image bytes could not be inspected.' };
  }
  const sniffedType = sniffPassiveRasterMimeType(bytes);
  if (!sniffedType) {
    return { ok: false, error: 'Image bytes are not a supported passive raster format.' };
  }
  if (sniffedType !== declaredType) {
    return {
      ok: false,
      error: `Image type mismatch: declared ${declaredType}, detected ${sniffedType}.`,
    };
  }
  try {
    if (await hasAnimatedRasterContainer(blob, sniffedType)) {
      return { ok: false, error: 'Animated raster images are not supported in Image Mode.' };
    }
  } catch {
    return { ok: false, error: 'Image animation metadata could not be inspected.' };
  }
  return { ok: true, value: { type: sniffedType } };
}

export function validDecodedRasterDimensions(
  dimensions: DecodedRasterDimensions
): DecodedRasterDimensions | null {
  const { width, height } = dimensions;
  if (!Number.isInteger(width) || !Number.isInteger(height)) return null;
  if (width < 1 || height < 1) return null;
  if (width > MAX_PASSIVE_RASTER_DIMENSION || height > MAX_PASSIVE_RASTER_DIMENSION) return null;
  if (width * height > MAX_PASSIVE_RASTER_PIXELS) return null;
  return { width, height };
}

async function decodeObjectUrlDimensions(url: string): Promise<DecodedRasterDimensions | null> {
  if (typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve(
        validDecodedRasterDimensions({ width: image.naturalWidth, height: image.naturalHeight })
      );
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

export async function validatePassiveRasterBlob(
  blob: Blob,
  options: {
    decodeDimensions?: (url: string, blob: Blob) => Promise<DecodedRasterDimensions | null>;
    inspectOptions?: { maxBytes?: number | null };
  } = {}
): Promise<DecodedRasterDimensions | null> {
  const inspected = await inspectPassiveRaster(blob, options.inspectOptions);
  if (!inspected.ok) return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return null;
  }
  try {
    return validDecodedRasterDimensions(
      (await (options.decodeDimensions ?? ((ownedUrl) => decodeObjectUrlDimensions(ownedUrl)))(
        url,
        blob
      )) ?? { width: 0, height: 0 }
    );
  } finally {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Best-effort temporary URL release.
    }
  }
}

export async function resolvePassiveRaster(
  ref: unknown,
  options: {
    getAssetFn?: typeof getAsset;
    decodeDimensions?: (url: string, blob: Blob) => Promise<DecodedRasterDimensions | null>;
    inspectOptions?: { maxBytes?: number | null };
  } = {}
): Promise<OwnedPassiveRasterObjectUrl | null> {
  const parsed = parseAssetRef(ref);
  if (!parsed) return null;
  const blob = await (options.getAssetFn ?? getAsset)(parsed.hash);
  if (!blob) return null;
  const inspected = await inspectPassiveRaster(blob, options.inspectOptions);
  if (!inspected.ok) return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;

  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return null;
  }

  const release = () => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Best-effort owned URL release.
    }
  };
  const decoded = validDecodedRasterDimensions(
    (await (options.decodeDimensions ?? ((ownedUrl) => decodeObjectUrlDimensions(ownedUrl)))(
      url,
      blob
    )) ?? {
      width: 0,
      height: 0,
    }
  );
  if (!decoded) {
    release();
    return null;
  }

  let revoked = false;
  return {
    url,
    type: inspected.value.type,
    ...decoded,
    revoke: () => {
      if (revoked) return;
      revoked = true;
      release();
    },
  };
}
