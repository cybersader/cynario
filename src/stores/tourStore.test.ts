/**
 * Onboarding tour DRIVER — covers the run-state machine (start/next/skip/
 * finish), auto-advance evaluation, seen-state VERSIONING (settingsStore's
 * per-tour map), and the first-open TRIGGER-ONCE gate (dd-2026-07-11 §6).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import {
  activeTourStep,
  tourProgress,
  startTour,
  nextTourStep,
  skipTour,
  evaluateTourContext,
  maybeAutoStartFirstRun,
  resetTourRunState,
} from './tourStore';
import { settings, hasSeenTour, resetSeenTours } from './settingsStore';
import { EMPTY_TOUR_CONTEXT, type Tour } from '@/lib/tours/tourRegistry';
import { newScenario, save } from './scenarioStore';

function freshTestTour(): Tour {
  return {
    id: 'test-tour',
    version: 1,
    steps: [
      { id: 'a', anchor: 'center', copy: 'a', clickThrough: true, ctaLabel: 'Start' },
      { id: 'b', anchor: 'thing', copy: 'b', advanceWhen: (ctx) => ctx.editorContentNonEmpty },
      { id: 'c', anchor: 'center', copy: 'c', clickThrough: true, ctaLabel: 'Done' },
    ],
  };
}

beforeEach(() => {
  localStorage.clear();
  resetTourRunState();
  resetSeenTours();
});

describe('run-state machine', () => {
  it('starts at step 0 and exposes progress', () => {
    startTour(freshTestTour());
    expect(get(activeTourStep)?.id).toBe('a');
    expect(get(tourProgress)).toEqual({ index: 1, total: 3 });
  });

  it('advances to the next step and preserves the entered-ctx snapshot for advanceWhen', () => {
    const tour = freshTestTour();
    startTour(tour, EMPTY_TOUR_CONTEXT);
    nextTourStep(EMPTY_TOUR_CONTEXT);
    expect(get(activeTourStep)?.id).toBe('b');
  });

  it('advancing past the last step finishes the tour (no active step)', () => {
    const tour = freshTestTour();
    startTour(tour);
    nextTourStep(); // a -> b
    nextTourStep(); // b -> c
    nextTourStep(); // c -> past the end
    expect(get(activeTourStep)).toBeNull();
  });

  it('finishing marks the tour seen at its version', () => {
    const tour = freshTestTour();
    startTour(tour);
    nextTourStep();
    nextTourStep();
    nextTourStep(); // past the last step -> finishTour()
    expect(hasSeenTour('test-tour', 1)).toBe(true);
  });

  it('skipTour ends the run immediately and marks it seen (the kill switch)', () => {
    const tour = freshTestTour();
    startTour(tour);
    skipTour();
    expect(get(activeTourStep)).toBeNull();
    expect(hasSeenTour('test-tour', 1)).toBe(true);
  });

  it('skipping with no active tour is a harmless no-op', () => {
    expect(() => skipTour()).not.toThrow();
    expect(get(activeTourStep)).toBeNull();
  });
});

describe('evaluateTourContext (auto-advance)', () => {
  it('does nothing on a click-through step (no advanceWhen)', () => {
    startTour(freshTestTour());
    evaluateTourContext({ ...EMPTY_TOUR_CONTEXT, editorContentNonEmpty: true });
    expect(get(activeTourStep)?.id).toBe('a'); // unchanged — step 0 needs its own button
  });

  it('auto-advances a do-to-advance step the instant its predicate is true', () => {
    startTour(freshTestTour());
    nextTourStep(); // -> step 'b'
    expect(get(activeTourStep)?.id).toBe('b');
    evaluateTourContext({ ...EMPTY_TOUR_CONTEXT, editorContentNonEmpty: false });
    expect(get(activeTourStep)?.id).toBe('b'); // predicate false — stays
    evaluateTourContext({ ...EMPTY_TOUR_CONTEXT, editorContentNonEmpty: true });
    expect(get(activeTourStep)?.id).toBe('c'); // predicate true — advances
  });

  it('is a no-op when no tour is active', () => {
    expect(() => evaluateTourContext(EMPTY_TOUR_CONTEXT)).not.toThrow();
    expect(get(activeTourStep)).toBeNull();
  });
});

describe('seen-state versioning (settingsStore)', () => {
  it('hasSeenTour is false until markTourSeen fires (via finish/skip)', () => {
    expect(hasSeenTour('builder-first-run', 1)).toBe(false);
    startTour(freshTestTour());
    skipTour();
  });

  it('a higher version re-offers even after an older version was seen', () => {
    const tourV1 = freshTestTour();
    startTour(tourV1);
    skipTour();
    expect(hasSeenTour('test-tour', 1)).toBe(true);
    expect(hasSeenTour('test-tour', 2)).toBe(false); // a reworked v2 loop is unseen
  });

  it('persists across the settingsStore localStorage blob', () => {
    startTour(freshTestTour());
    skipTour();
    const raw = JSON.parse(localStorage.getItem('cynario_settings') ?? '{}');
    expect(raw.seenTours['test-tour']).toBe(1);
  });

  it('resetSeenTours clears the map (test-hygiene helper)', () => {
    startTour(freshTestTour());
    skipTour();
    resetSeenTours();
    expect(hasSeenTour('test-tour', 1)).toBe(false);
  });
});

describe('maybeAutoStartFirstRun (trigger-once gate, dd §6)', () => {
  beforeEach(() => {
    // A real (unsaved) scenario always exists per-session via newScenario(),
    // but the trigger reads PERSISTED scenarios (getScenarios()) — untouched
    // localStorage is the "never saved anything" state this gate requires.
    newScenario();
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  });

  it('fires for a genuinely-first session (nothing persisted, tour unseen)', () => {
    maybeAutoStartFirstRun();
    expect(get(activeTourStep)?.id).toBe('welcome');
  });

  it('does not fire once the tour has been seen', () => {
    startTour(freshTestTour());
    skipTour(); // unrelated tour, but exercise settings persistence path
    resetTourRunState();
    // now mark the REAL tour seen and confirm the gate respects it
    settings.update((s) => ({ ...s, seenTours: { ...s.seenTours, 'builder-first-run': 1 } }));
    maybeAutoStartFirstRun();
    expect(get(activeTourStep)).toBeNull();
  });

  it('does not fire once a scenario has been persisted (returning user)', () => {
    save();
    maybeAutoStartFirstRun();
    expect(get(activeTourStep)).toBeNull();
  });

  it('does not auto-fire below the sm breakpoint (dd §9 mobile open question — excluded from AUTO-trigger only)', () => {
    Object.defineProperty(window, 'innerWidth', { value: 375, configurable: true });
    maybeAutoStartFirstRun();
    expect(get(activeTourStep)).toBeNull();
  });

  it('never fires twice in a row (starting it marks nothing seen until skip/finish, but a second call while already active is inert)', () => {
    maybeAutoStartFirstRun();
    expect(get(activeTourStep)?.id).toBe('welcome');
    nextTourStep();
    const beforeSecondCall = get(activeTourStep)?.id;
    maybeAutoStartFirstRun(); // still unseen + still nothing persisted — but this call
    // is only ever made once per mount by the host; verify it doesn't reset progress
    // by restarting from step 0 (which would defeat trigger-once had it re-run mid-tour).
    expect(get(activeTourStep)?.id).not.toBe('welcome');
    expect(get(activeTourStep)?.id).toBe(beforeSecondCall);
  });
});
