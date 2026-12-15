<script lang="ts">
  // The centre-stage Edit ⇄ Preview switch, extracted so every placement renders
  // the SAME control (owner, 2026-08-17: several placements behind an
  // experimental setting). Without extraction each placement would drift into a
  // slightly different control, and the experiment is about WHERE the switch
  // sits, not what it looks like.
  //
  // Presentational: the host owns `centerView` and receives a request back.
  let {
    view,
    onchange,
    compact = false,
  }: {
    view: 'edit' | 'preview';
    onchange: (_next: 'edit' | 'preview') => void;
    /** Beside a surface heading the row is tighter than the mode bar's. */
    compact?: boolean;
  } = $props();
</script>

<div
  class="grid flex-none grid-flow-col gap-0.5 rounded-md bg-inset p-0.5 {compact ? 'ml-2' : ''}"
  role="group"
  aria-label="Centre stage"
>
  {#each [{ id: 'edit', label: 'Edit' }, { id: 'preview', label: 'Preview' }] as t (t.id)}
    <button
      type="button"
      onclick={() => onchange(t.id as 'edit' | 'preview')}
      aria-pressed={view === t.id}
      class="rounded px-2 py-0.5 font-semibold uppercase tracking-wider transition-colors {compact
        ? 'text-[10px]'
        : 'text-[11px]'} {view === t.id
        ? 'bg-surface text-fg shadow-sm'
        : 'text-fg-faint hover:text-fg-muted'}"
    >
      {t.label}
    </button>
  {/each}
</div>
