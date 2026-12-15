import { describe, expect, it } from 'vitest';
import {
  DESKTOP_ALLOWLIST,
  DESKTOP_SURFACES,
  applyDesktopAllowlist,
  surfaceUsableResult as desktopSurfaceUsableResult,
} from './desktopSmoke';
import {
  ALLOWLIST,
  SURFACES,
  applyAllowlist,
  surfaceUsableResult as mobileSurfaceUsableResult,
} from './mobileSmoke';

describe('smoke required-surface reachability policy', () => {
  it('requires an explicit usability assertion on every desktop and mobile surface', () => {
    expect(DESKTOP_SURFACES.every((surface) => surface.assertions.includes('surfaceUsable'))).toBe(
      true
    );
    expect(SURFACES.every((surface) => surface.assertions.includes('surfaceUsable'))).toBe(true);
  });

  it('turns NOT REACHED into a hard failure instead of a skipped cell', () => {
    expect(desktopSurfaceUsableResult(false, 'NOT REACHED: navigation failed')).toEqual({
      name: 'surfaceUsable',
      status: 'fail',
      detail: 'NOT REACHED: navigation failed',
    });
    expect(mobileSurfaceUsableResult(false, 'NOT REACHED: interaction failed')).toEqual({
      name: 'surfaceUsable',
      status: 'fail',
      detail: 'NOT REACHED: interaction failed',
    });
  });

  it('keeps reachability outside dated visual-debt allowlists', () => {
    expect(DESKTOP_ALLOWLIST.some((entry) => entry.assertion === 'surfaceUsable')).toBe(false);
    expect(ALLOWLIST.some((entry) => entry.assertion === 'surfaceUsable')).toBe(false);

    expect(
      applyDesktopAllowlist(
        desktopSurfaceUsableResult(false, 'NOT REACHED'),
        DESKTOP_SURFACES[0].id
      ).result.status
    ).toBe('fail');
    expect(
      applyAllowlist(mobileSurfaceUsableResult(false, 'NOT REACHED'), SURFACES[0].id, 390).result
        .status
    ).toBe('fail');
  });
});
