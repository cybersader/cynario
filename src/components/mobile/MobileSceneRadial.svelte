<script lang="ts">
  // Scene-detail exploration "radial" (dd-2026-07-12 game-craft mobile
  // explorations, settings.mobileSceneDetailVariant === 'radial'). Center-focus
  // + spatially radiating neighbors — the scene sits in the middle, its
  // incoming paths stack above, its outgoing paths radiate below in a
  // horizontal rail you tap to hop, exactly the way a spatial node graph reads
  // at a glance (the craft, not the chrome — no game vocabulary in the UI).
  // An unconnected path renders as a dashed ghost card with a "+" — tap it and
  // a new connected scene exists immediately, no intermediate form. That
  // instantness is one of two honest answers this build gives to "how do you
  // LINK on a phone" (the other, a considered pick-from-list sheet, lives in
  // the "checklist" variant).
  import { previewLine, sceneModeLabel } from '@/lib/mobile/sceneRows';
  import type { SceneNeighbors } from '@/lib/mobile/sceneRows';
  import type { ScenarioNode } from '@/types/scenario';

  let {
    node,
    neighbors,
    onNavigate,
    onEdit,
    onCreateScene,
    onLinkNew,
  }: {
    node: ScenarioNode;
    neighbors: SceneNeighbors;
    onNavigate: (nodeId: string) => void;
    onEdit: () => void;
    onCreateScene: (fromNodeId?: string) => void;
    onLinkNew: (outputId: string) => void;
  } = $props();

  const title = $derived(node.data.title?.trim() || 'Untitled scene');
  const preview = $derived(previewLine(node.data.content, 160));
  const mode = $derived(sceneModeLabel(node.data.sceneMode));
</script>

<div class="flex h-full flex-col overflow-y-auto px-4 py-4">
  {#if neighbors.incoming.length > 0}
    <div class="flex gap-2 overflow-x-auto pb-3">
      {#each neighbors.incoming as inc (inc.sourceId)}
        <button
          type="button"
          onclick={() => onNavigate(inc.sourceId)}
          class="flex min-h-[44px] shrink-0 flex-col items-start gap-0.5 rounded-xl border border-border bg-surface-2 px-3 py-2 text-left hover:bg-surface active:bg-surface"
        >
          <span class="max-w-[38vw] truncate text-sm font-medium text-fg">{inc.sourceTitle}</span>
          <span class="text-xs text-fg-faint">{inc.label}</span>
        </button>
      {/each}
    </div>
    <div class="mx-auto h-4 w-px bg-border"></div>
  {/if}

  <button
    type="button"
    onclick={onEdit}
    class="relative mx-auto flex min-h-[128px] w-full max-w-[340px] flex-col items-center justify-center gap-1.5 rounded-3xl border-2 border-accent bg-surface px-5 py-5 text-center shadow-sm hover:bg-surface-2 active:bg-surface-2"
  >
    <span
      class="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-surface-2 text-fg-faint"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="h-3.5 w-3.5"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
        />
      </svg>
    </span>
    <span class="rounded-full bg-accent/15 px-2.5 py-0.5 text-[11px] font-medium text-accent"
      >{mode}</span
    >
    <span class="line-clamp-2 text-xl font-semibold text-fg">{title}</span>
    {#if preview}
      <span class="line-clamp-2 text-sm text-fg-muted">{preview}</span>
    {/if}
  </button>

  <div class="mx-auto h-4 w-px bg-border"></div>
  <div class="flex gap-2.5 overflow-x-auto pb-1">
    {#each neighbors.outgoing as out (out.outputId)}
      {#if out.targetId}
        <button
          type="button"
          onclick={() => onNavigate(out.targetId!)}
          class="flex min-h-[84px] w-40 shrink-0 flex-col items-start justify-between gap-1.5 rounded-2xl border border-border bg-surface px-3.5 py-3 text-left shadow-sm hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="text-xs font-medium text-fg-faint">{out.label}</span>
          <span class="flex w-full items-center gap-1">
            <span class="truncate text-sm font-semibold text-fg">{out.targetTitle}</span>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-3.5 w-3.5 shrink-0 text-fg-faint"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </span>
          <span class="text-[11px] text-fg-faint"
            >{out.targetTerminal ? 'Ending' : out.targetMode}</span
          >
        </button>
      {:else}
        <button
          type="button"
          aria-label={`Link "${out.label}" to a new scene`}
          onclick={() => onLinkNew(out.outputId)}
          class="flex min-h-[84px] w-40 shrink-0 flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-border-strong px-3.5 py-3 text-accent hover:bg-surface-2 active:bg-surface-2"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          <span class="truncate text-xs font-medium">{out.label}</span>
        </button>
      {/if}
    {/each}
    <button
      type="button"
      aria-label="Add a new path"
      onclick={() => onCreateScene(node.id)}
      class="flex min-h-[84px] w-16 shrink-0 flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-border-strong text-fg-faint hover:bg-surface-2 hover:text-accent active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
      </svg>
    </button>
  </div>
</div>
