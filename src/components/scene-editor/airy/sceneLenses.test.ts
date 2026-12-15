/**
 * Scene LENSES registry — the right-sidebar lens strip (dd-2026-07-07, L1).
 *
 * Pins the house registry contract mirrored from RENDER_PIPELINES / MODE_REGISTRY:
 *   • an ORDERED list (the strip order is load-bearing);
 *   • the base ids are the promoted perspectives, renamed (rules/reads), plus
 *     'ending' — the authoring surface for a Scene with no paths (owner-decided
 *     2026-08-05: no outputs IS an ending). It is UNIVERSAL rather than
 *     leaf-only, so a Scene that still continues can explain why it is not an
 *     ending yet;
 *   • `getLens` resolves by id and FALLS BACK to the first lens (fail-safe).
 */
import { describe, it, expect } from 'vitest';
import { LENSES, getLens, resolveLenses, CONTRIBUTED_LENSES, type LensId } from './sceneLenses';
import { getMode } from './modes';

describe('LENSES registry', () => {
  it('is the base strip in order — Paths, Rules, Reads, Facilitation, Ending, then Style', () => {
    expect(LENSES.map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
    ]);
    expect(LENSES.map((l) => l.label)).toEqual([
      'Paths',
      'Rules',
      'Reads',
      'Facilitation',
      'Ending',
      'Style',
    ]);
  });

  // Case-INSENSITIVE since 2026-08-08: the owner retired "Logic" outright, so a
  // lowercase "…arrive/leave logic." in a tooltip is the same retired word — the
  // blurb now says what the lens does in the strip's own vocabulary.
  it('never labels a lens with a retired perspective name (Logic/Bindings)', () => {
    const RETIRED = /\blogic\b|\bbindings\b/i;
    for (const lens of [...LENSES, ...Object.values(CONTRIBUTED_LENSES)]) {
      expect(lens.label).not.toMatch(RETIRED);
      expect(lens.blurb).not.toMatch(RETIRED);
    }
  });

  it('every entry carries a non-empty label + blurb (the strip tooltip)', () => {
    for (const lens of LENSES) {
      expect(lens.label.length).toBeGreaterThan(0);
      expect(lens.blurb.length).toBeGreaterThan(0);
    }
  });
});

describe('getLens', () => {
  it('resolves a known id to its entry', () => {
    expect(getLens('paths')).toBe(LENSES[0]);
    expect(getLens('rules').id).toBe('rules');
    expect(getLens('reads').id).toBe('reads');
    expect(getLens('facilitation').id).toBe('facilitation');
    expect(getLens('ending').id).toBe('ending');
    expect(getLens('style').id).toBe('style');
  });

  it('falls back to the first lens for an unknown id (fail-safe)', () => {
    expect(getLens('nope' as LensId)).toBe(LENSES[0]);
  });

  it('resolves a CONTRIBUTED id (regions) to its entry', () => {
    expect(getLens('regions')).toBe(CONTRIBUTED_LENSES.regions);
    expect(getLens('regions').label).toBe('Regions');
  });
});

describe('resolveLenses — mode-contributed strip (dd §4)', () => {
  it('is the base strip when a Mode contributes nothing', () => {
    expect(resolveLenses().map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
    ]);
    expect(resolveLenses([]).map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
    ]);
  });

  it('appends a contributed lens AFTER the base strip', () => {
    expect(resolveLenses(['regions']).map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
      'regions',
    ]);
  });

  it('skips a contributed id with no registered entry (fail-safe)', () => {
    expect(resolveLenses(['nope' as LensId]).map((l) => l.id)).toEqual([
      'paths',
      'rules',
      'reads',
      'facilitation',
      'ending',
      'style',
    ]);
  });

  // The GATING contract: 'regions' shows ONLY where the active Mode names it.
  it("shows 'regions' only in Video Mode, never in the others", () => {
    const has = (mode: Parameters<typeof getMode>[0]) =>
      resolveLenses(getMode(mode).lenses ?? []).some((l) => l.id === 'regions');
    expect(has('video')).toBe(true);
    for (const other of ['decision', 'slides', 'quiz', 'custom'] as const)
      expect(has(other)).toBe(false);
  });
});
