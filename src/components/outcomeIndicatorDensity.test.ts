import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Owner report (2026-08-05): "Successful outcome" took over the Scenes Explorer
 * row so a Scene called "Done" rendered as "D", and the same badge overflowed the
 * right edge of a canvas Scene node.
 *
 * Owner decision (2026-08-10): Explorer rows use a compact coloured dot with the
 * full status in `title` + `aria-label`; canvas nodes keep the dense text badge.
 */
describe('outcome indicator density contract', () => {
  const indicator = readFileSync(resolve('src/components/OutcomeIndicator.svelte'), 'utf8');
  const explorer = readFileSync(
    resolve('src/components/scene-editor/airy/AiryExplorer.svelte'),
    'utf8'
  );
  const node = readFileSync(resolve('src/components/nodes/UnifiedNode.svelte'), 'utf8');

  it('offers a dense variant that can shrink instead of pushing siblings out', () => {
    expect(indicator).toContain('dense = false');
    expect(indicator).toContain("'min-w-0 max-w-full shrink'");
    expect(indicator).toContain("'shrink-0'");
  });

  it('offers both narrow-rail treatments without losing the full accessible label', () => {
    expect(indicator).toContain("overflowMode = 'end'");
    expect(indicator).toContain("overflowMode?: 'end' | 'middle' | 'wrap'");
    expect(indicator).toContain("overflowMode === 'middle'");
    expect(indicator).toContain("overflowMode === 'wrap'");
    expect(indicator).toContain('title={dense ? presentation.label : undefined}');
    expect(indicator).toContain('aria-label={presentation.label}');
    expect(indicator).toContain('line-clamp-2');
  });

  it('still renders a distinct icon shape per outcome type', () => {
    for (const icon of ['check-circle', 'x-diamond', 'minus-hexagon', 'stop-square']) {
      expect(indicator).toContain(`data-outcome-icon="${icon}"`);
    }
  });

  it('uses an accessible dot in the Explorer instead of a text badge', () => {
    expect(explorer).toContain('data-outcome-dot={outcome.type}');
    expect(explorer).toContain('aria-label={outcome.label}');
    expect(explorer).toContain('title={outcome.label}');
    expect(explorer).not.toContain('<OutcomeIndicator presentation={outcome} dense />');
  });

  it('middle mode lets BOTH halves shrink — no shrink-0 suffix (repair 2026-08-10)', () => {
    // Measured before the repair: a 78-char label forced a 296px chip into a
    // 95px slot because the suffix half refused to shrink.
    const middleStart = indicator.indexOf("dense && overflowMode === 'middle'");
    const middleBlock = indicator.slice(
      middleStart,
      indicator.indexOf("overflowMode === 'wrap'", middleStart)
    );
    expect(middleBlock).not.toContain('shrink-0');
    expect(middleBlock).toContain('[direction:rtl]');
    expect(middleBlock).toContain('<bdi>');
  });

  it('caps the badge on a canvas node so it cannot overflow the node edge', () => {
    expect(node).toContain('max-w-[52%]');
    // The indicator invocation is now multi-line (it passes overflowMode);
    // assert the parts rather than one exact single-line string.
    expect(node).toContain('presentation={outcomeMeta}');
    expect(node).toContain('variant="inverse"');
    expect(node).toContain('font-medium text-sm truncate min-w-0');
  });
});

// The chip A/B toggle's REAL behaviour — both named surfaces rendered under each
// mode, with the two treatments asserted to differ in live DOM, including the
// label text each mode promises — now lives in
// `outcomeIndicatorModes.render.test.ts` (2026-08-19).
//
// What used to be here checked that both files contained the prop expression.
// That would have passed even if the two modes rendered identically, which is
// the one thing an A/B has to rule out.
