/**
 * Pins for the EMISSION signal behind duplicate-affordance suppression
 * (scenePlacements.ts).
 *
 * Two properties, both regression-shaped:
 *
 *   1. NO DEAD ENDS. A `[label](choice:id)` marker is only the author's REQUEST
 *      to render a choice inline. On the shipped `legacy` default (and in remark,
 *      and inside a Slides deck) it renders as inert prose, so suppressing the
 *      button on the marker alone left `n-contain` — which places BOTH of its
 *      outputs — with no way forward at all. An ENABLED choice keeps its button
 *      unless the surface really emitted the live affordance element.
 *
 *   2. NO FORGERY BY ESCAPED TEXT. The rejected first attempt derived that signal
 *      by matching `data-choice-id="…"` over the sanitized HTML AS A STRING, so
 *      ordinary content could make a button disappear just by TALKING about the
 *      attribute. The five shapes that did it are pinned below: prose, an inline
 *      code span, a fenced ```html block, an indented code block, and a
 *      blockquote. Each one still puts the literal attribute text in the HTML
 *      (asserted, so the counterfactual is real) and still must NOT suppress,
 *      because markdown escapes `<` in all of them and no ELEMENT exists.
 *
 * The claim stops there, honestly: content may legitimately contain raw HTML on
 * the legacy engine, so a hand-written `<a data-choice-id="o1" class="cy-choice">`
 * IS a real element and does read as emitted. That is not a dead end and not an
 * escalation — the player resolves the id against the node's real outputs and
 * routes it through `advanceVia`, which re-checks BOTH the choice's own
 * visible/enabled gate AND the routing guards before recording — so a forged
 * anchor for a locked output cannot route where the disabled button could not. That case is pinned too, as
 * the honest boundary of the guarantee.
 */
import { describe, it, expect } from 'vitest';
import { renderMarkup, type MarkupParserId, type ChoiceRenderState } from './parser';
import type { EvalContext } from '../logic/types';
import { emittedPlacements, placementSuppressor } from './scenePlacements';

const ENGINES = ['legacy', 'markdoc', 'remark'] as const;
type Engine = (typeof ENGINES)[number];

/** `o1` is a live output, `d1` gated-disabled, `i1` a live input; else dangling. */
const CHOICES = (id: string): ChoiceRenderState | null => {
  if (id === 'o1' || id === 'i1') return 'live';
  if (id === 'd1') return 'disabled';
  return null;
};

function render(engine: Engine, source: string): string {
  const ec: EvalContext = { vars: { verified: false } };
  return renderMarkup(engine as MarkupParserId, source, ec, CHOICES);
}

// ── 1. the five forgery shapes from the rejected string-matching attempt ──────

/** Each shape MENTIONS the attribute without ever producing an element. */
const FORGERIES: Array<{ name: string; source: string }> = [
  {
    name: 'plain prose naming the attribute',
    source: 'Set data-choice-id="o1" on the anchor and the button vanishes.',
  },
  {
    name: 'an inline code span',
    source: 'Use `data-choice-id="o1"` in your template.',
  },
  {
    name: 'a fenced html block',
    source: '```html\n<a href="#" data-choice-id="o1" class="cy-choice">Go</a>\n```',
  },
  {
    name: 'an indented code block',
    source: 'Example:\n\n    <a href="#" data-choice-id="o1" class="cy-choice">Go</a>\n',
  },
  {
    // Quoted as TEXT. Raw HTML inside a blockquote is a different case — the
    // legacy engine renders it as a real element by design; see the honest
    // boundary test below.
    name: 'a blockquote quoting the attribute',
    source: '> They wrote: set data-choice-id="o1" on the anchor, `class="cy-choice"` too.',
  },
];

describe('emitted placements — escaped text cannot forge the affordance', () => {
  for (const { name, source } of FORGERIES) {
    // The marker IS placed as well, so the only thing standing between this
    // content and a vanished button is the element check.
    const content = `${source}\n\nYou can [go](choice:o1) now.`;

    it(`${name} → no element, so a placed ENABLED choice keeps its button (all engines)`, () => {
      for (const engine of ENGINES) {
        const html = render(engine, content);
        expect(emittedPlacements(html).choices.has('o1')).toBe(
          // markdoc is the only engine that renders the marker itself; when it
          // does, the id comes from ITS anchor, never from the quoted text.
          engine === 'markdoc'
        );
        const suppress = placementSuppressor(content, html, engine === 'markdoc');
        // On legacy/remark the marker is flat prose → the button MUST stay.
        expect(suppress.choice('o1', true)).toBe(engine === 'markdoc');
      }
    });

    it(`${name} → the literal attribute text IS in the legacy HTML (the string match would have hit)`, () => {
      // The counterfactual that makes shape #1 a real regression, not a theory.
      expect(render('legacy', content)).toContain('data-choice-id="o1"');
    });
  }

  it('quoted text alone (no marker) suppresses nothing, on any engine', () => {
    const content = 'Docs say: `<a data-choice-id="o1" class="cy-choice">x</a>` — copy it.';
    for (const engine of ENGINES) {
      const suppress = placementSuppressor(content, render(engine, content), engine === 'markdoc');
      expect(suppress.choice('o1', true)).toBe(false);
    }
  });

  it('an input slot cannot be forged by a fenced block naming the placeholder', () => {
    const content =
      '```html\n<div class="cy-input-slot" data-input-id="i1"></div>\n```\n\nAnswer [here](input:i1).';
    for (const engine of ENGINES) {
      const html = render(engine, content);
      const suppress = placementSuppressor(content, html, engine === 'markdoc');
      expect(suppress.input('i1')).toBe(engine === 'markdoc');
    }
  });

  it('HONEST BOUNDARY: deliberate raw HTML on legacy IS a real element and does read as emitted', () => {
    // Not a defect — raw HTML is a shipped legacy capability, the id must still
    // name a real output, and the click routes through the same gated advanceVia
    // as the button. Pinned so the guarantee in the header stays truthful.
    const content = '<a href="#" data-choice-id="o1" class="cy-choice">Go</a> [go](choice:o1)';
    const html = render('legacy', content);
    expect(emittedPlacements(html).choices.has('o1')).toBe(true);
    // …including inside a blockquote, where marked passes the inline HTML through.
    const quoted = `> <a href="#" data-choice-id="o1" class="cy-choice">Go</a>\n\n[go](choice:o1)`;
    expect(emittedPlacements(render('legacy', quoted)).choices.has('o1')).toBe(true);
    // remark drops raw HTML and markdoc escapes it, so neither is affected.
    expect(emittedPlacements(render('remark', content)).choices.has('o1')).toBe(false);
  });

  it('an INVISIBLE forged element is not render evidence — the button stays', () => {
    // Review finding (this wave): a forged anchor with the right shape but no
    // text survives legacy's sanitizer; counting it suppressed the real button
    // and left a zero-size anchor as the only way onward — the dead end again,
    // invisible this time. Empty or `hidden` elements are ignored, so in both
    // cases the button stays (fail-safe: in doubt, SHOW).
    const empty = '<a href="#" data-choice-id="o1" class="cy-choice"></a> [go](choice:o1)';
    expect(emittedPlacements(render('legacy', empty)).choices.has('o1')).toBe(false);

    const blank = '<a href="#" data-choice-id="o1" class="cy-choice">   </a> [go](choice:o1)';
    expect(emittedPlacements(render('legacy', blank)).choices.has('o1')).toBe(false);

    const hidden =
      '<a href="#" data-choice-id="o1" class="cy-choice" hidden>Go</a> [go](choice:o1)';
    expect(emittedPlacements(render('legacy', hidden)).choices.has('o1')).toBe(false);
  });
});

describe('a forged anchor cannot outrank the gate', () => {
  // The forged-anchor gate is now proven by CLICKING a forged anchor for a
  // gate-disabled output — see `forgedAnchorGate.render.test.ts`. The old case
  // here asserted only that three strings appeared in order in
  // `ScenarioPlayer.svelte`, which wrapping the guard in unreachable code would
  // have kept green. A security guarantee deserves the real gesture.

  it('markdoc: a LIVE marker emits the id-carrying anchor', () => {
    const html = render('markdoc', 'You could [go](choice:o1).');
    expect(emittedPlacements(html).choices).toEqual(new Set(['o1']));
  });

  it('markdoc: a gate-DISABLED marker emits an inert span with NO id (unattributable)', () => {
    const html = render('markdoc', 'You could [wait](choice:d1).');
    expect(html).toContain('cy-choice-disabled');
    expect(emittedPlacements(html).choices.has('d1')).toBe(false);
  });

  it('markdoc: a marker inside a FALSE conditional emits nothing', () => {
    const html = render('markdoc', '{% if $verified %}[go](choice:o1){% /if %}');
    expect(emittedPlacements(html).choices.has('o1')).toBe(false);
  });

  it('legacy / remark: the marker degrades to a bare link — nothing emitted', () => {
    for (const engine of ['legacy', 'remark'] as const) {
      const html = render(engine, 'You could [go](choice:o1).');
      expect(html).toContain('go');
      expect(emittedPlacements(html).choices.size).toBe(0);
    }
  });

  it('markdoc: an input marker emits the slot the host mounts', () => {
    const html = render('markdoc', 'Answer [here](input:i1).');
    expect(emittedPlacements(html).inputs).toEqual(new Set(['i1']));
  });

  it('no placement attributes at all → the empty fast path', () => {
    expect(emittedPlacements('<p>Just prose.</p>')).toEqual({
      choices: new Set(),
      inputs: new Set(),
    });
    expect(emittedPlacements('')).toEqual({ choices: new Set(), inputs: new Set() });
  });
});

// ── 3. the suppression rule ──────────────────────────────────────────────────

describe('placementSuppressor — fail-safe direction', () => {
  const content = 'You could [go](choice:o1).';

  it('an ENABLED placed choice is suppressed only when its element is really there', () => {
    expect(placementSuppressor(content, render('markdoc', content), true).choice('o1', true)).toBe(
      true
    );
    expect(placementSuppressor(content, render('legacy', content), false).choice('o1', true)).toBe(
      false
    );
  });

  it('a DISABLED placed choice follows the surface capability (it is inert either way)', () => {
    const src = 'You could [wait](choice:d1).';
    // markdoc renders the shown-but-inert span → keep the shipped inline-only look
    expect(placementSuppressor(src, render('markdoc', src), true).choice('d1', false)).toBe(true);
    // legacy renders flat prose → restore the locked button, with its reason
    expect(placementSuppressor(src, render('legacy', src), false).choice('d1', false)).toBe(false);
  });

  it('an UNPLACED output is never suppressed, whatever the HTML says', () => {
    const suppress = placementSuppressor('No markers here.', render('markdoc', content), true);
    expect(suppress.choice('o1', true)).toBe(false);
    expect(suppress.input('i1')).toBe(false);
  });

  it('a Slides deck renders no inline affordance → nothing is suppressed', () => {
    // The host passes the body it ACTUALLY renders; a deck renders from the raw
    // content inside a sandboxed iframe, so it passes '' and `false`.
    const suppress = placementSuppressor(content, '', false);
    expect(suppress.choice('o1', true)).toBe(false);
    expect(suppress.choice('o1', false)).toBe(false);
  });
});
