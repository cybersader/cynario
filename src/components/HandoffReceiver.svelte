<script lang="ts">
  import { onMount } from 'svelte';
  import { Button } from '@/lib/ui';
  import { parseLiveCapability } from '@/lib/liveInvite';
  import { createPlayerUrl } from '@/lib/playerLaunch';
  import { receiveHandoff, type HandoffReceiveResult } from '@/lib/p2p/handoffSession';

  let phase = $state<'loading' | 'ready' | 'receiving' | 'saved' | 'failed'>('loading');
  let capability = '';
  let controller: AbortController | undefined;
  let title = $state('');
  let failure = $state('');
  /** Kept only while a retry is offered (sharing refused because settings did not load). */
  let retryCode = $state('');
  let saved = $state<Extract<HandoffReceiveResult, { ok: true }> | null>(null);

  const errors = {
    invalid: "This scenario couldn't be checked, so nothing was saved.",
    'too-large':
      'This scenario was too large to receive. Nothing was saved. Ask them to send a file instead.',
    'save-failed': 'The scenario arrived, but this browser could not save it.',
    'sender-left':
      'The other screen closed before the copy finished. Nothing was saved. Ask them to show the code again.',
    timeout:
      "Couldn't reach the other screen. Nothing was saved. Ask them to send a link or file instead.",
    cancelled: 'You cancelled the transfer. Nothing was saved.',
    unavailable: "Sharing is paused because this site's settings did not load. Try again.",
  } as const;

  function retry(): void {
    if (!retryCode) return;
    capability = retryCode;
    retryCode = '';
    phase = 'ready';
    void receive();
  }

  function cancel(): void {
    controller?.abort();
  }

  onMount(() => {
    const boot = window as Window & { __cynarioHandoffFragment?: string };
    const fragment = boot.__cynarioHandoffFragment ?? window.location.hash;
    delete boot.__cynarioHandoffFragment;
    if (window.location.hash)
      history.replaceState(null, '', window.location.pathname + window.location.search);
    const parsed = parseLiveCapability(fragment);
    if (parsed.ok) {
      capability = parsed.capability;
      phase = 'ready';
    } else {
      failure = 'This QR link may be cut off or altered. Ask the sender to show the code again.';
      phase = 'failed';
    }
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      cancel();
    };
  });

  async function receive(): Promise<void> {
    if (!capability || phase !== 'ready') return;
    const code = capability;
    capability = '';
    const attempt = new AbortController();
    controller = attempt;
    phase = 'receiving';
    const result = await receiveHandoff(code, (label) => (title = label), attempt.signal);
    if (result.ok) {
      saved = result;
      phase = 'saved';
    } else {
      failure =
        result.reason === 'unavailable' && result.message ? result.message : errors[result.reason];
      retryCode = result.reason === 'unavailable' && result.retryable ? code : '';
      phase = 'failed';
    }
  }
</script>

<div class="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col justify-center px-4 py-8 sm:py-12">
  <section
    class="rounded-2xl border border-border-strong bg-surface p-5 text-center shadow-lg sm:p-8"
    aria-labelledby="receive-title"
  >
    <span
      class="mx-auto grid h-14 w-14 place-items-center rounded-2xl {phase === 'saved'
        ? 'bg-success/15 text-success'
        : phase === 'failed'
          ? 'bg-warning/15 text-warning'
          : 'bg-accent/15 text-accent-strong'}"
      aria-hidden="true"
    >
      <svg
        class="h-7 w-7"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        {#if phase === 'saved'}
          <path d="m5 12 4 4L19 6" />
        {:else if phase === 'failed'}
          <circle cx="12" cy="12" r="9" /><path d="M12 8v4m0 4h.01" />
        {:else}
          <path d="M12 3v11m-4-4 4 4 4-4M5 15v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
        {/if}
      </svg>
    </span>
    <p class="mt-4 text-xs font-semibold uppercase tracking-wider text-fg-muted">Scenario copy</p>
    <h1
      id="receive-title"
      class="mt-2 text-balance break-words text-xl font-bold text-fg sm:text-2xl"
      aria-live="polite"
    >
      {#if phase === 'saved'}
        Saved to My scenarios
      {:else if phase === 'receiving'}
        {title ? `Receiving '${title}' from a nearby device` : 'Looking for the nearby device'}
      {:else if phase === 'failed'}
        No copy received
      {:else if phase === 'ready'}
        Receive a scenario copy
      {:else}
        Checking the QR link
      {/if}
    </h1>
    {#if phase === 'ready'}
      <p class="mt-3 text-sm leading-relaxed text-fg-muted">
        It comes straight from the other screen. Keep both screens on until it is saved.
      </p>
      <Button variant="primary" class="mt-5 min-h-11 w-full" onclick={receive}>Receive copy</Button>
      <p class="mt-3 text-xs text-fg-muted">Nothing connects until you choose Receive copy.</p>
    {:else if phase === 'receiving'}
      <p class="mt-3 text-sm leading-relaxed text-fg-muted">
        It comes straight from the other screen. Keep both screens on.
      </p>
      <div
        class="mt-5 flex items-center justify-center gap-2 text-sm font-semibold text-accent-strong"
        role="status"
      >
        <span
          class="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
          aria-hidden="true"
        ></span>
        {title ? 'Waiting for the full copy so it can be checked' : 'Trying to connect'}
      </div>
      <p class="mt-5 rounded-xl border border-border bg-inset p-3 text-sm text-fg-muted">
        This is your own copy. Any changes you make later stay here.
      </p>
      <Button variant="ghost" class="mt-4 min-h-11 w-full" onclick={cancel}>Cancel</Button>
    {:else if phase === 'saved' && saved}
      <p class="mt-3 text-sm leading-relaxed text-fg-muted">
        The copy passed the same checks as any imported scenario.
      </p>
      <p
        class="mt-5 break-words rounded-xl border border-border bg-inset p-3 text-sm font-semibold text-fg"
      >
        {saved.title}
      </p>
      <a
        class="mt-5 flex min-h-11 items-center justify-center rounded-lg bg-accent-action px-4 text-sm font-semibold text-accent-action-fg hover:opacity-90"
        href={createPlayerUrl(saved.id, { kind: 'shared-import' })}>Play it</a
      >
      <a
        class="mt-2 flex min-h-11 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-fg hover:bg-inset"
        href={`/scenarios/detail?id=${encodeURIComponent(saved.id)}`}>Open in My scenarios</a
      >
    {:else if phase === 'failed'}
      <p class="mt-3 text-sm leading-relaxed text-fg-muted" role="alert">{failure}</p>
      {#if retryCode}
        <Button variant="primary" class="mt-5 min-h-11 w-full" onclick={retry}>Try again</Button>
      {/if}
      <a
        class="mt-5 flex min-h-11 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-fg hover:bg-inset"
        href="/scenarios">Go to My scenarios</a
      >
    {/if}
  </section>
</div>
