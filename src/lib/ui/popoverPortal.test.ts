/**
 * popoverPosition regressions.
 *
 * Two halves, and both matter:
 *
 *   • the PREDICTED path (`maxWidth`/`maxHeight` literals) is what all eleven
 *     existing consumers call — Listbox, LogicPicker, BuilderAppMenu, the
 *     marketplace controls, the airy toolbars. Its arithmetic is pinned here so
 *     the optional `measured` addition cannot drift it.
 *   • the MEASURED path fixes a real, measured defect: a rem-sized panel is
 *     bigger than the px literal predicts once the browser text size is raised,
 *     so the clamp reserves too little room and the panel overruns the viewport.
 *     The numbers below are the ones observed in the local browser study of the
 *     Runtime Display panel (390px viewport, 150% text, root 24px → the panel's
 *     `w-[22rem] max-w-[calc(100vw-1rem)]` box resolves to 366px, and the panel
 *     landed at x=30 with right=396 against a 390px viewport).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { popoverDismiss, popoverPosition } from './popoverPortal';

const realWidth = window.innerWidth;
const realHeight = window.innerHeight;

function viewport(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
}

function rect(partial: Partial<DOMRect>): DOMRect {
  return {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    ...partial,
  } as DOMRect;
}

/** Parse `left: 30px;` / `right: 16px;` back out of the returned style string. */
function offsets(style: string): { left: number | null; right: number | null } {
  const left = /(?:^|[^-])left:\s*(-?[\d.]+)px/.exec(style);
  const right = /right:\s*(-?[\d.]+)px/.exec(style);
  return {
    left: left ? Number(left[1]) : null,
    right: right ? Number(right[1]) : null,
  };
}

beforeEach(() => viewport(390, 844));
afterEach(() => viewport(realWidth, realHeight));

describe('popoverPosition — predicted path (every existing consumer)', () => {
  it('keeps the documented right-align / edge-flip / cap arithmetic', () => {
    // Trigger near the right edge of a 390px screen: a right-aligned panel whose
    // predicted 352px cannot fit that side flips to left and caps at vw-w-8.
    const style = popoverPosition(rect({ top: 40, bottom: 84, left: 300, right: 366, width: 66 }), {
      maxWidth: 352,
      maxHeight: 430,
      gap: 8,
      align: 'right',
    });
    expect(offsets(style.style)).toEqual({ left: 30, right: null });
    expect(style.style).toContain('top: 92px;');
    expect(style.openUp).toBe(false);
  });

  it('honors a right anchor that fits, and the gap default', () => {
    viewport(1280, 900);
    const placement = popoverPosition(
      rect({ top: 100, bottom: 140, left: 900, right: 1000, width: 100 }),
      { maxWidth: 352, maxHeight: 430, align: 'right' }
    );
    expect(offsets(placement.style)).toEqual({ left: null, right: 280 });
    expect(placement.style).toContain('top: 146px;');
  });

  it('opens upward when the space below cannot fit the predicted height', () => {
    const placement = popoverPosition(
      rect({ top: 700, bottom: 744, left: 20, right: 86, width: 66 }),
      { maxWidth: 352, maxHeight: 430, gap: 8, align: 'left' }
    );
    expect(placement.openUp).toBe(true);
    expect(placement.style).toContain('bottom: 152px;');
  });

  it('still applies matchWidth tie-ins', () => {
    const min = popoverPosition(rect({ top: 0, bottom: 40, left: 20, right: 220, width: 200 }), {
      maxWidth: 200,
      maxHeight: 100,
      matchWidth: 'min',
    });
    expect(min.style).toContain('min-width: 200px;');
    const exact = popoverPosition(rect({ top: 0, bottom: 40, left: 20, right: 220, width: 200 }), {
      maxWidth: 200,
      maxHeight: 100,
      matchWidth: 'exact',
    });
    expect(exact.style).toContain('width: 200px;');
  });

  it('returns an empty placement without a trigger rect', () => {
    expect(popoverPosition(undefined, { maxWidth: 352, maxHeight: 430 })).toEqual({
      style: '',
      openUp: false,
    });
  });
});

describe('popoverPosition — measured path keeps the real box inside the viewport', () => {
  const enlargedTrigger = rect({ top: 40, bottom: 84, left: 300, right: 366, width: 66 });

  it('reproduces the overrun when the real box is bigger than the prediction', () => {
    // The pre-fix behavior, kept as the thing being guarded against: the panel
    // is positioned as if it were 352px wide, then really renders 366px.
    const predicted = popoverPosition(enlargedTrigger, {
      maxWidth: 352,
      maxHeight: 430,
      gap: 8,
      align: 'right',
    });
    expect(offsets(predicted.style).left! + 366).toBeGreaterThan(window.innerWidth);
  });

  it('places the measured 366px box fully inside a 390px viewport', () => {
    const placement = popoverPosition(enlargedTrigger, {
      maxWidth: 352,
      maxHeight: 430,
      gap: 8,
      align: 'right',
      measured: { width: 366, height: 738 },
    });
    const { left, right } = offsets(placement.style);
    const panelLeft = left ?? window.innerWidth - right! - 366;
    expect(panelLeft).toBeGreaterThanOrEqual(8);
    expect(panelLeft + 366).toBeLessThanOrEqual(window.innerWidth);
  });

  it('keeps a right-anchored measured box inside a wide viewport', () => {
    viewport(933, 496);
    const placement = popoverPosition(
      rect({ top: 40, bottom: 84, left: 843, right: 909, width: 66 }),
      {
        maxWidth: 352,
        maxHeight: 430,
        gap: 8,
        align: 'right',
        measured: { width: 528, height: 390 },
      }
    );
    const { left, right } = offsets(placement.style);
    const panelLeft = left ?? window.innerWidth - right! - 528;
    expect(panelLeft).toBeGreaterThanOrEqual(8);
    expect(panelLeft + 528).toBeLessThanOrEqual(window.innerWidth);
  });

  it('never returns a negative offset when the measured box exceeds the viewport', () => {
    const placement = popoverPosition(enlargedTrigger, {
      maxWidth: 352,
      maxHeight: 430,
      gap: 8,
      align: 'right',
      measured: { width: 900, height: 400 },
    });
    const { left, right } = offsets(placement.style);
    expect(left ?? right).toBeGreaterThanOrEqual(8);
  });

  it('uses the measured height for the upward flip', () => {
    // Space below is 100px. The 430px prediction would open upward; a measured
    // 60px box fits below and stays there.
    const trigger = rect({ top: 700, bottom: 744, left: 20, right: 86, width: 66 });
    expect(
      popoverPosition(trigger, { maxWidth: 352, maxHeight: 430, gap: 8, align: 'left' }).openUp
    ).toBe(true);
    expect(
      popoverPosition(trigger, {
        maxWidth: 352,
        maxHeight: 430,
        gap: 8,
        align: 'left',
        measured: { width: 200, height: 60 },
      }).openUp
    ).toBe(false);
  });
});

it('keeps iframe clicks on the host until the last dismiss listener is cleaned up', () => {
  const opts = { inside: () => [], onDismiss() {} };
  const first = popoverDismiss(opts);
  const last = popoverDismiss(opts);
  expect(document.documentElement.dataset.popoverOpen).toBe('2');
  first();
  first();
  expect(document.documentElement.dataset.popoverOpen).toBe('1');
  last();
  expect(document.documentElement.dataset.popoverOpen).toBeUndefined();
});
