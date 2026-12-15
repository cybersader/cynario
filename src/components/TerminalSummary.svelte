<script lang="ts">
  import type { OutcomePresentation } from '@/lib/outcomePresentation';
  import OutcomeIndicator from './OutcomeIndicator.svelte';

  interface Props {
    presentation: OutcomePresentation;
    compact?: boolean;
    headingRef?: HTMLHeadingElement;
  }

  let { presentation, compact = false, headingRef = $bindable() }: Props = $props();
</script>

<section
  class="flex flex-col items-start [overflow-wrap:anywhere] {compact ? 'gap-2' : ''}"
  data-terminal-summary={presentation.type}
>
  <OutcomeIndicator {presentation} overflowMode="wrap" />
  <h3
    bind:this={headingRef}
    class={compact
      ? 'text-base font-bold text-fg outline-none'
      : 'mt-4 text-[1.5625rem] font-bold leading-[1.15] tracking-tight text-fg outline-none sm:text-[1.75rem]'}
    tabindex="-1"
    data-completion-heading
  >
    {presentation.heading}
  </h3>
  {#if presentation.scoreBand}
    <p class="text-sm font-medium text-accent">{presentation.scoreBand}</p>
  {/if}
  {#if presentation.feedback}
    <p
      class="text-fg-muted {compact
        ? 'text-sm'
        : 'mt-2.5 max-w-[58ch] text-[0.9375rem] leading-[1.6]'}"
    >
      {presentation.feedback}
    </p>
  {/if}
  {#if presentation.score !== null}
    <p class="mt-3 text-base font-semibold text-fg">Score: {presentation.score}</p>
  {/if}
</section>
