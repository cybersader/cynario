/**
 * `remark` markup parser — Phase 2 implementation (bake-off variant).
 *
 * remark/unified is used for PARSING + STRUCTURE ONLY. It never sees a binding
 * value or a condition: those are resolved by a THIN template pass routed
 * entirely through the `MarkupContext` seam (`ctx.evaluate` / `ctx.truthy` →
 * the allow-listed 27-op sandbox; `ctx.escape` for escape-then-render). The
 * pipeline is:
 *
 *   1. THIN template pass (this file): resolve `{{ binding | filter }}` and
 *      `{% if/unless/elsif/else %}` against `ctx` → a markdown STRING. Every
 *      interpolated value is `ctx.escape`d BEFORE it becomes markup. No eval,
 *      no library expression engine — the sandbox is the only logic surface.
 *   2. unified pipeline (pinned, vetted plugins): remark-parse → remark-wiki-link
 *      (`[[ ]]`) → remark-rehype (discard raw HTML except sanitized SVG blocks)
 *      → hast allow-list (strip unknown elements) →
 *      rehype-stringify.
 *   3. `ctx.sanitize(html)` — the fail-closed DOMPurify sink, the FINAL step.
 *
 * Treat each plugin as a trust boundary; the versions are pinned in package.json
 * and the structural output is double-guarded by the allow-list + the sink.
 * See parser.ts `MarkupContext` for the full security contract.
 */
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkWikiLink from 'remark-wiki-link';
import remarkRehype from 'remark-rehype';
import rehypeStringify from 'rehype-stringify';
import type { Root, Element, RootContent, ElementContent } from 'hast';
import type { MarkupParser, MarkupContext } from './parser';
import { sanitizeStandaloneSvg } from '@/lib/sanitize';
// Filters: the ONE shared allow-list (thin aliases into the audited evaluator
// core) — pure value→value transforms only, no sandbox/sink access, so sharing
// them does not bypass the MarkupContext seam. Unknown/throwing filter →
// unfiltered value (fail-closed-safe, identical across engines).
import { applyFilter } from '@/lib/templating/render';
// The SHARED conditional-token seam (the same one legacy and markdoc run), so a
// conditional-LOOKING token can never be dropped as an unknown tag with its
// gated body surviving as prose.
import {
  normalizeConditionalTokens,
  REFUSAL_NOTICE_TEXT,
} from '@/lib/templating/conditionalTokens';

/** Resolve `path | filter:arg | …` through the sandbox (ctx.evaluate), then filters. */
function resolveToken(token: string, ctx: MarkupContext): unknown {
  const [pathPart, ...filterParts] = token.split('|').map((p) => p.trim());
  // SANDBOX BRIDGE: binding values resolve ONLY through ctx.evaluate (safeEvaluate).
  let value = ctx.evaluate({ var: pathPart });
  for (const fp of filterParts) {
    const [fname, arg] = fp.split(':').map((p) => p.trim());
    value = applyFilter(fname, value, arg); // unknown/throwing → unfiltered value
  }
  return value;
}

// ---- thin block parser: text / interpolation / if|unless blocks ----
type TNode =
  | { t: 'text'; v: string }
  | { t: 'out'; token: string }
  | { t: 'cond'; branches: { token?: string; neg?: boolean; body: TNode[] }[] };

const SPLIT = /(\{\{.*?\}\}|\{%.*?%\})/s;

function parseTemplate(input: string): TNode[] {
  const parts = input.split(SPLIT);
  let i = 0;

  function readUntil(closers: string[]): { nodes: TNode[]; closer: string } {
    const nodes: TNode[] = [];
    while (i < parts.length) {
      const part = parts[i];
      if (part === '' || part === undefined) {
        i++;
        continue;
      }
      if (part.startsWith('{{')) {
        nodes.push({ t: 'out', token: part.slice(2, -2).trim() });
        i++;
        continue;
      }
      if (part.startsWith('{%')) {
        const tag = part.slice(2, -2).trim();
        const [kw, ...rest] = tag.split(/\s+/);
        if (closers.includes(kw)) {
          i++;
          return { nodes, closer: kw };
        }
        if (kw === 'if' || kw === 'unless') {
          i++;
          type Branch = { token?: string; neg?: boolean; body: TNode[] };
          const branches: Branch[] = [];
          let cur: Branch = { token: rest.join(' '), neg: kw === 'unless', body: [] };
          let res = readUntil(['elsif', 'else', 'endif', 'endunless']);
          cur.body = res.nodes;
          branches.push(cur);
          while (res.closer === 'elsif' || res.closer === 'else') {
            const isElse = res.closer === 'else';
            const prevTag = parts[i - 1].slice(2, -2).trim().split(/\s+/);
            cur = { token: isElse ? undefined : prevTag.slice(1).join(' '), neg: false, body: [] };
            res = readUntil(['elsif', 'else', 'endif', 'endunless']);
            cur.body = res.nodes;
            branches.push(cur);
          }
          nodes.push({ t: 'cond', branches });
          continue;
        }
        // unknown tag → drop it safely (fail closed)
        i++;
        continue;
      }
      nodes.push({ t: 'text', v: part });
      i++;
    }
    return { nodes, closer: '' };
  }

  return readUntil([]).nodes;
}

function renderTemplate(nodes: TNode[], ctx: MarkupContext): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') {
      out += n.v;
    } else if (n.t === 'out') {
      const v = resolveToken(n.token, ctx);
      // ESCAPE-THEN-RENDER: a value can never inject markup. ctx.escape BEFORE markdown.
      out += ctx.escape(v === undefined || v === null ? '' : String(v));
    } else {
      for (const b of n.branches) {
        const cond =
          b.token === undefined
            ? true // else
            : (() => {
                // SANDBOX BRIDGE: conditions resolve ONLY through ctx.evaluate + ctx.truthy.
                const ref = { var: b.token };
                // NEGATING branch (`{% unless %}`) fails CLOSED on an
                // UNRESOLVABLE reference — otherwise the negation inverts the
                // fail-closed default and a typo (or a `$`-sigiled token this
                // engine cannot read) REVEALS the gated body. A resolvable-but-
                // falsy binding (`false`/`0`/`''`) still shows, as `unless` means.
                if (b.neg && !ctx.varsResolve(ref)) return false;
                const t = ctx.truthy(ctx.evaluate(ref));
                return b.neg ? !t : t;
              })();
        if (cond) {
          out += renderTemplate(b.body, ctx);
          break;
        }
      }
    }
  }
  return out;
}

/** Resolve `{{ }}` / `{% if %}` against the sandbox → a markdown string (values escaped).
 *  Runs the shared conditional-token seam first (normalise `{%- if x -%}`,
 *  refuse a mis-cased keyword) — see @/lib/templating/conditionalTokens. */
function applyTemplate(source: string, ctx: MarkupContext): string {
  if (!source || (!source.includes('{{') && !source.includes('{%'))) return source;
  const scan = normalizeConditionalTokens(source);
  if (!scan.ok) return REFUSAL_NOTICE_TEXT; // fail closed, visibly
  return renderTemplate(parseTemplate(scan.source), ctx);
}

// ---- hast allow-list (strip the unknown; fail closed) ----
// Standard markdown + GFM + wiki-link (<a>) output tags. Anything else is
// UNWRAPPED (its pruned content is kept, the unexpected wrapper is dropped) so
// no structural surprise reaches the sink. DOMPurify (ctx.sanitize) is the
// authoritative final allow-list; this is defense-in-depth at the AST.
// The list is GROUPED BY CATEGORY on purpose — an allow-list is reviewed by
// category, and prettier's one-tag-per-line (52 lines) makes that review harder,
// not easier. Held exactly as authored:
// prettier-ignore
const ALLOWED_TAGS = new Set<string>([
  'p',
  'br',
  'hr',
  'a',
  'em',
  'strong',
  'b',
  'i',
  'u',
  'del',
  's',
  'mark',
  'code',
  'pre',
  'kbd',
  'samp',
  'var',
  'blockquote',
  'q',
  'cite',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'img',
  'figure',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'sup',
  'sub',
  'span',
  'section',
  'abbr',
  'input', // input = GFM task-list checkbox
]);

function pruneChildren(children: RootContent[]): RootContent[] {
  const out: RootContent[] = [];
  for (const child of children) {
    if (child.type === 'element') {
      const kept = pruneChildren(child.children as RootContent[]);
      if (ALLOWED_TAGS.has(child.tagName)) {
        child.children = kept as ElementContent[];
        out.push(child);
      } else {
        // strip the unknown wrapper, keep its (already-pruned) content
        out.push(...kept);
      }
    } else {
      out.push(child);
    }
  }
  return out;
}

/** rehype plugin: prune the hast tree to the element allow-list. */
function rehypeAllowList() {
  return (tree: Root): void => {
    tree.children = pruneChildren(tree.children) as Element['children'];
  };
}

// ---- pinned unified pipeline (parsing + structure ONLY; built once, reusable) ----
const processor = unified()
  .use(remarkParse)
  .use(remarkWikiLink, { aliasDivider: '|' }) // Obsidian-style [[Page|Alias]]
  .use(remarkRehype, {
    handlers: {
      html: (_state, node) => {
        const svg = sanitizeStandaloneSvg(node.value);
        return svg ? { type: 'raw', value: svg } : undefined;
      },
    },
  })
  .use(rehypeAllowList)
  // The custom html handler supplies the only raw nodes, after sanitizing them.
  .use(rehypeStringify, { allowDangerousHtml: true });

export const remarkParser: MarkupParser = {
  id: 'remark',
  render(source, ctx) {
    // 1. THIN pass: bindings/conditions → sandbox (ctx), values escaped → markdown.
    const markdown = applyTemplate(source, ctx);
    // 2. remark/unified: markdown structure + [[ ]] wiki links → HTML.
    const html = String(processor.processSync(markdown));
    // 3. Fail-closed DOMPurify sink — the FINAL step, never bypassed.
    return ctx.sanitize(html);
  },
};
