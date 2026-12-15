<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { ICON } from '@/components/marketplace/icons';
  import type { NarrativeTopology } from '@/lib/scenarioTopology';
  import { layoutNarrativeDiagram, type DiagramPoint } from './layoutNarrativeDiagram';
  import NarrativeSceneGlyph from './NarrativeSceneGlyph.svelte';

  let { topology, ariaLabel }: { topology: NarrativeTopology; ariaLabel: string } = $props();
  const id = $props.id();
  let viewport: HTMLDivElement;
  let narrow = $state(false);
  let width = $state(0);
  let height = $state(0);
  let view = $state({ x: 0, y: 0, scale: 1 });
  let dragging = $state(false);
  const direction = $derived(narrow ? 'TB' : 'LR');
  const graph = $derived(layoutNarrativeDiagram(topology, direction));
  const titles = $derived(new Map(topology.scenes.map(({ id, title }) => [id, title])));
  const toolbarInset = $derived(narrow ? 56 : 0);
  const pointers = new Map<number, DiagramPoint>();

  function fitScale() {
    if (!width || height <= 36 + toolbarInset) return 1;
    return Math.min(1, width / graph.width, (height - 36 - toolbarInset) / graph.height);
  }

  function fit() {
    const scale = fitScale();
    view = {
      scale,
      x: (width - graph.width * scale) / 2,
      y: (height - graph.height * scale + toolbarInset) / 2,
    };
  }

  function atStart() {
    if (fitScale() > 0.72 || !graph.start) return fit();
    const scale = 0.85;
    const { x, y } = graph.start;
    view = narrow
      ? {
          scale,
          x: width / 2 - x * scale,
          y: toolbarInset + 8 - (y - graph.nodeHeight / 2) * scale,
        }
      : { scale, x: 24 - (x - graph.nodeWidth / 2) * scale, y: height / 2 - y * scale };
  }

  function zoom(factor: number, anchor = { x: width / 2, y: height / 2 }) {
    const scale = Math.max(Math.min(0.15, fitScale()), Math.min(2, view.scale * factor));
    view = {
      scale,
      x: anchor.x - ((anchor.x - view.x) * scale) / view.scale,
      y: anchor.y - ((anchor.y - view.y) * scale) / view.scale,
    };
  }

  function pan(x: number, y: number) {
    view = { ...view, x: view.x + x, y: view.y + y };
  }

  function localPoint(event: MouseEvent): DiagramPoint {
    const bounds = viewport.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function pointerDown(event: PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2) return;
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, localPoint(event));
    dragging = true;
  }

  function pointerMove(event: PointerEvent) {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const after = localPoint(event);
    const other = [...pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const distance = Math.hypot(before.x - other.x, before.y - other.y);
      if (distance > 0) {
        zoom(Math.hypot(after.x - other.x, after.y - other.y) / distance, {
          x: (before.x + other.x) / 2,
          y: (before.y + other.y) / 2,
        });
      }
      pan((after.x - before.x) / 2, (after.y - before.y) / 2);
    } else {
      pan(after.x - before.x, after.y - before.y);
    }
    pointers.set(event.pointerId, after);
  }

  function pointerEnd(event: PointerEvent) {
    pointers.delete(event.pointerId);
    dragging = pointers.size > 0;
  }

  function navigate(event: KeyboardEvent) {
    const actions: Record<string, () => void> = {
      ArrowUp: () => pan(0, 48),
      ArrowDown: () => pan(0, -48),
      ArrowLeft: () => pan(48, 0),
      ArrowRight: () => pan(-48, 0),
      '+': () => zoom(1.25),
      '=': () => zoom(1.25),
      '-': () => zoom(0.8),
      '0': fit,
      Home: atStart,
    };
    const action = actions[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  }

  onMount(() => {
    const media = window.matchMedia('(max-width: 639px)');
    function size() {
      narrow = media.matches;
      width = viewport.clientWidth;
      height = viewport.clientHeight;
    }
    function wheel(event: WheelEvent) {
      if (document.activeElement !== viewport && !event.ctrlKey) return;
      event.preventDefault();
      zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, localPoint(event));
    }
    size();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(size);
    observer?.observe(viewport);
    media.addEventListener('change', size);
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer?.disconnect();
      media.removeEventListener('change', size);
      viewport.removeEventListener('wheel', wheel);
    };
  });

  $effect(() => {
    if (width && height && graph.width) untrack(atStart);
  });
</script>

{#snippet icon(name: keyof typeof ICON)}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="size-4"
  >
    {@html ICON[name]}
  </svg>
{/snippet}

<div data-scenario-narrative-map-direction={direction}>
  <p id={`${id}-help`} class="mb-2 text-xs text-fg-muted">
    {narrow
      ? 'Drag to pan or pinch to zoom.'
      : 'Drag to pan. Focus the diagram to zoom with the wheel or use arrow keys to pan.'}
  </p>
  <div class="diagram-frame">
    <!-- A focusable diagram viewport provides drag, zoom, and equivalent keyboard controls. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="diagram-viewport"
      class:dragging
      bind:this={viewport}
      role="group"
      tabindex="0"
      aria-label={ariaLabel}
      aria-describedby={`${id}-help`}
      onpointerdown={pointerDown}
      onpointermove={pointerMove}
      onpointerup={pointerEnd}
      onpointercancel={pointerEnd}
      onlostpointercapture={pointerEnd}
      onkeydown={navigate}
    >
      <svg class="diagram-svg" width="100%" height="100%" aria-hidden="true">
        <defs>
          <marker
            id={`${id}-arrow`}
            viewBox="0 0 8 8"
            markerWidth="7"
            markerHeight="7"
            refX="8"
            refY="4"
            orient="auto"
          >
            <path d="M0 0L8 4 0 8z" fill="context-stroke" />
          </marker>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`} data-narrative-camera>
          {#each graph.paths as path (path)}
            <path d={path.d} class="wire" class:loop={path.loop} marker-end={`url(#${id}-arrow)`}>
              <title
                >{titles.get(path.source)} to {titles.get(path.target)}{path.labels.length
                  ? `: ${path.labels.join(', ')}`
                  : ''}</title
              >
            </path>
          {/each}
          {#each graph.paths as path (path)}
            {#if path.label}
              <g
                transform={`translate(${path.labelX} ${path.labelY})`}
                class="wire-label"
                class:loop={path.loop}
              >
                <rect x={-path.labelWidth / 2} y="-8" width={path.labelWidth} height="16" rx="8" />
                <text text-anchor="middle" dominant-baseline="central">{path.label}</text>
              </g>
            {/if}
          {/each}
          {#each graph.scenes as scene (scene.id)}
            <g
              transform={`translate(${scene.x - graph.nodeWidth / 2} ${scene.y - graph.nodeHeight / 2})`}
              data-topology-node={scene.id}
              data-kind={scene.kind}
            >
              <title>{scene.title}{scene.preview !== scene.title ? `: ${scene.preview}` : ''}</title
              >
              <rect class="scene-card" width={graph.nodeWidth} height={graph.nodeHeight} rx="9" />
              <rect
                class="scene-stripe"
                x="0.5"
                y="8"
                width="3"
                height={graph.nodeHeight - 16}
                rx="1.5"
              />
              <NarrativeSceneGlyph kind={scene.kind} x={11} y={graph.nodeHeight / 2 - 6} />
              <foreignObject x="28" y="0" width={graph.nodeWidth - 36} height={graph.nodeHeight}>
                <div class="scene-copy"><span class="line-clamp-2">{scene.title}</span></div>
              </foreignObject>
            </g>
          {/each}
        </g>
      </svg>
    </div>

    <div class="diagram-tools" role="group" aria-label="Diagram controls">
      <button type="button" aria-label="Go to start" title="Go to start" onclick={atStart}
        >{@render icon('play')}</button
      >
      <button type="button" aria-label="Zoom out" title="Zoom out" onclick={() => zoom(0.8)}
        >{@render icon('minus')}</button
      >
      <span
        class="w-10 text-center text-xs font-semibold tabular-nums text-fg-muted"
        aria-label="Zoom level">{Math.round(view.scale * 100)}%</span
      >
      <button type="button" aria-label="Zoom in" title="Zoom in" onclick={() => zoom(1.25)}
        >{@render icon('plus')}</button
      >
      <button type="button" aria-label="Fit to view" title="Fit to view" onclick={fit}
        >{@render icon('fit')}</button
      >
    </div>

    {#if !narrow && width}
      <svg class="minimap" viewBox={`0 0 ${graph.width} ${graph.height}`} aria-hidden="true">
        {#each graph.paths as path (path)}<path d={path.d} class="wire" />{/each}
        {#each graph.scenes as scene (scene.id)}
          <rect
            class="scene-card"
            x={scene.x - graph.nodeWidth / 2}
            y={scene.y - graph.nodeHeight / 2}
            width={graph.nodeWidth}
            height={graph.nodeHeight}
            rx="9"
          />
        {/each}
        <rect
          class="minimap-view"
          x={-view.x / view.scale}
          y={-view.y / view.scale}
          width={width / view.scale}
          height={height / view.scale}
        />
      </svg>
    {/if}
  </div>
</div>

<style>
  .diagram-frame {
    @apply relative min-w-0 overflow-hidden rounded-xl border border-border bg-canvas;
  }
  .diagram-viewport {
    @apply h-[400px] cursor-grab overflow-hidden focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent;
    background-image: radial-gradient(rgb(var(--fg-muted) / 0.23) 1px, transparent 1px);
    background-size: 22px 22px;
    touch-action: none;
    user-select: none;
  }
  @media (max-width: 639px) {
    .diagram-viewport {
      height: 370px;
    }
  }
  .diagram-viewport.dragging {
    cursor: grabbing;
  }
  .diagram-svg {
    display: block;
  }
  .diagram-tools {
    @apply absolute right-2 top-2 flex items-center rounded-xl border border-border bg-surface p-0.5 shadow-sm;
  }
  .diagram-tools button {
    @apply grid size-11 place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent sm:size-9;
  }
  .wire {
    fill: none;
    stroke: rgb(var(--fg-muted) / 0.65);
    stroke-width: 1.4;
  }
  .wire.loop {
    stroke: var(--map-loop);
    stroke-dasharray: 4 4;
  }
  .wire-label rect,
  .scene-card {
    fill: rgb(var(--surface));
    stroke: rgb(var(--border-strong));
  }
  .wire-label text {
    fill: rgb(var(--fg));
    font-size: 10px;
    font-weight: 600;
  }
  .wire-label.loop rect {
    stroke: var(--map-loop);
  }
  .scene-stripe {
    fill: rgb(var(--fg-muted));
  }
  [data-kind='start'] .scene-stripe {
    fill: var(--map-loop);
  }
  [data-kind='decision'] .scene-stripe {
    fill: rgb(var(--info));
  }
  [data-kind='ending'] .scene-stripe {
    fill: rgb(var(--success));
  }
  [data-kind='failure'] .scene-stripe {
    fill: rgb(var(--failure));
  }
  .scene-copy {
    @apply flex h-full items-center text-xs font-semibold leading-tight text-fg [overflow-wrap:anywhere];
  }
  .minimap {
    @apply pointer-events-none absolute bottom-2 right-2 h-12 w-40 overflow-hidden rounded-lg border border-border bg-surface/90 p-1.5;
  }
  .minimap-view {
    fill: rgb(var(--accent) / 0.1);
    stroke: rgb(var(--accent-strong) / 0.75);
    stroke-width: 1px;
    vector-effect: non-scaling-stroke;
  }
</style>
