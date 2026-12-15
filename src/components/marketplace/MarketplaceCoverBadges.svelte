<script lang="ts">
  import { coverBadgeDisplay, type MarketplaceCoverBadge } from '@/lib/marketplace/coverBadges';
  import { ICON } from './icons';

  let { badges }: { badges: MarketplaceCoverBadge[] } = $props();
  const display = $derived(coverBadgeDisplay(badges));
  const extrasId = $props.id();
  let root = $state<HTMLDivElement>();
  let extraRow = $state<HTMLDivElement>();
  let moreButton = $state<HTMLButtonElement>();
  let expanded = $state(false);
  let hovered = $state<MarketplaceCoverBadge['id'] | null>(null);
  let focused = $state<MarketplaceCoverBadge['id'] | null>(null);
  let disclosed = $state<MarketplaceCoverBadge['id'] | null>(null);
  const active = $derived(disclosed ?? hovered ?? focused);

  function dismiss() {
    // Reset the transient sources too. Only a fresh enter/focus may restore the label.
    hovered = focused = disclosed = null;
  }

  function onEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || (!active && !expanded)) return;
    if (active) {
      dismiss();
    } else {
      if (extraRow?.contains(document.activeElement)) moreButton?.focus();
      expanded = false;
    }
    if (root?.contains(document.activeElement)) event.stopPropagation();
  }
</script>

<svelte:window
  onkeydown={onEscape}
  onpointerdown={(event) => {
    if (event.target instanceof Node && !root?.contains(event.target)) {
      dismiss();
      expanded = false;
    }
  }}
/>

{#snippet disc(badge: MarketplaceCoverBadge, index: number)}
  {@const isDisclosed = disclosed === badge.id}
  {@const descriptionId = `${extrasId}-${badge.id}`}
  <button
    type="button"
    class="badge-target"
    data-cover-badge={badge.id}
    aria-label={badge.name}
    aria-expanded={isDisclosed}
    aria-describedby={isDisclosed ? descriptionId : undefined}
    onfocus={() => {
      hovered = null;
      focused = badge.id;
    }}
    onblur={() => {
      if (hovered === badge.id) hovered = null;
      if (focused === badge.id) focused = null;
      if (isDisclosed) disclosed = null;
    }}
    onpointerenter={(event) => {
      if (event.pointerType !== 'touch') hovered = badge.id;
    }}
    onpointerleave={() => {
      if (hovered === badge.id) hovered = null;
    }}
    onclick={(event) => {
      // Some touch browsers activate buttons without focusing them. Keep blur dismissal consistent.
      event.currentTarget.focus({ preventScroll: true });
      if (isDisclosed) dismiss();
      else disclosed = badge.id;
    }}
  >
    <span class="disc" class:accent={badge.accent} aria-hidden="true">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="size-3.5">{@html ICON[badge.icon]}</svg
      >
    </span>
    {#if active === badge.id}
      <span class="badge-label" class:explained={isDisclosed} style:--badge-index={index}>
        <span aria-hidden="true">{badge.name}{isDisclosed ? ':' : ''}</span>
        {#if isDisclosed}<span id={descriptionId} class="explanation">{badge.explanation}</span
          >{/if}
      </span>
      <span class="badge-pointer" aria-hidden="true"></span>
    {/if}
  </button>
{/snippet}

{#if badges.length}
  <div class="badge-cover" bind:this={root}>
    <div class="badges" data-cover-badge-row>
      <div class="badge-row">
        {#each display.visible as badge, index (badge.id)}
          {@render disc(badge, index)}
        {/each}
        {#if display.hiddenCount}
          <button
            bind:this={moreButton}
            class="badge-target"
            type="button"
            data-cover-badge-overflow
            aria-label={expanded
              ? 'Hide additional badges'
              : `Show ${display.hiddenCount} more badges`}
            aria-controls={extrasId}
            aria-expanded={expanded}
            onfocus={dismiss}
            onclick={() => {
              dismiss();
              expanded = !expanded;
            }}
          >
            <span class="disc overflow-count" aria-hidden="true"
              >{expanded ? '−' : `+${display.hiddenCount}`}</span
            >
          </button>
        {/if}
      </div>
      {#if display.hiddenCount}
        <div id={extrasId} class="badge-extras" hidden={!expanded} bind:this={extraRow}>
          {#if expanded}
            {#each badges.slice(display.visible.length) as badge, index (badge.id)}
              {@render disc(badge, index)}
            {/each}
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .badge-cover {
    --badge-step: 2rem;
    --disc-size: 27px;
    --row-inset: 0.5rem;
    container-type: inline-size;
    position: absolute;
    z-index: 3;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
    pointer-events: none;
  }
  .badges {
    position: absolute;
    inset-inline: var(--row-inset);
    inset-block-end: 0.2rem;
  }
  @media (max-width: 639px) {
    .badge-cover {
      --badge-step: 2.75rem;
    }
    /* Keep the full touch target, but leave space above the overflow discs for wrapped text. */
    .badge-extras .disc {
      align-self: end;
    }
    .badge-extras .badge-label,
    .badge-extras .badge-pointer {
      bottom: calc(var(--disc-size) + 2px);
    }
  }
  .badge-row {
    display: flex;
  }
  .badge-extras:not([hidden]) {
    position: absolute;
    inset: auto 0 100% 0;
    display: flex;
  }
  .badge-target {
    position: relative;
    display: grid;
    flex: none;
    width: var(--badge-step);
    height: var(--badge-step);
    place-items: center;
    border-radius: 100%;
    pointer-events: auto;
  }
  .badge-target:focus-visible {
    outline: 2px solid white;
    outline-offset: -1px;
    box-shadow: 0 0 0 1px #172133;
  }
  .disc {
    display: grid;
    width: var(--disc-size);
    height: var(--disc-size);
    place-items: center;
    border-radius: 100%;
    color: white;
    background: #101827d9;
    border: 1px solid #ffffff66;
    backdrop-filter: blur(4px);
  }
  .accent {
    background: rgb(var(--accent-action));
    color: rgb(var(--accent-action-fg));
    --bookmark-check: rgb(var(--accent-action));
  }
  .overflow-count {
    font-size: 0.6875rem;
    font-weight: 600;
  }
  .badge-label,
  .badge-pointer {
    position: absolute;
    z-index: 1;
    left: 50%;
    bottom: calc(100% - 0.15rem);
    pointer-events: none;
    background: #101827;
  }
  .badge-label {
    /* Center the actual label width, shifting only when it reaches a cover edge. */
    --badge-x: calc(var(--row-inset) + (var(--badge-index) + 0.5) * var(--badge-step));
    transform: translateX(clamp(2px - var(--badge-x), -50%, 100cqi - var(--badge-x) - 100% - 2px));
    width: max-content;
    max-width: min(7.25rem, 100cqi - 4px);
    padding: 0.3rem 0.5rem;
    border-radius: 0.4rem;
    color: white;
    box-shadow: 0 2px 8px #0004;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.15;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .badge-label.explained {
    max-width: min(20rem, 100cqi - 4px);
    padding-block: 0.18rem;
    text-align: start;
    pointer-events: auto;
  }
  .explanation {
    font-weight: 400;
  }
  .badge-pointer {
    width: 6px;
    height: 6px;
    transform: translate(-50%, 50%) rotate(45deg);
  }
</style>
