<script lang="ts">
  // Compact presence summary. The full, named participant list and reversible
  // activity controls live in Share; this stack only opens that one surface.
  import { participants } from '@/stores/presenceStore';
  import { peerAdvisoriesStore } from '@/lib/p2p/liveSession';

  let {
    onparticipantclick,
    onoverflowclick,
  }: {
    onparticipantclick?: (participantId: string) => void;
    onoverflowclick?: () => void;
  } = $props();

  function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function participantLabel(displayName: string, isLocal: boolean): string {
    return isLocal ? `${displayName} (you)` : displayName;
  }

  const MAX_VISIBLE = 4;
  let visible = $derived($participants.slice(0, MAX_VISIBLE));
  let overflow = $derived(Math.max(0, $participants.length - MAX_VISIBLE));
</script>

<div class="flex shrink-0 items-center" role="group" aria-label="Who's on this scenario">
  <div class="flex -space-x-2">
    {#each visible as p (p.id)}
      {@const advisory = $peerAdvisoriesStore.get(p.id)}
      {@const label = participantLabel(p.displayName, p.isLocal)}
      <span class="relative">
        {#if onparticipantclick}
          <button
            type="button"
            class="grid h-11 w-11 flex-none place-items-center rounded-full border-2 text-[11px] font-bold text-white shadow-sm transition-transform hover:-translate-y-0.5 focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:h-8 sm:w-8"
            class:border-surface={!advisory}
            class:border-warning={!!advisory}
            class:opacity-60={!!advisory}
            style="background-color: {p.color};"
            title={advisory
              ? `${label} (${advisory.reason === 'muted' ? 'activity ignored' : 'throttled'})`
              : label}
            aria-label={`Open Share for ${label}`}
            onclick={() => onparticipantclick?.(p.id)}
          >
            {initials(p.displayName)}
          </button>
        {:else}
          <span
            class="grid h-11 w-11 flex-none place-items-center rounded-full border-2 text-[11px] font-bold text-white shadow-sm sm:h-8 sm:w-8"
            class:border-surface={!advisory}
            class:border-warning={!!advisory}
            class:opacity-60={!!advisory}
            style="background-color: {p.color};"
            title={advisory
              ? `${label} (${advisory.reason === 'muted' ? 'activity ignored' : 'throttled'})`
              : label}
            aria-label={label}
          >
            {initials(p.displayName)}
          </span>
        {/if}
      </span>
    {/each}
    {#if overflow > 0}
      {#if onoverflowclick}
        <button
          type="button"
          class="grid h-11 w-11 flex-none place-items-center rounded-full border-2 border-surface bg-surface-2 text-[11px] font-bold text-fg-muted shadow-sm focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:h-8 sm:w-8"
          title="{overflow} more participants"
          aria-label={`Open Share participants, ${overflow} more`}
          onclick={onoverflowclick}
        >
          +{overflow}
        </button>
      {:else}
        <span
          class="grid h-11 w-11 flex-none place-items-center rounded-full border-2 border-surface bg-surface-2 text-[11px] font-bold text-fg-muted shadow-sm sm:h-8 sm:w-8"
          title="{overflow} more participants"
          aria-label="{overflow} more participants"
        >
          +{overflow}
        </span>
      {/if}
    {/if}
  </div>
</div>
