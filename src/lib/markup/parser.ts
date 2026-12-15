/**
 * Markup substrate — the pluggable parser seam (dd-2026-06-26 bake-off plan).
 *
 * One interface, three swappable implementations: `legacy` (today's hand-rolled
 * Liquid-subset path, the DEFAULT), `markdoc`, and `remark`. The point of the
 * seam is to let the owner A/B established-parser backends live in Settings
 * WITHOUT the parser library ever becoming a security surface.
 *
 * SECURITY CONTRACT (non-negotiable — Scene content is UNTRUSTED: it arrives
 * from P2P peers and imported files). A parser variant MUST:
 *   1. use the library for PARSING + STRUCTURE ONLY. NEVER call eval /
 *      `new Function` / the library's OWN variable or expression engine to
 *      evaluate a binding or condition.
 *   2. resolve EVERY binding/condition through the allow-listed sandbox reached
 *      via `ctx.evaluate` / `ctx.truthy` (the 27-op evaluator in
 *      src/lib/logic/evaluate.ts) — the only sanctioned logic surface.
 *   3. entity-escape every interpolated VALUE with `ctx.escape` BEFORE markdown
 *      (escape-then-render order — a value can never inject markup).
 *   4. pass its FINAL HTML through `ctx.sanitize` (the fail-closed DOMPurify
 *      sink, src/lib/sanitize.ts) as the LAST step, never bypassed.
 *   5. allow-list tags / AST node types and STRIP the unknown. Assume hostile
 *      input throughout.
 *
 * A variant reaches all of these ONLY through the `MarkupContext` handed to
 * `render` — it should not import the sandbox or the sink directly, so the seam
 * stays the single audited bridge.
 */
import type { EvalContext, LogicNode } from '@/lib/logic/types';
import type { Scenario, ScenarioMarkup } from '@/types/scenario';
import { safeEvaluate, truthy, allVarsResolve } from '@/lib/logic/evaluate';
import { sanitizeHtml } from '@/lib/sanitize';
import {
  escapeHtml,
  encodeMarkdownLiteral,
  applyTemplate,
  applyTemplateSurfaces,
  FILTERS,
  applyFilter,
  type LegacyRenderObserver,
} from '@/lib/templating/render';
import { REFUSAL_NOTICE_TEXT } from '@/lib/templating/conditionalTokens';
import { legacyParser } from './legacy';
import { markdocParser, markdocTextWithholds } from './markdoc';
import { remarkParser } from './remark';

/** The selectable backends. Mirrored by `markupParser` in settingsStore. */
export type MarkupParserId = ScenarioMarkup['engine'];

/**
 * Resolve the markup engine for scenario content. A valid scenario declaration
 * wins; an absent declaration preserves the browser-local picker behavior used
 * by pre-field scenarios and the Lab preview.
 */
export function engineForScenario(
  scenario: Pick<Scenario, 'settings'> | null | undefined,
  browserEngine: MarkupParserId
): MarkupParserId {
  const declared = scenario?.settings?.markup;
  if (declared?.v !== 1) return browserEngine;
  return declared.engine === 'legacy' ||
    declared.engine === 'markdoc' ||
    declared.engine === 'remark'
    ? declared.engine
    : browserEngine;
}

/**
 * Resolve template bindings in PLAIN TEXT for the given engine — titles, deck
 * source, and any other surface that is NOT rendered to HTML by the markup
 * pipeline. Review finding (2026-08-08): titles and Slides content always went
 * through legacy `applyTemplate`, so a Markdoc-declared scenario rendered its
 * body correctly while its title showed `Score` instead of `Score 92` and its
 * deck showed raw `{% $score %}` syntax.
 *
 * For markdoc the ONLY text-level constructs are `{% $var %}` / dotted-path
 * interpolations and `{% name($var, …) %}` filter calls — both resolved through
 * the SAME sandbox (`safeEvaluate`) and the SAME closed FILTERS table the HTML
 * pipeline uses, with the markdown structure left intact (SlidesView needs raw
 * markdown, not rendered HTML). Anything unreadable is left verbatim — visible,
 * never guessed — EXCEPT a conditional-family token (a gate this path cannot
 * evaluate), which withholds the whole text as REFUSAL_NOTICE_TEXT. Values are NOT html-escaped here: this is text-position
 * output, and consumers escape at their own sink. Slides opt into Markdown-
 * literal Markdoc values through `resolveTextBindingSurfaces`; title text keeps its
 * textContent-safe unescaped value. legacy/remark text uses `applyTemplate`.
 */
export function resolveTextBindings(
  engine: MarkupParserId,
  text: string,
  ctx: EvalContext,
  options: { literalValues?: boolean } = {}
): string {
  if (!text) return text;
  if (engine !== 'markdoc') return applyTemplate(text, ctx);
  // WITHHOLD (owner decision 2026-09-28): Markdoc text surfaces evaluate no
  // conditional, so a conditional-family token here would print the tag AND
  // the text it gates. Withhold the whole surface with the shared notice.
  if (markdocTextWithholds(text)) return REFUSAL_NOTICE_TEXT;
  if (!text.includes('{%')) return text;
  // Linear indexOf walk (same discipline as the recognition seam).
  let out = '';
  let cursor = 0;
  for (;;) {
    const open = text.indexOf('{%', cursor);
    if (open === -1) break;
    const close = text.indexOf('%}', open + 2);
    if (close === -1) break;
    const body = text.slice(open + 2, close).trim();
    let emit = text.slice(open, close + 2); // verbatim unless we can resolve it
    const varMatch = /^\$([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/.exec(body);
    const callMatch =
      /^([A-Za-z_][A-Za-z0-9_]*)\(\s*\$([A-Za-z_][A-Za-z0-9_.]*)\s*(?:,\s*([^()]*?)\s*)?\)$/.exec(
        body
      );
    if (varMatch) {
      const value = safeEvaluate({ var: varMatch[1] }, ctx);
      if (value !== undefined && value !== null) {
        const resolved = String(value);
        emit = options.literalValues ? encodeMarkdownLiteral(resolved) : resolved;
      }
    } else if (callMatch && FILTERS.has(callMatch[1])) {
      const value = safeEvaluate({ var: callMatch[2] }, ctx);
      if (value !== undefined && value !== null) {
        const arg = callMatch[3]?.replace(/^["']|["']$/g, '');
        const resolved = String(applyFilter(callMatch[1], value, arg));
        emit = options.literalValues ? encodeMarkdownLiteral(resolved) : resolved;
      }
    }
    out += text.slice(cursor, open) + emit;
    cursor = close + 2;
  }
  return cursor === 0 ? text : out + text.slice(cursor);
}

/**
 * Resolve a fixed set of authored Slides surfaces as one logical document.
 * Legacy and remark share the existing Liquid-subset conditional grammar, so
 * their branch state may cross an authored separator while output remains
 * bucketed by the original surface. Markdoc has no text-level conditional path:
 * a surface carrying a conditional-family token is withheld PER SURFACE (the
 * count and order are preserved, so deck coordinates never shift) — an opener
 * in one surface and its closer in another withhold both. Every engine's runtime values are literal-encoded before deck Markdown parses.
 */
export function resolveTextBindingSurfaces(
  engine: MarkupParserId,
  surfaces: readonly string[],
  ctx: EvalContext
): string[] | null {
  if (engine === 'markdoc') {
    return surfaces.map((surface) =>
      resolveTextBindings(engine, surface, ctx, { literalValues: true })
    );
  }
  return applyTemplateSurfaces(surfaces, ctx);
}

/**
 * Guarded-paths (Design C, slice 3d): the render state of a placed
 * `[label](choice:ID)` marker, resolved ENGINE-SIDE from the output's EDGE GUARD
 * (`gateOutput`), not from author text:
 *   - `'live'`     — visible AND enabled → the trusted clickable affordance.
 *   - `'disabled'` — visible but gated-disabled → shown-but-inert (no routing).
 *   - `'hidden'`   — gated out → the label renders as plain prose only.
 * A resolver returns `null` for an id that is NOT a real output on this node
 * (dangling) → the inert broken span. This is the trust boundary: unknown →
 * inert, never a live affordance for an id the host didn't vouch for.
 */
export type ChoiceRenderState = 'live' | 'disabled' | 'hidden';

/** id → its gate-derived render state, or `null` when the id is not an output here. */
export type ChoiceStateResolver = (id: string) => ChoiceRenderState | null;

/**
 * Back-compat + convenience: a caller may hand the seam either a full gate-aware
 * resolver OR a plain set of output ids (existence-only, every present id →
 * `'live'`). The set form preserves 3a/3b's contract; the player/preview pass the
 * real resolver so a guarded placed choice reflects its guard inline.
 */
export type ChoiceStateInput = ChoiceStateResolver | ReadonlySet<string>;

/** Normalize the caller's input to a single resolver (set → existence ⇒ 'live'). */
function toChoiceResolver(input?: ChoiceStateInput): ChoiceStateResolver | undefined {
  if (!input) return undefined;
  if (typeof input === 'function') return input;
  const set = input;
  return (id) => (set.has(id) ? 'live' : null);
}

/**
 * The sanctioned bridge from a parser variant to Cynario's safety layers. This
 * is the ONLY thing a variant is given; everything dangerous is behind it.
 */
export interface MarkupContext {
  /**
   * Curated, read-only binding/state namespace: declared `vars` plus implicit
   * engine state under reserved `_`-keys (`_visits`, `_path`, …). Resolve by
   * dot-path through `evaluate({ var: 'score' })`, never by touching `.vars`
   * with author-supplied keys directly.
   */
  readonly eval: EvalContext;
  /** Optional observation of the actual legacy path, never a substitute render. */
  readonly observeLegacyRender?: LegacyRenderObserver;
  /**
   * Resolve an allow-listed logic AST node to a value against `eval`. Never
   * throws (bad/forbidden AST → `fallback`). Use for `{{ binding }}` values.
   * e.g. `ctx.evaluate({ var: 'playerName' })`.
   */
  evaluate(node: LogicNode, fallback?: unknown): unknown;
  /** Documented truthiness (false for false/null/undefined/0/''/[]). Use for conditions. */
  truthy(value: unknown): boolean;
  /**
   * Does every `{var}` reference in this AST name a REAL binding? Truthiness
   * alone cannot tell "resolved to a falsy value" from "could not resolve" —
   * both read as false — and a NEGATING conditional (`{% unless %}`) turns the
   * second into a leak. A variant that negates MUST ask this first and fail
   * closed when it is false. Read-only query on the same sandbox namespace as
   * `evaluate`; it exposes no value, so it widens nothing.
   */
  varsResolve(node: LogicNode): boolean;
  /** Entity-escape a value string BEFORE markdown (markup-injection guard). */
  escape(value: string): string;
  /** Fail-closed DOMPurify sink. MUST be the final step before returning HTML. */
  sanitize(html: string): string;
  /**
   * Guarded-paths (Design C): resolve a `[label](choice:ID)` placement marker to
   * its ENGINE-SIDE render state (`'live' | 'disabled' | 'hidden'`), or `null`
   * for a dangling id. The state comes from the output's EDGE GUARD (`gateOutput`)
   * — so a guarded path reflects its guard INLINE (slice 3d). Absent = no marker
   * resolves (fail-safe: every marker renders inert). The renderer NEVER derives
   * an href from the author's `choice:` text — routing stays on the edge.
   */
  readonly choiceState?: ChoiceStateResolver;
}

/** A pluggable markup backend: untrusted source text → SANITIZED HTML. */
export interface MarkupParser {
  readonly id: MarkupParserId;
  /**
   * Render untrusted `source` to sanitized HTML, resolving bindings/conditions
   * through `ctx` (see MarkupContext security contract). The returned string is
   * safe to inject via `{@html}`.
   */
  render(source: string, ctx: MarkupContext): string;
}

/** Build the MarkupContext seam for a given evaluation namespace. */
export function makeMarkupContext(
  evalContext: EvalContext,
  choices?: ChoiceStateInput,
  observeLegacyRender?: LegacyRenderObserver
): MarkupContext {
  return {
    eval: evalContext,
    observeLegacyRender,
    evaluate: (node, fallback = null) => safeEvaluate(node, evalContext, fallback),
    truthy,
    varsResolve: (node) => allVarsResolve(node, evalContext),
    escape: escapeHtml,
    sanitize: sanitizeHtml,
    choiceState: toChoiceResolver(choices),
  };
}

/** id → implementation. `legacy` is the default and the fallback. */
const REGISTRY: Record<MarkupParserId, MarkupParser> = {
  legacy: legacyParser,
  markdoc: markdocParser,
  remark: remarkParser,
};

/** Resolve a parser by id; unknown ids fall back to `legacy` (fail-safe). */
export function getParser(id: MarkupParserId): MarkupParser {
  return REGISTRY[id] ?? legacyParser;
}

/**
 * One-shot render: pick the parser by id, build the context, render to
 * sanitized HTML. The single entry point for render consumers (PreviewPane).
 */
export function renderMarkup(
  id: MarkupParserId,
  source: string,
  evalContext: EvalContext,
  choices?: ChoiceStateInput,
  observeLegacyRender?: LegacyRenderObserver
): string {
  return getParser(id).render(
    source,
    makeMarkupContext(evalContext, choices, id === 'legacy' ? observeLegacyRender : undefined)
  );
}
