/**
 * nodeGeometry.ts — direction→handle-side mapping (dd-2026-07-11 canvas-layout
 * §3). LR flows west→east: the target (input) handle moves Top→Left and the
 * default source (output) handle moves Bottom→Right, in lockstep, so edges
 * never U-turn. TB is unchanged from today's behavior in both cases.
 */
import { describe, it, expect } from 'vitest';
import { Position } from '@xyflow/svelte';
import { targetHandlePosition, sourceHandlePosition, useOutputColumnAnatomy } from './nodeGeometry';

describe('targetHandlePosition', () => {
  it('TB: top (unchanged default)', () => {
    expect(targetHandlePosition('TB')).toBe(Position.Top);
  });

  it('LR: left (west edge, direction-aware)', () => {
    expect(targetHandlePosition('LR')).toBe(Position.Left);
  });
});

describe('sourceHandlePosition', () => {
  it('TB: bottom (unchanged default)', () => {
    expect(sourceHandlePosition('TB')).toBe(Position.Bottom);
  });

  it('LR: right (east edge, direction-aware)', () => {
    expect(sourceHandlePosition('LR')).toBe(Position.Right);
  });
});

describe('useOutputColumnAnatomy', () => {
  it('TB: false — uses bottom click targets', () => {
    expect(useOutputColumnAnatomy('TB')).toBe(false);
  });

  it('LR: true — uses the direction-aware right-column click targets', () => {
    expect(useOutputColumnAnatomy('LR')).toBe(true);
  });
});
