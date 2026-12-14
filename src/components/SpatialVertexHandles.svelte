<script lang="ts">
  import type { SpatialPointV1, SpatialPolygonGeometryV1 } from '@/types/scenario';
  import {
    replacePolygonPoint,
    spatialGeometryProblem,
    spatialPolygonPointsAttribute,
  } from '@/lib/spatial/spatialGeometry';

  let {
    geometry,
    minimumSpan,
    label = 'region',
    color = 'rgb(var(--accent))',
    onCommit,
  }: {
    geometry: SpatialPolygonGeometryV1;
    minimumSpan: number;
    label?: string;
    color?: string;
    onCommit: (geometry: SpatialPolygonGeometryV1) => void;
  } = $props();

  let rootEl = $state<HTMLElement | null>(null);
  let draft = $state<SpatialPolygonGeometryV1 | null>(null);
  let drag = $state<{
    pointerId: number;
    index: number;
    trigger: HTMLButtonElement;
  } | null>(null);
  let message = $state('');

  const displayed = $derived(draft ?? geometry);

  function normalizedPoint(event: PointerEvent): SpatialPointV1 | null {
    const bounds = rootEl?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width)),
      y: Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height)),
    };
  }

  function beginDrag(event: PointerEvent, index: number) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget as HTMLButtonElement;
    draft = geometry;
    drag = { pointerId: event.pointerId, index, trigger };
    message = `Moving vertex ${index + 1}.`;
    try {
      trigger.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an enhancement; an in-bounds release still settles.
    }
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId || !draft) return;
    const point = normalizedPoint(event);
    if (!point) return;
    draft = replacePolygonPoint(draft, drag.index, point);
  }

  function releaseCapture() {
    if (!drag) return;
    try {
      if (drag.trigger.hasPointerCapture?.(drag.pointerId)) {
        drag.trigger.releasePointerCapture(drag.pointerId);
      }
    } catch {
      // Capture may already be gone after pointercancel.
    }
  }

  function settleDrag(event: PointerEvent) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = draft;
    const index = drag.index;
    releaseCapture();
    drag = null;
    draft = null;
    if (!next) return;
    const problem = spatialGeometryProblem(next, minimumSpan);
    if (problem) {
      message = `Vertex ${index + 1} reverted: ${problem}`;
      return;
    }
    message = `Vertex ${index + 1} moved.`;
    onCommit(next);
  }

  function cancelDrag(event?: Event) {
    event?.preventDefault();
    event?.stopPropagation();
    const index = drag?.index;
    releaseCapture();
    drag = null;
    draft = null;
    message = index === undefined ? '' : `Vertex ${index + 1} move cancelled.`;
  }

  function nudge(event: KeyboardEvent, index: number) {
    const directions: Record<string, SpatialPointV1> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    };
    if (event.key === 'Escape' && drag) {
      cancelDrag(event);
      return;
    }
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 0.01 : 0.001;
    const current = geometry.points[index];
    const next = replacePolygonPoint(geometry, index, {
      x: current.x + direction.x * step,
      y: current.y + direction.y * step,
    });
    const problem = spatialGeometryProblem(next, minimumSpan);
    if (problem) {
      message = `Vertex ${index + 1} cannot move farther in that direction.`;
      return;
    }
    message = `Vertex ${index + 1} nudged to ${Number((next.points[index].x * 100).toFixed(3))}%, ${Number((next.points[index].y * 100).toFixed(3))}%.`;
    onCommit(next);
  }
</script>

<div
  bind:this={rootEl}
  class="pointer-events-none absolute inset-0 z-[4]"
  data-spatial-vertex-handles
  onpointermove={moveDrag}
  onpointerup={settleDrag}
  onpointercancel={cancelDrag}
>
  {#if draft}
    <svg
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      <polygon
        points={spatialPolygonPointsAttribute(displayed.points)}
        fill="none"
        stroke={color}
        stroke-width="1"
        stroke-dasharray="3 2"
        vector-effect="non-scaling-stroke"
      />
    </svg>
  {/if}

  {#each displayed.points as point, index}
    <button
      type="button"
      data-spatial-vertex-index={index}
      data-region-selection-keep
      aria-label="Vertex {index + 1} of {label}"
      title="Drag vertex {index + 1}; Arrow keys nudge, Shift+Arrow moves farther"
      onpointerdown={(event) => beginDrag(event, index)}
      onkeydown={(event) => nudge(event, index)}
      class="pointer-events-auto absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-1 focus-visible:ring-offset-black"
      style="left:{point.x * 100}%; top:{point.y * 100}%"
    >
      <span
        aria-hidden="true"
        class="h-3.5 w-3.5 rounded-full border-2 border-white shadow"
        style="background-color:{color}"
      ></span>
    </button>
  {/each}
  <p class="sr-only" role="status" aria-live="polite">{message}</p>
</div>
