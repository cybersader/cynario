/**
 * Scene placements — did the ENGINE actually render this placed output inline?
 *
 * `choiceMarkers.placedChoiceIds` answers a SOURCE question: which output ids
 * does the author's content REQUEST inline via a `[label](choice:id)` marker.
 * The player and the preview used that alone to SUPPRESS the duplicate button,
 * which is engine-blind — and wrong on the shipped `legacy` default, where the
 * marker renders as inert prose. sampleScenario's `n-contain` places BOTH of its
 * outputs, so both buttons vanished and the Scene had no way forward at all
 * (`n-b-computed` in the bake-off sample is the same shape). Slides Mode has the
 * same hole from the other side: the deck is rendered from the raw content in a
 * sandboxed iframe, so a marker there is never an affordance either.
 *
 * This module answers the RENDER question — which ids the surface really put on
 * the page as working affordances — and the suppression rule composes the two:
 *
 *     suppress the affordance  ⟺  the content PLACES the id
 *                              AND the surface EMITTED its real element
 *
 * FAIL-SAFE DIRECTION: when we cannot see the element, we SHOW the affordance. A
 * duplicate is a cosmetic cost; a Scene with no way forward is a dead end.
 *
 * ONE EXCEPTION, for a state that cannot dead-end anything: a gate-DISABLED
 * choice. The engine's shown-but-inert span deliberately carries NO id (only the
 * live `<a>` does), so no DOM evidence can be attributed to that output — and
 * both affordances would be inert anyway, so suppressing cannot strand a player.
 * There we fall back to the engine's own measured capability flag (does this
 * surface render placement markers AT ALL — `rendersPlacements`), which keeps
 * markdoc's shipped "inert inline only" look while restoring the locked button,
 * with its lock reason, on the engines that render the marker as flat prose.
 * Inputs need no exception: the engine's slot placeholder carries its id in every
 * gate state, so they are decided from the DOM alone.
 *
 * WHAT THE ELEMENT CHECK GUARANTEES (honestly):
 *   • It parses the ALREADY-SANITIZED HTML into a real inert DOM (`DOMParser`,
 *     the same document DOMPurify sanitized against) and requires a real ELEMENT
 *     of the engine's own emitted shape carrying the matching id. Prose that
 *     merely mentions `data-choice-id="…"`, an inline code span, an indented or
 *     fenced code block, and a blockquote quoting the anchor therefore CANNOT
 *     make a button disappear: markdown escapes `<` in all of those, so no
 *     element exists. Those five shapes are pinned in scenePlacements.test.ts.
 *   • It is NOT a forgery-proof capability check. Scene content may contain raw
 *     HTML (that is a shipped markdown capability), so an author CAN write a
 *     literal `<a data-choice-id="o-x" class="cy-choice">` that survives the
 *     sanitizer and reads as emitted. That is not a dead end and not an escalation:
 *     the player's click delegation resolves the id against the node's real
 *     outputs and routes it through `advanceVia`, which re-checks BOTH the choice's own
 *     visible/enabled gate AND the routing guards before recording — so a forged
 *     anchor for a locked output cannot route where the disabled button could not,
 *     and no more. No claim is made beyond that.
 *
 * Nothing here parses author text: the input is the sanitized HTML the surface
 * is about to render. With no DOM at all (SSR) every set is empty → nothing is
 * suppressed → every button shows, which is the fail-safe direction again.
 */

import { placedChoiceIds, placedInputIds } from './choiceMarkers';
import { splitContentSlots } from './inputSlots';

/** The ids a rendered body really carries as working inline placements. */
export interface EmittedPlacements {
  /**
   * Ids emitted as the LIVE choice affordance — `<a data-choice-id="ID"
   * class="cy-choice">` (markdoc.ts). This is the only state that carries the
   * id; the gate-disabled span and the dangling/broken span deliberately do not,
   * so they can never be attributed to a specific output here.
   */
  readonly choices: ReadonlySet<string>;
  /**
   * Ids emitted as an input SLOT the host will mount the real input into —
   * `<div class="cy-input-slot" data-input-id="ID">` (markdoc.ts, emitted in
   * every gate state, so this needs no gate exception). Requires BOTH the
   * element AND agreement from `splitContentSlots`, the exact splitter the
   * player and preview mount from: the element says the engine emitted a slot,
   * the segment says this surface will actually mount an input there. If those
   * two ever disagree the input is not rendered inline, so it must stay in the
   * affordance strip.
   */
  readonly inputs: ReadonlySet<string>;
}

const EMPTY: EmittedPlacements = { choices: new Set(), inputs: new Set() };

/**
 * Parse already-sanitized HTML into an inert document. `DOMParser` documents have
 * no browsing context — no script runs and no subresource is fetched — and the
 * string has already been through the DOMPurify sink, so this adds no surface.
 * No new DoS cap is introduced or needed: the sink already parses this exact
 * string once, so the worst case is a second linear pass over content the
 * engines' existing caps already bound. Returns null when there is no DOM (SSR)
 * or the parse throws — both fail SAFE, since no evidence means no suppression.
 */
function inertDocument(html: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  try {
    return new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return null;
  }
}

/**
 * The ids a rendered body EMITTED as working inline placements, read from a real
 * DOM rather than by matching the HTML as a string.
 */
export function emittedPlacements(renderedHtml: string): EmittedPlacements {
  // Fast path: neither engine attribute is present anywhere in the string, so no
  // element can carry one. (A string test may say "maybe" — only the parse says
  // "yes" — so this is a cheap NEGATIVE gate, never positive evidence.)
  if (!renderedHtml) return EMPTY;
  const maybeChoice = renderedHtml.includes('data-choice-id');
  const maybeInput = renderedHtml.includes('cy-input-slot');
  if (!maybeChoice && !maybeInput) return EMPTY;

  const doc = inertDocument(renderedHtml);
  if (!doc) return EMPTY;

  const choices = new Set<string>();
  if (maybeChoice) {
    // The engine's own emitted shape for a LIVE choice, class included — AND a
    // plausible AFFORDANCE. Review finding (this wave): a forged element with the
    // right tag/attribute/class but NO text (`<a data-choice-id="x" class="cy-choice"></a>`)
    // survives legacy's sanitizer, counted as "rendered", and suppressed the real
    // button — leaving a zero-size anchor as the only way onward: the dead end
    // again, invisible this time. An element nobody can see or click is not
    // render evidence. Empty or `hidden` ⇒ ignored ⇒ the button stays (the
    // fail-safe direction: in doubt, SHOW).
    for (const el of doc.querySelectorAll('a[data-choice-id].cy-choice')) {
      const id = el.getAttribute('data-choice-id');
      if (!id) continue;
      if (!(el.textContent ?? '').trim()) continue;
      if (el.hasAttribute('hidden')) continue;
      choices.add(id);
    }
  }

  const inputs = new Set<string>();
  if (maybeInput) {
    const mounted = new Set<string>();
    for (const seg of splitContentSlots(renderedHtml)) {
      if (seg.kind === 'input') mounted.add(seg.id);
    }
    for (const el of doc.querySelectorAll('.cy-input-slot[data-input-id]')) {
      const id = el.getAttribute('data-input-id');
      if (id && mounted.has(id)) inputs.add(id);
    }
  }

  return { choices, inputs };
}

/**
 * Decides, per output, whether its duplicate affordance may be suppressed
 * because the body renders it inline. One object serves both sinks so the player
 * and the preview share a single rule (and a single DOM parse per render).
 */
export interface PlacementSuppressor {
  /**
   * Suppress this output's choice BUTTON? `enabled` is the gate's verdict — a
   * choice that can actually route needs the live element in the DOM; an inert
   * one falls back to the surface's capability (see the header's exception).
   */
  choice(id: string, enabled: boolean): boolean;
  /** Suppress this output's strip INPUT? Decided from the DOM alone. */
  input(id: string): boolean;
}

/**
 * Build the suppression rule for one render: the author's placement markers in
 * `content`, checked against what `renderedHtml` — the HTML this surface is
 * ACTUALLY about to render — really emitted.
 *
 * Callers must pass the body they truly render, and say whether this surface can
 * render placement markers at all (`rendersPlacements`, from the measured engine
 * capability matrix `markupCapabilities.placementMarkers`). Slides Mode renders
 * its deck from the raw content inside a sandboxed iframe, so it passes `''` and
 * `false`: nothing in a deck is an inline affordance, whatever the engine.
 * Both default to the fail-safe answer — no evidence, so nothing is suppressed.
 */
export function placementSuppressor(
  content: string,
  renderedHtml: string,
  rendersPlacements = false
): PlacementSuppressor {
  const placedChoices = placedChoiceIds(content);
  const placedInputs = placedInputIds(content);
  // Skip the parse entirely when the content places nothing.
  const emitted = placedChoices.size || placedInputs.size ? emittedPlacements(renderedHtml) : EMPTY;
  return {
    choice: (id, enabled) =>
      placedChoices.has(id) && (enabled ? emitted.choices.has(id) : rendersPlacements),
    input: (id) => placedInputs.has(id) && emitted.inputs.has(id),
  };
}
