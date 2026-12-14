<script lang="ts">
  // Scene-detail exploration "thread" (dd-2026-07-12 game-craft mobile
  // explorations, settings.mobileSceneDetailVariant === 'thread'). Prose flows
  // down a single column — the scene reads like the moment you're actually in
  // — while its paths anchor as full-width rows at the BOTTOM of the screen,
  // the one-handed thumb zone, so the primary action (which way do I go) never
  // competes with reading. A short breadcrumb of incoming scenes sits above
  // the prose so you can always see how you got here and tap back up the
  // chain. Craft borrowed: thumb-reach placement + immediate content focus —
  // no dialogue-box or narrative-game chrome.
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
  const preview = $derived(previewLine(node.data.content, 320));
  const mode = $derived(sceneModeLabel(node.data.sceneMode));
</script>

<div class="flex h-full flex-col">
  {#if neighbors.incoming.length > 0}
    <div class="flex shrink-0 gap-1.5 overflow-x-auto border-b border-border px-4 py-2.5">
      {#each neighbors.incoming as inc (inc.sourceId)}
        <button
          type="button"
          onclick={() => onNavigate(inc.sourceId)}
          class="flex min-h-[32px] shrink-0 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium text-fg-muted hover:bg-surface-2 active:bg-surface-2"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-3 w-3"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
          {inc.sourceTitle}
        </button>
      {/each}
    </div>
  {/if}

  <div class="min-h-0 flex-1 overflow-y-auto px-5 py-6">
    <span
      class="mb-2 inline-block rounded-full bg-accent/15 px-2.5 py-0.5 text-[11px] font-medium text-accent"
      >{mode}</span
    >
    <h2 class="mb-3 text-2xl font-semibold leading-snug text-fg">{title}</h2>
    {#if preview}
      <p class="whitespace-pre-line text-base leading-relaxed text-fg-muted">{preview}</p>
    {:else}
      <p class="text-base italic text-fg-faint">This scene has no content yet.</p>
    {/if}
    <button
      type="button"
      onclick={onEdit}
      class="mt-5 flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border-strong px-3.5 text-sm font-medium text-fg hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
        />
      </svg>
      Edit
    </button>
  </div>

  <div class="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-3">
    {#each neighbors.outgoing as out (out.outputId)}
      {#if out.targetId}
        <button
          type="button"
          onclick={() => onNavigate(out.targetId!)}
          class="flex min-h-[52px] w-full items-center justify-between gap-2 rounded-xl border border-border bg-surface px-4 text-left hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="flex min-w-0 flex-col">
            <span class="truncate text-sm font-medium text-fg">{out.label}</span>
            <span class="truncate text-xs text-fg-faint">→ {out.targetTitle}</span>
          </span>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4 shrink-0 text-fg-faint"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>
      {:else}
        <button
          type="button"
          onclick={() => onLinkNew(out.outputId)}
          class="flex min-h-[52px] w-full items-center gap-2 rounded-xl border border-dashed border-border-strong px-4 text-left text-accent hover:bg-surface-2 active:bg-surface-2"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4 shrink-0"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          <span class="truncate text-sm font-medium">{out.label}</span>
        </button>
      {/if}
    {/each}
    <button
      type="button"
      onclick={() => onCreateScene(node.id)}
      class="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong text-sm font-medium text-fg-faint hover:bg-surface-2 hover:text-accent active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-4 w-4">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
      </svg>
      New path
    </button>
  </div>
</div>
