<script lang="ts">
  import { exportCompleted } from '@/lib/telemetry/milestones';
  import { onDestroy, onMount, tick } from 'svelte';
  import Icon from '../scenario-detail/RunReviewIcon.svelte';
  import { inspectProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
  import { previewRunReport } from '../scenario-detail/previewRunReport';
  import RunReport from '../scenario-detail/RunReport.svelte';
  import RunExportPanel from '../scenario-detail/RunExportPanel.svelte';
  import { getScenario } from '@/lib/storage';
  import { readSoloRun, type SoloRunV1 } from '@/lib/runHistory/soloRuns';
  import { runReportFromSolo, type SoloRunAudience } from '@/lib/runExport/soloRunReport';
  import {
    EMPTY_RUN_DETAILS,
    runExportBasename,
    runExportCsv,
    runExportFilename,
    runExportJson,
    type RunExportAudience,
    type RunExportChoice,
    type RunTypedDetails,
  } from '@/lib/runExport/runExport';
  import { readRunDetails, writeRunDetails } from '@/lib/runExport/runDetails';
  import { downloadText } from '@/lib/runExport/downloadText';
  import { printWithTitle, type PrintJob } from '@/lib/runExport/printWithTitle';
  import type { Scenario } from '@/types/scenario';

  /** Review of one solo Player run saved on this device (`/scenarios/review?id=…&solo=…`). */
  let {
    scenarioId,
    runId,
    autoPrint = false,
    openExport = false,
    onexported,
  }: {
    scenarioId: string;
    runId: string;
    autoPrint?: boolean;
    openExport?: boolean;
    onexported?: () => void;
  } = $props();

  let scenario: Scenario | null = $state.raw(null);
  let run: SoloRunV1 | null = $state.raw(null);
  let loaded = $state(false);
  let mapEnabled = $state(false);
  function setMap(v: boolean) {
    endPrint();
    mapEnabled = v;
  }
  let appendixMode =
    $state<import('../scenario-detail/SceneAppendixOptions.svelte').SceneAppendixMode>('off');
  let audience = $state<SoloRunAudience>('participant');
  let details = $state.raw<RunTypedDetails>(EMPTY_RUN_DETAILS);
  let confirming = $state<null | { after: () => void; protectedCopy?: boolean }>(null);
  let acknowledged = $state(false);
  let sheetOpen = $state(false);
  let printing = $state(false);
  let status = $state('');
  let confirmHeading: HTMLHeadingElement | undefined = $state();

  const report = $derived(
    scenario && run
      ? runReportFromSolo({
          scenario,
          run,
          audience,
          details,
          exportedAt: new Date().toISOString(),
        })
      : null
  );

  onMount(() => {
    scenario = getScenario(scenarioId) ?? null;
    run = readSoloRun(scenarioId, runId);
    details = readRunDetails(scenarioId, runId);
    loaded = true;
    if (openExport && window.matchMedia?.('(max-width: 63.99rem)').matches) sheetOpen = true;
    if (autoPrint && scenario && run) void tick().then(() => print());
    // Leaving ends any print job. A page restored from the back/forward cache reloads, so a
    // Full facilitator view and its opt-in PDF additions always need a fresh choice.
    const onPageHide = () => endPrint();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  });

  function askFull(after: () => void) {
    acknowledged = false;
    confirming = { after };
    sheetOpen = false;
    void tick().then(() => confirmHeading?.focus());
  }
  function chooseAudience(next: RunExportAudience) {
    if (audience !== next) {
      appendixMode = 'off';
      mapEnabled = false;
    }
    if (next === 'full-facilitator' && audience !== 'full-facilitator')
      askFull(() => (audience = 'full-facilitator'));
    else if (next === 'participant') audience = 'participant';
  }
  /** Full facilitator content asks again before it leaves the page, like a presented run. */
  function guarded(action: () => void) {
    if (audience === 'full-facilitator') askFull(action);
    else action();
  }
  // `printing` (the expanded print layout, and for Full facilitator the only state in which the
  // page prints at all) follows the print job, not the print() call: some phones render the
  // printed copy after print() returns. A different report (audience, details) or leaving the
  // page ends the job, so a later Ctrl+P never prints Full facilitator content without consent.
  let printJob: PrintJob | null = null;
  let printedReport: typeof report = null;
  function endPrint() {
    const job = printJob;
    printJob = null;
    printedReport = null;
    printing = false;
    job?.end();
  }
  $effect(() => {
    const currentReport = report;
    if (printedReport && currentReport !== printedReport) endPrint();
  });
  onDestroy(endPrint);

  async function print() {
    endPrint();
    const consented = report;
    if (!consented) return;
    printedReport = consented;
    printing = true;
    await tick();
    if (report !== consented) return endPrint();
    try {
      // Save as PDF suggests the page title, so print under the same name as the JSON and CSV.
      const job = printWithTitle(runExportBasename(consented.data), undefined, () => {
        if (printedReport !== consented) return;
        printJob = null;
        printedReport = null;
        printing = false;
      });
      if (!job.ended()) printJob = job;
      else if (!printJob) endPrint();
      // The browser confirms print handoff only. It does not expose file size or save vs cancel.
      exportCompleted('pdf');
      onexported?.();
    } catch {
      endPrint();
      status = 'Printing is not available in this browser.';
    }
  }
  function exportRun(choice: RunExportChoice) {
    sheetOpen = false;
    if (!report) return;
    if (choice === 'preview') {
      endPrint();
      const consented = report;
      const handling = inspectProtectedTransferPolicy(scenarioId);
      if (!handling.ok) {
        status = 'Source handling could not be verified.';
        return;
      }
      const current = () => {
        const fresh = inspectProtectedTransferPolicy(scenarioId);
        return (
          report === consented && fresh.ok && (!fresh.protectedSource || handling.protectedSource)
        );
      };
      const open = () => {
        if (!current()) {
          status = 'Run or source handling changed. Open the preview again.';
          return;
        }
        printedReport = consented;
        try {
          printJob = previewRunReport(
            consented,
            details,
            current,
            () => {
              endPrint();
              onexported?.();
            },
            appendixMode,
            mapEnabled,
            run?.playLog.created ?? null
          );
        } catch {
          endPrint();
          status = 'PDF preview is unavailable.';
        }
      };
      if (handling.protectedSource) {
        acknowledged = false;
        confirming = { after: open, protectedCopy: true };
        void tick().then(() => confirmHeading?.focus());
        // Full facilitator was confirmed when this screen switched to it; the preview shows that
        // same report, so it does not ask again.
      } else open();
      return;
    }
    if (choice === 'report') return guarded(() => void print());
    if (choice !== 'json' && choice !== 'csv') return;
    guarded(() => {
      const json = choice === 'json';
      const filename = runExportFilename(report.data, json ? 'json' : 'csv');
      const saved = downloadText(
        filename,
        json ? runExportJson(report.data) : runExportCsv(report.data),
        json ? 'application/json' : 'text/csv;charset=utf-8'
      );
      status = saved
        ? `Download started: ${filename}. Check your downloads folder.`
        : 'The file could not be saved.';
      if (saved) onexported?.();
    });
  }
  function saveDetails(next: RunTypedDetails): boolean {
    if (!writeRunDetails(scenarioId, runId, next)) return false;
    details = next;
    return true;
  }
  const homeHref = $derived(`/scenarios/detail?${new URLSearchParams({ id: scenarioId })}`);
  const historyHref = $derived(`/scenarios/review?${new URLSearchParams({ id: scenarioId })}`);
</script>

<div
  class="solo-review"
  class:printing
  class:privileged={audience === 'full-facilitator'}
  data-solo-review
>
  <nav aria-label="Run navigation">
    <a href={homeHref}><Icon name="back" size={16} />Scenario Home</a>
    <a href={historyHref} class="history"><Icon name="history" size={16} />Run history</a>
  </nav>
  {#if loaded && !report}
    <section class="missing">
      <h1>{run ? 'This run no longer matches the Scenario' : 'Run not found on this device'}</h1>
      <p>
        {run
          ? 'The saved run does not replay against the current Scenario, so it cannot be shown.'
          : 'It may have been deleted, or it was saved in another browser.'}
      </p>
      <a href={historyHref}><Icon name="history" size={16} />Back to run history</a>
    </section>
  {:else if report}
    <div class="review-grid">
      <div class="review-main" inert={!!confirming || sheetOpen}>
        <RunReport
          {appendixMode}
          {mapEnabled}
          {report}
          {audience}
          onaudience={chooseAudience}
          {details}
          ondetails={saveDetails}
          forPrint={printing}
        >
          {#snippet afterAudience()}
            <button
              type="button"
              class="export-open"
              onclick={() => {
                sheetOpen = true;
                void tick().then(() => document.getElementById('run-export-sheet')?.focus());
              }}
              aria-haspopup="dialog"
              data-run-export-open><Icon name="export" size={18} />Export this run</button
            >
          {/snippet}
        </RunReport>
        <p class="status" role="status" aria-live="polite">{status}</p>
      </div>
      <aside class="export-side" aria-labelledby="run-export-heading" inert={!!confirming}>
        <RunExportPanel
          appendixMode={audience === 'full-facilitator' &&
          !report?.display.historicalVisualsUnavailable &&
          report?.data.scenesNotPresented?.length
            ? appendixMode
            : undefined}
          {mapEnabled}
          onmap={audience === 'full-facilitator' && report?.display.narrativeMap
            ? setMap
            : undefined}
          onappendix={(value) => {
            endPrint();
            appendixMode = value;
          }}
          audienceLabel={audience === 'full-facilitator'
            ? 'Full facilitator'
            : 'Participant record'}
          onexport={exportRun}
          showBundle={false}
          typedAnswersWarning
          {status}
        />
      </aside>
    </div>
  {/if}
  {#if sheetOpen && report}
    <div class="sheet-layer">
      <button
        type="button"
        class="sheet-backdrop"
        aria-label="Close export"
        tabindex="-1"
        onclick={() => (sheetOpen = false)}
      ></button>
      <div
        class="sheet"
        id="run-export-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-export-sheet-heading"
        tabindex="-1"
        onkeydown={(event) => {
          if (event.key === 'Escape') sheetOpen = false;
        }}
      >
        <span class="grip" aria-hidden="true"></span>
        <button
          type="button"
          class="sheet-close"
          aria-label="Close export"
          onclick={() => (sheetOpen = false)}><Icon name="close" size={18} /></button
        >
        <RunExportPanel
          appendixMode={audience === 'full-facilitator' &&
          !report?.display.historicalVisualsUnavailable &&
          report?.data.scenesNotPresented?.length
            ? appendixMode
            : undefined}
          {mapEnabled}
          onmap={audience === 'full-facilitator' && report?.display.narrativeMap
            ? setMap
            : undefined}
          onappendix={(value) => {
            endPrint();
            appendixMode = value;
          }}
          headingId="run-export-sheet-heading"
          audienceLabel={audience === 'full-facilitator'
            ? 'Full facilitator'
            : 'Participant record'}
          onexport={exportRun}
          showBundle={false}
          typedAnswersWarning
          {status}
        />
      </div>
    </div>
  {/if}
  {#if confirming}
    <div
      class="modal-layer"
      role="presentation"
      onkeydown={(event) => {
        if (event.key === 'Escape') confirming = null;
      }}
    >
      <section
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="solo-confirm-heading"
        data-solo-confirm
      >
        <h2 id="solo-confirm-heading" tabindex="-1" bind:this={confirmHeading}>
          <Icon name="warning" />{confirming.protectedCopy
            ? 'Preview protected run content?'
            : 'Confirm Full facilitator'}
        </h2>
        <p>
          {#if confirming.protectedCopy}This PDF contains protected scenario content and recorded
            run details for the selected audience. Anyone with a saved copy can read it.{/if}
          {#if !confirming.protectedCopy || audience === 'full-facilitator'}This view and its files
            can include facilitator notes, support documents, final variables and Scenes that were
            not played. Anyone with a printed or saved copy can read it.{/if}
        </p>
        <label class="ack"
          ><input type="checkbox" bind:checked={acknowledged} data-solo-acknowledge /> I am allowed to
          make this copy.</label
        >
        <div class="modal-actions">
          <button
            type="button"
            class="primary"
            disabled={!acknowledged}
            onclick={() => {
              const next = confirming?.after;
              confirming = null;
              next?.();
            }}
            data-solo-confirm-yes>Continue</button
          >
          <button type="button" onclick={() => (confirming = null)} data-solo-confirm-no
            >Cancel</button
          >
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
  .solo-review {
    --surface: var(--review-paper, rgb(var(--surface)));
    --border: var(--review-line, rgb(var(--border-strong)));
    --ink: rgb(var(--fg));
    --muted: rgb(var(--fg-muted));
    --button: rgb(var(--surface-2));
    --focus: rgb(var(--accent-strong));
    color: var(--ink);
    font:
      1rem/1.5 system-ui,
      sans-serif;
  }
  nav {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.65rem;
  }
  nav a,
  .missing a {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
    color: var(--muted);
    text-decoration: none;
    font-size: 0.9rem;
  }
  nav .history {
    color: var(--ink);
    font-weight: 650;
  }
  .missing h1 {
    font-size: 1.6rem;
    font-weight: 750;
    margin: 1.5rem 0 0.5rem;
  }
  .review-grid {
    display: grid;
    gap: 1.5rem;
    margin-top: 1.25rem;
  }
  .review-main {
    min-width: 0;
  }
  .export-side {
    display: none;
  }
  .export-open {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 48px;
    margin-top: 1rem;
    border: 0;
    border-radius: 0.6rem;
    background: var(--focus);
    color: var(--surface);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }
  .status:empty {
    display: none;
  }
  @media (min-width: 64rem) {
    .review-grid {
      grid-template-columns: minmax(0, 1fr) 20rem;
      gap: 2.5rem;
      align-items: start;
    }
    .export-side {
      display: block;
      position: sticky;
      top: 1rem;
      border: 1px solid var(--border);
      border-radius: 0.85rem;
      padding: 1rem 1.1rem;
      background: var(--surface);
    }
    .export-open {
      display: none;
    }
  }
  .sheet-layer,
  .modal-layer {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
  }
  .sheet-layer {
    align-items: flex-end;
  }
  .sheet-backdrop,
  .modal-layer {
    background: rgb(0 0 0 / 0.42);
  }
  .sheet-backdrop {
    position: absolute;
    inset: 0;
    border: 0;
    padding: 0;
  }
  .sheet {
    position: relative;
    width: 100%;
    max-height: 88vh;
    overflow: auto;
    background: var(--surface);
    border-radius: 1.1rem 1.1rem 0 0;
    padding: 0.6rem 1.15rem calc(1.1rem + env(safe-area-inset-bottom));
  }
  .sheet:focus {
    outline: none;
  }
  .grip {
    display: block;
    width: 2.6rem;
    height: 0.3rem;
    border-radius: 999px;
    background: var(--border);
    margin: 0 auto 0.6rem;
  }
  .sheet-close {
    position: absolute;
    right: 0.9rem;
    top: 1.1rem;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    border: 0;
    background: var(--button);
    color: var(--ink);
    cursor: pointer;
  }
  .modal-layer {
    align-items: center;
    justify-content: center;
    padding: 1rem;
  }
  .modal {
    width: min(34rem, 100%);
    background: var(--surface);
    border-radius: 0.85rem;
    border-top: 3px solid var(--focus);
    padding: 1.2rem 1.3rem;
  }
  .modal h2 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.2rem;
    font-weight: 700;
    margin: 0 0 0.6rem;
  }
  .ack {
    display: flex;
    gap: 0.6rem;
    align-items: flex-start;
    padding: 0.6rem 0;
    font-weight: 550;
  }
  .modal-actions {
    display: flex;
    gap: 0.6rem;
  }
  .modal-actions button {
    min-height: 44px;
    padding: 0 1rem;
    border-radius: 0.45rem;
    border: 1px solid var(--border);
    background: var(--button);
    color: var(--ink);
    font: inherit;
    font-weight: 650;
    cursor: pointer;
  }
  .modal-actions .primary:not(:disabled) {
    background: var(--ink);
    color: var(--surface);
  }
  .modal-actions button:disabled {
    opacity: 0.55;
  }
  @media print {
    /* Full facilitator prints only from Export, after its confirmation, while that job is open. */
    .solo-review.privileged:not(.printing) {
      display: none;
    }
    nav,
    .export-side,
    .export-open,
    .status,
    .sheet-layer,
    .modal-layer {
      display: none !important;
    }
    .review-grid {
      display: block;
      margin: 0;
    }
    :global(html:has([data-solo-review])) {
      color-scheme: light;
      background: #fff;
    }
  }
</style>
