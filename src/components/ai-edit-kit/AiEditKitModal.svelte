<script lang="ts">
  import { getSetting } from '@/stores/settingsStore';
  import { onDestroy, tick } from 'svelte';
  import Button from '@/lib/ui/Button.svelte';
  import {
    aiEditKitZip,
    AI_EDIT_KIT_SCOPE,
    assertAiEditKitFingerprint,
    buildAiEditKit,
    type AiEditKit,
  } from '@/lib/aiEditKit';
  import {
    applyProtectedTransferPolicy,
    inspectProtectedTransferPolicy,
    type ProtectedTransferDisclosure,
  } from '@/lib/protectedTransferPolicy';
  import {
    readAiEditKitCopy,
    type AiEditKitCopyRecord,
    type AiEditKitCopySnapshot,
  } from '@/lib/aiEditKitCopyHistory';
  import {
    aiEditKitCopySize,
    buildAiEditKitFollowUp,
    createAiEditKitCopySnapshot,
  } from '@/lib/aiEditKitFollowUp';
  import { recordAiEditKitCopy } from '@/lib/storage';
  import type { Scenario } from '@/types/scenario';
  import type { AiEditKitMode } from './types';

  type ViewState = 'authorizing' | 'disclosure' | 'preparing' | 'ready' | 'unavailable' | 'failed';
  type TransferKind = 'copy' | 'download' | null;

  let {
    open = false,
    scenario = null,
    mode = 'standard',
    expectedFingerprint,
    restoreFocusTo = null,
    onclose,
  }: {
    open?: boolean;
    scenario?: Scenario | null;
    mode?: AiEditKitMode;
    expectedFingerprint?: string;
    restoreFocusTo?: HTMLElement | null;
    onclose?: () => void;
  } = $props();

  let panel = $state<HTMLElement | undefined>();
  let closeButton = $state<HTMLButtonElement | undefined>();
  let fallbackArea = $state<HTMLTextAreaElement | undefined>();
  let previousFocus: HTMLElement | null = null;

  let view = $state<ViewState>('authorizing');
  let kit = $state.raw<AiEditKit | null>(null);
  let transfer = $state<TransferKind>(null);
  let notice = $state('');
  let errorMessage = $state('');
  let clipboardFallback = $state('');
  let copyChoice = $state<'full' | 'follow-up'>('full');
  let copySnapshot = $state.raw<AiEditKitCopySnapshot | null>(null);
  let previousCopy = $state.raw<AiEditKitCopyRecord | undefined>(undefined);
  let disclosure = $state<ProtectedTransferDisclosure | null>(null);
  let disclosureResolver: ((confirmed: boolean) => void) | null = null;
  let protectedSource = $state(false);
  let requestNonce = 0;

  let activeScenario: Scenario | null = null;
  let activeExpectedFingerprint: string | undefined;
  let wasOpen = false;
  let destroyed = false;

  const transferPending = $derived(transfer !== null);
  const followUp = $derived(
    kit && copySnapshot ? buildAiEditKitFollowUp(kit, copySnapshot, previousCopy) : ''
  );
  const fullSize = $derived(sizeLabel(kit?.copyText ?? ''));
  const followUpSize = $derived(sizeLabel(followUp));

  function sizeLabel(text: string): string {
    const { characters, tokens } = aiEditKitCopySize(text);
    return `${characters.toLocaleString()} characters, about ${tokens.toLocaleString()} tokens`;
  }

  onDestroy(() => {
    destroyed = true;
    requestNonce += 1;
    disclosureResolver?.(false);
    disclosureResolver = null;
  });

  function modeDescription(value: AiEditKitMode): string {
    if (value === 'stale-refresh') {
      return 'Prepare fresh local context for the Scenario that is open now.';
    }
    if (value === 'next-turn') {
      return 'Prepare the next edit turn from the exact Scenario that was just applied and saved.';
    }
    return 'Package this owned local Scenario for an edit request you will send yourself.';
  }

  function resetSession(): void {
    requestNonce += 1;
    disclosureResolver?.(false);
    disclosureResolver = null;
    disclosure = null;
    protectedSource = false;
    kit = null;
    transfer = null;
    notice = '';
    errorMessage = '';
    clipboardFallback = '';
    copyChoice = 'full';
    copySnapshot = null;
    previousCopy = undefined;
    view = 'authorizing';
  }

  $effect(() => {
    const nextOpen = open;
    const nextScenario = scenario;
    const nextExpected = expectedFingerprint;

    if (!nextOpen) {
      wasOpen = false;
      activeScenario = null;
      activeExpectedFingerprint = undefined;
      return;
    }
    if (wasOpen && activeScenario === nextScenario && activeExpectedFingerprint === nextExpected) {
      return;
    }

    wasOpen = true;
    activeScenario = nextScenario;
    activeExpectedFingerprint = nextExpected;
    previousFocus =
      restoreFocusTo?.isConnected === true
        ? restoreFocusTo
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    resetSession();
    const nonce = requestNonce;
    if (!nextScenario) {
      view = 'failed';
      errorMessage = 'No local Scenario is available for this AI edit kit.';
      void focusForState();
      return;
    }
    void prepare(nextScenario, nextExpected, nonce);
  });

  async function focusForState(): Promise<void> {
    await tick();
    if (!open) return;
    if (view === 'disclosure') {
      panel?.querySelector<HTMLButtonElement>('[data-ai-edit-kit-disclosure-confirm]')?.focus();
    } else if (view === 'ready') {
      panel?.querySelector<HTMLButtonElement>('[data-ai-edit-kit-copy]')?.focus();
    } else closeButton?.focus();
  }

  function requestDisclosure(nextDisclosure: ProtectedTransferDisclosure): Promise<boolean> {
    disclosure = nextDisclosure;
    view = 'disclosure';
    notice = '';
    void focusForState();
    return new Promise<boolean>((resolve) => {
      disclosureResolver = resolve;
    });
  }

  function answerDisclosure(confirmed: boolean): void {
    const resolve = disclosureResolver;
    if (!resolve) return;
    disclosureResolver = null;
    disclosure = null;
    resolve(confirmed);
  }

  async function authorizeTransferPolicy(
    scenarioId: string,
    followUpOnly: boolean
  ): Promise<'ok' | 'cancelled' | 'unavailable'> {
    const result = await applyProtectedTransferPolicy({
      scenarioId,
      purpose: followUpOnly ? 'ai-edit-kit-follow-up' : 'ai-edit-kit',
      confirm: requestDisclosure,
      requireProtectedDisclosure: protectedSource,
    });
    if (!result.ok) {
      if (result.reason === 'cancelled') return 'cancelled';
      return 'unavailable';
    }
    return 'ok';
  }

  async function prepare(
    source: Scenario,
    expected: string | undefined,
    nonce: number
  ): Promise<void> {
    view = 'authorizing';
    notice =
      'Checking protected-source handling on this device. Nothing has been uploaded or copied.';
    const inspection = inspectProtectedTransferPolicy(source.id);
    if (nonce !== requestNonce || !open) return;
    if (!inspection.ok) {
      view = 'unavailable';
      notice = '';
      void focusForState();
      return;
    }
    protectedSource = inspection.protectedSource;

    view = 'preparing';
    notice = 'Preparing locally. Nothing has been uploaded or copied.';
    void focusForState();
    try {
      const ready = await buildAiEditKit(source, getSetting('markupParser'));
      if (nonce !== requestNonce || !open) return;
      if (expected) assertAiEditKitFingerprint(ready, expected);
      const snapshot = await createAiEditKitCopySnapshot(ready);
      if (nonce !== requestNonce || !open) return;
      copySnapshot = snapshot;
      previousCopy = readAiEditKitCopy(snapshot.scenarioId);
      copyChoice = previousCopy ? 'follow-up' : 'full';
      kit = ready;
      view = 'ready';
      notice =
        mode === 'next-turn'
          ? 'Next-turn context is ready. Nothing has been copied or downloaded.'
          : 'AI edit kit is ready. Nothing has been copied or downloaded.';
      void focusForState();
    } catch (error) {
      if (nonce !== requestNonce || !open) return;
      kit = null;
      view = 'failed';
      errorMessage =
        error instanceof Error ? error.message : 'The local AI edit kit could not be prepared.';
      notice = 'No partial kit was copied or downloaded.';
      void focusForState();
    }
  }

  async function focusTransferAction(kind: Exclude<TransferKind, null>): Promise<void> {
    await tick();
    if (!open || view !== 'ready') return;
    panel
      ?.querySelector<HTMLButtonElement>(
        kind === 'copy' ? '[data-ai-edit-kit-copy]' : '[data-ai-edit-kit-download]'
      )
      ?.focus();
  }

  async function authorizeTransfer(kind: Exclude<TransferKind, null>): Promise<boolean> {
    const ready = kit;
    if (!ready) return false;
    const nonce = requestNonce;
    const result = await authorizeTransferPolicy(
      ready.target.scenarioId,
      kind === 'copy' && copyChoice === 'follow-up'
    );
    if (destroyed || !open || nonce !== requestNonce) return false;
    if (result === 'ok') {
      view = 'ready';
      return true;
    }
    if (result === 'cancelled') {
      view = 'ready';
      notice = `${kind === 'copy' ? 'Copy' : 'Download'} cancelled. The prepared kit is still available.`;
      await focusTransferAction(kind);
      return false;
    }
    view = 'unavailable';
    notice = '';
    void focusForState();
    return false;
  }

  function finishCopy(snapshot: AiEditKitCopySnapshot): void {
    previousCopy = recordAiEditKitCopy(snapshot);
    notice = previousCopy
      ? 'Edit context copied.'
      : 'Edit context copied. This browser could not remember it for the next follow-up.';
  }

  async function copyContext(): Promise<void> {
    if (!kit || !copySnapshot || transferPending) return;
    const snapshot = copySnapshot;
    const text = copyChoice === 'full' ? kit.copyText : followUp;
    const nonce = requestNonce;
    transfer = 'copy';
    clipboardFallback = '';
    notice = 'Checking transfer permission locally…';
    try {
      if (!(await authorizeTransfer('copy'))) return;
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
        await navigator.clipboard.writeText(text);
      } catch {
        if (nonce !== requestNonce || !open || destroyed) return;
        clipboardFallback = text;
        notice = 'Clipboard access was denied. Select and copy the text below.';
        // Select in the same update that reveals the field, so it never appears unselected.
        await tick();
        if (nonce === requestNonce && open && !destroyed && clipboardFallback === text) {
          selectFallback();
        }
        return;
      }
      if (nonce === requestNonce && open && !destroyed) finishCopy(snapshot);
    } finally {
      if (nonce === requestNonce) {
        transfer = null;
        if (!clipboardFallback) void focusTransferAction('copy');
      }
    }
  }

  function copyFallback(event: ClipboardEvent): void {
    const area = fallbackArea;
    if (!event.clipboardData || !clipboardFallback || !area || !copySnapshot) return;
    const text = area.value.slice(area.selectionStart, area.selectionEnd);
    if (!text) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    // A protected copy authorization also expires after a manual clipboard transfer.
    if (text === clipboardFallback) finishCopy(copySnapshot);
    else notice = 'Only selected text was copied. Copy the entire kit to remember it.';
    clipboardFallback = '';
    void focusTransferAction('copy');
  }

  function chooseCopy(value: 'full' | 'follow-up'): void {
    if (copyChoice === value) return;
    if (clipboardFallback) notice = '';
    clipboardFallback = '';
    copyChoice = value;
  }

  function selectFallback(): void {
    fallbackArea?.focus();
    fallbackArea?.select();
    fallbackArea?.setSelectionRange(0, fallbackArea.value.length);
  }

  async function downloadKit(): Promise<void> {
    if (!kit || transferPending) return;
    transfer = 'download';
    clipboardFallback = '';
    notice = 'Checking transfer permission locally…';
    try {
      if (!(await authorizeTransfer('download'))) return;
      const bytes = aiEditKitZip(kit);
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      try {
        anchor.href = url;
        anchor.download = kit.filename;
        document.body.appendChild(anchor);
        anchor.click();
      } finally {
        anchor.remove();
        URL.revokeObjectURL(url);
      }
      notice = `Downloaded ${kit.filename}. The prepared kit remains available.`;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        notice = 'Download cancelled. The prepared kit is still available.';
      } else {
        notice = 'The edit-kit ZIP could not be downloaded. The prepared kit is still available.';
      }
    } finally {
      transfer = null;
      void focusTransferAction('download');
    }
  }

  function retry(): void {
    const source = scenario;
    if (!source) return;
    resetSession();
    const nonce = requestNonce;
    void prepare(source, expectedFingerprint, nonce);
  }

  function close(): void {
    if (transferPending) return;
    requestNonce += 1;
    disclosureResolver?.(false);
    disclosureResolver = null;
    onclose?.();
    queueMicrotask(() => {
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    });
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (transferPending) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' || !panel) return;

    const focusable = [
      ...panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ].filter(
      (element) =>
        element.tabIndex >= 0 &&
        (!(element instanceof HTMLInputElement) || element.type !== 'radio' || element.checked)
    );
    if (focusable.length === 0) return;
    const current = focusable.indexOf(document.activeElement as HTMLElement);
    const next = event.shiftKey
      ? current <= 0
        ? focusable.length - 1
        : current - 1
      : current < 0 || current === focusable.length - 1
        ? 0
        : current + 1;
    event.preventDefault();
    event.stopPropagation();
    focusable[next]?.focus();
  }
</script>

<svelte:window onkeydown={open ? handleKeydown : undefined} />

{#if open}
  <div
    class="fixed inset-0 z-[90] flex items-end justify-center bg-canvas/75 p-0 backdrop-blur-sm fine:items-center fine:p-6"
    role="dialog"
    aria-modal="true"
    aria-labelledby="ai-edit-kit-title"
    data-ai-edit-kit-modal
  >
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      aria-label="Close AI edit kit"
      tabindex="-1"
      onclick={close}
      disabled={transferPending}
    ></button>

    <section
      bind:this={panel}
      class="relative z-[91] flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-3xl fine:rounded-2xl"
    >
      <header class="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
        <span
          class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4 7h16M7 3v4m10-4v4M6 11h12v9H6zM9 15h6"
            />
          </svg>
        </span>
        <div class="min-w-0 flex-1">
          <h2 id="ai-edit-kit-title" class="text-base font-semibold text-fg">
            Prepare AI edit kit
          </h2>
          <p class="mt-1 text-xs leading-relaxed text-fg-muted">{modeDescription(mode)}</p>
        </div>
        <button
          bind:this={closeButton}
          type="button"
          aria-label="Close AI edit kit"
          title="Close (Esc)"
          onclick={close}
          disabled={transferPending}
          data-ai-edit-kit-close
          class="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg text-fg-faint transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          <svg
            class="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            aria-hidden="true"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18 18 6M6 6l12 12"
            />
          </svg>
        </button>
      </header>

      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
        {#if view === 'authorizing' || view === 'preparing'}
          <section class="rounded-xl border border-border bg-inset p-5" aria-busy="true">
            <h3 class="text-sm font-semibold text-fg">
              {view === 'authorizing' ? 'Checking local handling' : 'Preparing locally'}
            </h3>
            <p class="mt-2 text-sm leading-relaxed text-fg-muted">
              {view === 'authorizing'
                ? 'Cynario is checking this Scenario’s local protected-source record before creating plaintext context.'
                : 'Cynario is cloning, canonicalizing, hashing, indexing, and packaging this Scenario in memory.'}
            </p>
            <p class="mt-3 text-xs font-medium text-accent-strong">
              Nothing has been uploaded or copied.
            </p>
          </section>
        {:else if view === 'disclosure' && disclosure}
          <section
            class="rounded-xl border border-warning/40 bg-warning/[0.08] p-5"
            aria-labelledby="ai-edit-kit-disclosure-title"
            data-ai-edit-kit-disclosure
          >
            <h3 id="ai-edit-kit-disclosure-title" class="text-sm font-semibold text-fg">
              {disclosure.title}
            </h3>
            <p class="mt-2 text-sm leading-relaxed text-fg-muted">{disclosure.message}</p>
            <p class="mt-3 text-xs text-fg-faint">
              This decision authorizes only the current {transfer === 'copy' ? 'copy' : 'download'}.
              Cancelling keeps the locally prepared kit available and performs no transfer. A later
              transfer requires a new decision.
            </p>
            <div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                class="min-h-11 w-full sm:w-auto"
                variant="secondary"
                onclick={() => answerDisclosure(false)}
                data-ai-edit-kit-disclosure-cancel>Cancel</Button
              >
              <Button
                class="min-h-11 w-full sm:w-auto"
                variant="primary"
                onclick={() => answerDisclosure(true)}
                data-ai-edit-kit-disclosure-confirm>{disclosure.confirmLabel}</Button
              >
            </div>
          </section>
        {:else if view === 'unavailable'}
          <section
            class="rounded-xl border border-failure/35 bg-failure/[0.07] p-5"
            role="alert"
            data-ai-edit-kit-unavailable
          >
            <h3 class="text-sm font-semibold text-fg">AI edit kit is unavailable</h3>
            <p class="mt-2 text-sm leading-relaxed text-failure">
              AI edit kit is unavailable because protected-source handling could not be checked.
              Nothing was copied or downloaded, and the Scenario was not changed.
            </p>
          </section>
        {:else if view === 'failed'}
          <section
            class="rounded-xl border border-failure/35 bg-failure/[0.07] p-5"
            role="alert"
            data-ai-edit-kit-failure
          >
            <h3 class="text-sm font-semibold text-fg">The AI edit kit could not be prepared</h3>
            <p class="mt-2 break-words text-sm leading-relaxed text-failure">{errorMessage}</p>
            <p class="mt-2 text-xs text-fg-muted">No partial files were copied or downloaded.</p>
          </section>
        {:else if view === 'ready' && kit}
          <div class="space-y-4" data-ai-edit-kit-ready>
            <fieldset disabled={transferPending} class="min-w-0" data-ai-edit-kit-copy-options>
              <legend class="text-sm font-semibold text-fg">What would you like to copy?</legend>
              <p class="mt-1 text-xs leading-relaxed text-fg-muted" data-ai-edit-kit-copy-history>
                {#if previousCopy}
                  Last copied on this browser: <time
                    datetime={new Date(previousCopy.copiedAt).toISOString()}
                    >{new Date(previousCopy.copiedAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}</time
                  >. Use the full kit if the conversation has an older copy.
                {:else}
                  No previous copy recorded on this browser. Start with the full kit unless the
                  conversation already has this exact Scenario.
                {/if}
              </p>
              <div class="mt-3 grid gap-2 sm:grid-cols-2">
                {#each ['full', 'follow-up'] as const as value (value)}
                  <label class="relative block min-w-0 cursor-pointer">
                    <input
                      type="radio"
                      name="ai-edit-kit-copy-choice"
                      {value}
                      checked={copyChoice === value}
                      onchange={() => chooseCopy(value)}
                      class="peer sr-only opacity-0"
                      data-ai-edit-kit-option={value}
                    />
                    <span
                      class="flex h-full min-h-11 gap-3 rounded-xl border border-border bg-surface px-3 py-3 peer-checked:border-accent peer-checked:bg-accent/[0.08] peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-disabled:cursor-not-allowed peer-disabled:opacity-60"
                    >
                      <svg
                        class="mt-0.5 h-5 w-5 shrink-0 text-accent-strong"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        {#if value === 'full'}
                          <path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6" />
                        {:else}
                          <path
                            d="M20 11.5a7 7 0 0 1-7 7H5l1.5-3A7 7 0 1 1 20 11.5ZM9 11.5h7m-3-3 3 3-3 3"
                          />
                        {/if}
                      </svg>
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm font-semibold text-fg"
                          >{value === 'full' ? 'Full kit' : 'Follow-up only'}</span
                        >
                        <span class="mt-0.5 block text-xs text-fg-muted"
                          >{value === 'full'
                            ? 'New conversation'
                            : 'This conversation already has the Scenario'}</span
                        >
                        <span
                          class="mt-1.5 block text-xs tabular-nums text-fg-muted"
                          data-ai-edit-kit-size={value}
                          >{value === 'full' ? fullSize : followUpSize}</span
                        >
                      </span>
                      <span
                        class="mt-1 h-3.5 w-3.5 shrink-0 rounded-full border"
                        class:border-border-strong={copyChoice !== value}
                        class:border-accent={copyChoice === value}
                        class:bg-accent={copyChoice === value}
                        aria-hidden="true"
                      ></span>
                    </span>
                  </label>
                {/each}
              </div>
              {#if protectedSource}
                <p class="mt-3 text-xs font-medium text-warning" data-ai-edit-kit-protected>
                  Protected source. Each copy or download requires a fresh confirmation.
                </p>
              {/if}
            </fieldset>

            <section class="rounded-xl border border-success/35 bg-success/[0.07] p-4">
              <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0">
                  <h3 class="break-words text-sm font-semibold text-fg">
                    {kit.scenario.meta.title}
                  </h3>
                  <p class="mt-1 text-xs text-fg-muted">
                    Local AI edit context is ready for an explicit transfer.
                  </p>
                </div>
                <span
                  class="rounded-full border border-success/30 px-2.5 py-1 text-[11px] font-semibold text-success"
                  >Ready</span
                >
              </div>
              <dl class="mt-4 grid gap-3 text-xs sm:grid-cols-2">
                <div>
                  <dt class="font-semibold text-fg-faint">App-assigned Scenario ID</dt>
                  <dd class="mt-1 break-all font-mono text-fg" data-ai-edit-kit-scenario-id>
                    {kit.target.scenarioId}
                  </dd>
                </div>
                <div>
                  <dt class="font-semibold text-fg-faint">Schema</dt>
                  <dd class="mt-1 font-mono text-fg">{kit.target.schemaVersion}</dd>
                </div>
                <div class="sm:col-span-2">
                  <dt class="font-semibold text-fg-faint">Exact content fingerprint</dt>
                  <dd class="mt-1 break-all font-mono text-fg" data-ai-edit-kit-fingerprint>
                    {kit.target.baseFingerprint}
                  </dd>
                </div>
              </dl>
              <dl class="mt-4 grid grid-cols-3 gap-2" aria-label="AI edit-kit structural counts">
                <div class="rounded-lg bg-surface-2 px-3 py-2.5 text-center">
                  <dt class="text-[11px] text-fg-muted">Scenes</dt>
                  <dd class="mt-0.5 text-lg font-semibold tabular-nums text-fg">
                    {kit.summary.scenes}
                  </dd>
                </div>
                <div class="rounded-lg bg-surface-2 px-3 py-2.5 text-center">
                  <dt class="text-[11px] text-fg-muted">Outputs</dt>
                  <dd class="mt-0.5 text-lg font-semibold tabular-nums text-fg">
                    {kit.summary.outputs}
                  </dd>
                </div>
                <div class="rounded-lg bg-surface-2 px-3 py-2.5 text-center">
                  <dt class="text-[11px] text-fg-muted">Paths</dt>
                  <dd class="mt-0.5 text-lg font-semibold tabular-nums text-fg">
                    {kit.summary.paths}
                  </dd>
                </div>
              </dl>
            </section>

            <section
              class="rounded-xl border border-border p-4"
              aria-labelledby="ai-edit-kit-included"
            >
              <h3 id="ai-edit-kit-included" class="text-sm font-semibold text-fg">
                What leaves Cynario when you copy
              </h3>
              <ul class="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-fg-muted">
                <li>
                  <strong>Both:</strong> Exact target fingerprint, entity coordinates and change-set instructions.
                </li>
                <li>
                  <strong>Full kit and ZIP:</strong> The complete plaintext Scenario, authored asset references,
                  schemas and a change-set example.
                </li>
                <li>
                  <strong>Follow-up:</strong> Current IDs and labels, plus a summary of structural changes
                  if this browser remembers a previous copy. No Scene prose or full schemas.
                </li>
              </ul>
              <div class="mt-4 border-t border-border pt-4">
                <h4 class="text-sm font-semibold text-fg">Excluded</h4>
                <p class="mt-2 text-xs leading-relaxed text-fg-muted">
                  Asset binary bytes; provenance and Marketplace sidecars; play logs, current runs,
                  runtime responses, learner answers or captures, and result evidence;
                  browser-storage contents; provider settings, chat history, credentials read from
                  the app or browser; and unrelated local data.
                </p>
              </div>
              <p
                class="mt-4 rounded-lg border border-warning/35 bg-warning/[0.07] px-3 py-2.5 text-xs leading-relaxed text-warning"
              >
                The full kit includes sensitive authored text and secret-bearing URLs as written.
                Follow-up labels can also contain sensitive text. Cynario does not scan or redact
                content.
              </p>
            </section>

            <details class="rounded-xl border border-border bg-inset/40" data-ai-edit-kit-scope>
              <summary
                class="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold text-fg marker:text-fg-faint"
              >
                What this kit can do
              </summary>
              <div class="space-y-3 border-t border-border p-4">
                <div>
                  <h4 class="text-xs font-semibold text-fg">Returned change sets can</h4>
                  <ul
                    class="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-fg-muted"
                    data-ai-edit-kit-scope-can
                  >
                    {#each AI_EDIT_KIT_SCOPE.can as item (item)}
                      <li>{item}</li>
                    {/each}
                  </ul>
                </div>
                <div>
                  <h4 class="text-xs font-semibold text-fg">They cannot</h4>
                  <ul
                    class="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-fg-muted"
                    data-ai-edit-kit-scope-cannot
                  >
                    {#each AI_EDIT_KIT_SCOPE.cannot as item (item)}
                      <li>{item}</li>
                    {/each}
                  </ul>
                </div>
                <p class="text-xs leading-relaxed text-fg-muted">{AI_EDIT_KIT_SCOPE.otherwise}</p>
              </div>
            </details>

            {#if clipboardFallback}
              <section
                class="rounded-xl border border-warning/35 bg-warning/[0.07] p-4"
                aria-labelledby="ai-edit-kit-copy-fallback-title"
                data-ai-edit-kit-copy-fallback
              >
                <h3 id="ai-edit-kit-copy-fallback-title" class="text-sm font-semibold text-fg">
                  Copy the selected payload manually
                </h3>
                <p class="mt-1 text-xs text-fg-muted">
                  Clipboard access was denied. This field contains the entire selected payload.
                </p>
                <textarea
                  bind:this={fallbackArea}
                  readonly
                  value={clipboardFallback}
                  oncopy={copyFallback}
                  rows="12"
                  aria-label="Selected AI edit context"
                  data-ai-edit-kit-fallback
                  class="mt-3 w-full resize-y rounded-lg border border-border-strong bg-inset p-3 font-mono text-[11px] leading-relaxed text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                ></textarea>
                <Button
                  class="mt-2 min-h-11 w-full sm:w-auto"
                  variant="secondary"
                  onclick={selectFallback}
                  data-ai-edit-kit-select-all>Select all</Button
                >
              </section>
            {/if}
          </div>
        {/if}
      </div>

      <footer
        class="grid shrink-0 grid-cols-2 gap-2 border-t border-border bg-inset/50 px-5 py-4 sm:flex sm:items-center"
      >
        <p
          class="col-span-2 min-w-0 flex-1 text-xs text-fg-muted"
          role="status"
          aria-live="polite"
          data-ai-edit-kit-status
        >
          {notice || 'Opening this modal does not upload, copy, download, or change the Scenario.'}
        </p>
        {#if view === 'ready' && kit}
          <Button
            class="min-h-11 w-full sm:w-auto"
            variant="primary"
            onclick={copyContext}
            disabled={transferPending}
            data-ai-edit-kit-copy
            >{transfer === 'copy'
              ? 'Copying…'
              : copyChoice === 'full'
                ? 'Copy full kit'
                : 'Copy follow-up'}</Button
          >
          <Button
            class="min-h-11 w-full sm:w-auto"
            variant="secondary"
            onclick={downloadKit}
            disabled={transferPending}
            data-ai-edit-kit-download
            >{transfer === 'download' ? 'Downloading…' : 'Download full ZIP'}</Button
          >
        {:else if view === 'unavailable' || view === 'failed'}
          <Button class="min-h-11 w-full sm:w-auto" variant="secondary" onclick={close}
            >Close</Button
          >
          <Button
            class="min-h-11 w-full sm:w-auto"
            variant="primary"
            onclick={retry}
            data-ai-edit-kit-retry>Retry</Button
          >
        {:else if view !== 'disclosure'}
          <Button class="min-h-11 w-full sm:w-auto" variant="secondary" onclick={close}
            >Cancel</Button
          >
        {/if}
      </footer>
    </section>
  </div>
{/if}
