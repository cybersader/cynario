/**
 * Mobile Write-tab bottom formatting toolbar — action registry (dd-2026-07-12
 * mobile WRITE + EXPLORE direction). Pure module, no Svelte: given an action
 * id + the active markup engine, resolves the REAL established-syntax snippet
 * to insert and whether the active engine can render it.
 *
 * This is a thin, mobile-shaped view over the SAME single source of truth the
 * desktop MarkupToolbar reads (`scene-editor/airy/markupCapabilities.ts`) — it
 * invents NO new markup. Every snippet below is one of `COMMON_SNIPPETS` /
 * `FEATURE_SNIPPETS` / `calloutSnippet()`, carrying the same `$|` caret marker
 * `CodeMirrorEditor.insert()` already consumes.
 */
import {
  capabilitiesFor,
  COMMON_SNIPPETS,
  FEATURE_SNIPPETS,
  CALLOUT_TYPES,
  ENGINE_NAME,
  calloutSnippet,
  type EngineCapabilities,
} from '@/components/scene-editor/airy/markupCapabilities';
import type { MarkupParserId } from '@/lib/markup/parser';

export type MobileToolbarActionId =
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bold'
  | 'italic'
  | 'bullet'
  | 'blockquote'
  | 'link'
  | 'ordered'
  | 'strikethrough'
  | 'inlineCode'
  | 'codeFence'
  | 'hr'
  | 'image'
  | 'table'
  | 'taskList'
  | 'wikiLink';

/** Primary row — always visible, matches the owner's exact spec (headings,
 *  bold/italic, list, quote, link). */
export const PRIMARY_ACTIONS: MobileToolbarActionId[] = [
  'h1',
  'h2',
  'h3',
  'bold',
  'italic',
  'bullet',
  'blockquote',
  'link',
];

/** "More" sheet — the rest of the real construct registry. Engine-specific
 *  items (table/taskList/strikethrough/wikiLink) are gated, never hidden by
 *  guesswork — `resolveMobileToolbarAction` reports honest enabled/disabled. */
export const MORE_ACTIONS: MobileToolbarActionId[] = [
  'ordered',
  'strikethrough',
  'inlineCode',
  'codeFence',
  'hr',
  'image',
  'table',
  'taskList',
  'wikiLink',
];

export const ACTION_LABEL: Record<MobileToolbarActionId, string> = {
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  bold: 'Bold',
  italic: 'Italic',
  bullet: 'List',
  blockquote: 'Quote',
  link: 'Link',
  ordered: 'Numbered list',
  strikethrough: 'Strikethrough',
  inlineCode: 'Inline code',
  codeFence: 'Code block',
  hr: 'Divider',
  image: 'Image',
  table: 'Table',
  taskList: 'Task list',
  wikiLink: 'Scene link',
};

/**
 * Short text glyph for actions the toolbar renders as a plain character
 * (matching desktop MarkupToolbar's B / i / S / H1 chip look). Actions with a
 * real SVG glyph in the component (list, quote, link, image, table, task
 * list, wiki-link) are not text-driven — this map is only consulted for the
 * text-glyph set; `aria-label`/title always carry the full name regardless.
 */
export const ACTION_GLYPH: Record<MobileToolbarActionId, string> = {
  h1: 'H1',
  h2: 'H2',
  h3: 'H3',
  bold: 'B',
  italic: 'i',
  bullet: '',
  blockquote: '',
  link: '',
  ordered: '1.',
  strikethrough: 'S',
  inlineCode: '</>',
  codeFence: '{}',
  hr: '─',
  image: '',
  table: '',
  taskList: '',
  wikiLink: '[[ ]]',
};

const SNIPPET_FOR: Record<MobileToolbarActionId, (_caps: EngineCapabilities) => string> = {
  h1: () => COMMON_SNIPPETS.h1,
  h2: () => COMMON_SNIPPETS.h2,
  h3: () => COMMON_SNIPPETS.h3,
  bold: () => COMMON_SNIPPETS.bold,
  italic: () => COMMON_SNIPPETS.italic,
  bullet: () => COMMON_SNIPPETS.bullet,
  blockquote: () => COMMON_SNIPPETS.blockquote,
  link: () => COMMON_SNIPPETS.link,
  ordered: () => COMMON_SNIPPETS.ordered,
  inlineCode: () => COMMON_SNIPPETS.inlineCode,
  codeFence: () => COMMON_SNIPPETS.codeFence,
  hr: () => COMMON_SNIPPETS.hr,
  image: () => COMMON_SNIPPETS.image,
  strikethrough: () => FEATURE_SNIPPETS.strikethrough,
  table: () => FEATURE_SNIPPETS.table,
  taskList: () => FEATURE_SNIPPETS.taskList,
  wikiLink: () => FEATURE_SNIPPETS.wikiLink,
};

/** Which `EngineCapabilities` key (if any) gates this action. */
const CAPABILITY_FOR: Partial<Record<MobileToolbarActionId, keyof EngineCapabilities>> = {
  strikethrough: 'strikethrough',
  table: 'tables',
  taskList: 'taskLists',
  wikiLink: 'wikiLinks',
};

export interface ResolvedMobileToolbarAction {
  id: MobileToolbarActionId;
  label: string;
  glyph: string;
  snippet: string;
  enabled: boolean;
  /** Honest "why disabled", naming the active engine — never a silent hide. */
  disabledReason?: string;
}

/**
 * Resolve one action against the active markup engine. Pure — no Svelte, no
 * DOM — so the engine-gating logic (the part most likely to regress silently)
 * is unit-testable on its own.
 */
export function resolveMobileToolbarAction(
  id: MobileToolbarActionId,
  engine: MarkupParserId
): ResolvedMobileToolbarAction {
  const caps = capabilitiesFor(engine);
  const capKey = CAPABILITY_FOR[id];
  const enabled = capKey ? !!caps[capKey] : true;
  return {
    id,
    label: ACTION_LABEL[id],
    glyph: ACTION_GLYPH[id],
    snippet: SNIPPET_FOR[id](caps),
    enabled,
    disabledReason: enabled ? undefined : `Not rendered by the ${ENGINE_NAME[engine]} engine`,
  };
}

/** Whether the "Callout" group (More sheet) should show at all for this engine. */
export function calloutsAvailable(engine: MarkupParserId): boolean {
  return capabilitiesFor(engine).callouts;
}

/** The engine-correct callout snippet for one of the fixed callout types —
 *  single-sourced with the desktop toolbar's `calloutSnippet`. */
export function mobileCalloutSnippet(type: string): string {
  return calloutSnippet(type);
}

export { CALLOUT_TYPES };
