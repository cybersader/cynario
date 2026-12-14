<script lang="ts">
  // Explore variant — "Library" (dd-2026-07-12 mobile WRITE + EXPLORE
  // direction, settings.mobileExploreVariant === 'library'). A flat,
  // search-first list for browsing a scenario at scale: sticky search bar +
  // filter chips (mode / terminal / unlinked) composing over the FLOW-order
  // rows (lib/mobile/sceneRows.ts), tap a row → the existing scene-detail
  // surface (unchanged — MobileShell's openScene).
  import type { Scenario } from '@/types/scenario';
  import { buildFlowRows } from '@/lib/mobile/sceneRows';
  import { buildExploreChips, filterExploreRows } from '@/lib/mobile/exploreFilter';

  let {
    scenario,
    onSelectScene,
  }: {
    scenario: Scenario | null;
    onSelectScene: (_nodeId: string) => void;
  } = $props();

  let query = $state('');
  let selected = $state<Set<string>>(new Set());

  const rows = $derived(buildFlowRows(scenario));
  const chips = $derived(buildExploreChips(rows));
  const results = $derived(filterExploreRows(rows, query, selected, chips));

  function toggleChip(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }
</script>

<div class="flex h-full flex-col">
  <div
    class="sticky top-0 z-10 flex flex-col gap-2 border-b border-border bg-surface px-3 pb-2.5 pt-3"
  >
    <div class="relative">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-faint"
      >
        <circle cx="11" cy="11" r="7" /><path stroke-linecap="round" d="M21 21l-4.35-4.35" />
      </svg>
      <input
        bind:value={query}
        type="search"
        placeholder="Search scenes…"
        aria-label="Search scenes"
        class="min-h-[44px] w-full rounded-lg border border-border-strong bg-inset py-2 pl-9 pr-3 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent"
      />
    </div>
    <div class="flex gap-1.5 overflow-x-auto pb-0.5">
      {#each chips as chip (chip.id)}
        <button
          type="button"
          onclick={() => toggleChip(chip.id)}
          aria-pressed={selected.has(chip.id)}
          class="min-h-[44px] shrink-0 rounded-full border px-3 text-[12.5px] font-medium transition-colors {selected.has(
            chip.id
          )
            ? 'border-accent bg-accent/15 text-accent-strong'
            : 'border-border-strong text-fg-muted hover:bg-surface-2'}"
        >
          {chip.label}
        </button>
      {/each}
    </div>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
    {#if results.length === 0}
      <p class="px-1 py-6 text-center text-sm text-fg-faint">No scenes match.</p>
    {:else}
      <div class="flex flex-col gap-1">
        {#each results as row (row.id)}
          <button
            type="button"
            onclick={() => onSelectScene(row.id)}
            class="flex min-h-[44px] w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left hover:bg-surface-2 active:bg-surface-2"
          >
            <span class="flex w-full items-center gap-2">
              {#if row.isStart}
                <span class="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"></span>
              {/if}
              <span class="truncate text-[15px] font-medium text-fg">{row.title}</span>
              <span class="ml-auto shrink-0 text-[11px] text-fg-faint">{row.mode}</span>
            </span>
            <span class="flex w-full items-center gap-2">
              {#if row.preview}
                <span class="min-w-0 flex-1 truncate text-[13px] text-fg-muted">{row.preview}</span>
              {/if}
              {#if row.terminal}
                <span
                  class="shrink-0 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-fg-muted"
                  >terminal</span
                >
              {/if}
              {#if row.depth === -1}
                <span
                  class="shrink-0 rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning"
                  >unlinked</span
                >
              {/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>
