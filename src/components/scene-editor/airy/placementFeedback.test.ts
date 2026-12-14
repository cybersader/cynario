import { describe, it, expect } from 'vitest';
import { markerVisibility, markerLine } from './placementFeedback';

// The engine's rendered shapes (markdoc.ts), reproduced minimally so the pure
// visibility decision is tested against real output fragments. Markdoc is the
// ONLY engine with a placement-marker construct, so it is the engine under test
// everywhere except the explicit engine-awareness block below.
const liveChoice = (id: string) =>
  `<p><a href="#" data-choice-id="${id}" class="cy-choice">Go</a></p>`;
const disabledChoice = `<p><span class="cy-choice cy-choice-disabled">Go</span></p>`;
const inputSlot = (id: string) => `<div class="cy-input-slot" data-input-id="${id}"></div>`;

describe('markerVisibility — choices', () => {
  it("'live' rendered with data-choice-id → flashable + shown", () => {
    const v = markerVisibility(liveChoice('c1'), 'c1', 'choice', 'live', 'markdoc');
    expect(v).toEqual({ flashable: true, shown: true });
  });

  it("'disabled' → shown-but-inert (visible, not flashable), no reason", () => {
    const v = markerVisibility(disabledChoice, 'c1', 'choice', 'disabled', 'markdoc');
    expect(v.shown).toBe(true);
    expect(v.flashable).toBe(false);
    expect(v.reason).toBeUndefined();
  });

  it("'hidden' → not shown, guard reason", () => {
    const v = markerVisibility('<p>plain prose Go</p>', 'c1', 'choice', 'hidden', 'markdoc');
    expect(v.shown).toBe(false);
    expect(v.flashable).toBe(false);
    expect(v.reason).toMatch(/guard is currently false/);
  });

  it("gate 'live' but id absent → reports the absence and claims NO cause", () => {
    // A surrounding conditional is only ONE candidate here (an edited-away
    // marker and an unrendered section look identical), so the verdict must not
    // name one. Previously this asserted a confident "conditional" reason.
    const v = markerVisibility('<p>nothing here</p>', 'c1', 'choice', 'live', 'markdoc');
    expect(v.shown).toBe(false);
    expect(v.flashable).toBe(false);
    expect(v.reason).toBeUndefined();
  });

  it('dangling id (null gate) → not wired up', () => {
    const v = markerVisibility('<p>x</p>', 'c1', 'choice', null, 'markdoc');
    expect(v.shown).toBe(false);
    expect(v.reason).toMatch(/isn't wired up/);
  });

  it('prose or a code span quoting the attribute is NOT a render (no false "shown")', () => {
    // The note reads the emitted ELEMENT, not the HTML as a string, so content
    // that merely talks about the attribute cannot make it claim visibility.
    for (const html of [
      '<p>set data-choice-id="c1" on the anchor</p>',
      '<p><code>&lt;a data-choice-id="c1" class="cy-choice"&gt;</code></p>',
    ]) {
      const v = markerVisibility(html, 'c1', 'choice', 'live', 'markdoc');
      expect(v.flashable).toBe(false);
      expect(v.shown).toBe(false);
    }
  });

  it('does not partial-match a longer id', () => {
    // 'c1' must not be reported visible by 'c10's attribute.
    const v = markerVisibility(liveChoice('c10'), 'c1', 'choice', 'live', 'markdoc');
    expect(v.flashable).toBe(false);
    expect(v.shown).toBe(false);
  });
});

describe('markerVisibility — engine awareness', () => {
  // Measured: legacy + remark have no placement-marker construct, so
  // `[Go](choice:o1)` renders as a bare `<a>Go</a>` — no id, no affordance.
  // The note must name THAT, never a conditional it never checked.
  for (const [engine, name] of [
    ['legacy', 'Legacy'],
    ['remark', 'remark'],
  ] as const) {
    it(`${engine}: a live choice that cannot render names the engine, not a conditional`, () => {
      const v = markerVisibility('<p>Go</p>', 'c1', 'choice', 'live', engine);
      expect(v.shown).toBe(false);
      expect(v.flashable).toBe(false);
      expect(v.reason).toBe(`the ${name} engine doesn't render placed markers`);
      expect(v.reason).not.toMatch(/conditional/);
    });

    it(`${engine}: an input placement reports the engine too`, () => {
      const v = markerVisibility('<p>only prose</p>', 'a1', 'input', 'live', engine);
      expect(v.shown).toBe(false);
      expect(v.reason).toMatch(/doesn't render placed markers/);
    });

    it(`${engine}: a hidden guard does not mask the engine cause`, () => {
      // Even a live guard would not render here, so the engine is the honest
      // cause to report — the guard is not the operative one.
      const v = markerVisibility('<p>Go</p>', 'c1', 'choice', 'hidden', engine);
      expect(v.reason).toMatch(/doesn't render placed markers/);
    });

    it(`${engine}: a dangling id is still reported as broken wiring first`, () => {
      const v = markerVisibility('<p>Go</p>', 'c1', 'choice', null, engine);
      expect(v.reason).toMatch(/isn't wired up/);
    });
  }
});

describe('markerVisibility — inputs', () => {
  it('slot rendered with data-input-id → flashable + shown', () => {
    const v = markerVisibility(inputSlot('a1'), 'a1', 'input', 'live', 'markdoc');
    expect(v).toEqual({ flashable: true, shown: true });
  });

  it('absent slot with a resolving gate → absence reported, no cause claimed', () => {
    // Previously asserted a "conditional" reason; nothing here establishes one.
    const v = markerVisibility('<p>only prose</p>', 'a1', 'input', 'live', 'markdoc');
    expect(v.shown).toBe(false);
    expect(v.reason).toBeUndefined();
  });

  it('dangling input (null gate) → not wired up', () => {
    const v = markerVisibility('', 'a1', 'input', null, 'markdoc');
    expect(v.shown).toBe(false);
    expect(v.reason).toMatch(/input isn't wired up/);
  });
});

describe('markerLine', () => {
  const content = [
    'line one',
    'line two',
    'here [Go](choice:c1) inline',
    'and [Ans](input:a1)',
  ].join('\n');

  it('locates a choice marker line (1-based)', () => {
    expect(markerLine(content, 'c1', 'choice')).toBe(3);
  });

  it('locates an input marker line', () => {
    expect(markerLine(content, 'a1', 'input')).toBe(4);
  });

  it('returns null when the marker is absent', () => {
    expect(markerLine(content, 'nope', 'choice')).toBeNull();
    expect(markerLine('', 'c1', 'choice')).toBeNull();
  });
});
