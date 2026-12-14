/**
 * Scene Editor — shared substrate helpers.
 *
 * Spec: knowledge-base/01-working/dd-2026-06-25-interactive-scene-editor-spec.md
 *
 * The full-screen editor is three spatial arrangements (document / split /
 * tabbed) of ONE substrate: Markup, Bindings, Logic, a Mode bar on top, and a
 * Memory, Content, Context effect alphabet. This module holds the layout-
 * agnostic pieces every frame shares: the effect-family vocabulary, the block
 * projection over today's fields (no `blocks[]` schema), the authoring Mode
 * defs + re-fit gating, and a preview EvalContext builder.
 *
 * HARD RULE: no schema change. Everything here is a projection over the live
 * `node.data.content/contentType/outputs/logic`, `EdgeLogic`, and
 * `ScenarioVariable` fields that already exist.
 */
import type { Scenario, ScenarioNode, Output, ContentType } from '@/types/scenario';
import { getChoice, getNodeOutputs, inferVisualPreset } from '@/types/scenario';
import type { EvalContext } from '@/lib/logic/types';
import type { LogicBlockEdit } from './airy/logicChips';
import { initState, buildContext } from '@/lib/runtime/playerRuntime';
import { videoConfigFor } from '@/lib/video/videoScene';
import { imageConfigFor } from '@/lib/image/imageScene';

// ============================================================
// Effect families — Memory, Content, Context (the whole alphabet).
// The `+ effect` picker ALWAYS shows all three (spec §1.3); there is no second
// axis. Family colors flash in the live preview when an effect fires (spec §4).
// ============================================================

export type EffectFamily = 'memory' | 'content' | 'context';

// ============================================================
// Inspector selection (P1 / A1 layout). The Inspector is SELECTION-DRIVEN — it
// is not a permanent column. A choice selection scopes it to that choice's
// WHEN/IF/DO; a scene selection scopes it to the Scene rules; a logic-block
// selection hosts the inline logic-block BUILDER in the right rail (R1: the
// builder no longer shifts the markup editor down — it rides beside Preview);
// null = nothing inspected (the right rail is just the persistent Preview).
// ============================================================

/** Config the right-rail Inspector needs to render the inline logic-block builder. */
export interface LogicBlockCfg {
  /** Which logic block the builder opens on (from the chosen Insert preset). */
  kind: 'value' | 'when' | 'format';
  /** Let the author switch kind in-panel ("Logic block builder…" entry). */
  selectableKind?: boolean;
  /** Open straight into the raw escape hatch (the "Raw" entry). */
  rawMode?: boolean;
  /**
   * R2 chip-click EDIT: the parsed token this builder session rewrites IN
   * PLACE on save (absent = the insert-at-caret flow). Carries the prefill
   * (var / filter / withElse) plus the token span the save verifies against.
   */
  edit?: LogicBlockEdit;
}

export type SceneSelection =
  | { kind: 'choice'; outputId: string }
  | { kind: 'scene' }
  | { kind: 'logic-block'; cfg: LogicBlockCfg }
  // The computed-variable DEFINITION editor (R3): id = edit that entry,
  // null = create a new one. Edit-once-use-everywhere — the panel edits the
  // single scenario-level definition every reference points at.
  | { kind: 'computed'; id: string | null }
  | null;

export interface FamilyMeta {
  /** Display name. */
  label: string;
  /** One-line "what it changes". */
  blurb: string;
  /** Tailwind text/border/bg classes (token-adjacent palette). */
  text: string;
  border: string;
  bg: string;
  dot: string;
}

/** Memory = violet, Content = amber, Context = emerald (spec §4 split). */
export const FAMILY: Record<EffectFamily, FamilyMeta> = {
  memory: {
    label: 'Memory',
    blurb: 'change what is remembered',
    text: 'text-violet-600 dark:text-violet-300',
    border: 'border-violet-300 dark:border-violet-700/60',
    bg: 'bg-violet-50 dark:bg-violet-900/20',
    dot: 'bg-violet-500',
  },
  content: {
    label: 'Content',
    blurb: 'change what is shown',
    text: 'text-amber-600 dark:text-amber-300',
    border: 'border-amber-300 dark:border-amber-700/60',
    bg: 'bg-amber-50 dark:bg-amber-900/20',
    dot: 'bg-amber-500',
  },
  context: {
    label: 'Context',
    blurb: 'change where you go',
    text: 'text-emerald-600 dark:text-emerald-300',
    border: 'border-emerald-300 dark:border-emerald-700/60',
    bg: 'bg-emerald-50 dark:bg-emerald-900/20',
    dot: 'bg-emerald-500',
  },
};

export const FAMILY_ORDER: EffectFamily[] = ['memory', 'content', 'context'];

// ============================================================
// Format — `contentType` demoted to a property of the Markup layer (spec §2.1).
// Mode is NOT a format; Format lives here, inside Markup.
// ============================================================

export interface FormatDef {
  value: ContentType;
  label: string;
  hint: string;
}

export const FORMATS: FormatDef[] = [
  { value: 'markdown', label: 'Markdown', hint: 'prose + Markdoc' },
  { value: 'slides', label: 'Slides', hint: 'stepped deck' },
  { value: 'html', label: 'HTML', hint: 'safe subset' },
];

export function formatLabel(ct: ContentType | undefined): string {
  return FORMATS.find((f) => f.value === ct)?.label ?? 'Markdown';
}

// ============================================================
// Block projection — the document outline IS the model, projected over today's
// fields (spec §4 Variant A "Ships over current fields"). No `blocks[]` schema:
//   node.data.content      → one content block
//   each output            → a choice / input block (the Content/Context target)
//   onEnter/onExit/automatic → the Scene-rules block
// ============================================================

export type Block =
  | { kind: 'content'; id: string; label: string }
  | { kind: 'choice'; id: string; label: string; output: Output; index: number }
  | { kind: 'sceneRules'; id: string; label: string };

export const CONTENT_BLOCK_ID = '__content';
export const SCENE_RULES_BLOCK_ID = '__scene-rules';

/** Ordered blocks for the outline / document column. */
export function projectBlocks(node: ScenarioNode): Block[] {
  const blocks: Block[] = [
    { kind: 'content', id: CONTENT_BLOCK_ID, label: node.data.title || 'Content' },
  ];
  const outputs = getNodeOutputs(node);
  outputs.forEach((output, index) => {
    blocks.push({
      kind: 'choice',
      id: output.id,
      label: output.label?.trim() || `Choice ${index + 1}`,
      output,
      index,
    });
  });
  blocks.push({ kind: 'sceneRules', id: SCENE_RULES_BLOCK_ID, label: 'Scene rules' });
  return blocks;
}

/** Does a block carry logic/bindings — drives the outline badge. */
export function blockBadges(node: ScenarioNode, scenario: Scenario, block: Block): string[] {
  const badges: string[] = [];
  if (block.kind === 'content') {
    if (node.data.logic?.display && Object.keys(node.data.logic.display).length)
      badges.push('binds');
  } else if (block.kind === 'choice') {
    const { logic } = getChoice(scenario, node.id, block.output.id);
    if (logic?.guard) badges.push('if');
    if (logic?.visibility) badges.push('show-if');
    if (logic?.onChoice?.length) badges.push('does');
    if (block.output.type && block.output.type !== 'button') badges.push(block.output.type);
  } else if (block.kind === 'sceneRules') {
    // a lifecycle rule "exists" once it has actions OR an IF guard (WHEN/IF/DO)
    if (node.data.logic?.onEnter?.length || node.data.logic?.enterIf) badges.push('arrive');
    if (node.data.logic?.onExit?.length || node.data.logic?.exitIf) badges.push('leave');
  }
  return badges;
}

// ============================================================
// Authoring Modes — the abstraction over ALL THREE layers (spec §2.1).
// Mode != Format. Named for authoring INTENT, never a content format. A Mode
// that ships a deck is "Slides", and slides is the RENDERING that Mode
// targets — not a Format picked inside Markup.
// ============================================================

/** The Mode set: Decision, Slides, Quiz, Video, Custom. (Basic was retired
 * — the linear "continue" case is a Decision with one unlabeled path; Video
 * added 2026-07-07, the interactive-video Mode.) Same union the airy registry
 * (`airy/modes.ts` SceneModeId) rides on. */
export type SceneMode = 'decision' | 'slides' | 'quiz' | 'video' | 'image' | 'custom';

// The author-facing Mode table (label, doing, shape, fit-check) lives in the
// single registry `airy/modes.ts` (`MODE_REGISTRY`), which every surface iterates.
// The old duplicate `MODES`/`CUSTOM_MODE`/`ModeDef` table here had no runtime
// consumer and was removed; this module keeps only the shape-agnostic gate + the
// `SceneMode` union the registry rides on.

/** Re-fit gate (spec §2.2): a Mode chip is enabled only while the Scene still
 * matches that Mode's shape. Add one guard and the chip disables WITH the
 * disqualifying reason inline — never a dead grey control. Eject (→ Custom) is
 * always allowed and lossless. */
export function modeFit(
  mode: SceneMode,
  node: ScenarioNode,
  scenario: Scenario
): { ok: boolean; reason?: string } {
  if (mode === 'custom') return { ok: true };

  const outputs = getNodeOutputs(node);

  // Spatial Modes accept route affordances only and — unlike the generic gates
  // below — tolerate per-path guards. Image-authored hotspots are ordinary button
  // Outputs; legacy Video hotspots are area Outputs. Inputs remain Custom-only.
  if (mode === 'video' || mode === 'image') {
    const routeOnly = outputs.every((o) => {
      const t = o.type ?? 'button';
      return t === 'button' || t === 'area';
    });
    return routeOnly
      ? { ok: true }
      : { ok: false, reason: 'an element is an input: Custom holds input fields' };
  }

  const guards = scenario.edges.filter(
    (e) => e.source === node.id && (e.data?.logic?.guard || e.data?.logic?.visibility)
  );
  const hasExtraEffects =
    !!node.data.logic?.onEnter?.length ||
    !!node.data.logic?.onExit?.length ||
    !!node.data.logic?.enterIf ||
    !!node.data.logic?.exitIf ||
    !!node.data.logic?.enter?.some(
      (rule) => (rule.do?.length ?? 0) > 0 || rule.branches?.some((branch) => branch.do.length > 0)
    ) ||
    !!node.data.logic?.exit?.some(
      (rule) => (rule.do?.length ?? 0) > 0 || rule.branches?.some((branch) => branch.do.length > 0)
    ) ||
    scenario.edges.some(
      (e) =>
        e.source === node.id &&
        ((e.data?.logic?.onChoice?.length ?? 0) > 0 ||
          e.data?.logic?.rules?.some(
            (rule) =>
              (rule.do?.length ?? 0) > 0 || rule.branches?.some((branch) => branch.do.length > 0)
          ))
    );
  const allButtons = outputs.every((o) => (o.type ?? 'button') === 'button');

  if (!allButtons)
    return { ok: false, reason: 'an element is an input: Custom is one-way for this Scene' };
  if (guards.length)
    return {
      ok: false,
      reason: 'a path has a filter condition: Custom is one-way for this Scene',
    };

  switch (mode) {
    case 'decision':
      if (hasExtraEffects)
        return { ok: false, reason: 'a rule adds effects: Custom is one-way for this Scene' };
      return { ok: true };
    case 'slides':
      return { ok: true };
    case 'quiz':
      // Quiz tolerates its own pre-wired score/mark; first-pass: always offer.
      return { ok: true };
    default:
      return { ok: true };
  }
}

/** Slides-ness for render/toolbar surfaces — `sceneMode` is the single source
 * of truth; `contentType` only speaks for Scenes that predate the persisted
 * Mode (storage coerces stored/imported scenarios into agreement on load). */
export function isSlidesScene(node: ScenarioNode): boolean {
  if (node.data.sceneMode) return node.data.sceneMode === 'slides';
  return node.data.contentType === 'slides';
}

/** Best-guess Mode from a Scene's shape — the friendly face shown on open before
 * the author ejects. Mirrors `inferVisualPreset`'s structure-first spirit. */
export function inferMode(node: ScenarioNode): SceneMode {
  if (videoConfigFor(node)) return 'video';
  if (imageConfigFor(node)) return 'image';
  if (isSlidesScene(node)) return 'slides';
  const outputs = getNodeOutputs(node);
  const hasMarks = outputs.some((o) => !!(o.metadata as { mark?: unknown })?.mark);
  if (hasMarks) return 'quiz';
  // Everything else — including the linear/one-path case (Basic was retired) —
  // is a Decision; a single Continue is just a Decision with one unlabeled path.
  return 'decision';
}

/** Role badge (Entry / Decision / Outcome …) — distinct from Mode (spec §1.4). */
export function roleBadge(node: ScenarioNode, scenario: Scenario): { label: string; tone: string } {
  const preset = inferVisualPreset(node, scenario);
  const map: Record<string, { label: string; tone: string }> = {
    start: { label: 'Entry', tone: 'start' },
    decision: { label: 'Decision', tone: 'decision' },
    passthrough: { label: 'Passthrough', tone: 'neutral' },
    terminal: { label: 'End point', tone: 'neutral' },
    success: { label: 'Success', tone: 'success' },
    failure: { label: 'Failure', tone: 'failure' },
    neutral: { label: 'Outcome', tone: 'neutral' },
    generic: { label: 'Scene', tone: 'neutral' },
  };
  return map[preset] ?? map.generic;
}

// ============================================================
// Preview context — the SAME engine the player uses (spec §4 "preview == engine").
// First-pass: against the scenario's initial state (the "Preview against ▸
// <state>" chip is reserved for richer state-picking later).
// ============================================================

export function previewContext(scenario: Scenario | null): EvalContext {
  if (!scenario) return { vars: {} };
  return buildContext(scenario, initState(scenario));
}
