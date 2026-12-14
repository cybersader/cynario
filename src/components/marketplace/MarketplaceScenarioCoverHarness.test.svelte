<script lang="ts">
  import type { MarketplaceEntry, MarketplaceSource } from '@/lib/marketplace';
  import MarketplaceScenarioCover from './MarketplaceScenarioCover.svelte';

  let { initial, source }: { initial: MarketplaceEntry; source: MarketplaceSource } = $props();
  let replacement = $state<MarketplaceEntry | null>(null);
  const current = $derived(replacement ?? initial);

  export function replace(next: MarketplaceEntry) {
    replacement = next;
  }
</script>

<MarketplaceScenarioCover entry={current} {source} class="h-32" />
