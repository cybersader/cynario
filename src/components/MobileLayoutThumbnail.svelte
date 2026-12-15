<script lang="ts">
  // What each mobile layout puts along the bottom of a phone — the part that
  // actually differs. Same reasoning as `DesktopLayoutThumbnail`: the choice is
  // about the SHAPE and placement of chrome, which a diagram settles and a name
  // like "Floating dock (Excalidraw-style)" only gestures at.
  //
  // The canvas above the chrome is drawn identically in all three, because it
  // IS identical in all three — the difference is entirely the bottom edge, and
  // varying anything else would imply a difference that isn't there.
  //
  // Decorative: each card carries a real text label, so this is `aria-hidden`
  // rather than competing with it.
  import type { MobileLayout } from '@/stores/settingsStore';

  let { layout }: { layout: MobileLayout } = $props();
</script>

<!-- Drawn PORTRAIT and centred, not as the landscape box the desktop diagrams
     use. These cards sit a few rows apart in the same panel, and identical
     proportions would invite exactly the conflation the desktop pass warned
     about — the shape should say "phone" before the label does. -->
<div class="grid h-[58px] w-full place-items-center" aria-hidden="true">
  <div
    class="flex h-[58px] w-[34px] flex-col gap-[3px] rounded-[4px] border border-border bg-surface p-[3px]"
  >
    <!-- The canvas: the same in every layout. -->
    <div class="flex-1 rounded-[2px] bg-inset"></div>

    {#if layout === 'tabs'}
      <!-- A full-width bar of equal tabs; the last one is the More sheet. -->
      <div class="flex gap-[2px]">
        {#each [0, 1, 2] as slot (slot)}
          <div class="h-[5px] flex-1 rounded-[1px] bg-accent/70"></div>
        {/each}
        <div class="h-[5px] flex-1 rounded-[1px] bg-fg-faint/50"></div>
      </div>
    {:else if layout === 'expanded'}
      <!-- Taller bar: the same destinations plus room for labels/extra actions.
         Height is the ONLY thing separating this from `tabs` at phone width, so
         the contrast is exaggerated deliberately — at parity the two diagrams
         read as one picture, which is worse than two names. -->
      <div class="flex gap-[2px]">
        {#each [0, 1, 2, 3] as slot (slot)}
          <div class="h-[15px] flex-1 rounded-[2px] bg-accent/70"></div>
        {/each}
      </div>
    {:else}
      <!-- Floating dock: detached, centred, not spanning the full width. -->
      <div class="flex justify-center pb-[1px]">
        <div class="flex gap-[2px] rounded-full bg-accent/70 px-[4px] py-[2px]">
          {#each [0, 1, 2] as slot (slot)}
            <div class="h-[4px] w-[4px] rounded-full bg-surface"></div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
</div>
