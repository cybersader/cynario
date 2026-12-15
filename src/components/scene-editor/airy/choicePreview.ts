// Choice appearance preview — the WYSIWYM treatment extended to a Scene's
// choices (owner, 2026-08-16).
//
// The ask: in the markup pane an author should SEE what a choice will look like
// to a reader, without the choice being live. So a choice is rendered in the
// author's own button material but is NOT interactive as a choice — clicking one
// opens that choice's Inspector rather than navigating.
//
// Placement is the wrinkle the owner raised themselves: a choice is not always
// inline in the markup. A `[label](choice:id)` marker pins a choice to a spot in
// the prose; a choice with no marker just renders wherever the reader's Scene
// puts it. So the treatment splits the same way the renderer already does:
//
//   PLACED   → previewed AT its marker (the inline chip in logicChips.ts)
//   UNPLACED → previewed BELOW the markup, mirroring the renderer's existing
//              "unplaced choices render at the end" rule.
//
// This module is the pure half: which choices are placed, and whether this
// Scene's Mode renders choices as buttons at all. No DOM, no stores.
import type { Output, ScenarioNode } from '@/types/scenario';
import { getNodeOutputs } from '@/types/scenario';
import { isInputOutput } from '../inputsLogic';
import { isSpatialMode, type SceneModeId } from './modes';
import { choiceMarkerOccurrences } from '@/lib/markup/choiceMarkers';

/**
 * Does this Mode present choices as buttons to the reader?
 *
 * Spatial Modes (Video, Image) project their choices onto the stage as drawn
 * regions, not as a button strip, so previewing them as buttons below the
 * markup would show the author something the reader never sees. Every other
 * Mode — Decision, Slides, Quiz, Custom — reaches the reader as buttons.
 */
export function showsChoiceButtons(mode: SceneModeId): boolean {
  return !isSpatialMode(mode);
}

export interface ChoiceSplit {
  /** Choices pinned into the prose by a `[label](choice:id)` marker. */
  placed: Output[];
  /** Choices with no marker — the ones the reader meets after the prose. */
  unplaced: Output[];
}

/**
 * Split a Scene's choice outputs by whether the markup places them.
 *
 * Captures (input outputs) are excluded: they are not choices and have their
 * own `[label](input:id)` marker and their own lens. Order is the node's own
 * output order in both buckets, so the preview reads in authoring order.
 */
export function splitPlacedChoices(content: string, node: ScenarioNode | null): ChoiceSplit {
  const placed: Output[] = [];
  const unplaced: Output[] = [];
  if (!node) return { placed, unplaced };
  const source = content ?? '';
  for (const output of getNodeOutputs(node)) {
    if (isInputOutput(output)) continue;
    if (choiceMarkerOccurrences(source, output.id).length > 0) placed.push(output);
    else unplaced.push(output);
  }
  return { placed, unplaced };
}
