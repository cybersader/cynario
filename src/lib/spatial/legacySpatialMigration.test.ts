import { describe, expect, it } from 'vitest';
import { migrateLegacyImagePresentation, migrateLegacyVideoRegion } from './legacySpatialMigration';

describe('legacy spatial migration', () => {
  it('moves a valid Image v1 rectangle to the current v2 presentation without drift', () => {
    expect(
      migrateLegacyImagePresentation({
        v: 1,
        geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      })
    ).toEqual({
      v: 2,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
    });
  });

  it('rejects malformed legacy Image presentations', () => {
    expect(
      migrateLegacyImagePresentation({
        v: 1,
        geometry: { kind: 'rect', x: 0.9, y: 0, width: 0.2, height: 0.2 },
      })
    ).toBeNull();
  });

  it('normalizes a legacy Video rectangle and preserves temporal/presentation fields', () => {
    expect(
      migrateLegacyVideoRegion({
        x: 10,
        y: 20,
        w: 30,
        h: 25,
        start: 4,
        end: 12,
        pause: true,
        color: 2,
        reveal: 'hover',
        showLabel: false,
      })
    ).toEqual({
      v: 1,
      geometry: { kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.25 },
      start: 4,
      end: 12,
      pause: true,
      color: 2,
      reveal: 'hover',
      showLabel: false,
    });
  });

  it('normalizes legacy polygon tuples and drops the redundant bounding box', () => {
    expect(
      migrateLegacyVideoRegion({
        x: 10,
        y: 20,
        w: 30,
        h: 25,
        start: 4,
        end: null,
        shape: 'polygon',
        points: [
          [10, 20],
          [40, 20],
          [40, 45],
          [10, 45],
        ],
      })
    ).toEqual({
      v: 1,
      geometry: {
        kind: 'polygon',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.4, y: 0.2 },
          { x: 0.4, y: 0.45 },
          { x: 0.1, y: 0.45 },
        ],
      },
      start: 4,
      end: null,
    });
  });

  it('degrades invalid legacy polygon points to the valid rectangle like the 2.x reader', () => {
    expect(
      migrateLegacyVideoRegion({
        x: 10,
        y: 20,
        w: 30,
        h: 25,
        start: 4,
        shape: 'polygon',
        points: [[10, 20]],
      })?.geometry
    ).toEqual({ kind: 'rect', x: 0.1, y: 0.2, width: 0.3, height: 0.25 });
  });

  it('clips an overflowing old rectangle into the normalized stage and drops wholly broken regions', () => {
    expect(migrateLegacyVideoRegion({ x: 90, y: 95, w: 30, h: 20, start: 0 })?.geometry).toEqual({
      kind: 'rect',
      x: 0.9,
      y: 0.95,
      width: 0.1,
      height: 0.05,
    });
    expect(migrateLegacyVideoRegion({ x: 100, y: 10, w: 20, h: 20, start: 0 })).toBeNull();
    expect(migrateLegacyVideoRegion({ x: 1, y: 1, w: 0, h: 5, start: 0 })).toBeNull();
  });
});
