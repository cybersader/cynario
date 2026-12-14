// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkAppThemeContrast, contrastRatio } from '../../../scripts/check-app-theme-contrast';

const results = checkAppThemeContrast();

describe('app theme contrast contract', () => {
  it('uses the WCAG relative luminance scale', () => {
    expect(contrastRatio([0, 0, 0], [255, 255, 255])).toBe(21);
    expect(contrastRatio([127, 127, 127], [127, 127, 127])).toBe(1);
  });

  it.each(Object.entries(results))('%s token pairs meet WCAG AA', (_name, pairs) => {
    expect(pairs.length).toBeGreaterThan(100);
    expect(pairs.filter((pair) => pair.ratio < pair.minimum)).toEqual([]);
  });
});
