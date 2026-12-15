<script lang="ts">
  // Reusable "pick a target scene" bottom sheet (dd-2026-07-12 game-craft
  // mobile explorations) — the SECOND honest answer to "how do you link on a
  // phone": instead of the radial/thread variants' instant create-and-link,
  // this is a considered pick-from-the-library sheet, real store data only
  // (the scenario's own scenes), with "start a new scene instead" pinned at
  // the top. Used by the "checklist" scene-detail variant.
  import type { SceneRow } from '@/lib/mobile/sceneRows';

  let {
    scenes,
    onPick,
    onCreateNew,
    onClose,
  }: {
    scenes: SceneRow[];
    onPick: (targetId: string) => void;
    onCreateNew: () => void;
    onClose: () => void;
  } = $props();
</script>

<div class="fixed inset-0 z-50 flex flex-col justify-end">
  <button type="button" aria-label="Close" onclick={onClose} class="absolute inset-0 bg-black/40"
  ></button>
  <div
    class="relative max-h-[70vh] overflow-y-auto rounded-t-2xl border-t border-border bg-surface pb-[env(safe-area-inset-bottom,0px)] shadow-lg"
  >
    <div class="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-border-strong"></div>
    <div class="flex flex-col gap-1 px-3 py-3">
      <button
        type="button"
        onclick={onCreateNew}
        class="flex min-h-[48px] w-full items-center gap-2 rounded-xl px-3 text-left text-sm font-medium text-accent hover:bg-surface-2 active:bg-surface-2"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
        </svg>
        New scene
      </button>
      {#each scenes as scene (scene.id)}
        <button
          type="button"
          onclick={() => onPick(scene.id)}
          class="flex min-h-[48px] w-full flex-col items-start gap-0 rounded-xl px-3 py-1.5 text-left hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="truncate text-sm font-medium text-fg">{scene.title}</span>
          <span class="text-xs text-fg-faint"
            >{scene.terminal ? 'Ending' : `${scene.pathCount} onward`}</span
          >
        </button>
      {/each}
    </div>
  </div>
</div>
