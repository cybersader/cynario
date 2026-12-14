/**
 * `legacy` markup parser — the CURRENT render path, behind the seam.
 *
 * ZERO behavior change: this delegates to the existing `renderContent`
 * (`applyTemplate` → marked → DOMPurify) verbatim, which is byte-for-byte the
 * pipeline PreviewPane / ScenarioPlayer already produce. It is the DEFAULT and
 * the registry fallback. The `markdoc` / `remark` variants are now real
 * backends of their own — they no longer delegate here, and they render
 * differently (see markupCapabilities.ts for the measured matrix).
 *
 * The other MarkupContext handles (evaluate/escape/sanitize) are unused here —
 * the legacy pipeline already routes bindings through `safeEvaluate`, escapes
 * values, and ends at the DOMPurify sink internally. They exist on `ctx` for
 * the established-parser variants that re-home that logic onto a library AST.
 */
import type { MarkupParser } from './parser';
import { renderContent } from '@/lib/templating/render';

export const legacyParser: MarkupParser = {
  id: 'legacy',
  render(source, ctx) {
    return renderContent(source, ctx.eval, ctx.observeLegacyRender);
  },
};
