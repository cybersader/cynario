/**
 * Shared vitest setup (jsdom).
 *
 * CodeMirror measures text by calling `Range.getClientRects` /
 * `getBoundingClientRect` inside requestAnimationFrame callbacks. jsdom
 * implements neither, and a measure scheduled just before a test unmounts its
 * editor fires AFTER teardown — an uncaught `getClientRects is not a function`
 * that fails the whole run as an error even with every test green (first seen
 * on CI 2026-08-10, where slower timing let the rAF land post-unmount; fast
 * local runs hid it). Stubbing the two APIs with zero-rects makes CodeMirror's
 * measure loop a harmless no-op everywhere — tests never assert on real pixel
 * geometry in jsdom (pixel proofs run in the Chromium gates).
 */
const zeroRect = {
  x: 0,
  y: 0,
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  width: 0,
  height: 0,
  toJSON: () => ({}),
} as DOMRect;

const emptyRectList = (): DOMRectList => {
  const list = [] as unknown as DOMRectList & DOMRect[];
  (list as unknown as { item: (i: number) => DOMRect | null }).item = () => null;
  return list;
};

if (typeof Range !== 'undefined') {
  if (typeof Range.prototype.getClientRects !== 'function') {
    Range.prototype.getClientRects = emptyRectList;
  }
  if (typeof Range.prototype.getBoundingClientRect !== 'function') {
    Range.prototype.getBoundingClientRect = () => zeroRect;
  }
}
