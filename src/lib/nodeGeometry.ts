/**
 * Direction-aware node geometry (dd-2026-07-11 canvas-layout §3) — the
 * gating rework LR needs: input enters from the west, outputs leave to the
 * east, so the same node component serves TB and LR from one
 * `layoutDirection` read. Pulled out of UnifiedNode/NodeOutputs so the
 * direction→handle-side mapping is one small pure function, unit-testable
 * without mounting Svelte components.
 */
import { Position } from '@xyflow/svelte';
import type { LayoutDirection } from '@/stores/settingsStore';

/** Where a node's incoming (target) handle sits. TB: top. LR: west/left. */
export function targetHandlePosition(direction: LayoutDirection): Position {
  return direction === 'LR' ? Position.Left : Position.Top;
}

/**
 * Where a node's outgoing (source) handle sits for the single-default-handle
 * case (a node with no defined outputs). TB: bottom. LR: east/right.
 */
export function sourceHandlePosition(direction: LayoutDirection): Position {
  return direction === 'LR' ? Position.Right : Position.Bottom;
}

/**
 * Whether outputs should render as the LR right-column anatomy (§3b) — a
 * vertical list of full-width click targets terminated by hidden east-edge
 * handles, in-flow as part of the node (not an absolute overlay). Direction
 * owns the anatomy: LR gets the column; TB gets bottom click targets.
 */
export function useOutputColumnAnatomy(direction: LayoutDirection): boolean {
  return direction === 'LR';
}
