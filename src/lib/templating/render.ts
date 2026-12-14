/**
 * Liquid-subset content templating (dev-plan 4.3).
 *
 * Scenario content can interpolate state and show conditional text:
 *   {{ score }}                       → value
 *   {{ playerName | upper }}          → filtered value (closed allow-list)
 *   {% if passed %}...{% else %}...{% endif %}
 *   {% unless alarm %}...{% endunless %}
 *
 * Safe by design (content is untrusted on receipt):
 * - tokens resolve against the curated EvalContext (proto-safe dot-paths) —
 *   never live JS objects;
 * - filters are a closed allow-list (authors cannot define them);
 * - interpolated VALUES are HTML-escaped, so a value can't inject markup;
 * - conditions are simple truthiness on a token (real logic lives in the
 *   JSON-AST `computed` values built by the query-builder, not in text);
 * - `{% unless %}` NEGATES that truthiness, so it additionally requires the
 *   token to name a real binding: an unresolvable reference hides the body
 *   instead of revealing it (see `allVarsResolve`);
 * - final output still passes through `renderMarkdownSafe` (marked → DOMPurify).
 */
import { safeEvaluate, truthy, allVarsResolve, ALLOWED_FN_IMPLS } from '../logic/evaluate';
import type { EvalContext } from '../logic/types';
import { renderMarkdownSafe } from '../sanitize';
import { normalizeConditionalTokens, REFUSAL_NOTICE_TEXT } from './conditionalTokens';

/** Status belongs to one actual native materialization and can only lose support. */
interface TemplateRenderObservation {
  supported: boolean;
}
export type LegacyRenderObserver = (rawHtml: string, preprocessingSupported: boolean) => void;
function denyObservation(observation?: TemplateRenderObservation): void {
  if (observation) observation.supported = false;
}

// ---- filters (closed allow-list) ----
// One audited core: every filter that has an evaluator counterpart is a THIN
// alias into ALLOWED_FN_IMPLS (logic/evaluate.ts) — semantics (round clamping,
// safe coercion) belong to the core and are never reimplemented here. The map
// is a Map (like the core) so a proto-named token (`constructor`, `toString`)
// can never reach a JS built-in. Exported so the markup parser variants
// (src/lib/markup) apply the EXACT same filter set — no A/B drift.
type Filter = (value: unknown, arg?: string) => unknown;

/** Filter name → audited core fn it dispatches to (parity-tested). */
export const FILTER_CORE_TARGETS: Record<string, string> = {
  upper: 'upper',
  lower: 'lower',
  round: 'round',
  abs: 'abs',
};

/** Alias a filter onto its audited core impl; `arg` rides as the second fn arg. */
function coreFilter(name: string): Filter {
  const impl = ALLOWED_FN_IMPLS.get(name);
  if (!impl) throw new Error(`filter alias targets unknown core fn: ${name}`);
  return (v, arg) => (arg === undefined ? impl([v]) : impl([v, arg]));
}

export const FILTERS = new Map<string, Filter>([
  ...Object.entries(FILTER_CORE_TARGETS).map(
    ([alias, target]) => [alias, coreFilter(target)] as [string, Filter]
  ),
  // Presentation-only filters with no core counterpart (pure, bounded, no-throw).
  [
    'capitalize',
    (v) => {
      const s = String(v);
      return s.charAt(0).toUpperCase() + s.slice(1);
    },
  ],
  [
    'truncate',
    (v, arg) => {
      const s = String(v);
      const n = arg ? Number(arg) : 50;
      return s.length > n ? s.slice(0, n) + '…' : s;
    },
  ],
  ['default', (v, arg) => (v === undefined || v === null || v === '' ? (arg ?? '') : v)],
]);

/**
 * Apply a `filter:arg` chain segment to a value. The ONE filter-application
 * policy, shared by every render engine:
 * - unknown filter name → the unfiltered value (fail-closed-SAFE for
 *   rendering: content still shows, nothing executes, never throws);
 * - a throwing filter (future divergence) → the unfiltered value, so no
 *   filter can ever crash the player through renderContent.
 */
export function applyFilter(
  name: string,
  value: unknown,
  arg?: string,
  observation?: TemplateRenderObservation
): unknown {
  const filter = FILTERS.get(name);
  if (!filter) {
    denyObservation(observation);
    return value;
  }
  try {
    return filter(value, arg);
  } catch {
    denyObservation(observation);
    return value; // fail closed: keep the pre-filter value
  }
}

/**
 * Entity-escape an interpolated VALUE before it is handed to the markdown
 * parser, so a binding value can never inject markup. Exported so the markup
 * substrate (src/lib/markup) hands the SAME escape to every parser variant via
 * the MarkupContext — escape-then-render order is a security invariant.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Encode a runtime value as literal Markdown text.
 *
 * Letters and numbers remain readable in generated HTML. Spaces and every other
 * character that can participate in Markdown, raw HTML, an autolink, or
 * line-oriented block syntax becomes a numeric character reference before the
 * Markdown parser runs. Character references decode once in the rendered DOM,
 * so the participant sees the original value while it cannot create structure.
 */
const MARKDOWN_LITERAL_PLAIN_CHARACTER_RE = /^[\p{L}\p{N}]$/u;

export function encodeMarkdownLiteral(value: string): string {
  let encoded = '';
  for (const character of value) {
    encoded += MARKDOWN_LITERAL_PLAIN_CHARACTER_RE.test(character)
      ? character
      : `&#${character.codePointAt(0) ?? 0};`;
  }
  return encoded;
}

function resolveToken(
  token: string,
  ctx: EvalContext,
  observation?: TemplateRenderObservation
): unknown {
  // token: "name | filter:arg | filter2"
  const [pathPart, ...filterParts] = token.split('|').map((p) => p.trim());
  let value = safeEvaluate({ var: pathPart }, ctx);
  // Reuse the native result; observation must never evaluate a binding again.
  if (observation && (!CONDITION_PATH_RE.test(pathPart) || value === undefined || value === null)) {
    denyObservation(observation);
  }
  for (const fp of filterParts) {
    const [fname, arg] = fp.split(':').map((p) => p.trim());
    if (fp.split(':').length > 2) denyObservation(observation);
    value = applyFilter(fname, value, arg, observation); // unknown/throwing → unfiltered value
  }
  return value;
}

// ---- mini block parser (text / interpolation / if|unless blocks) ----
type TNode =
  | { t: 'text'; v: string }
  | { t: 'out'; token: string }
  | { t: 'cond'; branches: { token?: string; neg?: boolean; body: TNode[] }[] };

type SurfaceTNode =
  | { t: 'text'; v: string; surface: number }
  | { t: 'out'; token: string; surface: number }
  | {
      t: 'cond';
      branches: { token?: string; neg?: boolean; body: SurfaceTNode[] }[];
    };

/** The template token splitter — exported so the reference scanner
 * (src/lib/logic/references.ts) tokenizes markup EXACTLY like the renderer. */
export const SPLIT = /(\{\{.*?\}\}|\{%.*?%\})/s;

function parse(input: string, observation?: TemplateRenderObservation): TNode[] {
  const parts = input.split(SPLIT);
  let i = 0;

  // recursive block reader; `closers` ends the current block
  function readUntil(closers: string[]): { nodes: TNode[]; closer: string } {
    const nodes: TNode[] = [];
    while (i < parts.length) {
      const part = parts[i];
      if (part === '' || part === undefined) {
        i++;
        continue;
      }
      if (part.startsWith('{{')) {
        if (!part.endsWith('}}')) denyObservation(observation);
        nodes.push({ t: 'out', token: part.slice(2, -2).trim() });
        i++;
        continue;
      }
      if (part.startsWith('{%')) {
        const tag = part.slice(2, -2).trim();
        const [kw, ...rest] = tag.split(/\s+/);
        if (closers.includes(kw)) {
          if ((kw === 'else' || kw === 'endif' || kw === 'endunless') && rest.length)
            denyObservation(observation);
          if (kw === 'elsif' && !CONDITION_PATH_RE.test(rest.join(' ')))
            denyObservation(observation);
          i++;
          return { nodes, closer: kw };
        }
        if (kw === 'if' || kw === 'unless') {
          if (!CONDITION_PATH_RE.test(rest.join(' '))) denyObservation(observation);
          i++;
          type Branch = { token?: string; neg?: boolean; body: TNode[] };
          const branches: Branch[] = [];
          let cur: Branch = { token: rest.join(' '), neg: kw === 'unless', body: [] };
          let res = readUntil(['elsif', 'else', 'endif', 'endunless']);
          cur.body = res.nodes;
          branches.push(cur);
          let sawElse = false;
          while (res.closer === 'elsif' || res.closer === 'else') {
            if (sawElse) denyObservation(observation);
            sawElse ||= res.closer === 'else';
            // re-read the tag we consumed to get its token (for elsif)
            // the closer keyword was consumed; capture its token from the tag text
            const isElse = res.closer === 'else';
            // find the token of the elsif we just closed on: it was at parts[i-1]
            const prevTag = parts[i - 1].slice(2, -2).trim().split(/\s+/);
            cur = { token: isElse ? undefined : prevTag.slice(1).join(' '), neg: false, body: [] };
            res = readUntil(['elsif', 'else', 'endif', 'endunless']);
            cur.body = res.nodes;
            branches.push(cur);
          }
          if (res.closer !== (kw === 'if' ? 'endif' : 'endunless')) denyObservation(observation);
          nodes.push({ t: 'cond', branches });
          continue;
        }
        denyObservation(observation);
        // unknown tag → emit nothing (drop it safely)
        i++;
        continue;
      }
      // Incomplete/unmatched template delimiters are not observable as supported syntax.
      if (part.includes('{%') || part.includes('{{') || part.includes('%}') || part.includes('}}'))
        denyObservation(observation);
      // plain text
      nodes.push({ t: 'text', v: part });
      i++;
    }
    return { nodes, closer: '' };
  }

  return readUntil([]).nodes;
}

function render(nodes: TNode[], ctx: EvalContext, observation?: TemplateRenderObservation): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') {
      out += n.v;
    } else if (n.t === 'out') {
      const v = resolveToken(n.token, ctx, observation);
      out += escapeHtml(v === undefined || v === null ? '' : String(v));
    } else {
      for (const b of n.branches) {
        const cond =
          b.token === undefined
            ? true // else
            : (() => {
                const ref = { var: b.token };
                // NEGATING branch (`{% unless %}`) fails CLOSED on an
                // UNRESOLVABLE reference. Without this the fail-closed default
                // inverts: a typo (or a `$`-sigiled token this engine cannot
                // read) resolves to undefined → falsy → negated to TRUE → the
                // body the author gated away renders. `false`/`0`/`''` are
                // resolvable, so `{% unless flag %}` with `flag === false`
                // still shows — that is `unless` working correctly.
                if (b.neg && !allVarsResolve(ref, ctx)) {
                  denyObservation(observation);
                  return false;
                }
                const value = safeEvaluate(ref, ctx);
                if (value === undefined || value === null) denyObservation(observation);
                const t = truthy(value);
                return b.neg ? !t : t;
              })();
        if (cond) {
          out += render(b.body, ctx, observation);
          break;
        }
      }
    }
  }
  return out;
}

interface SurfacePart {
  value: string;
  surface: number;
}

interface SurfaceReadResult {
  nodes: SurfaceTNode[];
  closer: string;
  closerToken: string;
  valid: boolean;
}

const CONDITIONAL_CLOSERS = new Set(['elsif', 'else', 'endif', 'endunless']);
const CONDITION_PATH_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/**
 * Parse several authored surfaces as one conditional document while retaining
 * the surface identity of every text and interpolation node.
 *
 * This is deliberately stricter than the compatibility parser above: a missing,
 * orphaned, repeated, or out-of-order conditional closer refuses the grouped
 * resolution instead of letting guarded text survive on another surface.
 */
function parseSurfaceTemplates(parts: SurfacePart[]): { nodes: SurfaceTNode[]; valid: boolean } {
  let i = 0;

  function readUntil(closers: ReadonlySet<string>): SurfaceReadResult {
    const nodes: SurfaceTNode[] = [];
    while (i < parts.length) {
      const part = parts[i];
      if (!part || part.value === '') {
        i++;
        continue;
      }
      if (part.value.startsWith('{{')) {
        nodes.push({
          t: 'out',
          token: part.value.slice(2, -2).trim(),
          surface: part.surface,
        });
        i++;
        continue;
      }
      if (part.value.startsWith('{%')) {
        const tag = part.value.slice(2, -2).trim();
        const [kw, ...rest] = tag.split(/\s+/);
        if (closers.has(kw)) {
          i++;
          return { nodes, closer: kw, closerToken: tag, valid: true };
        }
        if (CONDITIONAL_CLOSERS.has(kw)) {
          return { nodes, closer: '', closerToken: tag, valid: false };
        }
        if (kw === 'if' || kw === 'unless') {
          const openingToken = rest.join(' ');
          if (!CONDITION_PATH_RE.test(openingToken)) {
            return { nodes, closer: '', closerToken: tag, valid: false };
          }
          i++;
          type Branch = { token?: string; neg?: boolean; body: SurfaceTNode[] };
          const branches: Branch[] = [];
          let branch: Branch = {
            token: openingToken,
            neg: kw === 'unless',
            body: [],
          };
          let result = readUntil(CONDITIONAL_CLOSERS);
          if (!result.valid) return result;
          branch.body = result.nodes;
          branches.push(branch);
          let sawElse = false;
          while (result.closer === 'elsif' || result.closer === 'else') {
            if (sawElse || (result.closer === 'else' && result.closerToken !== 'else')) {
              return { nodes, closer: '', closerToken: result.closerToken, valid: false };
            }
            const isElse = result.closer === 'else';
            const branchToken = isElse
              ? undefined
              : result.closerToken.slice('elsif'.length).trim();
            if (branchToken !== undefined && !CONDITION_PATH_RE.test(branchToken)) {
              return { nodes, closer: '', closerToken: result.closerToken, valid: false };
            }
            sawElse ||= isElse;
            branch = {
              token: branchToken,
              neg: false,
              body: [],
            };
            result = readUntil(CONDITIONAL_CLOSERS);
            if (!result.valid) return result;
            branch.body = result.nodes;
            branches.push(branch);
          }
          const expectedCloser = kw === 'if' ? 'endif' : 'endunless';
          if (result.closer !== expectedCloser) {
            return { nodes, closer: '', closerToken: result.closerToken, valid: false };
          }
          nodes.push({ t: 'cond', branches });
          continue;
        }
        // Non-conditional tags retain the existing compatibility behavior.
        i++;
        continue;
      }
      nodes.push({ t: 'text', v: part.value, surface: part.surface });
      i++;
    }
    return {
      nodes,
      closer: '',
      closerToken: '',
      valid: closers.size === 0,
    };
  }

  const result = readUntil(new Set());
  return { nodes: result.nodes, valid: result.valid && i === parts.length };
}

function renderSurfaceTemplates(nodes: SurfaceTNode[], ctx: EvalContext, output: string[]): void {
  for (const node of nodes) {
    if (node.t === 'text') {
      output[node.surface] += node.v;
      continue;
    }
    if (node.t === 'out') {
      const value = resolveToken(node.token, ctx);
      output[node.surface] += encodeMarkdownLiteral(
        value === undefined || value === null ? '' : String(value)
      );
      continue;
    }
    for (const branch of node.branches) {
      const condition =
        branch.token === undefined
          ? true
          : (() => {
              const ref = { var: branch.token };
              if (branch.neg && !allVarsResolve(ref, ctx)) return false;
              const value = truthy(safeEvaluate(ref, ctx));
              return branch.neg ? !value : value;
            })();
      if (condition) {
        renderSurfaceTemplates(branch.body, ctx, output);
        break;
      }
    }
  }
}

/**
 * Resolve fixed authored surfaces with whole-document conditional semantics.
 * Returns null on unsupported conditional structure so callers can fail closed
 * without changing the already-parsed H/V topology.
 */
export function applyTemplateSurfaces(
  contents: readonly string[],
  ctx: EvalContext
): string[] | null {
  if (contents.length === 0) return [];
  const parts: SurfacePart[] = [];
  for (let surface = 0; surface < contents.length; surface++) {
    const content = contents[surface] ?? '';
    const scan = normalizeConditionalTokens(content);
    if (!scan.ok) return null;
    const surfaceParts = scan.source.split(SPLIT);
    if (surfaceParts.some((value, index) => index % 2 === 0 && value.includes('{%'))) return null;
    for (const value of surfaceParts) parts.push({ value, surface });
  }
  const parsed = parseSurfaceTemplates(parts);
  if (!parsed.valid) return null;
  const output = Array.from({ length: contents.length }, () => '');
  renderSurfaceTemplates(parsed.nodes, ctx, output);
  return output;
}

/** Resolve `{{ }}` / `{% if %}` against the context → markdown string (values escaped).
 *
 * The SHARED conditional-token seam runs first: a token that LOOKS like a
 * conditional but is not recognised by the reader below would be dropped as an
 * unknown tag and its GATED BODY would survive as prose (fail OPEN). See
 * ./conditionalTokens.ts — `{%- if x -%}` is normalised to the plain form, and
 * a mis-cased keyword (`{% IF x %}`) refuses the whole render with a visible
 * notice. This is the same seam markup/remark.ts and markup/markdoc.ts run, so
 * recognition cannot drift between the three engines. */
export function applyTemplate(
  content: string,
  ctx: EvalContext,
  observation?: TemplateRenderObservation
): string {
  if (!content || (!content.includes('{{') && !content.includes('{%'))) {
    if (observation && (content.includes('%}') || content.includes('}}')))
      denyObservation(observation);
    return content;
  }
  const scan = normalizeConditionalTokens(content);
  if (!scan.ok) {
    denyObservation(observation);
    return REFUSAL_NOTICE_TEXT;
  } // fail closed, visibly
  return render(parse(scan.source, observation), ctx, observation);
}

/** Full pipeline: template → sanitized HTML. The single render entry point. */
export function renderContent(
  content: string,
  ctx: EvalContext,
  observer?: LegacyRenderObserver
): string {
  const observation = observer ? { supported: true } : undefined;
  const materialized = applyTemplate(content, ctx, observation);
  return renderMarkdownSafe(
    materialized,
    observer ? (raw) => observer(raw, observation?.supported === true) : undefined
  );
}
