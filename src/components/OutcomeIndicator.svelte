<script lang="ts">
  import { denseOutcomeLabel, type OutcomePresentation } from '@/lib/outcomePresentation';
  import { isEndingStatusColour } from '@/lib/endingStatuses';

  // `dense` is for space-constrained hosts (Explorer rows, canvas nodes) where a
  // long label like "Successful outcome" used to win the row and squeeze the
  // Scene title down to a single letter, or overflow a node's right edge. Dense
  // keeps the icon AND short built-in text — never colour alone — and only
  // truncates longer custom/neutral wording as needed. The full label remains
  // reachable on hover and by assistive tech.
  let {
    presentation,
    variant = 'default',
    dense = false,
    overflowMode = 'end',
  }: {
    presentation: OutcomePresentation;
    variant?: 'default' | 'inverse';
    dense?: boolean;
    overflowMode?: 'end' | 'middle' | 'wrap';
  } = $props();

  const label = $derived(dense ? denseOutcomeLabel(presentation) : presentation.label);
  const middleLabel = $derived.by(() => {
    const midpoint = Math.ceil(label.length / 2);
    return {
      start: label.slice(0, midpoint),
      end: label.slice(midpoint),
    };
  });

  const toneClass = $derived(
    variant === 'inverse'
      ? 'border-white/35 bg-black/15 text-white'
      : presentation.type === 'success'
        ? 'border-success/30 bg-success/10 text-success'
        : presentation.type === 'failure'
          ? 'border-failure/30 bg-failure/10 text-failure'
          : 'border-border-strong bg-surface-2 text-fg-muted'
  );
  // Defence in depth: outcomePresentation only emits validated hex, but this
  // display component also refuses any direct/hand-built hostile value. The hue
  // is assigned to one known style property; semantic text + icon remain primary.
  const safeColour = $derived(
    isEndingStatusColour(presentation.colour) ? presentation.colour : null
  );
</script>

<span
  class="inline-flex gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold leading-tight {dense
    ? overflowMode === 'wrap'
      ? 'max-w-full shrink'
      : 'min-w-0 max-w-full shrink'
    : overflowMode === 'wrap'
      ? 'max-w-full shrink-0'
      : 'shrink-0'} {overflowMode === 'wrap' ? 'items-start' : 'items-center'} {toneClass}"
  data-outcome-indicator={presentation.type}
  data-outcome-dense={dense ? 'true' : undefined}
  data-overflow-mode={overflowMode}
  aria-label={presentation.label}
  title={dense ? presentation.label : undefined}
>
  {#if safeColour}
    <span
      class="h-2.5 w-2.5 shrink-0 rounded-[3px] border border-current/20 forced-colors:hidden"
      style:background-color={safeColour}
      data-outcome-colour={safeColour}
      aria-hidden="true"
    ></span>
  {/if}
  {#if presentation.type === 'success'}
    <svg
      class="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      aria-hidden="true"
      data-outcome-icon="check-circle"
    >
      <circle cx="10" cy="10" r="7.5" />
      <path stroke-linecap="round" stroke-linejoin="round" d="m6.5 10 2.2 2.2 4.8-5" />
    </svg>
  {:else if presentation.type === 'failure'}
    <svg
      class="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      aria-hidden="true"
      data-outcome-icon="x-diamond"
    >
      <path stroke-linejoin="round" d="M10 2.2 17.8 10 10 17.8 2.2 10 10 2.2Z" />
      <path stroke-linecap="round" d="m7.3 7.3 5.4 5.4m0-5.4-5.4 5.4" />
    </svg>
  {:else if presentation.type === 'neutral'}
    <svg
      class="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      aria-hidden="true"
      data-outcome-icon="minus-hexagon"
    >
      <path stroke-linejoin="round" d="m5.5 3.5 9 0 4.5 6.5-4.5 6.5h-9L1 10l4.5-6.5Z" />
      <path stroke-linecap="round" d="M6.5 10h7" />
    </svg>
  {:else}
    <svg
      class="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      aria-hidden="true"
      data-outcome-icon="stop-square"
    >
      <rect x="2.5" y="2.5" width="15" height="15" rx="3" />
      <rect x="7" y="7" width="6" height="6" rx="0.75" />
    </svg>
  {/if}
  {#if dense && overflowMode === 'middle'}
    <!-- CSS has no native middle ellipsis. BOTH halves must shrink (adversarial
         finding 2026-08-10: a fixed-minimum suffix let a 78-char status name
         force a 296px chip into a 95px slot — measured, not hypothetical). The
         suffix clips from its LEFT via direction:rtl (keeping the label's
         distinctive tail visible) with <bdi> preserving character order. The
         outer aria-label + title retain the complete wording for assistive
         tech/hover. -->
    <span class="flex min-w-0 items-baseline" aria-hidden="true">
      <span class="min-w-[1ch] overflow-hidden text-ellipsis whitespace-nowrap"
        >{middleLabel.start}</span
      ><span class="min-w-[1ch] overflow-hidden whitespace-nowrap [direction:rtl]"
        ><bdi>{middleLabel.end}</bdi></span
      >
    </span>
  {:else if dense && overflowMode === 'wrap'}
    <!-- Smart wrap (owner 2026-10-29: "Complet / e" read as broken). Lines break
         only between words: the chip has no min-w-0, so its automatic minimum is
         its longest word and a single word like "Complete" stays whole while the
         host truncates the Scene title instead. max-w-[8rem] caps that minimum,
         so only a word wider than 8rem breaks inside itself rather than pushing
         the chip past the node edge. -->
    <span class="line-clamp-2 max-w-[8rem] break-words" aria-hidden="true">{label}</span>
  {:else}
    <span
      class={dense
        ? 'min-w-0 truncate'
        : overflowMode === 'wrap'
          ? '[overflow-wrap:anywhere]'
          : 'whitespace-nowrap'}
      aria-hidden="true">{label}</span
    >
  {/if}
</span>
