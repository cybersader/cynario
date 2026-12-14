<script lang="ts">
  // Interactive chrome for the marketplace browse page. The cards themselves are
  // server-rendered Astro (each tagged with data-mp-card / data-tags / data-source
  // / data-title / data-mins); this island owns the SOURCE knob,
  // the "Add a source" flow (persisted to localStorage), the curated TAG filter
  // chips, live text search, and the SORT control — filtering + reordering the
  // already-rendered DOM cards rather than re-rendering them.
  //
  // The source knob and Sort are designed, keyboard-navigable dropdowns built on
  // the shared popoverPortal machinery (portaled to document.body, fixed off the
  // trigger rect) so they clamp to the viewport on a 375px screen and never get
  // clipped — the same idiom the scene editor's popovers use. Token-only.
  import { onMount, tick } from 'svelte';
  import {
    getAllSources,
    addSource,
    removeSource,
    tagLabel,
    EXAMPLES_SOURCE,
    TRUST_META,
    type MarketplaceSource,
  } from '@/lib/marketplace';
  import { wireMarketplaceActions } from './actions.client';
  import { Button, IconButton, Badge } from '@/lib/ui';
  import Listbox, { type ListboxOption } from '@/lib/ui/Listbox.svelte';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { ICON } from './icons';
  import { resolveSourceName } from '@/lib/sourceName';

  const fieldClass =
    'w-full rounded-lg border border-border-strong bg-inset px-2.5 py-1.5 text-sm text-fg placeholder:text-fg-faint focus:outline-none focus:ring-2 focus:ring-accent-mark';

  let { facets }: { facets: { tag: string; count: number }[] } = $props();

  let sources = $state<MarketplaceSource[]>([EXAMPLES_SOURCE]);
  let activeSource = $state<string>('all'); // 'all' | source id
  let activeTag = $state<string | null>(null);
  let query = $state('');
  let sortKey = $state('recommended');

  const SORT_OPTIONS: ListboxOption[] = [
    { value: 'recommended', label: 'Recommended', description: 'Curated order' },
    { value: 'title', label: 'Title (A to Z)' },
    { value: 'shortest', label: 'Shortest first', description: 'By estimated play time' },
    { value: 'longest', label: 'Longest first', description: 'By estimated play time' },
  ];

  // source picker + add-source dialog state
  let pickerOpen = $state(false);
  let addOpen = $state(false);
  let newUrl = $state('');
  let newName = $state('');
  let addError = $state('');

  // portaled source-picker positioning
  let pickerWrap = $state<HTMLDivElement | undefined>(undefined);
  let pickerBtn = $state<HTMLButtonElement | undefined>(undefined);
  let pickerPanel = $state<HTMLDivElement | undefined>(undefined);
  let pickerStyle = $state('');

  // original DOM order of the All-Examples grid, captured once for 'recommended'.
  let allGrid: HTMLElement | null = null;
  let originalOrder: HTMLElement[] = [];

  onMount(() => {
    sources = getAllSources();
    wireMarketplaceActions({ kind: 'marketplace-browse' });
    allGrid = document.getElementById('mp-all-grid');
    originalOrder = allGrid ? [...allGrid.querySelectorAll<HTMLElement>('[data-mp-card]')] : [];
    // The empty-state "Clear filters" button lives in the server-rendered page;
    // wire it to reset every knob back to the default view.
    document.getElementById('mp-clear')?.addEventListener('click', resetFilters);
    applyFilter();
  });

  function resetFilters() {
    query = '';
    activeTag = null;
    activeSource = 'all';
    applyFilter();
  }

  const activeSourceName = $derived(
    activeSource === 'all'
      ? 'All sources'
      : sourceDisplayName(sources.find((s) => s.id === activeSource))
  );

  function refreshSources() {
    sources = getAllSources();
  }

  function openPicker() {
    const placement = popoverPosition(pickerBtn?.getBoundingClientRect(), {
      maxWidth: 288,
      maxHeight: 360,
      gap: 8,
      align: 'left',
    });
    pickerStyle = placement.style;
    pickerOpen = true;
  }

  $effect(() => {
    if (!pickerOpen) return;
    return popoverDismiss({
      inside: () => [pickerWrap, pickerPanel],
      panel: () => pickerPanel,
      onDismiss: () => (pickerOpen = false),
    });
  });

  function chooseSource(id: string) {
    activeSource = id;
    pickerOpen = false;
    applyFilter();
  }

  function toggleTag(tag: string) {
    activeTag = activeTag === tag ? null : tag;
    applyFilter();
  }

  function submitSource(e: Event) {
    e.preventDefault();
    addError = '';
    const added = addSource(newUrl, newName || undefined);
    if (!added) {
      addError = 'Enter a valid https index URL you haven’t already added.';
      return;
    }
    refreshSources();
    activeSource = added.id;
    newUrl = '';
    newName = '';
    addOpen = false;
    applyFilter();
  }

  function dropSource(id: string) {
    removeSource(id);
    if (activeSource === id) activeSource = 'all';
    refreshSources();
    applyFilter();
  }

  // Filter the server-rendered cards in the DOM by source + tag + text.
  async function applyFilter() {
    await tick();
    const q = query.trim().toLowerCase();
    const cards = document.querySelectorAll<HTMLElement>('[data-mp-card]');
    for (const card of cards) {
      const cardTags = (card.dataset.tags ?? '').split(',');
      const cardSource = card.dataset.source ?? '';
      const text = (card.dataset.search ?? '').toLowerCase();
      const okSource = activeSource === 'all' || cardSource === activeSource;
      const okTag = !activeTag || cardTags.includes(activeTag);
      const okText = !q || text.includes(q);
      card.style.display = okSource && okTag && okText ? '' : 'none';
    }
    syncEmptyState();
  }

  // Reorder the All-Examples grid in place (server-rendered nodes, no re-render).
  function applySort(key: string) {
    sortKey = key;
    if (!allGrid) return;
    let order = [...originalOrder];
    const num = (el: HTMLElement, k: string) => Number(el.dataset[k] ?? 0);
    if (key === 'title') {
      order.sort((a, b) => (a.dataset.title ?? '').localeCompare(b.dataset.title ?? ''));
    } else if (key === 'shortest') {
      order.sort((a, b) => num(a, 'mins') - num(b, 'mins'));
    } else if (key === 'longest') {
      order.sort((a, b) => num(b, 'mins') - num(a, 'mins'));
    }
    for (const el of order) allGrid.appendChild(el);
  }

  function syncEmptyState() {
    const visible = [...document.querySelectorAll<HTMLElement>('[data-mp-card]')].some(
      (c) => c.style.display !== 'none'
    );
    const empty = document.getElementById('mp-empty');
    if (empty) empty.style.display = visible ? 'none' : '';
  }

  function sourceDisplayName(source: MarketplaceSource | undefined): string {
    return source ? resolveSourceName(source).displayName : 'Examples';
  }

  function trustChip(s: MarketplaceSource) {
    return TRUST_META[s.trust];
  }
</script>

<!-- ── controls row: search grows in the middle; source knob + sort book-end it.
     On mobile the search takes its own full-width row and Browse + Sort share the
     row below (sm:contents flattens the wrapper so desktop order stays 1, 2, 3). ── -->
<div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
  <label
    class="order-1 inline-flex w-full items-center gap-2 rounded-lg border border-border-strong bg-inset px-3 py-2 text-sm text-fg focus-within:border-accent-mark focus-within:ring-[3px] focus-within:ring-accent/15 sm:order-2 sm:flex-1 coarse:min-h-[44px]"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      class="h-4 w-4 flex-none text-fg-faint"
    >
      <g>{@html ICON.search}</g>
    </svg>
    <input
      type="search"
      bind:value={query}
      oninput={applyFilter}
      placeholder="Search scenarios…"
      class="w-full bg-transparent text-sm text-fg placeholder:text-fg-faint focus:outline-none"
    />
  </label>

  <div class="order-2 flex items-stretch gap-2.5 sm:contents">
    <div bind:this={pickerWrap} class="relative min-w-0 flex-1 sm:order-1 sm:flex-none">
      <button
        bind:this={pickerBtn}
        type="button"
        onclick={() => (pickerOpen ? (pickerOpen = false) : openPicker())}
        class="inline-flex w-full items-center gap-2 rounded-lg border border-border-strong bg-surface px-3 py-2 text-sm font-medium text-fg transition-colors hover:border-fg-faint hover:bg-surface-2 focus-visible:border-accent-mark focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/15 coarse:min-h-[44px] sm:w-auto"
        aria-haspopup="menu"
        aria-expanded={pickerOpen}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-4 w-4 flex-none text-fg-faint"
        >
          <g>{@html ICON.list}</g>
        </svg>
        <span class="min-w-0 flex-1 truncate text-left sm:flex-none"
          ><span class="hidden font-normal text-fg-faint sm:inline">Browse:</span
          >{activeSourceName}</span
        >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-3.5 w-3.5 flex-none text-fg-faint transition-transform {pickerOpen
            ? 'rotate-180'
            : ''}"
        >
          <g>{@html ICON.chevronDown}</g>
        </svg>
      </button>

      {#if pickerOpen}
        <div
          bind:this={pickerPanel}
          use:portal
          style={pickerStyle}
          role="menu"
          aria-label="Choose a source"
          class="source-panel fixed z-[100] w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface p-2 shadow-lg"
        >
          <button
            type="button"
            role="menuitemradio"
            aria-checked={activeSource === 'all'}
            onclick={() => chooseSource('all')}
            class={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-2 coarse:py-2.5 ${activeSource === 'all' ? 'bg-surface-2 text-fg' : 'text-fg-muted'}`}
          >
            All sources
            <span class="text-xs text-fg-faint">{sources.length}</span>
          </button>
          <div class="my-1 h-px bg-border"></div>
          {#each sources as s (s.id)}
            <div class="group flex items-center gap-1">
              <button
                type="button"
                role="menuitemradio"
                aria-checked={activeSource === s.id}
                onclick={() => chooseSource(s.id)}
                class={`flex flex-1 flex-col items-start gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-surface-2 coarse:py-2.5 ${activeSource === s.id ? 'bg-accent-tint/10' : ''}`}
              >
                <span class="flex w-full items-center gap-2">
                  <span class="flex-1 text-sm font-medium text-fg">{sourceDisplayName(s)}</span>
                  <span
                    class={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${trustChip(s).chip}`}
                  >
                    {trustChip(s).label}
                  </span>
                </span>
                {#if s.note}
                  <span class="text-[11px] text-fg-faint">{s.note}</span>
                {/if}
              </button>
              {#if !s.builtin && !s.pinned}
                <IconButton
                  size="sm"
                  aria-label={`Remove ${sourceDisplayName(s)}`}
                  onclick={() => dropSource(s.id)}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    class="h-4 w-4"
                  >
                    <path d="M6 6l12 12M18 6L6 18"></path>
                  </svg>
                </IconButton>
              {/if}
            </div>
          {/each}
          <div class="my-1 h-px bg-border"></div>
          <button
            type="button"
            role="menuitem"
            onclick={() => {
              addOpen = true;
              pickerOpen = false;
            }}
            class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2 coarse:py-2.5"
          >
            <span
              class="rounded border border-border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fg-faint"
              >Advanced</span
            >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-3.5 w-3.5"
            >
              <g>{@html ICON.plus}</g>
            </svg>
            Add a source…
          </button>
        </div>
      {/if}
    </div>

    <Listbox
      value={sortKey}
      options={SORT_OPTIONS}
      onchange={applySort}
      leadLabel="Sort:"
      ariaLabel="Sort scenarios"
      align="right"
      class="w-[150px] flex-none sm:order-3 sm:w-[190px]"
    />
  </div>
</div>

<!-- ── curated TAG filter chips (a view over tags, not categories). On mobile they
     become a single horizontally-scrollable strip so they never wrap into loose,
     gappy rows; on desktop they wrap. ── -->
<div
  class="tag-strip -mx-5 mt-5 flex items-center gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:mt-6 sm:flex-wrap sm:px-0 sm:pb-0"
  data-mp-tags
>
  <button
    type="button"
    aria-pressed={!activeTag}
    onclick={() => {
      activeTag = null;
      applyFilter();
    }}
    class={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors coarse:py-2 ${
      !activeTag
        ? 'border-accent-tint/50 bg-accent-tint/10 text-accent-strong'
        : 'border-border bg-surface text-fg-muted hover:border-border-strong hover:text-fg'
    }`}
  >
    All
  </button>
  {#each facets as f (f.tag)}
    <button
      type="button"
      aria-pressed={activeTag === f.tag}
      onclick={() => toggleTag(f.tag)}
      class={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors coarse:py-2 ${
        activeTag === f.tag
          ? 'border-accent-tint/50 bg-accent-tint/10 text-accent-strong'
          : 'border-border bg-surface text-fg-muted hover:border-border-strong hover:text-fg'
      }`}
    >
      {tagLabel(f.tag)}
      <span class="text-[11px] text-fg-faint">{f.count}</span>
    </button>
  {/each}
</div>

<!-- ── add-source dialog ── -->
{#if addOpen}
  <div
    class="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4"
    role="presentation"
    onclick={(e) => {
      if (e.target === e.currentTarget) addOpen = false;
    }}
  >
    <div
      class="w-full max-w-md rounded-xl border border-border bg-surface p-5 shadow-2xl"
      role="dialog"
      aria-modal="true"
      aria-label="Add a source"
    >
      <div class="mb-1 flex items-center justify-between">
        <h2 class="text-base font-semibold text-fg">Add a source</h2>
        <IconButton size="sm" aria-label="Close" onclick={() => (addOpen = false)}>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4"
          >
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </IconButton>
      </div>
      <p class="mb-4 text-[13px] leading-relaxed text-fg-muted">
        A source is just a list of scenarios you choose to trust. Point Cynario at an index URL. New
        sources start <Badge tone="neutral">Community</Badge> until you review them. Every scenario still
        runs sandboxed in your browser.
      </p>
      <form onsubmit={submitSource} class="space-y-3">
        <div>
          <span class="mb-1 block text-xs font-medium text-fg-muted">Index URL</span>
          <input
            bind:value={newUrl}
            type="url"
            placeholder="https://example.com/cynario-index.json"
            class={fieldClass}
          />
        </div>
        <div>
          <span class="mb-1 block text-xs font-medium text-fg-muted"
            >Name <span class="text-fg-faint">(optional)</span></span
          >
          <input bind:value={newName} placeholder="Community pack" class={fieldClass} />
        </div>
        {#if addError}
          <p class="text-[12.5px] text-failure">{addError}</p>
        {/if}
        <div class="flex justify-end gap-2 pt-1">
          <Button variant="secondary" onclick={() => (addOpen = false)}>Cancel</Button>
          <Button type="submit">Add source</Button>
        </div>
      </form>
    </div>
  </div>
{/if}

<style>
  /* mobile tag strip: scrollable, no visible scrollbar (chips remain reachable) */
  .tag-strip {
    scrollbar-width: none;
  }
  .tag-strip::-webkit-scrollbar {
    display: none;
  }
  @media (min-width: 640px) {
    .tag-strip {
      overflow: visible;
    }
  }
  .source-panel {
    animation: sourceIn 0.1s ease-out;
    transform-origin: top left;
  }
  @keyframes sourceIn {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
