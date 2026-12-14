/**
 * User settings store
 * Persisted to localStorage
 */

import {
  migrateComfortToViewCascade,
  normalizeViewCascade,
  type ViewCascadeV1,
} from '@/lib/presentation/viewCascade';
import { writable, get } from 'svelte/store';
import { safeSetItem } from '@/lib/safeStorage';
import type { MarkupParserId } from '@/lib/markup/parser';
import type { ScenarioPresentationByMode } from '@/types/scenario';
import {
  normalizeParticipantComfort,
  normalizeUserPresentationDefaults,
  type ParticipantComfortV1,
} from '@/lib/presentation/presentationSettings';

const STORAGE_KEY = 'cynario_settings';

// Markup engine — which parser backend renders Scene content. EXPERIMENTAL
// bake-off (dd-2026-06-26): `legacy` is the shipped default; `markdoc` and
// `remark` are REAL backends now (registered in lib/markup/parser.ts) — the
// bake-off is live, pick the winner by feel.
export type { MarkupParserId };

export type ConnectionMode = 'click-to-connect';
export type LayoutDirection = 'TB' | 'LR'; // Top-Bottom or Left-Right

// Auto-layout engine. ELK is the Narrative Map default because it preserves
// measured node geometry and returns orthogonal routes; Dagre remains the fast
// fallback/diagnostic variant. Both consume the same direction-aware handles.
export type LayoutEngine = 'dagre' | 'elk';

// Layout variants — switchable in Settings so we can compare arrangements in
// practice. Add new variants to these unions (and the *Labels maps + the shell's
// render switch). Goal: as many variations per context as we want to evaluate.
export type MobileLayout = 'tabs' | 'expanded' | 'dock';
// Mobile MODE — a HIGHER axis than MobileLayout: which app you get on a phone
// (mobile arc, dd-2026-07-11 §1). 'lite' = the Lightweight reader (play/review
// the scenario + inline-edit scene prose and choice labels via a bottom sheet;
// no canvas/lens/video-authoring). 'full' = the whole builder, collapsed to one
// column (`mobileLayout` governs ITS chrome). Owner-decided default: 'lite' —
// the honest phone job is read/fix/play, not graph-editing; Full is one tap
// away via the mode switch.
export type MobileMode = 'lite' | 'full';
// Scenes-tab landing variant (design-review build, dd-2026-07-12 mobile
// beginning-page) — THREE live A/B variants for the owner to pick a direction
// from, switchable one-tap from the Lite shell's More tab. 'a' Notebook (big
// editable title + clean rows), 'b' Cards (swipeable/stacked, status at a
// glance), 'c' Outline (structure-forward, flow order). Default 'a'.
export type MobileLandingVariant = 'a' | 'b' | 'c';
// Scene-detail ("explode a node") exploration (dd-2026-07-12, game-craft mobile
// explorations) — what a phone shows when a scene is opened from Scenes, one
// tap-switchable from More. Three interaction bets on the SAME underlying
// data (`buildNodeNeighbors`): 'radial' centers the scene with its incoming
// paths above and outgoing paths radiating below (spatial, direct-manipulation
// hop between connected scenes); 'thread' flows the scene's prose down a
// single column with its paths anchored as full-width rows at the thumb zone;
// 'checklist' renders paths as a plain list with an honest connected/unlinked
// status and a tap-to-pick-target sheet for linking. None of these borrow
// game VOCABULARY or chrome — only the craft (spatial clarity, thumb reach,
// instant feedback). Default 'radial'.
export type MobileSceneDetailVariant = 'radial' | 'thread' | 'checklist';
// Write-tab full-screen editor's bottom formatting toolbar (dd-2026-07-12
// mobile WRITE + EXPLORE direction) — the owner's "editing box takes up the
// whole screen, just the background of the phone" + a bottom toolbar for
// "headings and all sorts of stuff". Two personality bets on the SAME action
// registry (lib/mobile/editorToolbar.ts, itself reading the real per-engine
// markup construct registry — never invented syntax): 'minimal' is a bare
// icon row; 'labeled' adds a tiny label under each icon (both scroll
// horizontally rather than wrap, so the toolbar never grows past one row
// docked above the keyboard/tab bar). Default 'minimal'.
export type MobileEditorToolbar = 'minimal' | 'labeled';
// Which Scenes-tab surface a phone shows (dd-2026-07-12 mobile WRITE + EXPLORE
// direction) — 'landing' is the existing beginning-page (MobileLandingVariant,
// unchanged default), 'explore' swaps in one of the new at-scale browsing
// views (MobileExploreVariant) for the owner to A/B once a scenario has real
// size. A higher axis than MobileExploreVariant so the two shipped landing
// explorations keep their default behavior untouched. Default 'landing'.
export type MobileScenesSurface = 'landing' | 'explore';
// Scenario-at-scale browsing exploration (dd-2026-07-12) — the owner's guess
// "vertical scrolling + search bar + filter buttons", three takes on the SAME
// underlying rows (lib/mobile/sceneRows.ts) + the SAME pure filter logic
// (lib/mobile/exploreFilter.ts): 'library' is a flat search-first list with
// mode/terminal/unlinked filter chips; 'grouped' sections the same rows by
// flow-depth (Start / each branch depth / Unreachable), collapsible;
// 'timeline' renders the flow-ordered rows as a single indented column with
// branch-depth markers. Search + chips compose identically across all three.
// Default 'library'.
export type MobileExploreVariant = 'library' | 'grouped' | 'timeline';
// 'panes' = the former default docked 3-pane (work pane capped, preview fills
// the rest). 'split' = the pinned-preview split rail: the preview owns its own
// height track so opening a logic block never shoves it. Both remain
// selectable.
//
// 'preview-tab' gives the Preview its own rail tab at full rail height, and
// 'center-stage' puts it in the middle behind an Edit or Preview switch. Both
// graduated from DEV prototypes to shipped topologies with the owner's
// 2026-08-15 decision (dd-2026-08-15-preview-workspace-topology): preview-tab
// is the global default and center-stage is the per-Mode topology for Image and
// Video. Which one a Scene actually uses is resolved — never read raw — by
// `resolveWorkspaceTopology` in src/lib/editor/workspaceTopology.ts.
export type DesktopLayout = 'panes' | 'split' | 'center-stage' | 'preview-tab';

export const DESKTOP_LAYOUTS = ['panes', 'split', 'center-stage', 'preview-tab'] as const;

/**
 * Bump this whenever the shipped default topology changes: a layout stored
 * under an older version is discarded once so the new default actually reaches
 * sessions that already persisted a value.
 */
export const WORKSPACE_POLICY_VERSION = 1;

/**
 * Bumped when live preview's default changes. Version 1 graduates it from the
 * old default-OFF Lab flag to on-by-default, once, for sessions that still
 * carry the Lab-era value.
 */
export const LIVE_PREVIEW_POLICY_VERSION = 1;

/** One-time migration marker for the left-to-right flow default (2026-08-18). */
export const LAYOUT_DIRECTION_POLICY_VERSION = 1;

/** The shipped default topology; per-Mode deviation happens in the resolver. */
export const DEFAULT_DESKTOP_LAYOUT: DesktopLayout = 'preview-tab';

export function isDesktopLayout(value: unknown): value is DesktopLayout {
  return (DESKTOP_LAYOUTS as readonly unknown[]).includes(value);
}
// Narrow Explorer outcome-chip A/B (owner decision 2026-08-10). `truncate`
// preserves one row with a responsive middle ellipsis + native title tooltip;
// `wrap` allows the same full label to occupy at most two lines. Temporary Lab
// axis until the owner chooses the treatment after screenshot review.
export type ChipOverflowMode = 'truncate' | 'wrap';

// What the Scene-tab strip does when it runs out of width (owner, 2026-08-17:
// "let's try like three different behaviors and leave it in the settings and
// then if I figure out I like one the best then I'll consolidate later").
//
//   scroll-menu → scrolls, plus a pinned menu listing every open tab. The field
//                 default: no editor wraps document tabs, because the tab set is
//                 UNBOUNDED and wrapping can eat the workspace.
//   wrap        → the strip grows extra rows. What the owner asked to feel.
//   shrink      → tabs compress toward a minimum before scrolling starts.
//
// Lab axis until one wins; see the Lab section of Builder settings.
// Where the Edit/Preview switch lives on the CENTRE STAGE (owner, 2026-08-17:
// "have as many different behaviors as possible and differentiate them in
// experimental part of settings"). The complaint underneath: the switch sits far
// right, "not sure where somebody would mentally model that normally being".
//
//   mode-bar        → today's position, far right of the mode bar. The default,
//                     so nothing moves for anyone who does not opt in.
//   surface-header  → beside the "Markup" / "Player preview" heading, next to
//                     the thing it governs.
//   heading-control → the heading ITSELF is the switch. The owner's own idea,
//                     with the owner's own caveat: "not sure how you would signal
//                     that visually anyway that you could do that."
//   keyboard-only   → no visible control at all.
//
// CENTRE-STAGE ONLY. Preview-tab, panes, split and the narrow
// Write/Preview/Inspect row are untouched — they have no such switch.
export const EDIT_PREVIEW_PLACEMENTS = [
  'mode-bar',
  'surface-header',
  'heading-control',
  'keyboard-only',
] as const;
export type EditPreviewPlacement = (typeof EDIT_PREVIEW_PLACEMENTS)[number];

/**
 * What clicking a logic chip does (owner report: "click = builder, but
 * reveal-raw = cursor-adjacent — a user who CLICKS a chip to 'see what's
 * inside' gets the BUILDER, while seeing the chip's RAW text requires placing
 * the cursor next to it").
 *
 * Two mutually exclusive readings of one gesture, and only real use settles
 * which is right — so all three ship behind the Lab setting rather than one
 * being guessed at.
 *
 *   builder — today: click opens the right-panel builder.
 *   raw     — click reveals the raw text; double-click opens the builder.
 *   dual    — click opens the builder; double-click reveals the raw text.
 */
export const CHIP_CLICK_GESTURES = ['builder', 'raw', 'dual'] as const;
export type ChipClickGesture = (typeof CHIP_CLICK_GESTURES)[number];

export const chipClickGestureLabels: Record<ChipClickGesture, string> = {
  builder: 'Click opens the builder (default)',
  raw: 'Click reveals raw; double-click builds',
  dual: 'Click builds; double-click reveals raw',
};

export function normalizeChipClickGesture(value: unknown): ChipClickGesture {
  return CHIP_CLICK_GESTURES.includes(value as ChipClickGesture)
    ? (value as ChipClickGesture)
    : 'builder';
}

/**
 * How much the editor clears away for deep work (owner report: "Deep-work space
 * is CRAMPED — a logic block with a lot in it + the player-preview below forces
 * scroll-WITHIN the logic block; the only ways to get room are the drag-resize
 * handle or collapse-to-side").
 *
 * The disagreement is over how much should vanish, which is a matter of taste
 * under real work rather than something to reason out — so the shapes ship side
 * by side.
 *
 *   off         — today: the resize handle and collapse, nothing more.
 *   hide-rails  — Explorer and Inspector step aside; the preview stays.
 *   centre-only — rails AND preview go; only the surface being edited remains.
 */
export const FOCUS_MODES = ['off', 'hide-rails', 'centre-only'] as const;
export type FocusMode = (typeof FOCUS_MODES)[number];

export const focusModeLabels: Record<FocusMode, string> = {
  off: 'No focus action (default)',
  'hide-rails': 'Focus hides both rails',
  'centre-only': 'Focus hides rails and preview',
};

export function normalizeFocusMode(value: unknown): FocusMode {
  return FOCUS_MODES.includes(value as FocusMode) ? (value as FocusMode) : 'off';
}

export const SCENE_TAB_OVERFLOW_MODES = ['scroll-menu', 'wrap', 'shrink'] as const;
export type SceneTabOverflowMode = (typeof SCENE_TAB_OVERFLOW_MODES)[number];

// Canvas grid pattern. Default is dots; lines/cross are switchable alternatives.
export type GridVariant = 'lines' | 'dots' | 'cross';

/**
 * Warnings that can be dismissed with "Don't show again"
 */
export interface DismissedWarnings {
  connectionMoveWarning?: boolean; // When moving a connection to a different target
  deleteNodeWarning?: boolean; // When deleting a node with connections
}

export interface UserSettings {
  // Connection UX
  connectionMode: ConnectionMode;
  showEdgeLabels: boolean;

  // Layout
  layoutDirection: LayoutDirection;
  layoutEngine: LayoutEngine;
  /** Internal one-time migration marker for the Narrative Map layout default. */
  layoutPolicyVersion: number;
  /** Internal one-time migration marker for the left-to-right flow default. */
  layoutDirectionPolicyVersion: number;
  autoLayoutOnAdd: boolean;
  // When creating a node lands it outside the current viewport, ease the view
  // over to it (steady-viewport discipline — never a hard cut). Default ON;
  // switchable so the old "view stays put" behavior is one flip away.
  followNewNode: boolean;

  // Editor
  showMinimap: boolean;
  showGrid: boolean;
  gridVariant: GridVariant;
  snapToGrid: boolean;

  // Scene markup editor — Collapsed (logic-block chips) vs Full raw source.
  // Toggled from the SceneSource markup header; ONE global preference that
  // applies in every Mode (Custom included). Full raw is the raw floor.
  editorChips: boolean;

  // Graduated editor features (default ON, still user-toggleable).
  // `conditionGroups`: nested AND/OR condition groups in the ConditionBuilder
  // (vs the flat all/any list). `livePreview`: renders markdown/Markdoc constructs
  // inline in the Scene editor so inserted constructs stop reading as raw code;
  // composes with editorChips and follows this one global preference in every Mode.
  conditionGroups: boolean;
  livePreview: boolean;
  /**
   * Bumped when live preview's shipped default changes. It launched as a Lab
   * flag that was default OFF, so sessions from that era have `false` written
   * to disk and would never see the graduated feature — a changed default moves
   * nobody on its own. See `normalizeLivePreview`.
   */
  livePreviewPolicyVersion: number;
  // Lab variant (default OFF): state-aware edit-time preview + the "why is this
  // branch hidden" Lens.
  lensPreview: boolean;
  chipOverflowMode: ChipOverflowMode;
  sceneTabOverflowMode: SceneTabOverflowMode;
  /** Lab: what a logic-chip click means. */
  chipClickGesture: ChipClickGesture;
  /** Lab: how much a focus action clears away. */
  focusMode: FocusMode;
  editPreviewPlacement: EditPreviewPlacement;
  // Concurrent editing spike (dd-2026-07-13-concurrent-editing.md) — routes a
  // Scene's prose `content` field through a Yjs CRDT doc instead of the
  // ordinary last-writer-wins op-log field WHILE a live session is active
  // (single-user editing with the flag on still uses the CRDT locally, so
  // behavior is consistent either way). Every OTHER field stays LWW. Default
  // OFF — this is a flagged spike, not the shipped consistency model.
  collabTextCrdt: boolean;

  // Theme (managed by themeStore, but referenced here)
  theme: 'light' | 'dark' | 'system';

  // Remote video privacy preference. null = ask on first encounter; true = the
  // user explicitly opted into auto-loading third-party video; false = retain the
  // per-host Load video gate. Local/same-origin video never needs this permission.
  autoLoadRemoteVideos: boolean | null;

  /** Browser-local defaults layered below authored Scenario/Scene presentation. */
  presentationDefaults?: ScenarioPresentationByMode;
  /** Separate opt-in participant comfort overlay; width/density only. */
  participantComfort: ParticipantComfortV1;
  /** Player View cascade: All scenes, Scene type, This Scene. Browser-local only. */
  viewCascade: ViewCascadeV1;

  // Markup engine (EXPERIMENTAL) — parser backend for Scene content rendering.
  markupParser: MarkupParserId;

  // Layout variants — switchable to compare in practice (mobile/desktop)
  mobileLayout: MobileLayout;
  desktopLayout: DesktopLayout;
  /**
   * Bumped when the shipped workspace topology changes. A stored layout from an
   * older policy is discarded once so the new default actually reaches existing
   * sessions; see `normalizeDesktopLayout`.
   */
  workspacePolicyVersion: number;
  // Which app a phone opens into (§1) — 'lite' the default reader, 'full' the
  // whole builder. Only takes effect on a narrow/coarse viewport; irrelevant
  // on desktop widths (the existing full builder always renders there).
  mobileMode: MobileMode;
  // Which Scenes-tab landing design a phone shows — see `MobileLandingVariant`.
  mobileLandingVariant: MobileLandingVariant;
  // Which "explode a scene" design a phone shows when a scene is opened — see
  // `MobileSceneDetailVariant`.
  mobileSceneDetailVariant: MobileSceneDetailVariant;
  // Bottom formatting-toolbar personality for the mobile full-screen Write
  // editor — see `MobileEditorToolbar`.
  mobileEditorToolbar: MobileEditorToolbar;
  // Which Scenes-tab surface a phone shows — see `MobileScenesSurface`.
  mobileScenesSurface: MobileScenesSurface;
  // Which at-scale browsing exploration a phone shows when
  // `mobileScenesSurface` is 'explore' — see `MobileExploreVariant`.
  mobileExploreVariant: MobileExploreVariant;

  // Dismissed warnings ("Don't show again")
  dismissedWarnings: DismissedWarnings;

  // Onboarding (dd-2026-07-11) — per-tour, per-version "seen" map (tourId →
  // highest seen version), same dismissWarning idiom/blob. Versioning lets a
  // materially reworked loop re-introduce itself once; a copy trim does not.
  seenTours: Record<string, number>;
  // The persistent empty-state hints floor (dd §6/§7 fork 4) — independent of
  // tour-seen. Skipping/finishing the tour does NOT turn this off; only this
  // toggle does. Default ON.
  onboardingHints: boolean;
  // Presence (dd-2026-07-12) — how you show up in the AvatarStack today (local
  // only) and, later, to peers once live collaboration ships. Real, editable
  // data — not a placeholder. `displayName` blank falls back to "You" in the UI.
  displayName: string;
  avatarColor: string; // one of PRESENCE_COLORS (hex) — free text tolerated, unknown = fallback swatch
}

/**
 * The fixed "paths" vocabulary used across the app.
 */
export interface TerminologyLabels {
  path: string; // "Path"
  paths: string; // "Paths"
  pathLower: string; // "path"
  pathsLower: string; // "paths"
  endpoint: string; // "Endpoint"
  endpoints: string; // "Endpoints"
  addPath: string; // "Add path"
}

export const PATH_LABELS: TerminologyLabels = {
  path: 'Path',
  paths: 'Paths',
  pathLower: 'path',
  pathsLower: 'paths',
  endpoint: 'Endpoint',
  endpoints: 'Endpoints',
  addPath: 'Add path',
};

/**
 * Fixed accessible palette for presence avatars (dd-2026-07-12). Chosen for
 * AA contrast against a white initial glyph in both themes — not the brand
 * accent (so a self-avatar never gets mistaken for an accent/CTA color).
 */
export const PRESENCE_COLORS = [
  '#e11d48', // rose
  '#ea580c', // orange
  '#ca8a04', // amber
  '#16a34a', // green
  '#0d9488', // teal
  '#0284c7', // sky
  '#4f46e5', // indigo
  '#9333ea', // purple
  '#db2777', // pink
] as const;

function randomPresenceColor(): string {
  return PRESENCE_COLORS[Math.floor(Math.random() * PRESENCE_COLORS.length)];
}

const defaultSettings: UserSettings = {
  connectionMode: 'click-to-connect',
  showEdgeLabels: false,
  // OWNER-PICKED 2026-08-18: "Left to right seems fine... but still keep the
  // other settings in there for experimental purposes." The complaint was that
  // auto-layout "stacks everything into a tall column"; a branching Scenario
  // fans across the screen instead of down it. The ENGINE is unchanged — ELK
  // still does the routing, it just flows the other way.
  layoutDirection: 'LR',
  layoutEngine: 'elk',
  layoutPolicyVersion: 2,
  layoutDirectionPolicyVersion: LAYOUT_DIRECTION_POLICY_VERSION,
  autoLayoutOnAdd: false,
  followNewNode: true,
  showMinimap: true,
  showGrid: true,
  gridVariant: 'dots',
  snapToGrid: false,
  editorChips: true,
  conditionGroups: true,
  lensPreview: false,
  livePreview: true,
  livePreviewPolicyVersion: LIVE_PREVIEW_POLICY_VERSION,
  // OWNER-PICKED 2026-08-10 (after live comparison): two-line wrap is the
  // default — middle truncation mangled even "Scenario complete" at badge
  // widths, and nodes aren't resizable to compensate. The Lab toggle stays
  // while the pick settles.
  chipOverflowMode: 'wrap',
  sceneTabOverflowMode: 'scroll-menu',
  chipClickGesture: 'builder',
  focusMode: 'off',
  editPreviewPlacement: 'mode-bar',
  collabTextCrdt: false,
  theme: 'system',
  autoLoadRemoteVideos: null,
  participantComfort: { v: 1, enabled: false },
  viewCascade: { v: 1 },
  // OWNER-DECIDED 2026-08-07 (the June bake-off's scheduled exit, executed):
  // Cynario consolidates on Markdoc — the only engine that renders the decided
  // block model (placement markers, callouts/cards) and, after the parity waves,
  // the only one that EVALUATES comparisons instead of silently swallowing them.
  // Scenario files stamped with `settings.markup` keep their declared engine
  // regardless of this default; unstamped legacy-era files follow it.
  markupParser: 'markdoc',
  mobileLayout: 'tabs',
  // OWNER-DECIDED 2026-08-15 after the six-width evaluation: the Preview gets
  // its own rail tab by default, and Image/Video Scenes resolve to the centre
  // stage instead (see resolveWorkspaceTopology).
  desktopLayout: DEFAULT_DESKTOP_LAYOUT,
  workspacePolicyVersion: WORKSPACE_POLICY_VERSION,
  mobileMode: 'lite',
  mobileLandingVariant: 'a',
  mobileSceneDetailVariant: 'radial',
  mobileEditorToolbar: 'minimal',
  mobileScenesSurface: 'landing',
  mobileExploreVariant: 'library',
  dismissedWarnings: {},
  seenTours: {},
  onboardingHints: true,
  displayName: '',
  avatarColor: randomPresenceColor(),
};

// Human labels for the experimental markup-engine picker in Settings.
// The "(default)" marker follows `defaultSettings.markupParser`. It said Legacy
// long after the default moved to Markdoc, so the settings screen was telling the
// author the opposite of the truth - a large part of why "what IS the default
// engine?" kept being re-asked.
export const editPreviewPlacementLabels: Record<EditPreviewPlacement, string> = {
  'mode-bar': 'Mode bar (current)',
  'surface-header': 'Beside the surface heading',
  'heading-control': 'The heading itself',
  'keyboard-only': 'Keyboard only (P)',
};

export const sceneTabOverflowLabels: Record<SceneTabOverflowMode, string> = {
  'scroll-menu': 'Scroll + menu',
  wrap: 'Wrap rows',
  shrink: 'Shrink tabs',
};

export const markupParserLabels: Record<MarkupParserId, string> = {
  legacy: 'Legacy',
  markdoc: 'Markdoc (default)',
  remark: 'remark',
};

// Human labels for the layout variant pickers in Settings.
export const mobileLayoutLabels: Record<MobileLayout, string> = {
  tabs: 'Bottom tabs + More sheet',
  expanded: 'Expanded bottom bar',
  dock: 'Floating dock (Excalidraw-style)',
};
export const desktopLayoutLabels: Record<DesktopLayout, string> = {
  'preview-tab': 'Preview tab (default)',
  'center-stage': 'Center stage (Edit or Preview)',
  panes: 'Docked 3-pane',
  split: 'Split rail (pinned preview)',
};
export const mobileModeLabels: Record<MobileMode, string> = {
  lite: 'Lightweight reader',
  full: 'Full authoring',
};
export const mobileLandingVariantLabels: Record<MobileLandingVariant, string> = {
  a: 'Notebook',
  b: 'Cards',
  c: 'Outline',
};
export const mobileSceneDetailVariantLabels: Record<MobileSceneDetailVariant, string> = {
  radial: 'Radial focus',
  thread: 'Flowing thread',
  checklist: 'Path list',
};
export const mobileEditorToolbarLabels: Record<MobileEditorToolbar, string> = {
  minimal: 'Minimal (icons)',
  labeled: 'Labeled (icon + text)',
};
export const mobileScenesSurfaceLabels: Record<MobileScenesSurface, string> = {
  landing: 'Landing (beginning-page)',
  explore: 'Explore (at-scale browsing)',
};
export const mobileExploreVariantLabels: Record<MobileExploreVariant, string> = {
  library: 'Library (search-first list)',
  grouped: 'Grouped (by flow-depth)',
  timeline: 'Timeline (path-ordered)',
};
export const gridVariantLabels: Record<GridVariant, string> = {
  dots: 'Dots',
  lines: 'Lines',
  cross: 'Crosses',
};

export function normalizeAutoLoadRemoteVideos(value: unknown): boolean | null {
  return value === true || value === false ? value : null;
}

export function normalizeConnectionMode(_value: unknown): ConnectionMode {
  return 'click-to-connect';
}

/**
 * Resolve the persisted flow direction, applying its one-time migration.
 *
 * The store writes the WHOLE settings object on init, so every existing session
 * already has `layoutDirection: 'TB'` on disk and a changed default alone would
 * move nobody — including the author who asked for this. When the stored policy
 * version is behind, the stored direction is discarded once and the new default
 * adopted; after that the author's own pick sticks, because choosing writes the
 * current version alongside it.
 *
 * Deliberately its OWN marker rather than reusing `layoutPolicyVersion`, which
 * also governs the engine: bumping that would silently move anyone who chose
 * Dagre back to ELK, which is not what this decision was about.
 */
export function normalizeLayoutDirection(value: unknown, policyVersion: unknown): LayoutDirection {
  if (policyVersion === LAYOUT_DIRECTION_POLICY_VERSION && (value === 'TB' || value === 'LR')) {
    return value;
  }
  return defaultSettings.layoutDirection;
}

export function normalizeLayoutEngine(value: unknown, policyVersion: unknown): LayoutEngine {
  if (
    policyVersion === defaultSettings.layoutPolicyVersion &&
    (value === 'dagre' || value === 'elk')
  ) {
    return value;
  }
  return defaultSettings.layoutEngine;
}

export function normalizeChipOverflowMode(value: unknown): ChipOverflowMode {
  return value === 'wrap' || value === 'truncate' ? value : defaultSettings.chipOverflowMode;
}

// Needed even though the key is new: `{...defaultSettings, ...parsed}` lets a
// malformed stored string override the typed default, so an old blob carrying
// junk here would win over 'scroll-menu'.
export function normalizeSceneTabOverflowMode(value: unknown): SceneTabOverflowMode {
  return SCENE_TAB_OVERFLOW_MODES.includes(value as SceneTabOverflowMode)
    ? (value as SceneTabOverflowMode)
    : defaultSettings.sceneTabOverflowMode;
}

export function normalizeEditPreviewPlacement(value: unknown): EditPreviewPlacement {
  return EDIT_PREVIEW_PLACEMENTS.includes(value as EditPreviewPlacement)
    ? (value as EditPreviewPlacement)
    : defaultSettings.editPreviewPlacement;
}

/**
 * Resolve the persisted desktop layout, applying the one-time workspace-policy
 * migration.
 *
 * Every existing session already has a `desktopLayout` written to localStorage
 * (the store persists the whole settings object on init), so changing the
 * default alone would move nobody onto the decided topology. When the stored
 * policy version is behind the current one we therefore DISCARD the stored
 * layout once and adopt the new default — the same mechanism `layoutEngine`
 * uses via `layoutPolicyVersion`. After that the author's own choice sticks,
 * because their next pick writes the current version alongside it.
 *
 * Unrecognised or malformed values always fall back to the default.
 */
/**
 * Resolve the persisted live-preview flag, applying its one-time graduation.
 *
 * Live preview shipped as a Lab flag that was default OFF, so any session from
 * that era has `false` on disk — and a stored value always beats a changed
 * default. When the stored policy version is behind, adopt the current default
 * once; after that the author's own toggle sticks, including turning it off.
 */
export function normalizeLivePreview(value: unknown, policyVersion?: unknown): boolean {
  if (policyVersion !== LIVE_PREVIEW_POLICY_VERSION) return defaultSettings.livePreview;
  return typeof value === 'boolean' ? value : defaultSettings.livePreview;
}

export function normalizeDesktopLayout(value: unknown, policyVersion?: unknown): DesktopLayout {
  if (policyVersion !== WORKSPACE_POLICY_VERSION) return DEFAULT_DESKTOP_LAYOUT;
  return isDesktopLayout(value) ? value : DEFAULT_DESKTOP_LAYOUT;
}

function loadSettings(): UserSettings {
  if (typeof window === 'undefined') return defaultSettings;

  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<UserSettings>;
      const layoutEngine = normalizeLayoutEngine(parsed.layoutEngine, parsed.layoutPolicyVersion);
      return {
        ...defaultSettings,
        ...parsed,
        connectionMode: normalizeConnectionMode(parsed.connectionMode),
        layoutEngine,
        layoutPolicyVersion: defaultSettings.layoutPolicyVersion,
        layoutDirection: normalizeLayoutDirection(
          parsed.layoutDirection,
          parsed.layoutDirectionPolicyVersion
        ),
        layoutDirectionPolicyVersion: LAYOUT_DIRECTION_POLICY_VERSION,
        chipOverflowMode: normalizeChipOverflowMode(parsed.chipOverflowMode),
        sceneTabOverflowMode: normalizeSceneTabOverflowMode(parsed.sceneTabOverflowMode),
        chipClickGesture: normalizeChipClickGesture(parsed.chipClickGesture),
        focusMode: normalizeFocusMode(parsed.focusMode),
        editPreviewPlacement: normalizeEditPreviewPlacement(parsed.editPreviewPlacement),
        desktopLayout: normalizeDesktopLayout(parsed.desktopLayout, parsed.workspacePolicyVersion),
        workspacePolicyVersion: defaultSettings.workspacePolicyVersion,
        livePreview: normalizeLivePreview(parsed.livePreview, parsed.livePreviewPolicyVersion),
        livePreviewPolicyVersion: LIVE_PREVIEW_POLICY_VERSION,
        autoLoadRemoteVideos: normalizeAutoLoadRemoteVideos(parsed.autoLoadRemoteVideos),
        presentationDefaults: normalizeUserPresentationDefaults(parsed.presentationDefaults),
        participantComfort: normalizeParticipantComfort(parsed.participantComfort),
        viewCascade:
          parsed.viewCascade === undefined
            ? migrateComfortToViewCascade(parsed.participantComfort)
            : normalizeViewCascade(parsed.viewCascade),
      };
    }
  } catch (e) {
    console.warn('Failed to load settings:', e);
  }
  return defaultSettings;
}

function saveSettings(settings: UserSettings): void {
  if (typeof window === 'undefined') return;

  safeSetItem(STORAGE_KEY, JSON.stringify(settings));
}

// Create the store
const settings = writable<UserSettings>(loadSettings());

// Auto-save on changes
settings.subscribe((value) => {
  saveSettings(value);
});

// Export the store
export { settings };

// Helper functions
export function updateSetting<K extends keyof UserSettings>(key: K, value: UserSettings[K]): void {
  settings.update((s) => ({ ...s, [key]: value }));
}

export function getSetting<K extends keyof UserSettings>(key: K): UserSettings[K] {
  return get(settings)[key];
}

export function resetSettings(): void {
  settings.set(defaultSettings);
}

// Dismissed warnings helpers
export function isWarningDismissed(warning: keyof DismissedWarnings): boolean {
  return get(settings).dismissedWarnings[warning] === true;
}

export function dismissWarning(warning: keyof DismissedWarnings): void {
  settings.update((s) => ({
    ...s,
    dismissedWarnings: { ...s.dismissedWarnings, [warning]: true },
  }));
}

export function resetDismissedWarnings(): void {
  settings.update((s) => ({ ...s, dismissedWarnings: {} }));
}

// Onboarding-tour seen-state helpers (dd-2026-07-11 §6) — per-tour, per-version.
export function hasSeenTour(tourId: string, version: number): boolean {
  const seen = get(settings).seenTours[tourId];
  return seen !== undefined && seen >= version;
}

export function markTourSeen(tourId: string, version: number): void {
  settings.update((s) => ({
    ...s,
    seenTours: { ...s.seenTours, [tourId]: Math.max(s.seenTours[tourId] ?? 0, version) },
  }));
}

export function resetSeenTours(): void {
  settings.update((s) => ({ ...s, seenTours: {} }));
}
