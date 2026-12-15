<script module lang="ts">
  import type { AudienceHostState, AudienceInvite } from '@/lib/presentation/audience';

  export interface AudienceSharePanelProps {
    open?: boolean;
    mode?: 'host' | 'viewer';
    state?: AudienceHostState;
    invite?: AudienceInvite | null;
    origin: string;
    contextCopy?: string;
    onstart?: () => Promise<unknown>;
    onstop?: () => Promise<unknown>;
    onreplace?: () => Promise<unknown>;
    onclose: () => void;
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import QRCode from 'qrcode';
  import { buildAudienceInviteUrl } from '@/lib/presentation/audience';
  import { IconButton } from '@/lib/ui';

  let {
    open = false,
    mode = 'host',
    state: hostState = { status: 'idle' },
    invite = null,
    origin,
    contextCopy,
    onstart,
    onstop,
    onreplace,
    onclose,
  }: AudienceSharePanelProps = $props();

  let panel = $state<HTMLElement | null>(null);
  let linkInput = $state<HTMLTextAreaElement | null>(null);
  let qr = $state<{ url: string; image: string } | null>(null);
  let message = $state('');
  let manualCopy = $state(false);
  let confirmingReplace = $state(false);
  let pendingAction = $state<'start' | 'stop' | 'replace' | null>(null);
  const busy = $derived(pendingAction !== null);
  let suppressedInvite = $state<AudienceInvite | null>(null);
  let actionGeneration = 0;
  let canShare = $state(false);

  const url = $derived.by(() => {
    if (
      !open ||
      !invite ||
      invite === suppressedInvite ||
      (mode === 'host' && hostState.status !== 'sharing')
    )
      return null;
    try {
      return buildAudienceInviteUrl(origin, invite);
    } catch {
      return null;
    }
  });

  const statusCopy = $derived.by(() => {
    switch (hostState.status) {
      case 'idle':
        return 'Not sharing.';
      case 'starting':
        return 'Preparing participant link…';
      case 'sharing':
        return 'Sharing is available. This does not confirm that anyone has received the current view.';
      case 'ended':
        return 'Sharing stopped. Start again to create a new participant link.';
      case 'blocked':
        if (hostState.reason === 'protected-source')
          return 'This source cannot be shared with a remote audience. Protected-source sharing is not available here.';
        if (hostState.reason === 'source-unavailable')
          return 'The saved source could not be verified. Return to Scenario Home and check the current presentation.';
        return 'The current participant runtime is unavailable. Open the same-device participant window, then try again.';
      case 'error':
        if (hostState.reason === 'capacity')
          return 'The connection limit was reached. Stop sharing and try again.';
        if (hostState.reason === 'counter-exhausted')
          return 'This participant link has reached its session limit. Start a new link.';
        return 'The participant connection could not be established. Check your connection and try again.';
    }
  });

  $effect(() => {
    if (!open) return;
    const returnFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    canShare = typeof navigator.share === 'function';
    void tick().then(() => {
      if (open) panel?.querySelector<HTMLButtonElement>('[data-audience-close]')?.focus();
    });
    return () => {
      actionGeneration += 1;
      pendingAction = null;
      confirmingReplace = false;
      message = '';
      manualCopy = false;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    };
  });

  $effect(() => {
    const currentUrl = url;
    message = '';
    manualCopy = false;
    qr = null;
    if (!currentUrl) return;
    let cancelled = false;
    QRCode.toDataURL(currentUrl, { errorCorrectionLevel: 'M', margin: 4, width: 512 })
      .then((image) => {
        if (!cancelled) qr = { url: currentUrl, image };
      })
      .catch(() => {
        if (!cancelled) qr = null;
      });
    return () => {
      cancelled = true;
    };
  });

  function close() {
    actionGeneration += 1;
    onclose();
  }

  function keyboard(event: KeyboardEvent) {
    if (!open || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (confirmingReplace) confirmingReplace = false;
      else close();
      return;
    }
    if (event.key !== 'Tab' || !panel) return;
    const focusable = [
      ...panel.querySelectorAll<HTMLElement>('button:not(:disabled), textarea, [tabindex="0"]'),
    ];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (
      event.shiftKey &&
      (document.activeElement === first || !panel.contains(document.activeElement))
    ) {
      event.preventDefault();
      last.focus();
    } else if (
      !event.shiftKey &&
      (document.activeElement === last || !panel.contains(document.activeElement))
    ) {
      event.preventDefault();
      first.focus();
    }
  }

  async function perform(action: 'start' | 'stop' | 'replace') {
    if (busy && (action !== 'stop' || pendingAction === 'stop')) return;
    const handler = action === 'start' ? onstart : action === 'stop' ? onstop : onreplace;
    if (!handler) return;
    const generation = ++actionGeneration;
    if (action !== 'start') suppressedInvite = invite;
    confirmingReplace = false;
    message = '';
    pendingAction = action;
    try {
      await handler();
    } catch {
      if (generation === actionGeneration)
        message =
          'The request could not be completed. Check the sharing status before trying again.';
    } finally {
      if (generation === actionGeneration) pendingAction = null;
    }
  }

  async function copy() {
    const currentUrl = url;
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      if (url === currentUrl) {
        message = 'Participant link copied.';
        manualCopy = false;
      }
    } catch {
      if (url !== currentUrl) return;
      manualCopy = true;
      message =
        'Automatic copy is unavailable. Select the participant link below and copy it manually.';
      await tick();
      if (url === currentUrl) {
        linkInput?.focus();
        linkInput?.select();
      }
    }
  }

  async function share() {
    const currentUrl = url;
    if (!currentUrl || typeof navigator.share !== 'function') return;
    try {
      await navigator.share({ title: 'Participant view', url: currentUrl });
    } catch {
      if (url === currentUrl)
        message = 'Device sharing did not complete. Use the QR code or Copy link instead.';
    }
  }
</script>

<svelte:window onkeydown={keyboard} />

{#if open}
  <div class="audience-backdrop">
    <div
      bind:this={panel}
      class="audience-panel"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'host' ? 'Participant link' : 'Share participant link'}
      tabindex="-1"
    >
      <header>
        <h2>{mode === 'host' ? 'Participant link' : 'Share participant link'}</h2>
        <IconButton
          data-audience-close
          class="min-h-[44px] min-w-[44px]"
          onclick={close}
          aria-label="Close participant link panel"
          title="Close (Esc)"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4"
            aria-hidden="true"
          >
            <path d="M6 6l12 12M18 6L6 18"></path>
          </svg>
        </IconButton>
      </header>
      <p>
        Anyone with this link can view and reshare the confirmed current view. It is read-only:
        viewers cannot navigate, choose an option, or control the presentation.
      </p>
      <p>
        This shares the current supported slide or Decision view, not the full Scenario. Share only
        with people you intend to include.
      </p>
      <p data-audience-pilot>
        Trusted-group pilot. Share only with people you trust; recipients can reshare the link.
        Anyone holding it could deliberately overwhelm browsers and interrupt the session.
      </p>
      <p>
        Recipients can copy and retain what they see; stopping or replacing a link cannot recall
        copies. Peers and connection-service operators may see connection metadata. This is not
        anonymous sharing.
      </p>
      {#if mode === 'host'}
        <p role="status">{statusCopy}</p>
        {#if contextCopy}<p>{contextCopy}</p>{/if}
        {#if hostState.status === 'sharing' || hostState.status === 'starting'}
          <p>Closing this panel does not stop sharing. Use Stop sharing to end this link.</p>
        {/if}
      {:else}
        <p>
          Resharing gives the same read-only access you have. Only the facilitator can replace or
          stop the link.
        </p>
      {/if}

      {#if url}
        <div class="invite-tools">
          {#if qr?.url === url}
            <img src={qr.image} alt="Scan to open this participant link" width="512" height="512" />
          {:else}
            <p>QR code unavailable or preparing. Copy link is still available.</p>
          {/if}
          <div class="actions">
            <button type="button" onclick={() => void copy()}>Copy link</button>
            {#if canShare}<button type="button" onclick={() => void share()}>Share on device</button
              >{/if}
          </div>
          {#if manualCopy}
            <label
              >Select and copy the participant link
              <textarea
                bind:this={linkInput}
                readonly
                rows="4"
                value={url}
                aria-label="Participant link for manual copy"
              ></textarea>
            </label>
          {/if}
        </div>
      {:else if mode === 'viewer'}
        <p>
          This link is no longer available here. Ask the facilitator for a current participant link.
        </p>
      {/if}

      {#if message}<p role="status">{message}</p>{/if}
      {#if mode === 'host'}
        <div class="actions">
          {#if hostState.status === 'sharing' || hostState.status === 'starting'}
            <button
              type="button"
              disabled={pendingAction === 'stop'}
              onclick={() => void perform('stop')}>Stop sharing</button
            >
            {#if hostState.status === 'sharing'}
              <button type="button" disabled={busy} onclick={() => (confirmingReplace = true)}
                >Replace link</button
              >
            {/if}
          {:else}
            <button type="button" disabled={busy} onclick={() => void perform('start')}
              >Start sharing</button
            >
          {/if}
        </div>
        {#if confirmingReplace}
          <section class="replace-confirmation" aria-label="Confirm replacement">
            <h3>Replace the participant link?</h3>
            <p>The old link will stop working. Everyone must open the new link to rejoin.</p>
            <div class="actions">
              <button type="button" onclick={() => (confirmingReplace = false)}
                >Keep current link</button
              >
              <button type="button" onclick={() => void perform('replace')}
                >Replace and require rejoin</button
              >
            </div>
          </section>
        {/if}
      {/if}
    </div>
  </div>
{/if}

<style>
  .audience-backdrop {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0.75rem;
    background: #0008;
  }
  .audience-panel {
    width: 100%;
    max-width: 32rem;
    max-height: calc(100dvh - 1.5rem);
    overflow: auto;
    padding: 1rem;
    border: 1px solid rgb(var(--border));
    border-radius: 0.75rem;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    box-shadow: 0 1rem 3rem #0003;
    overflow-wrap: anywhere;
  }
  header,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
  }
  .actions {
    justify-content: flex-start;
    margin-top: 0.75rem;
  }
  h2 {
    font-size: 1.125rem;
    margin: 0;
  }
  h3 {
    font-size: 1rem;
    margin: 0;
  }
  p {
    margin: 0.75rem 0;
    font-size: 0.875rem;
    line-height: 1.5;
  }
  button {
    min-width: 44px;
    min-height: 44px;
    border: 1px solid rgb(var(--border));
    border-radius: 0.5rem;
    background: rgb(var(--surface-2));
    color: inherit;
    padding: 0.5rem 0.75rem;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible,
  textarea:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  .invite-tools img {
    display: block;
    width: min(100%, 22rem);
    height: auto;
    margin: 0.75rem auto;
    background: white;
  }
  label {
    display: block;
    margin-top: 0.75rem;
  }
  textarea {
    display: block;
    width: 100%;
    margin-top: 0.5rem;
    padding: 0.5rem;
    resize: vertical;
    overflow-wrap: anywhere;
    background: rgb(var(--surface));
    color: inherit;
    border: 1px solid rgb(var(--border));
  }
  .replace-confirmation {
    margin-top: 1rem;
    padding-top: 1rem;
    border-top: 1px solid rgb(var(--border));
  }
  @media (max-height: 32rem) {
    .audience-backdrop {
      align-items: flex-start;
    }
  }
</style>
