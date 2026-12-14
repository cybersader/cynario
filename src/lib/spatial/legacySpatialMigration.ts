import type {
  ImageRegionV2,
  SpatialPointV1,
  SpatialRectGeometryV1,
  VideoRegionV1,
} from '@/types/scenario';
import { createPolygonGeometry, roundSpatialCoordinate } from './spatialGeometry';

const LEGACY_VIDEO_REGION_COLORS = 8;
const IMAGE_MINIMUM_SPAN = 0.03;

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const known = new Set(allowed);
  return Object.keys(value).every((key) => known.has(key));
}

export function migrateLegacyImagePresentation(value: unknown): ImageRegionV2 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const presentation = value as Record<string, unknown>;
  if (!exactKeys(presentation, ['v', 'geometry']) || presentation.v !== 1) return null;
  const raw = presentation.geometry;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const geometry = raw as Record<string, unknown>;
  if (!exactKeys(geometry, ['kind', 'x', 'y', 'width', 'height']) || geometry.kind !== 'rect') {
    return null;
  }
  const { x, y, width, height } = geometry;
  if (![x, y, width, height].every(finite)) return null;
  if (
    (x as number) < 0 ||
    (y as number) < 0 ||
    (width as number) < IMAGE_MINIMUM_SPAN ||
    (height as number) < IMAGE_MINIMUM_SPAN ||
    (x as number) + (width as number) > 1 ||
    (y as number) + (height as number) > 1
  ) {
    return null;
  }
  return {
    v: 2,
    geometry: {
      kind: 'rect',
      x: x as number,
      y: y as number,
      width: width as number,
      height: height as number,
    },
  };
}

function clampLegacyPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

function legacyRectangle(
  x: number,
  y: number,
  width: number,
  height: number
): SpatialRectGeometryV1 | null {
  const left = clampLegacyPercent(x) / 100;
  const top = clampLegacyPercent(y) / 100;
  const right = Math.min(1, left + clampLegacyPercent(width) / 100);
  const bottom = Math.min(1, top + clampLegacyPercent(height) / 100);
  const normalizedWidth = roundSpatialCoordinate(right - left);
  const normalizedHeight = roundSpatialCoordinate(bottom - top);
  if (normalizedWidth <= 0 || normalizedHeight <= 0) return null;
  return {
    kind: 'rect',
    x: roundSpatialCoordinate(left),
    y: roundSpatialCoordinate(top),
    width: normalizedWidth,
    height: normalizedHeight,
  };
}

function legacyPolygon(value: unknown) {
  if (!Array.isArray(value) || value.length < 3 || value.length > 64) return null;
  const points: SpatialPointV1[] = [];
  for (const raw of value) {
    if (!Array.isArray(raw) || raw.length < 2 || !finite(raw[0]) || !finite(raw[1])) return null;
    points.push({
      x: roundSpatialCoordinate(clampLegacyPercent(raw[0]) / 100),
      y: roundSpatialCoordinate(clampLegacyPercent(raw[1]) / 100),
    });
  }
  return createPolygonGeometry(points, 0);
}

/** Convert the unversioned Scenario 2.x Video region into the strict v3 wrapper. */
export function migrateLegacyVideoRegion(value: unknown): VideoRegionV1 | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const { x, y, w, h, start } = raw;
  if (![x, y, w, h, start].every(finite)) return null;
  if ((w as number) <= 0 || (h as number) <= 0 || (start as number) < 0) return null;
  const rectangle = legacyRectangle(x as number, y as number, w as number, h as number);
  if (!rectangle) return null;

  let end: number | null = null;
  if (raw.end !== null && raw.end !== undefined) {
    end = finite(raw.end) && raw.end > (start as number) ? raw.end : null;
  }
  const polygon = raw.shape === 'polygon' ? legacyPolygon(raw.points) : null;
  const color =
    Number.isInteger(raw.color) &&
    (raw.color as number) >= 0 &&
    (raw.color as number) < LEGACY_VIDEO_REGION_COLORS
      ? (raw.color as number)
      : undefined;

  return {
    v: 1,
    geometry: polygon ?? rectangle,
    start: start as number,
    end,
    ...(raw.pause === true ? { pause: true } : {}),
    ...(color !== undefined ? { color } : {}),
    ...(raw.reveal === 'hover' || raw.reveal === 'hidden' ? { reveal: raw.reveal } : {}),
    ...(raw.showLabel === false ? { showLabel: false } : {}),
  };
}
