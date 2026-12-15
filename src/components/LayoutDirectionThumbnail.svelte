<script lang="ts">
  // Which way auto-layout flows. This is the most literally spatial setting in
  // the panel — "Top to bottom" / "Left to right" describe a picture, so drawing
  // the picture is strictly better than describing it.
  //
  // Drawn as a real branch (one parent, two children) rather than a straight
  // chain, because the direction only becomes visible where the graph FANS OUT:
  // a single line reads the same either way once it is this small.
  //
  // Decorative — the card keeps its text label.
  import type { LayoutDirection } from '@/stores/settingsStore';

  let { direction }: { direction: LayoutDirection } = $props();

  const NODE = 'rounded-[2px] bg-accent/70';
  const EDGE = 'bg-fg-faint';
</script>

<div
  class="grid h-[38px] w-full place-items-center rounded border border-border bg-surface p-[3px]"
  aria-hidden="true"
>
  {#if direction === 'TB'}
    <div class="flex flex-col items-center gap-[2px]">
      <div class="{NODE} h-[7px] w-[16px]"></div>
      <div class="{EDGE} h-[6px] w-[1.5px] rounded-full"></div>
      <div class="flex gap-[4px]">
        <div class="{NODE} h-[7px] w-[13px]"></div>
        <div class="{NODE} h-[7px] w-[13px]"></div>
      </div>
    </div>
  {:else}
    <div class="flex items-center gap-[2px]">
      <div class="{NODE} h-[9px] w-[13px]"></div>
      <div class="{EDGE} h-[1.5px] w-[6px] rounded-full"></div>
      <div class="flex flex-col gap-[3px]">
        <div class="{NODE} h-[7px] w-[13px]"></div>
        <div class="{NODE} h-[7px] w-[13px]"></div>
      </div>
    </div>
  {/if}
</div>
