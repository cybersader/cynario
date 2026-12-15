/**
 * Airy Scene editor — Mode registry (Slice 2).
 *
 * Model: knowledge-base/01-working/dd-2026-06-26-substrate-modes-scene-rendering.md
 *        + dd-2026-06-26-interactive-page-editor-corrected-model.md
 *
 * A Mode is a gated, named projection over the one markup-centric Scene source.
 * It fixes BOTH the authoring surface AND the Scene rendering it targets. TWO
 * layers are data-driven off `MODE_REGISTRY` today: the Mode bar iterates it, and
 * the render swap reads each entry's `pipeline` id (resolved through the
 * co-located `renderPipeline.ts` registry) — see `rendersAsSlides` /
 * `pipelineForNode`. Everything else is still HARDCODED to the locked set:
 * `SceneModeId` is a closed union (shared's `SceneMode`), and `modeFit` /
 * `inferMode` are hand-written switches over those ids. So "registry" here means
 * presentation + render lookup are data-driven — NOT that a user-defined Mode can
 * register without widening those types. (Eventually user-buildable; not yet.)
 *
 * Locked set (2026-06-27): Decision, Slides, Quiz, Custom. (Basic was retired
 * — the linear "continue" case is just a Decision with one unlabeled path.)
 * - Custom is the Scene-source floor; every Mode compiles down to it; always
 *   reachable (Mode→Custom is lossless).
 * - Custom→Mode is fit-gated: a Mode is offered only while the Scene still
 *   matches its shape; otherwise it shows disabled WITH AN HONEST REASON.
 * - Slides' `pipeline` is `'slides'` — a RENDER (SlidesNG), not a format.
 *   Every other Mode shares the `'default'` render pipeline.
 *
 * REUSE: the fit + inference LOGIC lives in `../shared` (`modeFit` / `inferMode`),
 * keyed to this same locked set — `SceneModeId` IS shared's `SceneMode`, one
 * declaration. (The old briefing/walkthrough/triage bridge tables are gone.)
 */
import type { Scenario, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { modeFit, inferMode, isSlidesScene, type SceneMode } from '../shared';
import type { LensId } from './sceneLenses';

/** The locked, author-facing Mode set. Mutually exclusive per Scene. */
export type SceneModeId = SceneMode;

export function isSpatialMode(mode: SceneModeId): boolean {
  return mode === 'video' || mode === 'image';
}

/**
 * Which RENDER PIPELINE a Mode uses (rides with the Mode — not a toggle). Many
 * Modes → one pipeline (Decision/Quiz/Custom → `default`, Slides → `slides`);
 * the pipeline metadata (body renderer + affordance surface) lives in the
 * co-located `renderPipeline.ts` registry, keyed by this id.
 */
export type RenderPipelineId = 'default' | 'slides' | 'video' | 'image';

/** Result of a fit-check: can this Scene be authored in this Mode right now? */
export interface FitResult {
  ok: boolean;
  /** Honest, Scene-vocab reason shown in the disabled pill's tooltip. */
  reason?: string;
}

/** A registry entry — `{ shape, fit-check, authoring projection, render }`. */
export interface ModeEntry {
  id: SceneModeId;
  label: string;
  /** "What you do" — the one-line authoring intent (friendly hint). */
  doing: string;
  /** The Scene shape this Mode fits — registry metadata + tooltip phrasing. */
  shape: string;
  /** How this Mode projects the Scene source for authoring. */
  authoringProjection: string;
  /** The render pipeline this Mode uses (Slides = the slides process). */
  pipeline: RenderPipelineId;
  /**
   * Fit gate. Needs the `scenario` (per-path guards / on-choice effects live on
   * edges), so it is `(node, scenario)` — wider than a bare `(node)`.
   */
  fitCheck: (node: ScenarioNode, scenario: Scenario) => FitResult;
  /**
   * Which lens this Mode LANDS on (dd-2026-07-07 §4, the right-sidebar lens
   * strip, `sceneLenses.ts`). The base lenses are universal — the Mode only
   * picks the default tab (Decision/Quiz → 'paths', Slides/Custom → 'rules',
   * Video → its contributed 'regions'). Wired in L4: `PerspectivePanel` seeds
   * `activeLens` from this on scene-change, failing safe to the first strip lens
   * if the default isn't in this Mode's strip.
   */
  defaultLens?: LensId;
  /**
   * Extra lenses a Mode CONTRIBUTES for its own constructs (owner extension,
   * dd-2026-07-07 §4 — e.g. a future video Mode → a Timeline/Regions lens),
   * appended to the universal base strip. Registered, not hardcoded — the same
   * discipline as pipelines/constructs. TYPE-ONLY in L1: no Mode contributes yet.
   */
  lenses?: LensId[];
}

/**
 * Compose an honest, locked-vocab reason for a gated Mode. Mirrors `modeFit`'s
 * checks (input element → guarded path → Mode-specific shape) so the tooltip
 * names the real disqualifier in "Scene" language — never a retired Mode name.
 */
/**
 * How a choice is referred to in a gate reason. Quoted so an author can scan
 * for it on the card; a blank label degrades to a phrase rather than empty
 * quotes, which would read like a bug.
 */
function name(label: string | undefined): string {
  const trimmed = (label ?? '').trim();
  return trimmed.length > 0 ? `“${trimmed}”` : 'an unnamed choice';
}

function honestReason(
  id: SceneModeId,
  label: string,
  node: ScenarioNode,
  scenario: Scenario
): string {
  const outputs = getNodeOutputs(node);

  const input = outputs.find((o) => (o.type ?? 'button') !== 'button');
  if (input) return `${name(input.label)} captures input. Only Custom holds input fields`;

  // Name the offending PATH, not just its existence (owner: the warning
  // "doesn't say WHERE the problem is"). A Scene can have several paths and
  // only one of them carries the condition, so "a path has a filter condition"
  // left the author hunting. Identify it by the choice it leaves from, which is
  // what they see on the card; fall back to the generic wording only when
  // nothing nameable survives.
  const guarded = scenario.edges.find(
    (e) => e.source === node.id && (e.data?.logic?.guard || e.data?.logic?.visibility)
  );
  if (guarded) {
    const from = outputs.find((o) => o.id === guarded.sourceHandle);
    return from
      ? `${name(from.label)} has a filter condition. Only Custom keeps per-path logic`
      : 'a path has a filter condition. Only Custom keeps per-path logic';
  }

  if (id === 'decision') return 'a rule fires effects here. Only Custom keeps the extra effects';
  return `this Scene's shape no longer fits ${label}. Only Custom edits it as-is`;
}

/** Wrap `modeFit` (the authoritative gate) with a clean, composed reason. */
function makeFit(id: SceneModeId, label: string) {
  return (node: ScenarioNode, scenario: Scenario): FitResult => {
    const res = modeFit(id, node, scenario);
    return res.ok ? { ok: true } : { ok: false, reason: honestReason(id, label, node, scenario) };
  };
}

/**
 * The shipped Modes + Custom. Order is the Mode-bar order; Custom is last and
 * the bar renders a hairline divider before it.
 *
 * `defaultLens` (dd-2026-07-07 §4, L4) — the lens each Mode LANDS on when a
 * Scene opens. The base lenses stay universal (Mode ⊥ substrate); the Mode only
 * picks the landing tab. Decision/Quiz foreground routing → 'paths'; Slides &
 * Custom lead with lifecycle logic → 'rules'; Video lands on its own contributed
 * 'regions' management lens. `PerspectivePanel` reads this on scene-change and
 * fails safe to the first strip lens if a Mode's default isn't in its strip.
 */
export const MODE_REGISTRY: ModeEntry[] = [
  {
    id: 'decision',
    label: 'Decision',
    doing: 'A branching decision point',
    shape: 'a prompt that branches into choices',
    authoringProjection: 'the prompt with its choices foregrounded',
    pipeline: 'default',
    fitCheck: makeFit('decision', 'Decision'),
    defaultLens: 'paths',
  },
  {
    id: 'slides',
    label: 'Slides',
    doing: 'Author a slide deck',
    shape: 'a stepped deck over the same Scene source',
    authoringProjection: 'deck authoring, rendered through the slides process',
    pipeline: 'slides',
    fitCheck: makeFit('slides', 'Slides'),
    defaultLens: 'rules',
  },
  {
    id: 'quiz',
    label: 'Quiz',
    doing: 'Decision + grading: mark answers, score pre-wired',
    shape: 'choices and inputs marked correct or wrong',
    authoringProjection: 'choices/inputs with correct-or-wrong + score pre-wired',
    pipeline: 'default',
    fitCheck: makeFit('quiz', 'Quiz'),
    defaultLens: 'paths',
  },
  {
    id: 'video',
    label: 'Video',
    doing: 'Interactive video with clickable regions',
    shape: 'a video with timed, clickable regions that branch',
    authoringProjection: 'the video stage: place a region, set when it is live, wire it',
    pipeline: 'video',
    fitCheck: makeFit('video', 'Video'),
    // The FIRST mode-contributed lens (dd-2026-07-07 §4): region MANAGEMENT (list,
    // windows, colors, start-at) lives in this lens; the stage stays the SPATIAL
    // editor (drawing needs the video). Video lands on it — its native surface.
    lenses: ['regions'],
    defaultLens: 'regions',
  },
  {
    id: 'image',
    label: 'Image',
    doing: 'Interactive still image with clickable regions',
    shape: 'a passive image with rectangular clickable regions that branch',
    authoringProjection: 'the image stage: draw a rectangle, label it, wire it',
    pipeline: 'image',
    fitCheck: makeFit('image', 'Image'),
    lenses: ['regions'],
    defaultLens: 'regions',
  },
  {
    id: 'custom',
    label: 'Custom',
    doing: 'Edit the full Scene source',
    shape: 'anything: the Scene-source floor',
    authoringProjection: 'the raw markup, bindings and logic, nothing hidden',
    pipeline: 'default',
    // The floor is always reachable: Mode→Custom is lossless.
    fitCheck: () => ({ ok: true }),
    defaultLens: 'rules',
  },
];

/** Look up a registry entry; falls back to Custom (the floor) if unknown. */
export function getMode(id: SceneModeId): ModeEntry {
  return MODE_REGISTRY.find((m) => m.id === id) ?? MODE_REGISTRY[MODE_REGISTRY.length - 1];
}

/**
 * Does this Scene render through the slides process? The SINGLE render-swap
 * lookup — every surface that branches on slides-ness (Preview, Source editor,
 * Toolbar) asks here so a Mode's `pipeline` is load-bearing, not decorative.
 * The persisted Mode's `pipeline` is authoritative (getMode falls back to
 * Custom = `'default'` for an unknown Mode — fail closed). `isSlidesScene` stays
 * ONLY as the legacy fallback for Scenes that predate the persisted Mode. This is
 * byte-identical to the old `isSlidesScene` for the 4 locked Modes.
 */
export function rendersAsSlides(node: ScenarioNode): boolean {
  if (node.data.sceneMode) return getMode(node.data.sceneMode).pipeline === 'slides';
  return isSlidesScene(node);
}

/**
 * Best-guess Mode from a Scene's shape — the friendly face on open. Thin alias
 * over shared.ts `inferMode` (same locked keys).
 */
export function inferSceneMode(node: ScenarioNode): SceneModeId {
  return inferMode(node);
}
