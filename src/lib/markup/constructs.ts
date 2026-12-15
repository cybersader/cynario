/**
 * STATIC CONSTRUCT registry — the RENDER-layer (security-relevant) surface.
 *
 * A "static construct" is a Markdoc block tag that renders to STYLED HTML
 * DIRECTLY — no hydration, no interactive elements, so ZERO sanitize risk (it is
 * the shipped `callout` pattern, generalized; see
 * knowledge-base/01-working/dd-2026-07-06-markup-first-constructs.md §2–§3, §6).
 * The markdoc renderer consumes THIS registry: the tag allow-list derives from
 * it, and the tag switch dispatches into `render`. Adding a static construct here
 * makes its tag renderable — and, because unregistered tags are dropped
 * (fail-closed), removing it makes the tag inert again.
 *
 * ── To add a static construct (the two-step contribution seam) ──────────────
 *   (1) RENDER — add an entry to STATIC_CONSTRUCTS below. `render` MUST emit only
 *       safe tags (a `<div>` + a `class`) and MUST route EVERY attribute through
 *       `ctx.escape` (via `attrValue` → `ctx.escape`). This is the trust boundary.
 *   (2) AUTHORING — add the contributor-facing metadata (label, blurb, snippet)
 *       in src/components/scene-editor/airy/constructs.ts, so the toolbar can
 *       insert it. Also add a `.<tag>` stylesheet block to Markdown.svelte.
 *
 * SECURITY INVARIANT for every `render`: pure function of (raw attrs,
 * ALREADY-rendered children, ctx). It escapes each attr through `ctx.escape` and
 * emits nothing but a `<div class="…">`. A hostile attr (e.g. `type="x><script>"`)
 * is entity-escaped, never injected; the final DOMPurify sink is still the last
 * guard downstream. No construct may emit an interactive/URL-bearing element.
 */
import type { MarkupContext } from './parser';
import { attrValue } from './mdValue';

export interface StaticConstruct {
  readonly tag: string;
  /**
   * Build safe HTML from raw `attrs` + ALREADY-rendered `children`. MUST escape
   * every attribute via `ctx.escape` and emit only a `<div>` + `class`.
   */
  render(attrs: Record<string, unknown> | undefined, children: string, ctx: MarkupContext): string;
}

/**
 * `callout` — a tinted box + left bar, toned by `type` (note/warning/success/
 * error; unknown → neutral). MOVED here VERBATIM from the markdoc renderer: the
 * output is byte-identical (`type` defaulted to `'note'`, escaped identically).
 */
const callout: StaticConstruct = {
  tag: 'callout',
  render(attrs, children, ctx) {
    const type = ctx.escape(attrValue(attrs?.type, ctx, 'note'));
    return `<div class="callout callout-${type}">${children}</div>`;
  },
};

/**
 * `card` — a minimal bordered surface container, toned by `tone` (v1: `plain`
 * only; unknown → neutral). Mirrors `callout` exactly: one escaped attr, a `<div>`
 * + `class`, nothing else. The bordered-surface look lives in Markdown.svelte.
 */
const card: StaticConstruct = {
  tag: 'card',
  render(attrs, children, ctx) {
    const tone = ctx.escape(attrValue(attrs?.tone, ctx, 'plain'));
    return `<div class="card card-${tone}">${children}</div>`;
  },
};

/** tag → construct. The markdoc renderer dispatches into this (the security surface). */
export const STATIC_CONSTRUCTS: Record<string, StaticConstruct> = { callout, card };

/** The static-construct tag names — feeds the markdoc TAG allow-list (fail-closed). */
export const STATIC_CONSTRUCT_TAGS: string[] = Object.keys(STATIC_CONSTRUCTS);
