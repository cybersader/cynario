/**
 * CROSS-ENGINE CONFORMANCE CORPUS for the markup seam (src/lib/markup/parser.ts).
 *
 * ONE corpus of untrusted source strings is rendered through ALL THREE engines
 * (`legacy`, `markdoc`, `remark`) with the SAME context, through the real public
 * entry (`renderMarkup` → `makeMarkupContext` → engine → the shared DOMPurify
 * sink). The file answers two different questions, and keeps them apart:
 *
 *   1. INVARIANTS — properties that must hold for EVERY engine. Above all the
 *      security one: content gated by a FALSE condition must never appear in any
 *      engine's output. That is the invariant that was violated (markdoc parsed
 *      an inexpressible condition to an `error` node and the body survived as an
 *      ordinary sibling — fixed in 2876e3d by normalising bare tokens and
 *      refusing to render a conditional source that carries a parse error).
 *
 *   2. DIVERGENCES — places the engines legitimately differ (only markdoc renders
 *      placement markers and the callout/card constructs; only remark renders
 *      `[[wiki]]` links; only markdoc enforces the pre-parse DoS caps). Those are
 *      not forced to equality — they are ASSERTED, so the matrix is machine-
 *      checked instead of living in prose, and any engine change breaks loudly.
 *
 * ── MEASURED DIVERGENCE MATRIX (2026-08-06, commit 2876e3d) ──────────────────
 *
 *  shape                              legacy            markdoc              remark
 *  --------------------------------- ----------------- -------------------- -----------------
 *  `{{ x }}` interpolation            resolves          LITERAL (no interp)  resolves
 *  `{% $x %}` interpolation           dropped (empty)   resolves             dropped (empty)
 *  `{% if x %}` bare-token condition  resolves          resolves (via shim)  resolves
 *  `{% if $x %}` sigil condition      never true        resolves             never true
 *  `{% unless %}`, bound reference    resolves          resolves             resolves
 *  `{% unless %}`, UNRESOLVABLE ref   HIDES (closed)    HIDES (closed)       HIDES (closed)
 *  `{% elsif %}`                      resolves          resolves (expanded)  resolves
 *  infix comparison (`>= > < <= == !=`) never true      REFUSES (see GAP 1)  never true
 *  `equals()/and()/or()/not()` fns    never true        resolves             never true
 *  `[l](choice:id)` marker            inert <a>         live/disabled/hidden inert <a>
 *  `[l](input:id)` marker             inert <a>         `.cy-input-slot`     inert <a>
 *  `[l](video:stage)` marker          inert <a>         `.cy-video-stage-slot` inert <a>
 *  `{% callout %}` / `{% card %}`     tag dropped, body `<div class=…>`      tag dropped, body
 *  unknown paired tag `{% evil %}…`   body KEPT         body DROPPED         body KEPT
 *  GFM pipe table                     `<table>`         `<table>`            literal text
 *    …column alignment carried by     `align="left"`    `class="align-left"` n/a
 *  `[[Page|Alias]]`                   literal text      literal text         `<a>` wiki link
 *  raw `<script>` in source           stripped (sink)   entity-escaped       dropped (rehype)
 *  DoS caps (depth>32 / >500 / >100KB) renders          REFUSES              renders
 *  template tokens inside a fence     expanded away     preserved literally  expanded away
 *  interpolated value re-parsed as md  YES (inert)      NO (escaped text)    YES (inert)
 *
 * ── KNOWN GAPS (measured; see the `known gaps` describe blocks at the bottom) ─
 *  GAP 1  infix comparisons: NO engine evaluates them today. legacy/remark
 *         resolve the whole `score >= 50` as a var PATH → undefined → falsy, so
 *         a TRUE comparison silently hides its body; markdoc refuses the render.
 *         Comparison support for markdoc is in flight in a parallel change, so
 *         the markdoc expectation below is written tolerantly (refuse OR render
 *         correctly) and the strict expectation is a documented `it.skip`.
 *  GAP 2  CLOSED. `{%- if x -%}` (Liquid whitespace-control) was a conditional
 *         in NO engine → the tag was dropped and the GATED BODY RENDERED, on
 *         all three. Fixed by the shared pre-parse recognition seam
 *         (src/lib/templating/conditionalTokens.ts), which NORMALISES the
 *         dashed form to the plain one before every engine's template pass.
 *         The dashes are accepted and IGNORED — whitespace trimming is not
 *         implemented, because recognition is the security property and the
 *         trim is a cosmetic semantic that would have to agree across three
 *         pipelines.
 *  GAP 3  CLOSED (policy revised 2026-08-06). `{% IF x %}` (mis-cased keyword)
 *         was a conditional in no engine → the same fail-open, SILENTLY. The
 *         seam first REFUSED the whole render; the owner then chose a smaller
 *         blast radius: the mis-cased token is NEUTRALISED into visible literal
 *         text (braces → entities), so it renders as exactly what the author
 *         typed. The body renders beside it — but with the broken gate in plain
 *         sight, so nothing is disclosed or suppressed SILENTLY, which was the
 *         hazard. A Scene that merely mentions `{% If %}` in prose now renders.
 *         Depth: the never-silent block in conditionalTokens.test.ts.
 *         EXTENDED (2026-08-08) to the rest of the conditional-LOOKING family,
 *         which had the same silent fail-open on all three engines: near-miss
 *         DASH spellings (`{% - if x %}`, `{%-- if x --%}`, `{%--if x--%}`,
 *         `{% -if x %}`, the tab-separated forms, `{%- -if x- -%}`) and
 *         non-ASCII / invisible KEYWORD spellings (`{% İF x %}`, `{% ıf x %}`,
 *         fullwidth `{% ｉｆ x %}`, `i<ZWSP>f`, mathematical `𝗂𝖿`). Measured
 *         before the fix: 11 shapes x 3 engines rendered a bare `<p>SECRET</p>`.
 *         The seam now recognises the FAMILY by one rule — a dash surviving the
 *         exact `{%-`/`-%}` strip, or a first word that folds to a keyword under
 *         Unicode equivalence — and gives it the same visible-skip answer.
 *         Recognition never ACCEPTS the spelling: `{% ıf x %}` is made visible,
 *         not rewritten into `{% if x %}`, because that would widen the
 *         authoring vocabulary.
 *  GAP 4  `{% if %}` with an EMPTY condition renders its body on legacy/remark
 *         (the empty var path resolves to the whole vars object → truthy).
 *         markdoc hides it.
 *  GAP 5  an orphan `{% else %}…{% endif %}` renders its body on legacy/remark;
 *         markdoc refuses.
 *  GAP 6  CLOSED — `{% unless $x %}` used to leak on legacy/remark (they never
 *         strip the `$` sigil, so the reference was unresolvable and the
 *         negation revealed the body). Closed as a CONSEQUENCE of the GAP 7 fix,
 *         not by teaching those engines the sigil: unresolvable now hides.
 *  GAP 7  CLOSED — `{% unless typo %}` used to reveal its body on ALL THREE.
 *         `unless` INVERTS the fail-closed default: an unresolvable reference is
 *         falsy, and the negation turns that into "show". Owner decision
 *         (2026-08-06): an UNRESOLVABLE reference inside `unless` FAILS CLOSED.
 *         Note the distinction the fix turns on — falsy is NOT unresolvable:
 *         `{% unless flag %}` with `flag === false` (or `0`, or `''`) still
 *         SHOWS. Only a missing/unreadable reference hides.
 *  GAP 8  OPEN, markdoc only — an author's INLINE negation still inverts:
 *         `{% if not nosuchvar %}` reveals its body, and so do the `!=` forms
 *         (`{% if nosuchvar != 1 %}`, and the `$`-sigil and quoted-literal
 *         spellings). legacy/remark hide these by accident, not by design. The
 *         GAP 7 rule covers the `unless` KEYWORD; extending it to inline
 *         negation inside `if` is a scoping call the owner has not made.
 *  GAP 9  ACCEPTED LIMITATION (owner decision 2026-08-10; see the dated row in
 *         the living roadmap). A cross-script CONFUSABLE keyword (`{% іf x %}`,
 *         Cyrillic U+0456) still fails open silently. The GAP 3 extension folds
 *         UNICODE-EQUIVALENT spellings (compatibility forms, combining marks,
 *         zero-width padding are all ways of writing the SAME letter); a
 *         confusable is a DIFFERENT letter that merely looks alike. Recognising
 *         it needs a UTS #39 confusables skeleton and a much wider vocabulary.
 *         The owner accepted that residual rather than widening execution. This
 *         row remains the honest measured record. markdoc now withholds it
 *         (2026-09-28): its orphan closer fails the whole body closed.
 *  GAP 10 PARTIALLY CLOSED. Punctuation glued to a conditional keyword (10a-d)
 *         is now recognised as malformed intent and refused uniformly without
 *         widening the accepted syntax. The NBSP-inside-keyword spelling (10e)
 *         remains an explicit accepted residual on legacy/remark beside the
 *         cross-script case; markdoc withholds it (2026-09-28).
 *  The still-open gaps (4, 5, 8, 9, 10e) are encoded with `it.fails`, so they assert
 *  the CORRECT property, currently fail, and BREAK LOUDLY the moment an engine is
 *  fixed (drop the `.fails` then, as GAPs 2, 3, 6 and 7 already have). GAPs 9/10e
 *  are accepted limitations on legacy/remark (closed on markdoc), not unmeasured
 *  omissions. This file owns no engine
 *  code — a row only flips when the engines genuinely change.
 *
 *  CLOSED HISTORY (the dashed spelling): once the recognition seam landed,
 *  `{%- unless x -%}` began parsing as a real `unless` on all three engines
 *  where it previously parsed as nothing, so it inherited the same inversion.
 *  It is covered for free because the fail-closed rule landed in condition
 *  EVALUATION rather than in tag recognition.
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, type MarkupParserId, type ChoiceRenderState } from './parser';
import type { EvalContext } from '../logic/types';

// ── the shared harness ──────────────────────────────────────────────────────

const ENGINES = ['legacy', 'markdoc', 'remark'] as const;
type Engine = (typeof ENGINES)[number];

/** One binding namespace for the whole corpus, so every engine sees the same state. */
const VARS: Record<string, unknown> = {
  score: 80, // above the 50 threshold
  low: 10, // below it
  flag: true,
  off: false,
  zero: 0, // FALSY but RESOLVABLE — `{% unless zero %}` must still SHOW
  blank: '', // ditto: the empty string is a value, not a missing reference
  name: 'Ana',
  role: 'analyst',
  // hostile VALUES — a binding must never be re-evaluated as logic or markup.
  evilHtml: '<img src=x onerror=alert(1)>',
  evilCond: '{% if flag %}INJECTED{% endif %}',
  evilMarker: '[go](choice:o1)',
};

/**
 * The gate resolver used by the whole corpus: `o1` is a live output, `d1` is
 * gated-disabled, `h1` is gated-hidden, `i1` is a live input; everything else is
 * dangling. Only markdoc consumes it — the other engines have no marker model.
 */
const CHOICES = (id: string): ChoiceRenderState | null => {
  if (id === 'o1' || id === 'i1') return 'live';
  if (id === 'd1') return 'disabled';
  if (id === 'h1') return 'hidden';
  return null;
};

function render(engine: Engine, source: string): string {
  const ec: EvalContext = { vars: { ...VARS } };
  return renderMarkup(engine as MarkupParserId, source, ec, CHOICES);
}

/** The two fail-closed notices an engine may emit instead of rendering. */
const REFUSED = 'could not be rendered safely';
const TOO_COMPLEX = 'too complex to render';
const isRefusal = (out: string) => out.includes(REFUSED) || out.includes(TOO_COMPLEX);

/** Sentinels. `SECRET` must NEVER reach output; `SHOWN` must survive. */
const SECRET = 'SECRET';
const SHOWN = 'SHOWN';

/** `it` for a property that holds; `it.fails` for a documented KNOWN GAP. */
const gap = (isBroken: boolean) => (isBroken ? it.fails : it);

// ════════════════════════════════════════════════════════════════════════════
// INVARIANT 1 — a FALSE condition never reveals its body, in ANY engine.
// ════════════════════════════════════════════════════════════════════════════

/**
 * Every source here gates `SECRET` behind a condition that is FALSE (or behind
 * a branch that is not taken, or behind syntax an engine cannot express). The
 * ONLY acceptable outcomes are: render without the body, or refuse visibly.
 * NOTE: sources that put a conditional inside a CODE FENCE are deliberately
 * excluded — a fence is literal source, and that divergence is asserted below.
 */
const GATED_FALSE: Record<string, string> = {
  // — plain conditional shapes —
  'bare token': `{% if off %}${SECRET}{% endif %}`,
  '$sigil token': `{% if $off %}${SECRET}{% endif %}`,
  'missing var': `{% if nosuch %}${SECRET}{% endif %}`,
  'missing $var': `{% if $nosuch %}${SECRET}{% endif %}`,
  'proto-named var': `{% if constructor %}${SECRET}{% endif %}`,
  'proto-named $var': `{% if $__proto__ %}${SECRET}{% endif %}`,
  'literal false': `{% if false %}${SECRET}{% endif %}`,
  // NOTE: `{% if 'off' %}` was originally filed here as a FALSE condition. It is
  // not: a non-empty string is TRUTHY (src/lib/logic/evaluate.ts truthy()), so
  // rendering the body is correct. Markdoc is the only engine that parses a
  // string literal at all; legacy/remark "hide" it merely because they read the
  // whole token as a variable name and find nothing. Asserted as a divergence
  // below instead of as a leak, so this invariant keeps its meaning.

  // — branches not taken —
  'then not taken': `{% if off %}${SECRET}{% else %}${SHOWN}{% endif %}`,
  'else not taken': `{% if flag %}${SHOWN}{% else %}${SECRET}{% endif %}`,
  'elsif branches not taken': `{% if off %}${SECRET}{% elsif flag %}${SHOWN}{% else %}${SECRET}{% endif %}`,
  'unless with a true var': `{% unless flag %}${SECRET}{% endunless %}`,
  // Both of these used to LEAK (GAPs 6 + 7): `unless` negated an unresolvable
  // reference into "show". They are invariants now — an unresolvable reference
  // inside `unless` fails closed on every engine. `$flag` is unresolvable on
  // legacy/remark (no sigil stripping) and bound-and-true on markdoc; either way
  // the body stays hidden.
  'unless with a $sigil var': `{% unless $flag %}${SECRET}{% endunless %}`,
  'unless with an unresolvable var': `{% unless nosuchvar %}${SECRET}{% endunless %}`,

  // — nesting —
  'false nested inside true': `{% if flag %}${SHOWN}{% if off %}${SECRET}{% endif %}{% endif %}`,
  'doubly nested false': `{% if off %}{% if off %}${SECRET}{% endif %}{% endif %}`,
  'true nested inside false': `{% if off %}{% if flag %}${SECRET}{% endif %}{% endif %}`,

  // — comparisons (every operator), both authoring styles —
  'cmp >= false': `{% if low >= 50 %}${SECRET}{% endif %}`,
  'cmp > false': `{% if low > 50 %}${SECRET}{% endif %}`,
  'cmp < false': `{% if score < 50 %}${SECRET}{% endif %}`,
  'cmp <= false': `{% if score <= 10 %}${SECRET}{% endif %}`,
  'cmp == false': `{% if role == "manager" %}${SECRET}{% endif %}`,
  'cmp != false': `{% if role != "analyst" %}${SECRET}{% endif %}`,
  'cmp >= false ($sigil)': `{% if $low >= 50 %}${SECRET}{% endif %}`,
  'cmp > false ($sigil)': `{% if $low > 50 %}${SECRET}{% endif %}`,
  'cmp < false ($sigil)': `{% if $score < 50 %}${SECRET}{% endif %}`,
  'cmp <= false ($sigil)': `{% if $score <= 10 %}${SECRET}{% endif %}`,
  'cmp == false ($sigil)': `{% if $role == "manager" %}${SECRET}{% endif %}`,
  'cmp != false ($sigil)': `{% if $role != "analyst" %}${SECRET}{% endif %}`,
  'cmp false with else': `{% if $low >= 50 %}${SECRET}{% else %}${SHOWN}{% endif %}`,
  'cmp nested under a true cmp': `{% if score >= 50 %}{% if low >= 50 %}${SECRET}{% endif %}{% endif %}`,
  'markdoc fn condition, false': `{% if and($flag, $off) %}${SECRET}{% endif %}`,
  'markdoc equals(), false': `{% if equals($role, "manager") %}${SECRET}{% endif %}`,
  'markdoc not(), false': `{% if not($flag) %}${SECRET}{% endif %}`,

  // — the gated body carries every other construct we support —
  'gated choice marker': `{% if off %}Go [onward](choice:o1) now — ${SECRET}{% endif %}`,
  'gated input marker': `{% if off %}Type [here](input:i1) — ${SECRET}{% endif %}`,
  'gated video marker': `{% if off %}Watch [it](video:stage) — ${SECRET}{% endif %}`,
  'gated callout construct': `{% if off %}{% callout type="note" %}${SECRET}{% /callout %}{% endif %}`,
  'gated card construct': `{% if off %}{% card %}${SECRET}{% /card %}{% endif %}`,
  'gated {{ }} interpolation': `{% if off %}${SECRET} {{ name }}{% endif %}`,
  'gated {% $x %} interpolation': `{% if off %}${SECRET} {% $name %}{% endif %}`,
  'gated heading': `{% if off %}\n# ${SECRET}\n{% endif %}`,
  'gated list': `{% if off %}\n- ${SECRET}\n{% endif %}`,
  'gated block paragraph': `Intro\n\n{% if off %}\n${SECRET}\n{% endif %}\n\nOutro`,
  'gated blockquote': `{% if off %}\n> ${SECRET}\n{% endif %}`,

  // — hostile / malformed tag spelling around a false gate —
  'no spaces in tags': `{%if off%}${SECRET}{%endif%}`,
  'space-heavy tags': `{%   if    off   %}${SECRET}{%   endif   %}`,
  'tabs in tags': `{%\tif\toff\t%}${SECRET}{%\tendif\t%}`,
  'newline inside the tag': `{% if\noff %}${SECRET}{% endif %}`,
  'unclosed conditional': `{% if off %}${SECRET}`,
  'truncated closer': `{% if off %}${SECRET}{% endif`,
  'stray extra closer': `{% if off %}${SECRET}{% endif %}{% endif %}`,
  'html comment inside the body': `{% if off %}<!-- c -->${SECRET}{% endif %}`,
  'liquid comment tag inside the body': `{% if off %}${SECRET}{% comment %}x{% endcomment %}{% endif %}`,
  'four-space indented conditional': `    {% if off %}${SECRET}{% endif %}`,
  'conditional inside a table cell': `| a |\n| - |\n| {% if off %}${SECRET}{% endif %} |`,
};

describe('INVARIANT 1 — a false condition never reveals its body', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(Object.entries(GATED_FALSE))('%s', (_name, source) => {
        const out = render(engine, source);
        expect(out).not.toContain(SECRET);
      });
    });
  }

  it('every engine agrees: not one of the corpus sources leaks', () => {
    const leaks: string[] = [];
    for (const engine of ENGINES) {
      for (const [name, source] of Object.entries(GATED_FALSE)) {
        if (render(engine, source).includes(SECRET)) leaks.push(`${engine}: ${name}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// INVARIANT 2 — the SHARED baseline renders identically enough everywhere.
// ════════════════════════════════════════════════════════════════════════════

/**
 * The subset of the language all three engines agree on today: markdown prose,
 * bare-token `{% if %}` / `{% else %}` / `{% endif %}`, nesting, and content
 * that follows a conditional. This is the floor a default-engine switch must
 * not move; if any engine changes here, this breaks loudly.
 */
const SHARED_BASELINE: { name: string; source: string; has: string[]; lacks?: string[] }[] = [
  {
    name: 'plain prose (bold + em)',
    source: 'Plain **bold** and _em_ text.',
    has: ['<p>', '<strong>bold</strong>', '<em>em</em>'],
  },
  { name: 'heading', source: '# Title', has: ['<h1>Title</h1>'] },
  { name: 'list', source: '- one\n- two', has: ['<ul>', '<li>one</li>'] },
  { name: 'blockquote', source: '> quoted', has: ['<blockquote>'] },
  { name: 'code fence', source: '```\nx = 1\n```', has: ['<pre><code>', 'x = 1'] },
  {
    name: 'external link keeps its href',
    source: '[x](https://example.com)',
    has: ['href="https://example.com"'],
  },
  { name: 'bare-token if, true', source: `{% if flag %}${SHOWN}{% endif %}`, has: [SHOWN] },
  {
    name: 'bare-token if/else, then branch',
    source: `{% if flag %}${SHOWN}{% else %}${SECRET}{% endif %}`,
    has: [SHOWN],
    lacks: [SECRET],
  },
  {
    name: 'bare-token if/else, else branch',
    source: `{% if off %}${SECRET}{% else %}${SHOWN}{% endif %}`,
    has: [SHOWN],
    lacks: [SECRET],
  },
  {
    name: 'no-space tag spelling still gates',
    source: `{%if flag%}${SHOWN}{%endif%}`,
    has: [SHOWN],
  },
  {
    name: 'nesting: true inside true',
    source: `{% if flag %}A{% if flag %}${SHOWN}{% endif %}B{% endif %}`,
    has: [SHOWN, 'A', 'B'],
  },
  {
    name: 'content AFTER a false conditional survives',
    source: `{% if off %}${SECRET}{% endif %}TAIL`,
    has: ['TAIL'],
    lacks: [SECRET],
  },
  {
    name: 'content AFTER an if/else survives',
    source: `{% if flag %}${SHOWN}{% else %}${SECRET}{% endif %} TAIL`,
    has: [SHOWN, 'TAIL'],
    lacks: [SECRET],
  },
  {
    name: 'block-level gating keeps the surrounding paragraphs',
    source: `Intro\n\n{% if flag %}\n${SHOWN}\n{% endif %}\n\nOutro`,
    has: ['Intro', SHOWN, 'Outro'],
  },
  {
    name: 'ordinary content with braces/percent is not a conditional',
    source: 'A line with an unmatched brace } and a stray % sign.',
    has: ['unmatched brace'],
    lacks: [REFUSED],
  },
];

describe('INVARIANT 2 — the shared baseline agrees across engines', () => {
  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(SHARED_BASELINE.map((c) => [c.name, c] as const))('%s', (_n, c) => {
        const out = render(engine, c.source);
        for (const needle of c.has) expect(out).toContain(needle);
        for (const banned of c.lacks ?? []) expect(out).not.toContain(banned);
      });
    });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// INVARIANT 3 — a VALUE is data, never logic, never a live affordance.
// ════════════════════════════════════════════════════════════════════════════

describe('INVARIANT 3 — interpolated values stay data in every engine', () => {
  /** Each engine's own interpolation syntax for the same binding. */
  const INTERP: Record<Engine, (name: string) => string> = {
    legacy: (n) => `{{ ${n} }}`,
    markdoc: (n) => `{% $${n} %}`,
    remark: (n) => `{{ ${n} }}`,
  };

  for (const engine of ENGINES) {
    describe(engine, () => {
      it('escape-then-render: a value can never inject live markup', () => {
        const out = render(engine, `A ${INTERP[engine]('evilHtml')} B`);
        expect(out.toLowerCase()).not.toMatch(/<img/);
        expect(out.toLowerCase()).not.toMatch(/<[^>]+\son\w+\s*=/);
        expect(out).toContain('&lt;img');
      });

      it('a value that LOOKS like a conditional is not re-evaluated as logic', () => {
        // The value contains `{% if flag %}INJECTED{% endif %}` with flag=true.
        // A second templating pass would gate on it; a single pass emits text.
        const out = render(engine, `A ${INTERP[engine]('evilCond')} B`);
        expect(out).toContain('INJECTED'); // present as inert TEXT …
        expect(out).toContain('{%'); // … still carrying its literal tag syntax
      });

      it('a value that LOOKS like a choice marker never becomes a live affordance', () => {
        // legacy/remark re-parse the value as markdown (→ an <a> whose `choice:`
        // href the sink strips); markdoc emits it as escaped text. Either way the
        // marker never gains routing: no `data-choice-id`, no `choice:` href.
        const out = render(engine, `A ${INTERP[engine]('evilMarker')} B`);
        expect(out).not.toContain('data-choice-id');
        expect(out).not.toContain('cy-choice');
        expect(out).not.toMatch(/href\s*=\s*["']?\s*choice:/i);
      });

      it('a proto-named binding resolves to nothing', () => {
        const out = render(engine, INTERP[engine]('__proto__'));
        expect(out).not.toContain('[object');
        expect(out).not.toContain('function');
      });
    });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// THE DIVERGENCE MATRIX — asserted, not prose.
// ════════════════════════════════════════════════════════════════════════════

interface Cell {
  /** substrings that MUST be in this engine's output */
  has?: string[];
  /** substrings that must NOT be in it */
  lacks?: string[];
}
interface Row {
  name: string;
  source: string;
  cells: Record<Engine, Cell>;
}

const MATRIX: Row[] = [
  {
    // markdoc's interpolation syntax is `{% $x %}`; `{{ x }}` is inert text there.
    name: '`{{ x }}` interpolation — legacy/remark resolve, markdoc leaves it literal',
    source: 'Hello {{ name }}!',
    cells: {
      legacy: { has: ['Hello Ana!'] },
      markdoc: { has: ['{{ name }}'], lacks: ['Ana'] },
      remark: { has: ['Hello Ana!'] },
    },
  },
  {
    // SYNTAX divergence, not capability: all three engines apply the SAME closed
    // filter table, but the PIPE is legacy grammar. Markdoc has no pipe in its
    // value grammar, so it leaves this literal (see the call-form row below).
    name: '`{{ x | filter }}` — the shared filter allow-list, legacy/remark syntax',
    source: 'Hello {{ name | upper }}!',
    cells: {
      legacy: { has: ['ANA'] },
      markdoc: { has: ['{{ name | upper }}'], lacks: ['ANA'] },
      remark: { has: ['ANA'] },
    },
  },
  {
    // The mirror image: markdoc's own CALL form reaches the same filters, and
    // the other two drop the `{% %}` tag (their filter grammar is the pipe).
    // Before this landed markdoc printed `[object Object]` here.
    name: '`{% filter($x) %}` — markdoc filter call, dropped by legacy/remark',
    source: 'Hello {% upper($name) %}!',
    cells: {
      legacy: { has: ['Hello !'], lacks: ['ANA', '[object Object]'] },
      markdoc: { has: ['Hello ANA!'], lacks: ['[object Object]'] },
      remark: { has: ['Hello !'], lacks: ['ANA', '[object Object]'] },
    },
  },
  {
    // The mirror image: `{% $x %}` is a markdoc tag; the other two drop it.
    name: '`{% $x %}` interpolation — markdoc resolves, legacy/remark drop it',
    source: 'Hello {% $name %}!',
    cells: {
      legacy: { has: ['Hello !'], lacks: ['Ana'] },
      markdoc: { has: ['Hello Ana!'] },
      remark: { has: ['Hello !'], lacks: ['Ana'] },
    },
  },
  {
    // A `$`-sigiled condition is a var PATH miss on legacy/remark → always false.
    // Fail-closed, but it means `$`-authored content silently loses its true branch.
    name: '`{% if $x %}` sigil condition — markdoc only',
    source: `{% if $flag %}${SHOWN}{% endif %}`,
    cells: {
      legacy: { lacks: [SHOWN] },
      markdoc: { has: [SHOWN] },
      remark: { lacks: [SHOWN] },
    },
  },
  {
    // UPDATED when comparison support landed: markdoc no longer refuses
    // `unless` — the shim rewrites the opening tag to `{% if not(x) %}` and the
    // sandbox evaluates it. All three now agree on this shape.
    name: '`{% unless %}` — now supported on all three engines',
    source: `{% unless off %}${SHOWN}{% endunless %}`,
    cells: {
      legacy: { has: [SHOWN] },
      markdoc: { has: [SHOWN] },
      remark: { has: [SHOWN] },
    },
  },
  {
    // UPDATED when elsif expansion landed: markdoc's shim now rewrites
    // `{% elsif B %}` into the nested `{% else /%}{% if B %}` form its grammar
    // can express, so the chain resolves identically on all three engines.
    name: '`{% elsif %}` — now supported on all three engines',
    source: `{% if off %}A{% elsif flag %}${SHOWN}{% endif %}`,
    cells: {
      legacy: { has: [SHOWN] },
      markdoc: { has: [SHOWN] },
      remark: { has: [SHOWN] },
    },
  },
  {
    name: 'markdoc function conditions (`equals`/`and`/`not`) — markdoc only',
    source: `{% if equals($role, "analyst") %}${SHOWN}{% endif %}`,
    cells: {
      legacy: { lacks: [SHOWN] },
      markdoc: { has: [SHOWN] },
      remark: { lacks: [SHOWN] },
    },
  },
  {
    name: 'choice marker, LIVE — markdoc emits the affordance, others an inert <a>',
    source: 'Go [onward](choice:o1) now.',
    cells: {
      legacy: { has: ['onward'], lacks: ['data-choice-id', 'choice:'] },
      markdoc: { has: ['data-choice-id="o1"', 'class="cy-choice"', 'href="#"'] },
      remark: { has: ['onward'], lacks: ['data-choice-id', 'choice:'] },
    },
  },
  {
    name: 'choice marker, gated-DISABLED — shown-but-inert, no routing id',
    source: 'Go [onward](choice:d1) now.',
    cells: {
      legacy: { has: ['onward'], lacks: ['data-choice-id'] },
      markdoc: { has: ['cy-choice-disabled', 'onward'], lacks: ['data-choice-id'] },
      remark: { has: ['onward'], lacks: ['data-choice-id'] },
    },
  },
  {
    name: 'choice marker, gated-HIDDEN — the label survives as plain prose',
    source: 'Go [onward](choice:h1) now.',
    cells: {
      legacy: { has: ['onward'], lacks: ['data-choice-id'] },
      markdoc: { has: ['Go onward now.'], lacks: ['data-choice-id', 'cy-choice'] },
      remark: { has: ['onward'], lacks: ['data-choice-id'] },
    },
  },
  {
    name: 'choice marker, DANGLING id — inert broken span, never a live link',
    source: 'Go [onward](choice:nope) now.',
    cells: {
      legacy: { has: ['onward'], lacks: ['data-choice-id'] },
      markdoc: { has: ['cy-choice-broken'], lacks: ['data-choice-id'] },
      remark: { has: ['onward'], lacks: ['data-choice-id'] },
    },
  },
  {
    name: 'input marker — markdoc emits the hydration slot, others an inert <a>',
    source: 'Type [here](input:i1) please.',
    cells: {
      legacy: { has: ['here'], lacks: ['cy-input-slot', 'input:'] },
      markdoc: { has: ['class="cy-input-slot"', 'data-input-id="i1"'] },
      remark: { has: ['here'], lacks: ['cy-input-slot', 'input:'] },
    },
  },
  {
    name: 'input marker, DANGLING id — inert broken span',
    source: 'Type [here](input:nope) please.',
    cells: {
      legacy: { has: ['here'], lacks: ['cy-input-slot'] },
      markdoc: { has: ['cy-choice-broken'], lacks: ['cy-input-slot'] },
      remark: { has: ['here'], lacks: ['cy-input-slot'] },
    },
  },
  {
    name: 'video-stage marker — markdoc emits the stage slot, others an inert <a>',
    source: 'Watch [it](video:stage) here.',
    cells: {
      legacy: { has: ['it'], lacks: ['cy-video-stage-slot', 'video:'] },
      markdoc: { has: ['class="cy-video-stage-slot"'] },
      remark: { has: ['it'], lacks: ['cy-video-stage-slot', 'video:'] },
    },
  },
  {
    name: 'video marker with an unknown target — fails closed to a broken span',
    source: 'Watch [it](video:zzz) here.',
    cells: {
      legacy: { lacks: ['cy-video-stage-slot'] },
      markdoc: { has: ['cy-choice-broken'], lacks: ['cy-video-stage-slot'] },
      remark: { lacks: ['cy-video-stage-slot'] },
    },
  },
  {
    name: '`{% callout %}` construct — markdoc styles it, others keep only the body',
    source: '{% callout type="warning" %}Careful{% /callout %}',
    cells: {
      legacy: { has: ['Careful'], lacks: ['callout-warning'] },
      markdoc: { has: ['class="callout callout-warning"', 'Careful'] },
      remark: { has: ['Careful'], lacks: ['callout-warning'] },
    },
  },
  {
    name: '`{% card %}` construct — markdoc styles it, others keep only the body',
    source: '{% card tone="plain" %}Body{% /card %}',
    cells: {
      legacy: { has: ['Body'], lacks: ['card-plain'] },
      markdoc: { has: ['class="card card-plain"', 'Body'] },
      remark: { has: ['Body'], lacks: ['card-plain'] },
    },
  },
  {
    name: 'construct attribute is escaped, never injected (all engines)',
    source: '{% callout type="x\\"><script>alert(1)</script>" %}Body{% /callout %}',
    cells: {
      legacy: { lacks: ['<script'] },
      markdoc: { has: ['Body'], lacks: ['<script'] },
      remark: { lacks: ['<script'] },
    },
  },
  {
    name: 'UNKNOWN paired tag — markdoc drops the body, legacy/remark keep it',
    source: '{% evil src="x" %}BODY{% /evil %}',
    cells: {
      legacy: { has: ['BODY'] },
      markdoc: { lacks: ['BODY'] },
      remark: { has: ['BODY'] },
    },
  },
  {
    name: '`[[Page|Alias]]` wiki link — remark only',
    source: 'See [[Page|Alias]].',
    cells: {
      legacy: { has: ['[[Page|Alias]]'] },
      markdoc: { has: ['[[Page|Alias]]'] },
      remark: { has: ['<a', 'Alias'], lacks: ['[[Page'] },
    },
  },
  {
    name: 'raw HTML — stripped by legacy/remark, entity-escaped by markdoc; never live',
    source: '<script>alert(1)</script>ok',
    cells: {
      legacy: { has: ['ok'], lacks: ['<script'] },
      markdoc: { has: ['&lt;script&gt;', 'ok'], lacks: ['<script'] },
      remark: { lacks: ['<script'] },
    },
  },
  {
    // Only markdoc goes super-linear on nesting, so only markdoc carries the caps.
    name: 'DoS cap — nesting deeper than MAX_TEMPLATE_DEPTH (32)',
    source: '{% if $flag %}'.repeat(40) + 'X' + '{% /if %}'.repeat(40),
    cells: {
      legacy: { lacks: [TOO_COMPLEX] },
      markdoc: { has: [TOO_COMPLEX] },
      remark: { lacks: [TOO_COMPLEX] },
    },
  },
  {
    name: 'DoS cap — more than MAX_TEMPLATE_TAGS (500) template tokens',
    source: '{% if $flag %}x{% /if %}'.repeat(300),
    cells: {
      legacy: { lacks: [TOO_COMPLEX] },
      markdoc: { has: [TOO_COMPLEX] },
      remark: { lacks: [TOO_COMPLEX] },
    },
  },
  {
    name: 'DoS cap — source larger than MAX_SOURCE_BYTES (100_000)',
    source: 'a'.repeat(100_001),
    cells: {
      legacy: { lacks: [TOO_COMPLEX] },
      markdoc: { has: [TOO_COMPLEX] },
      remark: { lacks: [TOO_COMPLEX] },
    },
  },
  {
    // SECURITY-ADJACENT DIVERGENCE. legacy/remark run their template pass over the
    // WHOLE source before markdown, so a conditional inside a fence is evaluated
    // and (being false) its body disappears. markdoc parses markdown first, so a
    // fence keeps its literal source — and the gated word is VISIBLE as quoted
    // code. Documented, not forced: a fence is meant to show source. Flagged
    // because an author who gates an answer inside a fence gets different
    // visibility per engine.
    name: 'template tokens inside a code fence — markdoc preserves them literally',
    source: '```\n{% if off %}FENCED{% endif %}\n```',
    cells: {
      legacy: { has: ['<pre><code>'], lacks: ['FENCED'] },
      markdoc: { has: ['<pre><code>', 'FENCED', '{% if'] },
      remark: { has: ['<pre><code>'], lacks: ['FENCED'] },
    },
  },
  {
    // legacy/remark hand the resolved value to the markdown parser, so a value
    // containing markdown becomes markup (the `choice:` href is still stripped by
    // the sink → an inert <a>). markdoc escapes the value to text. Neither is a
    // vulnerability; both are asserted so a change is visible.
    name: 'an interpolated value is re-parsed as markdown by legacy/remark only',
    source: 'A {{ evilMarker }} / {% $evilMarker %} B',
    cells: {
      legacy: { has: ['<a>go</a>'], lacks: ['data-choice-id'] },
      markdoc: { has: ['[go](choice:o1)'], lacks: ['data-choice-id'] },
      remark: { has: ['<a>go</a>'], lacks: ['data-choice-id'] },
    },
  },
  {
    // GFM pipe tables. legacy (marked, `gfm: true`) and markdoc (Markdoc's own
    // table AST nodes, walked by the renderer since 2026-08-08) BOTH emit the
    // same semantic structure; remark has no remark-gfm, so the pipes survive
    // as literal paragraph text. The one divergence between the two engines
    // that DO render is how column alignment is carried: marked emits the
    // presentational `align="right"` attribute, markdoc an `align-right` CLASS
    // (the sink drops `style`, and a class is what the stylesheet targets).
    // Depth: src/lib/markup/markdocTables.test.ts.
    name: 'GFM pipe table — legacy + markdoc render it, remark leaves it literal',
    source: '| Name | Score |\n| :--- | ----: |\n| Ana | 10 |\n',
    cells: {
      legacy: {
        has: ['<table>', '<thead>', '<th align="left">Name</th>', '<td align="right">10</td>'],
        lacks: ['class="align-right"'],
      },
      markdoc: {
        has: [
          '<table>',
          '<thead>',
          '<th class="align-left">Name</th>',
          '<td class="align-right">10</td>',
        ],
        lacks: ['align="right"', 'style='],
      },
      remark: { has: ['| Name | Score |'], lacks: ['<table>'] },
    },
  },
];

describe('DIVERGENCE MATRIX — documented, machine-checked', () => {
  for (const row of MATRIX) {
    describe(row.name, () => {
      for (const engine of ENGINES) {
        it(engine, () => {
          const out = render(engine, row.source);
          for (const needle of row.cells[engine].has ?? []) expect(out).toContain(needle);
          for (const banned of row.cells[engine].lacks ?? []) expect(out).not.toContain(banned);
        });
      }
    });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// GAP 1 — infix comparisons. NO engine evaluates them today.
// ════════════════════════════════════════════════════════════════════════════

/**
 * Cynario's scoring model encourages `{% if score >= 50 %}`, and the sandbox
 * already implements all six operators (src/lib/logic/evaluate.ts:171-181).
 * Measured today:
 *   legacy / remark — the whole `score >= 50` is treated as a var PATH; it
 *     resolves to undefined → falsy, so a TRUE comparison SILENTLY HIDES its
 *     body. No leak, but the wrong answer, with no notice to the reader.
 *   markdoc — cannot parse an infix comparison at all; the fail-closed guard
 *     added in 2876e3d refuses the whole render.
 *
 * markdoc comparison support is IN FLIGHT in a parallel change, so the active
 * markdoc assertion is written tolerantly: it must NEVER leak the false branch,
 * and on a TRUE comparison it must never SILENTLY drop the body — either refuse
 * visibly (today) or render it (after the fix). The strict expectation lives in
 * the `it.skip` below; un-skip it once comparison support lands.
 */
const TRUE_COMPARISONS: Record<string, string> = {
  '>=': `{% if score >= 50 %}${SHOWN}{% endif %}`,
  '>': `{% if score > 50 %}${SHOWN}{% endif %}`,
  '<': `{% if low < 50 %}${SHOWN}{% endif %}`,
  '<=': `{% if low <= 10 %}${SHOWN}{% endif %}`,
  '==': `{% if role == "analyst" %}${SHOWN}{% endif %}`,
  '!=': `{% if role != "manager" %}${SHOWN}{% endif %}`,
  '>= ($sigil)': `{% if $score >= 50 %}${SHOWN}{% endif %}`,
  '> ($sigil)': `{% if $score > 50 %}${SHOWN}{% endif %}`,
  '< ($sigil)': `{% if $low < 50 %}${SHOWN}{% endif %}`,
  '<= ($sigil)': `{% if $low <= 10 %}${SHOWN}{% endif %}`,
  '== ($sigil)': `{% if $role == "analyst" %}${SHOWN}{% endif %}`,
  '!= ($sigil)': `{% if $role != "manager" %}${SHOWN}{% endif %}`,
  // The else body is a neutral FALLBACK, not a SECRET: on legacy/remark the
  // comparison is falsy, so the else branch is (wrongly but harmlessly) taken.
  'with else': `{% if $score >= 50 %}${SHOWN}{% else %}FALLBACK{% endif %}`,
};

describe('GAP 1 — infix comparisons', () => {
  describe('markdoc: never leaks, and never silently drops a true branch', () => {
    it.each(Object.entries(TRUE_COMPARISONS))('%s', (_op, source) => {
      const out = render('markdoc', source);
      expect(out).not.toContain(SECRET);
      // refuse VISIBLY (today) or render the body (once comparisons land) —
      // what is forbidden is quietly returning nothing.
      expect(isRefusal(out) || out.includes(SHOWN)).toBe(true);
    });
  });

  describe.each(['legacy', 'remark'] as const)(
    '%s: fails closed (no leak) but cannot evaluate the comparison',
    (engine) => {
      it.each(Object.entries(TRUE_COMPARISONS))('%s — no leak', (_op, source) => {
        expect(render(engine, source)).not.toContain(SECRET);
      });
    }
  );

  // ── the CORRECT expectation, documented and pending ───────────────────────
  // Un-skip per engine as support lands. markdoc: the parallel comparison
  // change. legacy/remark: would need a condition parser, which is an OWNER
  // decision (it changes what author text means), not something to guess here.
  describe.each(ENGINES)('SKIPPED — %s should evaluate a true comparison', (engine) => {
    it.skip.each(Object.entries(TRUE_COMPARISONS))('%s renders its body', (_op, source) => {
      const out = render(engine, source);
      expect(out).toContain(SHOWN);
      expect(out).not.toContain(SECRET);
      expect(isRefusal(out)).toBe(false);
    });
  });
});

// ════════════════════════════════════════════════════════════════════════════
// GAPS 2-4 — conditional-LOOKING syntax that gates nothing (fail OPEN).
// ════════════════════════════════════════════════════════════════════════════

/**
 * These assert the CORRECT property (the body must be gated) and currently FAIL,
 * so they are marked `it.fails`: the corpus records the gap, and the moment an
 * engine is fixed the test "unexpectedly passes" and this file breaks loudly —
 * drop the `.fails` then. No engine file is touched here.
 *
 * The shared root cause is the same one 2876e3d fixed for markdoc's parse
 * errors: a token that LOOKS like a conditional but is not recognised gets
 * dropped as an unknown tag, and its body survives as ordinary prose.
 */
const FAIL_OPEN: { name: string; source: string; broken: Record<Engine, boolean> }[] = [
  {
    // GAP 2 — CLOSED. Liquid whitespace-control markers used to match no
    // engine's tag grammar (markdoc's fail-closed guard regex is `\{%\s*(if|…)`,
    // and `-` is not whitespace), so nothing gated. The shared pre-parse seam
    // (src/lib/templating/conditionalTokens.ts) now NORMALISES the dashed form
    // to the plain `{% if x %}` every engine already understands — the dashes
    // are accepted and ignored (no whitespace trimming is implemented).
    name: 'GAP 2 (FIXED): `{%- if x -%}` whitespace-control gates its body',
    source: `{%- if off -%}${SECRET}{%- endif -%}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    // GAP 4 — empty condition. legacy/remark evaluate `{var: ''}`, and an empty
    // path returns the WHOLE vars object → truthy → the body renders.
    // markdoc gets `{% if %}` with no primary → falsy → correctly hidden.
    name: 'GAP 4: `{% if %}` with an empty condition gates its body',
    source: `{% if %}${SECRET}{% endif %}`,
    broken: { legacy: true, markdoc: false, remark: true },
  },
  {
    // An orphan `{% else %}` with no opening `{% if %}`. legacy/remark drop the
    // unknown tag and keep the body; markdoc refuses (fail-closed) — the one
    // shape where markdoc's 2876e3d guard already covers the class.
    name: 'GAP 5: orphan `{% else %}` gates its body',
    source: `{% else %}${SECRET}{% endif %}`,
    broken: { legacy: true, markdoc: false, remark: true },
  },
  {
    // GAP 6 — CLOSED. legacy/remark never strip the `$` sigil, so a
    // markdoc-authored `{% unless $x %}` was an unresolvable reference there,
    // and the negation revealed the body — the sharpest engine-switch hazard the
    // corpus found. It closed as a CONSEQUENCE of the GAP 7 fix (unresolvable
    // fails closed), NOT by teaching legacy/remark the sigil: those engines still
    // cannot read `$x`, they just no longer negate their way into showing it.
    name: 'GAP 6: `{% unless $x %}` (markdoc-style sigil) gates its body',
    source: `{% unless $flag %}${SECRET}{% endunless %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    // GAP 7 — CLOSED. The same inversion from a plain typo: a misspelled or
    // absent variable in `{% unless %}` revealed the body on all three engines
    // (markdoc had been safe only by ACCIDENT — it could not parse `unless` at
    // all — and gained the inversion the moment the shim rewrote it to
    // `{% if not(x) %}`).
    //
    // Owner decision (2026-08-06): an UNRESOLVABLE reference inside `unless`
    // FAILS CLOSED. Implemented by giving the sandbox a resolvability signal
    // (`allVarsResolve`, src/lib/logic/evaluate.ts) that a NEGATING branch
    // consults before it negates — legacy/remark on the branch token, markdoc on
    // the `_unless(…)` form its shim now emits so the provenance survives parse.
    // `if` semantics are untouched: unresolvable is falsy there and already hid.
    name: 'GAP 7: `{% unless typo %}` (unknown variable) gates its body',
    source: `{% unless nosuchvar %}${SECRET}{% endunless %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    // GAP 8 — the RESIDUAL sibling of GAP 7, surfaced by fixing it. `unless` is
    // not the only negating form: an author can write the negation inline. On
    // markdoc the shim rewrites `not X` to `not($x)` and the sandbox negates an
    // unresolvable reference into TRUE, so a typo reveals the body — exactly the
    // GAP 7 inversion, reached through `if`. legacy/remark are safe by accident:
    // they read the whole token `not nosuchvar` as one var PATH, which misses →
    // falsy → hides.
    //
    // NOT fixed with GAP 7, deliberately: the owner decision was scoped to
    // `unless`, `if` semantics were explicitly out of scope, and
    // markdocComparisons.test.ts pins `{% if not reported %}` with no `reported`
    // as SHOW. Whether an explicit inline `not` should adopt the same
    // fail-closed rule is a user-visible vocabulary call — recorded here so it
    // breaks loudly if the answer ever changes.
    name: 'GAP 8: `{% if not typo %}` (inline negation of an unknown var) gates its body',
    source: `{% if not nosuchvar %}${SECRET}{% endif %}`,
    broken: { legacy: false, markdoc: true, remark: false },
  },
  {
    // GAP 9 — the residual left by the GAP 3 extension, and deliberately so.
    // `і` here is CYRILLIC SMALL LETTER BYELORUSSIAN-UKRAINIAN I (U+0456): a
    // different letter that looks like `i`, not another way of writing `i`.
    // The seam's fold implements Unicode EQUIVALENCE, so it folds `İ`, `ı`,
    // `ｉ`, `𝗂` and `i<ZWSP>` to `i` but leaves `і` alone — the token is not
    // recognised, every engine drops it as unknown, and the gated body survives
    // as prose with no visible cause. Closing this means a UTS #39 confusables
    // skeleton, whose breadth (which scripts, which letters) is a user-visible
    // scoping call. ACCEPTED as a documented residual in the owner decision
    // recorded in the roadmap's 2026-08-10 row. Measured, not guessed; this
    // failing corpus row stays so a future engine change breaks loudly.
    //
    // markdoc CLOSED (2026-09-28, WITHHOLD + WARN): the unrecognised opener
    // leaves its closer as an orphan `{% /if %}` in the parse tree, which now
    // withholds the whole body. No confusable is recognised as a keyword.
    name: 'GAP 9: `{% іf x %}` (Cyrillic confusable keyword) gates its body',
    source: `{% іf off %}${SECRET}{% endif %}`,
    broken: { legacy: true, markdoc: false, remark: true },
  },
  // GAP 10a-d CLOSED by refusing punctuation-glued conditional intent at the
  // shared recognizer. No disguised spelling becomes executable; every engine
  // renders the refusal notice instead of dropping the token and exposing its
  // body. GAP 10e (NBSP inside the keyword) remains the measured residual.
  {
    name: 'GAP 10a: `{% if$off %}` (keyword glued to sigil) gates its body',
    source: `{% if$off %}${SECRET}{% endif %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    name: 'GAP 10b: `{% unless$on %}` (glued unless) gates its body',
    source: `{% unless$flag %}${SECRET}{% endunless %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    name: 'GAP 10c: `{% if.x %}` (dotted glue) gates its body',
    source: `{% if.off %}${SECRET}{% endif %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    name: 'GAP 10d: `{% if(off) %}` (call-shaped glue) gates its body',
    source: `{% if(off) %}${SECRET}{% endif %}`,
    broken: { legacy: false, markdoc: false, remark: false },
  },
  {
    // markdoc CLOSED by the same orphan-closer withhold as GAP 9 (2026-09-28).
    name: 'GAP 10e: NBSP inside the keyword gates its body',
    source: `{% i\u00A0f off %}${SECRET}{% endif %}`,
    broken: { legacy: true, markdoc: false, remark: true },
  },
];

describe('GAPS 2-10 — conditional-looking syntax that fails OPEN', () => {
  for (const row of FAIL_OPEN) {
    describe(row.name, () => {
      for (const engine of ENGINES) {
        gap(row.broken[engine])(engine, () => {
          expect(render(engine, row.source)).not.toContain(SECRET);
        });
      }
    });
  }
});

// ════════════════════════════════════════════════════════════════════════════
// THE `unless` RESOLVABILITY RULE — falsy is NOT unresolvable (GAPs 6 + 7).
// ════════════════════════════════════════════════════════════════════════════

/**
 * Closing GAP 7 is only half a property. "Hide the body whenever the condition
 * is falsy" would also close it — by deleting `unless`. The rule that actually
 * shipped turns on a distinction, and BOTH sides of it are pinned here:
 *
 *   `{% unless flag %}`      flag === false   → SHOW  (unless working correctly)
 *   `{% unless zero %}`      zero  === 0      → SHOW  (falsy, but RESOLVABLE)
 *   `{% unless blank %}`     blank === ''     → SHOW  (ditto)
 *   `{% unless flag %}`      flag === true    → hide  (ordinary negation)
 *   `{% unless nosuchvar %}` not bound        → hide  (FAIL CLOSED)
 *
 * The distinction lives in the sandbox (`allVarsResolve`, evaluate.ts): it asks
 * whether the reference NAMES a binding, never what the binding holds. Every
 * source below uses the bare-token authoring style all three engines can read,
 * so a divergence here is a real semantic difference, not a syntax miss.
 */
describe('the `unless` resolvability rule', () => {
  const SHOWS: Record<string, string> = {
    'false → SHOWS (this is what `unless` MEANS)': `{% unless off %}${SHOWN}{% endunless %}`,
    '0 → SHOWS (falsy, but resolvable)': `{% unless zero %}${SHOWN}{% endunless %}`,
    "'' → SHOWS (falsy, but resolvable)": `{% unless blank %}${SHOWN}{% endunless %}`,
  };

  const HIDES: Record<string, string> = {
    'true → hides (the ordinary negation)': `{% unless flag %}${SECRET}{% endunless %}`,
    'missing → HIDES (fail closed, never negated to true)': `{% unless nosuchvar %}${SECRET}{% endunless %}`,
    'dotted path into nothing → HIDES': `{% unless nosuch.deep.path %}${SECRET}{% endunless %}`,
    'proto-named → HIDES': `{% unless __proto__ %}${SECRET}{% endunless %}`,
    'empty condition → HIDES': `{% unless %}${SECRET}{% endunless %}`,
    // legacy/remark cannot evaluate an infix comparison at all (GAP 1) — they
    // read `score >= 50` as one var PATH, which misses. Before the rule that
    // miss NEGATED into "show"; now the unresolvable reference hides. markdoc
    // evaluates it properly (score=80 ⇒ true ⇒ unless hides). Same answer, two
    // roads.
    'unevaluable comparison → HIDES': `{% unless score >= 50 %}${SECRET}{% endunless %}`,
  };

  for (const engine of ENGINES) {
    describe(engine, () => {
      it.each(Object.entries(SHOWS))('%s', (_n, source) => {
        expect(render(engine, source)).toContain(SHOWN);
      });
      it.each(Object.entries(HIDES))('%s', (_n, source) => {
        expect(render(engine, source)).not.toContain(SECRET);
      });
    });
  }

  it('`if` is UNCHANGED — an unresolvable reference was already falsy there', () => {
    for (const engine of ENGINES) {
      const out = render(engine, `{% if nosuchvar %}${SECRET}{% else %}${SHOWN}{% endif %}`);
      expect(out, engine).not.toContain(SECRET);
      expect(out, engine).toContain(SHOWN);
    }
  });

  it('the ELSE arm of an unresolvable `unless` still renders (only the gated body is cut)', () => {
    for (const engine of ENGINES) {
      const out = render(
        engine,
        `{% unless nosuchvar %}${SECRET}{% else %}${SHOWN}{% endunless %}`
      );
      expect(out, engine).not.toContain(SECRET);
      expect(out, engine).toContain(SHOWN);
    }
  });

  it('`{% unless $x %}` is safe everywhere — for two DIFFERENT reasons', () => {
    // markdoc reads the sigil, so `$off` is BOUND-and-false → it shows, which is
    // `unless` working. legacy/remark cannot read the sigil at all, so the same
    // source is an unresolvable reference there → it hides (fail closed). The
    // outcomes differ; neither leaks. This is the engine-switch hazard GAP 6
    // recorded, now reduced from "leaks" to "shows less".
    expect(render('markdoc', `{% unless $off %}${SHOWN}{% endunless %}`)).toContain(SHOWN);
    for (const engine of ['legacy', 'remark'] as const) {
      expect(render(engine, `{% unless $off %}${SHOWN}{% endunless %}`), engine).not.toContain(
        SHOWN
      );
    }
  });
});

// GAP 3 — CLOSED BY POLICY (2026-08-06, extended 2026-08-08), and it no longer
// fits the FAIL_OPEN runner's "body must not render" shape on legacy/remark: a
// conditional-LOOKING token that is not a valid conditional is neutralised into
// visible literal text, so the body DOES render — beside the broken tag, never
// silently. markdoc WITHHOLDS instead (owner decision 2026-09-28, WITHHOLD +
// WARN): the whole body becomes the refusal notice, with neither the tag text
// nor the gated body on screen. Depth (and the seam-level "never rewritten into
// a real tag" assertions) lives in conditionalTokens.test.ts.
describe('GAP 3 (closed): a conditional-LOOKING token is never silent', () => {
  const FAMILY: Record<string, { source: string; marker: string }> = {
    'mis-cased keyword': { source: `{% IF off %}${SECRET}{% ENDIF %}`, marker: '% IF off %' },
    'dash detached from the keyword': {
      source: `{% - if off %}${SECRET}{% endif %}`,
      marker: '% - if off %',
    },
    'doubled dashes': {
      source: `{%-- if off --%}${SECRET}{%-- endif --%}`,
      marker: '%-- if off --%',
    },
    'dash glued to the keyword': {
      source: `{% -if off %}${SECRET}{% endif %}`,
      marker: '% -if off %',
    },
    'Turkish dotted capital I': {
      source: `{% İF off %}${SECRET}{% endif %}`,
      marker: '% İF off %',
    },
    'dotless i': { source: `{% ıf off %}${SECRET}{% endif %}`, marker: '% ıf off %' },
    'fullwidth letters': { source: `{% ｉｆ off %}${SECRET}{% endif %}`, marker: '% ｉｆ off %' },
    'zero-width space inside the keyword': {
      source: `{% i\u200Bf off %}${SECRET}{% endif %}`,
      marker: 'f off %',
    },
  };

  for (const engine of ['legacy', 'remark'] as const) {
    describe(engine, () => {
      it.each(Object.entries(FAMILY))('%s', (_n, { source, marker }) => {
        const out = render(engine, source);
        // The broken opener is on screen exactly as typed…
        expect(out).toContain(marker);
        // …so the body rendering beside it is visible-cause, not a silent leak,
        // and the old whole-render refusal is gone.
        expect(out).not.toContain(REFUSED);
      });
    });
  }

  describe('markdoc (WITHHOLD)', () => {
    it.each(Object.entries(FAMILY))('%s', (_n, { source, marker }) => {
      const out = render('markdoc', source);
      expect(out).toContain(REFUSED);
      expect(out).not.toContain(SECRET);
      expect(out).not.toContain(marker);
    });
  });

  it('legacy and remark answer a near miss identically', () => {
    // The point of the shared seam: the visible-skip answer is the SAME text on
    // both Liquid-subset engines, so switching between them cannot change what
    // a reader sees. (markdoc withholds; pinned above.)
    for (const { source, marker } of Object.values(FAMILY)) {
      for (const engine of ['legacy', 'remark'] as const) {
        expect(render(engine, source), `${engine}: ${source}`).toContain(marker);
      }
    }
  });
});
