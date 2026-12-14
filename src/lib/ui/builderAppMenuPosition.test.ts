import { afterEach, describe, expect, it } from 'vitest';
import { builderAppMenuPosition } from './builderAppMenuPosition';

const original = { width: window.innerWidth, height: window.innerHeight };
function viewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
}
afterEach(() => viewport(original.width, original.height));
function rect(left: number, top: number): DOMRect {
  return { left, top, right: left + 40, bottom: top + 32, width: 40, height: 32 } as DOMRect;
}
function number(style: string, key: string): number {
  return Number(new RegExp(`(?:^|; )${key}: ([\\d.]+)px`).exec(style)?.[1]);
}

describe('measured Builder menu geometry', () => {
  it('uses the real wide menu rather than the old 240px prediction', () => {
    viewport(1000, 900);
    const { style, openUp, availableHeight } = builderAppMenuPosition(rect(800, 12), {
      width: 392,
      height: 700,
    });
    const left = 1000 - number(style, 'right') - 392;
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + 392).toBeLessThanOrEqual(992);
    expect(number(style, 'top')).toBe(50);
    expect(availableHeight).toBe(842);
    expect(openUp).toBe(false);
  });

  it.each([320, 375, 640])('clamps a %ipx viewport in both vertical directions', (width) => {
    viewport(width, 480);
    for (const top of [8, 430]) {
      const box = { width: Math.min(352, width - 24), height: 820 };
      const { style, openUp, availableHeight } = builderAppMenuPosition(rect(width - 60, top), box);
      const left = style.includes('left:')
        ? number(style, 'left')
        : width - number(style, 'right') - box.width;
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left + box.width).toBeLessThanOrEqual(width - 8);
      const maxHeight = availableHeight;
      const panelTop = openUp ? 480 - number(style, 'bottom') - maxHeight : number(style, 'top');
      expect(panelTop).toBeGreaterThanOrEqual(8);
      expect(panelTop + maxHeight).toBeLessThanOrEqual(472);
      expect(openUp).toBe(top === 430);
    }
  });

  it('flips according to actual content height, not an estimated maximum', () => {
    viewport(1000, 900);
    expect(builderAppMenuPosition(rect(20, 500), { width: 352, height: 200 }).openUp).toBe(false);
    const tall = builderAppMenuPosition(rect(20, 500), { width: 352, height: 700 });
    expect(tall.openUp).toBe(true);
    expect(number(tall.style, 'bottom')).toBe(192);
    expect(tall.availableHeight).toBe(486);
  });

  it.each([-30, 490])('clamps partially offscreen anchors at y=%i', (top) => {
    viewport(320, 480);
    const { style, openUp, availableHeight } = builderAppMenuPosition(rect(20, top), {
      width: 296,
      height: 700,
    });
    const edge = openUp ? 480 - number(style, 'bottom') : number(style, 'top');
    expect(edge).toBeGreaterThanOrEqual(8);
    expect(edge).toBeLessThanOrEqual(472);
    expect(availableHeight).toBeGreaterThanOrEqual(0);
  });
});
