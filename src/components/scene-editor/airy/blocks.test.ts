/**
 * BLOCKS-1 — the per-Mode Insert-block grouping (data-driven, beside the
 * authoring/render registries). `captureBlocksForMode` splits the capture blocks
 * into the "For this mode" (mode-affine, one-click) and "Everywhere" (universal)
 * groups the toolbar renders. Custom is the floor: it surfaces EVERY mode-affine
 * block; Slides contributes none (its "For this mode" group is empty → hidden).
 */
import { describe, it, expect } from 'vitest';
import { captureBlocksForMode, CAPTURE_BLOCKS } from './constructs';

const forMode = (m: Parameters<typeof captureBlocksForMode>[0]) =>
  captureBlocksForMode(m).forMode.map((b) => b.id);
const everywhere = (m: Parameters<typeof captureBlocksForMode>[0]) =>
  captureBlocksForMode(m).everywhere.map((b) => b.id);

describe('captureBlocksForMode — per-Mode block filtering', () => {
  it('Quiz + Decision headline "Multiple choice" under "For this mode"', () => {
    expect(forMode('quiz')).toContain('multiple-choice');
    expect(forMode('decision')).toContain('multiple-choice');
  });

  it('Slides contributes no mode-affine block (the group is hidden)', () => {
    expect(forMode('slides')).toEqual([]);
  });

  it('Custom is the floor — it surfaces every mode-affine block', () => {
    const affine = CAPTURE_BLOCKS.filter((b) => b.modes).map((b) => b.id);
    expect(forMode('custom')).toEqual(affine);
    expect(forMode('custom')).toContain('multiple-choice');
  });

  it('"Capture field" is a universal Everywhere block in every Mode', () => {
    for (const m of ['quiz', 'decision', 'slides', 'video', 'custom'] as const) {
      expect(everywhere(m)).toContain('capture-field');
    }
  });

  it('a mode-affine block never also appears in Everywhere (no duplication)', () => {
    for (const m of ['quiz', 'decision', 'slides', 'custom'] as const) {
      const { forMode: fm, everywhere: ev } = captureBlocksForMode(m);
      const ids = new Set(ev.map((b) => b.id));
      expect(fm.every((b) => !ids.has(b.id))).toBe(true);
    }
  });
});
