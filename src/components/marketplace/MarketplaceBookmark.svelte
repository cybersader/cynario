<script lang="ts">
  import { getScenario } from '@/lib/storage';
  import { ICON } from './icons';
  import {
    MARKETPLACE_ADD_COMPLETE_EVENT,
    performMarketplaceAction,
    type MarketplaceActionResult,
    type MarketplaceAddCompleteDetail,
  } from './actions.client';

  let {
    sourceId,
    entryId,
    savedCopyId,
    actionTitle,
    onstale,
    oncomplete,
    alignTooltipStart = false,
  }: {
    sourceId: string;
    entryId: string;
    savedCopyId: string | null;
    actionTitle: string;
    onstale: () => void;
    oncomplete: (result: MarketplaceActionResult) => void;
    alignTooltipStart?: boolean;
  } = $props();

  let pending = $state(false);
  let tooltipDismissed = $state(false);
  const tooltip = $derived(savedCopyId ? 'In My scenarios' : 'Add to My scenarios');
  const label = $derived(
    savedCopyId ? `Open ${actionTitle} in My scenarios` : `Add ${actionTitle} to My scenarios`
  );

  async function activate(event: MouseEvent): Promise<void> {
    if (pending || event.detail > 1) return;
    if (savedCopyId) {
      if (!getScenario(savedCopyId)) {
        onstale();
        return;
      }
      window.location.assign(`/scenario?id=${encodeURIComponent(savedCopyId)}`);
      return;
    }

    const coordinate = { sourceId, entryId };
    pending = true;
    try {
      const result = await performMarketplaceAction('add', coordinate.entryId, coordinate.sourceId);
      if (!result) return;
      oncomplete(result);
      document.dispatchEvent(
        new CustomEvent<MarketplaceAddCompleteDetail>(MARKETPLACE_ADD_COMPLETE_EVENT, {
          detail: { ...coordinate, result },
        })
      );
    } finally {
      // Keep the same focusable button in the DOM while the save completes.
      pending = false;
    }
  }
</script>

<div class="bookmark-wrap" data-dismissed={tooltipDismissed}>
  <button
    type="button"
    data-mp-add={entryId}
    data-mp-source={sourceId}
    aria-label={label}
    aria-disabled={pending || undefined}
    onfocus={() => (tooltipDismissed = false)}
    onpointerenter={() => (tooltipDismissed = false)}
    onkeydown={(event) => {
      if (event.key === 'Escape') tooltipDismissed = true;
    }}
    onclick={activate}
    class="grid size-11 place-items-center rounded-lg border border-border-strong bg-surface text-fg-muted hover:border-accent/50 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-disabled:cursor-wait aria-disabled:opacity-65"
    class:saved={!!savedCopyId}
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-[18px]"
      aria-hidden="true">{@html savedCopyId ? ICON.bookmarkCheck : ICON.bookmark}</svg
    >
  </button>
  <span aria-hidden="true" class="bookmark-tooltip" class:align-start={alignTooltipStart}
    >{tooltip}</span
  >
</div>

<style>
  .bookmark-wrap {
    position: relative;
    flex: none;
  }
  .saved {
    color: rgb(var(--accent-strong));
    background: rgb(var(--accent) / 0.12);
    border-color: rgb(var(--accent) / 0.32);
    --bookmark-check: rgb(var(--surface));
  }
  .bookmark-tooltip {
    visibility: hidden;
    position: absolute;
    inset-block-end: 100%;
    inset-inline-end: 0;
    z-index: 1;
    width: max-content;
    padding: 0.3rem 0.55rem;
    border-radius: 0.375rem;
    background: #172133;
    color: #fff;
    box-shadow: 0 2px 6px #0f172a40;
    font-size: 0.75rem;
  }
  .align-start {
    inset-inline: 0 auto;
  }
  .bookmark-wrap[data-dismissed='false']:is(:hover, :focus-within) .bookmark-tooltip {
    visibility: visible;
  }
</style>
