<script lang="ts">
  import { BaseEdge, EdgeLabel, getSmoothStepPath, type EdgeProps } from '@xyflow/svelte';
  import type { LayoutEdgeRoute } from '@/lib/layoutEngines';
  import { routedEdgeGeometry } from '@/lib/layoutResult';

  type $$Props = EdgeProps;

  export let id: $$Props['id'];
  export let sourceX: $$Props['sourceX'];
  export let sourceY: $$Props['sourceY'];
  export let targetX: $$Props['targetX'];
  export let targetY: $$Props['targetY'];
  export let sourcePosition: $$Props['sourcePosition'];
  export let targetPosition: $$Props['targetPosition'];
  export let data: $$Props['data'] = {};
  export let markerEnd: $$Props['markerEnd'] = undefined;
  export let style: $$Props['style'] = undefined;
  export let selected: $$Props['selected'] = false;

  // Get the label from edge data
  $: label = data?.label || '';

  // Fan parallel edges (same source→target pair) apart so they don't overlap.
  // Offset the elbow perpendicular to the edge's dominant direction.
  $: parallelIndex = (data?.parallelIndex as number) ?? 0;
  $: parallelCount = (data?.parallelCount as number) ?? 1;
  $: spread = parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * 30 : 0;
  $: vertical = Math.abs(targetY - sourceY) >= Math.abs(targetX - sourceX);
  $: centerOffset = vertical
    ? { centerX: (sourceX + targetX) / 2 + spread }
    : { centerY: (sourceY + targetY) / 2 + spread };

  // A successful ELK tidy supplies absolute orthogonal sections. Every other
  // edge (Dagre, edits after layout, partial/malformed routes) keeps the existing
  // smooth-step path and parallel-edge spread.
  $: routed = routedEdgeGeometry(data?.route as LayoutEdgeRoute | undefined);
  $: fallback = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    ...centerOffset,
  });
  $: edgePath = routed?.path ?? fallback[0];
  $: labelX = routed?.labelX ?? fallback[1];
  $: labelY = routed?.labelY ?? fallback[2];
</script>

<BaseEdge {id} path={edgePath} {markerEnd} {style} />

{#if label}
  <EdgeLabel x={labelX} y={labelY} class="edge-label-container">
    <div class="edge-label" class:selected>
      <span class="edge-label-text">{label}</span>
    </div>
  </EdgeLabel>
{/if}

<style>
  /* xyflow's <EdgeLabel> wrapper paints a default background via
     --xy-edge-label-background-color, whose DARK value is keyed on
     `.svelte-flow.dark`. Our theme puts `.dark` on <html>, so that selector
     never matches and the wrapper stays the light default (#ffffff) — that's the
     "white bg in dark mode". Neutralize the wrapper; the .edge-label below is the
     actual themed chip. */
  :global(.svelte-flow__edge-label) {
    background: transparent;
    padding: 0;
  }

  /* Tokens (rgb channel vars) auto-swap under .dark — one rule set, themes itself. */
  .edge-label {
    font-size: 10px;
    background: rgb(var(--surface));
    border: 1px solid rgb(var(--border));
    border-radius: 4px;
    padding: 2px 6px;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
    white-space: nowrap;
    max-width: 100px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .edge-label.selected {
    border-color: rgb(var(--accent));
    background: rgb(var(--surface-2));
    box-shadow: 0 0 0 2px rgb(var(--accent) / 0.35);
  }

  .edge-label-text {
    color: rgb(var(--fg));
  }
</style>
