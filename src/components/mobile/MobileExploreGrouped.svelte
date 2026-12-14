<script lang="ts">
  // Explore variant — "Grouped" (dd-2026-07-12 mobile WRITE + EXPLORE
  // direction, settings.mobileExploreVariant === 'grouped'). Sections the
  // SAME flow-order rows by reachability/flow-depth (Start, Branch 1.
  // Branch 2, …, Unreachable), each collapsible — the same sticky search +
  // filter chips compose across every section (a section that filters to
  // zero rows hides entirely rather than showing an empty header).
  import type { Scenario } from '@/types/scenario';
  import { buildFlowRows, type SceneRow } from '@/lib/mobile/sceneRows';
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
  let collapsed = $state<Set<number>>(new Set());

  const rows = $derived(buildFlowRows(scenario));
  const chips = $derived(buildExploreChips(rows));
  const results = $derived(filterExploreRows(rows, query, selected, chips));

  interface Group {
    depth: number; // -1 = unreachable
    label: string;
    rows: SceneRow[];
  }
  const groups = $derived.by((): Group[] => {
    const byDepth = new Map<number, SceneRow[]>();
    for (const row of results) {
      const list = byDepth.get(row.depth) ?? [];
      list.push(row);
      byDepth.set(row.depth, list);
    }
    const depths = Array.from(byDepth.keys())
      .filter((d) => d >= 0)
      .sort((a, b) => a - b);
    const out: Group[] = depths.map((d) => ({
      depth: d,
      label: d === 0 ? 'Start' : `Branch depth ${d}`,
      rows: byDepth.get(d) ?? [],
    }));
    const orphans = byDepth.get(-1);
    if (orphans?.length) out.push({ depth: -1, label: 'Unreachable', rows: orphans });
    return out;
  });

  function toggleChip(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }
  function toggleGroup(depth: number) {
    const next = new Set(collapsed);
    if (next.has(depth)) next.delete(depth);
    else next.add(depth);
    collapsed = next;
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
    {#if groups.length === 0}
      <p class="px-1 py-6 text-center text-sm text-fg-faint">No scenes match.</p>
    {:else}
      <div class="flex flex-col gap-3">
        {#each groups as group (group.depth)}
          <section>
            <button
              type="button"
              onclick={() => toggleGroup(group.depth)}
              aria-expanded={!collapsed.has(group.depth)}
              class="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-1 text-left hover:bg-surface-2"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-3.5 w-3.5 shrink-0 text-fg-faint transition-transform {collapsed.has(
                  group.depth
                )
                  ? '-rotate-90'
                  : ''}"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
              <span class="text-[11px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                >{group.label}</span
              >
              <span class="text-[11px] text-fg-faint">{group.rows.length}</span>
            </button>
            {#if !collapsed.has(group.depth)}
              <div class="mt-0.5 flex flex-col gap-1">
                {#each group.rows as row (row.id)}
                  <button
                    type="button"
                    onclick={() => onSelectScene(row.id)}
                    class="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-surface-2 active:bg-surface-2"
                  >
                    <span class="min-w-0 flex-1 truncate text-[14.5px] font-medium text-fg"
                      >{row.title}</span
                    >
                    <span class="shrink-0 text-[11px] text-fg-faint">{row.mode}</span>
                    {#if row.terminal}
                      <span
                        class="shrink-0 rounded-full bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-fg-muted"
                        >terminal</span
                      >
                    {/if}
                  </button>
                {/each}
              </div>
            {/if}
          </section>
        {/each}
      </div>
    {/if}
  </div>
</div>
