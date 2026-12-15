import type { CoverFocalPoint } from '@/types/scenario';
import { putAsset, type PutErr, type PutOk } from './assetStore';
import {
  PASSIVE_RASTER_MIME_TYPES,
  inspectPassiveRaster,
  resolvePassiveRaster,
  sniffPassiveRasterMimeType,
  type OwnedPassiveRasterObjectUrl,
  type PassiveRasterInspection,
  type PassiveRasterInspectionResult,
  type PassiveRasterMimeType,
} from './passiveRaster';

/** Cover API aliases retained so existing callers keep the same behavior and names. */
export const COVER_IMAGE_MIME_TYPES = PASSIVE_RASTER_MIME_TYPES;
export type CoverImageMimeType = PassiveRasterMimeType;
export type CoverImageInspection = PassiveRasterInspection;
export type CoverImageInspectionResult = PassiveRasterInspectionResult;
export type OwnedCoverObjectUrl = Omit<OwnedPassiveRasterObjectUrl, 'width' | 'height'>;
export const sniffCoverImageMimeType = sniffPassiveRasterMimeType;

const DEFAULT_FOCAL_POINT: CoverFocalPoint = Object.freeze({ x: 0.5, y: 0.5 });

export async function inspectCoverImage(blob: Blob): Promise<CoverImageInspectionResult> {
  // Covers preserve their pre-extraction size behavior; Image Scenes use the
  // shared module's locked 25 MiB default.
  const result = await inspectPassiveRaster(blob, { maxBytes: null });
  if (result.ok) return result;
  return { ok: false, error: result.error.replace(/^Image\b/, 'Cover image') };
}

/** Store an author-selected cover through the shared asset sink with a narrower allowlist. */
export async function putCoverImage(blob: Blob): Promise<PutOk | PutErr> {
  const inspected = await inspectCoverImage(blob);
  if (!inspected.ok) return { error: inspected.error, code: 'invalid' };
  return putAsset(blob, { allow: COVER_IMAGE_MIME_TYPES });
}

/** Resolve through the shared passive-raster boundary; covers do not need dimensions. */
export async function resolveCoverImage(ref: unknown): Promise<OwnedCoverObjectUrl | null> {
  const resolved = await resolvePassiveRaster(ref, {
    decodeDimensions: async () => ({ width: 1, height: 1 }),
    inspectOptions: { maxBytes: null },
  });
  if (!resolved) return null;
  return { url: resolved.url, type: resolved.type, revoke: resolved.revoke };
}

/** Clamp untrusted/authoring coordinates to a render-safe normalized image plane. */
export function normalizeCoverFocalPoint(value: unknown): CoverFocalPoint {
  if (!value || typeof value !== 'object') return { ...DEFAULT_FOCAL_POINT };
  const point = value as { x?: unknown; y?: unknown };
  const normalizeAxis = (axis: unknown): number =>
    typeof axis === 'number' && Number.isFinite(axis)
      ? Math.min(1, Math.max(0, axis))
      : DEFAULT_FOCAL_POINT.x;
  return { x: normalizeAxis(point.x), y: normalizeAxis(point.y) };
}
