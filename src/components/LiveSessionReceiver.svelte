<script lang="ts">
  import { onMount } from 'svelte';
  import { Button, Badge } from '@/lib/ui';
  import { parseLiveCapability } from '@/lib/liveInvite';
  import {
    bootstrapLiveSession,
    liveSessionError,
    liveSessionPeerCount,
    liveSessionStatus,
  } from '@/lib/p2p/liveSession';

  type Phase = 'loading' | 'ready' | 'joining' | 'fail';
  let phase = $state<Phase>('loading');
  let capability = $state('');
  let message = $state('');

  onMount(() => {
    const bootWindow = window as Window & { __cynarioLiveFragment?: string };
    const fragment = bootWindow.__cynarioLiveFragment ?? window.location.hash;
    delete bootWindow.__cynarioLiveFragment;
    // Fallback for direct component mounts/tests. The page bootstrap normally
    // strips this before the Svelte island downloads or hydrates.
    history.replaceState(null, '', window.location.pathname + window.location.search);

    const parsed = parseLiveCapability(fragment);
    if (!parsed.ok) {
      phase = 'fail';
      message = parsed.message;
      return;
    }

    capability = parsed.capability;
    phase = 'ready';
  });

  async function join(): Promise<void> {
    if (!capability || phase === 'joining') return;
    phase = 'joining';
    message = '';

    const result = await bootstrapLiveSession(capability);
    if (!result.ok) {
      phase = 'fail';
      message = result.message;
      return;
    }

    window.location.href = `/builder?id=${result.scenarioId}&live=1#liveCapability=${capability}`;
  }
</script>

<div class="mx-auto flex min-h-[70vh] w-full max-w-2xl flex-col justify-center px-4 py-10">
  {#if phase === 'loading'}
    <div class="flex flex-col items-center gap-3 py-16 text-center">
      <svg class="h-6 w-6 animate-spin text-accent" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
        ></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 0 0 12h4z" />
      </svg>
      <p class="text-sm text-fg-muted">Checking the live invite…</p>
    </div>
  {:else if phase === 'ready'}
    <div class="rounded-2xl border border-border-strong bg-surface p-6 shadow-lg sm:p-8">
      <div class="flex items-start gap-3">
        <span
          class="grid h-12 w-12 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <svg
            class="h-6 w-6"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M8 12h8m-4-4v8" />
            <circle cx="12" cy="12" r="9" />
          </svg>
        </span>
        <div class="min-w-0 flex-1">
          <Badge tone="success">Live session invite</Badge>
          <h1 class="mt-2 text-xl font-semibold text-fg">Join this Scenario live</h1>
          <p class="mt-2 text-sm leading-relaxed text-fg-muted">
            This short invite contains room access only. After you choose Join, someone already in
            the session sends the current Scenario directly to your browser.
          </p>
        </div>
      </div>
      <Button variant="primary" class="mt-6 min-h-[44px] w-full sm:w-auto" onclick={join}>
        Join live session
      </Button>
      <p class="mt-3 text-xs leading-relaxed text-fg-faint">
        No connection starts until you choose Join. If nobody with the Scenario is online, ask the
        sender for the separate encrypted Scenario link or file.
      </p>
    </div>
  {:else if phase === 'joining'}
    <div
      class="rounded-2xl border border-border-strong bg-surface p-6 text-center shadow-lg sm:p-8"
    >
      <svg class="mx-auto h-7 w-7 animate-spin text-accent" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"
        ></circle>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 0 0 12h4z" />
      </svg>
      <h1 class="mt-4 text-lg font-semibold text-fg">Joining the live session…</h1>
      <p class="mt-2 text-sm text-fg-muted">
        {#if $liveSessionPeerCount > 0}
          Connected to {$liveSessionPeerCount}
          {$liveSessionPeerCount === 1 ? 'participant' : 'participants'}. Waiting for the current
          Scenario…
        {:else if $liveSessionStatus === 'alone-in-session'}
          No participant is available yet. Keep this page open while the sender joins.
        {:else}
          Preparing the encrypted connection…
        {/if}
      </p>
      {#if $liveSessionError}
        <p class="mt-2 text-xs text-failure">{$liveSessionError}</p>
      {/if}
    </div>
  {:else}
    <div class="rounded-2xl border border-border-strong bg-surface p-6 shadow-lg sm:p-8">
      <span
        class="grid h-12 w-12 place-items-center rounded-xl bg-warning/14 text-warning"
        aria-hidden="true"
      >
        <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M12 3l7 3v5c0 4.5-3 8.4-7 10-4-1.6-7-5.5-7-10V6z"
          />
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 8.5v4M12 16h.01" />
        </svg>
      </span>
      <h1 class="mt-4 text-lg font-semibold text-fg">This live invite couldn't be joined</h1>
      <p class="mt-2 text-sm leading-relaxed text-fg-muted">{message}</p>
      <p class="mt-3 text-xs leading-relaxed text-fg-faint">
        Nothing from this invite was added to your library.
      </p>
      {#if capability}
        <Button variant="secondary" class="mt-5" onclick={() => (phase = 'ready')}>Try again</Button
        >
      {:else}
        <Button variant="primary" class="mt-5" onclick={() => (window.location.href = '/')}
          >Back to home</Button
        >
      {/if}
    </div>
  {/if}
</div>
