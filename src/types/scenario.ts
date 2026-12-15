/**
 * Cynario Scenario Data Model
 * Version: 2.1
 *
 * Key changes from v1:
 * - Nodes use flexible `outputs` array instead of type-specific `choices`
 * - `type` is now a template hint for visuals, not behavioral constraint
 * - `startNodeId` on Scenario defines entry point (not node type)
 * - Added `contentType` for Advanced mode support
 * - Added output types for non-button navigation (links, areas)
 */

import type { AssetRef } from '@/lib/assets/assetRef';
import type { LogicNode, Action } from '@/lib/logic/types';
import type { ScenarioTheme } from '@/lib/theme/scenarioTheme';
import type { CurrentSchemaVersion } from './schemaVersion';

export interface Scenario {
  id: string;
  version: string;
  meta: ScenarioMeta;
  nodes: ScenarioNode[];
  edges: ScenarioEdge[];
  startNodeId?: string; // Entry point - if not set, first node with type='start' or first node
  settings?: ScenarioSettings;
  facilitation?: ScenarioFacilitationV1;

  // --- Logic/gamification (all optional + additive; old scenarios still valid) ---
  variables?: ScenarioVariable[]; // declared scenario state
  computed?: ComputedValue[]; // read-only expression-backed values
  /**
   * @deprecated Frozen for authoring. A boolean `ComputedValue` (in `computed[]`)
   * supersedes NamedCondition as the way to author a reusable condition. Existing
   * segments still evaluate at runtime. Treat this field as read/migrate-only;
   * do not add new authoring UI for it. No behavior change: kept for back-compat.
   */
  segments?: NamedCondition[]; // named reusable conditions (LaunchDarkly-style)
  outcomeRules?: OutcomeRule[]; // ranked, first-match → ending/score/feedback
  statuses?: EndingStatus[]; // reusable ending labels assigned by OutcomeData.statusId
}

// ============================================
// Logic / gamification types (Phase 1 — data only, no UI yet)
// ============================================

export type VarType = 'number' | 'boolean' | 'string' | 'enum' | 'list';
// 'computed' dropped — it duplicated the separate `computed[]` array and was
// never assigned or read. 'node-local' is reserved for a future scene-scope var.
export type VarScope = 'scenario' | 'node-local';

export interface ScenarioVariable {
  id: string;
  label: string;
  type: VarType;
  initial?: LogicNode; // default value
  scope?: VarScope; // defaults to 'scenario'
  description?: string;
  enumValues?: string[]; // for type='enum'
}

export interface ComputedValue {
  id: string;
  label: string;
  type: VarType;
  expr: LogicNode; // recomputed on read; never stored/edited directly
}

/**
 * @deprecated Authoring frozen and superseded by a boolean `ComputedValue`. Runtime
 * still evaluates existing `segments`; read/migrate-only, no new authoring UI.
 */
export interface NamedCondition {
  id: string;
  label: string;
  ast: LogicNode;
}

export interface OutcomeRule {
  id: string;
  when?: LogicNode; // omitted = always (the else/fallback)
  ending: string; // outcome key/label
  scoreBand?: string;
  feedback?: string;
}

/**
 * One WHEN/IF/DO rule in a COMPOSE stack. `if` omitted = always (a plain
 * WHEN-only rule); `do` is the flat action list. `branches` is the Phase-2
 * capped group (first-match; last branch without `if` = "otherwise") and is
 * mutually exclusive with `do`. The Phase-1 runtime folds `do` only.
 */
export interface LogicRule {
  id: string;
  if?: LogicNode; // omitted = always
  do?: Action[]; // flat DO — mutually exclusive with `branches`
  branches?: LogicBranch[]; // Phase 2: factored group (not folded by the Phase-1 runtime)
}

/** A leaf branch inside a Phase-2 `LogicRule.branches` group, with no branches of its own (the cap). */
export interface LogicBranch {
  id: string;
  if?: LogicNode; // inner guard; omitted = the group's "otherwise"
  do: Action[];
}

/**
 * Per-node lifecycle logic. Uniform WHEN/IF/DO grammar: each lifecycle rule is
 * WHEN (arrive/leave), IF (optional guard), DO (actions). COMPOSE lets a
 * trigger carry an ORDERED LIST of independent rules. Every rule whose IF
 * passes runs, in order. The `enter`/`exit` lists supersede the legacy single
 * `enterIf+onEnter` / `exitIf+onExit` rule for authoring; the legacy fields are
 * coerced on read (see `getEnterRules`/`getExitRules`) so old scenarios and
 * exported files stay valid and unconditional. The guards are additive.
 */
export interface NodeLogic {
  /** COMPOSE: ordered WHEN-arrive rules. Supersedes legacy `enterIf`+`onEnter`. */
  enter?: LogicRule[];
  /** COMPOSE: ordered WHEN-leave rules. Supersedes legacy `exitIf`+`onExit`. */
  exit?: LogicRule[];
  /**
   * Legacy single arrive rule: WHEN you arrive IF `enterIf` DO `onEnter`.
   * Read-only fail-closed guard: absent = unconditional; malformed or false =
   * the `onEnter` actions are skipped (the visit is still recorded). Superseded
   * by `enter` for authoring; coerced into `enter[0]` on read (`getEnterRules`).
   */
  enterIf?: LogicNode;
  /** Legacy arrive actions, coerced into `enter[0].do` on read. */
  onEnter?: Action[];
  /**
   * Legacy single leave rule: WHEN you leave IF `exitIf` DO `onExit`. Same
   * fail-closed semantics as `enterIf`; routing is never blocked by it (only the
   * actions are skipped). Superseded by `exit`; coerced into `exit[0]` on read.
   */
  exitIf?: LogicNode;
  /** Legacy leave actions, coerced into `exit[0].do` on read. */
  onExit?: Action[];
  /** conditional-text bindings (ties to templating; shape TBD) */
  display?: Record<string, LogicNode>;
}

/** Per-edge/choice logic. */
export interface EdgeLogic {
  visibility?: {
    condition: LogicNode;
    gate: 'show' | 'disable' | 'require';
    reason?: string; // shown when gate='disable'
  };
  /**
   * COMPOSE: ordered effect rules run when this edge is chosen. Supersedes the
   * legacy single `onChoice` action list (coerced into `rules[0]` on read; see
   * `getEdgeRules`). Decoupled from the routing `guard`. A rule's `if` gates
   * only its effects, never where the edge routes.
   */
  rules?: LogicRule[];
  /** Legacy single choice-effect list, coerced into `rules[0].do` on read (`getEdgeRules`). */
  onChoice?: Action[];
  once?: boolean; // ink-style once-only choice (safe-loop primitive)
  /**
   * Routing guard (a boolean Formula) evaluated on the SOURCE node's exit.
   * Outgoing edges are tried in author order, first-passing-guard wins; an
   * edge with no guard is the default/fallback. Powers eventless auto-routing
   * and scored mid-graph branches (see runtime `selectAutoEdge`).
   */
  guard?: LogicNode;
}

export interface ScenarioMeta {
  title: string;
  description?: string;
  author?: string;
  /**
   * Optional author-set version of this Scenario's content, for example "1.2" or "Spring 2027".
   * Plain text, one line, at most 40 characters. Run reports and run exports show it. Named
   * `contentVersion` because the top-level `Scenario.version` is the file format version.
   */
  contentVersion?: string;
  created: string;
  modified: string;
  tags?: string[];
  /** Optional portable cover image. Coordinates are normalized to the 0..1 image plane. */
  cover?: ScenarioCover;
}

export interface ScenarioCover {
  /** Canonical content-addressed reference; cover rendering never accepts remote or data URLs. */
  image: AssetRef;
  /** Optional crop focus, normalized from top-left (0,0) to bottom-right (1,1). */
  focalPoint?: CoverFocalPoint;
}

export interface CoverFocalPoint {
  /** @minimum 0 @maximum 1 */
  x: number;
  /** @minimum 0 @maximum 1 */
  y: number;
}

export type FacilitationRuntimeSharingDefault = 'none' | 'participant-visible' | 'full';

export const PERSPECTIVE_CONTEXT_MAX_LENGTH = 16 * 1024;
export const PRESENTER_NOTES_MAX_LENGTH = 64 * 1024;
export const AI_GUIDANCE_MAX_LENGTH = 32 * 1024;
export const FACILITATION_SUPPORT_DOCUMENT_MAX_COUNT = 32;
export const FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH = 200;
export const FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH = 1024 * 1024;
export const DEFAULT_FACILITATION_RUNTIME_SHARING: FacilitationRuntimeSharingDefault =
  'participant-visible';

/** Match JSON Schema maxLength semantics by counting Unicode code points. */
export function unicodeCodePointLength(value: string): number {
  // Most document text uses one UTF-16 unit per code point. Skip the loop
  // on that common path, even for a draft near the full document budget.
  const firstPair = value.search(/[\uD800-\uDBFF][\uDC00-\uDFFF]/);
  if (firstPair === -1) return value.length;
  let length = value.length - 1;
  for (let i = firstPair + 2; i < value.length - 1; i += 1) {
    const high = value.charCodeAt(i);
    if (high < 0xd800 || high > 0xdbff) continue;
    const low = value.charCodeAt(i + 1);
    if (low >= 0xdc00 && low <= 0xdfff) {
      length -= 1;
      i += 1;
    }
  }
  return length;
}

export function truncateToUnicodeCodePoints(value: string, maxLength: number): string {
  if (unicodeCodePointLength(value) <= maxLength) return value;
  return Array.from(value).slice(0, maxLength).join('');
}

const CANONICAL_UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isCanonicalUuidV4(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UUID_V4_PATTERN.test(value);
}

export function isFacilitationRuntimeSharingDefault(
  value: unknown
): value is FacilitationRuntimeSharingDefault {
  return value === 'none' || value === 'participant-visible' || value === 'full';
}

export interface FacilitationSupportDocument {
  /** @pattern ^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$ */
  id: string;
  /** @minLength 1 @maxLength 200 @pattern ^(?=[\s\S]*\S)[\s\S]+$ */
  title: string;
  /** One body can use the entire shared budget. @maxLength 1048576 */
  content: string;
}

export interface ScenarioFacilitationV1 {
  v: 1;
  /** @maxItems 32 */
  supportDocuments?: FacilitationSupportDocument[];
  runtimeSharingDefault?: FacilitationRuntimeSharingDefault;
}

export function facilitationSupportDocumentProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const document = value as Record<string, unknown>;
  const allowedKeys = new Set(['id', 'title', 'content']);
  for (const key of Object.keys(document)) {
    if (!allowedKeys.has(key)) return `has unknown key "${key}"`;
  }
  if (!isCanonicalUuidV4(document.id)) return 'id must be a canonical UUIDv4';
  if (
    typeof document.title !== 'string' ||
    document.title.trim().length === 0 ||
    unicodeCodePointLength(document.title) > FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH
  ) {
    return `title must be nonblank and at most ${FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH} characters`;
  }
  if (typeof document.content !== 'string') return 'content must be a string';
  return null;
}

export function facilitationSupportDocumentPatchProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'must be an object';
  const patch = value as Record<string, unknown>;
  const keys = Object.keys(patch);
  if (keys.length === 0) return 'must change at least one field';
  for (const key of keys) {
    if (key !== 'title' && key !== 'content') return `has unknown key "${key}"`;
  }
  if (
    'title' in patch &&
    (typeof patch.title !== 'string' ||
      patch.title.trim().length === 0 ||
      unicodeCodePointLength(patch.title) > FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH)
  ) {
    return `title must be nonblank and at most ${FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH} characters`;
  }
  if ('content' in patch && typeof patch.content !== 'string') return 'content must be a string';
  return null;
}

export function facilitationSupportDocumentAggregateLength(
  documents: readonly FacilitationSupportDocument[] | null | undefined
): number {
  return (
    documents?.reduce((total, document) => total + unicodeCodePointLength(document.content), 0) ?? 0
  );
}

export function resolveFacilitationRuntimeSharingDefault(
  facilitation: ScenarioFacilitationV1 | null | undefined
): FacilitationRuntimeSharingDefault {
  return facilitation?.runtimeSharingDefault ?? DEFAULT_FACILITATION_RUNTIME_SHARING;
}

export interface ScenarioNode {
  id: string;
  type: NodeType; // Template hint for visuals, not behavioral
  position: Position;
  data: NodeData;
  style?: NodeStyle;
}

/**
 * Node types are now template presets, not behavioral constraints.
 * - 'node': Generic node (default), with visuals auto-inferred from structure
 * - 'start': Purple styling, typically first node
 * - 'decision': Blue styling, multiple outputs
 * - 'outcome': Green/red styling, typically terminal (0 outputs)
 * - 'info': Gray styling, typically single output
 * - 'custom': User-defined styling
 */
export type NodeType = 'node' | 'start' | 'decision' | 'outcome' | 'info' | 'custom';

export interface Position {
  x: number;
  y: number;
}

export interface ImageAccessibilityDescribed {
  kind: 'described';
  /** @minLength 1 @maxLength 1000 @pattern ^\S(?:[\s\S]*\S)?$ */
  description: string;
}

export interface ImageAccessibilityDecorative {
  kind: 'decorative';
}

export interface ImageSceneConfig {
  v: 1;
  src: AssetRef;
  accessibility: ImageAccessibilityDescribed | ImageAccessibilityDecorative;
}

/** Decision Mode presentation vocabulary, version 1. Absent fields inherit. */
export type DecisionPresentationWidth = 'narrow' | 'comfortable' | 'wide';
export type DecisionPresentationDensity = 'compact' | 'relaxed';
export type DecisionPresentationPlacement = 'docked' | 'after-content';

export interface DecisionPresentationV1 {
  v: 1;
  width?: DecisionPresentationWidth;
  density?: DecisionPresentationDensity;
  placement?: DecisionPresentationPlacement;
}

/**
 * Cross-Mode PROSE vocabulary, version 1. Applies to every Mode's reading
 * track, so one vocabulary covers Decision, Slides, Quiz, Video and Image
 * instead of four near-identical Mode-scoped ones.
 *
 * `textSize` scales the reading track's own type only. It is deliberately NOT
 * page zoom: no `zoom`, no `transform: scale`, and no root font-size reset, so the
 * learner's browser zoom and OS accessibility sizing continue to compose on top
 * of it, and nothing here claims to control an LMS-owned outer frame.
 */
export type ReadingPresentationWidth = 'narrow' | 'comfortable' | 'wide' | 'full';
export type ReadingPresentationTextSize = 'compact' | 'default' | 'large' | 'x-large';
export type ReadingPresentationSpacing = 'tight' | 'default' | 'loose';

export interface ReadingPresentationV1 {
  v: 1;
  width?: ReadingPresentationWidth;
  textSize?: ReadingPresentationTextSize;
  spacing?: ReadingPresentationSpacing;
}

/**
 * Cross-Mode MEDIA vocabulary, version 1. Applies to the Video and Image
 * stages. `fit` defaults to `contain`, so media is never cropped unless the
 * author asks for it. `height` is a share of the MEASURED available space, not
 * a viewport unit, so a SCORM iframe of any size fits correctly.
 */
export type MediaPresentationFit = 'contain' | 'cover';
export type MediaPresentationAspect = 'auto' | '16:9' | '4:3' | '1:1';
export type MediaPresentationHeight = 'short' | 'default' | 'tall' | 'fill';

export interface MediaPresentationV1 {
  v: 1;
  fit?: MediaPresentationFit;
  aspect?: MediaPresentationAspect;
  height?: MediaPresentationHeight;
}

/**
 * Authored presentation data, keyed by presentation ASPECT. The container began
 * as "one key per Mode" (Decision only) and widens here to carry cross-Mode
 * aspect keys alongside it: `decision` stays Mode-scoped, while `reading` and
 * `media` apply to every Mode.
 *
 * Precedence where both could describe the same rendered property (track
 * width): in Decision Mode the existing `decision` key WINS, so no scenario
 * authored before `reading` existed is restyled by it. Absent keys mean today's
 * behaviour everywhere.
 */
export interface ScenarioPresentationByMode {
  decision?: DecisionPresentationV1;
  reading?: ReadingPresentationV1;
  media?: MediaPresentationV1;
}

/**
 * Optional whole-video playback requirement on a Video Scene.
 *
 * Deliberately empty beyond its version. There is no `minCoverage`, no
 * configurable partial percentage, no `onUnavailable`, and no authored
 * tolerance: whole-window satisfaction and the fixed endpoint sampling
 * tolerance are product behaviour, defined once in
 * `src/lib/video/watchCoverage.ts`. Adding a knob here would be adding an
 * authored way to weaken a completion gate.
 */
export interface VideoWatchRequirementV1 {
  v: 1;
}

/** Per-Scene backward-exit policy. Absent/`'inherit'` defers to the Scenario. */
export type BackPolicy = 'inherit' | 'allow' | 'deny';

export interface NodeData {
  title: string;
  content: string;
  /** Presenter-only framing for how this Scene should be understood. @maxLength 16384 */
  perspectiveContext?: string;
  /** Presenter-only notes for facilitating this Scene. @maxLength 65536 */
  presenterNotes?: string;
  /** Presenter-only guidance for future facilitation assistance. @maxLength 32768 */
  aiGuidance?: string;
  contentType?: ContentType; // Defaults to 'markdown'
  /** Airy-editor authoring Mode (Decision/Slides/Quiz/Video/Image/Custom). Persisted so
   *  it survives leaving + returning to the Scene; falls back to inference if unset.
   *  (Legacy 'basic' is coerced to 'decision' on load. See storage migration.) */
  sceneMode?: 'decision' | 'slides' | 'quiz' | 'video' | 'image' | 'custom';

  /** Per-Mode Scene presentation overrides. Absent fields inherit. */
  presentation?: ScenarioPresentationByMode;

  /** Passive still-image Scene config. Additive, local-only, and versioned. */
  image?: ImageSceneConfig;

  /** Interactive-video scene config (Video Mode, v1: URL-only — additive +
   *  optional, so exports stay portable and old players ignore it). Hotspots are
   *  NOT here — they are `area` outputs with `presentations.video` (see
   *  src/lib/video/videoScene.ts). Validated fail-closed at read.
   *  `startAt` (seconds, ≥0) seeks the video there on first ready — a later Scene
   *  can resume mid-video; provider-agnostic (YT seekTo / HTML5 currentTime),
   *  plain JSON so exports stay portable. */
  /**
   * `startAt`/`endAt` are a NON-DESTRUCTIVE trim window on the source. The file
   * is never cut. Both are absolute seconds in the file's own timeline, so the
   * provider's scrubber and Cynario's track stay aligned. `endAt` is additive and
   * optional: a Scene without one plays to the end of the file exactly as before.
   * `requireWatch` is an OPTIONAL completion gate: while it is present and the
   * authored trim window has not actually been played, every forward path and
   * automatic completion for this Scene is refused. Absent ⇒ exactly the
   * pre-gate behaviour. It carries no threshold, no tolerance and no fail-open
   * switch. The endpoint tolerance is a product constant in
   * `src/lib/video/watchCoverage.ts`, so there is no authored shortcut for a
   * learner or an importer to set.
   * @minimum 0
   */
  video?: {
    src: string;
    poster?: string;
    startAt?: number;
    endAt?: number;
    requireWatch?: VideoWatchRequirementV1;
  };

  /**
   * Governs backward exit FROM this Scene. `'inherit'` (or absent) falls through
   * to `settings.allowBackNavigation`, which itself defaults to allowed so every
   * scenario authored before this field existed behaves exactly as before.
   */
  backPolicy?: BackPolicy;

  // Unified outputs array (replaces choices)
  // Empty array or undefined = terminal node
  outputs?: Output[];

  // Legacy: choices field (for backward compatibility)
  // @deprecated Use outputs instead
  choices?: Choice[];

  // Outcome metadata (for terminal nodes)
  outcome?: OutcomeData;

  // Manual visual preset override — when set, beats structure inference
  visualPreset?: VisualPreset;

  // Per-node lifecycle logic (Phase 1; optional)
  logic?: NodeLogic;
}

/**
 * Content types for different rendering modes
 * - 'markdown': Standard markdown (default)
 * - 'mdx': @deprecated Never rendered or written. Retained in the union only so
 *   old data type-checks; coerced → 'markdown' on load (storage.coerceSceneModes).
 *   Do not produce it.
 * - 'html': Raw HTML (Advanced mode, use with caution)
 */
export type ContentType = 'markdown' | 'mdx' | 'html' | 'slides';

/**
 * Unified output model - replaces choices
 * Supports buttons, inline links, image map areas, and custom handlers
 */
export interface SpatialPointV1 {
  /** @minimum 0 @maximum 1 */
  x: number;
  /** @minimum 0 @maximum 1 */
  y: number;
}

export interface SpatialRectGeometryV1 {
  kind: 'rect';
  /** @minimum 0 @maximum 1 */
  x: number;
  /** @minimum 0 @maximum 1 */
  y: number;
  /** @exclusiveMinimum 0 @maximum 1 */
  width: number;
  /** @exclusiveMinimum 0 @maximum 1 */
  height: number;
}

export interface SpatialPolygonGeometryV1 {
  kind: 'polygon';
  /** @minItems 3 @maxItems 64 */
  points: SpatialPointV1[];
}

/** Canonical normalized geometry shared by Image and Video presentations in Scenario 3.0. */
export type SpatialGeometryV1 = SpatialRectGeometryV1 | SpatialPolygonGeometryV1;

/** Legacy Scenario 2.1 Image presentation. Read/migrate only; current writers emit ImageRegionV2. */
export interface ImageRegionV1 {
  v: 1;
  geometry: {
    kind: 'rect';
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface ImageRegionV2 {
  v: 2;
  geometry: SpatialGeometryV1;
}

export interface VideoRegionV1 {
  v: 1;
  geometry: SpatialGeometryV1;
  /** Live from `start` seconds. @minimum 0 */
  start: number;
  /** Live until `end`; null means the rest of the video. */
  end: number | null;
  pause?: boolean;
  /** Palette index; validated against the runtime palette. @minimum 0 */
  color?: number;
  reveal?: 'always' | 'hover' | 'hidden';
  showLabel?: boolean;
}

export interface OutputPresentations {
  image?: ImageRegionV2;
  video?: VideoRegionV1;
}

export interface Output {
  id: string;
  type?: OutputType; // Defaults to 'button'
  label?: string; // Button text, link text, or area tooltip
  order?: number; // Display order (default: array index)
  /** Mode-keyed presentation data. Inactive presentations remain persisted but inert. */
  presentations?: OutputPresentations;

  // For type='area' (legacy/general image maps; Image Mode does not read or write this field)
  area?: {
    shape: 'rect' | 'circle' | 'poly';
    coords: number[];
  };

  // For type='link' (inline links in content)
  selector?: string; // CSS selector or marker in content

  // For type='text' | 'number' | 'enum' | 'boolean' (player-input elements) —
  // the field config. The submit captures the entered value into `input.var`
  // (recorded once).
  input?: InputConfig;

  // Where this connection point came from, + the content location it maps to
  // (powers the two-way door: click point on canvas → jump into content here)
  source?: OutputSource;

  // Metadata for extensions
  metadata?: Record<string, unknown>;
}

/**
 * Config for a player-input Output (`type:'text' | 'number' | 'enum' |
 * 'boolean'`). On submit, the entered value is validated/coerced at the sink,
 * then `capture`d into the named variable. Invalid input (e.g. a non-number in
 * a number field, or an enum value outside `options`) BLOCKS the submit with a
 * message. Fail closed, never coerce-and-continue.
 */
export interface InputConfig {
  /** Declared variable the captured value is written into. */
  var: string;
  /** Pre-filled prompt / field label. */
  placeholder?: string;
  /** Inclusive bounds for `type='number'` (validation, fail-closed). */
  min?: number;
  max?: number;
  /** Allowed values for `type='enum'` / `type='multi'`; capture is fail-closed to this set. */
  options?: string[];
  /** Inclusive count bounds for `type='multi'` (how many options may be picked). */
  minSelected?: number;
  maxSelected?: number;
  /** Default checked state for `type='boolean'` (defaults to false/unchecked). */
  default?: boolean;
  /** When true, the submit is blocked until the player provides a value. */
  required?: boolean;
}

export interface OutputSource {
  kind: 'manual' | 'wikilink' | 'hotspot' | 'toolbar';
  contentRef?: {
    blockId?: string;
    charStart?: number;
    charEnd?: number;
    time?: number; // for video hotspots: active timestamp (seconds)
  };
}

/**
 * Output presentation kinds.
 * - 'button' | 'link' | 'area' | 'custom': activate-to-route affordances.
 * - 'text' | 'number' | 'enum' | 'boolean' | 'multi': player-input fields
 *   (capture into `input.var` on submit). enum = one-of `input.options`;
 *   multi = a fail-closed SUBSET of `input.options` captured into a `list` var;
 *   boolean = checkbox.
 * - 'submit': the submit affordance for an input element (routes on exit).
 */
export type OutputType =
  | 'button'
  | 'link'
  | 'area'
  | 'custom'
  | 'text'
  | 'number'
  | 'enum'
  | 'boolean'
  // multi-select input — captures a fail-closed SUBSET of `input.options` into a `list` var.
  | 'multi'
  | 'submit';

/**
 * Visual styling for nodes
 * Templates provide defaults, but all can be overridden
 */
export interface NodeStyle {
  color?: string; // Accent color (hex)
  icon?: string; // Icon identifier
  backgroundColor?: string;
  borderColor?: string;
}

/**
 * @deprecated Use Output instead
 * Kept for backward compatibility with v1 scenarios
 */
export interface Choice {
  id: string;
  label: string;
}

export interface EndingStatus {
  /** @minLength 1 @maxLength 100 @pattern ^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$ */
  id: string;
  /** @minLength 1 @maxLength 80 */
  name: string;
  semanticType: 'success' | 'failure' | 'neutral';
  /** @pattern ^#[0-9A-Fa-f]{6}$ */
  colour?: string;
}

export interface OutcomeData {
  type: 'success' | 'failure' | 'neutral';
  /** Optional reusable Scenario.statuses reference; missing ids fall back to type. */
  /** @minLength 1 @maxLength 100 @pattern ^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$ */
  statusId?: string;
  score?: number;
  feedback?: string; // Additional feedback text
}

export interface ScenarioEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string; // Output ID this edge connects from
  data?: EdgeData;
}

export interface EdgeData {
  label?: string; // Displayed on edge (can mirror output label)
  condition?: string; // @deprecated legacy string; use `logic.visibility` (AST)
  style?: EdgeStyle;
  logic?: EdgeLogic; // Phase 1: visibility/onChoice/once (optional)
}

export interface EdgeStyle {
  color?: string;
  animated?: boolean;
  strokeWidth?: number;
}

/**
 * Per-scenario back/undo model for the playthrough log (the log is the source
 * of truth for state).
 * - 'linear' (default): going back TRUNCATES the log tail; state rewinds by
 *   rebuilding from the shortened log. Implemented now.
 * - 'tree': back-edges branch and the full history is retained. The log
 *   structure is designed to be tree-capable; the behavior is reserved (not yet
 *   implemented) so it can be added without reshaping the persisted log.
 */
export type UndoModel = 'linear' | 'tree';

export interface ScenarioSettings {
  allowReplay?: boolean;
  showProgress?: boolean;
  /**
   * Per-scenario theme spec (Slice 1 of the styled-content pipeline). Overrides
   * a constrained subset of the app's semantic tokens, scoped to the render
   * root. Was a bare `string` (a preset id, unused); widened to the structured,
   * versioned spec. Legacy strings coerce via `coerceScenarioTheme` on load.
   */
  theme?: ScenarioTheme;
  /** Per-Mode Scenario presentation defaults. Absent fields inherit. */
  presentation?: ScenarioPresentationByMode;
  /** Markup contract used to author scenario content. Absent means pre-field content. */
  markup?: ScenarioMarkup;
  tracking?: TrackingSettings;
  // Advanced mode settings
  mode?: 'basic' | 'advanced';
  allowBackNavigation?: boolean;
  /** Back/undo model for the playthrough log; defaults to 'linear'. */
  undoModel?: UndoModel;
}

export interface ScenarioMarkup {
  v: 1;
  engine: 'legacy' | 'markdoc' | 'remark';
}

export interface TrackingSettings {
  enabled: boolean;
  metrics: string[];
}

/** The exact Scenario shape emitted by current writers. Legacy receipts still use `Scenario`. */
export type CurrentScenario = Omit<Scenario, 'version'> & { version: CurrentSchemaVersion };

/** Export file format wrapper for the current normative Scenario contract. */
export interface CynarioFile {
  cynario: CurrentSchemaVersion;
  exported: string; // ISO date
  scenario: CurrentScenario;
}

/**
 * Player state for tracking progress through a scenario
 */
export interface PlayerState {
  scenarioId: string;
  currentNodeId: string;
  history: string[];
  startedAt: string;
  score?: number;
  decisions?: PlayerDecision[]; // Track choices made
}

export interface PlayerDecision {
  nodeId: string;
  outputId: string;
  timestamp: string;
  /**
   * Value recorded once at this decision (free-text/number input, RNG, timer).
   * Export mirror of the runtime `PlayStep.payload`; re-read on replay so the
   * recorded playthrough reproduces the identical path deterministically.
   */
  payload?: unknown;
}

// ============================================
// Utility types
// ============================================

/**
 * Get effective outputs from a node (handles legacy choices)
 */
export function getNodeOutputs(node: ScenarioNode): Output[] {
  // A DEFINED outputs array is authoritative — even when EMPTY. An `outputs: []`
  // means "the author deleted every choice" (a terminal node), NOT "fall back to
  // the legacy field". Falling back on empty resurrects deleted v1 `choices` as
  // zombie clickable buttons that route nowhere (P11). Only an ABSENT outputs
  // array (a never-migrated v1 node) reads legacy `choices`.
  if (node.data.outputs !== undefined) {
    return node.data.outputs;
  }

  // Legacy (outputs absent): convert choices to outputs
  if (node.data.choices && node.data.choices.length > 0) {
    return node.data.choices.map((choice, index) => ({
      id: choice.id,
      type: 'button' as OutputType,
      label: choice.label,
      order: index,
    }));
  }

  return [];
}

/**
 * Coerce a legacy single guarded rule (`<guard>` + `<actions>`) into the COMPOSE
 * one-element list. The synthetic id is DETERMINISTIC (never random) so a coerced
 * legacy scenario replays bit-for-bit and re-coerces stably. Returns `[]` when the
 * legacy rule is empty (no actions and no guard) — a guard gating nothing is a
 * no-op, exactly matching the pre-COMPOSE runtime.
 */
function coerceLegacyRule(
  id: string,
  guard: LogicNode | undefined,
  actions: Action[] | undefined
): LogicRule[] {
  if ((!actions || actions.length === 0) && guard === undefined) return [];
  return [{ id, if: guard, do: actions ?? [] }];
}

/**
 * Effective COMPOSE arrive-rule list. Mirrors `getNodeOutputs`: a DEFINED `enter`
 * array is authoritative even when EMPTY (the author cleared every rule). Only an
 * ABSENT `enter` coerces the legacy `enterIf`+`onEnter` single rule.
 */
export function getEnterRules(logic: NodeLogic | undefined): LogicRule[] {
  if (!logic) return [];
  if (logic.enter !== undefined) return logic.enter;
  return coerceLegacyRule('enter-legacy', logic.enterIf, logic.onEnter);
}

/** Effective COMPOSE leave-rule list (legacy `exitIf`+`onExit` coerced when `exit` is absent). */
export function getExitRules(logic: NodeLogic | undefined): LogicRule[] {
  if (!logic) return [];
  if (logic.exit !== undefined) return logic.exit;
  return coerceLegacyRule('exit-legacy', logic.exitIf, logic.onExit);
}

/** Effective COMPOSE edge-effect list (legacy `onChoice` coerced when `rules` is absent). */
export function getEdgeRules(logic: EdgeLogic | undefined): LogicRule[] {
  if (!logic) return [];
  if (logic.rules !== undefined) return logic.rules;
  return coerceLegacyRule('choice-legacy', undefined, logic.onChoice);
}

/**
 * The author's ONE mental object — "a choice" — is stored as TWO records glued
 * by `sourceHandle`: an Output on the node (what it looks like) + the
 * handle-bound edge (where it goes and its rules). `getChoice` is the canonical
 * join; every surface that needs "the edge/logic behind this choice" goes
 * through it, so what a missing or duplicate edge means is decided in exactly
 * one place: first handle-match wins (mirroring the runtime), a dangling
 * Output joins to no edge, and a falsy outputId joins to nothing at all
 * (handle-less edges are eventless routes, not choices).
 */
export interface ChoiceJoin {
  output?: Output;
  edge?: ScenarioEdge;
  /** Convenience — the joined edge's logic (`edge?.data?.logic`). */
  logic?: EdgeLogic;
}

export function getChoice(
  scenario: Scenario,
  nodeId: string,
  outputId: string | undefined
): ChoiceJoin {
  if (!outputId) return {};
  const node = scenario.nodes.find((n) => n.id === nodeId);
  const output = node ? getNodeOutputs(node).find((o) => o.id === outputId) : undefined;
  const edge = scenario.edges.find((e) => e.source === nodeId && e.sourceHandle === outputId);
  return { output, edge, logic: edge?.data?.logic };
}

/**
 * Check if a node is a terminal node (no outputs)
 */
export function isTerminalNode(node: ScenarioNode): boolean {
  return getNodeOutputs(node).length === 0;
}

/**
 * Get the start node for a scenario
 */
export function getStartNode(scenario: Scenario): ScenarioNode | undefined {
  // If startNodeId is set, use it
  if (scenario.startNodeId) {
    return scenario.nodes.find((n) => n.id === scenario.startNodeId);
  }

  // Legacy: find node with type 'start'
  const startNode = scenario.nodes.find((n) => n.type === 'start');
  if (startNode) return startNode;

  // Fallback: first node
  return scenario.nodes[0];
}

/**
 * Check if a node is the scenario's entry point
 */
export function isStartNode(node: ScenarioNode, scenario: Scenario): boolean {
  if (scenario.startNodeId) return node.id === scenario.startNodeId;
  return node.type === 'start' || scenario.nodes[0]?.id === node.id;
}

/**
 * Visual presets are color/icon themes a node can render with.
 * Auto-inferred from structure; explicit non-generic `type` overrides.
 */
export type VisualPreset =
  | 'start'
  | 'decision'
  | 'passthrough'
  | 'terminal'
  | 'success'
  | 'failure'
  | 'neutral'
  | 'generic';

/**
 * Infer a node's visual preset from its structure.
 *
 * Explicit legacy types (start/decision/outcome/info) are honored so old
 * scenarios look unchanged. Generic 'node' (and 'custom') types derive
 * their look from structure:
 * - Entry point → 'start'
 * - Terminal with outcome data → outcome type (success/failure/neutral)
 * - Terminal without outcome → 'terminal'
 * - 1 output → 'passthrough'
 * - 2+ outputs → 'decision'
 */
export function inferVisualPreset(node: ScenarioNode, scenario: Scenario): VisualPreset {
  // Manual override beats everything
  if (node.data.visualPreset) return node.data.visualPreset;

  // Entry status beats legacy types — a legacy 'start' node demoted by
  // startNodeId pointing elsewhere falls through to structure inference
  if (isStartNode(node, scenario)) return 'start';

  // Explicit legacy types (backward compat)
  if (node.type === 'decision') return 'decision';
  if (node.type === 'info') return 'passthrough';
  if (node.type === 'outcome') {
    return node.data.outcome?.type ?? 'neutral';
  }

  if (isTerminalNode(node)) {
    if (node.data.outcome) return node.data.outcome.type;
    return 'terminal';
  }

  const outputCount = getNodeOutputs(node).length;
  if (outputCount === 1) return 'passthrough';
  if (outputCount >= 2) return 'decision';

  return 'generic';
}
