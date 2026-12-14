import { describe, expect, it } from 'vitest';
import type { Output } from '@/types/scenario';
import { watchGateDeadlockRisk, type VideoRegion } from './videoScene';
import { WATCH_END_TOLERANCE_S } from './watchCoverage';

function region(start: number, end: number | null): VideoRegion {
  return {
    v: 1,
    geometry: { kind: 'rect', x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
    start,
    end,
  } as VideoRegion;
}

function areaOutput(id: string): Output {
  return { id, type: 'area', label: id, order: 0 };
}

const WINDOW = { start: 0, end: 60 };

describe('watch-gate deadlock risk', () => {
  it('warns only when every region closes before the gate can be satisfied', () => {
    expect(
      watchGateDeadlockRisk({
        requirement: 'valid',
        outputs: [areaOutput('a'), areaOutput('b')],
        regions: new Map([
          ['a', region(0, 10)],
          ['b', region(10, 20)],
        ]),
        window: WINDOW,
      })
    ).toBe(true);
  });

  it('clears as soon as one region is still live at the satisfaction point', () => {
    const satisfiedAt = WINDOW.end - WATCH_END_TOLERANCE_S;
    expect(
      watchGateDeadlockRisk({
        requirement: 'valid',
        outputs: [areaOutput('a'), areaOutput('b')],
        regions: new Map([
          ['a', region(0, 10)],
          ['b', region(10, satisfiedAt + 0.1)],
        ]),
        window: WINDOW,
      })
    ).toBe(false);
  });

  it('clears for an open region window, which runs to the trim end', () => {
    expect(
      watchGateDeadlockRisk({
        requirement: 'valid',
        outputs: [areaOutput('a')],
        regions: new Map([['a', region(0, null)]]),
        window: WINDOW,
      })
    ).toBe(false);
  });

  it.each([
    [
      'no requirement',
      {
        requirement: 'absent' as const,
        outputs: [areaOutput('a')],
        regions: new Map([['a', region(0, 10)]]),
        window: WINDOW,
      },
    ],
    [
      'an ordinary choice to fall back on',
      {
        requirement: 'valid' as const,
        outputs: [
          areaOutput('a'),
          { id: 'b', type: 'button', label: 'Continue', order: 1 } as Output,
        ],
        regions: new Map([['a', region(0, 10)]]),
        window: WINDOW,
      },
    ],
    [
      'a region whose geometry failed to validate, degrading to a button',
      {
        requirement: 'valid' as const,
        outputs: [areaOutput('a'), areaOutput('broken')],
        regions: new Map([['a', region(0, 10)]]),
        window: WINDOW,
      },
    ],
    [
      'a terminal Scene, where gating completion is the point',
      {
        requirement: 'valid' as const,
        outputs: [] as Output[],
        regions: new Map<string, VideoRegion>(),
        window: WINDOW,
      },
    ],
    [
      'an open trim window, where the required end is unknown while authoring',
      {
        requirement: 'valid' as const,
        outputs: [areaOutput('a')],
        regions: new Map([['a', region(0, 10)]]),
        window: { start: 0, end: null },
      },
    ],
  ])('stays silent with %s', (_label, input) => {
    expect(watchGateDeadlockRisk(input)).toBe(false);
  });
});
