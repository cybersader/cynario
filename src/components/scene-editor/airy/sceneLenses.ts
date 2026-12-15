/**
 * Scene LENSES registry — the right-sidebar lens strip (dd-2026-07-07-right-sidebar-lens-design).
 *
 * A LENS is a view over the ONE Scene substrate, governing Region B's rest-mode
 * work area (the tab strip formerly `PerspectivePanel`'s internal
 * `logic|bindings` state, now promoted to this top-level registry — slice L1).
 *
 * The base lenses are UNIVERSAL across Modes (Mode ⊥ substrate): every Mode
 * shows the same base strip; a Mode only picks its landing lens
 * (`ModeEntry.defaultLens`, wired in L4) and MAY CONTRIBUTE additional lenses
 * for its own constructs (`ModeEntry.lenses` — e.g. a future video Mode → a
 * Timeline/Regions lens), appended to the base strip. That contribution is a
 * later slice; the registry discipline mirrors RENDER_PIPELINES / MODE_REGISTRY
 * (a closed id union, an entry interface, an ordered list, a `getX` resolver
 * with a fail-safe fallback).
 *
 * Shape mirrors MODE_REGISTRY (ordered array + `find`) so the strip iterates it.
 *
 * The `'paths'` lens (this Scene's routing choices — label, target, a compact
 * guard/effects summary) lands in L2 and is the FIRST lens in the strip. In L3
 * the ask/capture rows fold in beside the routes as one typed list, so the row
 * list is designed to accommodate typed rows later. `'rules'` is the old "Logic"
 * perspective (WHEN/IF/DO lifecycle); `'reads'` is the old "Bindings" perspective
 * (what this Scene reads from state).
 */

/**
 * The lens ids. `'paths'`, `'rules'`, `'reads'` are the UNIVERSAL base lenses;
 * `'regions'` is the FIRST mode-CONTRIBUTED lens (Video Mode's region browser —
 * owner extension, dd-2026-07-07 §4), appended to the strip ONLY when the active
 * Mode contributes it (`ModeEntry.lenses`). A contributed id is NOT in `LENSES`
 * (the base strip) — it lives in `CONTRIBUTED_LENSES` and is folded in per Mode
 * by `resolveLenses`.
 */
import { writable } from 'svelte/store';

export type LensId = 'paths' | 'rules' | 'reads' | 'facilitation' | 'ending' | 'style' | 'regions';

/** Runtime guard for persisted/requested lens ids at untrusted storage seams. */
export function isLensId(value: unknown): value is LensId {
  return (
    value === 'paths' ||
    value === 'rules' ||
    value === 'reads' ||
    value === 'facilitation' ||
    value === 'ending' ||
    value === 'style' ||
    value === 'regions'
  );
}

/**
 * Cross-tree request to ACTIVATE a lens (sprint 3). The stage lives in a different
 * component tree from the lens strip (PreviewPane vs PerspectivePanel), so the
 * stage's "edit details →" chip signals the strip through this store — the same
 * small-store bridge `selectedRegionId` uses for stage↔lens selection. The panel
 * consumes + clears it once the requested lens is actually in the strip; null =
 * no pending request.
 */
export const requestedLens = writable<LensId | null>(null);

/** A registry entry — an id, its strip label, and a one-line blurb (tooltip). */
export interface LensEntry {
  id: LensId;
  label: string;
  blurb: string;
}

/** The base lens strip, in strip order (Paths, Rules, Reads). */
export const LENSES: LensEntry[] = [
  {
    id: 'paths',
    label: 'Paths',
    blurb: 'Where each choice on this scene leads: routing and targets.',
  },
  // "Logic" is RETIRED vocabulary (owner, 2026-08-08) — the blurb says what the
  // lens does in the strip's own words instead of naming the old perspective.
  {
    id: 'rules',
    label: 'Rules',
    blurb: 'When things happen on this scene: what runs on arrive and on leave.',
  },
  { id: 'reads', label: 'Reads', blurb: 'What this scene reads from state.' },
  {
    id: 'facilitation',
    label: 'Facilitation',
    blurb: 'Perspective context, human presenter notes, and separate AI guidance.',
  },
  // Owner-decided 2026-08-05: a Scene with no paths IS an ending. This lens is
  // where that ending's status, score, and feedback are set — the authoring half
  // of what the Player already shows and result evidence already records. It
  // stays in the UNIVERSAL strip rather than appearing only on leaves, because on
  // a Scene that still continues it explains WHY it is not an ending yet — which
  // is the model itself, and previously had nowhere to be learned.
  {
    id: 'ending',
    label: 'Ending',
    blurb: 'How this scene finishes: its outcome, score, and closing feedback.',
  },
  {
    id: 'style',
    label: 'Style',
    blurb: 'This Scene’s Mode-owned Player presentation overrides and inherited defaults.',
  },
];

/**
 * Mode-CONTRIBUTED lens entries (dd-2026-07-07 §4), keyed by id. NOT part of the
 * universal base strip — folded in per Mode by `resolveLenses` only when a Mode's
 * `ModeEntry.lenses` names them. `'regions'` is Video Mode's region browser (the
 * NAMED example): the region list, window, pause, start-at, the management
 * surface the stage's drawing feeds (preview returns to preview, dd §6).
 */
export const CONTRIBUTED_LENSES: Record<string, LensEntry> = {
  regions: {
    id: 'regions',
    label: 'Regions',
    blurb: 'The active media stage’s clickable regions and mode-specific placement details.',
  },
};

/**
 * The full strip for a Mode: the universal base lenses plus any the Mode
 * CONTRIBUTES, in order. Contributed ids with no registered entry are skipped
 * (fail-safe). This is the SINGLE strip-source the panel iterates — the base set
 * stays universal, contributed lenses are the per-Mode escape hatch (registered,
 * not hardcoded — same discipline as pipelines/constructs).
 */
export function resolveLenses(contributed: readonly LensId[] = []): LensEntry[] {
  const extra = contributed.map((id) => CONTRIBUTED_LENSES[id]).filter((e): e is LensEntry => !!e);
  return [...LENSES, ...extra];
}

/** Resolve a lens by id (base or contributed), falling back to the first base lens. */
export function getLens(id: LensId): LensEntry {
  return LENSES.find((l) => l.id === id) ?? CONTRIBUTED_LENSES[id] ?? LENSES[0];
}
