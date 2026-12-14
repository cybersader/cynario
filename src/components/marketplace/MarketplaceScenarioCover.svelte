<script lang="ts">
  import { normalizeCoverFocalPoint, type OwnedCoverObjectUrl } from '@/lib/assets/cover';
  import { loadMarketplaceCover, type MarketplaceShelfCovers } from '@/lib/marketplaceCover';
  import { marketplaceCoverFallbackScenario } from '@/lib/marketplaceCoverFallback';
  import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';
  import ScenarioCoverFallback from '@/components/scenario-cover/ScenarioCoverFallback.svelte';

  interface Props {
    entry: Pick<MarketplaceEntry, 'id' | 'source' | 'sceneModes' | 'cover'>;
    source?: Pick<MarketplaceSource, 'url'> | null;
    class?: string;
    shelfCovers?: MarketplaceShelfCovers;
    cacheOnly?: boolean;
  }

  let {
    entry,
    source = null,
    class: className = '',
    shelfCovers,
    cacheOnly = false,
  }: Props = $props();
  let imageUrl = $state<string | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  const fallbackScenario = $derived(marketplaceCoverFallbackScenario(entry));
  const focalPoint = $derived(normalizeCoverFocalPoint(entry.cover?.focalPoint));
  const objectPosition = $derived(`${focalPoint.x * 100}% ${focalPoint.y * 100}%`);
  const kind = $derived(imageUrl ? 'custom' : 'fallback');

  $effect(() => {
    const cover = entry.cover;
    const sourceUrl = source?.url;
    const controller = new AbortController();
    let disposed = false;
    let owned: OwnedCoverObjectUrl | null = null;

    imageUrl = null;
    loading = Boolean(cover && sourceUrl);
    failed = Boolean(cover && !sourceUrl);

    if (cover && sourceUrl) {
      const verified = shelfCovers
        ? shelfCovers.load(cover, entry.source, sourceUrl, cacheOnly, controller.signal)
        : loadMarketplaceCover(cover, { url: sourceUrl }, { signal: controller.signal });
      void verified
        .then((resolved) => {
          if (disposed) {
            resolved?.revoke();
            return;
          }
          owned = resolved;
          imageUrl = resolved?.url ?? null;
          failed = !resolved;
          loading = false;
        })
        .catch(() => {
          if (disposed) return;
          failed = true;
          loading = false;
        });
    }

    return () => {
      disposed = true;
      controller.abort();
      owned?.revoke();
    };
  });
</script>

<div
  class="relative isolate overflow-hidden bg-inset {className}"
  aria-busy={loading}
  data-marketplace-cover=""
  data-cover-kind={kind}
  data-cover-loading={loading ? 'true' : 'false'}
  data-cover-failed={failed ? 'true' : 'false'}
>
  <ScenarioCoverFallback scenario={fallbackScenario} class="absolute inset-0 h-full w-full" />
  {#if imageUrl}
    <img
      src={imageUrl}
      alt=""
      class="absolute inset-0 h-full w-full object-cover"
      style:object-position={objectPosition}
      data-cover-image=""
    />
  {/if}
  {#if loading}
    <div class="absolute inset-0 grid place-items-center bg-black/10" aria-hidden="true">
      <span class="h-5 w-5 animate-spin rounded-full border-2 border-white/45 border-t-white"
      ></span>
    </div>
  {/if}
</div>
