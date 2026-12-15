<script lang="ts">
  import { tick } from 'svelte';
  import { participants } from '@/stores/presenceStore';
  import {
    ignorePeerActivity,
    resumePeerActivity,
    mutedPeerIdsStore,
    peerAdvisoriesStore,
  } from '@/lib/p2p/liveSession';

  let { focusedParticipantId = null }: { focusedParticipantId?: string | null } = $props();

  let rosterEl = $state<HTMLElement>();
  let headingEl = $state<HTMLHeadingElement>();
  let hasRemoteParticipants = $derived($participants.some((participant) => !participant.isLocal));

  function initials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  $effect(() => {
    const participantId = focusedParticipantId;
    if (!participantId) return;
    void tick().then(() => {
      const row = [
        ...(rosterEl?.querySelectorAll<HTMLElement>('[data-participant-id]') ?? []),
      ].find((candidate) => candidate.dataset.participantId === participantId);
      const target = row ?? headingEl;
      target?.focus();
      target?.scrollIntoView?.({ block: 'nearest' });
    });
  });
</script>

<section aria-labelledby="live-participants-heading">
  <div class="mb-2 flex items-center justify-between gap-3">
    <h3
      id="live-participants-heading"
      bind:this={headingEl}
      tabindex="-1"
      class="text-[11px] font-bold uppercase tracking-wider text-fg-faint focus:outline-none"
    >
      Participants
    </h3>
    <span class="text-[11px] tabular-nums text-fg-faint">{$participants.length}</span>
  </div>

  <ul
    bind:this={rosterEl}
    class="max-h-64 divide-y divide-border overflow-y-auto overscroll-contain rounded-xl border border-border bg-inset"
    aria-label="Participants in this live session"
  >
    {#each $participants as participant (participant.id)}
      {@const ignored = $mutedPeerIdsStore.has(participant.id)}
      {@const advisory = $peerAdvisoriesStore.get(participant.id)}
      <li
        data-participant-id={participant.id}
        tabindex="-1"
        aria-current={focusedParticipantId === participant.id ? 'true' : undefined}
        class="flex min-w-0 items-center gap-3 px-3 py-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
      >
        <span
          class="grid h-10 w-10 flex-none place-items-center rounded-full border-2 text-[11px] font-bold text-white shadow-sm"
          class:border-warning={!!advisory}
          class:border-surface={!advisory}
          class:opacity-60={!!advisory}
          style="background-color: {participant.color};"
          aria-hidden="true"
        >
          {initials(participant.displayName)}
        </span>

        <span class="min-w-0 flex-1">
          <span class="flex min-w-0 items-center gap-2">
            <span class="truncate text-sm font-medium text-fg" title={participant.displayName}>
              {participant.displayName}
            </span>
            {#if participant.isLocal}
              <span
                class="flex-none rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent-strong"
                >You</span
              >
            {/if}
          </span>
          <span class="mt-0.5 block text-xs text-fg-faint">
            {#if participant.isLocal}
              This device
            {:else if ignored}
              Activity ignored on this device
            {:else if advisory}
              Activity temporarily throttled
            {:else}
              Connected
            {/if}
          </span>
        </span>

        {#if !participant.isLocal}
          <button
            type="button"
            class="min-h-11 flex-none rounded-lg border border-border-strong px-3 text-xs font-semibold text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            aria-label={ignored
              ? `Resume ${participant.displayName}'s activity on this device`
              : `Ignore ${participant.displayName}'s activity on this device`}
            aria-pressed={ignored}
            onclick={() =>
              ignored ? resumePeerActivity(participant.id) : ignorePeerActivity(participant.id)}
          >
            {ignored ? 'Resume activity' : 'Ignore activity'}
          </button>
        {/if}
      </li>
    {/each}
  </ul>

  {#if hasRemoteParticipants}
    <p class="mt-2 text-[11px] leading-relaxed text-fg-faint">
      Ignore activity stops this browser from applying that participant’s future edits and presence
      updates until you resume. It does not remove or ban them, revoke the invitation, affect anyone
      else’s browser, or replay skipped activity.
    </p>
  {/if}
</section>
