<script lang="ts">
  import CompletionLedgerRow from '../CompletionLedgerRow.svelte';
  import Icon from '../scenario-detail/RunReviewIcon.svelte';
  import type { Scenario } from '@/types/scenario';
  import { readSoloRun } from '@/lib/runHistory/soloRuns';
  import { runReportFromSolo } from '@/lib/runExport/soloRunReport';
  import { runExportCsv, runExportFilename, runExportJson } from '@/lib/runExport/runExport';
  import { downloadText } from '@/lib/runExport/downloadText';
  import { minutesText } from '@/lib/runExport/runReportFormat';

  /**
   * The solo run end screen's own records: the readable report, run data and spreadsheet of this
   * run, which stays saved on this device. The signed facilitator file is a separate export.
   */
  let { scenario, runId }: { scenario: Scenario; runId: string } = $props();
  let status = $state('');

  const run = $derived(readSoloRun(scenario.id, runId));
  const report = $derived(
    run
      ? runReportFromSolo({
          scenario,
          run,
          audience: 'participant',
          exportedAt: new Date().toISOString(),
        })
      : null
  );
  const answers = $derived(
    report?.data.steps.reduce((total, step) => total + (step.answers?.length ?? 0), 0) ?? 0
  );
  const reviewHref = $derived(
    `/scenarios/review?${new URLSearchParams({ id: scenario.id, solo: runId })}`
  );

  function save(kind: 'json' | 'csv') {
    if (!report) return;
    const json = kind === 'json';
    const filename = runExportFilename(report.data, kind);
    const ok = downloadText(
      filename,
      json ? runExportJson(report.data) : runExportCsv(report.data),
      json ? 'application/json' : 'text/csv;charset=utf-8'
    );
    status = ok ? `Download started: ${filename}.` : 'The file could not be saved.';
  }
</script>

{#if report}
  {@const scenes = report.data.steps.length}
  {@const duration = report.data.run.durationSeconds}
  <div data-solo-run-exports>
    {#snippet stats()}
      <span class="whitespace-nowrap">{scenes} {scenes === 1 ? 'Scene' : 'Scenes'},</span>
      {#if duration !== null}
        <span class="whitespace-nowrap">{minutesText(duration)},</span>
      {/if}
      <span class="whitespace-nowrap">{answers} {answers === 1 ? 'answer' : 'answers'}</span>
    {/snippet}
    <CompletionLedgerRow
      kind="saved"
      label="This run is saved on this device"
      description={stats}
      action="Review this run"
      href={reviewHref}
    />
    <CompletionLedgerRow
      kind="records"
      label="For your own records"
      description="A report, run data or a spreadsheet. They include what you typed."
      action="Download a copy"
    >
      <ul>
        <li>
          <a
            class="item"
            href={`${reviewHref}&print=1`}
            target="_blank"
            rel="noopener"
            data-solo-export="report"
          >
            <Icon name="report" size={18} />
            <span>
              <b>Readable report <span class="font-mono">PDF</span></b>
              <small>Your choices, answers and score, formatted to print or save as PDF.</small>
            </span>
            <Icon name="print" size={18} />
          </a>
        </li>
        <li>
          <button type="button" class="item" onclick={() => save('json')} data-solo-export="json">
            <Icon name="braces" size={18} />
            <span>
              <b>Run data <span class="font-mono">JSON</span></b>
              <small>Every step, answer and time in one documented file.</small>
            </span>
            <Icon name="download" size={18} />
          </button>
        </li>
        <li>
          <button type="button" class="item" onclick={() => save('csv')} data-solo-export="csv">
            <Icon name="table" size={18} />
            <span>
              <b>Spreadsheet <span class="font-mono">CSV</span></b>
              <small>One row per step and answer, for Excel or Sheets.</small>
            </span>
            <Icon name="download" size={18} />
          </button>
        </li>
      </ul>
      <p class="mt-3 flex max-w-[64ch] gap-2 text-[0.84375rem] leading-[1.55] text-fg-muted">
        <span class="mt-0.5 flex"><Icon name="info" size={15} /></span>
        These three include what you typed. Nothing is uploaded. Share them only with people who should
        read your answers.
      </p>
      <p
        class="mt-2 break-words text-sm text-fg-muted empty:hidden"
        role="status"
        aria-live="polite"
      >
        {status}
      </p>
    </CompletionLedgerRow>
  </div>
{/if}

<style>
  .item {
    display: grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) 1.25rem;
    align-items: center;
    gap: 0.875rem;
    width: calc(100% + 1.5rem);
    min-height: 56px;
    margin-inline: -0.75rem;
    padding: 0.5rem 0.75rem;
    border-radius: 0.5rem;
    text-align: left;
    color: rgb(var(--fg-muted));
  }
  .item:hover {
    background: rgb(var(--surface-2));
  }
  .item:focus-visible {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 2px;
  }
  .item b {
    font-size: 0.90625rem;
    font-weight: 600;
    color: rgb(var(--fg));
  }
  .item b span {
    margin-left: 0.25rem;
    font-size: 0.6875rem;
    font-weight: 500;
    letter-spacing: 0.06em;
    color: rgb(var(--fg-faint));
  }
  .item small {
    display: block;
    font-size: 0.84375rem;
    line-height: 1.45;
  }
</style>
