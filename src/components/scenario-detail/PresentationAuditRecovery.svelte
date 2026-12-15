<script lang="ts">
  import SceneAppendixOptions, { type SceneAppendixMode } from './SceneAppendixOptions.svelte';

  import { onMount, tick } from 'svelte';
  import { parsePresentationAuditRoute } from '@/lib/presentation/presentationAuditSelection';
  import type {
    AuditArtifactCoverage,
    AuditCapture,
    AuditDownloadDisclosure,
    AuditError,
    AuditOccurrence,
    AuditPreparation,
    AuditSnapshot,
    AuditView,
    AuditWarning,
  } from '@/lib/presentation/presentationAudit';
  import type {
    AuditReportFormat,
    AuditReportScope,
    PresentationAuditSession,
  } from '@/lib/presentation/presentationAuditDownload';
  import type {
    AuditReport,
    AuditReportAudience,
  } from '@/lib/presentation/presentationAuditReport';
  import type { ProtectedTransferDisclosure } from '@/lib/protectedTransferPolicy';
  import Icon from './RunReviewIcon.svelte';
  import Label from './ReviewDisclosureLabel.svelte';
  import RunHistory from './RunHistory.svelte';
  import type { PresentationRunListResult } from '@/lib/presentation/presentationEventLog';
  import { inspectProtectedTransferPolicy } from '@/lib/protectedTransferPolicy';
  import { previewRunReport } from './previewRunReport';
  import PresentationAuditReportView from './PresentationAuditReportView.svelte';
  import RunReport from './RunReport.svelte';
  import RunExportPanel from './RunExportPanel.svelte';
  import {
    EMPTY_RUN_DETAILS,
    runExportBasename,
    runReportFromAudit,
    type RunExportChoice,
    type RunTypedDetails,
  } from '@/lib/runExport/runExport';
  import { readRunDetails, writeRunDetails } from '@/lib/runExport/runDetails';
  import { printWithTitle, type PrintJob } from '@/lib/runExport/printWithTitle';
  import { takeOpenExportIntent } from '@/lib/runHistory/reviewIntent';
  import { shortRunId } from '@/lib/runExport/exportName';

  let { onexported }: { onexported?: () => void } = $props();

  /**
   * What a consent dialog shows for the evidence bundle's file name. The real name carries the
   * Scenario title, which a protected source must not reveal before consent, so the dialog names
   * only the kind of file and the run id's short end; the descriptive name appears on the file.
   */
  const confirmationName = (item: { runId: string; filename: string }) =>
    sourceHandling === 'ordinary' ? item.filename : `Raw evidence (${shortRunId(item.runId)})`;

  /** Open the Export sheet once the report is ready (from Run history "Export" on a phone). */
  const openExport = takeOpenExportIntent();
  let exportOpened = false;
  let reviewPage = $state(false);
  let runHistory: PresentationRunListResult | null = $state.raw(null);
  let pickerOpen = $state(false);
  let diagnosticsOpen = $state(false);
  let refreshNavigation: (() => void) | null = null;
  let scenarioId = $state('');
  let requestedId: string | undefined = $state();
  let currentId: string | null = $state(null);
  const previousRun = $derived(
    runHistory?.status === 'ok'
      ? runHistory.runs.findLast(
          (entry) =>
            entry.status === 'ok' &&
            entry.summary.runId !== requestedId &&
            entry.summary.eventCount > 0
        )
      : null
  );
  let sourceHandling = $state<AuditCapture['sourceHandling']>('unverified');
  let hadCapture = $state(false);
  let reportMode = $state(false);
  let focusOpenedReport = $state(false);
  let showNotice = $state(false);
  // The review page prints only while one print job opened from a consented report is open, and
  // only that exact report: `printAuthorized` follows the job, not the print() call, because some
  // phones render the printed copy after print() returns. Anything that replaces the report,
  // changes the audience or selection, or closes the page ends the job (see `endPrint`), so a
  // later Ctrl+P or browser-menu Print never prints privileged content without fresh consent.
  let printAuthorized = $state(false);
  let printJob: PrintJob | null = null;
  let printedReport: AuditReport | null = null;
  function endPrint(): void {
    const job = printJob;
    printJob = null;
    printedReport = null;
    printAuthorized = false;
    job?.end();
  }
  $effect(() => {
    // A report other than the one consented for this print job is never printable.
    const currentReport = report;
    if (printedReport && currentReport !== printedReport) endPrint();
  });
  $effect(() => {
    if (!openExport || exportOpened || !runReport) return;
    exportOpened = true;
    if (window.matchMedia?.('(max-width: 63.99rem)').matches) exportSheetOpen = true;
  });
  // Review page: facilitator-typed details, the export sheet on phones, and the running export.
  let details = $state.raw<RunTypedDetails>(EMPTY_RUN_DETAILS);
  let exportSheetOpen = $state(false);
  let exporting = $state<RunExportChoice | null>(null);
  let exportStatus = $state('');
  let exportTrigger: HTMLButtonElement | undefined = $state();
  const ERRORS: Record<AuditError, string> = {
    'invalid-selection':
      'The recovery address is invalid. Supply one valid Scenario id and, optionally, one expectedrun.',
    'no-current-run': 'No current presentation is recorded for this Scenario. Nothing was created.',
    'selection-unidentifiable': 'The saved presentation selection cannot be identified safely.',
    'selection-changed':
      'The selected presentation changed. This entry will not switch to another run. Open a new recovery entry deliberately.',
    'source-unavailable': 'Browser evidence is unavailable. Nothing was repaired or overwritten.',
    'source-changed':
      'Saved evidence changed. Read the evidence again and provide fresh consent before downloading.',
    'source-unverifiable':
      'The exact source cannot be verified within the recovery limits. Local review may remain available, but download is blocked.',
    'provenance-check-failed':
      'Protected-source permissions could not be verified. Download is blocked.',
    oversized:
      'Evidence exceeds the bounded recovery size. Nothing was truncated; download is blocked.',
    'invalid-handle':
      'This capture or preparation is no longer authorized. Read the evidence again.',
    'occurrence-not-found': 'That historical occurrence is not present in this capture.',
    busy: 'Another recovery operation is still in progress.',
    cancelled:
      'Operation cancelled. No download is authorized. Read the evidence again before preparing a new bundle.',
    disposed: 'Recovery is closed. Reopen this recovery address to inspect evidence again.',
    'consent-declined':
      'Download was declined. A new preparation and fresh consent are required to try again.',
    'confirmation-failed': 'Confirmation could not be completed. No download was authorized.',
    'preparation-failed': 'The audit bundle could not be prepared. No evidence was changed.',
    'download-failed':
      'The local download could not be initiated. No copy or upload fallback was used.',
  };
  const WARNINGS: Record<AuditWarning, string> = {
    'history-incomplete': 'The surviving recorded history is marked incomplete.',
    'completeness-unproven':
      'A complete history has not been established; later or missing activity may not be recorded.',
    'route-disagreement':
      'Recorded activity and the saved checkpoint disagree. Checkpoint validation does not resolve this disagreement.',
    'lineage-cursor-disagreement':
      'Preparation/transfer metadata and the recorded history disagree.',
    'scenario-unavailable': 'Matching saved Scenario content is unavailable.',
    'scenario-mismatch': 'Saved Scenario content does not match this run and is not substituted.',
    'historical-rendering-unavailable':
      'Historical rendered wording is unavailable. Matching saved authored context is not a captured historical rendering.',
  };
  const ARTIFACTS = {
    selection: 'Selected presentation reference',
    events: 'Recorded presentation events',
    play: 'Facilitated saved PlayLog',
    mode: 'Saved Mode checkpoint',
    timer: 'Saved timer checkpoint',
    lineage: 'Latest saved preparation/transfer metadata',
    scenario: 'Matching saved Scenario content',
  } as const;

  type Confirmation =
    | { kind: 'scope'; disclosure: AuditDownloadDisclosure }
    | { kind: 'protected'; disclosure: ProtectedTransferDisclosure }
    | { kind: 'report'; scope: AuditReportScope };

  let session: PresentationAuditSession | null = null;
  let originalSelection: ReturnType<typeof parsePresentationAuditRoute> | null = null;
  let epoch = 0;
  let closed = false;
  let resolveConfirmation: ((value: boolean) => void) | null = null;
  let snapshot: AuditSnapshot | null = $state.raw(null);
  let preparation: AuditPreparation | null = $state.raw(null);
  let view: AuditView | null = $state.raw(null);
  let selected: AuditOccurrence | null = $state.raw(null);
  let confirmation: Confirmation | null = $state.raw(null);
  let acknowledged = $state(false);
  let canReadAgain = $state(false);
  let busy = $state<'capturing' | 'preparing' | 'downloading' | 'reporting' | null>('capturing');
  let mapEnabled = $state(false);
  function setMap(v: boolean) {
    endPrint();
    mapEnabled = v;
  }
  let appendixMode = $state<SceneAppendixMode>('off');
  function setAppendix(value: SceneAppendixMode) {
    endPrint();
    appendixMode = value;
  }
  let reportAudience = $state<AuditReportAudience>('observer-safe');
  let report: AuditReport | null = $state.raw(null);
  // One model for the readable report, the run data and the spreadsheet.
  const runReport = $derived(
    reviewPage && report
      ? runReportFromAudit({ report, details, exportedAt: report.evidence.capturedAt })
      : null
  );
  let reportTrigger: HTMLButtonElement | undefined = $state();
  let error = $state<AuditError | null>(null);
  let status = $state('Reading local evidence…');
  let statusElement: HTMLParagraphElement | undefined = $state();
  let confirmationHeading: HTMLHeadingElement | undefined = $state();

  function current(operation: number): boolean {
    return !closed && operation === epoch;
  }

  async function focusStatus(operation: number): Promise<void> {
    await tick();
    if (current(operation)) statusElement?.focus({ preventScroll: true });
  }

  function fail(reason: AuditError): void {
    endPrint();
    pickerOpen = false;
    error = reason;
    view = null;
    selected = null;
    sourceHandling = 'unverified';
    status = '';
    snapshot = null;
    preparation = null;
    report = null;
  }

  function settleConfirmation(accepted: boolean): void {
    const resolve = resolveConfirmation;
    resolveConfirmation = null;
    confirmation = null;
    acknowledged = false;
    resolve?.(accepted);
  }

  function cancelOperation(): void {
    const operation = ++epoch;
    settleConfirmation(false);
    session?.cancel();
    snapshot = null;
    preparation = null;
    busy = null;
    fail('cancelled');
    void focusStatus(operation);
  }

  function dispose(): void {
    if (closed) return;
    closed = true;
    endPrint();
    pickerOpen = false;
    refreshNavigation = null;
    epoch += 1;
    settleConfirmation(false);
    session?.dispose();
    session = null;
    originalSelection = null;
    snapshot = null;
    preparation = null;
    report = null;
    view = null;
    selected = null;
    canReadAgain = false;
    hadCapture = false;
    busy = null;
    error = 'disposed';
    status = '';
  }

  async function capture(operation: number, refreshPicker = true): Promise<void> {
    if (!session || !current(operation)) return;
    endPrint();
    // A new capture is a new report: earlier opt-in PDF additions never carry over.
    mapEnabled = false;
    appendixMode = 'off';
    snapshot = null;
    preparation = null;
    report = null;
    error = null;
    showNotice = false;
    view = null;
    selected = null;
    sourceHandling = 'unverified';
    let autoOpen = false;
    status = 'Reading local evidence…';
    busy = 'capturing';
    try {
      if (refreshPicker) refreshNavigation?.();
      const result = await session.capture();
      if (!current(operation)) return;
      if (!result.ok) fail(result.reason);
      else {
        snapshot = result.value.snapshot;
        view = result.value.view;
        selected = view.occurrences[0] ?? null;
        hadCapture = true;
        sourceHandling = result.value.sourceHandling;
        autoOpen =
          reviewPage &&
          sourceHandling === 'ordinary' &&
          !!selected &&
          !view.exportBlockReason &&
          reportAudience === 'observer-safe';
        status = 'Captured surviving evidence for local review. No presentation was resumed.';
      }
    } catch {
      if (current(operation)) fail('source-unavailable');
    } finally {
      if (current(operation)) {
        busy = null;
        if (autoOpen) await createReport('printable', false, true);
        else if (!reviewPage) void focusStatus(operation);
      }
    }
  }

  async function startReview(operation: number) {
    const historical = new URLSearchParams(window.location.search).has('run');
    const selection =
      originalSelection ??
      parsePresentationAuditRoute(window.location.search, historical ? 'run' : 'expectedrun');
    if (!selection.ok) {
      fail(selection.reason);
      busy = null;
      return;
    }
    mapEnabled = false;
    appendixMode = 'off';
    originalSelection = selection;
    scenarioId = selection.value.scenarioId;
    requestedId = selection.value.expectedRunId;
    if (requestedId) details = readRunDetails(scenarioId, requestedId);
    {
      const { listPresentationRuns } = await import('@/lib/presentation/presentationEventLog');
      const { readPresentationRunSelection } =
        await import('@/lib/presentation/presentationCurrent');
      if (!current(operation)) return;
      // Picker metadata can change independently. Never use a refresh to replace the pinned session.
      refreshNavigation = () => {
        runHistory = listPresentationRuns(scenarioId);
        const chosen = readPresentationRunSelection(scenarioId);
        currentId = chosen.status === 'ok' ? chosen.selection.runId : null;
      };
      refreshNavigation();
      if (!requestedId) {
        busy = null;
        status = 'Choose a run to review.';
        return;
      }
    }
    canReadAgain = true;
    const { createPresentationAuditSession, createHistoricalAuditSession } =
      await import('@/lib/presentation/presentationAuditDownload');
    if (!current(operation)) return;
    session =
      historical && requestedId !== currentId
        ? createHistoricalAuditSession(selection.value)
        : createPresentationAuditSession(selection.value);
    await capture(operation, false);
  }

  async function start(): Promise<void> {
    const operation = ++epoch;
    busy = 'capturing';
    error = null;
    status = 'Reading local evidence…';
    try {
      // The isolated parser must refuse invalid input before the runtime module is imported.
      if (reviewPage) {
        await startReview(operation);
        return;
      }
      const selection = originalSelection ?? parsePresentationAuditRoute(window.location.search);
      if (!selection.ok) {
        fail(selection.reason);
        busy = null;
        return;
      }
      originalSelection = selection;
      canReadAgain = true;
      const { createPresentationAuditSession } =
        await import('@/lib/presentation/presentationAuditDownload');
      if (!current(operation)) return;
      // The PDF preview rechecks this scenario's source handling before every action. Opt-in
      // PDF additions are reset by capture().
      scenarioId = selection.value.scenarioId;
      session = createPresentationAuditSession(selection.value);
      await capture(operation);
    } catch {
      if (current(operation)) {
        fail('source-unavailable');
        busy = null;
      }
    }
  }

  onMount(() => {
    reviewPage = /^\/scenarios\/review\/?$/.test(window.location.pathname);
    void start();
    window.addEventListener('pagehide', dispose);
    // Cached documents have already disposed their evidence handles. Reload this exact URL;
    // no previous report, pending confirmation, or checkbox state is a new authorization.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', dispose);
      dispose();
    };
  });

  function togglePicker(fromShortcut = false): void {
    if (closed || busy || confirmation) return;
    if (!pickerOpen || fromShortcut) {
      refreshNavigation?.();
      pickerOpen = true;
    } else pickerOpen = false;
    if (fromShortcut)
      void tick().then(() => document.getElementById('run-history-toggle')?.focus());
  }

  function readAgain(): void {
    if (busy || closed) return;
    if (session)
      void capture(++epoch); // Same pinned session; never silently retarget a replacement run.
    else if (originalSelection?.ok) void start(); // Explicit retry of the original validated entry only.
  }

  function chooseOccurrence(id: string): void {
    if (!view || busy) return;
    endPrint();
    if (session && snapshot) {
      const result = session.occurrence(snapshot, id);
      if (result.ok) selected = result.value;
      else fail(result.reason);
    } else {
      // DTO copies remain inert review data after cancellation, never handle authority.
      selected = view.occurrences.find((occurrence) => occurrence.occurrenceId === id) ?? null;
    }
  }

  async function prepare(): Promise<void> {
    if (!session || !snapshot || busy || closed || view?.exportBlockReason) return;
    const operation = ++epoch;
    endPrint();
    showNotice = true;
    report = null;
    busy = 'preparing';
    preparation = null;
    error = null;
    status = 'Preparing a bounded local audit bundle…';
    try {
      const result = await session.prepare(snapshot);
      if (!current(operation)) return;
      if (!result.ok) fail(result.reason);
      else {
        preparation = result.value;
        status = 'Bundle prepared. Review exact coverage and confirm before local download.';
      }
    } catch {
      if (current(operation)) fail('preparation-failed');
    } finally {
      if (current(operation)) {
        busy = null;
        void focusStatus(operation);
      }
    }
  }

  function requestConfirmation(value: Confirmation, operation: number): Promise<boolean> {
    if (!current(operation) || resolveConfirmation) return Promise.resolve(false);
    acknowledged = false;
    pickerOpen = false;
    exportSheetOpen = false;
    // The recovery page clears the report before any disclosure; the review page keeps the
    // already-authorized report behind the confirmation dialog.
    if (!reviewPage) report = null;
    confirmation = value;
    return new Promise((resolve) => {
      resolveConfirmation = resolve;
      void tick().then(() => {
        if (current(operation) && confirmation === value) {
          confirmationHeading?.focus({ preventScroll: !reviewPage });
        }
      });
    });
  }

  async function download(): Promise<void> {
    if (!session || !preparation || busy || closed) return;
    const operation = ++epoch;
    endPrint();
    const prepared = preparation.prepared;
    preparation = null; // A consumed attempt cannot be retried under earlier consent.
    showNotice = true;
    report = null;
    busy = 'downloading';
    error = null;
    status = 'Waiting for fresh local-download confirmation…';
    try {
      const result = await session.download(prepared, {
        confirmScope: (disclosure) => requestConfirmation({ kind: 'scope', disclosure }, operation),
        confirmProtected: (disclosure) =>
          requestConfirmation({ kind: 'protected', disclosure }, operation),
      });
      if (!current(operation)) return;
      if (!result.ok) fail(result.reason);
      else status = 'Download initiated. This does not prove that the browser saved the file.';
    } catch {
      if (current(operation)) fail('download-failed');
    } finally {
      if (current(operation)) {
        settleConfirmation(false);
        busy = null;
        void focusStatus(operation);
      }
    }
  }

  function chooseReportAudience(audience: AuditReportAudience): void {
    if (audience === reportAudience) return;
    endPrint();
    reportMode = true;
    mapEnabled = false;
    appendixMode = 'off';
    reportAudience = audience;
    showNotice = true;
    if (!reviewPage && (report || busy === 'reporting')) {
      report = null;
      status = 'Report audience changed. Open or download a new report for this audience.';
    }
    if (busy === 'reporting') {
      // Invalidate both the UI result and the session's authorization, even on a switch back.
      ++epoch;
      settleConfirmation(false);
      session?.cancel();
      preparation = null;
      busy = null;
    }
  }

  /** Open the print preview on a report this screen already authorized. */
  function openPreview(consented: AuditReport, operation: number, audience: AuditReportAudience) {
    printedReport = consented;
    const doc = runReportFromAudit({
      report: consented,
      details,
      exportedAt: consented.evidence.capturedAt,
    });
    printJob = previewRunReport(
      doc,
      details,
      () => {
        const fresh = inspectProtectedTransferPolicy(scenarioId);
        return (
          fresh.ok &&
          (!fresh.protectedSource || sourceHandling === 'protected') &&
          current(operation) &&
          report === consented &&
          reportAudience === audience
        );
      },
      () => {
        printJob = null;
        printedReport = null;
        onexported?.();
      },
      appendixMode,
      mapEnabled
    );
  }

  /**
   * The preview of a report already confirmed on this screen (same run, same audience) reuses it,
   * so Full facilitator is not confirmed twice. Any other preview prepares and asks as usual.
   */
  function previewShownReport(): boolean {
    const consented = report;
    if (
      !consented ||
      !session ||
      !snapshot ||
      busy ||
      closed ||
      confirmation ||
      view?.exportBlockReason ||
      consented.audience !== reportAudience
    )
      return false;
    const handling = inspectProtectedTransferPolicy(scenarioId);
    if (!handling.ok || (handling.protectedSource && sourceHandling !== 'protected')) return false;
    const operation = ++epoch;
    endPrint();
    try {
      openPreview(consented, operation, consented.audience);
      status = 'Print preview opened. Choose a layout, then Print / Save PDF.';
    } catch {
      endPrint();
      status = 'PDF preview is unavailable.';
    }
    return true;
  }

  /** Reports reuse the current preparation (preparing it first if needed) and never consume it. */
  async function createReport(
    format: AuditReportFormat,
    printAfter: boolean | 'preview' = false,
    automatic = false
  ): Promise<void> {
    if (!session || !snapshot || busy || closed || view?.exportBlockReason) return;
    const operation = ++epoch;
    endPrint();
    const audience = reportAudience;
    showNotice = format === 'markdown';
    busy = 'reporting';
    error = null;
    reportMode = true;
    focusOpenedReport = !automatic && !printAfter && format === 'printable';
    // An ordinary same-audience Markdown export does not replace the current debrief.
    // Failures and disclosure callbacks independently remove it before showing their UI.
    // The review page keeps the current report on screen until a new one replaces it.
    if (!reviewPage) report = null;
    let cancelled = false;
    try {
      if (!preparation) {
        status = 'Preparing the audit bundle the report will name by fingerprint…';
        const prepared = await session.prepare(snapshot);
        if (!current(operation)) return;
        if (!prepared.ok) {
          fail(prepared.reason);
          return;
        }
        preparation = prepared.value;
      }
      status =
        audience === 'full-facilitator'
          ? 'Waiting for full facilitator report confirmation…'
          : 'Creating the observer-safe report…';
      const result = await session.report(preparation.prepared, {
        audience,
        format,
        details,
        confirmScope: (scope) => requestConfirmation({ kind: 'report', scope }, operation),
        confirmProtected: (disclosure) =>
          requestConfirmation({ kind: 'protected', disclosure }, operation),
      });
      if (!current(operation)) return;
      if (result.ok) {
        if (result.value.status === 'printable') {
          const consented = result.value.report;
          report = consented;
          if (printAfter === 'preview') openPreview(consented, operation, audience);
          else if (printAfter) {
            printedReport = consented;
            printAuthorized = true;
            await tick();
            if (!current(operation) || report !== consented) endPrint();
            else {
              try {
                // Same builder and inputs as the run data download, so the same stem.
                const job = printWithTitle(
                  runExportBasename(
                    runReportFromAudit({
                      report: consented,
                      exportedAt: consented.evidence.capturedAt,
                    }).data
                  ),
                  undefined,
                  () => {
                    if (printedReport !== consented) return;
                    printJob = null;
                    printedReport = null;
                    printAuthorized = false;
                  }
                );
                if (!job.ended()) printJob = job;
                else if (!printJob) endPrint();
                onexported?.();
              } catch (error) {
                endPrint();
                throw error;
              }
            }
          }
          status =
            printAfter === 'preview'
              ? 'Print preview opened. Choose a layout, then Print / Save PDF.'
              : 'Report opened below. Use Print to print or save it as a PDF.';
        } else {
          status = `Report download initiated (${result.value.filename}). This does not prove that the browser saved the file.`;
          exportStatus = `Download started: ${result.value.filename}. Check your downloads folder.`;
          onexported?.();
        }
      } else if (result.reason === 'consent-declined') {
        cancelled = true;
        showNotice = true;
        status = 'Report cancelled. Nothing was opened or downloaded.';
        exportStatus = 'Cancelled. Nothing was saved.';
      } else fail(result.reason);
    } catch {
      if (current(operation)) fail('download-failed');
    } finally {
      if (current(operation)) {
        settleConfirmation(false);
        busy = null;
        if (cancelled && reviewPage) {
          // Declining Full facilitator returns to the Observer-safe report already on screen.
          if (audience === 'full-facilitator' && report?.audience !== 'full-facilitator') {
            reportAudience = 'observer-safe';
            if (!report) void tick().then(() => createReport('printable', false, true));
          }
          await tick();
          if (current(operation)) (exportTrigger ?? reportTrigger)?.focus();
        } else if (!reviewPage && !focusOpenedReport) void focusStatus(operation);
      }
    }
  }

  /** Review page: one audience setting for the report, the run data and the spreadsheet. */
  function chooseReviewAudience(audience: AuditReportAudience): void {
    if (busy && busy !== 'reporting') return;
    if (audience === reportAudience && report?.audience === audience) return;
    chooseReportAudience(audience);
    void createReport('printable', false, audience === 'observer-safe');
  }

  function saveDetails(next: RunTypedDetails): boolean {
    if (!scenarioId || !requestedId || !writeRunDetails(scenarioId, requestedId, next))
      return false;
    details = next;
    return true;
  }

  async function exportBundle(): Promise<void> {
    if (!preparation) await prepare();
    if (preparation && !busy) await download();
  }

  async function exportRun(choice: RunExportChoice, from?: HTMLButtonElement): Promise<void> {
    if (busy || closed || exporting) return;
    exportSheetOpen = false;
    exportTrigger = from;
    exporting = choice;
    exportStatus = '';
    try {
      if (choice === 'preview') {
        if (!previewShownReport()) await createReport('printable', 'preview');
      } else if (choice === 'report') await createReport('printable', true);
      else if (choice === 'json') await createReport('run-json');
      else if (choice === 'csv') await createReport('run-csv');
      else {
        await exportBundle();
        if (!error && status.startsWith('Download initiated')) {
          exportStatus = 'Evidence bundle download started. Check your downloads folder.';
          onexported?.();
        }
      }
    } finally {
      exporting = null;
    }
  }

  function closeReport(): void {
    endPrint();
    report = null;
    void tick().then(() => reportTrigger?.focus({ preventScroll: true }));
  }
</script>

{#snippet coverageTable(coverage: readonly AuditArtifactCoverage[])}
  <div class="table-scroll" tabindex="0" role="region" aria-label="Audit artifact coverage">
    <table>
      <thead
        ><tr
          ><th scope="col">Artifact</th><th scope="col">Included / omitted</th><th scope="col"
            >Observed bytes</th
          ></tr
        ></thead
      >
      <tbody>
        {#each coverage as item (item.artifact)}
          <tr>
            <th scope="row">{ARTIFACTS[item.artifact]}</th>
            <td>
              {#if item.inclusion === 'validated-raw'}Included: validated evidence
              {:else if item.inclusion === 'opaque-raw'}Included: invalid opaque evidence, not
                validated content
              {:else}Omitted: {item.issue.replaceAll('-', ' ')}{/if}
            </td>
            <td>{item.observedUtf8Bytes === null ? 'Unavailable' : item.observedUtf8Bytes}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/snippet}

{#snippet confirmationPanel()}
  <section
    class="panel confirmation"
    aria-labelledby="audit-confirm-heading"
    data-audit-confirmation={confirmation.kind}
  >
    <h2 id="audit-confirm-heading" tabindex="-1" bind:this={confirmationHeading}>
      <Icon name="warning" />
      {confirmation.kind === 'scope'
        ? 'Confirm this local audit download'
        : confirmation.kind === 'report'
          ? 'Confirm full facilitator report'
          : confirmation.disclosure.title}
    </h2>
    {#if confirmation.kind === 'report'}
      <p class="protected-message">
        This copy can include material participants never saw. Anyone with it can redistribute it.
      </p>
      <p>
        This plaintext report can include protected content: facilitator notes, perspective context,
        AI guidance, support documents, unshown branches and option destinations, and saved answers
        and values. Anyone with a printed or downloaded copy can read it.
      </p>
      <details class="consent-details" open={!reviewPage}>
        <summary><Icon name="hash" size={16} />Run and evidence fingerprint</summary>
        <dl>
          <dt>Report</dt>
          <dd>
            {confirmation.scope.format === 'printable'
              ? 'Printable page in this tab'
              : 'Local Markdown (.md) download'}
          </dd>
          <dt>Run</dt>
          <dd><code>{confirmation.scope.disclosure.runId}</code></dd>
          <dt>Evidence bundle</dt>
          <dd><code>{confirmationName(confirmation.scope.disclosure)}</code></dd>
          <dt>Bundle SHA-256</dt>
          <dd><code>{confirmation.scope.disclosure.bundleDigest}</code></dd>
        </dl>
      </details>
    {:else if confirmation.kind === 'scope'}
      <p>Only continue if you are allowed to disclose this plaintext evidence outside Cynario.</p>
      <dl>
        <dt>Scenario</dt>
        <dd><code>{confirmation.disclosure.scenarioId}</code></dd>
        <dt>Run</dt>
        <dd><code>{confirmation.disclosure.runId}</code></dd>
        <dt>Captured</dt>
        <dd>{confirmation.disclosure.capturedAt}</dd>
        <dt>Local filename</dt>
        <dd>{confirmationName(confirmation.disclosure)}</dd>
        <dt>Format</dt>
        <dd>{confirmation.disclosure.format}</dd>
        <dt>Prepared bytes</dt>
        <dd>{confirmation.disclosure.serializedUtf8Bytes}</dd>
      </dl>
      <ul>
        <li>
          Saved answers and values: {confirmation.disclosure.includesSavedAnswersAndValues
            ? 'included; may be sensitive'
            : 'not included'}.
        </li>
        <li>
          Matching saved Scenario: {confirmation.disclosure.includesMatchingScenario
            ? 'included as authored context, not historical rendering'
            : 'not included'}.
        </li>
        <li>
          Notes and unshown branches: {confirmation.disclosure.includesNotesAndUnshownBranches
            ? 'included; may reveal content participants never saw'
            : 'not included'}.
        </li>
      </ul>
      {@render coverageTable(confirmation.disclosure.coverage)}
      <ul>
        {#each confirmation.disclosure.warnings as warning}<li>{WARNINGS[warning]}</li>{/each}
      </ul>
      <p>
        Only a local download is requested. The browser or synced download folder may retain the
        file. Freshness checks are not an atomic cross-tab transaction.
      </p>
    {:else}<p class="protected-message">{confirmation.disclosure.message}</p>{/if}
    <label class="acknowledgement"
      ><input type="checkbox" bind:checked={acknowledged} data-audit-acknowledge /> I have reviewed this
      disclosure and am allowed to make this local plaintext copy.</label
    >
    <div class="actions">
      <button
        type="button"
        disabled={!acknowledged}
        onclick={() => settleConfirmation(true)}
        data-audit-confirm
      >
        {confirmation.kind === 'scope'
          ? 'Confirm local download scope'
          : confirmation.kind === 'report'
            ? 'Create full facilitator report'
            : confirmation.disclosure.confirmLabel}
      </button>
      {#if busy === 'reporting'}
        <button type="button" onclick={() => settleConfirmation(false)} data-audit-cancel
          >Cancel report</button
        >
      {:else}
        <button type="button" onclick={cancelOperation} data-audit-cancel>Cancel download</button>
      {/if}
    </div>
  </section>
{/snippet}
{#snippet safeDiagnostics()}
  {#if view}<section class="panel" data-audit-history aria-label="Capture status">
      <h2>Capture status</h2>
      {#if sourceHandling === 'unverified'}<p>
          Source protection could not be verified. Authored details are unavailable.
        </p>
      {:else}<p>
          {view.occurrences.length} recorded visits. {WARNINGS['historical-rendering-unavailable']}
        </p>{/if}
      <p>
        See Raw evidence JSON for artifact coverage. Scene wording is only shown in the authorized
        report.
      </p>
    </section>{/if}
{/snippet}
{#snippet diagnostics()}
  {#if view}<section aria-labelledby="audit-capture-heading" class="panel">
      <h2 id="audit-capture-heading">Captured presentation</h2>
      <dl>
        <dt>Scenario</dt>
        <dd>
          {view.scenario.title ?? 'Authored title unavailable'} <code>{view.scenarioId}</code>
        </dd>
        <dt>Selected run</dt>
        <dd><code>{view.runId}</code></dd>
        <dt>Captured at</dt>
        <dd>{view.capturedAt}</dd>
        <dt>Saved Scenario content</dt>
        <dd>{view.scenario.status}</dd>
      </dl>
      <p>
        This is captured evidence, not a live presentation. Reading again stays bound to this
        entry’s original selection.
      </p>
      {#if view.warnings.length}
        <ul class="warnings" aria-label="Evidence limitations">
          {#each view.warnings as warning}<li>{WARNINGS[warning]}</li>{/each}
        </ul>
      {/if}
    </section>

    <div class="evidence-grid">
      <section class="panel" aria-labelledby="audit-history-heading" data-audit-history>
        <h2 id="audit-history-heading">Selected historical occurrence</h2>
        {#if view.occurrences.length}
          <label for="audit-occurrence">Recorded visit</label>
          <select
            id="audit-occurrence"
            value={selected?.occurrenceId ?? ''}
            disabled={!!busy}
            onchange={(event) => chooseOccurrence(event.currentTarget.value)}
          >
            {#each view.occurrences as occurrence (occurrence.occurrenceId)}
              <option value={occurrence.occurrenceId}
                >Visit {occurrence.occurrence}: {occurrence.titleFromMatchingSavedScenario ??
                  occurrence.sceneId}, sequences {occurrence.firstSequence} to {occurrence.lastSequence}</option
              >
            {/each}
          </select>
        {:else}
          <p>
            No validated historical occurrences are available. Other surviving artifacts may still
            be listed below.
          </p>
        {/if}
        {#if selected}
          <h3>{selected.titleFromMatchingSavedScenario ?? selected.sceneId}</h3>
          <p>
            Scene <code>{selected.sceneId}</code>, recorded {selected.firstRecordedAt} to {selected.lastRecordedAt}
          </p>
          <p>
            {selected.terminalByMatchingScenario === true
              ? 'Terminal by matching saved authored behavior; not a recorded completion verdict.'
              : selected.terminalByMatchingScenario === false
                ? 'Not terminal by matching saved authored behavior.'
                : 'Terminal behavior cannot be classified without matching authored content.'}
          </p>
          <ol class="events">
            {#each selected.events as event (event.eventId)}
              <li>
                Sequence {event.sequence}: {event.type}, {event.recordedAt}
                {#if event.displayedOptionCount !== null}<span
                    >Displayed options: {event.displayedOptionCount}; this does not identify
                    selected answers.</span
                  >{/if}
                {#if event.slidePosition}<span
                    >Slide coordinates (zero-based): {event.slidePosition.horizontal}, {event
                      .slidePosition.vertical}</span
                  >{/if}
              </li>
            {/each}
          </ol>
        {/if}
        <p>
          Titles come from matching saved authored content, not captured historical wording.
          Selecting a visit does not navigate gameplay or change bundle scope.
        </p>
      </section>

      <div class="latest-checkpoint">
        <section class="panel" aria-labelledby="audit-latest-heading" data-audit-latest>
          <h2 id="audit-latest-heading">Latest recorded activity</h2>
          {#if view.latestActivity}
            <p>Scene <code>{view.latestActivity.sceneId}</code></p>
            <p>Sequence {view.latestActivity.sequence}, {view.latestActivity.recordedAt}</p>
            {#if view.latestActivity.slidePosition}<p>
                Slide coordinates (zero-based): {view.latestActivity.slidePosition.horizontal}, {view
                  .latestActivity.slidePosition.vertical}
              </p>{/if}
          {:else}<p>No validated latest recorded activity is available.</p>{/if}
          <p>
            This identifies the latest surviving event, not proof that nothing happened afterward.
          </p>
        </section>
        <section class="panel" aria-labelledby="audit-checkpoint-heading" data-audit-checkpoint>
          <h2 id="audit-checkpoint-heading">Last saved checkpoint</h2>
          {#if view.checkpoint.status === 'validated'}
            <p>Saved PlayLog validated against matching Scenario content.</p>
            <p>
              Scene <code>{view.checkpoint.sceneId}</code>, revision {view.checkpoint.playRevision}
            </p>
            <p>
              Saved Mode validation: {view.checkpoint.modeValidated ? 'validated' : 'not validated'}
            </p>
            {#if view.checkpoint.modePosition}<p>
                Saved Mode coordinates (zero-based): {view.checkpoint.modePosition.horizontal}, {view
                  .checkpoint.modePosition.vertical}
              </p>{/if}
          {:else if view.checkpoint.status === 'unvalidated'}
            <p>Saved checkpoint not validated: {view.checkpoint.reason.replaceAll('-', ' ')}.</p>
            {#if view.checkpoint.sceneId}<p>
                Recorded Scene <code>{view.checkpoint.sceneId}</code>
              </p>{/if}
          {:else if view.checkpoint.status === 'unavailable'}
            <p>Saved checkpoint unavailable: {view.checkpoint.reason.replaceAll('-', ' ')}.</p>
          {:else}<p>No saved checkpoint was found.</p>{/if}
          <p>
            Checkpoint validation does not prove whole-run resumability or successful Mode/event
            settlement. This page never resumes or creates a run.
          </p>
        </section>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet reviewStatus()}
  {#if error || busy || showNotice}
    <p
      class="status"
      role="status"
      aria-live="polite"
      tabindex="-1"
      bind:this={statusElement}
      data-audit-status
    >
      {error ? ERRORS[error] : status}
    </p>
    <div class="actions">
      {#if canReadAgain && error && view?.occurrences.length !== 0}
        <button type="button" onclick={readAgain} disabled={!!busy} data-audit-recapture
          >Read saved evidence again</button
        >
      {/if}
      {#if busy && !confirmation}
        <button type="button" onclick={cancelOperation} data-audit-cancel
          >Cancel current operation</button
        >
      {/if}
    </div>
  {/if}
{/snippet}
{#snippet exportPanel(headingId: string)}
  <RunExportPanel
    appendixMode={reportAudience === 'full-facilitator' &&
    runReport?.data.scenesNotPresented?.length
      ? appendixMode
      : undefined}
    {mapEnabled}
    onmap={reportAudience === 'full-facilitator' && runReport?.display.narrativeMap
      ? setMap
      : undefined}
    onappendix={setAppendix}
    {headingId}
    audienceLabel={reportAudience === 'full-facilitator' ? 'Full facilitator' : 'Observer-safe'}
    onexport={(choice) =>
      exportRun(choice, (document.activeElement as HTMLButtonElement | null) ?? undefined)}
    disabled={!snapshot || !!view?.exportBlockReason || !!confirmation}
    busy={exporting}
    blockedReason={view?.exportBlockReason ? ERRORS[view.exportBlockReason] : null}
    status={exportStatus}
  />
{/snippet}
{#snippet reviewLayout()}
  {#if runHistory}
    <RunHistory
      {scenarioId}
      selected={requestedId}
      history={runHistory}
      {currentId}
      open={pickerOpen}
      disabled={!!busy || !!confirmation}
      ontoggle={() => togglePicker()}
    />
  {/if}
  {#if !requestedId && !busy && !error}
    <h1>Local run history</h1>
    <p>
      {runHistory?.status === 'ok' && runHistory.runs.length
        ? 'Select a run above to read its report without reopening the Player.'
        : 'There is no run available to review. Return to Scenario Home to start a presentation.'}
    </p>
  {/if}
  {#if view && !view.occurrences.length}
    <section class="empty">
      <span class="badge"><Icon name="empty" size={27} /></span>
      <p class="kicker">Run review</p>
      <h1>
        {view.coverage.find((c) => c.artifact === 'events')?.inclusion === 'validated-raw'
          ? 'No recorded visits'
          : 'Visit history unavailable'}
      </h1>
      <p>
        There are no validated scene visits to report for this run. Return to Scenario Home or
        choose another run from local history.
      </p>
      <a class="button" href={`/scenarios/detail?${new URLSearchParams({ id: scenarioId })}`}
        ><Icon name="back" size={16} />Back to Scenario Home</a
      >
      {#if previousRun?.status === 'ok'}<button
          type="button"
          class="previous"
          onclick={() => togglePicker(true)}
          ><Icon name="history" size={16} />Review another recorded run</button
        >{/if}
    </section>
  {/if}
  {#if view?.occurrences.length}
    <div class="review-grid">
      <div class="review-main" inert={!!confirmation || exportSheetOpen}>
        {#if runReport}
          <RunReport
            {appendixMode}
            {mapEnabled}
            report={runReport}
            audience={reportAudience}
            audienceDisabled={!!busy && busy !== 'reporting'}
            onaudience={chooseReviewAudience}
            {details}
            ondetails={saveDetails}
            forPrint={printAuthorized}
          >
            {#snippet afterAudience()}
              <button
                type="button"
                class="export-open"
                onclick={() => {
                  exportSheetOpen = true;
                  void tick().then(() => document.getElementById('run-export-sheet')?.focus());
                }}
                aria-haspopup="dialog"
                data-run-export-open><Icon name="export" size={18} />Export this run</button
              >
            {/snippet}
          </RunReport>
        {:else}
          <section class="panel">
            <p class="kicker"><Icon name="review" size={16} />Run review</p>
            <h1>
              {reportAudience === 'observer-safe'
                ? 'Observer-safe report'
                : 'Full facilitator report'}
            </h1>
            <p>
              {view.exportBlockReason
                ? ERRORS[view.exportBlockReason]
                : busy
                  ? 'Preparing the report from the saved record...'
                  : reportAudience === 'observer-safe'
                    ? 'Only the Scenes and options established as shown to participants.'
                    : 'Adds notes, unshown branches and answers. Asks you to confirm first.'}
            </p>
            <button
              type="button"
              disabled={!!busy || !snapshot || !!view.exportBlockReason}
              onclick={() => createReport('printable')}
              bind:this={reportTrigger}
              data-audit-report-open><Icon name="review" size={17} />Open the report</button
            >
          </section>
        {/if}
        <details class="secondary" bind:open={diagnosticsOpen}>
          <summary><Label icon="visits" label="Capture diagnostics" hint="Record status" /></summary
          >
          {#if diagnosticsOpen && report?.audience === 'full-facilitator' && reportAudience === report.audience && sourceHandling !== 'unverified' && !confirmation}{@render diagnostics()}{:else}{@render safeDiagnostics()}{/if}
        </details>
        {@render reviewStatus()}
      </div>
      <aside class="export-side" aria-labelledby="run-export-heading" inert={!!confirmation}>
        {@render exportPanel('run-export-heading')}
      </aside>
    </div>
  {:else}
    {@render reviewStatus()}
  {/if}
  {#if exportSheetOpen}
    <div class="sheet-layer">
      <button
        type="button"
        class="sheet-backdrop"
        aria-label="Close export"
        tabindex="-1"
        onclick={() => (exportSheetOpen = false)}
      ></button>
      <div
        class="sheet"
        id="run-export-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-export-sheet-heading"
        tabindex="-1"
        onkeydown={(event) => {
          if (event.key === 'Escape') exportSheetOpen = false;
        }}
      >
        <span class="grip" aria-hidden="true"></span>
        <button
          type="button"
          class="sheet-close"
          aria-label="Close export"
          onclick={() => (exportSheetOpen = false)}><Icon name="close" size={18} /></button
        >
        {@render exportPanel('run-export-sheet-heading')}
      </div>
    </div>
  {/if}
  {#if confirmation}
    <div
      class="modal-layer"
      role="presentation"
      onkeydown={(event) => {
        if (event.key !== 'Escape') return;
        if (busy === 'reporting') settleConfirmation(false);
        else cancelOperation();
      }}
    >
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="audit-confirm-heading">
        {@render confirmationPanel()}
      </div>
    </div>
  {/if}
{/snippet}
<div class="recovery" class:reviewPage class:printAuthorized data-audit-recovery>
  {#if reviewPage}
    {@render reviewLayout()}
  {:else}
    {#if confirmation}{@render confirmationPanel()}{/if}
    {#if view}
      {#if (!reportMode && sourceHandling === 'ordinary') || (sourceHandling !== 'unverified' && report?.audience === 'full-facilitator')}{@render diagnostics()}{:else}{@render safeDiagnostics()}{/if}
      {#snippet bundle()}
        <section class="panel" aria-labelledby="audit-bundle-heading" data-audit-bundle>
          <h2 id="audit-bundle-heading">Full audit bundle</h2>
          <p>
            A local plaintext JSON download can contain sensitive saved answers and values, matching
            Scenario content, notes and unshown branches. Anyone with the file may read or
            redistribute it. Nothing is uploaded or copied to the clipboard.
          </p>
          <p>
            “Full” means eligible surviving evidence, not recovery of missing or unattributable
            records. Artifact omissions are explicit. Preparation/transfer metadata is not a
            complete transfer ledger or proof of receipt. Capture-time hashes establish byte
            identity, not historical authenticity. Matching Scenario content is authored context;
            any legacy interpretation is identified in the bundle, not presented as an original
            standalone historical receipt.
          </p>
          {@render coverageTable(view.coverage)}
          {#if view.exportBlockReason}<p class="warnings" data-audit-export-block>
              {ERRORS[view.exportBlockReason]}
            </p>{/if}
          <div class="actions">
            <button
              type="button"
              onclick={prepare}
              disabled={!!busy || !snapshot || !!view.exportBlockReason}
              data-audit-prepare>Prepare audit bundle</button
            >
            {#if preparation}
              <button type="button" onclick={download} disabled={!!busy} data-audit-download
                >Download audit bundle</button
              >
              <button type="button" onclick={cancelOperation} data-audit-discard
                >Discard preparation</button
              >
            {/if}
          </div>
        </section>
      {/snippet}
      {@render bundle()}
      <section class="panel" aria-labelledby="audit-report-section-heading" data-audit-report>
        <h2 id="audit-report-section-heading">Readable report</h2>
        <p>
          A readable summary of this capture: Scenes in visit order, options shown, choices the
          record establishes, the ending and run timing. It is not the evidence: the JSON audit
          bundle is. Every report names that bundle’s exact filename and SHA-256 fingerprint and
          lists what this record cannot establish. It is generated locally; nothing is uploaded.
        </p>
        <fieldset class="audience" disabled={!!busy && busy !== 'reporting'}>
          <legend>Report audience</legend>
          <label
            ><input
              type="radio"
              name="audit-report-audience"
              value="observer-safe"
              checked={reportAudience === 'observer-safe'}
              onchange={() => chooseReportAudience('observer-safe')}
              data-audit-report-audience="observer-safe"
            />
            <span
              ><strong>Observer-safe</strong> (default): only what participants were shown. Notes, support
              documents, unshown branches, destinations and saved answers are excluded; anything uncertain
              is withheld and listed.</span
            ></label
          >
          <label
            ><input
              type="radio"
              name="audit-report-audience"
              value="full-facilitator"
              checked={reportAudience === 'full-facilitator'}
              onchange={() => chooseReportAudience('full-facilitator')}
              data-audit-report-audience="full-facilitator"
            />
            <span
              ><strong>Full facilitator</strong>: adds facilitator notes, support documents, unshown
              branches and saved answers. Protected content; requires confirmation.</span
            ></label
          >
        </fieldset>
        {#if reportAudience === 'full-facilitator' && view.scenario.status === 'matching'}<SceneAppendixOptions
            {mapEnabled}
            onmap={report && !report.facilitator?.narrativeMap ? undefined : setMap}
            mode={report && !report.facilitator?.unvisitedScenes.length ? undefined : appendixMode}
            onchange={setAppendix}
            disabled={!!busy}
          />{/if}
        <div class="actions">
          <button
            type="button"
            onclick={() => {
              if (!previewShownReport()) void createReport('printable', 'preview');
            }}
            disabled={!!busy || !snapshot || !!view.exportBlockReason}
            data-recovery-preview>Preview PDF layouts</button
          >
          <button
            type="button"
            bind:this={reportTrigger}
            onclick={() => createReport('printable')}
            disabled={!!busy || !snapshot || !!view.exportBlockReason}
            data-audit-report-open>Open printable report</button
          >
          <button
            type="button"
            onclick={() => createReport('markdown')}
            disabled={!!busy || !snapshot || !!view.exportBlockReason}
            data-audit-report-download>Download report (.md)</button
          >
        </div>
      </section>
    {/if}

    {#if !reviewPage && report && report.audience === reportAudience}
      <PresentationAuditReportView {report} {appendixMode} {mapEnabled} onclose={closeReport} />
    {/if}

    {#if !reviewPage && hadCapture && !view && error}
      <section class="panel" aria-label="Capture status" data-audit-history>
        <h2>Capture unavailable</h2>
        <p>
          The previous capture has been cleared. Read saved evidence again before preparing a
          bundle.
        </p>
        <button type="button" data-audit-prepare disabled>Prepare audit bundle</button>
      </section>
    {/if}
    {#if !reviewPage || error || busy || showNotice}
      <p
        class="status"
        role="status"
        aria-live="polite"
        tabindex="-1"
        bind:this={statusElement}
        data-audit-status
      >
        {error ? ERRORS[error] : status}
      </p>
      <div class="actions">
        {#if canReadAgain && (!reviewPage || (error && view?.occurrences.length !== 0))}
          <button type="button" onclick={readAgain} disabled={!!busy} data-audit-recapture
            >Read saved evidence again</button
          >
        {/if}
        {#if busy && !confirmation}
          <button type="button" onclick={cancelOperation} data-audit-cancel
            >Cancel current operation</button
          >
        {/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .recovery {
    --surface: #fff;
    --border: #bcc7d6;
    --ink: #172033;
    --muted: #42536a;
    --button: #eef2f7;
    --focus: #1759c4;
    --warning: #754311;
    color: var(--ink);
    font:
      1rem/1.6 system-ui,
      sans-serif;
  }
  .recovery * {
    box-sizing: border-box;
  }
  .panel {
    min-width: 0;
    margin-block: 1rem;
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    padding: clamp(1rem, 3vw, 1.5rem);
    background: var(--surface);
  }
  h2 {
    font-size: 1.25rem;
    line-height: 1.3;
    margin: 0 0 1rem;
  }
  h3 {
    font-size: 1.05rem;
  }
  p,
  li,
  dd,
  code,
  option {
    overflow-wrap: anywhere;
  }
  p {
    margin-block: 0.75rem;
  }
  dl {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.25rem 1rem;
  }
  dt {
    color: var(--muted);
    font-weight: 600;
  }
  dd {
    margin: 0 0 0.5rem;
    min-width: 0;
  }
  code {
    font-family: ui-monospace, monospace;
    font-size: 0.875em;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    margin-block: 0.75rem;
  }
  button,
  select {
    font: inherit;
    color: var(--ink);
    background: var(--button);
    border: 1px solid var(--border);
    border-radius: 0.375rem;
    min-height: 2.75rem;
    max-width: 100%;
    padding: 0.5rem 0.75rem;
  }
  button {
    cursor: pointer;
    white-space: normal;
  }
  button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  select {
    display: block;
    width: 100%;
    margin-top: 0.5rem;
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  [tabindex]:focus-visible {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }
  .status {
    min-height: 1.6em;
    font-weight: 600;
  }
  .evidence-grid,
  .latest-checkpoint {
    min-width: 0;
  }
  .events {
    padding-left: 1.5rem;
  }
  .events li {
    margin-bottom: 0.75rem;
  }
  .events span {
    display: block;
  }
  .warnings {
    color: var(--warning);
  }
  .table-scroll {
    max-width: 100%;
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.875rem;
  }
  th,
  td {
    text-align: left;
    vertical-align: top;
    padding: 0.65rem;
    border-bottom: 1px solid var(--border);
    min-width: 8rem;
  }
  .confirmation {
    border: 2px solid var(--focus);
  }
  .audience {
    border: 1px solid var(--border);
    border-radius: 0.375rem;
    padding: 0.5rem 0.75rem;
    margin: 0.75rem 0;
    min-width: 0;
  }
  .audience label {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding-block: 0.5rem;
    cursor: pointer;
  }
  input[type='radio'] {
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.2rem;
  }
  .protected-message {
    white-space: pre-wrap;
  }
  .acknowledgement {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding-block: 0.75rem;
    cursor: pointer;
  }
  input[type='checkbox'] {
    flex-shrink: 0;
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.2rem;
  }
  @media (min-width: 55rem) {
    .evidence-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
      gap: 1rem;
    }
    dl {
      grid-template-columns: minmax(7rem, 1fr) minmax(0, 3fr);
    }
  }
  .recovery.reviewPage {
    --surface: var(--review-paper);
    --border: var(--review-line);
    --ink: rgb(var(--fg));
    --muted: rgb(var(--fg-muted));
    --button: rgb(var(--surface-2));
    --focus: rgb(var(--accent-strong));
    --warning: var(--ink);
    line-height: 1.5;
  }
  .previous,
  .consent-details summary {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
    font-size: 0.9rem;
    color: inherit;
    font-weight: 600;
    text-underline-offset: 0.18rem;
    cursor: pointer;
  }
  .previous {
    margin: 0.3rem 0.5rem;
  }
  .reviewPage .protected-message {
    white-space: normal;
    max-width: 65ch;
  }
  .reviewPage .confirmation {
    border: 1px solid var(--border);
    border-top: 3px solid var(--focus);
  }
  .reviewPage h1,
  .reviewPage h2 {
    font-weight: 700;
  }
  .reviewPage .acknowledgement {
    font-weight: 550;
  }
  .reviewPage .confirmation button:first-child:not(:disabled) {
    background: var(--ink);
    color: var(--surface);
  }
  h1 {
    font-size: clamp(1.6rem, 4vw, 2.1rem);
    letter-spacing: -0.035em;
    line-height: 1.18;
    margin: 0.35rem 0 0.8rem;
  }
  .kicker {
    font-size: 0.75rem;
    font-weight: 650;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: var(--muted);
  }
  .reviewPage button,
  .button,
  .alternate h2,
  .secondary summary,
  .confirmation h2,
  .kicker {
    display: inline-flex;
    align-items: center;
    gap: 0.55rem;
  }
  .empty {
    padding: clamp(1.75rem, 5vw, 3rem) 0;
  }
  .empty p {
    max-width: 52ch;
  }
  .badge {
    display: inline-flex;
    background: var(--button);
    border-radius: 0.8rem;
    padding: 0.8rem;
  }
  .button {
    min-height: 44px;
    border-radius: 0.5rem;
    color: var(--surface);
    background: var(--ink);
    padding: 0 0.85rem;
    font-size: 0.9rem;
    font-weight: 650;
    text-decoration: none;
  }
  .alternate {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
    border-top: 1px solid var(--border);
    padding: 1rem 0;
  }
  .alternate h2,
  .alternate p {
    margin: 0;
  }
  .alternate h2 {
    font-size: 1.02rem;
  }
  .alternate p {
    color: var(--muted);
    font-size: 0.89rem;
  }
  .secondary {
    border-top: 1px solid var(--border);
    padding: 0.45rem 0;
  }
  .secondary summary {
    min-height: 44px;
    cursor: pointer;
    font-weight: 650;
  }
  .secondary summary,
  .reviewPage .quiet-switch {
    width: 100%;
    border: 0;
    background: none;
    padding: 0;
    text-align: left;
  }
  .secondary summary {
    list-style: none;
  }
  .secondary summary::-webkit-details-marker {
    display: none;
  }
  .alternate {
    padding: 0.45rem 0;
  }
  .reviewPage summary:focus-visible,
  .reviewPage a:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 3px;
  }
  @media print {
    .reviewPage:not(.printAuthorized) {
      display: none;
    }
    .reviewPage :global(nav[aria-label='Run navigation']),
    .reviewPage .export-side,
    .reviewPage .secondary,
    .reviewPage .status,
    .reviewPage .actions,
    .reviewPage .export-open,
    .reviewPage .sheet-layer,
    .reviewPage .modal-layer {
      display: none !important;
    }
    .reviewPage .review-grid {
      display: block;
      margin: 0;
    }
    :global(html:has(.reviewPage.printAuthorized)) {
      color-scheme: light;
      background: #fff;
    }
  }
  .review-grid {
    display: grid;
    gap: 1.5rem;
    margin-top: 1.25rem;
    min-width: 0;
  }
  .review-main {
    min-width: 0;
  }
  .export-side {
    display: none;
  }
  .reviewPage .export-open {
    display: flex;
    justify-content: center;
    width: 100%;
    min-height: 48px;
    margin-top: 1rem;
    border: 0;
    border-radius: 0.6rem;
    background: var(--focus);
    color: var(--surface);
    font-weight: 700;
    font-size: 1rem;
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
    .reviewPage .export-open {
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
    border-radius: 0;
    min-height: 0;
    padding: 0;
    cursor: default;
  }
  .sheet {
    position: relative;
    width: 100%;
    max-height: 88vh;
    overflow: auto;
    background: var(--surface);
    color: var(--ink);
    border-radius: 1.1rem 1.1rem 0 0;
    padding: 0.6rem 1.15rem calc(1.1rem + env(safe-area-inset-bottom));
    box-shadow: 0 -8px 30px rgb(0 0 0 / 0.2);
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
  .reviewPage .sheet-close {
    position: absolute;
    right: 0.9rem;
    top: 1.1rem;
    width: 44px;
    height: 44px;
    justify-content: center;
    border-radius: 50%;
    border: 0;
    padding: 0;
  }
  .modal-layer {
    align-items: center;
    justify-content: center;
    padding: 1rem;
  }
  .modal {
    width: min(40rem, 100%);
    max-height: calc(100vh - 2rem);
    overflow: auto;
    border-radius: 0.85rem;
  }
  .modal .confirmation {
    margin: 0;
  }
  @media (prefers-color-scheme: dark) {
    .recovery {
      --surface: #172033;
      --border: #536279;
      --ink: #e5e7eb;
      --muted: #b6c4d7;
      --button: #253147;
      --focus: #88b7ff;
      --warning: #f2c78c;
    }
  }
</style>
