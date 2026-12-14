// Preview stage ladder + hidden-target policy — the shared model behind every
// workspace topology (Phase B of the Preview workspace design program).
//
// Owner decisions this encodes (dd-2026-08-15-preview-workspace-phase-b-decisions):
//   • Full Preview is a THREE-STATE LADDER on ONE MOUNTED stage, not a second
//     renderer: Authoring → Clean → Full. Test Scene remains the real Player.
//   • Hidden-target selections REVEAL on navigation intent and BADGE otherwise
//     (the Chrome DevTools "Inspect" pattern), so a lens click never targets a
//     surface nobody can see, and ordinary value editing never yanks the view.
//
// Everything here is edit-time UI state: nothing is persisted to a Scenario and
// nothing touches the Output → Rules/effects → Path/runtime → PlayLog pipeline.
import { writable, derived, get, type Readable } from 'svelte/store';

/**
 * The stage ladder.
 *
 * `authoring` shows the region overlay, vertex handles, and draw tools;
 * `clean` renders the same mounted stage as a player would see it, still inside
 * the editor. The distinction matters because Preview is also an authoring
 * surface — the research is explicit that "maximize" is not "clean output",
 * which is exactly why enlarging is now a separate, Mode-local control rather
 * than a third rung pretending to be a cleanliness step.
 */
export type PreviewStageState = 'authoring' | 'clean';

/** Scene-render mode for a given ladder rung. Only `authoring` edits. */
export type SceneRenderMode = 'play' | 'edit' | 'view';

/**
 * Map a ladder rung onto the `mode` prop that ImageScene/VideoScene already
 * accept. Clean and Full deliberately share `view`: the difference between them
 * is editor chrome, not what the stage renders — so switching between them can
 * never remount the stage or re-project region geometry.
 */
export function sceneRenderModeFor(state: PreviewStageState): SceneRenderMode {
  return state === 'authoring' ? 'edit' : 'view';
}

/** Whether authoring affordances (draw tools, handles, region menu) show. */
export function showsAuthoringChrome(state: PreviewStageState): boolean {
  return state === 'authoring';
}

export const previewStage = writable<PreviewStageState>('authoring');

// ── hidden-target policy ────────────────────────────────────────────────────

/**
 * Why something asked for the Preview's attention.
 *
 * `navigation` means "show me this thing" — activating a region row, a Path, an
 * ending. It reveals a hidden Preview and focuses the target. `value` means an
 * ordinary edit (typing in a field, nudging a number); it must NEVER steal the
 * surface, because over-eager reveal is its own documented failure mode.
 */
export type PreviewIntent = 'navigation' | 'value';

export interface PreviewRevealRequest {
  /** What to focus once the Preview is on screen (an Output/region id). */
  targetId: string | null;
  intent: PreviewIntent;
  /** Monotonic so repeat requests for the same target still fire. */
  nonce: number;
}

const revealRequest = writable<PreviewRevealRequest | null>(null);
/** One-shot reveal request; consumers clear it via `consumeRevealRequest`. */
export const previewRevealRequest: Readable<PreviewRevealRequest | null> = revealRequest;

let revealNonce = 0;

/**
 * Ask the workspace to show `targetId` in the Preview.
 *
 * Returns whether the request will actually reveal a hidden Preview: only
 * navigation intent does. Callers that merely edited a value still call this so
 * the badge can count an unseen change, but they will not move the view.
 */
export function requestPreviewReveal(
  targetId: string | null,
  intent: PreviewIntent = 'navigation'
): boolean {
  revealNonce += 1;
  revealRequest.set({ targetId, intent, nonce: revealNonce });
  return intent === 'navigation';
}

/** Take the pending request, clearing it so it cannot fire twice. */
export function consumeRevealRequest(): PreviewRevealRequest | null {
  const pending = get(revealRequest);
  if (pending) revealRequest.set(null);
  return pending;
}

// ── unseen-change badge ─────────────────────────────────────────────────────
//
// A Preview that is hidden behind a tab or an Edit switch can silently drift
// from the source. Layouts that can hide it mark changes while it is away and
// clear the mark when it comes back.

const unseenChanges = writable(0);
export const previewUnseenChanges: Readable<number> = unseenChanges;
export const previewHasUnseenChanges = derived(unseenChanges, (n) => n > 0);

/** Record a change that happened while the Preview was not visible. */
export function markPreviewChanged(previewVisible: boolean): void {
  if (previewVisible) return;
  unseenChanges.update((n) => n + 1);
}

/** The Preview is on screen again — the badge has served its purpose. */
export function clearPreviewUnseen(): void {
  unseenChanges.set(0);
}

/** Reset every edit-time bit of stage state (Scene navigation, teardown, tests). */
export function resetPreviewStage(): void {
  previewStage.set('authoring');
  revealRequest.set(null);
  unseenChanges.set(0);
}
