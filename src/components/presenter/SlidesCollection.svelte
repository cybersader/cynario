<script lang="ts">
  import {
    isSlidesCollectionItemCurrent,
    isSlidesCollectionItemNext,
    renderStaticSlideThumbnailHtml,
    type SlidesPresenterCollection,
    type SlidesPresenterCollectionItem,
  } from '@/lib/slides/presenterCollection';
  import type { SlidesPosition } from '@/lib/slides/presenterAdapter';

  type CollectionView = 'grid' | 'list';

  interface Props {
    collection: SlidesPresenterCollection;
    confirmedPosition: SlidesPosition | null;
    confirmedNextPosition: SlidesPosition | null;
    disabled?: boolean;
    onSelect: (position: SlidesPosition) => void;
  }

  interface CachedThumbnail {
    content: string;
    theme: string;
    html: string;
  }

  const VIEW_PREFERENCE_KEY = 'cynario.presenter.slides.collection-view';
  const MAX_MOUNTED_THUMBNAILS = 12;

  let {
    collection,
    confirmedPosition,
    confirmedNextPosition,
    disabled = false,
    onSelect,
  }: Props = $props();

  let view = $state<CollectionView>(readViewPreference());
  let scroller = $state<HTMLDivElement | null>(null);
  let mountedKeys = $state<Set<string>>(new Set());
  let observer: IntersectionObserver | null = null;
  let visibilitySequence = 0;
  let lastConfirmedKey: string | null = null;

  const cardNodes = new Map<string, HTMLElement>();
  const lastVisible = new Map<string, number>();
  const thumbnailCache = new Map<string, CachedThumbnail>();

  const currentItem = $derived(
    collection.items.find((item) => isSlidesCollectionItemCurrent(item, confirmedPosition)) ?? null
  );
  const nextItem = $derived(
    collection.items.find((item) => isSlidesCollectionItemNext(item, confirmedNextPosition)) ?? null
  );
  const currentKey = $derived(currentItem?.key ?? null);
  const nextKey = $derived(nextItem?.key ?? null);
  const collectionKeys = $derived(new Set(collection.items.map((item) => item.key)));

  function readViewPreference(): CollectionView {
    if (typeof window === 'undefined') return 'list';
    try {
      const stored = window.localStorage.getItem(VIEW_PREFERENCE_KEY);
      return stored === 'list' || stored === 'grid' ? stored : 'list';
    } catch {
      return 'list';
    }
  }

  function writeViewPreference(nextView: CollectionView): void {
    try {
      window.localStorage.setItem(VIEW_PREFERENCE_KEY, nextView);
    } catch {
      // Collection chrome remains usable when storage is blocked or unavailable.
    }
  }

  function chooseView(nextView: CollectionView): void {
    if (nextView === view) return;
    view = nextView;
    writeViewPreference(nextView);
  }

  function isCurrent(item: SlidesPresenterCollectionItem): boolean {
    return item.key === currentKey;
  }

  function isNext(item: SlidesPresenterCollectionItem): boolean {
    return item.key === nextKey;
  }

  function protectedKeys(): Set<string> {
    return new Set([currentKey, nextKey].filter((key): key is string => key !== null));
  }

  function removeThumbnail(key: string): void {
    thumbnailCache.delete(key);
    lastVisible.delete(key);
  }

  function updateMountedKeys(keysToAdd: readonly string[]): void {
    const nextMounted = new Set(mountedKeys);
    let changed = false;

    for (const key of keysToAdd) {
      if (!collectionKeys.has(key)) continue;
      visibilitySequence += 1;
      lastVisible.set(key, visibilitySequence);
      if (!nextMounted.has(key)) {
        nextMounted.add(key);
        changed = true;
      }
    }

    const preserved = protectedKeys();
    while (nextMounted.size > MAX_MOUNTED_THUMBNAILS) {
      let eviction: string | null = null;
      let oldest = Number.POSITIVE_INFINITY;
      for (const key of nextMounted) {
        if (preserved.has(key)) continue;
        const sequence = lastVisible.get(key) ?? Number.NEGATIVE_INFINITY;
        if (sequence < oldest) {
          oldest = sequence;
          eviction = key;
        }
      }
      if (eviction === null) break;
      nextMounted.delete(eviction);
      removeThumbnail(eviction);
      changed = true;
    }

    if (changed) mountedKeys = nextMounted;
  }

  function ensurePriorityThumbnails(): void {
    updateMountedKeys(
      [currentKey, nextKey].filter((key): key is string => key !== null && collectionKeys.has(key))
    );
  }

  function clearGridState(): void {
    observer?.disconnect();
    observer = null;
    mountedKeys = new Set();
    lastVisible.clear();
    thumbnailCache.clear();
    visibilitySequence = 0;
  }

  function thumbnailHtml(item: SlidesPresenterCollectionItem): string {
    const cached = thumbnailCache.get(item.key);
    if (cached && cached.content === item.content && cached.theme === collection.theme) {
      return cached.html;
    }
    const rendered = renderStaticSlideThumbnailHtml(item.content, { theme: collection.theme });
    thumbnailCache.set(item.key, {
      content: item.content,
      theme: collection.theme,
      html: rendered.html,
    });
    return rendered.html;
  }

  function select(item: SlidesPresenterCollectionItem): void {
    if (disabled) return;
    onSelect({
      horizontal: item.position.horizontal,
      vertical: item.position.vertical,
    });
  }

  function accessibleLabel(item: SlidesPresenterCollectionItem): string {
    const statuses = [isCurrent(item) ? 'Current' : '', isNext(item) ? 'Next' : ''].filter(Boolean);
    return `Slide ${item.ordinal}: ${item.title}${statuses.length > 0 ? `, ${statuses.join(', ')}` : ''}`;
  }

  function trackCard(node: HTMLElement, key: string) {
    cardNodes.set(key, node);
    observer?.observe(node);

    return {
      update(nextKeyValue: string) {
        if (nextKeyValue === key) return;
        observer?.unobserve(node);
        if (cardNodes.get(key) === node) cardNodes.delete(key);
        key = nextKeyValue;
        cardNodes.set(key, node);
        observer?.observe(node);
      },
      destroy() {
        observer?.unobserve(node);
        if (cardNodes.get(key) === node) cardNodes.delete(key);
      },
    };
  }

  $effect(() => {
    if (view !== 'grid' || collection.items.length === 0) return;
    ensurePriorityThumbnails();
  });

  $effect(() => {
    const active = view === 'grid' && collection.items.length > 0 && scroller !== null;
    if (!active) {
      clearGridState();
      return;
    }

    if (typeof IntersectionObserver === 'undefined') {
      return () => clearGridState();
    }

    const activeObserver = new IntersectionObserver(
      (entries) => {
        if (observer !== activeObserver || view !== 'grid') return;
        const visibleKeys: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const key = (entry.target as HTMLElement).dataset.slideKey;
          if (key) visibleKeys.push(key);
        }
        if (visibleKeys.length > 0) updateMountedKeys(visibleKeys);
      },
      {
        root: scroller,
        rootMargin: '100% 0px 100% 0px',
        threshold: 0.01,
      }
    );
    observer = activeObserver;
    for (const node of cardNodes.values()) activeObserver.observe(node);

    return () => {
      activeObserver.disconnect();
      if (observer === activeObserver) observer = null;
      mountedKeys = new Set();
      lastVisible.clear();
      thumbnailCache.clear();
      visibilitySequence = 0;
    };
  });

  $effect(() => {
    const validKeys = collectionKeys;
    const staleMounted = [...mountedKeys].filter((key) => !validKeys.has(key));
    if (staleMounted.length === 0) return;

    const nextMounted = new Set(mountedKeys);
    for (const key of staleMounted) {
      nextMounted.delete(key);
      removeThumbnail(key);
    }
    mountedKeys = nextMounted;
  });

  $effect(() => {
    const confirmedKey = currentKey;
    if (confirmedKey === lastConfirmedKey) return;
    lastConfirmedKey = confirmedKey;
    if (confirmedKey === null || collection.items.length === 0 || scroller === null) return;

    const card = cardNodes.get(confirmedKey);
    if (!card) return;
    const viewport = scroller.getBoundingClientRect();
    const bounds = card.getBoundingClientRect();
    const outside =
      bounds.top < viewport.top ||
      bounds.bottom > viewport.bottom ||
      bounds.left < viewport.left ||
      bounds.right > viewport.right;
    if (outside) card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
</script>

<section class="min-w-0 rounded-xl border border-border bg-surface" aria-label="Slides">
  <header class="border-b border-border px-4 py-3">
    <div class="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <h2 class="text-base font-semibold text-fg">Slides</h2>
      <div
        class="inline-flex rounded-lg border border-border bg-inset p-0.5"
        role="group"
        aria-label="Slides collection view"
      >
        <button
          type="button"
          class="min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          class:bg-surface={view === 'grid'}
          class:text-fg={view === 'grid'}
          class:text-fg-muted={view !== 'grid'}
          aria-pressed={view === 'grid'}
          onclick={() => chooseView('grid')}>Slide grid</button
        >
        <button
          type="button"
          class="min-h-11 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          class:bg-surface={view === 'list'}
          class:text-fg={view === 'list'}
          class:text-fg-muted={view !== 'list'}
          aria-pressed={view === 'list'}
          onclick={() => chooseView('list')}>Slide list</button
        >
      </div>
    </div>

    {#if collection.total > 0}
      <p class="mt-2 text-sm font-medium text-fg" data-slide-progress>
        {#if currentItem}Slide {currentItem.ordinal} of {collection.total}{:else}No slide selected ({collection.total}
          total){/if}
      </p>
    {/if}
    <p class="mt-1 text-xs leading-5 text-fg-muted">
      Authored slide overview. Playback position is participant-confirmed.
    </p>
  </header>

  {#if collection.items.length === 0}
    <div
      class="m-4 rounded-lg border border-dashed border-border px-4 py-8 text-center"
      role="status"
    >
      <p class="text-sm font-semibold text-fg">Slide overview unavailable</p>
      <p class="mt-1 text-xs text-fg-muted">This scene has no authored slides.</p>
    </div>
  {:else}
    <div
      bind:this={scroller}
      class="min-w-0 overflow-x-hidden overflow-y-auto p-4 {view === 'list'
        ? 'max-h-72'
        : 'max-h-[min(70vh,48rem)]'}"
      data-slides-scroller
      data-slide-key-target
    >
      {#if view === 'grid'}
        <div class="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3" data-view="grid">
          {#each collection.items as item (item.key)}
            <article
              use:trackCard={item.key}
              class="relative min-w-0 overflow-hidden rounded-lg border bg-surface transition"
              class:border-accent={isCurrent(item)}
              class:ring-2={isCurrent(item)}
              class:ring-accent={isCurrent(item)}
              class:ring-offset-2={isCurrent(item)}
              class:ring-offset-surface={isCurrent(item)}
              class:border-border={isNext(item) && !isCurrent(item)}
              class:bg-inset={isNext(item) && !isCurrent(item)}
              class:border-border-strong={!isCurrent(item) && !isNext(item)}
              class:opacity-55={disabled}
              data-slide-key={item.key}
            >
              <button
                type="button"
                class="absolute inset-0 z-10 rounded-lg bg-transparent text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed"
                data-slide-select={item.key}
                data-current={isCurrent(item) ? 'true' : undefined}
                data-next={isNext(item) ? 'true' : undefined}
                aria-label={accessibleLabel(item)}
                aria-current={isCurrent(item) ? 'step' : undefined}
                {disabled}
                onclick={() => select(item)}
              >
                <span class="sr-only">{accessibleLabel(item)}</span>
              </button>
              <div aria-hidden="true">
                <span class="relative block aspect-video min-w-0 overflow-hidden bg-inset">
                  {#if mountedKeys.has(item.key)}
                    <iframe
                      class="pointer-events-none block h-full w-full border-0"
                      data-slide-thumbnail={item.key}
                      srcdoc={thumbnailHtml(item)}
                      sandbox=""
                      referrerpolicy="no-referrer"
                      aria-hidden="true"
                      title={`Thumbnail preview for slide ${item.ordinal}`}
                      tabindex="-1"
                      loading="lazy"
                    ></iframe>
                  {:else}
                    <span
                      class="grid h-full place-items-center px-3 text-center text-xs text-fg-faint"
                      >Slide {item.ordinal}</span
                    >
                  {/if}
                </span>
                <span class="block min-w-0 px-3 py-3">
                  <span class="flex min-w-0 items-start justify-between gap-2">
                    <span class="min-w-0 text-sm font-semibold leading-5 text-fg">{item.title}</span
                    >
                    <span class="flex flex-none flex-wrap justify-end gap-1">
                      {#if isCurrent(item)}
                        <span
                          class="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-fg"
                          >Current</span
                        >
                      {/if}
                      {#if isNext(item)}
                        <span
                          class="rounded-full border border-border bg-inset px-2 py-0.5 text-[10px] font-semibold text-fg-muted"
                          >Next</span
                        >
                      {/if}
                    </span>
                  </span>
                  <span class="mt-1 block text-xs text-fg-muted">Slide {item.ordinal}</span>
                </span>
              </div>
            </article>
          {/each}
        </div>
      {:else}
        <ol class="min-w-0 divide-y divide-border" data-view="list">
          {#each collection.items as item (item.key)}
            <li
              use:trackCard={item.key}
              class="relative min-w-0 border-l-4 transition"
              class:border-accent={isCurrent(item)}
              class:bg-surface-2={isCurrent(item)}
              class:ring-2={isCurrent(item)}
              class:ring-inset={isCurrent(item)}
              class:ring-accent={isCurrent(item)}
              class:border-border={isNext(item) && !isCurrent(item)}
              class:bg-inset={isNext(item) && !isCurrent(item)}
              class:border-transparent={!isCurrent(item) && !isNext(item)}
              class:opacity-55={disabled}
              data-slide-key={item.key}
            >
              <button
                type="button"
                class="absolute inset-0 z-10 bg-transparent text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:cursor-not-allowed"
                data-slide-select={item.key}
                data-current={isCurrent(item) ? 'true' : undefined}
                data-next={isNext(item) ? 'true' : undefined}
                aria-label={accessibleLabel(item)}
                aria-current={isCurrent(item) ? 'step' : undefined}
                {disabled}
                onclick={() => select(item)}
              >
                <span class="sr-only">{accessibleLabel(item)}</span>
              </button>
              <div class="flex min-w-0 w-full items-start gap-3 px-3 py-3" aria-hidden="true">
                <span class="w-8 flex-none pt-0.5 text-xs font-semibold tabular-nums text-fg-muted"
                  >{item.ordinal}</span
                >
                <span class="min-w-0 flex-1 text-sm font-medium leading-5 text-fg"
                  >{item.title}</span
                >
                <span class="flex flex-none flex-wrap justify-end gap-1">
                  {#if isCurrent(item)}
                    <span
                      class="rounded-full bg-accent px-2 py-0.5 text-[10px] font-bold text-accent-fg"
                      >Current</span
                    >
                  {/if}
                  {#if isNext(item)}
                    <span
                      class="rounded-full border border-border bg-surface px-2 py-0.5 text-[10px] font-semibold text-fg-muted"
                      >Next</span
                    >
                  {/if}
                </span>
              </div>
            </li>
          {/each}
        </ol>
      {/if}
    </div>
  {/if}
</section>
