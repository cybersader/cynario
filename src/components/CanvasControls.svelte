<script lang="ts">
  // Consolidated canvas control bar (Excalidraw-style): undo/redo, zoom −/%/+,
  // fit, minimap toggle — one horizontal pill. Replaces SvelteFlow's default
  // vertical <Controls> stack + the separate floating undo/redo box.
  import { undo, redo, canUndo, canRedo } from '@/stores/historyStore';
  import { IconButton } from '@/lib/ui';

  let {
    zoom = 100,
    onZoomIn,
    onZoomOut,
    onFit,
    minimapOn = false,
    onToggleMinimap,
    onAddNode,
    onAutoLayout,
  }: {
    zoom?: number;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onFit: () => void;
    minimapOn?: boolean;
    onToggleMinimap: () => void;
    onAddNode: () => void;
    onAutoLayout: () => void;
  } = $props();
</script>

<div
  class="flex items-center gap-0.5 rounded-lg border border-border bg-surface/95 p-1 shadow-md backdrop-blur"
>
  <!-- Canvas authoring affordances — add node (the explicit create, alongside
       double-click + pane context menu) and auto-layout. -->
  <IconButton size="sm" onclick={onAddNode} title="Add node (N)" aria-label="Add node">
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 4v16m8-8H4"
      /></svg
    >
  </IconButton>
  <IconButton
    size="sm"
    onclick={onAutoLayout}
    title="Auto-layout nodes"
    aria-label="Auto-layout nodes"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"
      /></svg
    >
  </IconButton>

  <span class="mx-1 h-5 w-px bg-border"></span>

  <IconButton
    size="sm"
    onclick={() => undo()}
    disabled={!$canUndo}
    title="Undo (Ctrl+Z)"
    aria-label="Undo"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
      /></svg
    >
  </IconButton>
  <IconButton
    size="sm"
    onclick={() => redo()}
    disabled={!$canRedo}
    title="Redo (Ctrl+Shift+Z)"
    aria-label="Redo"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M21 10h-10a8 8 0 00-8 8v2M21 10l-6 6m6-6l-6-6"
      /></svg
    >
  </IconButton>

  <span class="mx-1 h-5 w-px bg-border"></span>

  <IconButton size="sm" onclick={onZoomOut} title="Zoom out" aria-label="Zoom out">
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 12h14" /></svg
    >
  </IconButton>
  <button
    onclick={onFit}
    title="Fit to view"
    class="min-w-[2.75rem] rounded px-1 py-1 text-center text-xs font-medium tabular-nums text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg"
    >{zoom}%</button
  >
  <IconButton size="sm" onclick={onZoomIn} title="Zoom in" aria-label="Zoom in">
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M12 5v14M5 12h14"
      /></svg
    >
  </IconButton>

  <span class="mx-1 h-5 w-px bg-border"></span>

  <IconButton size="sm" onclick={onFit} title="Fit to view" aria-label="Fit to view">
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"
      /></svg
    >
  </IconButton>
  <IconButton
    size="sm"
    active={minimapOn}
    onclick={onToggleMinimap}
    title="Toggle minimap"
    aria-label="Toggle minimap"
  >
    <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"
      ><path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7"
      /></svg
    >
  </IconButton>
</div>
