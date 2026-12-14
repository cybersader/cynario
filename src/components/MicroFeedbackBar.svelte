<script lang="ts">
  import { onMount } from 'svelte';
  import { initDeployConfig } from '@/lib/deployConfig';
  import { getTelemetryCapabilities, submitMicroFeedback } from '@/lib/telemetry';
  import {
    canShowMicroPrompt,
    markMicroPromptShown,
    dismissMicroPrompt,
    type MicroPromptSurface,
  } from '@/lib/telemetry/preferences';

  let { surface = 'export' }: { surface?: MicroPromptSurface } = $props();
  let visible = $state(false);
  let negative = $state(false);
  let note = $state('');
  let busy = $state(false);
  let sent = $state(false);
  let status = $state('');
  onMount(() => {
    let active = true;
    void initDeployConfig().then(() => {
      if (active && getTelemetryCapabilities().microPrompts && canShowMicroPrompt(surface)) {
        visible = true;
        markMicroPromptShown(surface);
      }
    });
    return () => {
      active = false;
    };
  });

  async function send(rating: 'positive' | 'negative') {
    if (busy || sent) return;
    busy = true;
    try {
      sent = await submitMicroFeedback({
        surface,
        rating,
        ...(rating === 'negative' ? { note } : {}),
      });
      status = sent ? 'Thank you for the feedback.' : 'Could not send. Please try again.';
    } catch {
      status = 'Could not send. Please try again.';
    } finally {
      busy = false;
    }
  }
</script>

{#if visible}
  <aside
    aria-label="Export feedback"
    class="mx-auto flex max-w-3xl flex-wrap items-center gap-x-1 gap-y-2 border-t border-border px-4 py-2 text-sm text-fg-muted"
  >
    {#if !sent}
      <span class="mr-2 min-w-0 flex-1 text-fg sm:flex-none">Did this export look right?</span>
      <button
        type="button"
        class="inline-flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 aria-expanded:bg-surface-2 aria-expanded:text-accent-strong"
        aria-label="Export looked right"
        disabled={busy}
        onclick={() => send('positive')}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          class="h-4 w-4"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linejoin="round"
          ><path
            d="M7 10v11H3V10h4Zm0 0 5-7c2 0 3 1 2 4l-1 3h6a2 2 0 0 1 2 2l-2 7a3 3 0 0 1-3 2H7"
          /></svg
        >
      </button>
      <button
        type="button"
        class="inline-flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 aria-expanded:bg-surface-2 aria-expanded:text-accent-strong"
        aria-label="Export did not look right"
        aria-expanded={negative}
        disabled={busy}
        onclick={() => (negative = true)}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          class="h-4 w-4 rotate-180"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linejoin="round"
          ><path
            d="M7 10v11H3V10h4Zm0 0 5-7c2 0 3 1 2 4l-1 3h6a2 2 0 0 1 2 2l-2 7a3 3 0 0 1-3 2H7"
          /></svg
        >
      </button>
    {/if}
    <button
      type="button"
      class="ml-auto inline-flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-surface-2 hover:text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label="Dismiss export feedback"
      onclick={() => {
        dismissMicroPrompt(surface);
        visible = false;
      }}>✕</button
    >
    {#if negative && !sent}
      <form
        class="flex w-full flex-wrap items-center gap-2"
        onsubmit={(event) => {
          event.preventDefault();
          void send('negative');
        }}
      >
        <label for="export-feedback-note" class="sr-only">Optional note about this export</label>
        <input
          id="export-feedback-note"
          bind:value={note}
          maxlength="500"
          placeholder="Optional note, no private scenario text"
          class="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-canvas px-3 text-fg placeholder:text-fg-faint focus:border-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent coarse:text-base"
        />
        <button
          type="submit"
          class="min-h-11 rounded-lg bg-accent-action px-4 font-medium text-accent-action-fg enabled:hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
          disabled={busy}>{busy ? 'Sending…' : 'Send'}</button
        >
      </form>
    {/if}
    <p role="status" class="text-xs empty:sr-only {sent ? 'order-first' : 'w-full'}">{status}</p>
  </aside>
{/if}
