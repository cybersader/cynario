<script lang="ts">
  // Intent-gateway Share (owner-decided 2026-08-02, after the 3-option design
  // pass). Snapshot sharing and live collaboration are deliberately different
  // capabilities, so the modal separates live edits, nearby QR copies, and
  // self-contained links or files instead of stacking every
  // affordance at once. The gateway exists only when there is a real choice:
  // an already-open session (or an avatar-focused open) skips straight to the
  // Live screen, Excalidraw-style.
  //
  // The encrypted `/shared` link remains self-contained; a live session gets a
  // short random `/live` room capability and receives Scenario state from a
  // ready peer. Neither fragment is sent to Cynario's web host. Building the
  // encrypted snapshot (and its protected-source disclosure prompt) now runs
  // only when the copy screen is entered — opening Share for a live session
  // no longer encrypts anything.
  //
  // The QR inversion is fixed here: the LIVE link — the one you project on a
  // room screen — gets the primary QR, and every QR can be tapped fullscreen
  // so a phone can actually scan it.
  import { Button, Badge, IconButton } from '@/lib/ui';
  import { buildShareLink, type BuiltShareLink } from '@/lib/shareLink';
  import { buildLiveInvite, type BuiltLiveInvite } from '@/lib/liveInvite';
  import { downloadScenario } from '@/lib/storage';
  import { getScenarioProvenance } from '@/lib/scenarioProvenance';
  import { activeConfirm, confirmAction } from '@/stores/confirmStore';
  import type { Scenario } from '@/types/scenario';
  import QRCode from 'qrcode';
  import ParticipantRoster from './ParticipantRoster.svelte';
  import HandoffSender from './HandoffSender.svelte';
  import {
    startLiveSession,
    endLiveSession,
    liveSessionStatus,
    liveSessionError,
    liveSessionPeerCount,
    isLiveSessionActive,
  } from '@/lib/p2p/liveSession';

  let {
    open = false,
    scenario,
    focusedParticipantId = null,
    onclose,
  }: {
    open?: boolean;
    scenario: Scenario | null;
    focusedParticipantId?: string | null;
    onclose?: () => void;
  } = $props();

  type View = 'gateway' | 'live' | 'copy' | 'qr';
  let view = $state<View>('gateway');

  type Phase = 'idle' | 'building' | 'ready' | 'error';
  let phase = $state<Phase>('idle');
  let link = $state<BuiltShareLink | null>(null);
  let qrDataUrl = $state<string | null>(null);
  let copied = $state(false);
  let copyError = $state('');
  let buildError = $state('');
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let disclosureGrantedScenarioId: string | null = null;

  // Live-session state. `liveLink` is DELIBERATELY not reset when the modal
  // closes/reopens (this component instance persists — see the parent's
  // always-mounted `<ShareModal>` usage) so a session already in progress
  // keeps showing the SAME link that peers actually joined with, rather than
  // silently rotating the room out from under them.
  let liveLink = $state<BuiltLiveInvite | null>(null);
  let liveQrDataUrl = $state<string | null>(null);
  let startingLive = $state(false);
  let liveBuildError = $state('');
  let liveCopied = $state(false);
  let liveCopyError = $state('');
  let liveCopiedTimer: ReturnType<typeof setTimeout> | undefined;

  // Fullscreen QR overlay — the "project it on a screen / actually scannable
  // by a phone" affordance. Holds the data URL currently enlarged.
  let fullscreenQr = $state<{ src: string; label: string } | null>(null);

  let liveSessionOpen = $derived(
    $liveSessionStatus === 'connected' ||
      $liveSessionStatus === 'alone-in-session' ||
      $liveSessionStatus === 'reconnecting' ||
      $liveSessionStatus === 'connecting'
  );

  async function allowProtectedDisclosure(source = scenario): Promise<boolean> {
    if (!source || !getScenarioProvenance(source.id)) return true;
    if (disclosureGrantedScenarioId === source.id) return true;
    const allowed = await confirmAction({
      title: 'Share this protected-source scenario?',
      message:
        'This creates a new transferable copy outside the original protected source. Anyone with the resulting link can decrypt and redistribute it. Only continue if you are allowed to disclose the content.',
      confirmLabel: 'Create transferable copy',
    });
    if (allowed && open && scenario?.id === source.id) disclosureGrantedScenarioId = source.id;
    return allowed;
  }

  async function startLive() {
    if (!scenario || isLiveSessionActive()) {
      return;
    }
    if (!(await allowProtectedDisclosure())) return;
    startingLive = true;
    liveBuildError = '';
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://cynar.io';
      const built = buildLiveInvite(origin);
      await startLiveSession(built.capability);
      liveLink = built;
    } catch (e) {
      liveBuildError = e instanceof Error ? e.message : 'Could not start a live session.';
    } finally {
      startingLive = false;
    }
  }

  async function endLive() {
    await endLiveSession();
  }

  async function build() {
    if (!scenario) return;
    if (!(await allowProtectedDisclosure())) {
      phase = 'error';
      buildError = 'Protected-source content stays excluded until you explicitly allow a new copy.';
      return;
    }
    phase = 'building';
    buildError = '';
    qrDataUrl = null;
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://cynar.io';
      const built = await buildShareLink(scenario, origin);
      link = built;
      phase = 'ready';
      if (built.qrEligible) {
        try {
          qrDataUrl = await QRCode.toDataURL(built.url, {
            errorCorrectionLevel: 'M',
            margin: 1,
            width: 512,
          });
        } catch {
          // QR rendering is a nice-to-have — copy link / export still work.
          qrDataUrl = null;
        }
      }
    } catch (e) {
      phase = 'error';
      buildError = e instanceof Error ? e.message : 'Could not encrypt this scenario.';
    }
  }

  function enterLive() {
    view = 'live';
  }

  function enterQr() {
    exportMessage = '';
    view = 'qr';
  }

  function enterCopy() {
    view = 'copy';
    // Re-encrypts fresh on each entry so the link always reflects the current
    // content (no stale copies).
    copied = false;
    copyError = '';
    void build();
  }

  function backToGateway() {
    view = 'gateway';
  }

  // Skip the gateway when it has no real choice to offer: a session already
  // open (or an avatar-focused open targeting the roster) lands directly on
  // the Live screen.
  $effect(() => {
    if (open) {
      view = isLiveSessionActive() || focusedParticipantId ? 'live' : 'gateway';
      fullscreenQr = null;
    }
    return () => {
      clearTimeout(copiedTimer);
      clearTimeout(liveCopiedTimer);
    };
  });

  // The live-link QR renders whenever a session link exists — it is the
  // primary element of the Live screen.
  $effect(() => {
    const url = liveLink?.url;
    if (!url) {
      liveQrDataUrl = null;
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 1, width: 512 })
      .then((dataUrl) => {
        if (!cancelled) liveQrDataUrl = dataUrl;
      })
      .catch(() => {
        if (!cancelled) liveQrDataUrl = null;
      });
    return () => {
      cancelled = true;
    };
  });

  async function copyLink() {
    if (!link) return;
    copyError = '';
    try {
      await navigator.clipboard.writeText(link.url);
      copied = true;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => (copied = false), 2000);
    } catch {
      copyError = "Couldn't copy automatically. Select the link text and copy it manually.";
    }
  }

  async function copyLiveLink() {
    if (!liveLink) return;
    liveCopyError = '';
    try {
      await navigator.clipboard.writeText(liveLink.url);
      liveCopied = true;
      clearTimeout(liveCopiedTimer);
      liveCopiedTimer = setTimeout(() => (liveCopied = false), 2000);
    } catch {
      liveCopyError = "Couldn't copy automatically. Select the link text and copy it manually.";
    }
  }

  let exporting = $state(false);
  let exportMessage = $state('');
  async function handleExportFile() {
    if (!scenario || exporting) return;
    exporting = true;
    exportMessage = '';
    try {
      if (!(await allowProtectedDisclosure())) {
        exportMessage = 'Export cancelled.';
        return;
      }
      const outcome = await downloadScenario(scenario, {
        allowProtectedDisclosure: !!getScenarioProvenance(scenario.id),
      });
      exportMessage = outcome === 'cancelled' ? 'Export cancelled.' : 'Scenario downloaded.';
    } catch {
      exportMessage = 'The Scenario could not be exported. It remains stored in this browser.';
    } finally {
      exporting = false;
    }
  }

  function close() {
    disclosureGrantedScenarioId = null;
    fullscreenQr = null;
    onclose?.();
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape' || $activeConfirm) return;
    if (fullscreenQr) {
      fullscreenQr = null;
      return;
    }
    close();
  }

  function formatBytes(chars: number): string {
    // Fragment is base64url text; ~4 chars encode 3 raw bytes.
    const bytes = Math.round((chars * 3) / 4);
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />

{#if open && view === 'qr' && scenario}
  {#key scenario.id}
    <HandoffSender
      {scenario}
      allowDisclosure={allowProtectedDisclosure}
      onback={backToGateway}
      onclose={close}
      onlink={enterCopy}
      onfile={handleExportFile}
      {exporting}
      fileMessage={exportMessage}
    />
  {/key}
{:else if open}
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center overflow-y-auto bg-canvas/70 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Share this scenario"
  >
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      tabindex="-1"
      aria-hidden="true"
      onclick={close}
    ></button>

    <div
      class="relative z-[81] flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-lg fine:rounded-2xl"
    >
      <!-- Header -->
      <header class="flex items-center gap-2 border-b border-border px-5 py-4">
        {#if view !== 'gateway'}
          <IconButton
            size="md"
            class="-ml-2 flex-none !h-11 !w-11"
            aria-label="Back to share options"
            title="Back"
            onclick={backToGateway}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </IconButton>
        {/if}
        <h2 class="min-w-0 flex-1 text-base font-semibold text-fg">
          {#if view === 'live'}
            Work on this together
          {:else if view === 'copy'}
            Send someone a copy
          {:else}
            Share
          {/if}
        </h2>
        <IconButton
          size="md"
          class="-mr-2 flex-none !h-11 !w-11"
          aria-label="Close share dialog"
          title="Close (Esc)"
          onclick={close}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-5 w-5"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </IconButton>
      </header>

      <div class="space-y-5 overflow-y-auto px-5 py-5">
        {#if view === 'gateway'}
          <button
            type="button"
            onclick={enterLive}
            class="flex min-h-[72px] w-full items-center gap-4 rounded-xl border border-border-strong bg-inset px-5 py-4 text-left transition-colors hover:border-accent hover:bg-surface-2"
          >
            <span
              class="grid h-11 w-11 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
              aria-hidden="true"
            >
              <svg
                class="h-6 w-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                stroke-width="2"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"
                /><circle cx="9" cy="7" r="4" /><path
                  stroke-linecap="round"
                  d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"
                />
              </svg>
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-fg">Work on this together, live</span>
              <span class="block text-xs text-fg-muted">Everyone edits the same scenario</span>
            </span>
          </button>

          <button
            type="button"
            onclick={enterQr}
            class="flex min-h-[72px] w-full items-center gap-4 rounded-xl border border-border-strong bg-inset px-5 py-4 text-left transition-colors hover:border-accent hover:bg-surface-2"
          >
            <span
              class="grid h-11 w-11 flex-none place-items-center rounded-xl bg-accent/12 text-accent-strong"
              aria-hidden="true"
            >
              <svg
                class="h-6 w-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                stroke-width="2"
              >
                <rect x="3" y="3" width="7" height="7" rx="1" /><rect
                  x="14"
                  y="3"
                  width="7"
                  height="7"
                  rx="1"
                />
                <rect x="3" y="14" width="7" height="7" rx="1" /><path
                  d="M14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z"
                />
              </svg>
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-fg">Share by QR code</span>
              <span class="block text-xs text-fg-muted"
                >A nearby phone scans it and saves its own copy</span
              >
            </span>
          </button>

          <button
            type="button"
            onclick={enterCopy}
            class="flex min-h-[72px] w-full items-center gap-4 rounded-xl border border-border-strong bg-inset px-5 py-4 text-left transition-colors hover:border-accent hover:bg-surface-2"
          >
            <span
              class="grid h-11 w-11 flex-none place-items-center rounded-xl bg-surface-2 text-fg-muted"
              aria-hidden="true"
            >
              <svg
                class="h-6 w-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                stroke-width="2"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"
                />
              </svg>
            </span>
            <span class="min-w-0">
              <span class="block text-sm font-semibold text-fg">Send someone a copy</span>
              <span class="block text-xs text-fg-muted"
                >Encrypted link or file, for anyone, anywhere</span
              >
            </span>
          </button>
        {:else if view === 'live'}
          {#if liveSessionOpen}
            <!-- Active session: status, QR first, then link, roster, end. -->
            <div class="flex items-center justify-between gap-2">
              {#if $liveSessionStatus === 'connected'}
                <Badge tone="success">
                  <span class="mr-1 inline-block h-1.5 w-1.5 rounded-full bg-success"></span>
                  Live
                </Badge>
              {:else if $liveSessionStatus === 'alone-in-session'}
                <Badge tone="neutral">Session open</Badge>
              {:else if $liveSessionStatus === 'reconnecting'}
                <Badge tone="warning">Reconnecting…</Badge>
              {:else if $liveSessionStatus === 'connecting'}
                <Badge tone="warning">Connecting…</Badge>
              {/if}
              <span class="text-xs text-fg-muted">
                {#if $liveSessionStatus === 'reconnecting'}
                  Reconnecting: the session hasn't ended; edits sync when it's back.
                {:else if $liveSessionPeerCount > 0}
                  {$liveSessionPeerCount}
                  {$liveSessionPeerCount === 1 ? 'other person here' : 'other people here'}
                {:else}
                  No one else here yet
                {/if}
              </span>
            </div>

            {#if liveLink}
              {#if liveQrDataUrl}
                <button
                  type="button"
                  class="mx-auto block rounded-2xl border border-border bg-white p-3 transition-shadow hover:shadow-lg focus:outline-none focus:ring-2 focus:ring-accent"
                  aria-label="Show live session QR code fullscreen"
                  title="Tap to enlarge"
                  onclick={() =>
                    (fullscreenQr = { src: liveQrDataUrl!, label: 'Live session QR code' })}
                >
                  <img
                    src={liveQrDataUrl}
                    alt="QR code for the live session link"
                    width="224"
                    height="224"
                    class="h-56 w-56"
                  />
                </button>
              {/if}

              <div class="flex items-stretch gap-2">
                <input
                  type="text"
                  readonly
                  value={liveLink.url}
                  onclick={(e) => e.currentTarget.select()}
                  aria-label="Live session link"
                  class="min-w-0 flex-1 truncate rounded-lg border border-border-strong bg-inset px-3 py-2.5 font-mono text-xs text-fg-muted focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <button
                  type="button"
                  onclick={copyLiveLink}
                  aria-label="Copy live session link"
                  class="flex h-11 min-w-[5.5rem] flex-none items-center justify-center rounded-lg px-3 text-xs font-semibold transition-colors {liveCopied
                    ? 'bg-success/15 text-success'
                    : 'bg-accent text-accent-fg hover:bg-accent-strong'}"
                >
                  {liveCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
              {#if liveCopyError}
                <p class="text-xs text-failure">{liveCopyError}</p>
              {/if}
            {/if}

            <ParticipantRoster {focusedParticipantId} />

            <Button variant="danger" size="sm" class="min-h-11 border-failure/30" onclick={endLive}>
              End live session
            </Button>
          {:else}
            <!-- No session yet: one action, roster below (Share always lists
                 participants by name — the e917368 contract). -->
            <div class="flex flex-col items-center gap-3 py-6">
              <Button
                variant="primary"
                class="min-h-11"
                disabled={startingLive}
                onclick={startLive}
              >
                {startingLive ? 'Starting…' : 'Start live session'}
              </Button>
              {#if $liveSessionStatus === 'error' && $liveSessionError}
                <p class="text-xs text-failure">{$liveSessionError}</p>
              {/if}
              {#if liveBuildError}
                <p class="text-xs text-failure">{liveBuildError}</p>
              {/if}
            </div>
            <ParticipantRoster {focusedParticipantId} />
          {/if}
        {:else if view === 'copy'}
          {#if phase === 'building'}
            <div class="flex items-center gap-3 rounded-xl border border-border bg-inset px-4 py-6">
              <svg class="h-5 w-5 animate-spin text-accent" fill="none" viewBox="0 0 24 24">
                <circle
                  class="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  stroke-width="4"
                ></circle>
                <path
                  class="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              <span class="text-sm text-fg-muted">Encrypting…</span>
            </div>
          {:else if phase === 'error'}
            <div
              class="flex items-start gap-3 rounded-xl border border-failure/30 bg-failure/[0.06] px-4 py-3.5"
            >
              <span class="mt-0.5 flex-none text-failure" aria-hidden="true">
                <svg
                  class="h-5 w-5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M10.3 4l-7 12a2 2 0 001.7 3h14a2 2 0 001.7-3l-7-12a2 2 0 00-3.4 0z"
                  /><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01" />
                </svg>
              </span>
              <div class="min-w-0">
                <div class="text-sm font-semibold text-fg">Couldn't build a share link</div>
                <p class="mt-1 text-xs leading-relaxed text-fg-muted">{buildError}</p>
                <Button variant="secondary" size="sm" class="mt-3" onclick={() => void build()}>
                  Try again
                </Button>
              </div>
            </div>
          {:else if phase === 'ready' && link}
            <!-- Link + copy -->
            <div class="flex items-stretch gap-2">
              <input
                type="text"
                readonly
                value={link.url}
                onclick={(e) => e.currentTarget.select()}
                aria-label="Encrypted share link"
                class="min-w-0 flex-1 truncate rounded-lg border border-border-strong bg-inset px-3 py-2.5 font-mono text-xs text-fg-muted focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <button
                type="button"
                onclick={copyLink}
                class="flex h-11 min-w-[5.5rem] flex-none items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors {copied
                  ? 'bg-success/15 text-success'
                  : 'bg-accent text-accent-fg hover:bg-accent-strong'}"
              >
                {#if copied}
                  <svg
                    class="h-4 w-4"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    stroke-width="2.5"
                    ><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" /></svg
                  >
                  Copied
                {:else}
                  Copy
                {/if}
              </button>
            </div>
            {#if exportMessage}<p role="status" class="text-xs text-fg-muted">
                {exportMessage}
              </p>{/if}
            {#if copyError}
              <p class="text-xs text-failure">{copyError}</p>
            {/if}

            <!-- File download + on-demand QR, one row -->
            <div class="flex items-stretch gap-2">
              <button
                type="button"
                onclick={handleExportFile}
                class="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 rounded-xl border border-dashed border-border-strong bg-inset px-4 py-3 text-left transition-colors hover:border-accent hover:bg-surface-2"
              >
                <span
                  class="grid h-9 w-9 flex-none place-items-center rounded-lg bg-surface-2 text-fg-muted"
                  aria-hidden="true"
                >
                  <svg
                    class="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    stroke-width="2"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1M16 8l-4-4m0 0L8 8m4-4v12"
                    />
                  </svg>
                </span>
                <span class="min-w-0">
                  <span class="block truncate text-sm font-medium text-fg">
                    Download as a .cynario file
                  </span>
                </span>
              </button>
              {#if link.qrEligible && qrDataUrl}
                <button
                  type="button"
                  onclick={() =>
                    (fullscreenQr = { src: qrDataUrl!, label: 'Encrypted share link QR code' })}
                  aria-label="Show QR code for this link"
                  title="QR code"
                  class="grid min-h-[44px] w-14 flex-none place-items-center rounded-xl border border-border-strong bg-inset text-fg-muted transition-colors hover:border-accent hover:bg-surface-2 hover:text-fg"
                >
                  <svg
                    class="h-6 w-6"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    stroke-width="1.8"
                    aria-hidden="true"
                  >
                    <rect x="4" y="4" width="6" height="6" rx="1" /><rect
                      x="14"
                      y="4"
                      width="6"
                      height="6"
                      rx="1"
                    /><rect x="4" y="14" width="6" height="6" rx="1" /><path
                      d="M14 14h2v2h-2zM18 14h2v2h-2zM14 18h2v2h-2zM18 18h2v2h-2z"
                    />
                  </svg>
                </button>
              {/if}
            </div>

            <!-- Security detail lives behind a reveal, not baked into the surface. -->
            <details class="group">
              <summary
                class="cursor-pointer select-none text-[11px] font-semibold text-fg-faint transition-colors hover:text-fg-muted"
              >
                How this link works
              </summary>
              <p class="mt-2 text-[11px] leading-relaxed text-fg-faint">
                The scenario and its decryption key both live in the part of this link after
                <code class="rounded bg-surface-2 px-1">#</code>: a browser never sends that part to
                any server, so no one but the person you send it to can read it. (~{formatBytes(
                  link.fragmentLength
                )}
                , there's nowhere this is stored; the link only works as long as you keep it.)
                {#if !link.qrEligible}
                  This scenario is too large for a reliably scannable QR code. Use the link or file
                  instead.
                {/if}
              </p>
            </details>
          {/if}
        {/if}
      </div>

      <footer
        class="hidden items-center gap-1.5 border-t border-border bg-inset/50 px-5 py-3 text-[11px] text-fg-faint sm:flex"
      >
        <svg
          class="h-3.5 w-3.5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          stroke-width="2"
          aria-hidden="true"
        >
          <rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" />
        </svg>
        Nothing is uploaded anywhere
      </footer>
    </div>

    {#if fullscreenQr}
      <!-- Fullscreen QR — big enough for a phone across a room. Click anywhere
           or press Escape to dismiss. -->
      <button
        type="button"
        class="fixed inset-0 z-[90] grid cursor-zoom-out place-items-center bg-white"
        aria-label="Close fullscreen QR code"
        onclick={() => (fullscreenQr = null)}
      >
        <img
          src={fullscreenQr.src}
          alt={fullscreenQr.label}
          class="h-[min(80vw,80vh)] w-[min(80vw,80vh)]"
        />
      </button>
    {/if}
  </div>
{/if}
