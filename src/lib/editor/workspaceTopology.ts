/**
 * Which workspace arrangement the Scene editor uses — resolved, not read.
 *
 * Owner decision 2026-08-15 (dd-2026-08-15-preview-workspace-topology):
 * **`preview-tab` is the global default; `center-stage` is the per-Mode
 * topology for Image and Video.** Media Modes get the centre stage because a
 * 16:9 stage in a side rail is width-constrained — measured at 2.3–3.2× the
 * rendered video area at every desktop width — and no rail layout can fix that.
 * Prose Modes keep the rail so the source editor stays at full width.
 *
 * Everything here is pure so the precedence is settled by a table test rather
 * than by clicking around: topology is a function of (setting, Mode, width),
 * and the one place that answers it is `resolveWorkspaceTopology`.
 */
import type { DesktopLayout } from '@/stores/settingsStore';
import type { SceneModeId } from '@/components/scene-editor/airy/modes';

/**
 * Viewport bands that change what can physically fit.
 *
 * `wide`/`laptop` honour the resolved topology; `tablet` keeps the centre stage
 * but COLLAPSES both rails to their slim rails (see `railsCollapseFor`), and
 * `narrow` shows one surface at a time through the existing
 * Write/Preview/Inspect tabs.
 */
export type WidthClass = 'wide' | 'laptop' | 'tablet' | 'narrow';

/** Tailwind's `lg` is 1024; below it the editor already collapses to tabs. */
export function widthClassFor(width: number): WidthClass {
  if (width >= 1280) return 'wide';
  if (width >= 1024) return 'laptop';
  if (width >= 768) return 'tablet';
  return 'narrow';
}

/** Modes whose authoring surface is a fixed-aspect stage rather than prose. */
const MEDIA_MODES: ReadonlySet<SceneModeId> = new Set<SceneModeId>(['image', 'video']);

export function isMediaMode(mode: SceneModeId | null | undefined): boolean {
  return mode ? MEDIA_MODES.has(mode) : false;
}

/** The shipped global default. */
export const GLOBAL_DEFAULT_TOPOLOGY: DesktopLayout = 'preview-tab';
/** The per-Mode deviation for Image and Video. */
export const MEDIA_MODE_TOPOLOGY: DesktopLayout = 'center-stage';

export interface TopologyInput {
  /**
   * The persisted layout setting, or `null` when none is stored.
   *
   * `preview-tab` — the shipped default — means "the default POLICY", not a
   * bare arrangement: prose Modes get the tabbed rail and Image/Video get the
   * centre stage. That is deliberate, because the settings store always holds a
   * concrete value, so there is no other way to tell "never chose" from "chose
   * the default". Picking any OTHER layout is a real override and applies to
   * every Mode.
   */
  setting: DesktopLayout | null;
  mode: SceneModeId | null | undefined;
  widthClass: WidthClass;
}

/** Is this setting the default policy rather than a deliberate override? */
export function isDefaultPolicy(setting: DesktopLayout | null): boolean {
  return setting === null || setting === GLOBAL_DEFAULT_TOPOLOGY;
}

/**
 * Resolve the arrangement for one Scene at one viewport size.
 *
 * Precedence, highest first:
 *   1. a deliberate override — any setting other than the default policy, which
 *      applies to every Mode and is never silently replaced while it fits;
 *   2. the default policy — Image/Video get the centre stage, everything else
 *      the tabbed rail;
 *   3. a width-class override — applied last, because it is about what fits,
 *      not about what the author wants.
 *
 * The width override is deliberately NOT a re-choice: widening the window
 * restores whatever 1–2 resolved, because a layout that silently changes and
 * stays changed is the "surprise reflow" every professional tool avoids.
 */
export function resolveWorkspaceTopology(input: TopologyInput): DesktopLayout {
  // `widthClass` is intentionally unread here now. The tablet band used to
  // rewrite the topology; option D collapses the rails instead, so the width no
  // longer changes WHICH topology is chosen — only how its rails are displayed
  // (see `railsCollapseFor`). Kept on the input so callers pass one thing.
  const { setting, mode } = input;

  const chosen: DesktopLayout = isDefaultPolicy(setting)
    ? isMediaMode(mode)
      ? MEDIA_MODE_TOPOLOGY
      : GLOBAL_DEFAULT_TOPOLOGY
    : (setting as DesktopLayout);

  // NOTE (owner, 2026-08-17): a tablet USED to fall back to the tabbed rail here.
  // A centre stage plus two EXPANDED rails does not fit — but two COLLAPSED ones
  // cost ~72px and fit fine, and the owner spotted that collapsing is strictly
  // better than falling back: "why not just collapse the inspector and the
  // explorer?" The downgrade meant a media Scene stopped being a stage and became
  // markup at 1023px, so the same Mode meant different things at different widths
  // with nothing explaining the switch. The stage now stays the centre and
  // `railsCollapseFor` collapses the rails instead.

  // Below the tablet band the host's Write/Preview/Inspect tabs own the layout
  // for every topology, so the resolved value only decides what the Preview tab
  // shows — it is returned unchanged rather than rewritten.
  return chosen;
}

/**
 * Does this topology put the Preview in the centre (rather than the rail)?
 * Used by the host to decide where the mounted stage renders.
 */
export function isCenterStage(topology: DesktopLayout): boolean {
  return topology === 'center-stage';
}

/** Does this topology give the Preview its own rail tab? */
export function isTabbedRail(topology: DesktopLayout): boolean {
  return topology === 'preview-tab';
}

/**
 * Should the rails auto-collapse to their slim rails at this width?
 *
 * A centre stage needs the width, and both rails already have a slim rail that
 * remembers being collapsed — so at the tablet band they step aside rather than
 * the whole topology changing shape. This is a DISPLAY state: it must never be
 * written back to the panel stores, or widening the window would leave the
 * author collapsed and wondering why.
 *
 * It deliberately does NOT depend on the topology. Scoping it to `center-stage`
 * looked tighter but is unsafe: every other topology keeps the aside's 300px
 * minimum, so at 768px the centre would be squeezed to roughly 230px. At this
 * band both rails collapse whatever the Mode — which is also the simpler rule.
 */
export function railsCollapseFor(_layout: DesktopLayout, widthClass: WidthClass): boolean {
  return widthClass === 'tablet';
}
