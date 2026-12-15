<script lang="ts">
  // Landing variant B — "Cards" (dd-2026-07-12 mobile beginning-page design
  // review, settings.mobileLandingVariant === 'b'). Scenes as a swipeable,
  // horizontally snapping card rail (native scroll-snap — a real swipe, no
  // gesture library) with status at a glance (terminal/branching + a mode
  // chip). Title rename is tap-the-header, not an always-open input — the
  // more visual of the three variants. Real store wiring only.
  import { currentScenario, updateMeta } from '@/stores/scenarioStore';
  import { buildAuthoredRows } from '@/lib/mobile/sceneRows';

  let {
    onSelectScene,
    onCreateScene,
  }: {
    onSelectScene: (nodeId: string) => void;
    onCreateScene: (fromNodeId?: string) => void;
  } = $props();

  const rows = $derived(buildAuthoredRows($currentScenario));

  let renamingTitle = $state(false);
  let titleInput = $state<HTMLInputElement | undefined>(undefined);

  function startRename() {
    renamingTitle = true;
    // Focus after the input mounts.
    requestAnimationFrame(() => titleInput?.focus());
  }

  const MODE_DOT: Record<string, string> = {
    Decision: 'bg-accent',
    Slides: 'bg-info',
    Quiz: 'bg-warning',
    Video: 'bg-success',
    Custom: 'bg-fg-faint',
  };
</script>

<div class="flex h-full flex-col">
  <div class="border-b border-border px-4 pb-4 pt-5">
    {#if renamingTitle}
      <input
        bind:this={titleInput}
        value={$currentScenario?.meta.title ?? ''}
        oninput={(e) => updateMeta({ title: (e.target as HTMLInputElement).value })}
        onblur={() => (renamingTitle = false)}
        onkeydown={(e) => e.key === 'Enter' && (renamingTitle = false)}
        aria-label="Scenario title"
        placeholder="Untitled scenario"
        class="w-full min-h-[44px] border-none bg-transparent text-2xl font-semibold text-fg outline-none placeholder:text-fg-faint focus:ring-0"
      />
    {:else}
      <button
        type="button"
        onclick={startRename}
        class="min-h-[44px] w-full truncate text-left text-2xl font-semibold text-fg"
      >
        {$currentScenario?.meta.title || 'Untitled scenario'}
      </button>
    {/if}
    <p class="mt-1 text-sm text-fg-muted">
      {rows.length}
      {rows.length === 1 ? 'scene' : 'scenes'}
    </p>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto">
    <div class="flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 py-5">
      {#each rows as row (row.id)}
        <button
          type="button"
          onclick={() => onSelectScene(row.id)}
          class="flex min-h-[172px] w-[78vw] max-w-[320px] shrink-0 snap-center flex-col gap-2.5 rounded-2xl border border-border bg-surface p-4 text-left shadow-sm hover:bg-surface-2 active:bg-surface-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="flex items-center gap-1.5 rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium text-fg-muted"
            >
              <span class="h-2 w-2 rounded-full {MODE_DOT[row.mode] ?? 'bg-fg-faint'}"></span>
              {row.mode}
            </span>
            {#if row.isStart}
              <span
                class="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent"
                >Start</span
              >
            {/if}
          </div>
          <span class="truncate text-lg font-semibold text-fg">{row.title}</span>
          {#if row.preview}
            <span class="line-clamp-2 flex-1 text-sm text-fg-muted">{row.preview}</span>
          {:else}
            <span class="flex-1"></span>
          {/if}
          <span class="text-xs font-medium text-fg-faint">
            {row.terminal
              ? 'Ending: no paths onward'
              : `Branching: ${row.pathCount} ${row.pathCount === 1 ? 'path' : 'paths'}`}
          </span>
        </button>
      {/each}

      <button
        type="button"
        onclick={() => onCreateScene()}
        class="flex min-h-[172px] w-[78vw] max-w-[320px] shrink-0 snap-center flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong text-accent hover:bg-surface-2 active:bg-surface-2"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-7 w-7">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
        </svg>
        <span class="text-sm font-medium">New scene</span>
      </button>
    </div>
  </div>
</div>
