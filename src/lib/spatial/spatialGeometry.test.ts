import { describe, expect, it } from 'vitest';
import {
  MAX_SPATIAL_POLYGON_POINTS,
  appendPolygonPoint,
  beginSpatialDrag,
  coerceSpatialGeometry,
  createPolygonGeometry,
  extendSpatialDrag,
  finishSpatialDrag,
  insertPolygonPoint,
  removePolygonPoint,
  replacePolygonPoint,
  simplifyClosedPolygon,
  spatialGeometryBounds,
  spatialGeometryProblem,
  spatialPolygonClipPath,
  translateSpatialGeometry,
} from './spatialGeometry';

const polygon = {
  kind: 'polygon' as const,
  points: [
    { x: 0.1, y: 0.2 },
    { x: 0.4, y: 0.2 },
    { x: 0.4, y: 0.6 },
    { x: 0.1, y: 0.6 },
  ],
};

describe('canonical spatial geometry', () => {
  it('coerces exact contained rectangles and object-point polygons', () => {
    expect(
      coerceSpatialGeometry({ kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 })
    ).toEqual({ kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    expect(coerceSpatialGeometry(polygon)).toEqual(polygon);
  });

  it.each([
    [
      'tuple points',
      {
        kind: 'polygon',
        points: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      },
    ],
    [
      'unknown point key',
      {
        kind: 'polygon',
        points: [
          { x: 0, y: 0, z: 1 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      },
    ],
    [
      'out of range',
      {
        kind: 'polygon',
        points: [
          { x: -0.1, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
        ],
      },
    ],
    [
      'repeated closing point',
      {
        kind: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 0, y: 1 },
          { x: 0, y: 0 },
        ],
      },
    ],
    [
      'collinear',
      {
        kind: 'polygon',
        points: [
          { x: 0, y: 0 },
          { x: 0.5, y: 0.5 },
          { x: 1, y: 1 },
        ],
      },
    ],
    ['overflowing rect', { kind: 'rect', x: 0.8, y: 0, width: 0.3, height: 1 }],
  ])('rejects malformed geometry: %s', (_label, geometry) => {
    expect(coerceSpatialGeometry(geometry)).toBeNull();
  });

  it('applies a mode-specific minimum span without changing the shared wire shape', () => {
    const small = { kind: 'rect', x: 0, y: 0, width: 0.02, height: 0.04 };
    expect(spatialGeometryProblem(small, 0.03)).toContain('at least 0.03');
    expect(coerceSpatialGeometry(small, 0.01)).toEqual(small);
  });

  it('derives polygon bounds and a bbox-relative clip path without storing a box', () => {
    expect(spatialGeometryBounds(polygon)).toEqual({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    expect(spatialPolygonClipPath(polygon)).toBe('polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)');
  });

  it('translates rectangles and every polygon point together while staying contained', () => {
    expect(
      translateSpatialGeometry({ kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 })
    ).toEqual({ kind: 'rect', x: 0.12, y: 0.22, width: 0.3, height: 0.4 });
    expect(translateSpatialGeometry(polygon)).toEqual({
      kind: 'polygon',
      points: [
        { x: 0.12, y: 0.22 },
        { x: 0.42, y: 0.22 },
        { x: 0.42, y: 0.62 },
        { x: 0.12, y: 0.62 },
      ],
    });
    expect(
      translateSpatialGeometry({ kind: 'rect', x: 0.8, y: 0.8, width: 0.2, height: 0.2 })
    ).toEqual({ kind: 'rect', x: 0.78, y: 0.78, width: 0.2, height: 0.2 });
  });
});

describe('deterministic polygon simplification', () => {
  it('removes adjacent/closing duplicates and is idempotent', () => {
    const raw = [
      { x: 0.1, y: 0.1 },
      { x: 0.1, y: 0.1 },
      { x: 0.5, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
      { x: 0.1, y: 0.1 },
    ];
    const simplified = simplifyClosedPolygon(raw);
    expect(simplified).toEqual([
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ]);
    expect(simplifyClosedPolygon(simplified)).toEqual(simplified);
  });

  it('hard-caps a dense lasso at 64 vertices and remains readable by its own coercer', () => {
    const dense = Array.from({ length: 400 }, (_, index) => {
      const angle = (index / 400) * Math.PI * 2;
      return { x: 0.5 + Math.cos(angle) * 0.4, y: 0.5 + Math.sin(angle) * 0.4 };
    });
    const simplified = simplifyClosedPolygon(dense, { areaTolerance: 0 });
    expect(simplified).toHaveLength(MAX_SPATIAL_POLYGON_POINTS);
    expect(createPolygonGeometry(simplified, 0.02)).not.toBeNull();
    expect(simplifyClosedPolygon(simplified, { areaTolerance: 0 })).toEqual(simplified);
  });
});

describe('shared draw and vertex reducers', () => {
  it('finishes a normalized rectangle and rejects a sub-minimum drag', () => {
    const start = beginSpatialDrag('rect', { x: 0.4, y: 0.5 });
    const grown = extendSpatialDrag(start, { x: 0.1, y: 0.2 });
    expect(finishSpatialDrag(grown, 0.03)).toEqual({
      kind: 'rect',
      x: 0.1,
      y: 0.2,
      width: 0.3,
      height: 0.3,
    });
    expect(
      finishSpatialDrag(
        extendSpatialDrag(beginSpatialDrag('rect', { x: 0, y: 0 }), { x: 0.01, y: 0.01 }),
        0.03
      )
    ).toBeNull();
  });

  it('finishes lasso and point authoring into the same polygon wire shape', () => {
    let lasso = beginSpatialDrag('lasso', { x: 0.1, y: 0.1 });
    for (const point of [
      { x: 0.8, y: 0.1 },
      { x: 0.8, y: 0.8 },
      { x: 0.1, y: 0.8 },
    ]) {
      lasso = extendSpatialDrag(lasso, point);
    }
    const fromLasso = finishSpatialDrag(lasso, 0.02);
    const fromPoints = createPolygonGeometry(
      [
        { x: 0.1, y: 0.1 },
        { x: 0.8, y: 0.1 },
        { x: 0.8, y: 0.8 },
        { x: 0.1, y: 0.8 },
      ],
      0.02
    );
    expect(fromLasso).toEqual(fromPoints);
  });

  it('caps appended points and supports replace, insert, and minimum-three removal', () => {
    const full = Array.from({ length: MAX_SPATIAL_POLYGON_POINTS }, (_, index) => ({
      x: index / MAX_SPATIAL_POLYGON_POINTS,
      y: index % 2,
    }));
    expect(appendPolygonPoint(full, { x: 1, y: 1 })).toHaveLength(MAX_SPATIAL_POLYGON_POINTS);

    const moved = replacePolygonPoint(polygon, 1, { x: 0.5, y: 0.25 });
    expect(moved.points[1]).toEqual({ x: 0.5, y: 0.25 });
    const inserted = insertPolygonPoint(moved, 1);
    expect(inserted.points[2]).toEqual({ x: 0.45, y: 0.425 });
    expect(removePolygonPoint(inserted, 2).points).toEqual(moved.points);
    expect(
      removePolygonPoint({ kind: 'polygon', points: polygon.points.slice(0, 3) }, 1).points
    ).toHaveLength(3);
  });
});
