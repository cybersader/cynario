<script lang="ts">
  import { undo, redo, canUndo, canRedo } from '@/stores/historyStore';
</script>

<!-- Floating undo/redo — styled on the design tokens to match the toolbar icon buttons. -->
<div class="flex items-center gap-1 rounded-lg border border-border bg-surface p-1 shadow-lg">
  <button
    onclick={() => undo()}
    disabled={!$canUndo}
    title="Undo (Ctrl+Z)"
    aria-label="Undo"
    class="flex h-9 w-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
  >
    <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
      />
    </svg>
  </button>
  <button
    onclick={() => redo()}
    disabled={!$canRedo}
    title="Redo (Ctrl+Shift+Z)"
    aria-label="Redo"
    class="flex h-9 w-9 items-center justify-center rounded-md text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
  >
    <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M21 10h-10a8 8 0 00-8 8v2M21 10l-6 6m6-6l-6-6"
      />
    </svg>
  </button>
</div>
