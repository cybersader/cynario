<script lang="ts">
  import { getSetting } from '@/stores/settingsStore';
  import { get } from 'svelte/store';
  import { tick } from 'svelte';
  import ReviewedFields from './ReviewedFields.svelte';
  import Button from '@/lib/ui/Button.svelte';
  import { blocksScenarioChangeCommit, liveSessionStatus } from '@/lib/p2p/liveSessionState';
  import {
    parseScenarioChangeFiles,
    parsePastedScenarioChanges,
  } from '@/lib/scenarioChanges/parse';
  import { preflightScenarioChanges } from '@/lib/scenarioChanges/preflight';
  import { commitScenarioChanges, currentScenario } from '@/stores/scenarioStore';
  import type {
    ParsedScenarioChangeBatch,
    ScenarioChangeParseResult,
    ScenarioChangeCommitFailure,
    ScenarioChangeParseFailure,
    ScenarioChangePreflightFailure,
    ScenarioChangePreflightSuccess,
  } from '@/types/scenarioChange';
  import type { Scenario } from '@/types/scenario';
  import type { AiEditKitRequest } from '@/components/ai-edit-kit/types';

  let {
    open = false,
    closeRequest = 0,
    restoreFocusTo = null,
    onclose,
    onbusychange,
    onapplystatechange,
    onprepareeditkit,
  }: {
    open?: boolean;
    closeRequest?: number;
    restoreFocusTo?: HTMLElement | null;
    onclose?: () => void;
    onbusychange?: (busy: boolean) => void;
    onapplystatechange?: (applying: boolean, result?: ApplyResult) => void;
    onprepareeditkit?: (request: AiEditKitRequest) => boolean | Promise<boolean>;
  } = $props();

  type ReviewFailure =
    | ScenarioChangeParseFailure
    | ScenarioChangePreflightFailure
    | ScenarioChangeCommitFailure;
  type ApplyResult =
    | { ok: true; scenarioId: string; resultFingerprint: string }
    | { ok: false; scenarioId: string; message: string };

  function failureFile(failure: ReviewFailure): string | undefined {
    return 'file' in failure ? failure.file : undefined;
  }

  function failurePath(failure: ReviewFailure): string | undefined {
    return 'path' in failure ? failure.path : undefined;
  }

  function failureDetails(failure: ReviewFailure): readonly string[] | undefined {
    return 'details' in failure ? failure.details : undefined;
  }

  let fileInput = $state<HTMLInputElement | undefined>();
  let chooserButton = $state<HTMLButtonElement | undefined>();
  let dialogPanel = $state<HTMLElement | undefined>();
  let reviewHeading = $state<HTMLElement | undefined>();
  let rejectionPanel = $state<HTMLElement | undefined>();
  let previousFocus: HTMLElement | null = null;
  let pasteOpen = $state(false);
  let pasteText = $state('');
  let staleReview = $state.raw<{ batch: ParsedScenarioChangeBatch; fingerprint: string } | null>(
    null
  );
  let checking = $state(false);
  let applying = $state(false);
  let preparingContinuation = $state(false);
  let requestNonce = 0;
  // Preflight receipts contain deeply nested plain wire data. Keep the receipt raw:
  // turning it into a Svelte proxy would make structuredClone fail at the
  // commit-time re-preflight boundary.
  let review = $state.raw<ScenarioChangePreflightSuccess | null>(null);
  let reviewFailure = $state.raw<ReviewFailure | null>(null);
  let selectionNotice = $state('');
  let successScenario = $state.raw<Scenario | null>(null);
  let successFingerprint = $state('');
  let copied = $state(false);
  let copyError = $state('');
  let observedCloseRequest = 0;

  const liveSessionActive = $derived(blocksScenarioChangeCommit($liveSessionStatus));
  const liveSessionMessage =
    'AI changes cannot be applied while a live collaboration session is active.';

  function resetState(): void {
    pasteOpen = false;
    pasteText = '';
    staleReview = null;
    checking = false;
    applying = false;
    preparingContinuation = false;
    review = null;
    reviewFailure = null;
    selectionNotice = '';
    successScenario = null;
    successFingerprint = '';
    copied = false;
    copyError = '';
  }

  $effect(() => {
    if (!open) return;
    requestNonce += 1;
    resetState();
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void tick().then(() => chooserButton?.focus());
  });

  $effect(() => {
    onbusychange?.(open && (applying || preparingContinuation));
  });

  $effect(() => {
    const requested = closeRequest;
    if (!open) {
      observedCloseRequest = requested;
      return;
    }
    if (requested === observedCloseRequest) return;
    observedCloseRequest = requested;
    finishClose(true);
  });

  async function focusRejection(nonce: number): Promise<void> {
    await tick();
    if (open && nonce === requestNonce && reviewFailure) {
      rejectionPanel?.focus({ preventScroll: true });
    }
  }

  function finishClose(shouldRestoreFocus: boolean): void {
    if (applying || preparingContinuation) return;
    const focusTarget = restoreFocusTo?.isConnected
      ? restoreFocusTo
      : previousFocus?.isConnected
        ? previousFocus
        : null;
    requestNonce += 1;
    resetState();
    onclose?.();
    if (shouldRestoreFocus) queueMicrotask(() => focusTarget?.focus());
  }

  function close(): void {
    finishClose(true);
  }

  function closeForHandoff(): void {
    finishClose(false);
  }

  async function handleFiles(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0 || applying || preparingContinuation) return;

    pasteOpen = false;
    pasteText = '';
    await checkChanges(() => parseScenarioChangeFiles(files));
  }

  async function checkChanges(
    parse: () => ScenarioChangeParseResult | Promise<ScenarioChangeParseResult>,
    reviewedBaseFingerprint?: string
  ): Promise<void> {
    if (checking || applying || preparingContinuation) return;
    const nonce = ++requestNonce;
    checking = true;
    review = null;
    reviewFailure = null;
    staleReview = null;
    successScenario = null;
    successFingerprint = '';
    copied = false;
    copyError = '';
    selectionNotice = 'Checking changes on this device…';

    const parsed = await parse();
    if (nonce !== requestNonce || !open) return;
    if (!parsed.ok) {
      checking = false;
      selectionNotice = 'The changes were rejected. Nothing was applied.';
      reviewFailure = parsed;
      void focusRejection(nonce);
      return;
    }

    const scenario = get(currentScenario);
    if (!scenario) {
      checking = false;
      selectionNotice = 'The changes were rejected. Nothing was applied.';
      reviewFailure = {
        ok: false,
        code: 'no-open-scenario',
        message: 'Open the target Scenario in Builder before reviewing AI changes.',
      };
      void focusRejection(nonce);
      return;
    }

    const result = await preflightScenarioChanges(scenario, parsed.batch, {
      reviewedBaseFingerprint,
      browserEngine: getSetting('markupParser'),
    });
    if (nonce !== requestNonce || !open) return;
    checking = false;
    if (!result.ok) {
      selectionNotice =
        result.code === 'nothing-to-change'
          ? 'Nothing was applied.'
          : 'The changes were rejected. Nothing was applied.';
      reviewFailure = result;
      if (result.code === 'stale-base-fingerprint' && result.currentFingerprint) {
        staleReview = { batch: parsed.batch, fingerprint: result.currentFingerprint };
      }
      void focusRejection(nonce);
      return;
    }

    pasteOpen = false;
    review = result;
    await tick();
    if (!open || nonce !== requestNonce) return;
    reviewHeading?.focus();
    selectionNotice = `Ready to review ${result.orderedChanges.length} ${result.orderedChanges.length === 1 ? 'file' : 'files'}. Nothing has been applied.`;
  }

  function togglePaste(): void {
    pasteOpen = !pasteOpen;
    if (pasteOpen) {
      review = null;
      reviewFailure = null;
      staleReview = null;
      selectionNotice = '';
    }
  }

  function reviewStaleBatch(): void {
    const stale = staleReview;
    if (stale) void checkChanges(() => ({ ok: true, batch: stale.batch }), stale.fingerprint);
  }

  async function applyChanges(): Promise<void> {
    const prepared = review;
    if (!prepared || applying || liveSessionActive) return;

    const nonce = requestNonce;
    applying = true;
    onapplystatechange?.(true);
    reviewFailure = null;
    selectionNotice = 'Confirming and saving the reviewed changes…';
    const result = await commitScenarioChanges(prepared);
    if (!open || nonce !== requestNonce) {
      applying = false;
      onapplystatechange?.(false);
      return;
    }
    applying = false;
    if (!result.ok) {
      review = null;
      selectionNotice = 'The changes were not applied.';
      reviewFailure = result;
      if (result.code === 'stale-base-fingerprint' && result.currentFingerprint) {
        staleReview = { batch: prepared.batch, fingerprint: result.currentFingerprint };
      }
      onapplystatechange?.(false, {
        ok: false,
        scenarioId: prepared.target.scenarioId,
        message: result.message,
      });
      void focusRejection(nonce);
      return;
    }

    successScenario = structuredClone(result.scenario);
    successFingerprint = result.resultFingerprint;
    review = null;
    selectionNotice =
      'AI changes applied and saved as one Builder transaction. Undo and redo are available now.';
    onapplystatechange?.(false, {
      ok: true,
      scenarioId: result.scenario.id,
      resultFingerprint: result.resultFingerprint,
    });
  }

  async function prepareFreshAiEditKit(): Promise<void> {
    if (!onprepareeditkit || preparingContinuation) return;
    const openScenario = get(currentScenario);
    if (!openScenario) return;
    const snapshot = structuredClone(openScenario);
    const nonce = requestNonce;
    preparingContinuation = true;
    selectionNotice = 'Preparing a fresh local AI edit-kit request…';
    let opened = false;
    try {
      opened = await onprepareeditkit({
        scenario: snapshot,
        mode: 'stale-refresh',
      });
      if (nonce !== requestNonce || !open) return;
      if (!opened)
        selectionNotice =
          'The fresh AI edit kit could not be opened. The stale batch remains rejected.';
    } catch {
      if (nonce !== requestNonce || !open) return;
      selectionNotice =
        'The fresh AI edit kit could not be opened. The stale batch remains rejected.';
    } finally {
      if (nonce === requestNonce) preparingContinuation = false;
    }
    if (opened && nonce === requestNonce && open) closeForHandoff();
  }

  async function prepareNextTurnContext(): Promise<void> {
    if (!onprepareeditkit || !successScenario || !successFingerprint || preparingContinuation)
      return;
    const snapshot = structuredClone(successScenario);
    const expected = successFingerprint;
    const nonce = requestNonce;
    preparingContinuation = true;
    selectionNotice = 'Preparing the exact saved result for the next edit turn…';
    let opened = false;
    try {
      opened = await onprepareeditkit({
        scenario: snapshot,
        mode: 'next-turn',
        expectedFingerprint: expected,
      });
      if (nonce !== requestNonce || !open) return;
      if (!opened) {
        selectionNotice =
          'The next-turn AI edit kit could not be opened. The committed result remains saved.';
      }
    } catch {
      if (nonce !== requestNonce || !open) return;
      selectionNotice =
        'The next-turn AI edit kit could not be opened. The committed result remains saved.';
    } finally {
      if (nonce === requestNonce) preparingContinuation = false;
    }
    if (opened && nonce === requestNonce && open) closeForHandoff();
  }

  async function copyFingerprint(): Promise<void> {
    if (!successFingerprint) return;
    copied = false;
    copyError = '';
    try {
      await navigator.clipboard.writeText(successFingerprint);
      copied = true;
    } catch {
      copyError = 'The fingerprint could not be copied. Select it and copy it manually.';
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (applying || preparingContinuation) return;
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }

    if (event.key !== 'Tab' || !dialogPanel) return;
    const focusable = [
      ...dialogPanel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]):not([type="file"]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ),
    ].filter((element) => element.tabIndex >= 0);
    if (focusable.length === 0) {
      event.preventDefault();
      event.stopPropagation();
      dialogPanel.focus({ preventScroll: true });
      return;
    }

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
    aria-busy={applying || preparingContinuation}
    aria-labelledby="ai-changes-title"
    data-ai-changes-modal
  >
    <button
      type="button"
      class="absolute inset-0 cursor-default"
      aria-label="Close AI changes review"
      tabindex="-1"
      onclick={close}
      disabled={applying || preparingContinuation}
    ></button>

    <section
      bind:this={dialogPanel}
      tabindex="-1"
      class="relative z-[91] flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-border-strong bg-surface shadow-2xl fine:max-w-3xl fine:rounded-2xl"
    >
      <header class="flex shrink-0 items-start gap-3 border-b border-border px-5 py-4">
        <span
          class="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent/12 text-accent-strong"
          aria-hidden="true"
        >
          <svg
            class="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 3v12m0 0 4-4m-4 4-4-4" /><path d="M5 19h14" />
          </svg>
        </span>
        <div class="min-w-0 flex-1">
          <h2 id="ai-changes-title" class="text-base font-semibold text-fg">Apply AI changes</h2>
          <p class="mt-1 text-xs leading-relaxed text-fg-muted">
            Choose files or paste the changes from your conversation. You can review what they
            change before saving.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close AI changes review"
          title="Close (Esc)"
          onclick={close}
          disabled={applying || preparingContinuation}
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
        {#if successFingerprint}
          <section
            class="rounded-xl border border-success/35 bg-success/[0.07] p-4"
            aria-labelledby="ai-changes-success"
          >
            <h3 id="ai-changes-success" class="text-sm font-semibold text-fg">
              Changes applied and saved
            </h3>
            <p class="mt-1 text-xs leading-relaxed text-fg-muted">
              The complete batch is one ordinary Builder undo step. Redo restores it after an undo.
            </p>
            <label
              class="mt-4 block text-[11px] font-bold uppercase tracking-wider text-fg-faint"
              for="ai-result-fingerprint"
            >
              Result fingerprint
            </label>
            <div class="mt-1.5 flex flex-col gap-2 sm:flex-row">
              <input
                id="ai-result-fingerprint"
                readonly
                value={successFingerprint}
                class="min-h-11 min-w-0 flex-1 rounded-lg border border-border-strong bg-inset px-3 font-mono text-xs text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              />
              <Button
                class="min-h-11 w-full sm:w-auto"
                variant="secondary"
                onclick={copyFingerprint}
                data-copy-result-fingerprint
              >
                {copied ? 'Copied' : 'Copy fingerprint'}
              </Button>
            </div>
            {#if copyError}
              <p class="mt-2 text-xs text-failure" role="alert">{copyError}</p>
            {/if}
          </section>
        {:else}
          <div class="space-y-2">
            <button
              bind:this={chooserButton}
              type="button"
              onclick={() => fileInput?.click()}
              disabled={checking || applying || preparingContinuation}
              data-ai-changes-file-trigger
              class="flex min-h-14 w-full items-center gap-3 rounded-xl border border-dashed border-border-strong bg-inset px-4 py-3 text-left transition-colors hover:border-accent hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-wait disabled:opacity-60"
            >
              <span
                class="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-muted"
                aria-hidden="true"
              >
                <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M14 3v4a1 1 0 0 0 1 1h4M5 3h9l5 5v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"
                  />
                </svg>
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-semibold text-fg">
                  {review
                    ? 'Choose a different batch'
                    : checking
                      ? 'Checking files…'
                      : 'Choose change-set files'}
                </span>
                <span class="mt-0.5 block text-xs text-fg-muted">
                  Select all files in the batch together. Any file name works.
                </span>
              </span>
            </button>
            <input
              bind:this={fileInput}
              type="file"
              multiple
              onchange={handleFiles}
              disabled={applying || preparingContinuation}
              class="hidden"
              data-ai-changes-file-input
            />
            <button
              type="button"
              aria-expanded={pasteOpen}
              aria-controls="ai-changes-paste"
              onclick={togglePaste}
              disabled={checking || applying || preparingContinuation}
              class="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-accent-strong hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                class="h-4 w-4 transition-transform {pasteOpen ? 'rotate-90' : ''}"
                fill="none"
                stroke="currentColor"
                stroke-width="1.5"><path d="m6 4 4 4-4 4" /></svg
              >
              Paste changes
            </button>
            {#if pasteOpen}
              <div id="ai-changes-paste" class="space-y-2">
                <label for="ai-pasted-json" class="block text-sm font-medium text-fg"
                  >Change JSON</label
                >
                <p id="paste-format" class="text-xs leading-relaxed text-fg-muted">
                  Paste one change object. For several, put each object in its own JSON code fence.
                </p>
                <textarea
                  id="ai-pasted-json"
                  aria-describedby="paste-format"
                  bind:value={pasteText}
                  oninput={() => {
                    reviewFailure = null;
                    staleReview = null;
                    selectionNotice = '';
                  }}
                  disabled={checking || applying || preparingContinuation}
                  spellcheck="false"
                  autocapitalize="off"
                  rows="4"
                  class="block w-full resize-y rounded-lg border border-border-strong bg-inset p-3 font-mono text-base text-fg focus-visible:ring-2 focus-visible:ring-accent sm:text-sm"
                ></textarea>
                <Button
                  variant="secondary"
                  class="min-h-11 w-full sm:w-auto"
                  disabled={!pasteText || checking || applying || preparingContinuation}
                  onclick={() => checkChanges(() => parsePastedScenarioChanges(pasteText))}
                  >Check changes</Button
                >
              </div>
            {/if}
          </div>

          {#if liveSessionActive}
            <div
              class="rounded-xl border border-failure/35 bg-failure/[0.07] px-4 py-3 text-sm text-failure"
              role="alert"
              data-ai-changes-live-block
            >
              {liveSessionMessage}
            </div>
          {/if}

          {#if reviewFailure}
            {@const nothingToChange = reviewFailure.code === 'nothing-to-change'}
            <section
              bind:this={rejectionPanel}
              class="rounded-xl border p-4 focus:outline-none focus-visible:ring-2 {nothingToChange
                ? 'border-border bg-surface-2 focus-visible:ring-accent'
                : 'border-failure/35 bg-failure/[0.07] focus-visible:ring-failure/60'}"
              role={nothingToChange ? 'status' : 'alert'}
              aria-labelledby="ai-changes-rejected"
              tabindex="-1"
              data-ai-changes-rejection={nothingToChange ? undefined : ''}
              data-ai-changes-nothing-to-change={nothingToChange ? '' : undefined}
            >
              <h3 id="ai-changes-rejected" class="text-sm font-semibold text-fg">
                {nothingToChange ? 'Already up to date' : 'Batch rejected'}
              </h3>
              <p
                class="mt-1 break-words text-sm leading-relaxed {nothingToChange
                  ? 'text-fg'
                  : 'text-failure'}"
              >
                {reviewFailure.message}
              </p>
              {#if failureFile(reviewFailure) || failurePath(reviewFailure)}
                <dl
                  class="mt-3 grid gap-1 rounded-lg border border-border bg-inset px-3 py-2 font-mono text-[11px] text-fg-muted"
                >
                  {#if failureFile(reviewFailure)}
                    <div class="flex gap-2">
                      <dt class="font-semibold text-fg-faint">File</dt>
                      <dd class="min-w-0 break-all">{failureFile(reviewFailure)}</dd>
                    </div>
                  {/if}
                  {#if failurePath(reviewFailure)}
                    <div class="flex gap-2">
                      <dt class="font-semibold text-fg-faint">Path</dt>
                      <dd class="min-w-0 break-all">{failurePath(reviewFailure)}</dd>
                    </div>
                  {/if}
                </dl>
              {/if}
              {#if failureDetails(reviewFailure)?.length}
                <ul class="mt-3 list-disc space-y-1 pl-5 text-xs text-fg-muted">
                  {#each failureDetails(reviewFailure) ?? [] as detail (detail)}
                    <li class="break-words">{detail}</li>
                  {/each}
                </ul>
              {/if}
              {#if reviewFailure.code === 'stale-base-fingerprint' && onprepareeditkit}
                <Button
                  class="mt-4 min-h-11 w-full sm:w-auto"
                  variant="primary"
                  onclick={prepareFreshAiEditKit}
                  disabled={preparingContinuation}
                  data-prepare-fresh-ai-edit-kit
                >
                  {preparingContinuation ? 'Preparing…' : 'Prepare fresh AI edit kit'}
                </Button>
              {/if}
              {#if staleReview}
                <Button
                  variant="secondary"
                  class="mt-2 min-h-11 w-full sm:ml-2 sm:mt-4 sm:w-auto"
                  disabled={preparingContinuation || checking}
                  onclick={reviewStaleBatch}>Review against the current Scenario</Button
                >
              {/if}
            </section>
          {/if}

          {#if review}
            <section
              class="space-y-4"
              aria-labelledby="ai-changes-preview-heading"
              data-ai-changes-preview
            >
              <div>
                <h3
                  bind:this={reviewHeading}
                  tabindex="-1"
                  id="ai-changes-preview-heading"
                  class="text-sm font-semibold text-fg"
                >
                  Review the batch
                </h3>
                {#if review.reviewedStaleTarget}
                  <p
                    role="alert"
                    class="mt-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm leading-relaxed text-fg"
                  >
                    These changes were written for an earlier version of this Scenario. Applying
                    them will overwrite your newer values in any fields they set. Review the changes
                    below before saving.
                  </p>
                {/if}
              </div>
              <ReviewedFields
                nodes={review.resultScenario.nodes}
                operations={review.transaction.operations}
                summaries={review.preview.summaries}
              />

              {#if review.preview.skipped.length}
                <section
                  class="rounded-xl border border-border bg-surface-2 p-4"
                  aria-labelledby="ai-changes-skipped-heading"
                  data-ai-changes-skipped
                >
                  <h4 id="ai-changes-skipped-heading" class="text-sm font-semibold text-fg">
                    Skipped, already up to date
                  </h4>
                  <ul class="mt-2 space-y-2 text-sm leading-relaxed text-fg-muted">
                    {#each review.preview.skipped as skip (skip.operationId)}
                      <li class="break-words">{skip.message}</li>
                    {/each}
                  </ul>
                </section>
              {/if}

              <section
                class="overflow-hidden rounded-xl border border-border"
                aria-labelledby="ordered-files-heading"
              >
                <div class="border-b border-border bg-surface-2 px-3.5 py-2.5">
                  <h4
                    id="ordered-files-heading"
                    class="text-[11px] font-bold uppercase tracking-wider text-fg-faint"
                  >
                    Ordered files
                  </h4>
                  <p class="mt-1 break-all text-xs text-fg-muted">
                    Original target <span class="font-mono text-fg">{review.target.scenarioId}</span
                    >
                    at
                    <span class="font-mono text-fg">{review.target.baseFingerprint}</span>
                  </p>
                </div>
                <ol class="divide-y divide-border">
                  {#each review.orderedChanges as change, index (change.changeId)}
                    <li
                      class="grid gap-1 px-3.5 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto] sm:items-start sm:gap-3"
                    >
                      <span class="font-mono text-xs text-fg-faint">{index + 1}</span>
                      <span class="min-w-0">
                        <span class="block break-all text-xs font-semibold text-fg"
                          >{change.name}</span
                        >
                        <span class="mt-0.5 block text-xs leading-relaxed text-fg-muted"
                          >File-provided summary: {change.summary}</span
                        >
                        <span class="mt-1 block break-all font-mono text-[10px] text-fg-faint"
                          >{change.changeId}</span
                        >
                      </span>
                      <span class="text-xs tabular-nums text-fg-muted"
                        >{change.operationCount}
                        {change.operationCount === 1 ? 'operation' : 'operations'}</span
                      >
                    </li>
                  {/each}
                </ol>
              </section>

              <section
                class="rounded-xl border border-border p-3.5"
                aria-labelledby="semantic-counts-heading"
              >
                <h4
                  id="semantic-counts-heading"
                  class="text-[11px] font-bold uppercase tracking-wider text-fg-faint"
                >
                  Semantic preview
                </h4>
                <dl class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {#each [['Scenes added', review.preview.addedScenes], ['Scenes updated', review.preview.updatedScenes], ['Outputs added', review.preview.addedOutputs], ['Paths connected', review.preview.connectedPaths]] as count (count[0])}
                    <div class="rounded-lg bg-surface-2 px-3 py-2.5">
                      <dt class="text-[11px] text-fg-muted">{count[0]}</dt>
                      <dd class="mt-0.5 text-lg font-semibold tabular-nums text-fg">{count[1]}</dd>
                    </div>
                  {/each}
                </dl>
                <p class="mt-3 text-xs text-fg-muted">
                  {review.preview.reachableScenes} of {review.preview.totalScenes} Scenes reachable,
                  {review.preview.reachableEndings} reachable {review.preview.reachableEndings === 1
                    ? 'ending'
                    : 'endings'}
                </p>
              </section>

              {#if review.preview.warnings.length}
                <section
                  class="rounded-xl border border-warning/35 bg-warning/[0.07] p-4"
                  aria-labelledby="ai-changes-warnings-heading"
                  data-ai-changes-warnings
                >
                  <h4 id="ai-changes-warnings-heading" class="text-sm font-semibold text-fg">
                    Warnings do not block Apply
                  </h4>
                  <ul class="mt-2 space-y-2 text-xs leading-relaxed text-warning">
                    {#each review.preview.warnings as warning (`${warning.code}:${warning.sceneId}:${warning.outputId ?? ''}`)}
                      <li>{warning.message}</li>
                    {/each}
                  </ul>
                </section>
              {/if}
            </section>
          {/if}
        {/if}
      </div>

      <footer
        class="flex shrink-0 flex-col-reverse gap-2 border-t border-border bg-inset/50 px-5 py-4 sm:flex-row sm:items-center"
      >
        <p class="min-w-0 flex-1 text-xs text-fg-muted" role="status" aria-live="polite">
          {selectionNotice ||
            'Nothing is uploaded. Closing this review does not change the Scenario.'}
        </p>
        {#if successFingerprint}
          <Button
            class="min-h-11 w-full sm:w-auto"
            variant="secondary"
            onclick={close}
            disabled={preparingContinuation}>Done</Button
          >
          {#if successScenario && onprepareeditkit}
            <Button
              class="min-h-11 w-full sm:w-auto"
              variant="primary"
              onclick={prepareNextTurnContext}
              disabled={preparingContinuation}
              data-prepare-next-turn-context
            >
              {preparingContinuation ? 'Preparing…' : 'Prepare next-turn context'}
            </Button>
          {/if}
        {:else}
          <Button
            class="min-h-11 w-full sm:w-auto"
            variant="secondary"
            onclick={close}
            disabled={applying || preparingContinuation}>Cancel</Button
          >
          {#if review && !reviewFailure && !liveSessionActive}
            <Button
              class="min-h-11 w-full sm:w-auto"
              variant="primary"
              onclick={applyChanges}
              disabled={applying || preparingContinuation}
              data-apply-ai-changes
            >
              {applying ? 'Applying…' : 'Apply reviewed changes'}
            </Button>
          {/if}
        {/if}
      </footer>
    </section>
  </div>
{/if}
