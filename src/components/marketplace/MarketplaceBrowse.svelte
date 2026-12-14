<script lang="ts">
  import { onMount } from 'svelte';
  import {
    getAllSources,
    getTrustedSources,
    getSourceEntriesResult,
    removeSource,
    tagLabel,
    EXAMPLES_SOURCE,
    TRUST_META,
    getCuratedTags,
    type MarketplaceSource,
    type MarketplaceEntry,
    type Trust,
  } from '@/lib/marketplace';
  import { catalogOrigins } from './sourceQualifier';
  import { toCardData, type CardData } from './cardData';
  import {
    mergeEntries,
    matchesCard,
    matchesMode,
    matchesDuration,
    categoryFacetCounts,
    sortCards,
    sourceCounts,
    buildShelves,
    visibleSourceNames,
    SHELF_DEFAULTS,
    paginate,
    type DurationFilter,
    type SortKey,
  } from './browseModel';
  import { listingTitles } from './sourceQualifier';
  import { wireMarketplaceActions } from './actions.client';
  import { initDeployConfig } from '@/lib/deployConfig';
  import { MarketplaceShelfCovers } from '@/lib/marketplaceCover';
  import ScenarioCard from './ScenarioCard.svelte';
  import SourceLifecycleNotice from './SourceLifecycleNotice.svelte';
  import type { SourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
  import { Button, IconButton, ConfirmDialog } from '@/lib/ui';
  import Listbox, { type ListboxOption } from '@/lib/ui/Listbox.svelte';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { ICON } from './icons';
  import { SCENE_MODE_ORDER, type EffectiveSceneMode } from '@/lib/sceneModeSummary';
  import { resolveSourceName } from '@/lib/sourceName';

  const PAGE_SIZE = 24;
  const TRUST_ORDER: Trust[] = ['official', 'community', 'org'];
  const MODE_LABELS: Record<EffectiveSceneMode, string> = {
    decision: 'Decision',
    slides: 'Slides',
    quiz: 'Quiz',
    video: 'Video',
    image: 'Image',
    custom: 'Custom',
  };
  const DURATION_OPTIONS: { value: Exclude<DurationFilter, 'all'>; label: string }[] = [
    { value: 'under-15', label: 'Under 15 min' },
    { value: '15-45', label: '15 to 45 min' },
    { value: '45-plus', label: '45+ min' },
  ];
  const SORT_OPTIONS: ListboxOption[] = [
    { value: 'recommended', label: 'Recommended', description: 'Curated order' },
    { value: 'title', label: 'Title (A to Z)' },
    { value: 'shortest', label: 'Shortest first', description: 'By estimated play time' },
    { value: 'longest', label: 'Longest first', description: 'By estimated play time' },
  ];

  const CATEGORY_ICONS: Record<string, string> = {
    phishing:
      '<path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m3 7 9 6 9-6"/>',
    'incident-response':
      '<path d="M12 3l8 3v6c0 4.5-3.5 7.5-8 9-4.5-1.5-8-4.5-8-9V6Z"/><path d="M12 8v4M12 15h.01"/>',
    tabletop:
      '<circle cx="8" cy="8" r="3"/><path d="M2 20c0-3 3-5 6-5s6 2 6 5M16 11a3 3 0 0 0-2-5.2M17 15c2.5.4 5 2 5 5"/>',
    onboarding: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
    compliance:
      '<path d="M9 4h6v3H9z"/><path d="M15 5h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3"/><path d="m9 14 2 2 4-4"/>',
    awareness:
      '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>',
    workforce:
      '<circle cx="9" cy="8" r="3"/><path d="M4 19a5 5 0 0 1 10 0M16 6a3 3 0 0 1 0 6M19 19a5 5 0 0 0-4-4.9"/>',
    safety:
      '<path d="M12 3l8 3v6c0 4.5-3.5 7.5-8 9-4.5-1.5-8-4.5-8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  };

  let { entries }: { entries: MarketplaceEntry[] } = $props();

  let shelfOpen = $state(
    Object.fromEntries(Object.entries(SHELF_DEFAULTS).map(([key, { open }]) => [key, open]))
  );

  const shelfCovers = new MarketplaceShelfCovers();
  type ShelfKey = keyof typeof SHELF_DEFAULTS;
  const cardKey = (card: CardData) => JSON.stringify([card.entry.source, card.entry.id]);
  let cacheOnly = $state<Partial<Record<ShelfKey, ReadonlySet<string>>>>({});
  function toggleShelf(key: ShelfKey, cards: CardData[]) {
    // Only the batch revealed by this disclosure is local-only. Show more is
    // an independent action and may verify newly paginated covers normally.
    if (!shelfOpen[key]) cacheOnly[key] = new Set(cards.map(cardKey));
    shelfOpen[key] = !shelfOpen[key];
  }
  const baseEntries = $derived(entries);
  let remoteEntries = $state<MarketplaceEntry[]>([]);
  let allSources = $state<MarketplaceSource[]>([EXAMPLES_SOURCE]);
  const originIndex = $derived(catalogOrigins(allSources));
  const sources = $derived(getTrustedSources(allSources));
  let sourceErrors = $state<{ id: string; name: string; reason?: string }[]>([]);
  let lifecycleBySource = $state<Record<string, SourceLifecycleObservation>>({});
  let loadingRemote = $state(false);
  let curatedCategories = $state<string[]>(getCuratedTags());

  let activeSource = $state<string>('all');
  let activeCategory = $state<string | null>(null);
  let activeMode = $state<EffectiveSceneMode | 'all'>('all');
  let activeTrust = $state<Trust | 'all'>('all');
  let activeDuration = $state<DurationFilter>('all');
  let query = $state('');
  let sortKey = $state<SortKey>('recommended');
  let shown = $state(PAGE_SIZE);

  const merged = $derived(mergeEntries([baseEntries, remoteEntries]));
  const allCards = $derived(merged.map((entry) => toCardData(entry, sources)));
  const qualifiedTitles = $derived(listingTitles(allCards));
  const recommendedOrder = $derived(merged.map((entry) => `${entry.source}:${entry.id}`));
  const filter = $derived({ query, tag: activeCategory, source: activeSource });
  const filtered = $derived(
    allCards.filter(
      (card) =>
        matchesCard(card, filter, activeTrust) &&
        matchesMode(card, activeMode) &&
        matchesDuration(card, activeDuration)
    )
  );
  const sorted = $derived(sortCards(filtered, sortKey, recommendedOrder));
  const shelves = $derived(buildShelves(sorted));
  const pageView = $derived(paginate(shelves.browse, shown));
  const displaySourceNames = $derived.by(() => {
    const visible = (Object.keys(SHELF_DEFAULTS) as ShelfKey[]).flatMap((key) =>
      !SHELF_DEFAULTS[key].visible || !shelfOpen[key]
        ? []
        : key === 'browse'
          ? pageView.visible
          : shelves[key]
    );
    return visibleSourceNames(visible, originIndex, qualifiedTitles);
  });
  const srcCounts = $derived(sourceCounts(merged));

  const categoryFacets = $derived(
    categoryFacetCounts(allCards, curatedCategories, {
      query,
      source: activeSource,
      mode: activeMode,
      trust: activeTrust,
      duration: activeDuration,
    })
  );
  const categoryCounts = $derived(
    new Map(categoryFacets.map((item) => [item.category, item.count]))
  );
  const categoryAllCount = $derived(
    allCards.filter(
      (card) =>
        matchesCard(card, { query, tag: null, source: activeSource }, activeTrust) &&
        matchesMode(card, activeMode) &&
        matchesDuration(card, activeDuration)
    ).length
  );

  const modeCounts = $derived.by(() => {
    const counts = new Map<EffectiveSceneMode, number>();
    for (const mode of SCENE_MODE_ORDER) {
      const count = allCards.filter(
        (card) =>
          matchesCard(card, filter, activeTrust) &&
          matchesMode(card, mode) &&
          matchesDuration(card, activeDuration)
      ).length;
      if (count > 0) counts.set(mode, count);
    }
    return counts;
  });
  const availableModes = $derived(SCENE_MODE_ORDER.filter((mode) => modeCounts.has(mode)));
  const modeAllCount = $derived(
    allCards.filter(
      (card) => matchesCard(card, filter, activeTrust) && matchesDuration(card, activeDuration)
    ).length
  );

  const trustCounts = $derived.by(() => {
    const counts = new Map<Trust, number>();
    for (const trust of TRUST_ORDER) {
      const count = allCards.filter(
        (card) =>
          matchesCard(card, filter, trust) &&
          matchesMode(card, activeMode) &&
          matchesDuration(card, activeDuration)
      ).length;
      if (count > 0) counts.set(trust, count);
    }
    return counts;
  });
  const availableTrust = $derived(TRUST_ORDER.filter((trust) => trustCounts.has(trust)));
  const trustAllCount = $derived(
    allCards.filter(
      (card) =>
        matchesCard(card, filter, 'all') &&
        matchesMode(card, activeMode) &&
        matchesDuration(card, activeDuration)
    ).length
  );

  const durationCounts = $derived.by(() => {
    const counts = new Map<Exclude<DurationFilter, 'all'>, number>();
    for (const option of DURATION_OPTIONS) {
      const count = allCards.filter(
        (card) =>
          matchesCard(card, filter, activeTrust) &&
          matchesMode(card, activeMode) &&
          matchesDuration(card, option.value)
      ).length;
      if (count > 0) counts.set(option.value, count);
    }
    return counts;
  });
  const durationAllCount = $derived(
    allCards.filter(
      (card) => matchesCard(card, filter, activeTrust) && matchesMode(card, activeMode)
    ).length
  );

  const activeSourceName = $derived(
    activeSource === 'all'
      ? 'All sources'
      : sourceDisplayName(sources.find((source) => source.id === activeSource))
  );
  const activeFilterCount = $derived(
    Number(activeMode !== 'all') + Number(activeTrust !== 'all') + Number(activeDuration !== 'all')
  );
  const lifecycleNoticeSources = $derived(
    sources.filter((source) => {
      if (activeSource !== 'all' && source.id !== activeSource) return false;
      const observation = lifecycleBySource[source.id];
      return (
        !!observation &&
        (observation.status === 'invalid' ||
          (observation.status === 'declared' && observation.state !== 'active'))
      );
    })
  );

  let filterKey = $derived(
    `${query}|${activeCategory}|${activeMode}|${activeSource}|${activeTrust}|${activeDuration}|${sortKey}`
  );
  let lastFilterKey = '';
  $effect(() => {
    if (filterKey !== lastFilterKey) {
      if (lastFilterKey) {
        shelfOpen.browse = true;
        delete cacheOnly.browse;
      }
      lastFilterKey = filterKey;
      shown = PAGE_SIZE;
    }
  });

  onMount(() => {
    const readQuery = () => {
      query = new URLSearchParams(location.search).get('q') ?? '';
    };
    readQuery();
    window.addEventListener('popstate', readQuery);
    wireMarketplaceActions({ kind: 'marketplace-browse' });
    void initDeployConfig().then(() => {
      curatedCategories = getCuratedTags();
      loadRemoteSources(true);
    });
    return () => window.removeEventListener('popstate', readQuery);
  });

  async function loadRemoteSources(observeLifecycle = false) {
    allSources = getAllSources();
    const active = sources.filter((source) => !source.builtin);
    if (active.length === 0) {
      remoteEntries = [];
      sourceErrors = [];
      lifecycleBySource = {};
      return;
    }
    loadingRemote = true;
    try {
      const results = await Promise.all(
        active.map(async (source) => ({
          source,
          result: await getSourceEntriesResult(source, { observeLifecycle }),
        }))
      );
      const remotes: MarketplaceEntry[] = [];
      const errors: { id: string; name: string; reason?: string }[] = [];
      const nextLifecycle: Record<string, SourceLifecycleObservation> = observeLifecycle
        ? {}
        : Object.fromEntries(
            Object.entries(lifecycleBySource).filter(([id]) =>
              active.some((source) => source.id === id)
            )
          );
      for (const item of results) {
        if (!item.result.ok || item.result.entries.length === 0) {
          errors.push({
            id: item.source.id,
            name: sourceDisplayName(item.source),
            reason: item.result.reason,
          });
        } else {
          remotes.push(...item.result.entries);
        }
        if (item.result.lifecycleObservation) {
          nextLifecycle[item.source.id] = item.result.lifecycleObservation;
        }
      }
      remoteEntries = remotes;
      sourceErrors = errors;
      lifecycleBySource = nextLifecycle;
    } finally {
      loadingRemote = false;
    }
  }

  let pickerOpen = $state(false);
  let pickerWrap = $state<HTMLDivElement | undefined>(undefined);
  let pickerBtn = $state<HTMLButtonElement | undefined>(undefined);
  let pickerPanel = $state<HTMLDivElement | undefined>(undefined);
  let pickerStyle = $state('');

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
  }

  function chooseCategory(category: string | null) {
    activeCategory = activeCategory === category ? null : category;
  }

  function selectMode(mode: EffectiveSceneMode | 'all') {
    activeMode = activeMode === mode ? 'all' : mode;
  }

  function selectTrust(trust: Trust | 'all') {
    activeTrust = activeTrust === trust ? 'all' : trust;
  }

  function selectDuration(duration: DurationFilter) {
    activeDuration = activeDuration === duration ? 'all' : duration;
  }

  function setQuery(value: string) {
    query = value;
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('q', value);
    else url.searchParams.delete('q');
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }

  function resetFilters() {
    setQuery('');
    activeCategory = null;
    activeMode = 'all';
    activeSource = 'all';
    activeTrust = 'all';
    activeDuration = 'all';
    sortKey = 'recommended';
  }

  async function dropSource(id: string) {
    removeSource(id);
    if (activeSource === id) activeSource = 'all';
    remoteEntries = remoteEntries.filter((entry) => entry.source !== id);
    sourceErrors = sourceErrors.filter((source) => source.id !== id);
    await loadRemoteSources();
  }

  function sourceDisplayName(source: MarketplaceSource | undefined): string {
    return source ? resolveSourceName(source).displayName : 'Examples';
  }

  function trustChip(source: MarketplaceSource) {
    return TRUST_META[source.trust];
  }
</script>

{#snippet FilterButton(
  label: string,
  count: number,
  active: boolean,
  action: () => void,
  chip = false,
  touchTarget = false
)}
  <button
    type="button"
    aria-pressed={active}
    onclick={action}
    class={`flex ${touchTarget ? 'min-h-11' : 'min-h-9'} w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition-colors ${
      active
        ? 'bg-accent-tint/15 font-semibold text-accent-strong'
        : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
    }`}
  >
    {#if chip}
      <span class="rounded-full border border-border px-2 py-0.5 text-[10px]">{label}</span>
    {:else}
      <span class="min-w-0 flex-1 truncate">{label}</span>
    {/if}
    {#if chip}<span class="min-w-0 flex-1"></span>{/if}
    <span class="tabular-nums text-[10.5px] text-fg-faint">{count}</span>
  </button>
{/snippet}

{#snippet FilterGroups(compact = false)}
  <div class={compact ? 'grid gap-4' : 'grid gap-4 px-2'}>
    <div>
      <h3 class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-faint">Mode</h3>
      <div class="grid gap-0.5">
        {@render FilterButton(
          'Any mode',
          modeAllCount,
          activeMode === 'all',
          () => selectMode('all'),
          false,
          compact
        )}
        {#each availableModes as mode (mode)}
          {@render FilterButton(
            MODE_LABELS[mode],
            modeCounts.get(mode) ?? 0,
            activeMode === mode,
            () => selectMode(mode),
            false,
            compact
          )}
        {/each}
        {#if availableModes.length === 0}
          <p class="px-2 py-1 text-[10.5px] text-fg-faint">No mode metadata in this view</p>
        {/if}
      </div>
    </div>

    <div>
      <h3 class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-faint">Trust</h3>
      <div class="grid gap-0.5">
        {@render FilterButton(
          'Any tier',
          trustAllCount,
          activeTrust === 'all',
          () => selectTrust('all'),
          false,
          compact
        )}
        {#each availableTrust as trust (trust)}
          {@render FilterButton(
            TRUST_META[trust].label,
            trustCounts.get(trust) ?? 0,
            activeTrust === trust,
            () => selectTrust(trust),
            true,
            compact
          )}
        {/each}
      </div>
    </div>

    <div>
      <h3 class="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-faint">
        Duration
      </h3>
      <div class="grid gap-0.5">
        {@render FilterButton(
          'Any length',
          durationAllCount,
          activeDuration === 'all',
          () => selectDuration('all'),
          false,
          compact
        )}
        {#each DURATION_OPTIONS as option (option.value)}
          {#if durationCounts.has(option.value)}
            {@render FilterButton(
              option.label,
              durationCounts.get(option.value) ?? 0,
              activeDuration === option.value,
              () => selectDuration(option.value),
              false,
              compact
            )}
          {/if}
        {/each}
      </div>
    </div>
  </div>
{/snippet}

{#snippet Shelf(
  key: keyof typeof SHELF_DEFAULTS,
  title: string,
  cards: CardData[],
  total = cards.length
)}
  {#if SHELF_DEFAULTS[key].visible && cards.length > 0}
    {@const headingId = key === 'browse' ? 'marketplace-browse-all' : `marketplace-${key}`}
    <section class="shelf min-w-0 max-w-full" data-shelf={key} aria-labelledby={headingId}>
      <h2 id={headingId}>
        <button
          type="button"
          aria-expanded={shelfOpen[key]}
          aria-controls={`grid-${key}`}
          onclick={() => toggleShelf(key, cards)}
          class="flex min-h-11 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md text-left text-base font-semibold text-fg focus-visible:outline-accent-mark"
        >
          {title}
          {#if key === 'featured' && cards.every((c) => c.source?.builtin)}<span
              class="text-xs font-normal text-fg-muted">Picked by Cynario</span
            >{/if}
          <span class="ml-auto text-xs font-normal tabular-nums text-fg-muted"
            >{total} {total === 1 ? 'scenario' : 'scenarios'}</span
          >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            aria-hidden="true"
            class={`size-4 text-fg-muted opacity-70 motion-safe:transition-transform ${shelfOpen[key] ? 'rotate-90' : ''}`}
            >{@html ICON.chevronRight}</svg
          >
        </button>
      </h2>
      <div id={`grid-${key}`} hidden={!shelfOpen[key]}>
        {#if shelfOpen[key]}
          <div class="shelf-cards mt-2 grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {#each cards as card (cardKey(card))}
              <ScenarioCard
                {shelfCovers}
                cacheOnly={cacheOnly[key]?.has(cardKey(card))}
                data={card}
                featured={key === 'featured'}
                observation={lifecycleBySource[card.entry.source]}
                onTagSearch={setQuery}
                qualifiedTitle={qualifiedTitles.get(card)}
                qualifiedSourceName={displaySourceNames.get(card)}
              />
            {/each}
          </div>
          {#if key === 'browse' && pageView.hasMore}
            <div class="mt-6 flex justify-center">
              <Button variant="secondary" onclick={() => (shown += PAGE_SIZE)}
                >Show more ({pageView.remaining} more)</Button
              >
            </div>
          {/if}
        {/if}
      </div>
    </section>
  {/if}
{/snippet}

<section
  class="overflow-clip rounded-2xl border border-border bg-inset"
  aria-label="Discover scenarios"
>
  <div class="sticky top-0 z-30 border-b border-border bg-surface p-3 md:hidden" data-mobile-search>
    <label
      class="inline-flex min-h-11 w-full items-center gap-2 rounded-xl border border-border-strong bg-inset px-3 text-sm text-fg focus-within:border-accent-mark focus-within:ring-[3px] focus-within:ring-accent/15"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        class="h-4 w-4 flex-none text-fg-faint"
        aria-hidden="true">{@html ICON.search}</svg
      >
      <input
        type="search"
        value={query}
        oninput={(event) => setQuery(event.currentTarget.value)}
        placeholder="Search titles, topics, publishers…"
        class="w-full bg-transparent text-sm text-fg placeholder:text-fg-faint focus:outline-none"
      />
    </label>
  </div>

  <div class="border-b border-border bg-surface px-4 py-4 sm:px-6">
    <div>
      <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
        <label
          class="order-1 hidden min-h-11 w-full items-center gap-2 rounded-xl border border-border-strong bg-inset px-3 text-sm text-fg focus-within:border-accent-mark focus-within:ring-[3px] focus-within:ring-accent/15 md:order-2 md:inline-flex md:flex-1"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4 flex-none text-fg-faint"
            aria-hidden="true">{@html ICON.search}</svg
          >
          <input
            type="search"
            value={query}
            oninput={(event) => setQuery(event.currentTarget.value)}
            placeholder="Search titles, topics, publishers…"
            class="w-full bg-transparent text-sm text-fg placeholder:text-fg-faint focus:outline-none"
          />
        </label>

        <div class="order-2 flex items-stretch gap-2 sm:contents">
          <div bind:this={pickerWrap} class="relative min-w-0 flex-1 sm:order-1 sm:flex-none">
            <button
              bind:this={pickerBtn}
              type="button"
              onclick={() => (pickerOpen ? (pickerOpen = false) : openPicker())}
              class="inline-flex min-h-11 w-full items-center gap-2 rounded-xl border border-border-strong bg-surface px-3 text-sm font-medium text-fg transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-mark sm:w-auto"
              aria-haspopup="menu"
              aria-expanded={pickerOpen}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-4 w-4 flex-none text-fg-faint"
                aria-hidden="true">{@html ICON.list}</svg
              >
              <span class="min-w-0 flex-1 truncate text-left sm:flex-none">{activeSourceName}</span>
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class={`h-3.5 w-3.5 flex-none text-fg-faint transition-transform ${pickerOpen ? 'rotate-180' : ''}`}
                aria-hidden="true">{@html ICON.chevronDown}</svg
              >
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
                  class={`flex min-h-11 w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-2 ${activeSource === 'all' ? 'bg-surface-2 text-fg' : 'text-fg-muted'}`}
                >
                  All sources
                  <span class="text-xs text-fg-faint">{merged.length}</span>
                </button>
                <div class="my-1 h-px bg-border"></div>
                {#each sources as source (source.id)}
                  <div class="group flex items-center gap-1">
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={activeSource === source.id}
                      onclick={() => chooseSource(source.id)}
                      class={`flex min-h-11 flex-1 flex-col items-start gap-1 rounded-lg px-3 py-2 text-left transition-colors hover:bg-surface-2 ${activeSource === source.id ? 'bg-accent-tint/10' : ''}`}
                    >
                      <span class="flex w-full items-center gap-2">
                        <span class="min-w-0 flex-1 truncate text-sm font-medium text-fg">
                          {sourceDisplayName(source)}
                        </span>
                        <span class="text-xs text-fg-faint">{srcCounts[source.id] ?? 0}</span>
                        <span
                          class={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${trustChip(source).chip}`}
                        >
                          {trustChip(source).label}
                        </span>
                      </span>
                      {#if source.note}<span class="text-[11px] text-fg-faint">{source.note}</span
                        >{/if}
                    </button>
                    {#if !source.builtin && !source.pinned}
                      <IconButton
                        size="sm"
                        aria-label={`Remove ${sourceDisplayName(source)}`}
                        onclick={() => dropSource(source.id)}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2"
                          class="h-4 w-4"
                        >
                          <path d="M6 6l12 12M18 6 6 18"></path>
                        </svg>
                      </IconButton>
                    {/if}
                  </div>
                {/each}
                <div class="my-1 h-px bg-border"></div>
                <a
                  href="/marketplace/sources"
                  role="menuitem"
                  class="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-fg-muted transition-colors hover:bg-surface-2"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    class="h-3.5 w-3.5"
                    aria-hidden="true"
                  >
                    {@html ICON.plus}
                  </svg>
                  Add or manage sources…
                </a>
              </div>
            {/if}
          </div>

          <Listbox
            value={sortKey}
            options={SORT_OPTIONS}
            onchange={(key: string) => (sortKey = key as SortKey)}
            leadLabel="Sort:"
            ariaLabel="Sort scenarios"
            align="right"
            class="w-[145px] flex-none sm:order-3 sm:w-[190px]"
          />
        </div>
      </div>
    </div>

    <div
      class="category-strip -mx-4 mt-3 flex items-center gap-2 overflow-x-auto px-4 pb-1 md:hidden"
    >
      <button
        type="button"
        aria-pressed={activeCategory === null}
        onclick={() => (activeCategory = null)}
        class={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium ${
          activeCategory === null
            ? 'border-accent-tint/50 bg-accent-tint/15 text-accent-strong'
            : 'border-border-strong bg-surface text-fg-muted'
        }`}
      >
        All <span class="text-[10.5px] text-fg-faint">{categoryAllCount}</span>
      </button>
      {#each categoryFacets as facet (facet.category)}
        <button
          type="button"
          aria-pressed={activeCategory === facet.category}
          onclick={() => chooseCategory(facet.category)}
          class={`inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium ${
            activeCategory === facet.category
              ? 'border-accent-tint/50 bg-accent-tint/15 text-accent-strong'
              : 'border-border-strong bg-surface text-fg-muted'
          }`}
        >
          {tagLabel(facet.category)}
          <span class="text-[10.5px] text-fg-faint">{facet.count}</span>
        </button>
      {/each}
    </div>

    <details data-mobile-filters class="mt-3 rounded-xl border border-border bg-inset md:hidden">
      <summary
        class="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-[12px] font-medium text-fg"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-4 w-4 text-fg-faint"
          aria-hidden="true"
        >
          <path d="M4 6h16M7 12h10M10 18h4"></path>
        </svg>
        <span class="flex-1">Filters</span>
        {#if activeFilterCount > 0}
          <span class="rounded-full bg-accent-tint/15 px-2 py-0.5 text-[10px] text-fg"
            >{activeFilterCount}</span
          >
        {/if}
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-3.5 w-3.5 text-fg-faint"
          aria-hidden="true"
        >
          {@html ICON.chevronDown}
        </svg>
      </summary>
      <div class="border-t border-border p-3">{@render FilterGroups(true)}</div>
    </details>
  </div>

  <div class="flex items-stretch">
    <aside
      class="hidden w-60 max-w-[32vw] shrink-0 border-r border-border bg-surface px-3 py-5 md:block"
      aria-label="Discover categories and filters"
    >
      <h2 class="mb-2 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">
        Categories
      </h2>
      <nav class="grid gap-0.5" aria-label="Categories">
        <button
          type="button"
          aria-pressed={activeCategory === null}
          onclick={() => (activeCategory = null)}
          class={`flex min-h-9 items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors ${
            activeCategory === null
              ? 'bg-accent-tint/15 font-semibold text-accent-strong'
              : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            class="h-4 w-4 shrink-0"
            aria-hidden="true"
          >
            <path d="M4 6h16M4 12h16M4 18h16"></path>
          </svg>
          <span class="min-w-0 flex-1 truncate text-left">All</span>
          <span class="text-[10.5px] text-fg-faint">{categoryAllCount}</span>
        </button>
        {#each curatedCategories as category (category)}
          {@const count = categoryCounts.get(category) ?? 0}
          <button
            type="button"
            disabled={count === 0}
            aria-pressed={activeCategory === category}
            onclick={() => chooseCategory(category)}
            class={`flex min-h-9 items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              activeCategory === category
                ? 'bg-accent-tint/15 font-semibold text-accent-strong'
                : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
            }`}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="h-4 w-4 shrink-0"
              aria-hidden="true">{@html CATEGORY_ICONS[category] ?? ICON.diamond}</svg
            >
            <span class="min-w-0 flex-1 truncate text-left">{tagLabel(category)}</span>
            <span class="text-[10.5px] text-fg-faint">{count}</span>
          </button>
        {/each}
      </nav>

      <div class="mt-5 border-t border-border pt-4">
        <h2 class="mb-3 px-2 text-[10.5px] font-semibold uppercase tracking-wider text-fg-faint">
          Filters
        </h2>
        {@render FilterGroups()}
      </div>
    </aside>

    <div class="browse-results min-w-0 flex-1 space-y-9 px-4 py-6 sm:px-6 sm:py-7">
      {#if sourceErrors.length > 0}
        <div class="space-y-2">
          {#each sourceErrors as error (error.id)}
            <div
              class="flex items-center gap-2 rounded-lg border border-dashed border-border-strong bg-surface px-3 py-2 text-[12.5px] text-fg-muted"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-4 w-4 flex-none text-fg-faint"
                aria-hidden="true"
              >
                {@html ICON.shieldAlert}
              </svg>
              <span
                ><b class="text-fg">{error.name}</b>: {error.reason ??
                  'no scenarios loaded (source unreachable or empty).'}</span
              >
            </div>
          {/each}
        </div>
      {/if}

      {#if lifecycleNoticeSources.length > 0}
        <div class="space-y-2" data-marketplace-lifecycle-notices>
          {#each lifecycleNoticeSources as source (source.id)}
            <div>
              <div class="mb-1 text-[11px] font-semibold text-fg-faint">
                {sourceDisplayName(source)}
              </div>
              <SourceLifecycleNotice
                observation={lifecycleBySource[source.id]}
                showActive={false}
              />
            </div>
          {/each}
        </div>
      {/if}

      {#if filtered.length > 0}
        <div class="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          {@render Shelf('featured', 'Featured', shelves.featured)}
          {@render Shelf('new', 'New', shelves.new)}
          {@render Shelf('updated', 'Updated', shelves.updated)}
          {@render Shelf('browse', 'Browse all', pageView.visible, filtered.length)}
        </div>
      {:else}
        <div
          class="flex flex-col items-center rounded-2xl border border-dashed border-border-strong bg-surface px-6 py-12 text-center"
        >
          <span
            class="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-surface-2 text-fg-faint"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5">{@html ICON.search}</svg
            >
          </span>
          <p class="text-sm font-medium text-fg">Nothing matches those filters</p>
          <p class="mt-1 max-w-xs text-[12.5px] leading-relaxed text-fg-muted">
            Try a different category, source, filter, or search term.
          </p>
          <button
            type="button"
            onclick={resetFilters}
            class="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-3 text-[13px] font-medium text-fg transition-colors hover:bg-surface-2"
          >
            Clear filters
          </button>
        </div>
      {/if}

      {#if loadingRemote}<p class="text-center text-[12px] text-fg-faint">
          Loading added sources…
        </p>{/if}
    </div>
  </div>
</section>

<ConfirmDialog />

<style>
  @media (max-width: 639px) {
    .browse-results {
      padding-inline: min(1rem, 16px);
    }
  }

  .shelf {
    container-type: inline-size;
  }
  @container (max-width: 24rem) {
    .shelf-cards {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .category-strip {
    scrollbar-width: none;
  }
  .category-strip::-webkit-scrollbar {
    display: none;
  }
  .source-panel {
    animation: sourceIn 0.1s ease-out;
    transform-origin: top left;
  }
  details[data-mobile-filters][open] summary svg:last-child {
    transform: rotate(180deg);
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
