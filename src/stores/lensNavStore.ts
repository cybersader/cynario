/**
 * Lens nav — a small side-channel for the R4 Lens's two deep-links (rung-1
 * name click-throughs). `PreviewSection` (inside `AiryEditor`) and
 * `AiryExplorer` (the builder's LEFT rail) live in DIFFERENT component
 * subtrees — `ScenarioBuilder.svelte` composes both, several layers apart —
 * so a prop callback would have to thread through `InspectPreview`/
 * `RightRailSplit` for no reason. A store request is the cheaper wire: the
 * leaf that knows the click (`PreviewSection`) fires an action; whichever
 * component owns the target reacts to it, no new props anywhere in between.
 *
 * Each request carries a MONOTONIC nonce (module-level counter, never
 * Date.now/Math.random) so a second click on the same id still fires a fresh
 * reaction even though the `id` field alone wouldn't have changed.
 */
import { writable } from 'svelte/store';
import type { ScenarioNode } from '@/types/scenario';

export interface LensNavRequest {
  id: string;
  nonce: number;
}

export type AuthoredPresentationMode = NonNullable<ScenarioNode['data']['sceneMode']>;

export type BuilderSettingsTarget =
  | { kind: 'root' }
  | { kind: 'scenario-presentation'; mode: AuthoredPresentationMode }
  | { kind: 'facilitation' };

export interface ScenarioDefaultsNavRequest {
  mode: AuthoredPresentationMode;
  originSceneId: string;
  sourceKind: 'style-lens';
  nonce: number;
}

let seq = 0;

/** A plain variable name was clicked in the Lens (rung-1 operand row / strip
 *  cell) — reveal it in the Explorer's Variables tab, in-place editor open. */
export const revealStateRequest = writable<LensNavRequest | null>(null);

/** A ∑ computed name was clicked in the Lens — open its ComputedEditor. */
export const openComputedRequest = writable<LensNavRequest | null>(null);

/** The Decision Style lens requested the canonical Scenario presentation form. */
export const openScenarioDefaultsRequest = writable<ScenarioDefaultsNavRequest | null>(null);

/** Switch the Explorer to the Variables tab, open `id`'s in-place editor, and
 *  scroll its row into view. */
export function revealStateEntry(id: string): void {
  seq += 1;
  revealStateRequest.set({ id, nonce: seq });
}

/** Open `id`'s ComputedEditor in the right inspector (or the floating panel
 *  when no Scene editor is open — see ScenarioBuilder's `openComputedEditor`,
 *  the sole entry point this request routes through). */
export function openComputedDefinition(id: string): void {
  seq += 1;
  openComputedRequest.set({ id, nonce: seq });
}

/** Open the one canonical Scenario-default form for a Scene's authored Mode. */
export function openScenarioDefaults(mode: AuthoredPresentationMode, originSceneId: string): void {
  seq += 1;
  openScenarioDefaultsRequest.set({
    mode,
    originSceneId,
    sourceKind: 'style-lens',
    nonce: seq,
  });
}
