/**
 * STATIC CONSTRUCT registry — the AUTHORING-layer (contributor-facing) surface.
 *
 * The sibling of the RENDER registry (src/lib/markup/constructs.ts). Where the
 * lib registry owns "how a construct's tag renders to safe HTML" (the security
 * surface), THIS registry owns "how a contributor inserts it" — the label, the
 * one-line blurb, the caret-marked snippet, and any attribute the toolbar varies.
 * Co-located with modes.ts because, like Modes, constructs are an authoring
 * concept the Scene editor surfaces.
 *
 * ── To add a static construct (the two-step contribution seam) ──────────────
 *   (1) RENDER  — add the tag → safe-HTML entry in src/lib/markup/constructs.ts
 *                 (escape every attr; emit only a <div>+class) and a `.<tag>`
 *                 stylesheet block in Markdown.svelte.
 *   (2) AUTHORING — add the metadata entry below, so the MarkupToolbar can insert
 *                 it. That is this file's whole job.
 *
 * Constructs are Markdoc block tags, so authoring them is gated to the `markdoc`
 * engine (the toolbar already hides the group unless `caps.callouts`).
 */
import { STATIC_CONSTRUCT_TAGS } from '@/lib/markup/constructs';
import { CALLOUT_TYPES, calloutSnippet } from './markupCapabilities';
import type { SceneModeId } from './modes';

/** An attribute the toolbar can offer as variants (e.g. callout `type`). */
export interface ConstructAttr {
  name: string;
  values: readonly string[];
}

/** Contributor-facing authoring metadata for one static construct. */
export interface AuthoringConstruct {
  /** Matches the render-registry tag (src/lib/markup/constructs.ts). */
  tag: string;
  /** Menu label (e.g. "Callout", "Card"). */
  label: string;
  /** One-line plain-language intent (progressive disclosure: never baked code). */
  blurb: string;
  /**
   * The SHOWS face — plain words for the Insert-block menu hint (`shows X`). These
   * static constructs are shows-only (no DOES face), so no `does` here.
   */
  shows: string;
  /**
   * Authoring-mode affinity (BLOCKS-1): which Modes headline this block in the
   * Insert menu's "For this mode" group. Undefined = a universal "Everywhere"
   * block (callout/card today). Custom (the floor) surfaces every block.
   */
  modes?: SceneModeId[];
  /**
   * The insert snippet with a `$|` caret stop (CodeMirrorEditor.insert). Takes an
   * optional attr value so a variant (callout `type`, card `tone`) picks its form;
   * omitting it yields the construct's default.
   */
  snippet: (value?: string) => string;
  /** Attributes the toolbar may present as variants. */
  attrs?: ConstructAttr[];
}

/** Card `tone` values (v1: neutral `plain` only — the render registry's default). */
export const CARD_TONES = ['plain'] as const;

/** Markdoc `card` snippet for a given tone (`$|` = caret stop). */
export function cardSnippet(tone = 'plain'): string {
  return `{% card tone="${tone}" %}\n$|\n{% /card %}`;
}

/** `callout` — generalizes the shipped CALLOUT_TYPES / calloutSnippet seam. */
const callout: AuthoringConstruct = {
  tag: 'callout',
  label: 'Callout',
  blurb: 'A tinted box that draws the eye: note, warning, success, or error.',
  shows: 'a tinted box',
  snippet: (type = 'note') => calloutSnippet(type),
  attrs: [{ name: 'type', values: CALLOUT_TYPES }],
};

/** `card` — a bordered surface that groups related content (v1: one `tone`). */
const card: AuthoringConstruct = {
  tag: 'card',
  label: 'Card',
  blurb: 'A bordered surface that groups related content.',
  shows: 'a bordered surface',
  snippet: (tone) => cardSnippet(tone),
  attrs: [{ name: 'tone', values: CARD_TONES }],
};

/** tag → authoring metadata. Mirrors the lib render registry's tag set. */
export const AUTHORING_CONSTRUCTS: Record<string, AuthoringConstruct> = { callout, card };

// ── Capture blocks (BLOCKS-1) — the DOES-face one-click inserts ──────────────
// A "capture block" is a markup block whose one-click mints a player-input Output
// AND places its `[label](input:id)` marker through the store transaction
// (addPlacedInput) — NOT a snippet insert. It has BOTH faces (shows a field /
// option cards; does captures into a variable), so it carries `shows` + `does`.
// These are DATA-DRIVEN beside AUTHORING_CONSTRUCTS so the per-Mode grouping is a
// registry lookup, not hardcoded in the toolbar.

/** How a capture block mints its input (maps to an `InputSeed` in the toolbar). */
export type CaptureBlockKind = 'multiple-choice' | 'capture-field';

/** Contributor-facing metadata for a one-click capture block. */
export interface CaptureBlock {
  id: CaptureBlockKind;
  /** Menu label. */
  label: string;
  /** The SHOWS face — plain words (`shows X`). */
  shows: string;
  /** The DOES face — plain words (`does Y`). */
  does: string;
  /**
   * Mode affinity — which Modes headline this block in "For this mode". Undefined
   * = a universal "Everywhere" block. Custom (the floor) surfaces every block.
   */
  modes?: SceneModeId[];
}

/**
 * The capture blocks. Multiple choice is the per-Mode headline for Quiz/Decision
 * (the owner's example); Capture field is a universal "Everywhere" one-click.
 */
export const CAPTURE_BLOCKS: CaptureBlock[] = [
  {
    id: 'multiple-choice',
    label: 'Multiple choice',
    shows: 'option cards',
    does: 'capture the answer',
    modes: ['quiz', 'decision'],
  },
  {
    id: 'capture-field',
    label: 'Capture field',
    shows: 'a fill-in field',
    does: 'capture what they type',
  },
];

// ── Placement blocks — mode-affine SNIPPET inserts (no output minted) ────────
// A "placement block" drops a placement MARKER at the caret (a plain snippet
// insert, like a construct — NOT a store transaction). Its whole job is to relocate
// something the Mode already renders structurally into the prose. First member:
// the Video stage marker `[Video](video:stage)`, which moves the interactive stage
// to a chosen spot in the narrative (absent = the stage leads). Data-driven beside
// CAPTURE_BLOCKS so the per-Mode grouping stays a registry lookup, not a hardcoded
// toolbar branch.

/** Contributor-facing metadata for a mode-affine placement (marker) insert. */
export interface PlacementBlock {
  id: string;
  /** Menu label (e.g. "Video stage"). */
  label: string;
  /** The SHOWS face — plain words (`shows X`). */
  shows: string;
  /** The DOES face — plain words (`does Y`). */
  does: string;
  /** Which Modes headline this block under "For this mode". Custom surfaces all. */
  modes: SceneModeId[];
  /** The exact snippet inserted at the caret (no `$|` — the marker is complete). */
  snippet: string;
}

/** The placement blocks. Video stage is the Video-mode headline placement. */
export const PLACEMENT_BLOCKS: PlacementBlock[] = [
  {
    id: 'video-stage',
    label: 'Video stage',
    shows: 'the video',
    does: 'regions route/capture',
    modes: ['video'],
    snippet: '[Video](video:stage)',
  },
];

/** The placement blocks that headline one Mode's "For this mode" group. */
export function placementBlocksForMode(mode: SceneModeId): PlacementBlock[] {
  return PLACEMENT_BLOCKS.filter((b) => mode === 'custom' || b.modes.includes(mode));
}

/**
 * Split the capture blocks for one authoring Mode into the two menu groups:
 *   • `forMode`    — mode-affine blocks (headlined under "For this mode"). Custom
 *                    is the floor: it surfaces EVERY mode-affine block.
 *   • `everywhere` — universal blocks (no affinity), shown under "Everywhere".
 * Slides (no affinity match) yields an empty `forMode` → the group is hidden.
 */
export function captureBlocksForMode(mode: SceneModeId): {
  forMode: CaptureBlock[];
  everywhere: CaptureBlock[];
} {
  const forMode = CAPTURE_BLOCKS.filter(
    (b) => b.modes && (mode === 'custom' || b.modes.includes(mode))
  );
  const everywhere = CAPTURE_BLOCKS.filter((b) => !b.modes);
  return { forMode, everywhere };
}

/**
 * Authoring constructs in the render registry's order — the toolbar iterates
 * this. Deriving from STATIC_CONSTRUCT_TAGS keeps the two registries in lockstep:
 * a render tag with no authoring entry surfaces here as a dev-time gap rather than
 * silently missing from the toolbar.
 */
export const AUTHORING_CONSTRUCT_LIST: AuthoringConstruct[] = STATIC_CONSTRUCT_TAGS.map((tag) => {
  const entry = AUTHORING_CONSTRUCTS[tag];
  if (!entry)
    throw new Error(`static construct "${tag}" has no authoring metadata (constructs.ts)`);
  return entry;
});
