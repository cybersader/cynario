/**
 * Onboarding tour REGISTRY — the house registry idiom (mirrors MODE_REGISTRY /
 * sceneLenses.ts test conventions). Covers the shape contract every future
 * registered Tour must hold, the fail-safe `getTour` fallback, and the
 * do-to-advance / click-through / observe-only step-kind split the design
 * (dd-2026-07-11 §4) locks in.
 */
import { describe, it, expect } from 'vitest';
import {
  BUILDER_FIRST_RUN_TOUR,
  TOUR_REGISTRY,
  getTour,
  EMPTY_TOUR_CONTEXT,
  type TourContext,
} from './tourRegistry';

describe('BUILDER_FIRST_RUN_TOUR', () => {
  it('has the seven beats from dd §4 (welcome + 5 loop steps + handoff = 8 entries)', () => {
    expect(BUILDER_FIRST_RUN_TOUR.steps.map((s) => s.id)).toEqual([
      'welcome',
      'open-scene',
      'write-markup',
      'insert-block',
      'see-the-tie',
      'wire-the-lens',
      'test-scene',
      'handoff',
    ]);
  });

  it('is versioned starting at 1', () => {
    expect(BUILDER_FIRST_RUN_TOUR.version).toBe(1);
  });

  it('Steps 0 and 7 (welcome/handoff) are click-through with no gesture predicate', () => {
    const welcome = BUILDER_FIRST_RUN_TOUR.steps[0];
    const handoff = BUILDER_FIRST_RUN_TOUR.steps[BUILDER_FIRST_RUN_TOUR.steps.length - 1];
    expect(welcome.clickThrough).toBe(true);
    expect(welcome.advanceWhen).toBeUndefined();
    expect(welcome.showSkip).toBe(true);
    expect(welcome.ctaLabel).toBe('Start');
    expect(handoff.clickThrough).toBe(true);
    expect(handoff.advanceWhen).toBeUndefined();
    expect(handoff.ctaLabel).toBe('Done');
  });

  it('Step 4 (see-the-tie) is observe-only with no gesture predicate', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'see-the-tie');
    expect(step?.observeOnly).toBe(true);
    expect(step?.advanceWhen).toBeUndefined();
    expect(step?.anchor).toBe('none');
  });

  it('do-to-advance steps (1/2/3/5/6) each declare a real anchor + advanceWhen', () => {
    const doToAdvanceIds = [
      'open-scene',
      'write-markup',
      'insert-block',
      'wire-the-lens',
      'test-scene',
    ];
    for (const id of doToAdvanceIds) {
      const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === id);
      expect(step, id).toBeDefined();
      expect(step?.advanceWhen, id).toBeInstanceOf(Function);
      expect(step?.anchor, id).not.toBe('center');
      expect(step?.anchor, id).not.toBe('none');
      expect(step?.clickThrough, id).not.toBe(true);
      expect(step?.observeOnly, id).not.toBe(true);
    }
  });

  it('anchors point at the real data-tour elements the build wires up', () => {
    const anchors = BUILDER_FIRST_RUN_TOUR.steps.map((s) => s.anchor);
    // Steps 3 and 5 both live in the Paths lens but anchor the SPECIFIC button
    // each beat needs (add-path / connect-choice), not the lens tab itself —
    // an end-to-end walk caught a card anchored to the tab overlapping (and
    // blocking clicks on) the real row underneath it.
    expect(anchors).toEqual(
      expect.arrayContaining([
        'start-node',
        'scene-editor',
        'add-path',
        'connect-choice',
        'test-scene',
      ])
    );
  });

  it('copy is verbatim from dd §4 (spot-check a couple of exact strings)', () => {
    const welcome = BUILDER_FIRST_RUN_TOUR.steps[0];
    expect(welcome.copy).toBe(
      "Let's build a tiny scenario together: three scenes, about a minute. You'll do each step yourself."
    );
    const insertBlock = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'insert-block');
    expect(insertBlock?.copy).toContain('Add path');
  });
});

describe('advanceWhen predicates', () => {
  const base: TourContext = EMPTY_TOUR_CONTEXT;

  it('open-scene fires only once the open Scene IS the Start node', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'open-scene')!;
    expect(step.advanceWhen!(base, base)).toBe(false);
    expect(step.advanceWhen!({ ...base, editorOpenIsStart: true }, base)).toBe(true);
  });

  it('write-markup requires BOTH the Start scene open AND non-empty content', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'write-markup')!;
    expect(step.advanceWhen!({ ...base, editorOpenIsStart: true }, base)).toBe(false);
    expect(step.advanceWhen!({ ...base, editorContentNonEmpty: true }, base)).toBe(false);
    expect(
      step.advanceWhen!({ ...base, editorOpenIsStart: true, editorContentNonEmpty: true }, base)
    ).toBe(true);
  });

  it('insert-block advances on a DELTA in placementNonce since the step became active', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'insert-block')!;
    const entered = { ...base, editorOpenIsStart: true, placementNonce: 3 };
    // same nonce as entry — a placement from BEFORE this step must not count
    expect(step.advanceWhen!({ ...entered }, entered)).toBe(false);
    expect(step.advanceWhen!({ ...entered, placementNonce: 4 }, entered)).toBe(true);
  });

  it('wire-the-lens advances once any edge exists from the open node', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'wire-the-lens')!;
    expect(step.advanceWhen!(base, base)).toBe(false);
    expect(step.advanceWhen!({ ...base, edgeFromOpenNodeExists: true }, base)).toBe(true);
  });

  it('test-scene advances on a DELTA in testLaunchNonce since the step became active', () => {
    const step = BUILDER_FIRST_RUN_TOUR.steps.find((s) => s.id === 'test-scene')!;
    const entered = { ...base, testLaunchNonce: 5 };
    expect(step.advanceWhen!({ ...entered }, entered)).toBe(false);
    expect(step.advanceWhen!({ ...entered, testLaunchNonce: 6 }, entered)).toBe(true);
  });
});

describe('getTour / TOUR_REGISTRY', () => {
  it('resolves the registered id', () => {
    expect(getTour('builder-first-run')).toBe(BUILDER_FIRST_RUN_TOUR);
  });

  it('falls back to the first registered Tour for an unknown id (fail-safe)', () => {
    expect(getTour('no-such-tour')).toBe(TOUR_REGISTRY[0]);
  });

  it('registry is non-empty and ordered (future Tours append)', () => {
    expect(TOUR_REGISTRY.length).toBeGreaterThan(0);
    expect(TOUR_REGISTRY[0]).toBe(BUILDER_FIRST_RUN_TOUR);
  });
});
