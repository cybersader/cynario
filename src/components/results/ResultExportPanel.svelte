<script lang="ts">
  import { siteHooks } from '@/lib/telemetry/siteHooks';
  import type { Scenario } from '@/types/scenario';
  import type { PlayLog } from '@/lib/runtime/playLog';
  import { getOrCreateIdentity } from '@/lib/identity';
  import {
    buildPortableResult,
    portableResultFilename,
    serializePortableResult,
  } from '@/lib/resultEvidence';
  import { Input } from '@/lib/ui';
  import Icon from '../scenario-detail/RunReviewIcon.svelte';
  import CompletionLedgerRow from '../CompletionLedgerRow.svelte';

  let { scenario, log }: { scenario: Scenario; log: PlayLog } = $props();

  let participantLabel = $state('');
  let busy = $state(false);
  let error = $state('');
  let downloaded = $state('');

  async function createResult() {
    if (busy) return;
    busy = true;
    error = '';
    downloaded = '';
    try {
      const identity = await getOrCreateIdentity();
      const result = await buildPortableResult(scenario, log, identity, participantLabel);
      const filename = portableResultFilename(result);
      const blob = new Blob([serializePortableResult(result)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      downloaded = filename;
      siteHooks?.exportCompleted('json', blob.size);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : 'Could not create this result file.';
    } finally {
      busy = false;
    }
  }
</script>

<CompletionLedgerRow
  kind="result"
  label="For your facilitator"
  description="A signed result file to hand in. It leaves out your answers."
  action="Save results"
>
  <div class="text-[0.84375rem] leading-normal text-fg-muted">
    <p class="max-w-[64ch]">
      Nothing is uploaded. A device signature can reveal changes after download, but it does not
      verify identity or prove honest play.
    </p>

    <label class="field mt-4 block">
      <span class="font-semibold text-fg"
        >Name or participant code <span class="font-normal text-fg-faint"
          >(optional, self-asserted)</span
        ></span
      >
      <Input
        class="mt-1.5 block min-h-[44px]"
        value={participantLabel}
        maxlength="120"
        autocomplete="off"
        placeholder="Leave blank to stay anonymous"
        oninput={(event) => (participantLabel = event.currentTarget.value)}
      />
    </label>

    <details class="group mt-2.5">
      <summary
        class="inline-flex min-h-[44px] cursor-pointer list-none items-center gap-1.5 font-semibold text-fg focus-visible:ring-2 focus-visible:ring-accent [&::-webkit-details-marker]:hidden"
      >
        What’s in the result file?
        <span class="flex rotate-90 group-open:-rotate-90"><Icon name="next" size={15} /></span>
      </summary>
      <div class="contents-grid grid gap-5 pb-1.5 pt-1">
        <div>
          <p class="text-[11px] font-semibold uppercase tracking-wider text-success">Included</p>
          <ul class="mt-2 space-y-1.5">
            <li>Scenario title, version, and content fingerprint</li>
            <li>Route IDs, completion, outcome, score, and client times</li>
            <li>Optional label and public device-signing key</li>
          </ul>
        </div>
        <div>
          <p class="text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
            Not included
          </p>
          <ul class="mt-2 space-y-1.5">
            <li>Learner answers, captured input, or final variables</li>
            <li>Scenario prose, media, protected-source details, or passwords</li>
            <li>Private signing keys or other local data</li>
          </ul>
        </div>
      </div>
    </details>

    <div class="save-footer mt-3.5 flex flex-col gap-3.5">
      <p class="max-w-[46ch] text-[0.8125rem] text-fg-faint">
        Result files can reveal route, outcome, and score information. Share only with the intended
        facilitator.
      </p>
      <button
        type="button"
        class="min-h-12 flex-none rounded-lg border border-border-strong px-5 py-2 text-[0.90625rem] font-semibold text-fg hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
        disabled={busy}
        onclick={createResult}
      >
        {busy ? 'Preparing file…' : 'Download result file'}
      </button>
    </div>

    {#if error}
      <p class="mt-3 text-sm text-failure" role="alert">{error}</p>
    {/if}
    {#if downloaded}
      <p class="mt-3 text-sm text-success" role="status">
        Downloaded <code class="break-all">{downloaded}</code>. Keep the file until it reaches the
        facilitator.
      </p>
    {/if}
  </div>
</CompletionLedgerRow>

<style>
  @container (min-width: 38rem) {
    .field {
      max-width: 26rem;
    }
    .contents-grid {
      grid-template-columns: 1fr 1fr;
      gap: 1.75rem;
    }
    .save-footer {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 1.5rem;
    }
    .save-footer button {
      min-height: 44px;
    }
  }
</style>
