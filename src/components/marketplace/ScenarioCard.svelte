<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { CardData } from './cardData';
  import type { SourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
  import { sourceLifecyclePresentation } from '@/lib/sourceLifecyclePresentation';
  import { hasMalformedFingerprint, MALFORMED_FINGERPRINT } from '@/lib/marketplace';
  import { ICON, TIER_ICON } from './icons';
  import {
    cardTrustLine,
    type CheckedMarketplaceSignature,
    uncheckedDownload,
    NO_FINGERPRINT_EXPLANATION,
  } from '@/lib/marketplaceProvenance';
  import type { EffectiveSceneMode } from '@/lib/sceneModeSummary';
  import {
    CURATED_TAGS,
    tagLabel,
    getActiveEquivalentSourceIds,
    getOpenedMarketplaceEntryContext,
  } from '@/lib/marketplace';
  import {
    selectPlainSavedScenario,
    type PlainSavedScenarioSelection,
  } from '@/lib/savedScenarioSelection';
  import type { PublisherSourceIdentity } from '@/lib/sourceIdentity';
  import { getScenarios } from '@/lib/storage';
  import {
    MARKETPLACE_SAVED_COPY_COMPLETE_EVENT,
    MARKETPLACE_ADD_COMPLETE_EVENT,
    type MarketplaceAddCompleteDetail,
    type MarketplaceActionResult,
    type MarketplaceSavedCopyCompleteDetail,
  } from './actions.client';
  import type { MarketplaceShelfCovers } from '@/lib/marketplaceCover';
  import MarketplaceScenarioCover from './MarketplaceScenarioCover.svelte';
  import MarketplaceCoverBadges from './MarketplaceCoverBadges.svelte';
  import MarketplaceBookmark from './MarketplaceBookmark.svelte';
  import { watchMarketplaceSavedCopies } from './savedCopies.client';
  import MarketplaceAddConfirmation from './MarketplaceAddConfirmation.svelte';
  import { getCoverBadges } from '@/lib/marketplace/coverBadges';
  import { categoriesForEntry } from './browseModel';

  let {
    data,
    featured = false,
    onTagSearch,
    observation,
    shelfCovers,
    cacheOnly = false,
    qualifiedSourceName,
    qualifiedTitle,
  }: {
    data: CardData;
    featured?: boolean;
    qualifiedSourceName?: string;
    qualifiedTitle?: string;
    shelfCovers?: MarketplaceShelfCovers;
    cacheOnly?: boolean;
    observation?: SourceLifecycleObservation;
    onTagSearch?: (tag: string) => void;
  } = $props();

  const entry = $derived(data.entry);
  const shownTitle = $derived(qualifiedTitle ?? entry.title);
  const modes = $derived(data.abstractPreview.modes);
  const source = $derived(data.source);
  const detailHref = $derived(
    `/scenario?source=${encodeURIComponent(entry.source)}&id=${encodeURIComponent(entry.id)}`
  );
  let savedSelection = $state<PlainSavedScenarioSelection | null>(null);
  let openedGeneration = $state<number | null>(null);
  let currentPublisherIdentity = $state<PublisherSourceIdentity | undefined>(undefined);
  let savedCopyStatus = $state('');
  let addedScenarioId = $state<string | null>(null);
  let checkedSignature = $state<CheckedMarketplaceSignature>();
  const badgeDate = new Date();
  let primaryAction = $state<HTMLButtonElement | null>(null);
  const savedCopyId = $derived(savedSelection?.scenario.id ?? null);
  const revisionDifference = $derived(savedSelection?.revisionComparison === 'different');
  const tier = $derived(source?.builtin ? null : `${data.trustLabel} source`);
  const shownSource = $derived(qualifiedSourceName ?? data.sourceName);
  const actionTitle = $derived(
    tier
      ? `${shownTitle}, ${tier}, ${shownSource}`
      : qualifiedSourceName
        ? `${shownTitle}: ${qualifiedSourceName}`
        : shownTitle
  );
  const coverBadges = $derived(
    getCoverBadges(
      data,
      {
        savedCopy: !!savedCopyId,
        differentRevision: revisionDifference,
        checkedSignature,
      },
      badgeDate
    )
  );
  const sourceContentAvailable = $derived(data.runnable);
  const primaryAvailable = $derived(sourceContentAvailable || !!savedCopyId);

  const MODE_LABEL: Record<EffectiveSceneMode, string> = {
    decision: 'Decision',
    slides: 'Slides',
    quiz: 'Quiz',
    video: 'Video',
    image: 'Image',
    custom: 'Custom',
  };
  function refreshSavedSelection(): void {
    savedSelection = selectPlainSavedScenario({
      scenarios: getScenarios(),
      sourceId: entry.source,
      entryId: entry.id,
      equivalentSourceIds: getActiveEquivalentSourceIds(entry.source),
      currentPublisherIdentity,
    });
    if (!savedSelection) {
      addedScenarioId = null;
      savedCopyStatus = '';
    }
  }

  function showAddConfirmation(result: MarketplaceActionResult): void {
    if (!result.reusedSavedCopy) addedScenarioId = result.scenario.id;
  }

  onMount(() => {
    const openedContext = getOpenedMarketplaceEntryContext(entry.id, entry.source);
    openedGeneration = openedContext?.generation ?? null;
    currentPublisherIdentity = openedContext?.publisherIdentity;
    refreshSavedSelection();

    const onSavedCopyComplete = (event: Event): void => {
      const detail = (event as CustomEvent<MarketplaceSavedCopyCompleteDetail>).detail;
      if (
        detail.sourceId !== entry.source ||
        detail.entryId !== entry.id ||
        detail.openedGeneration !== openedGeneration
      ) {
        return;
      }
      refreshSavedSelection();
      if (detail.checkedSignature) checkedSignature = detail.checkedSignature;
      savedCopyStatus = 'Saved another copy. Play is ready.';
      void tick().then(() => primaryAction?.focus());
    };
    const onAddComplete = (event: Event): void => {
      const { sourceId, entryId, result } = (event as CustomEvent<MarketplaceAddCompleteDetail>)
        .detail;
      if (sourceId !== entry.source || entryId !== entry.id) return;
      refreshSavedSelection();
      if (result.checkedSignature) checkedSignature = result.checkedSignature;
    };
    document.addEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, onSavedCopyComplete);
    document.addEventListener(MARKETPLACE_ADD_COMPLETE_EVENT, onAddComplete);
    const stopWatchingSavedCopies = watchMarketplaceSavedCopies(refreshSavedSelection);
    return () => {
      stopWatchingSavedCopies();
      document.removeEventListener(MARKETPLACE_SAVED_COPY_COMPLETE_EVENT, onSavedCopyComplete);
      document.removeEventListener(MARKETPLACE_ADD_COMPLETE_EVENT, onAddComplete);
    };
  });

  const categories = $derived(categoriesForEntry(entry, CURATED_TAGS));
  // Sanitized `publisherTags` is the canonical free tier; legacy entries fall
  // back to whatever non-curated strings ride in `tags`.
  const freeTags = $derived.by(() => {
    const declared = Array.isArray(entry.publisherTags)
      ? entry.publisherTags.filter((tag): tag is string => typeof tag === 'string')
      : [];
    const pool = declared.length > 0 ? declared : Array.isArray(entry.tags) ? entry.tags : [];
    return pool.filter(
      (tag) => typeof tag === 'string' && (declared.length > 0 || !CURATED_TAGS.includes(tag))
    );
  });
  const initialTagCount = 4;
  let showAllTags = $state(false);
  const panelId = $props.id();
  let expanded = $state(false);
  const premise = $derived(
    entry.premise ?? entry.description?.trim().match(/^.*?[.!?](?=\s|$)/s)?.[0] ?? entry.description
  );
  const difficulty = $derived(
    entry.difficulty && ['beginner', 'intermediate', 'advanced'].includes(entry.difficulty)
      ? tagLabel(entry.difficulty)
      : null
  );
  const format = $derived(
    freeTags.includes('facilitator-led') &&
      (freeTags.includes('tabletop') || categories.includes('tabletop'))
      ? 'Facilitator-led tabletop'
      : categories[0]
        ? tagLabel(categories[0])
        : null
  );
  const facts = $derived.by(() => {
    const items: { text: string; icon?: keyof typeof ICON; tier?: boolean }[] = [];
    const lead = data.minsLabel ?? format;
    if (lead) items.push({ text: lead, icon: data.minsLabel ? 'clock' : 'list' });
    if (tier) items.push({ text: tier, icon: TIER_ICON[data.trust], tier: true });
    if (tier || qualifiedSourceName) items.push({ text: shownSource });
    if (difficulty) items.push({ text: difficulty, icon: items.length ? undefined : 'list' });
    return items;
  });
  const lifecycle = $derived(
    observation && observation.state !== 'active' ? sourceLifecyclePresentation(observation) : null
  );

  const listingDate = $derived.by(() => {
    const candidates: { label: string; value: unknown }[] = [
      { label: 'Updated', value: entry.updated },
      { label: 'Published', value: entry.published },
    ];
    for (const candidate of candidates) {
      if (
        typeof candidate.value !== 'string' ||
        candidate.value.length > 64 ||
        !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(candidate.value)
      )
        continue;
      const parsed = Date.parse(candidate.value);
      if (!Number.isFinite(parsed)) continue;
      const date = new Date(parsed);
      const month = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ][date.getUTCMonth()];
      return {
        label: candidate.label,
        text: `${date.getUTCDate()} ${month} ${date.getUTCFullYear()}`,
      };
    }
    return null;
  });
</script>

{#snippet icon(name: keyof typeof ICON, classes = '')}
  <svg
    viewBox="0 0 24 24"
    fill={name === 'play' ? 'currentColor' : 'none'}
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class={`size-4 shrink-0 ${classes}`}>{@html ICON[name]}</svg
  >
{/snippet}

{#snippet label(name: keyof typeof ICON, text: string)}
  <dt class="flex items-baseline gap-2 text-fg-muted">
    {@render icon(name, 'size-3.5 self-start mt-0.5 opacity-75')}{text}
  </dt>
{/snippet}

{#snippet tagLink(tag: string)}
  <a
    href={`/marketplace?q=${encodeURIComponent(tag)}`}
    onclick={(event) => {
      if (!onTagSearch || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onTagSearch(tag);
    }}
    class="control quiet min-w-11 max-w-full"><span>#{tag}</span></a
  >
{/snippet}

<article class="relative isolate min-w-0 rounded-xl border border-border/70 bg-surface text-fg">
  <a
    href={detailHref}
    class="card-link absolute inset-0 rounded-xl"
    aria-label={`Open ${actionTitle}`}
  ></a>
  <div class="pointer-events-none relative">
    <MarketplaceScenarioCover
      {entry}
      {source}
      {shelfCovers}
      {cacheOnly}
      class="pointer-events-none h-[124px] rounded-t-xl"
    />
    {#if featured}
      <span
        title="Featured"
        class="pointer-events-none absolute left-3 top-3 grid size-6 place-items-center rounded-full bg-black/70 text-white"
        ><svg
          viewBox="0 0 24 24"
          aria-label="Featured"
          role="img"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          class="size-3.5"
          ><path d="m12 3 2.5 6.3L21 12l-6.5 2.7L12 21l-2.5-6.3L3 12l6.5-2.7Z" /></svg
        ></span
      >
    {/if}
    <MarketplaceCoverBadges badges={coverBadges} />
  </div>
  <div class="card-copy pointer-events-none px-4 pb-3 pt-3.5 [overflow-wrap:anywhere]">
    <h3 class="text-base font-semibold leading-snug">{shownTitle}</h3>
    {#if premise}<p class="mt-1 line-clamp-3 text-[0.78125rem] leading-relaxed text-fg-muted">
        {premise}
      </p>{/if}
    {#if facts.length}
      <p data-card-facts class="mt-3 text-xs leading-relaxed text-fg-muted">
        {#each facts as item, i}{i ? ', ' : ''}<span
            data-trust-tier={item.tier ? data.trust : undefined}
            class={item.tier ? 'inline-flex max-w-full items-baseline text-fg/[0.85]' : undefined}
            >{#if item.icon}{@render icon(item.icon, 'fact-icon')}{/if}<span>{item.text}</span
            ></span
          >{/each}
      </p>
    {/if}
    {#if hasMalformedFingerprint(entry)}<p
        role="note"
        aria-label="Malformed fingerprint"
        class="notice"
      >
        {@render icon('shieldAlert')}<span>Malformed fingerprint. File cannot be checked.</span>
      </p>{:else if uncheckedDownload(entry, source)}<p
        role="note"
        aria-label="No integrity check"
        class="notice"
      >
        {@render icon('shieldAlert')}<span>No integrity check</span>
      </p>{/if}
    {#if lifecycle}<p class="notice">
        {@render icon('shieldAlert')}<span>Source: {lifecycle.label}</span>
      </p>{/if}
    {#if revisionDifference}<p data-saved-revision-notice class="notice">
        {@render icon('fork')}<span>Your saved copy came from a different source revision.</span>
      </p>{/if}
    {#if !sourceContentAvailable && savedCopyId}<p class="notice">
        {@render icon('eye')}Source listing is preview only.
      </p>{/if}
    {#if savedCopyStatus}
      <div data-mp-save-complete class="mt-3 text-xs text-fg-muted">
        <p role="status">{savedCopyStatus}</p>
        <a href="/scenarios" class="control quiet">View in My scenarios</a>
      </div>
    {/if}
    <div class="relative mt-2 flex flex-wrap items-center justify-between gap-x-2">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onclick={() => {
          expanded = !expanded;
          if (!expanded) showAllTags = false;
        }}
        class="control -ml-1 gap-1 rounded-md px-1 text-xs font-medium text-fg-muted hover:text-fg"
      >
        Details {@render icon(
          'chevronRight',
          `size-3.5 opacity-70 motion-safe:transition-transform ${expanded ? 'rotate-90' : ''}`
        )}
      </button>
      {#if primaryAvailable}
        <div class="pointer-events-auto relative z-[2] flex items-center gap-1.5">
          {#if sourceContentAvailable}
            <MarketplaceBookmark
              sourceId={entry.source}
              entryId={entry.id}
              {savedCopyId}
              {actionTitle}
              onstale={refreshSavedSelection}
              oncomplete={showAddConfirmation}
            />
          {/if}
          <button
            type="button"
            bind:this={primaryAction}
            data-mp-play={entry.id}
            data-mp-source={entry.source}
            aria-label={`Play: ${actionTitle}`}
            class="control min-h-11 gap-1.5 rounded-lg bg-accent-action px-3.5 text-xs font-semibold text-accent-action-fg hover:ring-1 hover:ring-accent-mark"
            >{@render icon('play', 'size-3.5')}Play</button
          >
        </div>
      {:else}
        <span class="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted"
          >{@render icon('eye')}Preview only</span
        >
      {/if}
      {#if sourceContentAvailable}
        <div
          class="absolute bottom-full right-0 z-[4] mb-1 max-w-full has-[a]:rounded-lg has-[a]:border has-[a]:border-border has-[a]:bg-surface has-[a]:px-2 has-[a]:shadow-md"
        >
          <MarketplaceAddConfirmation scenarioId={addedScenarioId} />
        </div>
      {/if}
    </div>
    <div id={panelId} hidden={!expanded}>
      {#if expanded}
        <div
          class="facts-panel pointer-events-auto relative mt-2 rounded-lg bg-inset/70 px-3 py-3 text-xs leading-relaxed"
        >
          <dl
            class="facts grid grid-cols-[max-content_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2.5"
          >
            {#if data.minsLabel}{@render label('clock', 'Duration')}
              <dd>{data.minsLabel} estimated</dd>{/if}
            {@render label('diamond', 'Difficulty')}
            <dd>{difficulty ? `${difficulty}, publisher rating` : 'Not declared'}</dd>
            {#if categories.length}{@render label('list', 'Categories')}
              <dd>{categories.map(tagLabel).join(', ')}</dd>{/if}
            {#if modes.length}{@render label('graph', 'Modes')}
              <dd data-mode-presence>
                {#each modes as mode, i}{i ? ', ' : ''}<span>{MODE_LABEL[mode]}</span>{/each}
              </dd>{/if}
            {@render label('users', 'Author')}
            <dd>{entry.author ?? 'Unknown publisher'}</dd>
            {@render label('shieldCheck', 'Source')}
            <dd>{shownSource}</dd>
            {@render label('shield', 'Trust')}
            <dd>
              {source ? cardTrustLine(source) : 'Source settings unavailable.'}
              {#if hasMalformedFingerprint(entry)}{MALFORMED_FINGERPRINT}{:else if uncheckedDownload(entry, source)}{NO_FINGERPRINT_EXPLANATION}{/if}
              <a class="text-fg underline underline-offset-2" href="/marketplace/sources">Sources</a
              >
            </dd>
            {@render label('clock', listingDate?.label ?? 'Updated')}
            <dd>{listingDate?.text ?? 'Not declared'}</dd>
            {@render label('fork', 'Source revision')}
            <dd>
              <bdi class="whitespace-pre-wrap"
                >{currentPublisherIdentity?.revision ?? 'Not declared'}</bdi
              >
            </dd>
            {#if revisionDifference && savedSelection?.savedPublisherIdentity}
              {@render label('file', 'Saved revision')}
              <dd>
                <bdi class="whitespace-pre-wrap"
                  >{savedSelection.savedPublisherIdentity.revision}</bdi
                >
              </dd>
            {/if}
          </dl>
          <div class="mt-4" data-cover-badge-details>
            <p class="font-semibold text-fg">Cover badges</p>
            <ul class="mt-1.5 space-y-1.5">
              {#each coverBadges as badge (badge.id)}
                <li class="flex items-start gap-2" data-badge-detail={badge.id}>
                  {@render icon(badge.icon, 'size-3.5 mt-0.5 text-accent-mark')}
                  <span class="text-fg-muted"
                    ><strong class="text-fg">{badge.name}</strong>: {badge.explanation}</span
                  >
                </li>
              {/each}
            </ul>
          </div>
          {#if freeTags.length}
            <div class="mt-4 text-fg-muted">
              <p class="flex items-center gap-2">
                {@render icon('search', 'size-3.5 opacity-75')}Tags
              </p>
              <div class="flex flex-wrap gap-x-3">
                {#each freeTags.slice(0, initialTagCount) as tag}{@render tagLink(tag)}{/each}
                {#if freeTags.length > initialTagCount}
                  <button
                    type="button"
                    class="control quiet gap-1"
                    aria-expanded={showAllTags}
                    onclick={() => (showAllTags = !showAllTags)}
                  >
                    {showAllTags
                      ? 'Show fewer tags'
                      : `Show ${freeTags.length - initialTagCount} more tags`}
                    {@render icon(
                      'chevronDown',
                      `size-3.5 opacity-70 motion-safe:transition-transform ${showAllTags ? 'rotate-180' : ''}`
                    )}
                  </button>
                  {#if showAllTags}
                    {#each freeTags.slice(initialTagCount) as tag}{@render tagLink(tag)}{/each}
                  {/if}
                {/if}
              </div>
            </div>
          {/if}
        </div>
        <div class="mt-1 flex flex-wrap gap-x-4">
          {#if revisionDifference}
            <button
              type="button"
              data-mp-save-current-revision={entry.id}
              data-mp-source={entry.source}
              data-mp-opened-generation={openedGeneration ?? undefined}
              disabled={!sourceContentAvailable || openedGeneration === null}
              class="control quiet min-h-11 gap-1.5 disabled:opacity-50"
              >{@render icon('plus')}Save this revision as another copy</button
            >
          {/if}
          {#if sourceContentAvailable}
            <a class="control quiet gap-1.5" href={`${detailHref}#scenario-structure`}
              >{@render icon('eye')}Structure (spoilers)</a
            >
            <button
              type="button"
              data-mp-fork={entry.id}
              data-mp-source={entry.source}
              aria-label={`Make an editable copy: ${actionTitle}`}
              class="control quiet min-h-11 gap-1.5">{@render icon('fork')}Fork fresh copy</button
            >
          {/if}
        </div>
      {/if}
    </div>
  </div>
</article>

<style>
  svg:global(.fact-icon) {
    display: inline-block;
    width: 0.875rem;
    height: 0.875rem;
    margin-inline-end: 0.25em;
    vertical-align: -0.15em;
  }
  article {
    container-type: inline-size;
  }
  article:hover,
  article:focus-within {
    z-index: 1;
  }
  @container (max-width: 17.25rem) {
    .card-copy {
      padding-inline: min(1rem, 16px);
    }
    .facts-panel {
      padding-inline: min(0.75rem, 12px);
    }
    .facts {
      grid-template-columns: minmax(0, 1fr);
      row-gap: 0.15rem;
    }
    .facts dt:not(:first-child) {
      margin-top: 0.55rem;
    }
    .facts dd {
      padding-inline-start: min(1.375em, 20px);
    }
  }

  .control {
    position: relative;
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    min-height: 44px;
  }
  .quiet {
    color: rgb(var(--fg-muted));
    font-size: 0.75rem;
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, currentColor 45%, transparent);
    text-underline-offset: 3px;
  }
  .quiet:hover {
    color: rgb(var(--fg));
  }
  .control:focus-visible,
  .card-link:focus-visible {
    outline: 2px solid rgb(var(--accent-mark));
    outline-offset: 2px;
  }
  .card-link:focus-visible {
    outline-offset: -3px;
    z-index: 1;
  }
  .control {
    z-index: 2;
  }
  .notice {
    display: flex;
    align-items: baseline;
    gap: 0.45rem;
    margin-top: 0.75rem;
    font-size: 0.75rem;
    line-height: 1.5;
  }
</style>
