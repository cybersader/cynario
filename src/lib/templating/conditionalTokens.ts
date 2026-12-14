/**
 * CONDITIONAL-TOKEN RECOGNITION — the ONE shared pre-parse seam.
 *
 * Cynario renders untrusted Scene source through THREE engines (`legacy`,
 * `markdoc`, `remark`) with three different parsers, but they share one
 * format-independent hazard: a token that LOOKS like a conditional and is not
 * RECOGNISED as one is dropped as an unknown tag — and the body the author
 * gated away survives as ordinary prose. That is a fail-OPEN, and it is the
 * same bug in all three engines, so the recognition rule lives here ONCE and
 * every engine runs it before its own template pass. (Measured before this
 * seam: `{%- if x -%}SECRET{%- endif -%}` and `{% IF x %}SECRET{% endif %}`
 * both leaked `SECRET` on legacy, markdoc AND remark.)
 *
 * TWO SHAPES, TWO ANSWERS:
 *
 *   NORMALISE — Liquid whitespace-control delimiters (`{%- if x -%}`). The
 *     dashes are ordinary template syntax wherever this dialect comes from
 *     (Liquid, Jinja, Nunjucks), so an author who writes them MEANS the
 *     conditional. We accept the shape and hand each engine the plain
 *     `{% if x %}` it already understands.
 *     We deliberately do NOT implement the whitespace TRIMMING the dashes
 *     request: the dashes are accepted and IGNORED. Trimming is a cosmetic
 *     rendering semantic that would have to agree across three pipelines (and
 *     can join markdown blocks); recognition is the security property, and it
 *     is what this seam makes uniform. Implementing the trim later is additive.
 *     Normalisation is limited to CONDITIONAL keywords on purpose — rewriting
 *     `{%- callout %}` into a live `{% callout %}` would WIDEN what an author
 *     can execute on markdoc, which is out of bounds for a safety fix.
 *
 *   NEUTRALISE — a mis-cased keyword (`{% IF x %}`, `{% EndIf %}`, `{% UNLESS x %}`).
 *     No dialect we target accepts a capitalised keyword, so this is an author
 *     ERROR, not a foreign spelling. Accepting it would widen the accepted
 *     vocabulary (a user-visible decision, not ours to make); dropping it
 *     silently is exactly what leaks today. The first answer here refused the
 *     WHOLE render — safe, but the blast radius meant a Scene that merely
 *     MENTIONED `{% If %}` in prose refused too. Owner call (2026-08-06): skip
 *     the bad tag instead. The safe form of "skip" is to make the token
 *     VISIBLE: its braces become HTML entities, so every engine renders it as
 *     the literal text the author typed instead of treating it as a tag. The
 *     body after it renders too — but with the broken gate in plain sight, so
 *     nothing is disclosed or suppressed SILENTLY, which was the actual hazard.
 *     (An author who wants a literal `{% if %}` in prose on purpose can write
 *     `\{% if %\}` — markdown backslash-escaping already yields the literal
 *     text on all three engines; pinned in the tests.)
 *
 * WHICH SHAPE GETS WHICH ANSWER is decided by ONE question — "does this token
 * LOOK like a conditional?" — asked of the whole FAMILY at once rather than of a
 * list of spellings. A token is conditional-LOOKING when, after the exact
 * whitespace-control dashes are stripped:
 *   • the body STILL begins or ends with `-` (a near-miss dash spelling:
 *     `{% - if x %}`, `{%-- if x --%}`, `{% -if x %}`, `{%- -if x- -%}`, the
 *     tab-separated forms — none of which any engine's tag grammar matches), OR
 *   • its first word-like token folds to a conditional keyword under Unicode
 *     equivalence (`{% İF x %}`, `{% ıf x %}`, fullwidth `{% ｉｆ x %}`, a
 *     zero-width space inside `i<ZWSP>f`, mathematical `{% 𝗂𝖿 x %}`).
 * Conditional-LOOKING and not VALID ⇒ the visible-skip treatment, exactly what
 * a mis-cased keyword gets. Folding decides only what to make VISIBLE; it never
 * makes a foreign spelling EXECUTE, because that would widen the authoring
 * vocabulary — a user-visible decision, not this seam's to make.
 * Measured before this rule: all six dash near-misses and all five non-ASCII
 * spellings rendered `<p>SECRET</p>` on legacy, markdoc AND remark — the gated
 * body with no visible cause at all.
 *
 * SCOPE LINE — measured residuals stay pinned in the conformance corpus rather
 * than guessed at:
 *   • GAP 9 — cross-script CONFUSABLES. The fold implements UNICODE EQUIVALENCE
 *     (compatibility decomposition, combining marks, zero-width formatting
 *     characters: ways of writing THE SAME letter). Cyrillic `і` in `{% іf x %}`
 *     is a DIFFERENT letter that merely looks alike; recognising it needs a
 *     UTS #39 confusables skeleton — a far larger table and a scoping call.
 *   • GAP 10e — an NBSP inside the keyword. Punctuation-glued ASCII shapes such
 *     as `{% if$off %}`, `{% if.x %}`, and `{% if(x) %}` are now recognised as
 *     malformed conditional intent and refused without becoming executable.
 *
 * This module imports nothing: it is pure string recognition, it never
 * evaluates a condition, and it never widens what reaches an engine.
 */

/**
 * Every keyword that OPENS, CONTINUES or CLOSES a conditional in any engine we
 * support: the Liquid-subset set legacy/remark parse (`templating/render.ts`,
 * `markup/remark.ts`) plus markdoc's native closer. Membership is tested
 * LOWERCASED, so the whole family (`ENDIF`, `EndIf`, `Unless`, …) is covered by
 * one rule instead of two named cases.
 */
const CONDITIONAL_KEYWORDS: ReadonlySet<string> = new Set([
  'if',
  'elsif',
  'else',
  'endif',
  'unless',
  'endunless',
  '/if',
  '/unless',
]);

/** The fail-closed notice, HTML form (engines that emit HTML directly). */
export const REFUSAL_NOTICE_HTML =
  '<p class="markup-notice">[content could not be rendered safely]</p>';

/**
 * The fail-closed notice, MARKDOWN form — for the template passes that hand a
 * markdown STRING to their markdown pipeline. It carries no markup, so it
 * survives every pipeline identically (remark drops raw HTML by design).
 */
export const REFUSAL_NOTICE_TEXT = '[content could not be rendered safely]';

/**
 * Strip Liquid whitespace-control dashes from a tag's INNER text (the part
 * between `{%` and `%}`), reporting whether any were present. Only the exact
 * `{%-` / `-%}` positions count, so a condition that merely contains a dash is
 * untouched. Exported so the reference scanner (logic/references.ts) reads a
 * token exactly the way the renderer now does.
 */
export function stripTagDashes(inner: string): { body: string; dashed: boolean } {
  let body = inner;
  let dashed = false;
  if (body.startsWith('-')) {
    body = body.slice(1);
    dashed = true;
  }
  if (body.endsWith('-')) {
    body = body.slice(0, -1);
    dashed = true;
  }
  return { body: body.trim(), dashed };
}

/**
 * The tag body's first word-like token, exactly as the author typed it. A
 * single first-match scan (`split` with a limit of 1 stops at the first
 * separator per spec), so this stays linear on hostile input.
 */
function firstWord(body: string): string {
  return body.split(/\s+/, 1)[0] ?? '';
}

/**
 * The tag's keyword when it belongs to the conditional family (in the author's
 * OWN casing, so the caller can tell correct from mis-cased), else `null`.
 */
export function conditionalKeyword(body: string): string | null {
  const kw = firstWord(body);
  return kw !== '' && CONDITIONAL_KEYWORDS.has(kw.toLowerCase()) ? kw : null;
}

const CONDITIONAL_OPENERS = new Set(['if', 'unless', 'elsif']);
const CONDITIONAL_TERMINALS = new Set(['else', 'endif', 'endunless', '/if', '/unless']);
const CONDITIONAL_KEYWORDS_LONGEST_FIRST = [...CONDITIONAL_KEYWORDS].sort(
  (left, right) => right.length - left.length
);
const IDENTIFIER_CONTINUATION_RE = /^\p{ID_Continue}$/u;

/**
 * Detect syntax that is recognisably attempting a conditional but cannot be
 * parsed safely: punctuation glued to a keyword, an empty elsif expression, or
 * junk after a branch/closing token. Exact empty if/unless tags defer to each
 * engine; grouped Slides applies its own stricter condition-path boundary. These
 * malformed shapes refuse rather than becoming
 * unknown tags whose guarded body survives as prose.
 */
function malformedConditionalSyntax(body: string): boolean {
  const keyword = conditionalKeyword(body);
  if (keyword !== null) {
    const lower = keyword.toLowerCase();
    // Mis-cased but otherwise shaped tokens keep the established visible-skip
    // policy; their parser never executes them.
    if (keyword !== lower) return false;
    const rest = body.slice(keyword.length);
    if (CONDITIONAL_OPENERS.has(lower)) {
      if (rest.trim() === '') return lower !== 'if' && lower !== 'unless';
      return !/^\s+\S/.test(rest);
    }
    if (CONDITIONAL_TERMINALS.has(lower)) {
      const tail = rest.trim();
      return tail !== '' && !(lower === 'else' && tail === '/');
    }
    return false;
  }

  const lowerBody = body.toLowerCase();
  return CONDITIONAL_KEYWORDS_LONGEST_FIRST.some((candidate) => {
    if (!lowerBody.startsWith(candidate) || lowerBody.length === candidate.length) return false;
    const codePoint = body.codePointAt(candidate.length);
    if (codePoint === undefined) return false;
    const next = String.fromCodePoint(codePoint);
    return !/\s/u.test(next) && !IDENTIFIER_CONTINUATION_RE.test(next);
  });
}

/**
 * Glyph-less formatting characters an author can hide INSIDE a keyword so it
 * reads as `if` but matches no tag grammar (`i<ZWSP>f`). In order: soft hyphen,
 * Mongolian vowel separator, zero-width space / non-joiner / joiner, word
 * joiner, BOM. Written as escapes so the source stays greppable and the set is
 * auditable. Stripping them is the first step of the fold; the class is a flat
 * character set, so the scan cannot backtrack.
 */
const ZERO_WIDTH_RE = /[\u00AD\u180E\u200B-\u200D\u2060\uFEFF]/g;

/** Combining marks, dropped after compatibility decomposition (`İ` → `I` + ◌̇ → `i`). */
const COMBINING_MARK_RE = /\p{M}/gu;

/**
 * Latin letters Unicode does NOT decompose to their ASCII base even though they
 * ARE that letter (a stroke or a missing dot is not a combining mark). Applied
 * after lowercasing, so one entry covers both cases. Kept to the letters the
 * conditional keywords are spelled from — this is not a general transliterator.
 */
const LATIN_ASCII_FOLD: Readonly<Record<string, string>> = {
  ı: 'i', // U+0131 DOTLESS I — `{% ıf x %}`
  ɨ: 'i',
  ł: 'l',
  đ: 'd',
  ƒ: 'f',
  ʉ: 'u',
  ɇ: 'e',
  ſ: 's', // already NFKD-folds to `s`; listed so the intent survives a normalise change
};

/**
 * The longest folded form we will consider. A keyword is at most 9 characters
 * (`endunless`); anything longer after the zero-width strip cannot BE one, so we
 * stop before paying for a Unicode normalisation of an attacker-sized word.
 */
const MAX_FOLD_LENGTH = 32;

/**
 * Fold a word to the ASCII spelling it is a Unicode-equivalent way of writing,
 * or `''` when it cannot plausibly be a keyword. Strip zero-width formatting →
 * compatibility-decompose → drop combining marks → lowercase → map the Latin
 * letters Unicode leaves alone. Never used to ACCEPT a spelling: only to decide
 * that a token must be made visible instead of vanishing.
 */
function foldKeyword(word: string): string {
  const bare = word.replace(ZERO_WIDTH_RE, '');
  if (bare === '' || bare.length > MAX_FOLD_LENGTH) return '';
  const decomposed = bare.normalize('NFKD').replace(COMBINING_MARK_RE, '').toLowerCase();
  let folded = '';
  for (const ch of decomposed) folded += LATIN_ASCII_FOLD[ch] ?? ch;
  return folded;
}

/**
 * Does this tag body (already stripped of its exact whitespace-control dashes)
 * LOOK like a conditional? One rule for the whole near-miss family — see the
 * header. Callers use it only on a body whose keyword is NOT valid, so a
 * correctly spelled conditional never reaches it.
 */
export function looksConditional(body: string): boolean {
  // A dash that survived the exact `{%-` / `-%}` strip is a near-miss spelling
  // of whitespace control, not part of any tag name. Checked first: it is O(1)
  // and short-circuits the fold on the whole dash family.
  if (body.startsWith('-') || body.endsWith('-')) return true;
  return CONDITIONAL_KEYWORDS.has(foldKeyword(firstWord(body)));
}

/**
 * `ok: false` ⇒ REFUSE the render. Obvious malformed conditional intent uses
 * this path; mis-case, near-miss dashes, and non-ASCII equivalents retain their
 * established visible-skip treatment.
 */
export interface ConditionalNormalization {
  ok: boolean;
  /** The source with conditional whitespace-control tags normalised (unchanged when `ok` is false). */
  source: string;
}

/**
 * Turn a token into text every engine displays LITERALLY: its braces become
 * HTML entities, so no delimiter survives for any template pass to match, and
 * every markdown pipeline renders the entities back as visible braces.
 *
 * Exported because markdoc's condition shim applies the SAME policy to a
 * condition it cannot express (`{% if $a and $b %}`) — one entity trick, not
 * two — after the owner chose visible-skip over whole-render refusal.
 */
export function neutralizeToken(token: string): string {
  return token.replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
}

/**
 * Normalise conditional-LOOKING tokens. Fails VISIBLY in both directions: a tag
 * that looks nothing like a conditional is left verbatim for the engine's own
 * unknown-tag path, while a conditional-LOOKING token that is not a valid
 * conditional — mis-cased, near-miss dashes, or a non-ASCII spelling of the
 * keyword — is neutralised into literal on-screen text. Obvious malformed intent
 * refuses the render. Neither path silently drops a gate and exposes its body.
 */
export function normalizeConditionalTokens(
  source: string,
  options: {
    /**
     * How a visible-skip token is rewritten. Defaults to `neutralizeToken`
     * (legacy/remark). Markdoc passes its own marker-emitting form so it can
     * WITHHOLD the body instead (owner decision 2026-09-28) while still
     * restoring the token verbatim inside a code span or fence.
     */
    neutralize?: (token: string) => string;
  } = {}
): ConditionalNormalization {
  const neutralize = options.neutralize ?? neutralizeToken;
  // Fast path: no tag delimiter at all ⇒ nothing to recognise (and no scan).
  if (!source || !source.includes('{%')) return { ok: true, source };

  // LINEAR indexOf walk, deliberately NOT a regex.
  //
  // The first version used /\{%[\s\S]*?%\}/g, which restarts a lazy
  // scan-to-end-of-input at EVERY unmatched `{%`. On untrusted input that is
  // quadratic: measured on '{%'.repeat(n), markdoc at 100_000 chars (exactly
  // MAX_SOURCE_BYTES, so NOT rejected) went 7.1ms → 555.6ms, a 78x regression,
  // and legacy/remark enforce no source cap at all. This walk visits each
  // character once: on an unclosed `{%` there is no closer anywhere after it,
  // so we stop rather than retrying from every later delimiter.
  let out = '';
  let cursor = 0;
  for (;;) {
    const open = source.indexOf('{%', cursor);
    if (open === -1) break;
    const close = source.indexOf('%}', open + 2);
    if (close === -1) break; // unclosed → nothing further can be a token
    const token = source.slice(open, close + 2);
    const { body, dashed } = stripTagDashes(token.slice(2, -2));
    if (malformedConditionalSyntax(body)) return { ok: false, source };
    const kw = conditionalKeyword(body);

    let emit = token;
    if (kw !== null) {
      if (kw !== kw.toLowerCase()) {
        emit = neutralize(token); // mis-cased → visible literal text (see the header)
      } else if (dashed) {
        // Preserve a markdoc self-closing tail exactly (`{% else /%}`; `/ %}` is
        // not valid markdoc), otherwise emit the plain form.
        emit = body.endsWith('/') ? `{% ${body.slice(0, -1).trim()} /%}` : `{% ${body} %}`;
      }
    } else if (looksConditional(body)) {
      // Conditional-LOOKING but not a conditional: a near-miss dash spelling or
      // a non-ASCII spelling of the keyword. Same answer as a mis-cased keyword
      // — visible literal text — because the alternative is the token vanishing
      // and the gated body surviving as prose with no visible cause at all.
      // NOT accepted as a conditional: that would widen the vocabulary.
      emit = neutralize(token);
    }

    out += source.slice(cursor, open) + emit;
    cursor = close + 2;
  }
  const normalized = cursor === 0 ? source : out + source.slice(cursor);
  return { ok: true, source: normalized };
}
