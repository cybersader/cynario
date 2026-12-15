<script lang="ts">
  import type { NarrativeSceneKind } from '@/lib/scenarioTopology';

  let {
    kind,
    size = 12,
    x,
    y,
  }: { kind: NarrativeSceneKind; size?: number; x?: number; y?: number } = $props();
</script>

<svg viewBox="0 0 12 12" width={size} height={size} {x} {y} aria-hidden="true" class={kind}>
  {#if kind === 'start'}
    <path d="M2 1v10l9-5z" fill="currentColor" />
  {:else if kind === 'decision'}
    <path d="M6 1l5 5-5 5-5-5z" fill="currentColor" />
  {:else if kind === 'slides'}
    <rect
      x="1.2"
      y="2.2"
      width="9.6"
      height="7.6"
      rx="1.2"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
    />
  {:else if kind === 'other'}
    <path
      d="M3 1.5h6l2.5 4.5L9 10.5H3L.5 6z"
      fill="none"
      stroke="currentColor"
      stroke-width="1.4"
    />
  {:else}
    <circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6" />
    {#if kind === 'failure'}
      <path d="m4.4 4.4 3.2 3.2m0-3.2L4.4 7.6" stroke="currentColor" stroke-width="1.2" />
    {:else}
      <circle cx="6" cy="6" r="1.5" fill="currentColor" />
    {/if}
  {/if}
</svg>

<style>
  svg {
    flex: none;
  }
  .start {
    color: var(--map-loop);
  }
  .decision {
    color: rgb(var(--info));
  }
  .slides,
  .other {
    color: rgb(var(--fg-muted));
  }
  .ending {
    color: rgb(var(--success));
  }
  .failure {
    color: rgb(var(--failure));
  }
</style>
