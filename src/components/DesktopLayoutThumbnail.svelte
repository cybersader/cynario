<script lang="ts">
  // A miniature of what each desktop layout actually ARRANGES (owner, 2026-08-17:
  // "it'd be nice if you had squares that show generally what that even means...
  // rather than just a dropdown with the names"). The topology names —
  // `center-stage`, `preview-tab` — are exactly the kind of thing a 40x30 diagram
  // explains instantly and a word never does.
  //
  // Scope: it depicts the SCENE-EDITOR area only — the centre column and the
  // right rail. The Explorer is deliberately absent, because this setting does
  // not move it, and drawing it would imply otherwise.
  //
  // Decorative: every card already carries a real text label, so the drawing is
  // `aria-hidden` rather than competing with it for a screen reader.
  import type { DesktopLayout } from '@/stores/settingsStore';

  let { layout }: { layout: DesktopLayout } = $props();

  // Accent = the surface the layout is ABOUT (where the preview ends up); plain
  // fills are the surfaces that merely come along.
  const CENTRE = 'flex-1 rounded-[2px]';
  const RAIL = 'flex w-[34%] flex-col gap-[2px] rounded-[2px]';
</script>

<div
  class="flex h-[38px] w-full gap-[3px] rounded border border-border bg-surface p-[3px]"
  aria-hidden="true"
>
  {#if layout === 'center-stage'}
    <!-- Preview IS the centre; the rail is the Inspector alone. -->
    <div class="{CENTRE} bg-accent/70"></div>
    <div class={RAIL}>
      <div class="flex-1 rounded-[2px] bg-inset"></div>
    </div>
  {:else if layout === 'preview-tab'}
    <!-- Source stays central; Preview and Inspector take turns at full rail
         height — hence the two tab stubs above one body. -->
    <div class="{CENTRE} bg-inset"></div>
    <div class={RAIL}>
      <div class="flex gap-[2px]">
        <div class="h-[4px] flex-1 rounded-[1px] bg-accent/70"></div>
        <div class="h-[4px] flex-1 rounded-[1px] bg-inset"></div>
      </div>
      <div class="flex-1 rounded-[2px] bg-accent/70"></div>
    </div>
  {:else if layout === 'split'}
    <!-- Rail splits: a resizable work pane above a PINNED preview track. -->
    <div class="{CENTRE} bg-inset"></div>
    <div class={RAIL}>
      <div class="flex-1 rounded-[2px] bg-inset"></div>
      <!-- The one thing that distinguishes `split` from `panes` at this size is
           that its divider is DRAGGABLE, so draw it as a handle rather than a
           hairline — otherwise the two diagrams read as the same picture. -->
      <div class="flex h-[3px] items-center justify-center rounded-[1px] bg-border-strong">
        <div class="h-[1px] w-[10px] rounded-full bg-fg-faint"></div>
      </div>
      <div class="h-[11px] rounded-[2px] bg-accent/70"></div>
    </div>
  {:else}
    <!-- panes: Inspector stacks ABOVE a preview that fills what is left. -->
    <div class="{CENTRE} bg-inset"></div>
    <div class={RAIL}>
      <div class="h-[8px] rounded-[2px] bg-inset"></div>
      <div class="flex-1 rounded-[2px] bg-accent/70"></div>
    </div>
  {/if}
</div>
