/**
 * Markdoc VALUE-node helpers — the tiny shared kernel the markdoc renderer and
 * the static-construct registry both need.
 *
 * Extracted so `constructs.ts` (the render registry markdoc dispatches into) can
 * resolve + escape an attribute EXACTLY as the renderer does, WITHOUT a circular
 * import (markdoc.ts → constructs.ts → markdoc.ts). This module imports nothing
 * runtime from either — it depends only on the `MarkupContext` TYPE (erased) — so
 * the dependency graph stays a clean DAG.
 *
 * Security note: `attrValue` resolves a `$var` attribute through the SAME
 * allow-listed sandbox (`ctx.evaluate`) the renderer uses; it returns a RAW
 * string, so every caller MUST still `ctx.escape` the result before it becomes
 * markup (escape-then-render). This module never escapes for you.
 */
import type { MarkupContext } from './parser';

/** Minimal structural view of a Markdoc `Variable` value node (`{% $var %}`). */
export interface MdVariable {
  $$mdtype: 'Variable';
  path: unknown[];
}

/** Read a Markdoc value node's `$$mdtype` discriminator, if any. */
export function mdtype(v: unknown): string | undefined {
  return v && typeof v === 'object' ? (v as { $$mdtype?: string }).$$mdtype : undefined;
}

/** Is this value node a `$var` reference? */
export const isVariable = (v: unknown): v is MdVariable => mdtype(v) === 'Variable';

/**
 * Resolve an attribute value (which may itself be a `$var`) to a RAW string via
 * the sandbox. Callers MUST `ctx.escape` the result before emitting markup.
 *
 * Any OTHER Markdoc value node (a `Function` call such as `type=upper($t)`, or
 * any future `$$mdtype`) resolves to the FALLBACK, not to `String(node)` —
 * which printed the literal internals `[object Object]` into a class name / an
 * href. Attribute position has no author text to echo back, so fail-closed to
 * the caller's fallback is the answer here; the interpolation path echoes the
 * source instead (see `echoCall` in markdoc.ts).
 */
export function attrValue(v: unknown, ctx: MarkupContext, fallback = ''): string {
  if (isVariable(v)) {
    const val = ctx.evaluate({ var: v.path.map(String).join('.') });
    return val === null || val === undefined ? fallback : String(val);
  }
  if (mdtype(v) !== undefined) return fallback;
  return v === null || v === undefined ? fallback : String(v);
}
