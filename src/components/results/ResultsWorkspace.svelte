<script lang="ts">
  import { onMount } from 'svelte';
  import { getScenarios } from '@/lib/storage';
  import {
    facilitatorOutcomeLabel,
    groupFacilitatorResults,
    inspectPortableResult,
    matchPortableResultScenario,
    MAX_RESULT_TEXT_LENGTH,
    resultsCsv,
    resultsCsvFilename,
    type FacilitatorResultRow,
    type PortableResultEvidence,
  } from '@/lib/resultEvidence';
  import { Badge, Button } from '@/lib/ui';

  interface ImportedRow extends FacilitatorResultRow {
    filename: string;
  }

  interface RefusedFile {
    filename: string;
    reason: string;
  }

  const PARTICIPANT_INSTRUCTIONS =
    'Complete the Scenario, choose Save results, download the result file, and send it to me through our agreed channel.';

  let fileInput = $state<HTMLInputElement>();
  let fallbackArea = $state<HTMLTextAreaElement>();
  let rows = $state<ImportedRow[]>([]);
  let refused = $state<RefusedFile[]>([]);
  let duplicateFiles = $state<string[]>([]);
  let processing = $state(false);
  let dragging = $state(false);
  let hydrated = $state(false);
  let copyNotice = $state('');
  let copyFallback = $state(false);
  let localScenarios = $state(getScenarios());

  const groups = $derived(groupFacilitatorResults(rows));

  const reviewedCount = $derived(rows.filter((row) => row.reviewed).length);
  const attentionCount = $derived(
    rows.filter((row) => row.scenarioStatus === 'unavailable' || row.routeStatus === 'invalid')
      .length
  );

  onMount(() => {
    localScenarios = getScenarios();
    hydrated = true;
  });

  async function importFiles(files: readonly File[]) {
    if (processing || files.length === 0) return;
    processing = true;
    try {
      const known = new Set(rows.map((row) => row.result.body.resultId));
      for (const file of files) {
        if (file.size > MAX_RESULT_TEXT_LENGTH) {
          refused = [
            ...refused,
            { filename: file.name, reason: 'This result file is too large to inspect safely.' },
          ];
          continue;
        }
        let text: string;
        try {
          text = await file.text();
        } catch {
          refused = [...refused, { filename: file.name, reason: 'This file could not be read.' }];
          continue;
        }
        const inspection = await inspectPortableResult(text);
        if (!inspection.ok) {
          refused = [...refused, { filename: file.name, reason: inspection.reason }];
          continue;
        }
        if (known.has(inspection.result.body.resultId)) {
          duplicateFiles = [...duplicateFiles, file.name];
          continue;
        }
        known.add(inspection.result.body.resultId);
        const match = await matchPortableResultScenario(inspection.result, localScenarios);
        rows = [
          ...rows,
          {
            filename: file.name,
            result: inspection.result,
            scenarioStatus: match.status,
            routeStatus:
              match.status === 'unavailable' ? 'unavailable' : match.route.ok ? 'valid' : 'invalid',
            reviewed: false,
          },
        ];
      }
    } finally {
      processing = false;
      if (fileInput) fileInput.value = '';
    }
  }

  function chooseFiles() {
    fileInput?.click();
  }

  function handleFileInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    void importFiles([...(input.files ?? [])]);
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    void importFiles([...(event.dataTransfer?.files ?? [])]);
  }

  function toggleReviewed(resultId: string) {
    rows = rows.map((row) =>
      row.result.body.resultId === resultId ? { ...row, reviewed: !row.reviewed } : row
    );
  }

  function clearAll() {
    rows = [];
    refused = [];
    duplicateFiles = [];
  }

  function downloadCsv() {
    if (rows.length === 0) return;
    const blob = new Blob([resultsCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = resultsCsvFilename(rows);
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function copyParticipantInstructions() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard access is unavailable.');
      await navigator.clipboard.writeText(PARTICIPANT_INSTRUCTIONS);
      copyFallback = false;
      copyNotice = 'Participant instructions copied.';
    } catch {
      copyFallback = true;
      copyNotice = 'Clipboard access was blocked. Select and copy the instructions below.';
      requestAnimationFrame(() => selectFallback());
    }
  }

  function selectFallback() {
    fallbackArea?.focus();
    fallbackArea?.select();
    fallbackArea?.setSelectionRange(0, fallbackArea.value.length);
  }

  function participant(result: PortableResultEvidence): string {
    return result.body.participantClaim?.label ?? 'Anonymous participant';
  }

  function outcome(result: PortableResultEvidence): string {
    return facilitatorOutcomeLabel(result) ?? 'Complete';
  }

  function formatAverage(value: number): string {
    return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  }

  function formatCompleted(value: string): string {
    return new Date(value).toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
</script>

<div class="space-y-5" data-results-workspace data-hydrated={hydrated}>
  <section class="rounded-2xl border border-border bg-surface shadow-sm">
    <header class="border-b border-border px-5 py-4 sm:px-6">
      <h2 class="text-xl font-semibold text-fg">Review result files</h2>
      <p class="mt-1 max-w-3xl text-sm leading-relaxed text-fg-muted">
        Open completed `.cynario-result` files here. Checks happen on this device; nothing is
        uploaded. Imported rows and review marks clear when this page reloads.
      </p>
    </header>

    <div class="p-5 sm:p-6">
      <button
        type="button"
        class={`flex min-h-[132px] w-full flex-col items-center justify-center rounded-xl border border-dashed px-5 py-6 text-center transition-colors ${dragging ? 'border-accent bg-accent/[0.08]' : 'border-border-strong bg-inset hover:border-accent hover:bg-surface-2'}`}
        onclick={chooseFiles}
        ondragenter={(event) => {
          event.preventDefault();
          dragging = true;
        }}
        ondragover={(event) => event.preventDefault()}
        ondragleave={() => (dragging = false)}
        ondrop={handleDrop}
      >
        <svg
          class="h-7 w-7 text-accent-strong"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          aria-hidden="true"
        >
          <path d="M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4" />
        </svg>
        <span class="mt-2 text-sm font-semibold text-fg">
          {processing ? 'Checking result files…' : 'Choose or drop result files'}
        </span>
        <span class="mt-1 text-xs text-fg-muted"
          >Select several `.cynario-result` files at once.</span
        >
      </button>
      <input
        class="hidden"
        type="file"
        multiple
        accept=".cynario-result,.json,application/json"
        bind:this={fileInput}
        onchange={handleFileInput}
      />
    </div>
  </section>

  {#if rows.length > 0 || refused.length > 0 || duplicateFiles.length > 0}
    <section class="rounded-2xl border border-border bg-surface shadow-sm">
      <header
        class="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
      >
        <div>
          <h2 class="text-lg font-semibold text-fg">Session results</h2>
          <p class="mt-0.5 text-xs text-fg-muted">
            {rows.length} accepted, {reviewedCount} reviewed, {attentionCount} need attention
          </p>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button class="min-h-[44px]" variant="ghost" onclick={clearAll}>Clear all</Button>
          <Button class="min-h-[44px]" disabled={rows.length === 0} onclick={downloadCsv}>
            Download CSV
          </Button>
        </div>
      </header>

      <div class="space-y-5 p-5 sm:p-6">
        {#if duplicateFiles.length > 0}
          <div
            class="rounded-xl border border-info/25 bg-info/[0.06] px-4 py-3 text-xs text-fg-muted"
          >
            <b class="text-fg"
              >{duplicateFiles.length} duplicate {duplicateFiles.length === 1
                ? 'file was'
                : 'files were'} skipped.</b
            >
            Deterministic result IDs prevent double-counting the same completed run.
          </div>
        {/if}

        {#if refused.length > 0}
          <div class="space-y-2">
            <p class="text-[11px] font-bold uppercase tracking-wider text-failure">Refused files</p>
            {#each refused as item, index (`${item.filename}-${index}`)}
              <div class="rounded-xl border border-failure/25 bg-failure/[0.05] px-4 py-3">
                <p class="break-all text-sm font-medium text-fg">{item.filename}</p>
                <p class="mt-1 text-xs text-failure">{item.reason}</p>
              </div>
            {/each}
          </div>
        {/if}

        {#each groups as group (group.fingerprint)}
          <section
            class="overflow-hidden rounded-xl border border-border"
            data-result-group={group.fingerprint}
          >
            <header class="bg-inset/60 px-4 py-3">
              <div class="min-w-0">
                <h3 class="truncate text-sm font-semibold text-fg">{group.title}</h3>
                <code class="block truncate text-[10px] text-fg-faint">{group.fingerprint}</code>
              </div>
              <dl class="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-fg-muted">
                <div class="flex items-baseline gap-1">
                  <dt>Accepted</dt>
                  <dd class="font-semibold text-fg">{group.aggregate.acceptedCount}</dd>
                </div>
                <div class="flex items-baseline gap-1">
                  <dt>Scored</dt>
                  <dd class="font-semibold text-fg">{group.aggregate.scoredCount}</dd>
                </div>
                {#if group.aggregate.averageScore !== null}
                  <div class="flex items-baseline gap-1">
                    <dt>Average score</dt>
                    <dd class="font-semibold text-fg">
                      {formatAverage(group.aggregate.averageScore)}
                    </dd>
                  </div>
                {/if}
                {#if group.aggregate.outcomeCounts.length > 0}
                  <div class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                    <dt>Outcomes</dt>
                    {#each group.aggregate.outcomeCounts as item (item.outcome)}
                      <dd class="font-semibold text-fg">{item.outcome} {item.count}</dd>
                    {/each}
                  </div>
                {/if}
                <div class="flex items-baseline gap-1">
                  <dt>Reviewed</dt>
                  <dd class="font-semibold text-fg">{group.aggregate.reviewedCount}</dd>
                </div>
                <div class="flex items-baseline gap-1">
                  <dt>Needs attention</dt>
                  <dd class="font-semibold text-fg">{group.aggregate.attentionCount}</dd>
                </div>
              </dl>
            </header>

            <div class="divide-y divide-border">
              {#each group.rows as row (row.result.body.resultId)}
                <article class="px-4 py-4">
                  <div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <p class="font-semibold text-fg">{participant(row.result)}</p>
                        {#if row.result.body.participantClaim}
                          <Badge tone="neutral">Self-asserted</Badge>
                        {:else}
                          <Badge tone="neutral">Anonymous</Badge>
                        {/if}
                        <Badge tone="success">Device signature valid</Badge>
                        {#if row.scenarioStatus === 'matched'}
                          <Badge tone="success">Scenario matched</Badge>
                        {:else}
                          <Badge tone="warning">Scenario unavailable</Badge>
                        {/if}
                        {#if row.routeStatus === 'valid'}
                          <Badge tone="success">Terminal route valid</Badge>
                        {:else if row.routeStatus === 'invalid'}
                          <Badge tone="failure">Route mismatch</Badge>
                        {:else}
                          <Badge tone="neutral">Route unchecked</Badge>
                        {/if}
                      </div>

                      <div class="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-fg-muted">
                        <span
                          ><b class="font-medium text-fg">Outcome:</b> {outcome(row.result)}</span
                        >
                        {#if row.result.body.run.outcomeRule?.scoreBand}
                          <span
                            ><b class="font-medium text-fg">Band:</b>
                            {row.result.body.run.outcomeRule.scoreBand}</span
                          >
                        {/if}
                        {#if typeof row.result.body.run.finalScore === 'number' && Number.isFinite(row.result.body.run.finalScore)}
                          <span
                            ><b class="font-medium text-fg">Score:</b>
                            {row.result.body.run.finalScore}</span
                          >
                        {/if}
                        <span
                          ><b class="font-medium text-fg">Completed:</b>
                          {formatCompleted(row.result.body.run.completedAt)}</span
                        >
                      </div>

                      <details class="mt-3 text-xs text-fg-muted">
                        <summary
                          class="inline-flex min-h-[44px] cursor-pointer items-center font-medium text-accent-strong"
                          >What these checks mean</summary
                        >
                        <div class="mt-2 grid gap-2 sm:grid-cols-2">
                          <p class="rounded-lg bg-inset p-2.5">
                            <b class="text-fg">Device signature:</b> unchanged since the included browser
                            key signed it, not a verified person or anti-cheat proof.
                          </p>
                          <p class="rounded-lg bg-inset p-2.5">
                            <b class="text-fg">Outcome and score:</b> signed recorded summary. Learner
                            inputs are excluded, so input-dependent values are not independently replay-verified.
                          </p>
                          <p class="rounded-lg bg-inset p-2.5">
                            <b class="text-fg">Scenario match:</b> exact local content fingerprint, not
                            authorship or publisher provenance.
                          </p>
                          <p class="rounded-lg bg-inset p-2.5">
                            <b class="text-fg">Facilitator review:</b> your local mark below; it is not
                            part of the participant-signed file.
                          </p>
                        </div>
                      </details>

                      <p class="mt-2 break-all text-[10px] text-fg-faint">
                        {row.filename}, {row.result.body.resultId}
                      </p>
                    </div>

                    <Button
                      class="min-h-[44px] flex-none"
                      variant={row.reviewed ? 'secondary' : 'ghost'}
                      onclick={() => toggleReviewed(row.result.body.resultId)}
                    >
                      {row.reviewed ? 'Reviewed ✓' : 'Mark reviewed'}
                    </Button>
                  </div>
                </article>
              {/each}
            </div>
          </section>
        {/each}
      </div>
    </section>
  {:else}
    <section class="rounded-2xl border border-border bg-surface px-5 py-8 shadow-sm sm:px-6">
      <div class="mx-auto max-w-2xl text-center">
        <p class="text-sm font-semibold text-fg">No results opened yet</p>
        <p class="mt-1 text-xs leading-relaxed text-fg-muted">
          Ask participants to complete the Scenario, choose Save results, download the result file,
          and send it through your agreed channel.
        </p>
        <div class="mt-4 flex justify-center">
          <Button class="min-h-[44px]" variant="secondary" onclick={copyParticipantInstructions}>
            Copy participant instructions
          </Button>
        </div>

        {#if copyNotice}
          <p class="mt-3 text-xs {copyFallback ? 'text-warning' : 'text-success'}" role="status">
            {copyNotice}
          </p>
        {/if}

        {#if copyFallback}
          <div class="mt-3 rounded-xl border border-warning/30 bg-warning/[0.05] p-3 text-left">
            <label class="text-xs font-medium text-fg" for="participant-copy-fallback">
              Participant instructions
            </label>
            <textarea
              id="participant-copy-fallback"
              bind:this={fallbackArea}
              readonly
              value={PARTICIPANT_INSTRUCTIONS}
              rows="3"
              class="mt-2 w-full resize-none rounded-md border border-border-strong bg-inset px-3 py-2 text-xs leading-relaxed text-fg focus:outline-none focus:ring-2 focus:ring-accent"
            ></textarea>
            <div class="mt-2 flex justify-end">
              <Button variant="secondary" size="sm" class="min-h-[44px]" onclick={selectFallback}>
                Select all
              </Button>
            </div>
          </div>
        {/if}
      </div>
    </section>
  {/if}
</div>
