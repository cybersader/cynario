<script lang="ts">
  import { tick } from 'svelte';
  import { readSavedScenarioLibrary } from '@/lib/storage';
  import { SCENARIO_SUBMISSION_URL } from '@/lib/issueLink';
  import { downloadSubmissionZip } from '@/lib/submissionZip';
  import { Button, IconButton } from '@/lib/ui';
  import { activeConfirm } from '@/stores/confirmStore';
  import type { Scenario } from '@/types/scenario';
  import FeedbackDialog from '../FeedbackDialog.svelte';

  let {
    open,
    scenario = null,
    onclose,
  }: { open: boolean; scenario?: Scenario | null; onclose: () => void } = $props();

  const id = $props.id();
  const file = 'M6 3h8l5 5v13H6zM14 3v6h5M10 13h5M10 17h5';
  const external = 'M14 4h6v6M20 4 10 14M10 5H4v15h15v-6';
  const send = 'm21 3-7 18-3-8-8-3zM11 13 21 3';
  const chevron = 'm9 6 6 6-6 6';
  const edited = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

  let sheet = $state<HTMLDivElement>();
  let heading = $state<HTMLHeadingElement>();
  let saved = $state.raw<Scenario[]>([]);
  let filter = $state('');
  const query = $derived(filter.trim().toLowerCase());
  const matches = $derived(
    query ? saved.filter((item) => item.meta.title.toLowerCase().includes(query)) : saved
  );
  let unavailable = $state(false);
  let choice = $state.raw<Scenario | 'external' | null>(null);
  const selected = $derived(scenario ?? (choice === 'external' ? null : choice));
  const reviewing = $derived(!!scenario || !!choice);
  let feedbackTrigger = $state<HTMLButtonElement>();
  let busy = $state(false);
  let note = $state('');
  let session = 0;

  $effect(() => {
    if (!open || !heading) return;
    const opener = document.activeElement;
    const library = scenario ? [] : readSavedScenarioLibrary();
    saved =
      library?.sort((a, b) => Date.parse(b.meta.modified) - Date.parse(a.meta.modified)) ?? [];
    unavailable = library === null;
    heading.focus();
    return () => {
      session++;
      saved = [];
      filter = '';
      choice = null;
      feedbackTrigger = undefined;
      busy = false;
      note = '';
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  });

  async function choose(next: typeof choice) {
    choice = next;
    note = '';
    await tick();
    if (open && sheet && heading) {
      sheet.scrollTop = 0;
      heading.focus();
    }
  }

  async function download(event: MouseEvent) {
    if (!selected || busy || $activeConfirm) return;
    const button = event.currentTarget;
    const started = session;
    busy = true;
    note = '';
    try {
      const result = await downloadSubmissionZip(selected);
      if (started === session) {
        note = result === 'downloaded' ? 'ZIP download started.' : 'ZIP download cancelled.';
      }
    } catch {
      if (started === session) note = 'Could not prepare the ZIP. Please try again.';
    } finally {
      if (started === session) {
        busy = false;
        await tick();
        if (
          button instanceof HTMLElement &&
          button.isConnected &&
          document.activeElement === document.body
        ) {
          button.focus();
        }
      }
    }
  }

  async function closeFeedback() {
    const trigger = feedbackTrigger;
    feedbackTrigger = undefined;
    // Wait until the review sheet is visible and no longer inert before returning focus.
    await tick();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  // Consent and native feedback dialogs handle their own keys above this sheet.
  function onKeydown(event: KeyboardEvent) {
    if (!open || !sheet || $activeConfirm || feedbackTrigger || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onclose();
    } else if (event.key === 'Tab') {
      const controls = sheet.querySelectorAll<HTMLElement>(
        ':is(button:not(:disabled), input, a[href], summary)'
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      const current = document.activeElement;
      if (
        current === heading ||
        !sheet.contains(current) ||
        current === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? heading)?.focus();
      }
    }
  }
</script>

<svelte:window onkeydowncapture={onKeydown} />

{#snippet icon(d: string, size = 18)}
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    class="shrink-0"
    aria-hidden="true"
  >
    <path {d} />
  </svg>
{/snippet}

{#if open}
  <div
    class="fixed inset-0 z-[80] flex items-end justify-center bg-canvas/70 backdrop-blur-sm sm:items-center sm:p-5"
    inert={!!$activeConfirm || !!feedbackTrigger}
    class:invisible={!!feedbackTrigger}
  >
    <button
      type="button"
      tabindex="-1"
      aria-label="Dismiss submission"
      class="absolute inset-0 cursor-default"
      disabled={busy}
      onclick={onclose}
    ></button>
    <div
      bind:this={sheet}
      role="dialog"
      aria-modal="true"
      aria-labelledby="{id}-title"
      class="relative max-h-[94dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-2xl border border-border bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-[15px] leading-normal text-fg shadow-2xl [overflow-wrap:anywhere] sm:rounded-2xl sm:p-6"
    >
      <header class="mb-2 flex items-start justify-between gap-2">
        <div>
          <p class="mb-1.5 flex items-center gap-2 text-[13px] font-semibold text-accent-strong">
            {@render icon(send)} Marketplace
          </p>
          <h2
            bind:this={heading}
            id="{id}-title"
            tabindex="-1"
            class="text-xl font-bold leading-tight tracking-tight outline-none sm:text-[22px]"
          >
            {reviewing ? 'Submit a scenario for review' : 'Submit a scenario'}
          </h2>
        </div>
        <IconButton
          aria-label="Close"
          class="min-h-11 min-w-11 shrink-0"
          disabled={busy}
          onclick={onclose}
        >
          {@render icon('m6 6 12 12M6 18 18 6', 20)}
        </IconButton>
      </header>
      {#if !reviewing}
        <p class="text-sm text-fg-muted">Choose what you want to share for public review.</p>
        <h3 class="mb-2 mt-5 text-base font-semibold">
          Saved on this device
          {#if saved.length > 3}
            <span class="text-sm font-normal text-fg-muted">({saved.length})</span>
          {/if}
        </h3>
        {#if saved.length > 5}
          <input
            type="search"
            aria-label="Filter saved scenarios"
            placeholder="Filter saved scenarios..."
            bind:value={filter}
            class="mb-2 min-h-11 w-full rounded-lg border border-border-strong bg-canvas px-3 text-base text-fg placeholder:text-fg-muted focus-visible:outline-accent-mark sm:text-sm"
          />
        {/if}
        <div class="max-h-[min(42dvh,18rem)] space-y-1 overflow-y-auto overscroll-contain">
          {#each matches as item (item.id)}
            <button
              type="button"
              class="pick rounded-lg px-3 py-2.5 hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-mark"
              onclick={() => choose(item)}
            >
              {@render icon(file)}
              <span class="min-w-0 flex-1 text-fg"
                >{item.meta.title}
                {#if Number.isFinite(Date.parse(item.meta.modified))}
                  <small>Edited {edited.format(new Date(item.meta.modified))}</small>
                {/if}
              </span>
              {@render icon(chevron)}
            </button>
          {:else}
            <p role="status" class="py-3 text-sm text-fg-muted">
              {#if saved.length}
                No matching scenarios
              {:else}
                {unavailable
                  ? 'Could not read saved scenarios on this device.'
                  : 'No saved scenarios found on this device.'}
              {/if}
            </p>
          {/each}
        </div>
        <button
          type="button"
          class="pick mt-4 rounded-lg bg-surface-2 px-3 py-3 hover:bg-accent-tint/15 focus-visible:outline-accent-mark"
          onclick={() => choose('external')}
        >
          {@render icon(external)}
          <span class="min-w-0 flex-1"
            >I have a ZIP or public link
            <small>Choose how to send it for review.</small>
          </span>
          {@render icon(chevron)}
        </button>
        <p class="mt-2 text-[13px] text-fg-muted">
          Nothing is uploaded when you choose a scenario.
        </p>
      {:else}
        <p class="text-balance text-sm text-fg-muted">
          Reviewed before listing. Accepted original work uses CC BY 4.0.
        </p>
        {#if selected}
          <div class="mt-4 flex flex-wrap items-center gap-2 border-y border-border py-3 sm:gap-3">
            <span class="hidden text-accent-strong sm:block">{@render icon(file, 24)}</span>
            <div class="min-w-0 flex-1">
              <strong class="font-semibold">{selected.meta.title}</strong>
              <small>From My scenarios</small>
            </div>
            <Button variant="secondary" class="min-h-11" disabled={busy} onclick={download}>
              {@render icon('M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5')}
              {busy ? 'Preparing ZIP...' : 'Download ZIP'}
            </Button>
          </div>
          <p role="status" class="text-sm text-fg-muted empty:hidden">{note}</p>
        {/if}
        <ul class="mt-4 space-y-3 text-sm text-fg-muted">
          <li id="{id}-warning" class="flex gap-2.5">
            <span class="mt-0.5 text-warning">
              {@render icon(
                'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2q-8 10 0 20 8-10 0-20Z'
              )}
            </span>
            <p>
              <strong class="font-semibold text-warning">Public on GitHub:</strong>
              Your post and attachments are public right away. Use fictional examples only, with no private
              links or learner data.
            </p>
          </li>
          <li class="flex gap-2.5">
            <span class="mt-0.5 text-accent-strong">
              {@render icon('M3 4h18v12H3zM12 16v4M8 20h8')}
            </span>
            <p>
              <strong class="font-semibold text-fg">Best on desktop for ZIPs:</strong>
              Phone browsers can make attaching a ZIP awkward. Paste a public link on mobile, or finish
              from desktop.
            </p>
          </li>
        </ul>
        <details class="group mt-1 text-sm">
          <summary
            class="flex min-h-11 cursor-pointer list-none items-center gap-2.5 rounded-md font-semibold text-accent-strong hover:underline focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden"
          >
            <span class="group-open:rotate-90">{@render icon(chevron)}</span>
            What maintainers check
          </summary>
          <ul class="list-disc space-y-1.5 pb-3 pl-10 text-fg-muted">
            <li>
              Attach a ZIP or share a public link. Describe the audience, learning goal and play
              time.
            </li>
            <li>Say who to credit. List sources, adaptations and media permissions.</li>
            <li>
              CC BY 4.0 lets others share and adapt accepted original work, including commercially,
              with credit.
            </li>
          </ul>
        </details>
        <p class="text-balance text-[13px] text-fg-muted">
          Cynario never uploads your files. You choose what to attach.
        </p>
        <footer
          class="mt-3 flex flex-wrap items-center justify-between gap-x-2 border-t border-border pt-3"
        >
          {#if !scenario}
            <button
              type="button"
              class="inline-flex min-h-11 items-center justify-center gap-1 rounded-md text-sm font-semibold text-accent-strong hover:underline focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              disabled={busy}
              onclick={() => choose(null)}
            >
              {@render icon('m15 6-6 6 6 6')} Back to choices
            </button>
          {/if}
          <a
            class="ml-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-accent-action px-4 py-2 text-sm font-semibold text-accent-action-fg hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            href={SCENARIO_SUBMISSION_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby="{id}-warning"
          >
            Open GitHub form <span class="sr-only">in a new tab</span>{@render icon(external)}
          </a>
          <div class="flex w-full justify-center sm:justify-end">
            <button
              type="button"
              class="min-h-11 rounded-md text-sm text-fg-muted hover:underline focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
              aria-haspopup="dialog"
              disabled={busy}
              onclick={(event) => (feedbackTrigger = event.currentTarget)}
            >
              No GitHub account? <span class="font-semibold text-accent-strong"
                >Send via Feedback</span
              >
            </button>
          </div>
        </footer>
      {/if}
    </div>
  </div>
  {#if feedbackTrigger}
    <FeedbackDialog
      initialCategory="other"
      messagePlaceholder="For Marketplace review, paste a public link and describe the audience and learning goal."
      onClose={closeFeedback}
    />
  {/if}
{/if}

<style>
  .pick {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    /* Four single-line titles fit the 18rem list with the row gaps. */
    min-height: 4.25rem;
    text-align: left;
    font-weight: 600;
    color: rgb(var(--accent-strong));
  }
  small {
    display: block;
    margin-top: 0.125rem;
    font-size: 13px;
    font-weight: 400;
    color: rgb(var(--fg-muted));
  }
</style>
