import type {
  SpatialGeometryV1,
  SpatialPointV1,
  SpatialPolygonGeometryV1,
  SpatialRectGeometryV1,
} from '@/types/scenario';

export const MAX_SPATIAL_POLYGON_POINTS = 64;
export const SPATIAL_COORDINATE_DECIMALS = 6;

const EPSILON = 1e-9;
const POINT_EPSILON = 10 ** -SPATIAL_COORDINATE_DECIMALS;

export interface SpatialBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SpatialDragGesture =
  | {
      tool: 'rect';
      from: SpatialPointV1;
      draft: SpatialRectGeometryV1;
    }
  | {
      tool: 'lasso';
      points: SpatialPointV1[];
    };

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const known = new Set(allowed);
  return Object.keys(value).every((key) => known.has(key));
}

export function roundSpatialCoordinate(value: number): number {
  return Number(value.toFixed(SPATIAL_COORDINATE_DECIMALS));
}

export function clampSpatialCoordinate(value: number): number {
  return roundSpatialCoordinate(Math.min(1, Math.max(0, value)));
}

export function canonicalSpatialPoint(point: SpatialPointV1): SpatialPointV1 {
  return {
    x: clampSpatialCoordinate(point.x),
    y: clampSpatialCoordinate(point.y),
  };
}

export function spatialPointsEqual(a: SpatialPointV1, b: SpatialPointV1): boolean {
  return Math.abs(a.x - b.x) <= POINT_EPSILON && Math.abs(a.y - b.y) <= POINT_EPSILON;
}

function pointsAreNonCollinear(points: readonly SpatialPointV1[]): boolean {
  const first = points[0];
  if (!first) return false;
  const second = points.find((point) => !spatialPointsEqual(first, point));
  if (!second) return false;
  return points.some(
    (point) =>
      Math.abs(
        (second.x - first.x) * (point.y - first.y) - (second.y - first.y) * (point.x - first.x)
      ) > EPSILON
  );
}

export function spatialGeometryBounds(geometry: SpatialGeometryV1): SpatialBounds {
  if (geometry.kind === 'rect') {
    return {
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
    };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of geometry.points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return {
    x: roundSpatialCoordinate(minX),
    y: roundSpatialCoordinate(minY),
    width: roundSpatialCoordinate(maxX - minX),
    height: roundSpatialCoordinate(maxY - minY),
  };
}

export function spatialGeometryProblem(value: unknown, minimumSpan = 0): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const geometry = value as Record<string, unknown>;
  if (geometry.kind === 'rect') {
    if (!exactKeys(geometry, ['kind', 'x', 'y', 'width', 'height'])) {
      return 'has unknown rectangle keys';
    }
    const { x, y, width, height } = geometry;
    if (![x, y, width, height].every(finiteNumber)) return 'rectangle values must be finite';
    if ((x as number) < 0 || (y as number) < 0) return 'rectangle origin must be at least 0';
    if ((width as number) <= 0 || (height as number) <= 0) {
      return 'rectangle width and height must be greater than 0';
    }
    if ((width as number) + EPSILON < minimumSpan || (height as number) + EPSILON < minimumSpan) {
      return `rectangle width and height must be at least ${minimumSpan}`;
    }
    if ((x as number) + (width as number) > 1 + EPSILON) return 'rectangle right edge exceeds 1';
    if ((y as number) + (height as number) > 1 + EPSILON) return 'rectangle bottom edge exceeds 1';
    return null;
  }
  if (geometry.kind !== 'polygon') return 'kind must be "rect" or "polygon"';
  if (!exactKeys(geometry, ['kind', 'points'])) return 'has unknown polygon keys';
  if (
    !Array.isArray(geometry.points) ||
    geometry.points.length < 3 ||
    geometry.points.length > MAX_SPATIAL_POLYGON_POINTS
  ) {
    return `polygon points must contain 3 to ${MAX_SPATIAL_POLYGON_POINTS} vertices`;
  }
  const points: SpatialPointV1[] = [];
  for (const raw of geometry.points) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return 'each polygon point must be an object';
    const point = raw as Record<string, unknown>;
    if (!exactKeys(point, ['x', 'y'])) return 'polygon points have unknown keys';
    if (!finiteNumber(point.x) || !finiteNumber(point.y))
      return 'polygon point values must be finite';
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) {
      return 'polygon point values must be from 0 to 1';
    }
    points.push({ x: point.x, y: point.y });
  }
  for (let i = 1; i < points.length; i++) {
    if (spatialPointsEqual(points[i - 1], points[i])) return 'adjacent polygon points must differ';
  }
  if (spatialPointsEqual(points[0], points[points.length - 1])) {
    return 'polygon must not repeat its first point at the end';
  }
  if (!pointsAreNonCollinear(points)) return 'polygon points must not all be collinear';
  const bounds = spatialGeometryBounds({ kind: 'polygon', points });
  if (bounds.width + EPSILON < minimumSpan || bounds.height + EPSILON < minimumSpan) {
    return `polygon bounds must be at least ${minimumSpan} on each axis`;
  }
  return null;
}

export function coerceSpatialGeometry(value: unknown, minimumSpan = 0): SpatialGeometryV1 | null {
  if (spatialGeometryProblem(value, minimumSpan)) return null;
  const geometry = value as SpatialGeometryV1;
  if (geometry.kind === 'rect') {
    return {
      kind: 'rect',
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
    };
  }
  return {
    kind: 'polygon',
    points: geometry.points.map(({ x, y }) => ({ x, y })),
  };
}

export function spatialPolygonPointsAttribute(
  points: readonly SpatialPointV1[],
  scale = 100
): string {
  return points.map((point) => `${point.x * scale},${point.y * scale}`).join(' ');
}

export function spatialPolygonClipPath(geometry: SpatialPolygonGeometryV1): string {
  const bounds = spatialGeometryBounds(geometry);
  const width = bounds.width > 0 ? bounds.width : 1;
  const height = bounds.height > 0 ? bounds.height : 1;
  return `polygon(${geometry.points
    .map((point) => {
      const x = roundSpatialCoordinate(((point.x - bounds.x) / width) * 100);
      const y = roundSpatialCoordinate(((point.y - bounds.y) / height) * 100);
      return `${x}% ${y}%`;
    })
    .join(', ')})`;
}

function axisTranslation(minimum: number, maximum: number, offset: number): number {
  const step = Math.max(0, offset);
  const forward = Math.min(step, Math.max(0, 1 - maximum));
  if (forward > 0) return forward;
  return -Math.min(step, Math.max(0, minimum));
}

export function translateSpatialGeometry(
  geometry: SpatialGeometryV1,
  offset = 0.02
): SpatialGeometryV1 {
  const bounds = spatialGeometryBounds(geometry);
  const dx = axisTranslation(bounds.x, bounds.x + bounds.width, offset);
  const dy = axisTranslation(bounds.y, bounds.y + bounds.height, offset);
  if (geometry.kind === 'rect') {
    return {
      ...geometry,
      x: roundSpatialCoordinate(geometry.x + dx),
      y: roundSpatialCoordinate(geometry.y + dy),
    };
  }
  return {
    kind: 'polygon',
    points: geometry.points.map((point) => ({
      x: roundSpatialCoordinate(point.x + dx),
      y: roundSpatialCoordinate(point.y + dy),
    })),
  };
}

function pointDistance(a: SpatialPointV1, b: SpatialPointV1): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function triangleAreaTwice(a: SpatialPointV1, b: SpatialPointV1, c: SpatialPointV1): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
}

export function canonicalizePolygonPoints(input: readonly SpatialPointV1[]): SpatialPointV1[] {
  const points: SpatialPointV1[] = [];
  for (const raw of input) {
    if (!finiteNumber(raw?.x) || !finiteNumber(raw?.y)) continue;
    const point = canonicalSpatialPoint(raw);
    if (!points.length || !spatialPointsEqual(points[points.length - 1], point)) points.push(point);
  }
  if (points.length > 1 && spatialPointsEqual(points[0], points[points.length - 1])) points.pop();
  return points;
}

export function simplifyClosedPolygon(
  input: readonly SpatialPointV1[],
  options: { areaTolerance?: number; maxPoints?: number } = {}
): SpatialPointV1[] {
  const areaTolerance = Math.max(0, options.areaTolerance ?? 0.00002);
  const maxPoints = Math.max(3, Math.min(MAX_SPATIAL_POLYGON_POINTS, options.maxPoints ?? 64));
  const points = canonicalizePolygonPoints(input);
  while (points.length > 3) {
    let smallestIndex = 0;
    let smallestArea = Infinity;
    for (let i = 0; i < points.length; i++) {
      const previous = points[(i - 1 + points.length) % points.length];
      const current = points[i];
      const next = points[(i + 1) % points.length];
      const area = triangleAreaTwice(previous, current, next);
      if (area < smallestArea - EPSILON) {
        smallestArea = area;
        smallestIndex = i;
      }
    }
    if (points.length <= maxPoints && smallestArea > areaTolerance) break;
    points.splice(smallestIndex, 1);
  }
  return points;
}

export function createPolygonGeometry(
  points: readonly SpatialPointV1[],
  minimumSpan: number,
  simplify = false
): SpatialPolygonGeometryV1 | null {
  const normalized = simplify
    ? simplifyClosedPolygon(points)
    : canonicalizePolygonPoints(points).slice(0, MAX_SPATIAL_POLYGON_POINTS);
  const geometry: SpatialPolygonGeometryV1 = { kind: 'polygon', points: normalized };
  return coerceSpatialGeometry(geometry, minimumSpan) as SpatialPolygonGeometryV1 | null;
}

export function rectangleFromSpatialPoints(
  from: SpatialPointV1,
  to: SpatialPointV1
): SpatialRectGeometryV1 {
  const a = canonicalSpatialPoint(from);
  const b = canonicalSpatialPoint(to);
  return {
    kind: 'rect',
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: roundSpatialCoordinate(Math.abs(b.x - a.x)),
    height: roundSpatialCoordinate(Math.abs(b.y - a.y)),
  };
}

export function beginSpatialDrag(
  tool: 'rect' | 'lasso',
  point: SpatialPointV1
): SpatialDragGesture {
  const start = canonicalSpatialPoint(point);
  return tool === 'rect'
    ? { tool: 'rect', from: start, draft: rectangleFromSpatialPoints(start, start) }
    : { tool: 'lasso', points: [start] };
}

export function extendSpatialDrag(
  gesture: SpatialDragGesture,
  point: SpatialPointV1,
  lassoMinimumDistance = 0.0075
): SpatialDragGesture {
  const next = canonicalSpatialPoint(point);
  if (gesture.tool === 'rect') {
    return {
      ...gesture,
      draft: rectangleFromSpatialPoints(gesture.from, next),
    };
  }
  const previous = gesture.points[gesture.points.length - 1];
  if (previous && pointDistance(previous, next) < lassoMinimumDistance) return gesture;
  return { tool: 'lasso', points: [...gesture.points, next] };
}

export function finishSpatialDrag(
  gesture: SpatialDragGesture,
  minimumSpan: number
): SpatialGeometryV1 | null {
  if (gesture.tool === 'rect') return coerceSpatialGeometry(gesture.draft, minimumSpan);
  return createPolygonGeometry(gesture.points, minimumSpan, true);
}

export function appendPolygonPoint(
  points: readonly SpatialPointV1[],
  point: SpatialPointV1
): SpatialPointV1[] {
  if (points.length >= MAX_SPATIAL_POLYGON_POINTS) return [...points];
  const next = canonicalSpatialPoint(point);
  if (points.length && spatialPointsEqual(points[points.length - 1], next)) return [...points];
  return [...points, next];
}

export function replacePolygonPoint(
  geometry: SpatialPolygonGeometryV1,
  index: number,
  point: SpatialPointV1
): SpatialPolygonGeometryV1 {
  if (index < 0 || index >= geometry.points.length) return geometry;
  return {
    kind: 'polygon',
    points: geometry.points.map((current, currentIndex) =>
      currentIndex === index ? canonicalSpatialPoint(point) : current
    ),
  };
}

export function insertPolygonPoint(
  geometry: SpatialPolygonGeometryV1,
  index: number
): SpatialPolygonGeometryV1 {
  if (geometry.points.length >= MAX_SPATIAL_POLYGON_POINTS) return geometry;
  const after = Math.max(0, Math.min(geometry.points.length - 1, index));
  const a = geometry.points[after];
  const b = geometry.points[(after + 1) % geometry.points.length];
  const midpoint = canonicalSpatialPoint({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const points = [...geometry.points];
  points.splice(after + 1, 0, midpoint);
  return { kind: 'polygon', points };
}

export function removePolygonPoint(
  geometry: SpatialPolygonGeometryV1,
  index: number
): SpatialPolygonGeometryV1 {
  if (geometry.points.length <= 3 || index < 0 || index >= geometry.points.length) return geometry;
  return {
    kind: 'polygon',
    points: geometry.points.filter((_, currentIndex) => currentIndex !== index),
  };
}

export function defaultSpatialRectangle(): SpatialRectGeometryV1 {
  return { kind: 'rect', x: 0.35, y: 0.35, width: 0.3, height: 0.3 };
}

export function defaultSpatialPolygon(): SpatialPolygonGeometryV1 {
  return {
    kind: 'polygon',
    points: [
      { x: 0.5, y: 0.3 },
      { x: 0.7, y: 0.68 },
      { x: 0.3, y: 0.68 },
    ],
  };
}
