import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeConvergentChromeHeight } from './authoringStage';

const originalResizeObserver = globalThis.ResizeObserver;

afterEach(() => {
  globalThis.ResizeObserver = originalResizeObserver;
  vi.restoreAllMocks();
});

describe('observeConvergentChromeHeight', () => {
  it('keeps a high-water reserve within one cycle and allows a restarted cycle to shrink', () => {
    let notify = (() => {}) as ResizeObserverCallback;
    class FakeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        notify = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;

    const element = document.createElement('div');
    let measuredHeight = 80;
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(
      () => ({ height: measuredHeight }) as DOMRect
    );
    const heights: number[] = [];

    const stopFirst = observeConvergentChromeHeight(element, (height) => heights.push(height));
    measuredHeight = 120;
    notify([], {} as ResizeObserver);
    measuredHeight = 70;
    notify([], {} as ResizeObserver);
    stopFirst();
    expect(heights).toEqual([80, 120, 120]);

    const restarted: number[] = [];
    observeConvergentChromeHeight(element, (height) => restarted.push(height))();
    expect(restarted).toEqual([70]);
  });
});
