<script lang="ts">
  import type { Scenario } from '@/types/scenario';
  import {
    normalizeCoverFocalPoint,
    resolveCoverImage,
    type OwnedCoverObjectUrl,
  } from '@/lib/assets/cover';
  import ScenarioCoverFallback from './ScenarioCoverFallback.svelte';

  interface Props {
    scenario: Pick<Scenario, 'id' | 'meta' | 'nodes'>;
    class?: string;
  }

  let { scenario, class: className = '' }: Props = $props();

  let imageUrl = $state<string | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  const focalPoint = $derived(normalizeCoverFocalPoint(scenario.meta.cover?.focalPoint));
  const objectPosition = $derived(`${focalPoint.x * 100}% ${focalPoint.y * 100}%`);
  const kind = $derived(imageUrl ? 'custom' : 'fallback');

  $effect(() => {
    const ref = scenario.meta.cover?.image;
    let disposed = false;
    let owned: OwnedCoverObjectUrl | null = null;

    imageUrl = null;
    loading = Boolean(ref);
    failed = false;

    if (ref) {
      void resolveCoverImage(ref)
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
      owned?.revoke();
    };
  });
</script>

<div
  class="relative isolate overflow-hidden bg-inset {className}"
  aria-busy={loading}
  data-scenario-cover=""
  data-cover-kind={kind}
  data-cover-loading={loading ? 'true' : 'false'}
  data-cover-failed={failed ? 'true' : 'false'}
>
  <ScenarioCoverFallback {scenario} class="absolute inset-0 h-full w-full" />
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
