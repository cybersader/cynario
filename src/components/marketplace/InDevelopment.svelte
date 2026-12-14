<script lang="ts">
  // The ONE reusable "In development" treatment (owner-answered: announce,
  // "In development", dimmed REAL frames). A not-yet-live surface must SAY so
  // without lying about its shape or faking a verdict:
  //   - a calm, neutral status pill reading exactly "In development" (never a
  //     success/green chip — green reads as done/safe);
  //   - the REAL frame of the future surface, rendered dimmed (the `children`
  //     snippet), so the user sees its actual shape;
  //   - a one-line, plain-language explainer of what it will do + that it isn't
  //     on yet;
  //   - the frame is inert: pointer-events are killed and it's hidden from the
  //     a11y tree, so nothing inside can be clicked, focused, or read as live —
  //     no trust theater, no fake ✓. Controls inside SHOULD also be `disabled`.
  //
  // Token-only, dark+light, mobile-first. Composed by every un-built surface so
  // the whole future reads as one honest system, not a patchwork of dead ends.
  import type { Snippet } from 'svelte';

  let {
    note,
    label = 'In development',
    children,
  }: {
    /** One-line, plain-language explainer: what it will do + that it isn't live. */
    note: string;
    /** Pill text. Defaults to the owner-decided phrase; keep it stable. */
    label?: string;
    /** The REAL frame of the future surface, rendered dimmed + inert. */
    children?: Snippet;
  } = $props();
</script>

<div
  class="in-dev overflow-hidden rounded-xl border border-dashed border-border-strong bg-surface/40"
  data-in-development
>
  <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-4 py-3">
    <span
      class="inline-flex flex-none items-center gap-1.5 rounded-full border border-border-strong bg-surface-2 px-2.5 py-0.5 text-[11px] font-semibold text-fg-muted"
    >
      <span class="h-1.5 w-1.5 flex-none rounded-full bg-fg-faint" aria-hidden="true"></span>
      {label}
    </span>
    <p class="min-w-0 flex-1 text-[12.5px] leading-snug text-fg-muted">{note}</p>
  </div>

  {#if children}
    <!-- The real frame, dimmed + fully inert. aria-hidden + pointer-events:none
         guarantee nothing here can be actioned or read as live. -->
    <div
      class="in-dev-frame relative border-t border-dashed border-border-strong px-4 py-4"
      aria-hidden="true"
      inert
    >
      {@render children()}
    </div>
  {/if}
</div>

<style>
  /* The dimmed real frame: shows the shape, never invites interaction. */
  .in-dev-frame {
    opacity: 0.55;
    filter: saturate(0.8);
    pointer-events: none;
    user-select: none;
  }
</style>
