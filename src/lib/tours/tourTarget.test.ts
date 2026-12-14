import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveTourTarget, tourTargetIsInViewport } from './tourTarget';

function makeRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    top: y,
    left: x,
    width,
    height,
    right: x + width,
    bottom: y + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function target(anchor: string, rect: DOMRect): HTMLButtonElement {
  const button = document.createElement('button');
  button.dataset.tour = anchor;
  vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(rect);
  document.body.appendChild(button);
  return button;
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('resolveTourTarget', () => {
  it('ignores the hidden responsive copy and picks the rendered control', () => {
    target('add-path', makeRect(0, 0, 0, 0));
    const visible = target('add-path', makeRect(720, 160, 90, 36));

    expect(resolveTourTarget('add-path')?.element).toBe(visible);
  });

  it('treats a matching 0×0 element as missing, not as a usable anchor', () => {
    target('add-path', makeRect(0, 0, 0, 0));

    expect(resolveTourTarget('add-path')).toBeNull();
  });

  it('prefers an in-viewport candidate over a rendered off-screen duplicate', () => {
    target('connect-choice', makeRect(720, 1200, 90, 28));
    const visible = target('connect-choice', makeRect(720, 220, 90, 28));

    const resolved = resolveTourTarget('connect-choice');
    expect(resolved?.element).toBe(visible);
    expect(resolved?.inViewport).toBe(true);
  });

  it('returns an off-screen rendered target so the spotlight can scroll to it', () => {
    const offscreen = target('test-scene', makeRect(50, 1200, 120, 30));

    const resolved = resolveTourTarget('test-scene');
    expect(resolved?.element).toBe(offscreen);
    expect(resolved?.inViewport).toBe(false);
  });

  it('rejects disabled and aria-hidden controls', () => {
    const disabled = target('add-path', makeRect(20, 20, 80, 30));
    disabled.disabled = true;
    const hiddenParent = document.createElement('div');
    hiddenParent.setAttribute('aria-hidden', 'true');
    const hidden = target('add-path', makeRect(20, 80, 80, 30));
    hiddenParent.appendChild(hidden);
    document.body.appendChild(hiddenParent);

    expect(resolveTourTarget('add-path')).toBeNull();
  });
});

describe('tourTargetIsInViewport', () => {
  it('requires a rectangle to intersect both viewport axes', () => {
    expect(tourTargetIsInViewport(makeRect(10, 10, 40, 40))).toBe(true);
    expect(tourTargetIsInViewport(makeRect(-100, 10, 40, 40))).toBe(false);
    expect(tourTargetIsInViewport(makeRect(10, 900, 40, 40))).toBe(false);
  });
});
