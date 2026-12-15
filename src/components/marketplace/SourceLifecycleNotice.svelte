<script lang="ts">
  import type { SourceLifecycleObservation } from '@/lib/sourceLifecycleObservation';
  import {
    openSourceReplacement,
    sourceLifecyclePresentation,
  } from '@/lib/sourceLifecyclePresentation';

  let {
    observation,
    showActive = true,
    class: className = '',
  }: {
    observation: SourceLifecycleObservation;
    showActive?: boolean;
    class?: string;
  } = $props();

  const presentation = $derived(sourceLifecyclePresentation(observation));
  const visible = $derived(
    !!presentation &&
      (showActive || observation.status !== 'declared' || observation.state !== 'active')
  );

  function openReplacement(): void {
    if (!presentation?.successorUrl) return;
    openSourceReplacement(presentation.successorUrl);
  }
</script>

{#if visible && presentation}
  <div
    class={`flex flex-col gap-2 rounded-lg border border-border bg-surface-2/55 px-3 py-2.5 text-[12.5px] leading-relaxed text-fg-muted sm:flex-row sm:items-start ${className}`}
    data-source-lifecycle={observation.status === 'declared'
      ? observation.state
      : observation.status}
  >
    <span
      class="inline-flex w-fit flex-none rounded-full border border-border-strong bg-surface px-2 py-0.5 text-[10px] font-semibold text-fg-muted"
    >
      {presentation.label}
    </span>
    <span class="min-w-0 flex-1">{presentation.sentence}</span>
    {#if presentation.successorUrl}
      <button
        type="button"
        class="inline-flex min-h-[32px] flex-none items-center justify-center self-start rounded-md border border-border-strong bg-surface px-2.5 text-xs font-semibold text-accent-strong hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        data-open-source-replacement
        onclick={openReplacement}
      >
        Open replacement
      </button>
    {/if}
  </div>
{/if}
