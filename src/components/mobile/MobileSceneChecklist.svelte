<script lang="ts">
  // Scene-detail exploration "checklist" (dd-2026-07-12 game-craft mobile
  // explorations, settings.mobileSceneDetailVariant === 'checklist'). The
  // control variant: the scene's paths as a plain, honest list (label →
  // target, or "not linked yet") — no spatial layout, no fanning. Its bet is
  // instant legibility of status at a glance, and it's the home of the
  // SECOND honest linking answer: an unconnected path opens a considered
  // pick-a-target sheet rather than instant-creating a scene, matching
  // Cynario's own `path` terminology (not game vocabulary).
  import { previewLine, sceneModeLabel, buildAuthoredRows } from '@/lib/mobile/sceneRows';
  import type { SceneNeighbors } from '@/lib/mobile/sceneRows';
  import type { Scenario, ScenarioNode } from '@/types/scenario';
  import MobilePickTargetSheet from './MobilePickTargetSheet.svelte';

  let {
    node,
    scenario,
    neighbors,
    onNavigate,
    onEdit,
    onCreateScene,
    onLinkNew,
    onLinkExisting,
  }: {
    node: ScenarioNode;
    scenario: Scenario | null;
    neighbors: SceneNeighbors;
    onNavigate: (nodeId: string) => void;
    onEdit: () => void;
    onCreateScene: (fromNodeId?: string) => void;
    onLinkNew: (outputId: string) => void;
    onLinkExisting: (outputId: string, targetId: string) => void;
  } = $props();

  const title = $derived(node.data.title?.trim() || 'Untitled scene');
  const preview = $derived(previewLine(node.data.content));
  const mode = $derived(sceneModeLabel(node.data.sceneMode));

  let pickingOutputId = $state<string | null>(null);
  const pickableScenes = $derived(buildAuthoredRows(scenario).filter((r) => r.id !== node.id));

  function pick(targetId: string) {
    if (pickingOutputId) onLinkExisting(pickingOutputId, targetId);
    pickingOutputId = null;
  }
  function createNew() {
    if (pickingOutputId) onLinkNew(pickingOutputId);
    pickingOutputId = null;
  }
</script>

<div class="flex h-full flex-col overflow-y-auto px-4 py-4">
  <button
    type="button"
    onclick={onEdit}
    class="mb-4 flex w-full flex-col items-start gap-1 rounded-xl border border-border bg-surface px-4 py-3 text-left hover:bg-surface-2 active:bg-surface-2"
  >
    <span class="flex w-full items-center gap-2">
      <span class="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent"
        >{mode}</span
      >
      <span class="truncate text-lg font-semibold text-fg">{title}</span>
    </span>
    {#if preview}
      <span class="w-full truncate text-sm text-fg-muted">{preview}</span>
    {/if}
    <span class="text-xs text-fg-faint">
      {neighbors.outgoing.length === 0
        ? 'Ending: no paths onward'
        : `${neighbors.outgoing.length} ${neighbors.outgoing.length === 1 ? 'path' : 'paths'} onward`}
    </span>
  </button>

  {#if neighbors.incoming.length > 0}
    <p class="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-faint">Arrives from</p>
    <div class="mb-4 flex flex-col gap-1.5">
      {#each neighbors.incoming as inc (inc.sourceId)}
        <button
          type="button"
          onclick={() => onNavigate(inc.sourceId)}
          class="flex min-h-[44px] w-full items-center justify-between rounded-lg border border-border px-3 text-left hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="truncate text-sm text-fg">{inc.sourceTitle}</span>
          <span class="shrink-0 text-xs text-fg-faint">{inc.label}</span>
        </button>
      {/each}
    </div>
  {/if}

  <p class="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-faint">Paths</p>
  <div class="flex flex-col gap-1.5">
    {#each neighbors.outgoing as out (out.outputId)}
      {#if out.targetId}
        <button
          type="button"
          onclick={() => onNavigate(out.targetId!)}
          class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border bg-surface px-3.5 text-left hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="h-2.5 w-2.5 shrink-0 rounded-full bg-success"></span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm font-medium text-fg">{out.label}</span>
            <span class="truncate text-xs text-fg-faint">{out.targetTitle}</span>
          </span>
        </button>
      {:else}
        <button
          type="button"
          onclick={() => (pickingOutputId = out.outputId)}
          class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-dashed border-warning/60 bg-warning/5 px-3.5 text-left hover:bg-surface-2 active:bg-surface-2"
        >
          <span class="h-2.5 w-2.5 shrink-0 rounded-full border-2 border-warning bg-transparent"
          ></span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate text-sm font-medium text-fg">{out.label}</span>
            <span class="truncate text-xs text-warning">Not linked yet</span>
          </span>
          <span class="shrink-0 text-xs font-medium text-accent">Link…</span>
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
      Add path
    </button>
  </div>
</div>

{#if pickingOutputId}
  <MobilePickTargetSheet
    scenes={pickableScenes}
    onPick={pick}
    onCreateNew={createNew}
    onClose={() => (pickingOutputId = null)}
  />
{/if}
