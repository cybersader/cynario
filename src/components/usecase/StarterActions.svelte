<script lang="ts">
  import {
    performMarketplaceAction,
    type MarketplaceAction,
  } from '@/components/marketplace/actions.client';
  import { getStarterCoordinate, type Availability } from './cases';

  interface Props {
    availability: Availability;
  }

  let { availability }: Props = $props();
  let busy = $state<MarketplaceAction | null>(null);

  const coordinate = $derived(getStarterCoordinate(availability));
  const detailHref = $derived(
    coordinate
      ? `/scenario?${new URLSearchParams({ source: coordinate.sourceId, id: coordinate.entryId }).toString()}`
      : null
  );

  async function run(action: 'play' | 'fork'): Promise<void> {
    if (!coordinate || busy) return;
    busy = action;
    try {
      const result = await performMarketplaceAction(
        action,
        coordinate.entryId,
        coordinate.sourceId,
        undefined,
        {
          kind: 'marketplace-detail',
          sourceId: coordinate.sourceId,
          entryId: coordinate.entryId,
        }
      );
      if (result?.destination) window.location.assign(result.destination);
    } finally {
      busy = null;
    }
  }
</script>

{#if coordinate && detailHref}
  <div
    class="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap"
    data-starter-actions
    data-starter-source={coordinate.sourceId}
    data-starter-entry={coordinate.entryId}
  >
    <button
      type="button"
      class="inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-5 py-2.5 font-semibold text-accent-fg transition-colors hover:bg-accent-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-wait disabled:opacity-65"
      disabled={busy !== null}
      aria-busy={busy === 'play'}
      data-starter-play
      onclick={() => void run('play')}
    >
      {busy === 'play' ? 'Opening starter…' : 'Play starter'}
    </button>
    <button
      type="button"
      class="inline-flex min-h-11 items-center justify-center rounded-lg border border-border-strong bg-surface px-5 py-2.5 font-semibold text-fg transition-colors hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas disabled:cursor-wait disabled:opacity-65"
      disabled={busy !== null}
      aria-busy={busy === 'fork'}
      data-starter-remix
      onclick={() => void run('fork')}
    >
      {busy === 'fork' ? 'Creating remix…' : 'Remix starter'}
    </button>
    <a
      href={detailHref}
      class="inline-flex min-h-11 items-center justify-center rounded-lg px-3 py-2 text-sm font-semibold text-accent-strong underline-offset-4 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
      data-starter-details
    >
      View starter details
    </a>
  </div>
{/if}
