/**
 * Scene Editor — the mode-transition conversion engine.
 *
 * Owner intent (2026-07-08): "A SYSTEM that understands what can be converted to
 * what, how it's converted, etc. A little conversion engine under the hood."
 * Some Mode pairs translate; some don't — and that's fine, as long as the system
 * KNOWS which is which and tells the author honestly what happens to their data.
 *
 * ── WHERE THIS SITS ─────────────────────────────────────────────────────────
 * `modeFit` (shared.ts) is the FIT ORACLE: can this Scene be authored in Mode X
 * *as-is*, with zero change? This engine LAYERS on top. It never weakens the
 * oracle — a Mode that fails its fit-check is still not a lossless switch. What
 * the engine adds is the middle ground the bare oracle can't express: a pair
 * where a small, honest, DATA-PRESERVING conversion makes the switch safe even
 * though the shapes don't match byte-for-byte.
 *
 * Three outcomes for a `from → to` switch:
 *   • 'lossless' — `to` already fits; a plain mode switch, nothing changes.
 *   • 'convert'  — doesn't fit as-is, but a declared conversion makes it safe;
 *                  the author is told (describe) and the patch (convert) applies.
 *   • 'blocked'  — no fit, no declared conversion; the oracle's honest reason.
 *
 * ── THE EXTENSIBILITY SEAM (read this before adding a Mode) ──────────────────
 * `TRANSITIONS` is the ONE table that makes a pair special. To teach the engine
 * a new conversion, add a resolver keyed `${from}->${to}`. A resolver returns a
 * `ModeTransition` to OVERRIDE the default resolution, or `null` to DEFER to it
 * (fit ⇒ lossless, else blocked). That deferral is the safety net: a Mode you
 * add with NO entry and NO fit is BLOCKED — which is the safe default. You never
 * have to remember to block a pair; you only ever have to declare the pairs that
 * genuinely convert. Conversions must be MINIMAL and reversible: reversibility
 * (switch back and get everything) beats cleverness. Prefer a `convert` that
 * returns `{}` (a pure mode switch that leans on existing fail-safe degradation)
 * over one that mutates data — deleting data to "fit" a Mode is exactly the
 * one-way trap this engine exists to avoid.
 *
 * Resolution order (transitionFor):
 *   1. explicit TRANSITIONS[`from->to`] resolver returns non-null → use it
 *   2. else getMode(to).fitCheck(node, scenario).ok → 'lossless'
 *   3. else → 'blocked' with the oracle's honest reason
 */
import type { LogicRule, NodeData, Scenario, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { getMode, type SceneModeId } from './airy/modes';
import { regionsFor } from '@/lib/video/videoScene';
import { imageRegionsFor } from '@/lib/image/imageScene';

export type TransitionKind = 'lossless' | 'convert' | 'blocked';

export interface ModeTransitionDiff {
  /** Data and behavior that remain available after the switch. */
  keeps: string[];
  /**
   * Content still stored but not shown while the target Mode is active; switching
   * back restores it. Every shipped conversion patches `{}`, so all of its
   * unavailable presentation belongs here.
   */
  hides: string[];
  /** Real, unrecoverable loss only (data the switch deletes). Empty for every shipped pair. */
  removes: string[];
}

export interface ModeTransition {
  kind: TransitionKind;
  /** Honest, plain-language summary generated from the structured diff for conversions. */
  describe(node: ScenarioNode, scenario: Scenario): string;
  /** Structured conversion truth, colocated with the conversion behavior. */
  diff(node: ScenarioNode, scenario: Scenario): ModeTransitionDiff;
  /**
   * For 'convert' only: the pure NodeData patch to merge (alongside the new
   * `sceneMode`) in ONE write. Absent for 'lossless'/'blocked'. Prefer `{}` —
   * a pure mode switch that relies on existing fail-safe degradation.
   */
  convert?(node: ScenarioNode, scenario: Scenario): Partial<NodeData>;
}

/** One source for both the dialog lists and the legacy plain-language summary. */
function describeDiff(diff: ModeTransitionDiff): string {
  const parts: string[] = [];
  if (diff.keeps.length) parts.push(`Keeps: ${diff.keeps.join(' ')}`);
  if (diff.hides.length) {
    parts.push(`Hides (restored if you switch back): ${diff.hides.join(' ')}`);
  }
  if (diff.removes.length) parts.push(`Removes: ${diff.removes.join(' ')}`);
  return parts.join(' ');
}

/** Every shipped conversion is a pure Mode switch; its diff is the behavior contract. */
function conversion(
  diff: (node: ScenarioNode, scenario: Scenario) => ModeTransitionDiff
): ModeTransition {
  return {
    kind: 'convert',
    diff,
    describe: (node, scenario) => describeDiff(diff(node, scenario)),
    convert: () => ({}),
  };
}

/** A table resolver: OVERRIDE the default resolution, or return null to DEFER. */
type TransitionResolver = (node: ScenarioNode, scenario: Scenario) => ModeTransition | null;

/** Count this node's `area` outputs that carry a valid region (for honest copy). */
function regionCount(node: ScenarioNode): number {
  return regionsFor(node).size;
}

function imageRegionCount(node: ScenarioNode): number {
  return imageRegionsFor(node).size;
}

// ── Shared blocker predicates ────────────────────────────────────────────────
// The conversion engine's building blocks: the SAME facts `modeFit` (shared.ts)
// reads to gate a Mode. Factored here so every convert resolver asks one honest
// question — "is the ONLY thing standing between this Scene and the target a
// blocker the runtime honors regardless of Mode?" — instead of re-deriving it.

/** Every output is a plain choice button (Decision/Quiz/Slides shape). */
function allButtons(node: ScenarioNode): boolean {
  return getNodeOutputs(node).every((o) => (o.type ?? 'button') === 'button');
}

/** Every output is a ROUTE affordance — a button or an `area` hotspot (Video's
 * shape). No input fields (those are Custom-only). */
function routeOnly(node: ScenarioNode): boolean {
  return getNodeOutputs(node).every((o) => {
    const t = o.type ?? 'button';
    return t === 'button' || t === 'area';
  });
}

/** Any outgoing edge carries a per-path filter condition (guard/visibility). */
function hasGuardedPaths(node: ScenarioNode, scenario: Scenario): boolean {
  return scenario.edges.some(
    (e) => e.source === node.id && (e.data?.logic?.guard || e.data?.logic?.visibility)
  );
}

/** This Scene fires lifecycle effects — arrive/leave rules or per-choice actions. */
function hasExtraEffects(node: ScenarioNode, scenario: Scenario): boolean {
  const ruleHasEffects = (rule: LogicRule) =>
    (rule.do?.length ?? 0) > 0 || rule.branches?.some((branch) => branch.do.length > 0);
  return (
    !!node.data.logic?.onEnter?.length ||
    !!node.data.logic?.onExit?.length ||
    !!node.data.logic?.enterIf ||
    !!node.data.logic?.exitIf ||
    !!node.data.logic?.enter?.some(ruleHasEffects) ||
    !!node.data.logic?.exit?.some(ruleHasEffects) ||
    scenario.edges.some(
      (e) =>
        e.source === node.id &&
        ((e.data?.logic?.onChoice?.length ?? 0) > 0 || e.data?.logic?.rules?.some(ruleHasEffects))
    )
  );
}

/**
 * A convert INTO a default-pipeline BRANCHING target (Decision / Quiz) — or the
 * slides pipeline, which still runs the same `standard` affordance chain — whose
 * fit is blocked only by convert-safe reasons. Two facts make this class of
 * switch a `{}` (pure mode switch, nothing deleted, fully reversible):
 *   • guards AND lifecycle effects are evaluated by `playerRuntime` INDEPENDENT
 *     of Mode (it never reads `sceneMode`; `selectAutoEdge`/`gateOutput`/`onEnter`
 *     /`onExit`/`onChoice` fold purely off the scenario data), so they keep
 *     running under the target's rendering; and
 *   • they stay AUTHORABLE — the Paths and Rules lenses are UNIVERSAL across
 *     Modes (`sceneLenses.LENSES`), so no editing access is lost.
 * `effectsAreBlocker` splits Decision (its fit rejects effects → they make a
 * convert) from Quiz/Slides (their fit already TOLERATES effects → only a guard
 * turns the pair into a convert). An input (or any non-button output) is a REAL
 * block for all three → defer (→ blocked): inputs are Custom-only in v1.
 */
function branchingConvert(
  effectsAreBlocker: boolean,
  diff: ModeTransition['diff']
): TransitionResolver {
  return (node, scenario) => {
    if (!allButtons(node)) return null; // an input/area is a real block → defer
    const guards = hasGuardedPaths(node, scenario);
    const effects = effectsAreBlocker && hasExtraEffects(node, scenario);
    if (!guards && !effects) return null; // already fits → defer to lossless
    return conversion(diff);
  };
}

/**
 * A convert OUT of Video into a non-video pipeline (Decision / Quiz / Slides).
 * `modeFit(to)` mislabels the Scene's `area` region hotspots as "an input" and
 * rejects it, but an `area` output is a ROUTE affordance: the target's pipeline
 * body is not `'video'`, so `hasPlayableVideo` is false and every region degrades
 * to an ordinary button by the SAME fail-safe the player already ships
 * (`regionRendersAsHotspot(false, …) === false`). Any guards/effects on those
 * routes keep running (mode-agnostic runtime). Nothing is deleted — the `video`
 * /region data stays and is restored verbatim on switching back — hence a `{}`.
 * An input output (not a route affordance) is a real block → defer (→ blocked).
 */
function imageRouteConvert(toLabel: string): TransitionResolver {
  return (node) => {
    if (!routeOnly(node)) return null;
    return conversion((n) => {
      const c = imageRegionCount(n);
      const regions = c === 1 ? '1 image region' : `${c} image regions`;
      return {
        keeps: [
          `Your ${regions} keep their wiring and stored geometry.`,
          'Nothing is deleted: switching back restores everything.',
        ],
        hides: [
          `Image-stage placement in ${toLabel} mode; the regions show as ordinary choices instead of hotspots.`,
        ],
        removes: [],
      };
    });
  };
}

function spatialContractConvert(fromLabel: string, toLabel: string): TransitionResolver {
  return (node) => {
    if (!routeOnly(node)) return null;
    return conversion(() => ({
      keeps: [
        `${fromLabel} configuration and presentation data remain stored unchanged.`,
        'All route wiring, guards, and effects remain intact.',
      ],
      hides: [
        `${fromLabel} regions while in ${toLabel} mode; they do not become ${toLabel} regions because the stages use incompatible spatial and temporal presentation contracts.`,
      ],
      removes: [],
    }));
  };
}

function videoRouteConvert(toLabel: string): TransitionResolver {
  return (node) => {
    if (!routeOnly(node)) return null; // a genuine input field → defer → blocked
    return conversion((n) => {
      const c = regionCount(n);
      const regions = c === 1 ? '1 video region' : `${c} video regions`;
      return {
        keeps: [
          `Your ${regions} keep their wiring and stored region data.`,
          'Nothing is deleted: switching back restores everything.',
        ],
        hides: [
          `Video playback in ${toLabel} mode; the regions show as ordinary choices instead of hotspots.`,
        ],
        removes: [],
      };
    });
  };
}

/** ->Decision diff: name what stays live, adapting to guards vs effects (both). */
function decisionDiff(node: ScenarioNode, scenario: Scenario): ModeTransitionDiff {
  const guards = hasGuardedPaths(node, scenario);
  const effects = hasExtraEffects(node, scenario);
  const keeps =
    guards && effects
      ? [
          'Your path filter conditions and scene rules keep running and stay editable in the Paths and Rules lenses.',
          'Nothing is deleted: switching back restores the previous framing.',
        ]
      : guards
        ? [
            'Each path’s filter conditions still decide which choices show and where they lead, and stay editable in the Paths lens.',
            'Nothing is deleted: switching back restores the previous framing.',
          ]
        : [
            'Your scene rules keep running and stay editable in the Rules lens.',
            'Nothing is deleted: switching back restores the previous framing.',
          ];
  return {
    keeps,
    hides: ['The previous Mode’s presentation while Decision foregrounds the paths.'],
    removes: [],
  };
}

/** ->Quiz diff: filter conditions stay live; Quiz adds grading framing. */
const intoQuizDiff = (): ModeTransitionDiff => ({
  keeps: [
    'Each path’s filter condition still decides which choices show and where they lead, and stays editable in the Paths lens.',
    'Nothing is deleted: mark answers correct or wrong to grade them.',
  ],
  hides: ['The previous Mode’s presentation while Quiz frames the choices as answers.'],
  removes: [],
});

/** ->Slides diff: filter conditions stay live; Slides reframes the Scene as a deck. */
const intoSlidesDiff = (): ModeTransitionDiff => ({
  keeps: [
    'Each path’s filter condition still decides which choices show and where they lead, and stays editable in the Paths lens.',
    'Nothing is deleted; Slides steps through the same Scene as a deck.',
  ],
  hides: ['The previous Mode’s presentation while Slides presents the Scene as a deck.'],
  removes: [],
});

/** quiz->slides: a guard AND the quiz marks ride along, both inert-safe in Slides. */
const quizIntoSlidesDiff = (): ModeTransitionDiff => ({
  keeps: [
    'Each path’s filter condition and your correct/wrong marks stay stored, running, and editable in the Paths lens.',
    'Nothing is deleted: switch back to restore the Quiz framing.',
  ],
  hides: ['Quiz grading presentation while Slides steps through the Scene as a deck.'],
  removes: [],
});

/**
 * THE EXTENSIBILITY SEAM. Keyed `${from}->${to}`; a resolver returns a
 * ModeTransition to override, or null to defer to fit-based resolution.
 *
 * Every convert here is verified against the RUNTIME, not guessed: `playerRuntime`
 * is mode-agnostic (never reads `sceneMode`), every pipeline runs the `standard`
 * affordance chain, and the Paths/Rules lenses are universal — so a switch that
 * only trips `modeFit`'s SHAPE gate keeps its data live and editable. All patch
 * `{}` (reversibility beats cleverness). Two shared predicates carry the classes:
 *   • `branchingConvert` — a filter condition (guard) and/or a lifecycle effect
 *     is the sole blocker of a button-only Scene into Decision/Quiz/Slides.
 *   • `videoRouteConvert` — a Video Scene's `area` hotspots degrade to buttons in
 *     any non-video pipeline (the B2 asymmetry fix), generalized past Decision.
 * An INPUT output is never converted — inputs are Custom-only in v1, a real block.
 *
 * ── PAIRS ────────────────────────────────────────────────────────────────────
 * video->{decision,quiz,slides} — route affordances degrade to buttons; video
 *   kept. `video->decision` cures the Decision→Video→Decision one-way trap.
 * {custom,quiz,slides}->decision — guards and/or lifecycle effects are honored
 *   under Decision's plain rendering; the badge-not-gate rec, relaxed safely.
 * {custom,decision,slides}->quiz, {custom,decision,quiz}->slides — a per-path
 *   guard is the sole blocker (Quiz/Slides fit already tolerates effects + quiz
 *   marks); the runtime honors the guard the same way. This closes the B2
 *   decision->quiz / decision->slides gap and makes the table SYMMETRIC: every
 *   data-safe pair converts (only inputs — Custom-only in v1 — genuinely block).
 */
const TRANSITIONS: Record<string, TransitionResolver> = {
  // Video → any non-video pipeline: `area` hotspots degrade to buttons.
  'video->decision': videoRouteConvert('Decision'),
  'video->quiz': videoRouteConvert('Quiz'),
  'video->slides': videoRouteConvert('Slides'),

  // Image → non-spatial pipelines: geometry remains stored; regions degrade to buttons.
  'image->decision': imageRouteConvert('Decision'),
  'image->quiz': imageRouteConvert('Quiz'),
  'image->slides': imageRouteConvert('Slides'),

  // Explicit Image↔Video notices: no geometry conversion between incompatible stages.
  'image->video': spatialContractConvert('Image', 'Video'),
  'video->image': spatialContractConvert('Video', 'Image'),

  // → Decision: guards and/or lifecycle effects are the convert-safe blockers.
  'custom->decision': branchingConvert(true, decisionDiff),
  'slides->decision': branchingConvert(true, decisionDiff),
  'quiz->decision': branchingConvert(true, () => ({
    keeps: [
      'Your correct/wrong marks stay on the choices in the Paths lens, and the score wiring keeps running.',
      'Nothing is deleted: switch back to restore the Quiz framing.',
    ],
    hides: ['Quiz grading presentation while Decision foregrounds the paths.'],
    removes: [],
  })),

  // → Quiz / Slides: a per-path guard is the SOLE blocker (both tolerate effects
  // and quiz marks as inert, mode-agnostic data). Any button-only Scene with a
  // guard converts — the runtime honors the guard regardless of Mode and it stays
  // editable in the universal Paths lens; the patch is `{}`, fully reversible.
  // Symmetric with `*->decision`: every non-target Mode reaches Quiz and Slides,
  // so a guarded Decision/Quiz/Slides Scene is no longer arbitrarily blocked.
  'custom->quiz': branchingConvert(false, intoQuizDiff),
  'decision->quiz': branchingConvert(false, intoQuizDiff),
  'slides->quiz': branchingConvert(false, intoQuizDiff),
  'custom->slides': branchingConvert(false, intoSlidesDiff),
  'decision->slides': branchingConvert(false, intoSlidesDiff),
  'quiz->slides': branchingConvert(false, quizIntoSlidesDiff),
};

/**
 * Resolve the transition for a `from → to` Mode switch. See the resolution order
 * in the module header. Pure — safe to call in render/derived.
 *
 * `decision->video` and every `*->custom` need no table entry: Custom's
 * fit-check is always ok and Video tolerates route affordances + guards, so they
 * fall through to the default 'lossless' path (now explicit via this function).
 */
export function transitionFor(
  from: SceneModeId,
  to: SceneModeId,
  node: ScenarioNode,
  scenario: Scenario
): ModeTransition {
  const resolver = TRANSITIONS[`${from}->${to}`];
  if (resolver) {
    const t = resolver(node, scenario);
    if (t) return t;
  }

  const toEntry = getMode(to);
  const fit = toEntry.fitCheck(node, scenario);
  if (fit.ok) {
    return {
      kind: 'lossless',
      describe: () =>
        `Switches to ${toEntry.label}. Nothing changes: your content and ` +
        `choices stay exactly as they are.`,
      diff: () => ({
        keeps: ['Your content and choices stay exactly as they are.'],
        hides: [],
        removes: [],
      }),
    };
  }
  return {
    kind: 'blocked',
    describe: () => fit.reason ?? `This Scene’s shape doesn’t fit ${toEntry.label}.`,
    diff: () => ({
      keeps: ['The Scene stays in its current Mode.'],
      hides: [],
      removes: [],
    }),
  };
}
