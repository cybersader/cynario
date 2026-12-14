/**
 * Region editing — the shared write path + cross-surface SELECTION for Video
 * Mode authoring (video-polish sprint 2, dd-2026-07-07 §4, the contributed
 * Regions lens).
 *
 * The stage (VideoScene, in the preview) is the SPATIAL editor: drag to place a
 * region, click one to select it. Region MANAGEMENT (list, window, pause,
 * delete, start-at) lives in the contributed Regions lens (RegionsLens, in the
 * rail). Those two live in different component trees, so the SELECTED region id
 * rides in this store and both surfaces read/write it — a click on the stage
 * highlights the lens row and vice-versa.
 *
 * The write helpers are the ONE place region create/update/delete + start-at go.
 * Region Output CRUD uses the canonical field-level store operations so connected
 * edges, undo/redo, and future operation merging stay aligned with every other
 * Output; only the Scene-level start-at setting uses `updateNodeData`.
 */
import { writable } from 'svelte/store';
import { addOutput, removeOutput, updateNodeData, updateOutput } from '@/stores/scenarioStore';
import { getNodeOutputs, type ScenarioNode } from '@/types/scenario';
import {
  coerceRegion,
  leastUsedColorIndex,
  regionPresentations,
  type VideoRegion,
} from './videoScene';

/**
 * The region the author is currently editing — shared between the stage
 * (spatial select) and the Regions lens (list management). Null = nothing
 * selected. Scene-scoped by convention: callers clear it on Scene change.
 */
export const selectedRegionId = writable<string | null>(null);

/**
 * GO TO REGION IN VIDEO (owner 2026-08-05) — a one-shot request to move the
 * authoring preview's playhead to a region's start.
 *
 * The lens can't call the stage's `seek()` directly (different component trees),
 * so this rides the SAME decoupled-store pattern `selectedRegionId` /
 * `placementSignal` already use. It is a REQUEST, not a clock: the stage remains
 * the only thing that owns playback time, and it answers by calling its existing
 * provider-agnostic `seek()` (YouTube `seekTo` / HTML5 `currentTime`) — the very
 * same seam a timeline-bar click uses. Seeking NEVER starts playback.
 *
 * `nonce` makes a repeat request for the same region distinct, and lets the stage
 * consume each request exactly once (no replay on re-render or re-mount).
 */
export interface RegionSeekRequest {
  id: string;
  nonce: number;
}

/** The live seek request; the edit stage reacts to nonce changes. Null at rest. */
export const regionSeekRequest = writable<RegionSeekRequest | null>(null);

/**
 * Can the authoring stage actually reach its provider to seek RIGHT NOW? Published
 * by the mounted edit stage (true once the HTML5 metadata has loaded / the YouTube
 * player reports ready), false whenever no edit stage is mounted, the consent gate
 * is still up, or the embed failed. The lens keys its action's enabled state on
 * this so it never claims a jump it cannot perform — an honest degrade rather than
 * a silent no-op.
 */
export const videoStageSeekable = writable(false);

let seekNonce = 0;

/**
 * Ask the authoring stage to jump to `id`'s start time AND select it — one action,
 * both surfaces, through the existing selection bridge. No-op on the stage side if
 * that region isn't on the previewed Scene or the provider isn't ready.
 */
export function goToRegionInVideo(id: string): void {
  selectedRegionId.set(id);
  regionSeekRequest.set({ id, nonce: ++seekNonce });
}

/**
 * Create a region as a new `area` output and return its id (so the caller can
 * select it — a just-drawn region should land selected for immediate editing in
 * the lens). Labeled `Region N` by area-output count, matching v1.
 */
export function createRegion(node: ScenarioNode, region: VideoRegion, label?: string): string {
  const areas = getNodeOutputs(node).filter((o) => (o.type ?? 'button') === 'area');
  const nth = areas.length + 1;
  // Collision-aware colour: least-used palette slot among THIS node's current
  // regions (by their displayed hue — stored index or hash), persisted so it's
  // stable across surfaces and doesn't drift when regions are added/removed.
  const color = leastUsedColorIndex(
    areas.map((o) => ({
      id: o.id,
      color: coerceRegion(o.presentations?.video)?.color,
    }))
  );
  return addOutput(node.id, {
    type: 'area',
    label: label ?? `Region ${nth}`,
    presentations: { video: { ...region, color } },
  }).id;
}

/** Rewrite one region's canonical Video presentation, keeping sibling presentations. */
export function updateRegion(node: ScenarioNode, id: string, region: VideoRegion): void {
  const output = getNodeOutputs(node).find((candidate) => candidate.id === id);
  if (!output) return;
  updateOutput(node.id, id, {
    presentations: regionPresentations(region, output.presentations),
  });
}

/** Rename one region's output label (its lens/stage title). */
export function renameRegion(node: ScenarioNode, id: string, label: string): void {
  updateOutput(node.id, id, { label });
}

/** Drop a region Output and every connected edge as one canonical undoable operation. */
export function deleteRegion(node: ScenarioNode, id: string): void {
  removeOutput(node.id, id);
  selectedRegionId.update((selected) => (selected === id ? null : selected));
}

/**
 * DESELECT-ON-CLICK-AWAY. While a region is selected, only explicit region
 * interactions (`[data-region-selection-keep]`) preserve it. Blank stage/lens
 * space and unrelated controls clear naturally, as does Escape. We do NOT fight
 * open portaled popovers/dialogs: a pointerdown inside a listbox/dialog/menu (the
 * popoverPortal pattern renders these at document.body) is treated as inside.
 *
 * Self-managing: the document listeners are attached ONLY while something is
 * selected (subscribe drives attach/detach) and torn down on deselect or when the
 * returned disposer runs (call it from the owning surface's `$effect`). The
 * pointerdown listener is CAPTURE-phase so it settles before a surface's own
 * click handler, but a selecting click can't self-clear: the listener only exists
 * once a selection is already live, and a fresh select re-tags via the store.
 */
export function regionDeselectController(): () => void {
  if (typeof document === 'undefined') return () => {};
  let detach: (() => void) | null = null;
  const attach = () => {
    if (detach) return;
    let iframeBlurTimer: ReturnType<typeof setTimeout> | null = null;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest) return;
      if (t.closest('[data-region-selection-keep]')) return;
      if (t.closest('[role="listbox"],[role="dialog"],[role="menu"]')) return;
      selectedRegionId.set(null);
    };
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') selectedRegionId.set(null);
    };
    // Cross-origin iframe pointer events never bubble into this document. Window
    // blur followed by focus landing on the Video stage iframe is the observable
    // click-away signal for YouTube.
    const onWindowBlur = () => {
      if (iframeBlurTimer) clearTimeout(iframeBlurTimer);
      iframeBlurTimer = setTimeout(() => {
        iframeBlurTimer = null;
        const active = document.activeElement as HTMLElement | null;
        if (active?.matches('iframe') && active.closest('[data-video-authoring-stage]'))
          selectedRegionId.set(null);
      }, 0);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeydown);
    window.addEventListener('blur', onWindowBlur);
    detach = () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeydown);
      window.removeEventListener('blur', onWindowBlur);
      if (iframeBlurTimer) clearTimeout(iframeBlurTimer);
      detach = null;
    };
  };
  const unsub = selectedRegionId.subscribe((id) => {
    if (id) attach();
    else detach?.();
  });
  return () => {
    unsub();
    detach?.();
  };
}

/**
 * Set (or clear) the Scene's provider-agnostic start-at. A finite value > 0 is
 * stored; null / 0 / invalid CLEARS the field (start from the top) so we never
 * persist a no-op `startAt: 0` or a bad number. No-op if there's no video src.
 */
export function setStartAt(node: ScenarioNode, seconds: number | null): void {
  const video = node.data.video;
  if (!video) return;
  const next = { ...video };
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0)
    next.startAt = seconds;
  else delete next.startAt;
  // Moving the START past the END would leave no playable window. Drop the end
  // rather than persisting a crossed pair (videoConfigFor would ignore it
  // anyway, and a stored-but-ignored field reads as a bug to the next author).
  if (typeof next.endAt === 'number' && next.endAt <= (next.startAt ?? 0)) delete next.endAt;
  updateNodeData(node.id, { video: next });
}

/**
 * Set (or clear) the Scene's trim END — the other edge of the window opened by
 * `setStartAt`. A finite value strictly greater than the current start is
 * stored; null / invalid / crossed CLEARS the field, which means "play to the
 * end of the file" (the pre-trim behaviour). Non-destructive throughout: the
 * source is never touched. No-op if there's no video src.
 */
export function setEndAt(node: ScenarioNode, seconds: number | null): void {
  const video = node.data.video;
  if (!video) return;
  const next = { ...video };
  const start = typeof next.startAt === 'number' && next.startAt > 0 ? next.startAt : 0;
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > start)
    next.endAt = seconds;
  else delete next.endAt;
  updateNodeData(node.id, { video: next });
}

/**
 * Turn the Scene's watch gate on or off. ON writes the whole requirement object
 * (`{ v: 1 }`) — it carries no threshold and no tolerance, so there is nothing
 * else for an author to set and nothing for an importer to weaken. OFF DELETES
 * the field rather than storing a false, so a Scene without a gate serializes
 * exactly as it did before the gate existed. No-op if there's no video src.
 */
export function setRequireWatch(node: ScenarioNode, required: boolean): void {
  const video = node.data.video;
  if (!video) return;
  const next = { ...video };
  if (required) next.requireWatch = { v: 1 };
  else delete next.requireWatch;
  updateNodeData(node.id, { video: next });
}
