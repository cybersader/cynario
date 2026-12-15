<script lang="ts">
  import { tick } from 'svelte';
  import type { GateResult } from '@/lib/runtime/playerRuntime';
  import type { ImageRegionV2, Output, SpatialGeometryV1, SpatialPointV1 } from '@/types/scenario';
  import { MIN_IMAGE_REGION_SIZE } from '@/lib/image/imageScene';
  import { contextMenuKey, openRegionActionMenu } from '@/lib/spatial/regionActions';
  import SpatialVertexHandles from './SpatialVertexHandles.svelte';
  import {
    MAX_SPATIAL_POLYGON_POINTS,
    appendPolygonPoint,
    beginSpatialDrag,
    createPolygonGeometry,
    extendSpatialDrag,
    finishSpatialDrag,
    spatialGeometryBounds,
    spatialPolygonClipPath,
    spatialPolygonPointsAttribute,
    type SpatialDragGesture,
  } from '@/lib/spatial/spatialGeometry';

  export interface SpatialHotspot {
    output: Output;
    gate: GateResult;
    region: ImageRegionV2;
  }

  export type SpatialAuthoringTool = 'browse' | 'rectangle' | 'polygon' | 'lasso';

  let {
    mode,
    nodeId = null,
    hotspots = [],
    selectedId = null,
    authoringTool = 'browse',
    interactionLocked = false,
    advanceVia = () => {},
    onSelectRegion,
    onCreateRegion,
    onUpdateRegion,
  }: {
    mode: 'play' | 'edit' | 'view';
    nodeId?: string | null;
    hotspots?: SpatialHotspot[];
    selectedId?: string | null;
    authoringTool?: SpatialAuthoringTool;
    interactionLocked?: boolean;
    advanceVia?: (output: Output) => void;
    onSelectRegion?: (outputId: string | null) => void;
    onCreateRegion?: (geometry: SpatialGeometryV1) => void;
    onUpdateRegion?: (outputId: string, geometry: SpatialGeometryV1) => void;
  } = $props();

  let overlayEl = $state<HTMLElement | null>(null);
  let drag = $state<SpatialDragGesture | null>(null);
  let dragPointerId = $state<number | null>(null);
  let polygonPoints = $state<SpatialPointV1[]>([]);
  let draftMessage = $state('');
  let previousTool: SpatialAuthoringTool = 'browse';

  const visibleHotspots = $derived(hotspots.filter((hotspot) => hotspot.gate.visible));
  const selectedHotspot = $derived(
    visibleHotspots.find((hotspot) => hotspot.output.id === selectedId) ?? null
  );
  const authoringActive = $derived(mode === 'edit' && authoringTool !== 'browse');
  const percent = (value: number) => `${value * 100}%`;
  const reasonId = (id: string) => `image-hotspot-reason-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const disabledReason = (gate: GateResult) =>
    gate.reason?.trim() || 'This choice is unavailable until its requirement is met.';

  $effect(() => {
    const tool = authoringTool;
    if (tool === previousTool) return;
    previousTool = tool;
    cancelActiveDraft();
    if (mode === 'edit' && tool !== 'browse') {
      void tick().then(() => overlayEl?.focus({ preventScroll: true }));
    }
  });

  function normalizedPoint(event: PointerEvent): SpatialPointV1 | null {
    const rect = overlayEl?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function releasePointer(pointerId: number | null) {
    if (pointerId === null) return;
    try {
      if (overlayEl?.hasPointerCapture?.(pointerId)) overlayEl.releasePointerCapture(pointerId);
    } catch {
      // Capture can already be gone after an OS-level cancellation.
    }
  }

  function cancelActiveDraft() {
    releasePointer(dragPointerId);
    drag = null;
    dragPointerId = null;
    polygonPoints = [];
    draftMessage = '';
  }

  function beginAuthoring(event: PointerEvent) {
    if (!authoringActive || event.button !== 0) return;
    if ((event.target as HTMLElement | null)?.closest('[data-spatial-draft-control]')) return;
    const point = normalizedPoint(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectRegion?.(null);

    if (authoringTool === 'polygon') {
      if (polygonPoints.length >= MAX_SPATIAL_POLYGON_POINTS) {
        draftMessage = `Polygon limit reached: ${MAX_SPATIAL_POLYGON_POINTS} points.`;
        return;
      }
      polygonPoints = appendPolygonPoint(polygonPoints, point);
      draftMessage = `${polygonPoints.length} ${polygonPoints.length === 1 ? 'point' : 'points'}.`;
      return;
    }

    if (authoringTool !== 'rectangle' && authoringTool !== 'lasso') return;
    drag = beginSpatialDrag(authoringTool === 'rectangle' ? 'rect' : 'lasso', point);
    dragPointerId = event.pointerId;
    try {
      overlayEl?.setPointerCapture?.(event.pointerId);
    } catch {
      // Pointer capture is an enhancement; an in-bounds release still completes.
    }
  }

  function extendAuthoring(event: PointerEvent) {
    if (!drag || dragPointerId !== event.pointerId) return;
    const point = normalizedPoint(event);
    if (!point) return;
    drag = extendSpatialDrag(drag, point);
  }

  function finishAuthoring(event: PointerEvent) {
    if (!drag || dragPointerId !== event.pointerId) return;
    const point = normalizedPoint(event);
    const settled = point ? extendSpatialDrag(drag, point, 0) : drag;
    releasePointer(event.pointerId);
    drag = null;
    dragPointerId = null;
    const geometry = finishSpatialDrag(settled, MIN_IMAGE_REGION_SIZE);
    if (geometry) onCreateRegion?.(geometry);
  }

  function cancelDrag(event: PointerEvent) {
    if (!drag || dragPointerId !== event.pointerId) return;
    releasePointer(event.pointerId);
    drag = null;
    dragPointerId = null;
  }

  function finishPolygon() {
    const geometry = createPolygonGeometry(polygonPoints, MIN_IMAGE_REGION_SIZE);
    if (!geometry) {
      draftMessage =
        'Add at least three non-collinear points spanning 3% of the image before finishing.';
      return;
    }
    polygonPoints = [];
    draftMessage = '';
    onCreateRegion?.(geometry);
  }

  function undoPolygonPoint() {
    if (!polygonPoints.length) return;
    polygonPoints = polygonPoints.slice(0, -1);
    draftMessage = polygonPoints.length
      ? `${polygonPoints.length} ${polygonPoints.length === 1 ? 'point' : 'points'}.`
      : 'Polygon cancelled.';
  }

  function handleAuthoringKey(event: KeyboardEvent) {
    if (!authoringActive || authoringTool !== 'polygon') return;
    if (event.key === 'Enter') {
      event.preventDefault();
      finishPolygon();
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      undoPolygonPoint();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelActiveDraft();
    }
  }

  function activate(hotspot: SpatialHotspot) {
    if (mode === 'edit') {
      onSelectRegion?.(hotspot.output.id);
      return;
    }
    if (mode !== 'play' || interactionLocked || !hotspot.gate.enabled) return;
    advanceVia(hotspot.output);
  }

  function openMenu(
    event: MouseEvent | KeyboardEvent,
    hotspot: SpatialHotspot,
    point?: { x: number; y: number }
  ) {
    if (mode !== 'edit' || !nodeId) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectRegion?.(hotspot.output.id);
    openRegionActionMenu(
      { nodeId, outputId: hotspot.output.id, mediaKind: 'image' },
      event.currentTarget as HTMLElement,
      point
    );
  }
</script>

<!-- The overlay owns only spatial presentation. Routing remains entirely in the
     supplied advanceVia callback, so this component cannot bypass runtime gates,
     effects, play-log recording, edge resolution, or unconnected-path handling. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  bind:this={overlayEl}
  class="absolute inset-0 z-[2] {authoringActive
    ? 'cursor-crosshair touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent'
    : ''}"
  data-spatial-region-overlay
  data-authoring-tool={mode === 'edit' ? authoringTool : undefined}
  role={authoringActive ? 'application' : undefined}
  aria-label={authoringActive ? `${authoringTool} authoring canvas` : undefined}
  tabindex={authoringActive ? 0 : undefined}
  onpointerdown={beginAuthoring}
  onpointermove={extendAuthoring}
  onpointerup={finishAuthoring}
  onpointercancel={cancelDrag}
  onkeydown={handleAuthoringKey}
>
  {#each visibleHotspots as hotspot (hotspot.output.id)}
    {@const geometry = hotspot.region.geometry}
    {@const bounds = spatialGeometryBounds(geometry)}
    {@const polygon = geometry.kind === 'polygon'}
    {@const selected = selectedId === hotspot.output.id}
    {@const disabled = mode === 'play' && (interactionLocked || !hotspot.gate.enabled)}
    <button
      type="button"
      data-image-region-id={hotspot.output.id}
      disabled={mode === 'play' && interactionLocked}
      data-region-selection-keep={mode === 'edit' ? '' : undefined}
      aria-label={hotspot.output.label || 'Image hotspot'}
      aria-pressed={mode === 'edit' ? selected : undefined}
      aria-disabled={disabled ? 'true' : undefined}
      aria-describedby={disabled ? reasonId(hotspot.output.id) : undefined}
      tabindex={authoringActive ? -1 : undefined}
      onclick={(event) => {
        event.stopPropagation();
        activate(hotspot);
      }}
      oncontextmenu={(event) => openMenu(event, hotspot, { x: event.clientX, y: event.clientY })}
      onkeydown={(event) => contextMenuKey(event) && openMenu(event, hotspot)}
      class="group absolute overflow-visible transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black {authoringActive
        ? 'pointer-events-none'
        : ''} {polygon ? '' : 'rounded-md border-2'} {selected
        ? 'border-accent bg-accent/25 shadow-[0_0_0_2px_rgb(var(--accent)/0.28)]'
        : disabled
          ? 'cursor-not-allowed border-white/80 bg-black/35'
          : 'border-white/90 bg-black/20 hover:bg-accent/30'}"
      style:left={percent(bounds.x)}
      style:top={percent(bounds.y)}
      style:width={percent(bounds.width)}
      style:height={percent(bounds.height)}
      style:clip-path={geometry.kind === 'polygon' ? spatialPolygonClipPath(geometry) : undefined}
    >
      <span
        class="absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded bg-black/75 px-1.5 py-0.5 text-[11px] font-semibold leading-tight text-white shadow-sm"
        >{hotspot.output.label || 'Choice'}</span
      >
    </button>
    {#if geometry.kind === 'polygon'}
      <svg
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 h-full w-full {selected
          ? 'text-accent'
          : disabled
            ? 'text-white/80'
            : 'text-white/90'}"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
      >
        <polygon
          points={spatialPolygonPointsAttribute(geometry.points)}
          fill="none"
          stroke="currentColor"
          stroke-width="0.5"
          vector-effect="non-scaling-stroke"
        />
      </svg>
    {/if}
    {#if disabled}
      <span id={reasonId(hotspot.output.id)} class="sr-only">{disabledReason(hotspot.gate)}</span>
    {/if}
  {/each}

  {#if drag?.tool === 'rect'}
    <div
      aria-hidden="true"
      data-image-region-draft
      class="pointer-events-none absolute rounded-md border-2 border-dashed border-accent bg-accent/20"
      style:left={percent(drag.draft.x)}
      style:top={percent(drag.draft.y)}
      style:width={percent(drag.draft.width)}
      style:height={percent(drag.draft.height)}
    ></div>
  {/if}

  {#if drag?.tool === 'lasso' || polygonPoints.length}
    {@const points = drag?.tool === 'lasso' ? drag.points : polygonPoints}
    <svg
      aria-hidden="true"
      data-image-polygon-draft
      class="pointer-events-none absolute inset-0 h-full w-full overflow-visible text-accent"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      {#if polygonPoints.length >= 3 && drag?.tool !== 'lasso'}
        <polygon
          points={spatialPolygonPointsAttribute(points)}
          fill="currentColor"
          fill-opacity="0.14"
          stroke="currentColor"
          stroke-width="0.75"
          stroke-dasharray="3 2"
          vector-effect="non-scaling-stroke"
        />
      {:else}
        <polyline
          points={spatialPolygonPointsAttribute(points)}
          fill="none"
          stroke="currentColor"
          stroke-width="0.75"
          stroke-dasharray="3 2"
          vector-effect="non-scaling-stroke"
        />
      {/if}
      {#if drag?.tool !== 'lasso'}
        {#each polygonPoints as point, index}
          <circle
            cx={point.x * 100}
            cy={point.y * 100}
            r={index === 0 ? 1.25 : 0.9}
            fill="currentColor"
            vector-effect="non-scaling-stroke"
          />
        {/each}
      {/if}
    </svg>
  {/if}

  {#if authoringTool === 'polygon' && polygonPoints.length}
    {@const first = polygonPoints[0]}
    {#if polygonPoints.length >= 3}
      <button
        type="button"
        data-spatial-draft-control
        data-polygon-first-point
        aria-label="Finish polygon at first point"
        title="Finish polygon"
        onpointerdown={(event) => event.stopPropagation()}
        onclick={(event) => {
          event.stopPropagation();
          finishPolygon();
        }}
        class="absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        style:left={percent(first.x)}
        style:top={percent(first.y)}
      >
        <span class="h-3.5 w-3.5 rounded-full border-2 border-white bg-accent shadow"></span>
      </button>
    {/if}

    <div
      data-spatial-draft-control
      data-polygon-draft-controls
      onpointerdown={(event) => event.stopPropagation()}
      class="pointer-events-none absolute bottom-2 left-1/2 z-20 flex w-max max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 rounded-lg border border-border bg-surface/95 p-1.5 shadow-lg backdrop-blur"
    >
      <span class="px-1 text-[11px] tabular-nums text-fg-muted">
        {polygonPoints.length}/{MAX_SPATIAL_POLYGON_POINTS} points
      </span>
      <button
        type="button"
        onclick={undoPolygonPoint}
        class="pointer-events-auto min-h-11 rounded-md px-2.5 text-xs font-medium text-fg-muted hover:bg-inset hover:text-fg"
        >Undo point</button
      >
      <button
        type="button"
        disabled={polygonPoints.length < 3}
        onclick={finishPolygon}
        class="pointer-events-auto min-h-11 rounded-md bg-accent px-2.5 text-xs font-semibold text-accent-fg disabled:cursor-not-allowed disabled:opacity-45"
        >Finish polygon</button
      >
      <button
        type="button"
        onclick={cancelActiveDraft}
        class="pointer-events-auto min-h-11 rounded-md px-2.5 text-xs font-medium text-fg-muted hover:bg-inset hover:text-fg"
        >Cancel</button
      >
    </div>
  {/if}

  {#if mode === 'edit' && authoringTool === 'browse' && selectedHotspot?.region.geometry.kind === 'polygon'}
    <SpatialVertexHandles
      geometry={selectedHotspot.region.geometry}
      minimumSpan={MIN_IMAGE_REGION_SIZE}
      label={selectedHotspot.output.label || 'image region'}
      onCommit={(geometry) => onUpdateRegion?.(selectedHotspot.output.id, geometry)}
    />
  {/if}
  <p class="sr-only" role="status" aria-live="polite">{draftMessage}</p>
</div>
