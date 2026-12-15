<script lang="ts">
  // Floating surface container with an optional header (title + close + actions).
  // The docked/sheet placement is the caller's job (positioning); Panel owns the
  // chrome. Bottom-sheet variant comes with the responsive-toolbar work.
  import type { Snippet } from 'svelte';
  import IconButton from './IconButton.svelte';

  let {
    title = '',
    titleId,
    onclose,
    class: klass = '',
    children,
    actions,
  }: {
    title?: string;
    titleId?: string;
    onclose?: () => void;
    class?: string;
    children?: Snippet;
    actions?: Snippet;
  } = $props();
</script>

<div
  class="overflow-hidden rounded-xl border border-border bg-surface/90 shadow-xl backdrop-blur {klass}"
>
  {#if title || onclose || actions}
    <div class="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
      <h3 id={titleId} class="truncate text-sm font-semibold text-fg">{title}</h3>
      <div class="flex items-center gap-1">
        {@render actions?.()}
        {#if onclose}
          <IconButton size="sm" onclick={onclose} aria-label="Close">
            <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M6 18L18 6M6 6l12 12"
              />
            </svg>
          </IconButton>
        {/if}
      </div>
    </div>
  {/if}
  {@render children?.()}
</div>
