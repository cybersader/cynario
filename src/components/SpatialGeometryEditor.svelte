<script lang="ts">
  import type { SpatialGeometryV1, SpatialPointV1, SpatialRectGeometryV1 } from '@/types/scenario';
  import {
    MAX_SPATIAL_POLYGON_POINTS,
    insertPolygonPoint,
    removePolygonPoint,
    replacePolygonPoint,
    spatialGeometryProblem,
  } from '@/lib/spatial/spatialGeometry';

  let {
    geometry,
    minimumSpan,
    label = 'region',
    onCommit,
  }: {
    geometry: SpatialGeometryV1;
    minimumSpan: number;
    label?: string;
    onCommit: (geometry: SpatialGeometryV1) => void;
  } = $props();

  let error = $state<string | null>(null);
  const toPercent = (value: number) => Number((value * 100).toFixed(3));

  function commit(next: SpatialGeometryV1, input?: HTMLInputElement) {
    const problem = spatialGeometryProblem(next, minimumSpan);
    if (problem) {
      error = problem;
      if (input) {
        const previous = input.dataset.previousValue;
        if (previous !== undefined) input.value = previous;
      }
      return;
    }
    error = null;
    onCommit(next);
  }

  function updateRectangle(field: 'x' | 'y' | 'width' | 'height', input: HTMLInputElement) {
    if (geometry.kind !== 'rect') return;
    const value = Number(input.value) / 100;
    commit({ ...geometry, [field]: value }, input);
  }

  function updatePoint(index: number, field: keyof SpatialPointV1, input: HTMLInputElement) {
    if (geometry.kind !== 'polygon') return;
    const value = Number(input.value) / 100;
    commit(
      replacePolygonPoint(geometry, index, {
        ...geometry.points[index],
        [field]: value,
      }),
      input
    );
  }

  function insertAfter(index: number) {
    if (geometry.kind !== 'polygon') return;
    commit(insertPolygonPoint(geometry, index));
  }

  function removePoint(index: number) {
    if (geometry.kind !== 'polygon') return;
    commit(removePolygonPoint(geometry, index));
  }
</script>

<div class="mt-3" data-spatial-geometry-editor data-geometry-kind={geometry.kind}>
  {#if geometry.kind === 'rect'}
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {#each ['x', 'y', 'width', 'height'] as field}
        {@const value = geometry[field as keyof SpatialRectGeometryV1] as number}
        <label class="min-w-0">
          <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
            {field === 'width' ? 'Width' : field === 'height' ? 'Height' : field.toUpperCase()}
          </span>
          <span class="relative mt-1 block">
            <input
              type="number"
              min={field === 'width' || field === 'height' ? String(minimumSpan * 100) : '0'}
              max="100"
              step="0.1"
              value={toPercent(value)}
              data-previous-value={toPercent(value)}
              aria-label="{field} percentage: {label}"
              onchange={(event) =>
                updateRectangle(field as 'x' | 'y' | 'width' | 'height', event.currentTarget)}
              class="min-h-11 w-full rounded-md border border-border bg-canvas px-2 pr-6 text-right text-xs tabular-nums text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
            />
            <span
              class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-fg-faint"
              >%</span
            >
          </span>
        </label>
      {/each}
    </div>
  {:else}
    <div class="rounded-lg border border-border/70 bg-inset/20 p-2" data-polygon-vertex-editor>
      <div class="flex items-center justify-between gap-2">
        <p class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">Vertices</p>
        <span class="text-[10px] tabular-nums text-fg-faint">
          {geometry.points.length}/{MAX_SPATIAL_POLYGON_POINTS}
        </span>
      </div>
      <div class="mt-2 space-y-2">
        {#each geometry.points as point, index (`${index}:${point.x}:${point.y}`)}
          <div
            class="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-end gap-1.5"
          >
            <span
              class="flex min-h-11 min-w-7 items-center text-[11px] font-semibold text-fg-muted"
            >
              {index + 1}
            </span>
            {#each ['x', 'y'] as field}
              {@const value = point[field as keyof SpatialPointV1]}
              <label class="min-w-0">
                <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
                  {field.toUpperCase()}
                </span>
                <span class="relative mt-1 block">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.1"
                    value={toPercent(value)}
                    data-previous-value={toPercent(value)}
                    aria-label="Vertex {index + 1} {field.toUpperCase()} percentage: {label}"
                    onchange={(event) =>
                      updatePoint(index, field as keyof SpatialPointV1, event.currentTarget)}
                    class="min-h-11 w-full rounded-md border border-border bg-canvas px-2 pr-6 text-right text-xs tabular-nums text-fg focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15"
                  />
                  <span
                    class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-fg-faint"
                    >%</span
                  >
                </span>
              </label>
            {/each}
            <button
              type="button"
              disabled={geometry.points.length >= MAX_SPATIAL_POLYGON_POINTS}
              onclick={() => insertAfter(index)}
              class="min-h-11 min-w-11 rounded-md px-2 text-xs font-medium text-accent-strong hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Insert vertex after {index + 1}"
              title="Insert vertex after {index + 1}">＋</button
            >
            <button
              type="button"
              disabled={geometry.points.length <= 3}
              onclick={() => removePoint(index)}
              class="min-h-11 min-w-11 rounded-md px-2 text-xs font-medium text-failure hover:bg-failure/10 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="Remove vertex {index + 1}"
              title="Remove vertex {index + 1}">−</button
            >
          </div>
        {/each}
      </div>
    </div>
  {/if}

  {#if error}
    <p class="mt-2 text-[11px] text-failure" role="alert">{error}</p>
  {/if}
</div>
