import { tick } from 'svelte';
import { get, writable } from 'svelte/store';
import { confirmAction } from '@/stores/confirmStore';
import { currentScenario } from '@/stores/scenarioStore';
import { requestedLens } from '@/components/scene-editor/airy/sceneLenses';
import { imageRegionFor, imageRegionsFor } from '@/lib/image/imageScene';
import {
  createImageRegion,
  deleteImageRegion,
  selectedImageRegionId,
} from '@/lib/image/imageEditing';
import { coerceRegion, regionsFor } from '@/lib/video/videoScene';
import { createRegion, deleteRegion, selectedRegionId } from '@/lib/video/regionEditing';
import { getNodeOutputs, type Output, type ScenarioNode } from '@/types/scenario';
import { translateSpatialGeometry } from '@/lib/spatial/spatialGeometry';

export type SpatialMediaKind = 'image' | 'video';

export interface RegionActionTarget {
  nodeId: string;
  outputId: string;
  mediaKind: SpatialMediaKind;
}

interface RegionActionMenuState {
  target: RegionActionTarget;
  anchor: DOMRect;
  trigger: HTMLElement;
}

export interface RegionFocusRequest extends RegionActionTarget {
  nonce: number;
}

export const regionActionMenu = writable<RegionActionMenuState | null>(null);
export const regionFocusRequest = writable<RegionFocusRequest | null>(null);

let focusNonce = 0;

function pointRect(x: number, y: number, fallback: DOMRect): DOMRect {
  return {
    x,
    y,
    left: x,
    right: x,
    top: y,
    bottom: y,
    width: 0,
    height: 0,
    toJSON: () => ({ ...fallback.toJSON?.(), x, y, left: x, right: x, top: y, bottom: y }),
  } as DOMRect;
}

export function openRegionActionMenu(
  target: RegionActionTarget,
  trigger: HTMLElement,
  point?: { x: number; y: number }
): void {
  selectRegionTarget(target);
  const triggerRect = trigger.getBoundingClientRect();
  regionActionMenu.set({
    target,
    trigger,
    anchor: point ? pointRect(point.x, point.y, triggerRect) : triggerRect,
  });
}

export function closeRegionActionMenu(restoreFocus = true): void {
  const state = get(regionActionMenu);
  regionActionMenu.set(null);
  if (restoreFocus) state?.trigger.focus({ preventScroll: true });
}

export function contextMenuKey(event: KeyboardEvent): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
}

export function selectRegionTarget(target: RegionActionTarget): void {
  if (target.mediaKind === 'image') selectedImageRegionId.set(target.outputId);
  else selectedRegionId.set(target.outputId);
}

export async function editRegionTarget(target: RegionActionTarget): Promise<void> {
  selectRegionTarget(target);
  requestedLens.set('regions');
  regionFocusRequest.set({ ...target, nonce: ++focusNonce });
  await tick();
}

function outputFor(node: ScenarioNode, outputId: string): Output | null {
  return getNodeOutputs(node).find((output) => output.id === outputId) ?? null;
}

function duplicateImageRegion(node: ScenarioNode, output: Output): string | null {
  const region = imageRegionFor(output);
  if (!region) return null;
  return createImageRegion(
    node.id,
    translateSpatialGeometry(region.geometry),
    `${output.label || 'Region'} copy`
  ).id;
}

function duplicateVideoRegion(node: ScenarioNode, output: Output): string | null {
  const region = coerceRegion(output.presentations?.video);
  if (!region) return null;
  return createRegion(
    node,
    { ...region, geometry: translateSpatialGeometry(region.geometry) },
    `${output.label || 'Region'} copy`
  );
}

export async function duplicateRegionTarget(target: RegionActionTarget): Promise<string | null> {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((candidate) => candidate.id === target.nodeId);
  const output = node ? outputFor(node, target.outputId) : null;
  if (!node || !output) return null;

  const duplicateId =
    target.mediaKind === 'image'
      ? duplicateImageRegion(node, output)
      : duplicateVideoRegion(node, output);
  if (!duplicateId) return null;

  const nextTarget = { ...target, outputId: duplicateId };
  selectRegionTarget(nextTarget);
  requestedLens.set('regions');
  regionFocusRequest.set({ ...nextTarget, nonce: ++focusNonce });
  return duplicateId;
}

export async function deleteRegionTarget(
  target: RegionActionTarget,
  returnFocus?: HTMLElement | null
): Promise<boolean> {
  const scenario = get(currentScenario);
  const node = scenario?.nodes.find((candidate) => candidate.id === target.nodeId);
  const output = node ? outputFor(node, target.outputId) : null;
  if (!scenario || !node || !output) return false;

  const connected = scenario.edges.some(
    (edge) => edge.source === target.nodeId && edge.sourceHandle === target.outputId
  );
  if (connected) {
    const confirmed = await confirmAction(
      {
        title: 'Delete connected region?',
        message:
          'Deleting this region also removes its Path and the Rules/effects attached to that Path. You can undo this action.',
        confirmLabel: 'Delete region and Path',
        danger: true,
      },
      returnFocus
    );
    if (!confirmed) return false;
  }

  if (target.mediaKind === 'image') deleteImageRegion(target.nodeId, target.outputId);
  else deleteRegion(node, target.outputId);
  return true;
}

export function consumeRegionFocusRequest(nonce: number): void {
  regionFocusRequest.update((request) => (request?.nonce === nonce ? null : request));
}

export function reconcileRegionSelection(
  node: ScenarioNode | null,
  mediaKind: SpatialMediaKind
): void {
  const selected = get(mediaKind === 'image' ? selectedImageRegionId : selectedRegionId);
  if (!selected) return;
  const exists =
    node &&
    (mediaKind === 'image' ? imageRegionsFor(node).has(selected) : regionsFor(node).has(selected));
  if (exists) return;
  if (mediaKind === 'image') selectedImageRegionId.set(null);
  else selectedRegionId.set(null);
}
