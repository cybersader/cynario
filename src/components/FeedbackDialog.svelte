<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { initDeployConfig } from '@/lib/deployConfig';
  import { resolveIssueUrl } from '@/lib/issueLink';
  import {
    buildDiagnosticReport,
    getTelemetryCapabilities,
    sendDiagnosticReport,
    submitFeedback,
    type FeedbackInput,
  } from '@/lib/telemetry';
  import {
    getBetaTelemetryOptIn,
    setBetaTelemetryOptIn,
    getBetaReplayOptIn,
    setBetaReplayOptIn,
    isGlobalPrivacyControlEnabled,
  } from '@/lib/telemetry/preferences';

  let {
    onClose,
    returnFocusTo,
    initialCategory = 'bug',
    messagePlaceholder = 'What happened, or what would make this clearer?',
  }: {
    onClose: () => void;
    returnFocusTo?: HTMLElement;
    initialCategory?: FeedbackInput['category'];
    messagePlaceholder?: string;
  } = $props();
  let dialog: HTMLDialogElement;
  let caps = $state<ReturnType<typeof getTelemetryCapabilities> | null>(null);
  let report = $state(buildDiagnosticReport());
  let category = $state<NonNullable<FeedbackInput['category']>>(untrack(() => initialCategory));
  let message = $state('');
  let replyEmail = $state('');
  let attach = $state(false);
  let preview = $state(false);
  let usage = $state(getBetaTelemetryOptIn());
  let replay = $state(getBetaReplayOptIn());
  let busy = $state(false);
  let sent = $state(false);
  let status = $state('');
  let preferenceStatus = $state('');
  const reportJson = $derived(JSON.stringify(report, null, 2));
  const categories = ['bug', 'idea', 'confusing', 'other'] as const;

  onMount(() => {
    const trigger = returnFocusTo ?? (document.activeElement as HTMLElement | null);
    let active = true;
    dialog.showModal();
    void initDeployConfig().then(() => {
      if (active) {
        caps = getTelemetryCapabilities();
        report = buildDiagnosticReport();
      }
    });
    return () => {
      active = false;
      dialog.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  });

  function setPreference(kind: 'usage' | 'replay', checked: boolean) {
    const saved = kind === 'usage' ? setBetaTelemetryOptIn(checked) : setBetaReplayOptIn(checked);
    usage = getBetaTelemetryOptIn();
    replay = getBetaReplayOptIn();
    preferenceStatus = saved
      ? 'Preference saved on this device.'
      : 'Could not save this preference on this device.';
  }

  async function send(diagnosticsOnly = false) {
    if (busy || sent) return;
    busy = true;
    status = '';
    try {
      const ok = diagnosticsOnly
        ? await sendDiagnosticReport(report)
        : await submitFeedback({
            category,
            message: message.trim(),
            replyEmail: replyEmail.trim() || undefined,
            includeDiagnostics: attach,
            diagnostics: report,
          });
      sent = ok;
      status = ok
        ? diagnosticsOnly
          ? 'Diagnostics sent. Thank you.'
          : 'Feedback sent. Thank you.'
        : 'Could not send. Try again or copy the report.';
    } catch {
      status = 'Could not send. Try again or copy the report.';
    } finally {
      busy = false;
    }
  }

  async function copyReport() {
    const text = message.trim()
      ? `${category}: ${message.trim()}${attach ? `\n\n${reportJson}` : ''}`
      : reportJson;
    try {
      try {
        if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(text);
      } catch {
        // HTTP self-hosts can lack the Clipboard API. Keep this fallback inside the modal.
        const field = document.createElement('textarea');
        field.value = text;
        field.setAttribute('aria-label', 'Report to copy');
        field.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
        const focused = document.activeElement as HTMLElement | null;
        dialog.append(field);
        field.select();
        try {
          if (!document.execCommand('copy')) throw new Error('Copy blocked');
        } finally {
          field.remove();
          focused?.focus();
        }
      }
      status = 'Report copied.';
    } catch {
      preview = true;
      status = 'Copy is unavailable in this browser. Select and copy the report below.';
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="feedback-title"
  class="m-auto max-h-[calc(100dvh_-_1.5rem)] w-[calc(100%_-_1.5rem)] max-w-xl overflow-y-auto overscroll-contain rounded-2xl border border-border-strong bg-surface p-0 text-left text-fg shadow-2xl backdrop:bg-[rgb(var(--scrim-ink)/var(--scrim-opacity))] backdrop:backdrop-blur-sm sm:max-h-[94dvh]"
  oncancel={(event) => {
    event.preventDefault();
    onClose();
  }}
  onclick={(event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      onClose();
  }}
>
  <header class="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
    <div>
      <h2 id="feedback-title" class="text-lg font-semibold">Send feedback</h2>
      <p class="mt-1 text-sm leading-5 text-fg-muted">
        {#if caps?.feedback}
          Your message goes to this site’s team.
        {:else if caps?.issueUrl}
          Copy a report locally or open an issue in the tracker.
        {:else}
          Copy a report to share it yourself.
        {/if}
      </p>
    </div>
    <button
      type="button"
      class="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label="Close feedback"
      onclick={onClose}
    >
      <svg
        aria-hidden="true"
        class="size-5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg
      >
    </button>
  </header>
  <form
    class="space-y-4 px-5 py-4"
    onsubmit={(event) => {
      event.preventDefault();
      void send();
    }}
  >
    <fieldset>
      <legend class="mb-2 text-sm font-medium">Category</legend>
      <div class="grid grid-cols-2 gap-2 min-[380px]:flex min-[380px]:flex-wrap">
        {#each categories as item}
          <button
            type="button"
            class="min-h-11 rounded-full border px-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface sm:px-4 {category ===
            item
              ? 'border-accent-action bg-accent-action text-accent-action-fg'
              : 'border-border bg-surface-2/60 text-fg hover:border-border-strong hover:bg-surface-2'}"
            aria-pressed={category === item}
            onclick={() => (category = item)}>{item[0].toUpperCase() + item.slice(1)}</button
          >
        {/each}
      </div>
    </fieldset>
    <div>
      <label for="feedback-message" class="mb-1.5 block text-sm font-medium text-fg">Message</label>
      <textarea
        id="feedback-message"
        bind:value={message}
        required
        maxlength="2000"
        rows="4"
        aria-describedby="feedback-private"
        placeholder={messagePlaceholder}
        class="block min-h-11 w-full resize-y rounded-lg border border-border bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent coarse:text-base"
      ></textarea>
      <p id="feedback-private" class="mt-1.5 text-xs leading-relaxed text-fg-muted">
        Do not paste private scenario text. Your scenarios stay on your device.
      </p>
    </div>
    <div>
      <label for="feedback-email" class="mb-1.5 block text-sm font-medium text-fg"
        >Optional email if you want a reply</label
      >
      <input
        id="feedback-email"
        type="email"
        maxlength="254"
        bind:value={replyEmail}
        placeholder="you@example.com"
        class="block min-h-11 w-full rounded-lg border border-border bg-canvas px-3 py-2.5 text-sm text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent coarse:text-base"
        autocomplete="email"
      />
    </div>
    <div class="rounded-xl border border-border bg-surface-2/40 px-3 py-1.5">
      <div class="flex flex-wrap items-center justify-between gap-x-3">
        <label class="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            class="size-4 shrink-0 accent-accent-action focus-visible:ring-2 focus-visible:ring-accent"
            bind:checked={attach}
            onchange={() => {
              if (attach) preview = true;
            }}
          />
          Attach diagnostic report
        </label>
        <button
          type="button"
          class="inline-flex min-h-11 items-center gap-1.5 rounded text-sm font-medium text-accent-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          aria-expanded={preview}
          aria-controls="feedback-report"
          onclick={() => (preview = !preview)}
        >
          <svg
            aria-hidden="true"
            class="size-4 {preview ? 'rotate-180' : ''}"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg
          >
          {preview ? 'Hide diagnostic JSON' : 'Preview diagnostic JSON'}
        </button>
      </div>
      {#if preview}
        <!-- The scrollable JSON region must be keyboard reachable. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div
          id="feedback-report"
          role="region"
          tabindex="0"
          aria-label="Exact diagnostic JSON"
          class="mb-1.5 max-h-36 overflow-auto rounded-lg border border-border bg-canvas p-3 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <pre class="whitespace-pre-wrap break-words font-mono">{reportJson}</pre>
        </div>
      {/if}
    </div>
    <div class="flex flex-wrap gap-2">
      {#if caps?.feedback}
        <button
          type="submit"
          class="min-h-11 rounded-lg bg-accent-action px-4 text-sm font-medium text-accent-action-fg transition-colors enabled:hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:opacity-50"
          disabled={!message.trim() || busy || sent}
          >{busy ? 'Sending…' : sent ? 'Sent' : 'Send feedback'}</button
        >
      {/if}
      {#if caps?.errors && attach}
        <button
          type="button"
          class="min-h-11 rounded-lg border border-border bg-surface-2/50 px-3.5 text-sm font-medium text-fg transition-colors enabled:hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          disabled={busy || sent}
          onclick={() => send(true)}>Send diagnostics</button
        >
      {/if}
      <button
        type="button"
        class="min-h-11 rounded-lg border border-border bg-surface-2/50 px-3.5 text-sm font-medium text-fg transition-colors enabled:hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        onclick={copyReport}>Copy report</button
      >
    </div>
    <p role="status" class="text-sm text-fg-muted empty:sr-only">{status}</p>
  </form>
  {#if caps?.issueUrl || caps?.feedbackUrl || caps?.jamUrl}
    <div class="-mt-3 flex flex-wrap gap-x-5 px-5 pb-2 text-sm text-fg-muted">
      {#if caps?.issueUrl}
        <a
          class="inline-flex min-h-11 items-center rounded underline decoration-border-strong underline-offset-4 hover:text-fg hover:decoration-current focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          href={resolveIssueUrl('bug') ?? undefined}
          target="_blank"
          rel="noopener noreferrer">Open GitHub issue</a
        >
      {/if}
      {#if caps?.feedbackUrl}
        <a
          class="inline-flex min-h-11 items-center rounded underline decoration-border-strong underline-offset-4 hover:text-fg hover:decoration-current focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          href={caps.feedbackUrl}
          target="_blank"
          rel="noopener noreferrer">External feedback</a
        >
      {/if}
      {#if caps?.jamUrl}
        <a
          class="inline-flex min-h-11 items-center rounded underline decoration-border-strong underline-offset-4 hover:text-fg hover:decoration-current focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          href={caps.jamUrl}
          target="_blank"
          rel="noopener noreferrer">Record bug replay</a
        >
      {/if}
    </div>
  {/if}
  {#if caps?.usage || caps?.replay}
    <section class="border-t border-border px-5 pb-4 pt-2" aria-labelledby="feedback-settings">
      <div class="flex flex-wrap items-center justify-between gap-x-3">
        <h3 id="feedback-settings" class="text-sm font-medium">Beta settings</h3>
        <a
          href={caps.privacyUrl}
          class="inline-flex min-h-11 items-center rounded text-sm text-accent-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >Privacy details</a
        >
      </div>
      {#if caps.usage}
        <label class="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            class="size-4 shrink-0 accent-accent-action focus-visible:ring-2 focus-visible:ring-accent"
            checked={usage}
            onchange={(event) => setPreference('usage', event.currentTarget.checked)}
          />
          Anonymous beta usage telemetry
        </label>
      {/if}
      {#if isGlobalPrivacyControlEnabled()}
        <p class="text-xs text-fg-muted">
          Global Privacy Control is on. Background telemetry and replay eligibility remain off.
          Explicit feedback sends still work.
        </p>
      {/if}
      {#if caps.replay}
        <label class="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            class="size-4 shrink-0 accent-accent-action focus-visible:ring-2 focus-visible:ring-accent"
            checked={replay}
            onchange={(event) => setPreference('replay', event.currentTarget.checked)}
          />
          Opt in to replay eligibility
        </label>
        <p class="text-xs text-fg-muted">Only turn this on with non-sensitive or demo scenarios.</p>
        <p class="mt-1 text-xs text-fg-muted">
          This saves eligibility only. No recorder is implemented and nothing is recorded.
        </p>
      {/if}
      <p role="status" class="mt-2 text-xs text-fg-muted empty:sr-only">{preferenceStatus}</p>
    </section>
  {/if}
</dialog>
