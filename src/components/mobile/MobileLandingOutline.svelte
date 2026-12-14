<script lang="ts">
  // Landing variant C — "Outline" (dd-2026-07-12 mobile beginning-page design
  // review, settings.mobileLandingVariant === 'c'). Structure-forward: an
  // indent-hinted outline in FLOW order (start → branches, BFS via
  // buildFlowRows) — the owner's "connect-this-to-that" mental model made
  // legible on a phone. Each row hints its own "add a scene that follows
  // this one" affordance inline (a real create, not a decorative +). Title
  // rename is inline (tap the heading input), same as Notebook.
  import { currentScenario, updateMeta } from '@/stores/scenarioStore';
  import { buildFlowRows } from '@/lib/mobile/sceneRows';

  let {
    onSelectScene,
    onCreateScene,
  }: {
    onSelectScene: (nodeId: string) => void;
    onCreateScene: (fromNodeId?: string) => void;
  } = $props();

  const rows = $derived(buildFlowRows($currentScenario));
  const maxDepth = $derived(Math.max(0, ...rows.map((r) => (r.depth < 0 ? 0 : r.depth))));
</script>

<div class="flex h-full flex-col">
  <div class="border-b border-border px-4 pb-4 pt-5">
    <input
      value={$currentScenario?.meta.title ?? ''}
      oninput={(e) => updateMeta({ title: (e.target as HTMLInputElement).value })}
      aria-label="Scenario title"
      placeholder="Untitled scenario"
      class="w-full min-h-[44px] border-none bg-transparent text-2xl font-semibold text-fg outline-none placeholder:text-fg-faint focus:ring-0"
    />
    <p class="mt-1 text-sm text-fg-muted">
      {rows.length}
      {rows.length === 1 ? 'scene' : 'scenes'}{maxDepth > 0 ? `, ${maxDepth + 1} deep` : ''}
    </p>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
    <div class="flex flex-col">
      {#each rows as row, i (row.id)}
        {@const indent = Math.max(0, row.depth) * 16}
        <div class="flex items-stretch gap-1" style={`padding-left: ${indent}px`}>
          <div class="flex flex-col items-center pt-3">
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-full {row.isStart
                ? 'bg-accent'
                : row.terminal
                  ? 'bg-fg-faint'
                  : 'border-2 border-accent bg-transparent'}"
            ></span>
            {#if i < rows.length - 1}
              <span class="w-px flex-1 bg-border"></span>
            {/if}
          </div>

          <div class="flex min-h-[56px] flex-1 items-center gap-1 pb-3 pt-1">
            <button
              type="button"
              onclick={() => onSelectScene(row.id)}
              class="flex min-h-[44px] flex-1 flex-col items-start justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-surface-2 active:bg-surface-2"
            >
              <span class="flex w-full items-center gap-2">
                <span class="truncate text-base font-medium text-fg">{row.title}</span>
                <span class="shrink-0 text-xs text-fg-faint">{row.mode}</span>
                {#if row.depth === -1}
                  <span
                    class="shrink-0 rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                    >unlinked</span
                  >
                {/if}
              </span>
              {#if row.preview}
                <span class="w-full truncate text-sm text-fg-muted">{row.preview}</span>
              {/if}
            </button>
            <button
              type="button"
              aria-label={`Add a scene after ${row.title}`}
              title="Add a connected scene"
              onclick={() => onCreateScene(row.id)}
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-fg-faint hover:bg-surface-2 hover:text-accent active:bg-surface-2"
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
            </button>
          </div>
        </div>
      {/each}
    </div>

    <button
      type="button"
      onclick={() => onCreateScene()}
      class="mt-2 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong text-sm font-medium text-accent hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
      </svg>
      New scene
    </button>
  </div>
</div>
