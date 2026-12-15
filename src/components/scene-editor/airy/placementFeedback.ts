/**
 * Place-feedback (owner-decided 2026-07-10) — the honest bridge between PLACING a
 * choice/input marker and SEEING where it landed.
 *
 * When a marker is placed (Paths lens "Place in text", auto-place-on-add, or the
 * MarkupToolbar "Place …" menu — all through the ONE store place path), two
 * things should happen: the editor scrolls to + flashes the inserted marker, and
 * the preview points at (flashes) the rendered element. But a placed marker is
 * NOT always visible in the preview — the active ENGINE may have no
 * placement-marker construct at all (legacy + remark), the marker can sit inside
 * a `{% if %}` that is currently false, or it can carry an edge guard that hides
 * it at the start state. The HONEST rule: flash it when the preview truly
 * renders it; otherwise show a quiet, transient note saying it isn't visible
 * right now — plus WHY, but only when the why is established. Never claim
 * visible when it isn't, and never name a cause we haven't checked.
 *
 * This module is the decoupled channel (a tiny store, mirroring `selectedRegionId`
 * / `requestedLens`) plus the PURE visibility decision so it's unit-testable in
 * isolation. The store keeps the emitter (SceneSource / MarkupToolbar) and the
 * consumer (PreviewPane) from having to thread props through the rail's geometry
 * shells (InspectPreview / RightRailSplit both compose PreviewPane).
 */

import { writable } from 'svelte/store';
import type { MarkupParserId } from '@/lib/markup/parser';
import { emittedPlacements } from '@/lib/markup/scenePlacements';
import { capabilitiesFor, ENGINE_NAME } from './markupCapabilities';

/** Which sink a placement targets — the two markup-first placement constructs. */
export type PlacementKind = 'choice' | 'input';

/**
 * The gate-derived render state of an output at the preview's state, as the
 * engine resolver reports it (playerRuntime.gateOutput → markdoc.choiceState):
 *   • 'live'     → the interactive affordance renders (carries the id attribute)
 *   • 'disabled' → shown-but-inert (visible, but no id attribute to target)
 *   • 'hidden'   → gated out: only the surrounding prose survives
 *   • null       → dangling / unknown id (broken)
 */
export type GateState = 'live' | 'disabled' | 'hidden' | null;

/** One place event — `nonce` makes repeat placements of the same id distinct. */
export interface PlacementSignal {
  id: string;
  kind: PlacementKind;
  nonce: number;
}

/** The live place signal; PreviewPane reacts to nonce changes. Null at rest. */
export const placementSignal = writable<PlacementSignal | null>(null);

let counter = 0;
/** Emit a place signal for `id`. The bumped nonce distinguishes re-placements. */
export function signalPlacement(id: string, kind: PlacementKind): void {
  placementSignal.set({ id, kind, nonce: ++counter });
}

/** The honest verdict for a placed marker against the current rendered preview. */
export interface PlacementVisibility {
  /** The marker rendered its id-carrying element — it can be scrolled-to + flashed. */
  flashable: boolean;
  /** The marker is renderable in the preview right now (flashable OR shown-inert). */
  shown: boolean;
  /**
   * A short reason it is NOT shown — set only when `shown` is false AND the
   * cause is actually ESTABLISHED (the resolver, the engine's capabilities, or
   * the gate said so). Left UNSET when the absence has several indistinguishable
   * causes: the note then says only that the marker isn't visible, rather than
   * naming a cause we haven't checked. Callers must tolerate `undefined`.
   */
  reason?: string;
}

/**
 * Decide, from the ALREADY-RENDERED preview HTML + the output's gate state + the
 * ACTIVE ENGINE, whether a placed marker is visible/flashable in the preview.
 *
 * How markdoc.ts — the ONLY engine with a placement-marker construct — renders
 * these (see `placementMarkers` in markupCapabilities):
 *   • choice 'live'  → `<a data-choice-id="ID" …>`  (the ONLY id-carrying state)
 *   • choice 'disabled' → inert `cy-choice-disabled` span (visible, NO id)
 *   • choice 'hidden'   → the marker collapses to plain prose (not shown)
 *   • input  (any non-null state) → `<div data-input-id="ID">` slot placeholder
 *   • either dangling id → a `cy-choice-broken` span (not wired up)
 * Legacy and remark have NO such construct: the marker is just a link whose
 * href happens to read `choice:ID`, so it renders as its bare label
 * (`[Go](choice:o1)` → `<a>Go</a>`) with no id and no affordance — measured on
 * all three engines. Nothing about the gate or the surrounding markup changes
 * that, which is why the engine is an input here and not an afterthought.
 *
 * The AUTHORITATIVE signal is the rendered output, not the gate alone: a marker
 * inside a false `{% if %}` is dropped from the HTML even when its own gate is
 * 'live', so we look for the emitted ELEMENT in the output first (via
 * `emittedPlacements`, a real DOM read — quoted prose or a code span naming the
 * attribute is not a render) and only then for an EXPLANATION of the absence.
 *
 * HONESTY RULE (the whole point of this function): only ever name a cause we
 * have actually established — the resolver said the id is dangling, the engine
 * cannot render markers at all, or the gate said hidden. When several causes
 * remain indistinguishable (on markdoc, with a resolving gate, an absent id
 * could be a surrounding conditional, a marker the author has since edited
 * away, or a part of the scene this preview doesn't render) we return NO reason
 * and the note says less. Guessing "it sits inside a conditional" was wrong on
 * the shipped default, where the real cause was the engine.
 */
export function markerVisibility(
  resolvedHtml: string,
  id: string,
  kind: PlacementKind,
  gate: GateState,
  engine: MarkupParserId
): PlacementVisibility {
  // Read the EMITTED elements from a real DOM (scenePlacements), not by matching
  // the HTML as a string: prose that merely quotes `data-choice-id="…"`, a code
  // span, or a fenced block would otherwise make this note claim the marker is
  // visible when nothing was rendered. Same signal the player/preview suppress
  // the duplicate affordance with, so the note and the surface cannot disagree.
  const emitted = emittedPlacements(resolvedHtml);
  const rendered = kind === 'choice' ? emitted.choices : emitted.inputs;
  if (rendered.has(id)) return { flashable: true, shown: true };

  // Not present as its id-carrying element — explain ONLY from what is established.

  // 1. The resolver disowned the id: broken wiring, true on every engine.
  if (gate === null) {
    const noun = kind === 'choice' ? 'choice' : 'input';
    return { flashable: false, shown: false, reason: `this ${noun} isn't wired up yet` };
  }
  // 2. The active engine has no placement-marker construct, so NOTHING about
  //    this scene could have made the marker render. Established engine-wide,
  //    and it outranks the gate: a live guard would not help either.
  if (!capabilitiesFor(engine).placementMarkers) {
    return {
      flashable: false,
      shown: false,
      reason: `the ${ENGINE_NAME[engine]} engine doesn't render placed markers`,
    };
  }
  // 3. shown-but-inert span: it IS in the preview, just not clickable + no id.
  if (kind === 'choice' && gate === 'disabled') {
    return { flashable: false, shown: true };
  }
  // 4. The gate itself accounts for the absence.
  if (gate === 'hidden') {
    return { flashable: false, shown: false, reason: 'its guard is currently false' };
  }
  // 5. Engine renders markers, gate says render, id still absent — cause NOT
  //    established (see the honesty rule above). Report the absence, not a guess.
  return { flashable: false, shown: false };
}

/**
 * The 1-based source line a marker sits on, for orienting the note ("Placed at
 * line 19 …"). Located by the marker's `](kind:id)` tail — unambiguous for the
 * capped id charset. Returns null when the marker isn't found (e.g. already
 * edited away), so the caller can drop the line reference gracefully.
 */
export function markerLine(content: string, id: string, kind: PlacementKind): number | null {
  if (!content) return null;
  const idx = content.indexOf(`](${kind}:${id})`);
  if (idx < 0) return null;
  let line = 1;
  for (let i = 0; i < idx; i++) if (content.charCodeAt(i) === 10) line++;
  return line;
}
