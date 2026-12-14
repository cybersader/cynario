/**
 * Onboarding TOUR registry — the house registry idiom (mirrors MODE_REGISTRY /
 * sceneLenses.ts: a closed shape + an ordered array + a `getTour` resolver with
 * a fail-safe fallback). Model: dd-2026-07-11-onboarding-tour-design.md.
 *
 * A Tour is a data-driven, do-to-advance walkthrough: each TourStep names an
 * `anchor` (a `data-tour="…"` element to spotlight, or the sentinel 'center' /
 * 'none' for chrome-free framing beats) plus the verbatim `copy` and an
 * `advanceWhen` gesture predicate over already-emitted app state (§5). The
 * predicate never reaches into component internals — it reads a small
 * `TourContext` snapshot the HOST (ScenarioBuilder) assembles each tick from
 * its own state + existing stores (currentScenario, placementSignal, the
 * "Test this scene" launch signal). Future surfaces (a video-Mode first-open,
 * the marketplace's first visit) register their own `Tour` here — same
 * primitive, no new mechanism (Phase 2, dd §8).
 */

/** Live, observable app state the do-to-advance predicates read. Assembled by
 *  the host component (ScenarioBuilder) — the tour never reaches into
 *  internals, it only reads this snapshot. */
export interface TourContext {
  /** The Scene id currently open in the Airy editor, or null if the canvas is showing. */
  editorOpenNodeId: string | null;
  /** True when the open Scene IS the scenario's Start node (step 1's target). */
  editorOpenIsStart: boolean;
  /** Is the open Scene's markup content non-empty (any typing, step 2)? */
  editorContentNonEmpty: boolean;
  /** Bumps every time a choice/input marker is placed in the open Scene
   *  (mirrors `placementSignal`'s nonce, scene-editor/airy/placementFeedback.ts). */
  placementNonce: number;
  /** True once any edge exists sourced from the open node with a real target
   *  (a route was wired in the Paths lens, step 5). */
  edgeFromOpenNodeExists: boolean;
  /** Bumps every time a "Test this scene" run is launched (step 6). */
  testLaunchNonce: number;
}

export const EMPTY_TOUR_CONTEXT: TourContext = {
  editorOpenNodeId: null,
  editorOpenIsStart: false,
  editorContentNonEmpty: false,
  placementNonce: 0,
  edgeFromOpenNodeExists: false,
  testLaunchNonce: 0,
};

export interface TourStep {
  id: string;
  /** `data-tour="…"` selector value to spotlight; the sentinel `'center'` renders
   *  a plain centered card (framing hello/goodbye, no anchor); `'none'` renders a
   *  small non-blocking toast (the observe-only tie-flash beat, no dim/spotlight). */
  anchor: string;
  /** The whole card, verbatim (dd §4) — plain language, one line. */
  copy: string;
  /** Do-to-advance predicate: given the LIVE ctx and the ctx snapshot captured
   *  the moment this step became active, true once the real gesture happened.
   *  Omitted for `clickThrough` / `observeOnly` steps — those advance by their
   *  own UI, not by observing app state. */
  advanceWhen?: (ctx: TourContext, entered: TourContext) => boolean;
  /** No gesture to perform — auto-advances after a short delay, or sooner on
   *  any click (step 4: "there's nothing to do, the tie is a thing to see"). */
  observeOnly?: boolean;
  /** Advances only via its own button (Start/Done) — a framing beat, no gesture. */
  clickThrough?: boolean;
  /** Label for the click-through CTA button (default "Next"). */
  ctaLabel?: string;
  /** Show the quiet "Skip and explore" link (step 0 only). */
  showSkip?: boolean;
}

export interface Tour {
  id: string;
  /** Bumped when the loop is reworked materially — re-offers the tour once to
   *  someone who already saw an older version (dd §6). A copy trim is NOT a
   *  version bump. */
  version: number;
  steps: TourStep[];
}

/**
 * The v1 guided-do (dd §4, verbatim copy). Seven beats on the authoring-model
 * loop: open a Scene → write it → insert a block → see the tie → wire where it
 * leads → test it → hand off. Do-to-advance on 1–3/5/6; 0/7 are click-through
 * framing; 4 is observe-only (nothing to do but watch the tie land).
 */
export const BUILDER_FIRST_RUN_TOUR: Tour = {
  id: 'builder-first-run',
  version: 1,
  steps: [
    {
      id: 'welcome',
      anchor: 'center',
      copy: "Let's build a tiny scenario together: three scenes, about a minute. You'll do each step yourself.",
      clickThrough: true,
      ctaLabel: 'Start',
      showSkip: true,
    },
    {
      id: 'open-scene',
      anchor: 'start-node',
      copy: 'Everything in Cynario is a scene. Open this one to write it: double-click, or just hit Enter.',
      advanceWhen: (ctx) => ctx.editorOpenIsStart,
    },
    {
      id: 'write-markup',
      anchor: 'scene-editor',
      copy: 'This is the scene, in plain words. Type what the learner reads: a sentence is enough.',
      advanceWhen: (ctx) => ctx.editorOpenIsStart && ctx.editorContentNonEmpty,
    },
    {
      // Anchor note (build-time correction, verified via an end-to-end Playwright
      // walk): dd §4's copy names the "Insert block" toolbar menu, but that menu
      // only creates CAPTURE constructs (Quiz/capture-field) and PLACES an
      // already-existing choice — it has no "new branching choice" entry. The
      // real mechanism for minting a NEW choice (a fresh output + its inline
      // marker, one undoable action) is the Paths lens's "+ Add path" — the
      // same rail step 5 revisits to wire its target. Copy adjusted to match;
      // the beat's INTENT (place a choice, land right in your scene) is
      // unchanged.
      id: 'insert-block',
      anchor: 'add-path',
      copy: 'Add a choice the learner can pick. Press + Add path here: it drops straight into your scene.',
      advanceWhen: (ctx, entered) =>
        ctx.editorOpenIsStart && ctx.placementNonce > entered.placementNonce,
    },
    {
      id: 'see-the-tie',
      anchor: 'none',
      copy: 'There it is: the same choice shows in your scene and in the preview. That link is the tie.',
      observeOnly: true,
    },
    {
      // Anchors the FIRST unconnected choice's "connect…" button directly
      // (not the Paths tab) — verified via the same end-to-end walk: a card
      // anchored to the tab overlapped the real row underneath it, blocking
      // the very click it was asking for.
      id: 'wire-the-lens',
      anchor: 'connect-choice',
      copy: 'What a choice does lives here in the rail. Open Paths and point your choice at a new scene: that makes the branch.',
      advanceWhen: (ctx) => ctx.edgeFromOpenNodeExists,
    },
    {
      id: 'test-scene',
      anchor: 'test-scene',
      copy: 'Play just this scene to feel it as a learner would: no need to run the whole thing.',
      advanceWhen: (ctx, entered) => ctx.testLaunchNonce > entered.testLaunchNonce,
    },
    {
      id: 'handoff',
      anchor: 'center',
      copy: "That's the whole loop: write, place a block, wire it, test. Every scene works this way. Add the next one with + on the toolbar.",
      clickThrough: true,
      ctaLabel: 'Done',
    },
  ],
};

/** The ordered registry — future surfaces append their own Tour here. */
export const TOUR_REGISTRY: Tour[] = [BUILDER_FIRST_RUN_TOUR];

/** Resolve a Tour by id; falls back to the first registered Tour (fail-safe,
 *  same discipline as `getMode`/`getLens`). */
export function getTour(id: string): Tour {
  return TOUR_REGISTRY.find((t) => t.id === id) ?? TOUR_REGISTRY[0];
}
