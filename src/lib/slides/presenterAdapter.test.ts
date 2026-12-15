import { describe, expect, it } from 'vitest';
import type { Output } from '@/types/scenario';
import { parseDeck, parseDeckTemplate, resolveDeckTemplate } from './parseDeck';
import {
  classifySlidesExit,
  deriveSlidesPresenterAdapter,
  deriveSlidesPresenterAdapterFromMarkdown,
  flattenSlides,
  getDirectionalSlidesTarget,
  getSlidesPositionState,
  isImmediateSlidesNeighborTarget,
  isSlidesPosition,
  isSlidesPositionInDeck,
  type ResolvedSlidesOutput,
} from './presenterAdapter';

const STACKED_DECK = `---
theme: night
---
# H0 V0

<!-- notes: first note -->

--

## H0 V1

---

# H1 V0`;

function resolved(
  output: Output,
  gate: ResolvedSlidesOutput['gate'] = { visible: true, enabled: true }
): ResolvedSlidesOutput {
  return { output, gate };
}

describe('Slides presenter adapter positions', () => {
  it('validates exact non-negative safe-integer coordinates against the parsed deck', () => {
    const deck = parseDeck(STACKED_DECK);
    expect(isSlidesPosition({ horizontal: 0, vertical: 1 })).toBe(true);
    expect(isSlidesPosition({ horizontal: 0, vertical: 1, fragment: 0 })).toBe(false);
    expect(isSlidesPosition({ horizontal: 0.5, vertical: 0 })).toBe(false);
    expect(isSlidesPosition({ horizontal: -1, vertical: 0 })).toBe(false);
    expect(isSlidesPosition({ horizontal: Number.MAX_SAFE_INTEGER + 1, vertical: 0 })).toBe(false);
    expect(isSlidesPositionInDeck(deck, { horizontal: 1, vertical: 0 })).toBe(true);
    expect(isSlidesPositionInDeck(deck, { horizontal: 1, vertical: 1 })).toBe(false);
    expect(isSlidesPositionInDeck(deck, { horizontal: 2, vertical: 0 })).toBe(false);
  });

  it('flattens H/V stacks in authored order and derives immediate state', () => {
    const deck = parseDeck(STACKED_DECK);
    expect(flattenSlides(deck).map(({ position }) => position)).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]);

    expect(getSlidesPositionState(deck, { horizontal: 0, vertical: 1 })).toEqual({
      position: { horizontal: 0, vertical: 1 },
      ordinal: 2,
      total: 3,
      isFirst: false,
      isFinal: false,
      previous: { horizontal: 0, vertical: 0 },
      next: { horizontal: 1, vertical: 0 },
      current: { content: '## H0 V1', note: undefined },
      nextSubSlide: { content: '# H1 V0', note: undefined },
      currentNote: null,
    });
  });

  it('exposes first/final state and the current subslide note', () => {
    const deck = parseDeck(STACKED_DECK);
    const first = getSlidesPositionState(deck, { horizontal: 0, vertical: 0 });
    const final = getSlidesPositionState(deck, { horizontal: 1, vertical: 0 });

    expect(first).toMatchObject({
      ordinal: 1,
      total: 3,
      isFirst: true,
      isFinal: false,
      previous: null,
      currentNote: 'first note',
    });
    expect(final).toMatchObject({
      ordinal: 3,
      total: 3,
      isFirst: false,
      isFinal: true,
      next: null,
      nextSubSlide: null,
    });
  });

  it('accepts only an absolute immediate previous or next target', () => {
    const deck = parseDeck(STACKED_DECK);
    const first = { horizontal: 0, vertical: 0 };
    const middle = { horizontal: 0, vertical: 1 };
    const final = { horizontal: 1, vertical: 0 };

    expect(isImmediateSlidesNeighborTarget(deck, middle, first)).toBe(true);
    expect(isImmediateSlidesNeighborTarget(deck, middle, final)).toBe(true);
    expect(isImmediateSlidesNeighborTarget(deck, first, final)).toBe(false);
    expect(isImmediateSlidesNeighborTarget(deck, middle, middle)).toBe(false);
    expect(isImmediateSlidesNeighborTarget(deck, middle, { horizontal: 1, vertical: 1 })).toBe(
      false
    );
  });

  it('uses vertical arrows within a stack and horizontal arrows at deterministic V0 entry', () => {
    const deck = parseDeck('# H0 V0\n\n--\n\n## H0 V1\n\n---\n\n# H1 V0\n\n--\n\n## H1 V1');

    expect(getDirectionalSlidesTarget(deck, { horizontal: 0, vertical: 0 }, 'down')).toEqual({
      horizontal: 0,
      vertical: 1,
    });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 0, vertical: 1 }, 'up')).toEqual({
      horizontal: 0,
      vertical: 0,
    });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 0, vertical: 1 }, 'right')).toEqual({
      horizontal: 1,
      vertical: 0,
    });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 1 }, 'left')).toEqual({
      horizontal: 0,
      vertical: 0,
    });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 0, vertical: 0 }, 'up')).toBeNull();
    expect(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 1 }, 'down')).toBeNull();
  });

  it('lands back moves on the target slide fully revealed and forward moves on its first step', () => {
    const deck = parseDeck(
      '# A\n\n<span class="fragment">a1</span>\n<span class="fragment">a2</span>\n\n---\n\n# B\n\n<span class="fragment">b1</span>\n\n--\n\n# B down\n\n<span class="fragment">c1</span>'
    );
    expect(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 0 }, 'left')).toEqual({
      horizontal: 0,
      vertical: 0,
      step: 2,
    });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 1 }, 'up')).toEqual({
      horizontal: 1,
      vertical: 0,
      step: 1,
    });
    expect(
      getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 0, step: 1 }, 'down')
    ).toEqual({
      horizontal: 1,
      vertical: 1,
    });
    expect(
      getDirectionalSlidesTarget(deck, { horizontal: 0, vertical: 0, step: 2 }, 'right')
    ).toEqual({
      horizontal: 1,
      vertical: 0,
    });
    const back = getSlidesPositionState(deck, { horizontal: 1, vertical: 0 })?.previous;
    expect(back).toEqual(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 0 }, 'left'));
  });

  it('reveals and hides build steps with every arrow before changing slide', () => {
    const deck = parseDeck(
      '# A\n\n<span class="fragment">a1</span>\n<span class="fragment">a2</span>\n<span class="fragment">a3</span>\n\n---\n\n# B'
    );
    const at = (step?: number) => ({ horizontal: 0, vertical: 0, ...(step ? { step } : {}) });
    for (const forward of ['right', 'down'] as const) {
      expect(getDirectionalSlidesTarget(deck, at(), forward)).toEqual(at(1));
      expect(getDirectionalSlidesTarget(deck, at(1), forward)).toEqual(at(2));
      expect(getDirectionalSlidesTarget(deck, at(2), forward)).toEqual(at(3));
    }
    expect(getDirectionalSlidesTarget(deck, at(3), 'right')).toEqual({
      horizontal: 1,
      vertical: 0,
    });
    // A deck without vertical stacks is one row, so Down also moves on (and Up back).
    expect(getDirectionalSlidesTarget(deck, at(3), 'down')).toEqual({ horizontal: 1, vertical: 0 });
    expect(getDirectionalSlidesTarget(deck, { horizontal: 1, vertical: 0 }, 'up')).toEqual(at(3));
    for (const back of ['left', 'up'] as const) {
      expect(getDirectionalSlidesTarget(deck, at(3), back)).toEqual(at(2));
      expect(getDirectionalSlidesTarget(deck, at(1), back)).toEqual(at());
    }
    // Every arrow agrees with the linear Space order.
    const state = getSlidesPositionState(deck, at(1));
    expect(getDirectionalSlidesTarget(deck, at(1), 'right')).toEqual(state?.next);
    expect(getDirectionalSlidesTarget(deck, at(1), 'left')).toEqual(state?.previous);
  });

  it('keeps one slide ordinal while adding a reveal step', () => {
    const adapter = deriveSlidesPresenterAdapterFromMarkdown(
      '# Surface\n\n<span class="fragment">Later</span>',
      { horizontal: 0, vertical: 0 }
    );

    expect(adapter.status).toBe('available');
    if (adapter.status !== 'available') return;
    expect(adapter.state.total).toBe(1);
    expect(adapter.state.current.content).toContain('class="fragment"');
    expect(adapter.state.next).toEqual({ horizontal: 0, vertical: 0, step: 1 });
  });

  it('keeps authored ordinals and neighbors when runtime content injects separators or becomes empty', () => {
    const authored = '# First {{first}}\n\n--\n\n## Middle\n\n---\n\n{{last}}';
    const runtime = resolveDeckTemplate(parseDeckTemplate(authored), (source) =>
      source.replace('{{first}}', 'resolved\n---\nphantom\n--\ncontent').replace('{{last}}', '')
    );
    const middle = getSlidesPositionState(runtime, { horizontal: 0, vertical: 1 });
    const final = getSlidesPositionState(runtime, { horizontal: 1, vertical: 0 });

    expect(flattenSlides(runtime).map(({ position }) => position)).toEqual([
      { horizontal: 0, vertical: 0 },
      { horizontal: 0, vertical: 1 },
      { horizontal: 1, vertical: 0 },
    ]);
    expect(middle).toMatchObject({
      ordinal: 2,
      total: 3,
      isFirst: false,
      isFinal: false,
      previous: { horizontal: 0, vertical: 0 },
      next: { horizontal: 1, vertical: 0 },
    });
    expect(final).toMatchObject({
      ordinal: 3,
      total: 3,
      isFirst: false,
      isFinal: true,
      previous: { horizontal: 0, vertical: 1 },
      next: null,
    });
    expect(runtime.slides[0].stack[0].content).toContain('phantom');
    expect(runtime.slides[1].stack[0].content).toBe('');
  });

  it('makes empty and filtered-empty decks unavailable without inventing a position', () => {
    expect(deriveSlidesPresenterAdapterFromMarkdown('', { horizontal: 0, vertical: 0 })).toEqual({
      status: 'unavailable',
      reason: 'empty-deck',
    });
    expect(
      deriveSlidesPresenterAdapterFromMarkdown('---\n--\n---', { horizontal: 0, vertical: 0 })
    ).toEqual({ status: 'unavailable', reason: 'empty-deck' });
  });
});

describe('Slides presenter adapter exits', () => {
  it('ignores hidden outputs and treats omitted button type as eligible even when disabled', () => {
    const hiddenLink = resolved(
      { id: 'hidden-link', type: 'link', label: 'Hidden' },
      { visible: false, enabled: false }
    );
    const disabledButton = resolved(
      { id: 'continue', label: 'Continue' },
      { visible: true, enabled: false, reason: 'Wait' }
    );

    expect(classifySlidesExit([hiddenLink, disabledButton])).toEqual({
      kind: 'single',
      exit: { outputId: 'continue', label: 'Continue', enabled: false },
    });
  });

  it('classifies zero, multiple buttons, and visible non-button outputs', () => {
    expect(classifySlidesExit([])).toEqual({ kind: 'none' });
    expect(
      classifySlidesExit([
        resolved({ id: 'one', type: 'button', label: 'One' }),
        resolved({ id: 'two', type: 'button', label: 'Two' }, { visible: true, enabled: false }),
        resolved({ id: 'hidden', type: 'button' }, { visible: false, enabled: false }),
      ])
    ).toEqual({
      kind: 'choices',
      choices: [
        { outputId: 'one', label: 'One', enabled: true },
        { outputId: 'two', label: 'Two', enabled: false },
      ],
    });
    expect(classifySlidesExit([resolved({ id: 'link', type: 'link' })])).toEqual({
      kind: 'unsupported',
      reason: 'visible-non-button-output',
    });
  });

  it('projects the one eligible exit only on the final surface', () => {
    const deck = parseDeck(STACKED_DECK);
    const outputs = [resolved({ id: 'continue', type: 'button', label: 'Continue' })];

    expect(
      deriveSlidesPresenterAdapter(deck, { horizontal: 0, vertical: 1 }, outputs)
    ).toMatchObject({ status: 'available', exit: null });
    expect(
      deriveSlidesPresenterAdapter(deck, { horizontal: 1, vertical: 0 }, outputs)
    ).toMatchObject({
      status: 'available',
      exit: { outputId: 'continue', label: 'Continue', enabled: true },
    });
  });

  it('makes only the adapter unavailable for unsupported visible exits', () => {
    const deck = parseDeck(STACKED_DECK);
    expect(
      deriveSlidesPresenterAdapter(deck, { horizontal: 0, vertical: 0 }, [
        resolved({ id: 'area', type: 'area' }),
      ])
    ).toEqual({ status: 'unavailable', reason: 'visible-non-button-output' });
  });

  it('offers two or more buttons as choices only on the final surface', () => {
    const deck = parseDeck(STACKED_DECK);
    const outputs = [
      resolved({ id: 'one', type: 'button', label: 'Contain' }),
      resolved({ id: 'two', label: 'Escalate' }),
    ];
    expect(
      deriveSlidesPresenterAdapter(deck, { horizontal: 0, vertical: 0 }, outputs)
    ).toMatchObject({ status: 'available', exit: null, choices: [] });
    expect(
      deriveSlidesPresenterAdapter(deck, { horizontal: 1, vertical: 0 }, outputs)
    ).toMatchObject({
      status: 'available',
      exit: null,
      choices: [
        { outputId: 'one', label: 'Contain', enabled: true },
        { outputId: 'two', label: 'Escalate', enabled: true },
      ],
    });
  });
});
