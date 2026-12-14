<script lang="ts">
  import { onMount } from 'svelte';
  import QRCode from 'qrcode';
  import { Badge, Button, IconButton } from '@/lib/ui';
  import { scenarioNeedsBundle } from '@/lib/assets/scenarioBundle';
  import { buildHandoffInvite } from '@/lib/liveInvite';
  import type { HandoffSender, HandoffSenderStatus } from '@/lib/p2p/handoffSession';
  import type { Scenario } from '@/types/scenario';

  let {
    scenario,
    allowDisclosure,
    onback,
    onclose,
    onlink,
    onfile,
    exporting,
    fileMessage,
  }: {
    scenario: Scenario;
    allowDisclosure: (scenario: Scenario) => Promise<boolean>;
    onback: () => void;
    onclose: () => void;
    onlink: () => void;
    onfile: () => Promise<void>;
    exporting: boolean;
    fileMessage: string;
  } = $props();

  type Phase = 'media' | 'opening' | 'open' | 'closed' | 'error';
  let phase = $state<Phase>('opening');
  let inviteUrl = $state('');
  let qr = $state('');
  let message = $state('');
  /** The deploy refused sharing for a reason a retry can fix (its settings did not load). */
  let retryable = $state(false);
  let switchedAway = $state(false);
  let status = $state<HandoffSenderStatus>({ expiresAt: null, receipts: [] });
  let now = $state(Date.now());
  let sender: HandoffSender | undefined;
  let controller: AbortController | undefined;
  let wakeLock: WakeLockSentinel | undefined;
  let requestingWakeLock = false;
  let heading: HTMLHeadingElement;

  const remainingSeconds = $derived(
    Math.max(0, Math.ceil(((status.expiresAt ?? now) - now) / 1000))
  );
  const countdown = $derived(
    `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`
  );
  const count = $derived(status.receipts.length);

  async function keepScreenOn(): Promise<void> {
    const active = controller;
    if (
      !active ||
      active.signal.aborted ||
      phase !== 'open' ||
      document.hidden ||
      !navigator.wakeLock ||
      requestingWakeLock ||
      (wakeLock && !wakeLock.released)
    )
      return;
    requestingWakeLock = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (active.signal.aborted || controller !== active || phase !== 'open' || document.hidden) {
        await lock.release();
      } else {
        wakeLock = lock;
      }
    } catch {
      // Wake lock is optional. Keep the on-screen instruction either way.
    } finally {
      requestingWakeLock = false;
    }
  }

  function releaseWakeLock(): void {
    void wakeLock?.release().catch(() => undefined);
    wakeLock = undefined;
  }

  function handleVisibility(): void {
    if (phase !== 'open') return;
    if (document.hidden) switchedAway = true;
    else void keepScreenOn();
  }

  function closeRoom(): void {
    controller?.abort();
    sender?.close();
    sender = undefined;
    releaseWakeLock();
    inviteUrl = '';
    qr = '';
    if (phase === 'open' || phase === 'opening') phase = 'closed';
  }

  async function start(): Promise<void> {
    phase = 'opening';
    retryable = false;
    const active = new AbortController();
    controller = active;
    const source = scenario;
    try {
      if (!(await allowDisclosure(source))) {
        if (!active.signal.aborted) onback();
        return;
      }
      active.signal.throwIfAborted();
      const invite = buildHandoffInvite(window.location.origin);
      const [image, { startHandoffSender }] = await Promise.all([
        QRCode.toDataURL(invite.url, { errorCorrectionLevel: 'M', margin: 4, width: 512 }),
        import('@/lib/p2p/handoffSession'),
      ]);
      active.signal.throwIfAborted();
      sender = await startHandoffSender(
        invite.capability,
        source,
        (update) => {
          if (active.signal.aborted) return;
          now = Date.now();
          status = update;
          if (update.expiresAt === null && phase === 'open') closeRoom();
        },
        active.signal
      );
      active.signal.throwIfAborted();
      inviteUrl = invite.url;
      qr = image;
      phase = 'open';
      switchedAway = document.hidden;
      void keepScreenOn();
    } catch (error) {
      if (active.signal.aborted) return;
      phase = 'error';
      const refused = error instanceof Error && error.name === 'CollabTransportUnavailableError';
      retryable = refused && (error as { reason?: string }).reason === 'config-unavailable';
      message =
        error instanceof Error &&
        (refused || error.message.startsWith('This scenario is too large'))
          ? error.message
          : "Couldn't open the QR room. Send a link or file instead.";
    }
  }

  onMount(() => {
    heading.focus();
    if (scenarioNeedsBundle(scenario)) phase = 'media';
    else void start();
    const heartbeat = setInterval(() => (now = Date.now()), 1000);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', closeRoom);
    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', closeRoom);
      closeRoom();
    };
  });
</script>

<div
  class="fixed inset-0 z-[80] overflow-y-auto overscroll-contain bg-canvas text-fg"
  role="dialog"
  aria-modal="true"
  aria-labelledby="handoff-sender-title"
>
  <div class="mx-auto flex min-h-full max-w-3xl flex-col px-4 sm:px-8">
    <header class="flex items-center justify-between gap-3 border-b border-border py-3">
      <Button variant="ghost" class="min-h-11" onclick={onback}>Back to share options</Button>
      <IconButton size="md" class="!h-11 !w-11" aria-label="Close share dialog" onclick={onclose}>
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          class="h-5 w-5"
          aria-hidden="true"><path stroke-linecap="round" d="m6 6 12 12M18 6 6 18" /></svg
        >
      </IconButton>
    </header>
    <div class="flex flex-1 flex-col items-center justify-center py-5 text-center sm:py-8">
      <p class="text-xs font-semibold uppercase tracking-wider text-fg-muted">Share by QR code</p>
      <h2
        id="handoff-sender-title"
        bind:this={heading}
        tabindex="-1"
        class="mt-2 text-balance break-words text-xl font-bold outline-none sm:text-3xl"
      >
        {#if phase === 'open'}
          Scan to get a copy of "{scenario.meta.title}"
        {:else if phase === 'closed'}
          QR room closed
        {:else if phase === 'media'}
          Uploaded media won't come along
        {:else if phase === 'error'}
          Can't share by QR code
        {:else}
          Opening the QR room
        {/if}
      </h2>
      {#if phase === 'media'}
        <p class="mt-3 max-w-sm text-sm text-fg-muted">
          Videos and pictures you uploaded won't come along. Send the file to include them.
        </p>
        <div class="mt-5 flex flex-wrap justify-center gap-2">
          <Button variant="secondary" class="min-h-11" onclick={start}>Continue</Button>
          <Button variant="primary" class="min-h-11" disabled={exporting} onclick={onfile}
            >Send file instead</Button
          >
        </div>
      {:else if phase === 'open'}
        <p class="mt-2 max-w-sm text-sm text-fg-muted">
          Point a phone camera at this code. Keep this screen open until it says received. No copy
          is stored online.
        </p>
        <img
          src={qr}
          alt="QR code to receive a scenario copy"
          width="384"
          height="384"
          class="my-4 w-[min(78vw,43vh,384px)] rounded-xl bg-white sm:my-5"
        />
        <div class="flex flex-wrap items-center justify-center gap-2">
          <span role="status">
            <Badge tone={count ? 'success' : 'neutral'}>
              {count === 0
                ? 'Waiting for a device'
                : `${count} ${count === 1 ? 'device' : 'devices'} received a copy`}
            </Badge>
          </span>
          <Badge tone="neutral"><span class="tabular-nums">Closes in {countdown}</span></Badge>
          <Button
            variant="ghost"
            class="min-h-11"
            aria-label="Extend 10 minutes"
            onclick={() => sender?.extend()}>Extend</Button
          >
        </div>
        {#if count}
          <p class="mt-2 text-xs text-fg-muted">
            The room stays open for more devices. Counts are reported by the devices.
          </p>
          <ul
            aria-label="Devices that reported saving"
            class="mt-2 max-h-20 w-full max-w-sm overflow-y-auto rounded-lg border border-border text-left text-xs text-fg-muted"
          >
            {#each status.receipts as receipt, index (index)}
              <li class="flex justify-between gap-3 border-b border-border px-3 py-2 last:border-0">
                <span>Device {index + 1} saved it</span>
                <span
                  >{now - receipt < 60_000
                    ? 'just now'
                    : `${Math.floor((now - receipt) / 60_000)} min ago`}</span
                >
              </li>
            {/each}
          </ul>
        {/if}
        {#if switchedAway}
          <p role="alert" class="mt-3 text-sm font-semibold text-warning">
            Keep this screen on until it says received.
          </p>
        {/if}
        <div class="mt-3 flex flex-wrap justify-center gap-2">
          <Button variant="primary" class="min-h-11" onclick={closeRoom}>Close room</Button>
          <Button variant="secondary" class="min-h-11" onclick={onlink}>Copy link instead</Button>
          <Button variant="ghost" class="min-h-11" disabled={exporting} onclick={onfile}
            >Download file</Button
          >
        </div>
        <p class="mt-3 max-w-md text-xs leading-relaxed text-fg-muted">
          Anyone who can see the code while it is open can take a copy, even from a photo. You
          cannot take a saved copy back.
        </p>
        <details class="mt-3 w-full max-w-sm text-xs text-fg-muted">
          <summary class="cursor-pointer">Open the same room from a link</summary>
          <input
            aria-label="QR room link"
            class="mt-2 w-full rounded-lg border border-border bg-inset px-3 py-2"
            readonly
            value={inviteUrl}
            onclick={(event) => event.currentTarget.select()}
          />
        </details>
      {:else if phase === 'closed' || phase === 'error'}
        <p class="mt-3 max-w-sm text-sm text-fg-muted" role="status">
          {phase === 'closed'
            ? 'Your device is no longer sharing with that code. Any copies already saved stay with the people who received them.'
            : message}
        </p>
        <div class="mt-5 flex flex-wrap justify-center gap-2">
          {#if phase === 'error' && retryable}
            <Button variant="primary" class="min-h-11" onclick={start}>Try again</Button>
          {/if}
          <Button variant="secondary" class="min-h-11" onclick={onlink}>Copy link instead</Button>
          <Button variant="ghost" class="min-h-11" disabled={exporting} onclick={onfile}
            >Download file</Button
          >
        </div>
      {:else}
        <p class="mt-3 text-sm text-fg-muted" role="status">Getting the private room ready.</p>
      {/if}
      {#if fileMessage}
        <p class="mt-3 text-sm text-fg-muted" role="status">{fileMessage}</p>
      {/if}
    </div>
  </div>
</div>
