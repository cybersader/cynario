/**
 * Onboarding tour DRIVER — the tiny store that holds "which Tour is active +
 * which step" (dd-2026-07-11 §5/§6). Mounts once near the builder root
 * (`TourSpotlight`, beside `ConfirmDialog`); the step REGISTRY is data
 * (`tourRegistry.ts`); this module is just the run state + the auto-advance
 * evaluation, mirroring the `requestedLens` / `placementSignal` small-store idiom.
 */
import { writable, derived, get } from 'svelte/store';
import {
  getTour,
  EMPTY_TOUR_CONTEXT,
  type Tour,
  type TourStep,
  type TourContext,
} from '@/lib/tours/tourRegistry';
import { hasSeenTour, markTourSeen } from './settingsStore';
import { getScenarios } from '@/lib/storage';

interface TourRunState {
  tour: Tour | null;
  stepIndex: number;
  /** The ctx snapshot captured the moment the current step became active — lets
   *  a step's `advanceWhen` detect a DELTA (e.g. "a placement happened since I
   *  arrived") instead of a bare presence check that could already be true from
   *  earlier in the session. */
  entered: TourContext;
}

const initialState: TourRunState = { tour: null, stepIndex: 0, entered: EMPTY_TOUR_CONTEXT };
const state = writable<TourRunState>(initialState);

/** The active step, or null when no tour is running. */
export const activeTourStep = derived(
  state,
  (s): TourStep | null => s.tour?.steps[s.stepIndex] ?? null
);

/** 1-based position + total, for a progress readout ("Step 3 of 8"). */
export const tourProgress = derived(state, (s) =>
  s.tour ? { index: s.stepIndex + 1, total: s.tour.steps.length } : null
);

function enter(tour: Tour, stepIndex: number, ctx: TourContext): void {
  state.set({ tour, stepIndex, entered: ctx });
}

/** Start a Tour from its first step. */
export function startTour(tour: Tour, ctx: TourContext = EMPTY_TOUR_CONTEXT): void {
  enter(tour, 0, ctx);
}

/** Advance to the next step (or finish, marking the tour seen, past the last). */
export function nextTourStep(ctx: TourContext = EMPTY_TOUR_CONTEXT): void {
  const s = get(state);
  if (!s.tour) return;
  const idx = s.stepIndex + 1;
  if (idx >= s.tour.steps.length) {
    finishTour();
    return;
  }
  enter(s.tour, idx, ctx);
}

/** The Step-0 "Skip and explore" / kill switch — marks seen, ends the run. */
export function skipTour(): void {
  const s = get(state);
  if (s.tour) markTourSeen(s.tour.id, s.tour.version);
  state.set(initialState);
}

/** Reached past the last step (Step 7's "Done") — marks seen, ends the run. */
export function finishTour(): void {
  const s = get(state);
  if (s.tour) markTourSeen(s.tour.id, s.tour.version);
  state.set(initialState);
}

/**
 * Called reactively by the host (ScenarioBuilder) with the live ctx whenever it
 * changes. Auto-advances the current step the instant its do-to-advance
 * predicate is satisfied. Steps with no `advanceWhen` (click-through / observe-
 * only) are driven by `TourSpotlight` itself, not from here.
 */
export function evaluateTourContext(ctx: TourContext): void {
  const s = get(state);
  const step = s.tour?.steps[s.stepIndex];
  if (!step?.advanceWhen) return;
  if (step.advanceWhen(ctx, s.entered)) nextTourStep(ctx);
}

/**
 * First-open trigger (v1, dd §6/§7 fork 5): fires only for a browser that has
 * NEVER saved a scenario (`getScenarios().length === 0`) AND has never seen
 * this tour's current version. Never mid-work, never for a returning user.
 * Narrow screens are excluded from the AUTO-trigger only (dd §9 flags the
 * guided-do as cramped ≤ the `sm` breakpoint pending an owner mobile-layout
 * call) — the tour stays fully reachable via the ⌘K re-run command regardless
 * of width.
 */
export function maybeAutoStartFirstRun(): void {
  if (get(state).tour) return; // already running (e.g. a duplicate mount call) — don't restart it
  const tour = getTour('builder-first-run');
  if (hasSeenTour(tour.id, tour.version)) return;
  if (typeof window !== 'undefined' && window.innerWidth < 640) return;
  if (getScenarios().length > 0) return;
  startTour(tour);
}

/** Test-only: force the run state back to idle (no active tour). */
export function resetTourRunState(): void {
  state.set(initialState);
}
