<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { activeConfirm, confirmAction } from '@/stores/confirmStore';
  import type { ConfirmProtectedTransfer } from '@/lib/protectedTransferPolicy';
  import {
    createPresenterSectionCopySession,
    type PresenterSectionCopyPackage,
    type PresenterSectionCopySession,
    type FacilitatorScenarioContextFailureReason,
    type PresenterSectionCopyKind,
    type PresenterSectionCopyContext,
  } from '@/lib/presentation/facilitatorScenarioContext';

  let {
    open,
    scenarioId,
    scenarioTitle,
    kind,
    context,
    onclose,
    createSession = createPresenterSectionCopySession,
    writeText,
    confirmProtected,
  }: {
    open: boolean;
    scenarioId: string;
    scenarioTitle: string;
    kind: PresenterSectionCopyKind;
    context: PresenterSectionCopyContext;
    onclose: () => void;
    createSession?: typeof createPresenterSectionCopySession;
    writeText?: (text: string) => Promise<void>;
    confirmProtected?: ConfirmProtectedTransfer;
  } = $props();

  const copyLabel = $derived(
    kind === 'world-reference' ? 'Copy World Reference' : 'Copy Confirmed Events'
  );
  let contextIdentity = '';
  let session: PresenterSectionCopySession | null = null;
  let activeId: string | null = null;
  let generation = 0;
  let prepared = $state.raw<PresenterSectionCopyPackage | null>(null);
  let consent = $state.raw<PresenterSectionCopyPackage | null>(null);
  let busy = $state<'prepare' | 'copy' | null>(null);
  let message = $state('');
  let issue = $state('');
  let possibleCopyNotice = $state('');
  interface CopyAttempt {
    session: PresenterSectionCopySession;
    exact: PresenterSectionCopyPackage;
    invoked: boolean;
  }
  let copyAttempt: CopyAttempt | null = null;

  function notePossibleCopy(attempt = copyAttempt): void {
    if (
      attempt &&
      attempt === copyAttempt &&
      attempt.invoked &&
      open &&
      session === attempt.session
    ) {
      possibleCopyNotice =
        'A clipboard request was already invoked. Those bytes may have been copied and cannot be recalled. This warning does not authorize another transfer.';
    }
  }
  let fallback = $state<string | null>(null);
  let panel = $state<HTMLElement | null>(null);
  let payload = $state<HTMLTextAreaElement | null>(null);
  let returnFocus: HTMLElement | null = null;
  const authorized = $derived(prepared !== null && consent === prepared);

  function clearPrepared(): void {
    prepared = null;
    consent = null;
    fallback = null;
    if (payload) {
      payload.value = '';
      payload.setSelectionRange(0, 0);
    }
  }

  function invalidate(): void {
    notePossibleCopy();
    generation += 1;
    session?.invalidate();
    clearPrepared();
    busy = null;
    message = '';
    void tick().then(() => {
      if (open && !$activeConfirm && panel && !panel.contains(document.activeElement)) {
        panel.focus({ preventScroll: true });
      }
    });
  }

  function closeSession(): void {
    copyAttempt = null;
    possibleCopyNotice = '';
    generation += 1;
    session?.close();
    session = null;
    activeId = null;
    clearPrepared();
    busy = null;
  }

  function dismiss(): void {
    if (busy !== null || $activeConfirm) return;
    const target = returnFocus;
    closeSession();
    onclose();
    void tick().then(() => {
      if (target?.isConnected) target.focus({ preventScroll: true });
    });
  }

  $effect(() => {
    if (open && activeId !== scenarioId) {
      closeSession();
      session = createSession(scenarioId, kind, () => context);
      activeId = scenarioId;
      message = '';
      issue = '';
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      void tick().then(() => {
        if (open && !$activeConfirm) panel?.focus({ preventScroll: true });
      });
    } else if (!open && activeId !== null) {
      closeSession();
    }
    if (!open && returnFocus) {
      const target = returnFocus;
      returnFocus = null;
      void tick().then(() => {
        if (!open && target.isConnected) target.focus({ preventScroll: true });
      });
    }
  });
  onDestroy(closeSession);

  $effect(() => {
    const next = JSON.stringify(context);
    if (contextIdentity && contextIdentity !== next && open) {
      invalidate();
      issue =
        'The current run, confirmed Scene or incomplete-history warning changed. Prepare again; previously copied bytes cannot be recalled.';
    }
    contextIdentity = next;
  });

  $effect(() => {
    if (!open || $activeConfirm || !panel) return;
    const element = panel;
    const operation = busy;
    // A protected confirmation cannot restore its trigger while Copy is
    // disabled. Reclaim focus after it closes and after transfer controls change.
    void tick().then(() => {
      if (!open || $activeConfirm || panel !== element || busy !== operation) return;
      const focused = document.activeElement;
      if (
        !element.contains(focused) ||
        (focused instanceof HTMLElement && focused.matches(':disabled'))
      ) {
        element.focus({ preventScroll: true });
      }
    });
  });

  // Cross-tab notifications revoke immediately. Same-tab/source races are also
  // checked synchronously by the session before every transfer and fallback sink.
  function sourceChanged(event: StorageEvent): void {
    if (!open || !session) return;
    if (
      event.key !== null &&
      !event.key.includes(scenarioId) &&
      !event.key.includes(encodeURIComponent(scenarioId)) &&
      event.key !== 'cynario_scenarios'
    )
      return;
    invalidate();
    issue =
      'The saved source or its handling changed. Prepare locally again and review the new disclosure.';
  }

  function failureText(reason: FacilitatorScenarioContextFailureReason): string {
    const messages: Record<FacilitatorScenarioContextFailureReason, string> = {
      closed: 'Preparation was closed. Reopen it to prepare again.',
      cancelled: 'Copy was cancelled or consent changed. Prepare again before copying.',
      busy: 'Another local operation is still in progress. Wait before trying again.',
      'source-missing':
        'The saved Scenario or required current event run is missing. Confirm the selected presentation before preparing again.',
      'source-invalid':
        'The saved source, current pointer or event history is corrupt, mismatched or unsupported. Prepare again only after restoring a valid source.',
      'source-unavailable':
        'Browser storage cannot be read. Restore storage access, then prepare again.',
      'stale-source':
        'The saved source or exact current run snapshot changed. Prepare again and review the new disclosure.',
      oversized:
        'The source or complete section transfer exceeds its validity or 8 MiB limit. No truncated payload is offered.',
      'provenance-check-failed':
        'Protected-source handling cannot be verified. Restore readable provenance before trying again.',
      'protected-source-changed':
        'Protected-source handling changed. Prepare again and complete a fresh protected disclosure.',
      'confirmation-failed':
        'Disclosure confirmation could not be completed. Prepare again to retry.',
      'preparation-failed': 'The local operation could not be completed. Prepare again to retry.',
      'not-prepared': 'Prepare locally and review the disclosure before copying.',
      'no-fallback':
        'No authorized manual copy is available. Use the section Copy action again after reviewing the disclosure.',
    };
    return messages[reason];
  }

  async function prepareLocally(): Promise<void> {
    if (!open || activeId !== scenarioId || !session || busy !== null) return;
    invalidate();
    copyAttempt = null;
    const selected = session;
    const operation = generation;
    busy = 'prepare';
    issue = '';
    try {
      const result = await selected.prepare();
      if (!open || activeId !== scenarioId || selected !== session || operation !== generation)
        return;
      if (result.ok) {
        prepared = result.prepared;
        message =
          'Prepared locally. Review the full disclosure and authorize these exact bytes before copying.';
      } else issue = failureText(result.reason);
    } catch {
      if (operation === generation) issue = failureText('preparation-failed');
    } finally {
      if (operation === generation) busy = null;
    }
  }

  function hasConsent(
    selected: PresenterSectionCopySession,
    exact: PresenterSectionCopyPackage
  ): boolean {
    return (
      open &&
      activeId === scenarioId &&
      session === selected &&
      prepared === exact &&
      consent === exact
    );
  }

  function setConsent(checked: boolean): void {
    if (checked && prepared) {
      consent = prepared;
      issue = '';
    } else {
      invalidate();
      issue =
        'Consent withdrawn. Prepared bytes and manual-copy authority were discarded. Prepare again to authorize a new transfer. Bytes already copied cannot be recalled.';
    }
  }

  async function copyContext(): Promise<void> {
    if (!session || !prepared || !authorized || busy !== null || !open) return;
    const selected = session;
    const exact = prepared;
    const operation = generation;
    const attempt: CopyAttempt = { session: selected, exact, invoked: false };
    copyAttempt = attempt;
    busy = 'copy';
    issue = '';
    message = '';
    fallback = null;
    try {
      const result = await selected.copy({
        confirmDisclosure: (value) => value === exact && hasConsent(selected, value),
        confirmProtected:
          confirmProtected ??
          ((disclosure) =>
            confirmAction({
              title: disclosure.title,
              message: disclosure.message,
              confirmLabel: disclosure.confirmLabel,
              cancelLabel: 'Cancel',
            })),
        writeText: async (text) => {
          const clipboard = writeText ? null : globalThis.navigator?.clipboard;
          const transfer = writeText ?? clipboard?.writeText?.bind(clipboard);
          if (!transfer) throw new Error('Clipboard unavailable');
          if (!hasConsent(selected, exact) || text !== exact.copyText)
            throw new Error('Consent changed');
          attempt.invoked = true;
          await transfer(text);
        },
      });
      if (operation !== generation || !hasConsent(selected, exact)) {
        notePossibleCopy(attempt);
        return;
      }
      if (!result.ok) {
        invalidate();
        issue = failureText(result.reason);
      } else if (result.status === 'copied') {
        message =
          'Section copied. Paste it deliberately into your chosen conversation. No participant broadcast or live Base/Update change occurred.';
      } else {
        notePossibleCopy(attempt);
        const manual = selected.getFallback();
        if (
          manual.ok &&
          hasConsent(selected, exact) &&
          manual.transferDigest === exact.transferDigest &&
          manual.copyText === exact.copyText
        ) {
          fallback = manual.copyText;
          issue =
            'Clipboard access did not complete. The exact authorized text is available below; select all and copy it deliberately.';
        } else {
          invalidate();
          issue = failureText(manual.ok ? 'stale-source' : manual.reason);
        }
      }
    } catch {
      notePossibleCopy(attempt);
      if (operation === generation && copyAttempt === attempt && session === selected) {
        invalidate();
        issue = failureText('preparation-failed');
      }
    } finally {
      if (operation === generation && copyAttempt === attempt && session === selected) busy = null;
    }
  }

  function checkedFallback(): {
    selected: PresenterSectionCopySession;
    exact: PresenterSectionCopyPackage;
  } | null {
    if (!session || !prepared || busy !== null || fallback === null) return null;
    const selected = session;
    const exact = prepared;
    if (!hasConsent(selected, exact)) return null;
    const result = selected.getFallback();
    if (!hasConsent(selected, exact)) return null;
    if (
      !result.ok ||
      result.copyText !== fallback ||
      result.transferDigest !== exact.transferDigest
    ) {
      invalidate();
      issue = failureText(result.ok ? 'stale-source' : result.reason);
      return null;
    }
    return { selected, exact };
  }

  function guardManualCopy(event: Event): void {
    if (!checkedFallback()) event.preventDefault();
  }

  function selectAll(): void {
    const checked = checkedFallback();
    if (!checked || !hasConsent(checked.selected, checked.exact)) return;
    const textarea = payload;
    textarea?.focus();
    const afterFocus = checkedFallback();
    if (
      afterFocus &&
      afterFocus.selected === checked.selected &&
      afterFocus.exact === checked.exact &&
      hasConsent(afterFocus.selected, afterFocus.exact) &&
      payload === textarea
    )
      textarea?.select();
  }

  function acknowledge(): void {
    const checked = checkedFallback();
    if (!checked || !hasConsent(checked.selected, checked.exact)) return;
    const result = checked.selected.acknowledgeManualCopy();
    if (!result.ok) {
      invalidate();
      issue = failureText(result.reason);
      return;
    }
    fallback = null;
    issue = '';
    message =
      'Manual copy acknowledged in this dialog only. No live run or transfer lineage was created or changed.';
  }

  function keydown(event: KeyboardEvent): void {
    if ($activeConfirm) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    } else if (event.key === 'Tab' && panel) {
      const controls = [
        ...panel.querySelectorAll<HTMLElement>('button, input, textarea, a[href], summary'),
      ].filter(
        (element) => !element.hasAttribute('disabled') && element.getClientRects().length > 0
      );
      const first = controls[0];
      const last = controls.at(-1);
      if (!first) {
        event.preventDefault();
        panel.focus();
      } else if (
        event.shiftKey &&
        (document.activeElement === first || document.activeElement === panel)
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last || document.activeElement === panel)
      ) {
        event.preventDefault();
        first.focus();
      }
    }
  }
</script>

<svelte:window onstorage={sourceChanged} />

{#if open}
  <div class="fixed inset-0 z-40 bg-black/40" aria-hidden="true"></div>
  <div
    bind:this={panel}
    class="context-dialog bg-surface text-fg fixed inset-3 z-40 mx-auto flex max-w-3xl flex-col overflow-hidden rounded-2xl border border-border shadow-2xl sm:inset-6"
    role="dialog"
    aria-modal={$activeConfirm ? undefined : 'true'}
    aria-labelledby="presenter-section-copy-heading"
    aria-busy={busy !== null}
    inert={!!$activeConfirm}
    tabindex="-1"
    onkeydown={keydown}
    data-presenter-section-copy
  >
    <header class="flex items-start justify-between gap-4 border-b border-border p-4 sm:p-5">
      <div class="min-w-0">
        <p class="text-xs font-semibold uppercase tracking-wide text-accent">
          Manual transfer (presenter only)
        </p>
        <h2 id="presenter-section-copy-heading" class="mt-1 text-xl font-semibold">
          {copyLabel}
        </h2>
        <p class="mt-2 break-words text-sm text-muted">
          Saved Scenario: {prepared?.source.title ?? scenarioTitle}
        </p>
      </div>
      <button
        type="button"
        class="context-button shrink-0 text-2xl"
        aria-label="Close section copy"
        disabled={busy !== null}
        onclick={dismiss}>×</button
      >
    </header>
    <div class="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
      <p class="text-sm text-muted">
        Prepare locally → Review exact scope → Copy. Opening this dialog does not copy, start a
        presentation or contact a provider. No question is required; gameplay and Base/Update
        lineage are unchanged.
      </p>
      <section class="rounded-xl border border-border bg-surface-2 p-4">
        <h3 class="font-semibold">
          {kind === 'world-reference'
            ? 'All authored references, not participant knowledge'
            : 'All available shown events, not a complete transcript'}
        </h3>
        <p class="mt-2 text-sm">
          {kind === 'world-reference'
            ? 'Includes all authored support documents, including collapsed and empty items, plus only current confirmed Scene perspective and facilitation guidance represented by World reference. Future events may be revealed; absent guidance remains absent.'
            : 'Includes every available durable validated shown event from the current run, not just the latest ten. Incomplete history stays explicitly labelled. Scene titles resolve from the current authored Scenario, not captured historical wording.'}
        </p>
        <p class="mt-2 text-sm text-muted">
          No complete Scenario JSON, other Scene notes, selected-answer transcript, historical
          prose, fetched assets, provider call or participant broadcast. Clipboard history, synced
          devices, backups and recipients may retain copied text.
        </p>
        <button
          class="context-button primary mt-4"
          type="button"
          disabled={busy !== null}
          onclick={() => void prepareLocally()}
          data-prepare-section-copy
          >{busy === 'prepare'
            ? 'Preparing…'
            : prepared
              ? 'Prepare locally again'
              : 'Prepare locally'}</button
        >
      </section>
      {#if possibleCopyNotice}
        <p
          class="text-sm text-warning"
          role="status"
          aria-live="polite"
          data-section-copy-possible-copy
        >
          {possibleCopyNotice}
        </p>
      {/if}
      {#if message}<p class="text-sm text-success" role="status" aria-live="polite">
          {message}
        </p>{/if}
      {#if issue}<p class="text-sm text-warning" role="status" aria-live="polite">{issue}</p>{/if}
      {#if prepared}
        <section
          class="rounded-xl border border-accent/35 bg-accent/5 p-4"
          data-section-copy-disclosure
        >
          <h3 class="font-semibold">Review this exact disclosure</h3>
          <p class="mt-2 text-sm" data-section-copy-counts>
            {prepared.counts.documents} documents, {prepared.counts.events} recorded events, Current Scene
            guidance: {prepared.counts.sceneGuidance ? 'included' : 'absent'}
          </p>
          {#if prepared.historyIncomplete}<p class="mt-2 text-sm text-warning" role="status">
              History incomplete: this copies all available recorded events, not all events that
              happened.
            </p>{/if}
          <dl class="mt-3 grid min-w-0 gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt class="text-muted">Saved Scenario ID</dt>
              <dd class="break-all">{prepared.source.scenarioId}</dd>
            </div>
            <div>
              <dt class="text-muted">Schema and saved revision</dt>
              <dd class="break-all">
                {prepared.source.schemaVersion}, {prepared.source.modified}
              </dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-muted">Complete canonical source digest</dt>
              <dd class="break-all font-mono text-xs">{prepared.source.canonicalSnapshotDigest}</dd>
            </div>
            <div class="sm:col-span-2">
              <dt class="text-muted">Exact transfer digest</dt>
              <dd class="break-all font-mono text-xs">{prepared.transferDigest}</dd>
            </div>
            <div>
              <dt class="text-muted">Transfer bytes</dt>
              <dd>{prepared.transferBytes}</dd>
            </div>
            <div>
              <dt class="text-muted">Logical member bytes</dt>
              <dd>{prepared.manifest.logicalBytes}</dd>
            </div>
          </dl>
          <h4 class="mt-4 text-sm font-semibold">Includes exactly</h4>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
            {#each prepared.disclosure.includes as item}<li>{item}</li>{/each}
          </ul>
          <h4 class="mt-4 text-sm font-semibold">Excludes exactly</h4>
          <ul class="mt-2 list-disc space-y-1 pl-5 text-sm">
            {#each prepared.disclosure.excludes as item}<li>{item}</li>{/each}
          </ul>
          <details class="mt-4 text-sm">
            <summary class="min-h-11 cursor-pointer font-semibold"
              >Exact members, sizes and digests</summary
            >
            <ul class="space-y-3">
              {#each prepared.manifest.members as member}<li class="break-all">
                  <span class="font-semibold">{member.path}</span>
                  <pre
                    class="max-w-full overflow-x-auto whitespace-pre-wrap text-xs">{JSON.stringify(
                      member,
                      null,
                      2
                    )}</pre>
                </li>{/each}
            </ul>
          </details>
          <label class="mt-4 flex min-h-11 items-start gap-3 text-sm"
            ><input
              class="mt-1"
              type="checkbox"
              checked={authorized}
              onchange={(event) => setConsent(event.currentTarget.checked)}
              data-section-copy-consent
            /><span
              >I reviewed this exact section transfer and its exclusions. I am allowed to disclose
              these reference or event bytes and authorize copying them outside Cynario.</span
            ></label
          >
          <button
            class="context-button primary mt-4"
            type="button"
            disabled={!authorized || busy !== null}
            onclick={() => void copyContext()}
            data-copy-section>{busy === 'copy' ? 'Copying…' : copyLabel}</button
          >
        </section>
      {/if}
      {#if fallback !== null && authorized}
        <section class="rounded-xl border border-warning/40 p-4" data-section-copy-fallback>
          <h3 class="font-semibold">Copy the complete text manually</h3>
          <p class="mt-2 text-sm text-muted">
            This is the exact authorized, untruncated transfer. Acknowledge only after deliberately
            copying it.
          </p>
          <textarea
            bind:this={payload}
            class="mt-3 h-64 w-full rounded-lg border border-border bg-surface p-3 font-mono text-xs"
            readonly
            value={fallback}
            aria-label="Exact authorized section payload"
            oncopy={guardManualCopy}
            onfocus={guardManualCopy}
            onselect={guardManualCopy}
          ></textarea>
          <div class="mt-3 flex flex-wrap gap-2">
            <button class="context-button" type="button" onclick={selectAll}>Select all</button
            ><button class="context-button primary" type="button" onclick={acknowledge}
              >I copied</button
            >
          </div>
        </section>
      {/if}
    </div>
  </div>
{/if}

<style>
  .context-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0.625rem 1rem;
    border: 1px solid rgb(var(--border-strong));
    border-radius: 0.625rem;
    background: rgb(var(--surface));
    color: rgb(var(--fg));
    font-weight: 650;
  }
  .primary {
    background: rgb(var(--accent));
    color: rgb(var(--accent-fg));
    border-color: transparent;
  }
  .context-button:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .context-dialog:focus-visible,
  .context-button:focus-visible,
  input:focus-visible,
  textarea:focus-visible,
  summary:focus-visible {
    outline: 3px solid rgb(var(--accent) / 0.5);
    outline-offset: 2px;
  }
</style>
