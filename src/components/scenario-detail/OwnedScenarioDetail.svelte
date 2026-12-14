<script lang="ts">
  import { ICON } from '@/components/marketplace/icons';
  import ReviewIcon from './RunReviewIcon.svelte';
  import RunHistoryList from '@/components/runs/RunHistoryList.svelte';
  import { listRunHistory, type RunHistoryEntry } from '@/lib/runHistory/runHistory';
  import { onMount, tick } from 'svelte';
  import { get } from 'svelte/store';
  import type { Component } from 'svelte';
  import ScenarioCover from '@/components/scenario-cover/ScenarioCover.svelte';
  import ScenarioNarrativeMap from '@/components/scenario-map/ScenarioNarrativeMap.svelte';
  import ShareModal from '@/components/ShareModal.svelte';
  import ImportModal from '@/components/ImportModal.svelte';
  import PublishWizard from '@/components/marketplace/PublishWizard.svelte';
  import SubmissionTrigger from '@/components/marketplace/SubmissionTrigger.svelte';
  import { ConfirmDialog } from '@/lib/ui';
  import FacilitatorScenarioContextDialog from '@/components/presenter/FacilitatorScenarioContextDialog.svelte';
  import { readScenarioEntry } from '@/lib/storage';
  import {
    applyProtectedTransferPolicy,
    inspectProtectedTransferPolicy,
  } from '@/lib/protectedTransferPolicy';
  import type { PrintJob } from '@/lib/runExport/printWithTitle';
  import {
    deleteScenarioAction,
    duplicateScenarioAction,
    exportScenarioAction,
  } from '@/lib/scenarioHome/actions';
  import { projectScenario, type ScenarioHomeProjection } from '@/lib/scenarioHome/projectScenario';
  import { readCurrentRun, type CurrentRunProjection } from '@/lib/scenarioHome/readCurrentRun';
  import { readSidecars, type ScenarioHomeSidecars } from '@/lib/scenarioHome/readSidecars';
  import { inspectMedia, type ScenarioMediaInspection } from '@/lib/scenarioHome/inspectMedia';
  import { createPlayerUrl } from '@/lib/playerLaunch';
  import { createPresenterUrl } from '@/lib/presentation/presenterLaunch';
  import { endAndRemoveCurrentPresentation } from '@/lib/presentation/presentationRunLifecycle';
  import {
    readCurrentPresentation,
    type CurrentPresentationProjection,
  } from '@/lib/scenarioHome/readCurrentPresentation';
  import { confirmAction } from '@/stores/confirmStore';
  import { settings } from '@/stores/settingsStore';
  import type { Scenario } from '@/types/scenario';

  type PageState =
    | { kind: 'loading' }
    | { kind: 'ready'; scenario: Scenario }
    | { kind: 'missing' }
    | { kind: 'corrupt' }
    | { kind: 'storage-unavailable' };

  type BusyAction = 'duplicate' | 'delete' | 'export' | 'authored-pdf' | 'end-presentation' | null;
  let printJob: PrintJob | undefined;
  let printGeneration = 0;

  let pageState = $state<PageState>({ kind: 'loading' });
  let projection = $state<ScenarioHomeProjection | null>(null);
  let currentRun = $state<CurrentRunProjection | null>(null);
  let currentPresentation = $state<CurrentPresentationProjection | null>(null);
  let runHistory = $state.raw<RunHistoryEntry[]>([]);
  let sidecars = $state<ScenarioHomeSidecars | null>(null);
  let media = $state<ScenarioMediaInspection | null>(null);
  let mediaUnavailable = $state(false);
  let facilitatorContextOpen = $state(false);
  let shareOpen = $state(false);
  let importOpen = $state(false);
  let publishOpen = $state(false);
  let submissionOpen = $state(false);
  let AiEditKitModalComp = $state<
    Component<{
      open?: boolean;
      scenario?: Scenario | null;
      onclose?: () => void;
    }>
  >();
  let aiEditKitModalLoad: Promise<boolean> | null = null;
  let aiEditKitOpen = $state(false);
  let aiEditKitScenario = $state.raw<Scenario | null>(null);
  let mobileActionsOpen = $state(false);
  let busyAction = $state<BusyAction>(null);
  let actionMessage = $state('');
  let presentationMessage = $state('');
  let presentationStatusEl = $state<HTMLElement | null>(null);

  const scenario = $derived(pageState.kind === 'ready' ? pageState.scenario : null);
  const MARKUP_NAME = { legacy: 'Legacy', markdoc: 'Markdoc', remark: 'remark' } as const;
  // An undeclared Scenario renders with this browser's markup setting; say so
  // instead of guessing an engine the file never chose.
  function markupLabel(technical: ScenarioHomeProjection['technical']): string {
    const name = MARKUP_NAME[technical.markup];
    return technical.markupDeclared ? name : `${name} (from this browser's setting)`;
  }
  const playerHref = $derived(
    scenario ? createPlayerUrl(scenario.id, { kind: 'scenario-detail' }) : '/player'
  );
  const hasCurrentPresentation = $derived(
    currentPresentation?.status === 'ready' || currentPresentation?.status === 'needs-attention'
  );
  const presenterHref = $derived(scenario ? createPresenterUrl(scenario.id) : '/presenter');
  const evidenceQuery = $derived(
    scenario
      ? `?${new URLSearchParams({
          id: scenario.id,
          ...(currentPresentation?.status === 'ready' ||
          currentPresentation?.status === 'needs-attention'
            ? { expectedrun: currentPresentation.selection.runId }
            : {}),
        })}`
      : ''
  );
  const recoveryHref = $derived(`/scenarios/recovery${evidenceQuery}`);
  const aiFacilitationHref = $derived(
    scenario ? createPresenterUrl(scenario.id, { aiFacilitation: true }) : '/presenter'
  );
  const protectedHandling = $derived(sidecars?.protectedProvenance.status === 'ready');
  const protectedCheckUnavailable = $derived(
    sidecars?.protectedProvenance.status === 'unavailable' ||
      sidecars?.protectedProvenance.status === 'unreadable'
  );
  const marketplaceLineage = $derived(
    sidecars?.marketplaceOrigin.status === 'ready' ||
      sidecars?.marketplaceImportRevision.status === 'ready'
  );

  onMount(() => {
    void load();
    const stopPrint = () => {
      printGeneration++;
      printJob?.end();
    };
    window.addEventListener('pagehide', stopPrint);
    return () => {
      window.removeEventListener('pagehide', stopPrint);
      stopPrint();
    };
  });

  async function load() {
    pageState = { kind: 'loading' };
    projection = null;
    currentRun = null;
    currentPresentation = null;
    sidecars = null;
    media = null;
    mediaUnavailable = false;
    actionMessage = '';
    presentationMessage = '';

    const params = new URLSearchParams(window.location.search);
    const values = params.getAll('id');
    if (values.length !== 1 || !values[0] || values[0].length > 256) {
      pageState = { kind: 'missing' };
      return;
    }

    const result = readScenarioEntry(values[0]);
    if (result.status !== 'ready') {
      pageState = { kind: result.status };
      return;
    }

    const loaded = result.scenario;
    projection = projectScenario(loaded, get(settings).markupParser);
    currentRun = readCurrentRun(loaded);
    sidecars = readSidecars(loaded.id);
    const [presentationResult, mediaResult] = await Promise.allSettled([
      readCurrentPresentation(loaded),
      inspectMedia(loaded),
    ]);
    currentPresentation =
      presentationResult.status === 'fulfilled'
        ? presentationResult.value
        : { status: 'unidentifiable', reason: 'unavailable' };
    if (mediaResult.status === 'fulfilled') media = mediaResult.value;
    else mediaUnavailable = true;
    try {
      runHistory = listRunHistory(loaded.id, loaded);
    } catch {
      runHistory = [];
    }
    pageState = { kind: 'ready', scenario: loaded };
    document.title = `${loaded.meta.title || 'Scenario'} | Cynario`;
  }

  function formatDate(value: string | null | undefined): string {
    if (!value || !Number.isFinite(Date.parse(value))) return 'Date not recorded';
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(new Date(value));
  }

  function plural(count: number, singular: string, pluralLabel = `${singular}s`): string {
    return `${count} ${count === 1 ? singular : pluralLabel}`;
  }

  function runtimeSharingLabel(
    value: ScenarioHomeProjection['facilitation']['runtimeSharingDefault']
  ): string {
    if (value === 'none') return 'None';
    if (value === 'full') return 'Full runtime';
    return 'Participant-visible';
  }

  function announce(message: string) {
    actionMessage = message;
  }

  async function announcePresentation(message: string): Promise<void> {
    presentationMessage = message;
    await tick();
    presentationStatusEl?.focus({ preventScroll: true });
  }

  async function refreshCurrentPresentation(): Promise<void> {
    if (!scenario) return;
    try {
      currentPresentation = await readCurrentPresentation(scenario);
    } catch {
      currentPresentation = { status: 'unidentifiable', reason: 'unavailable' };
    }
  }

  async function handleEndPresentation(event: MouseEvent): Promise<void> {
    if (
      !scenario ||
      busyAction ||
      (currentPresentation?.status !== 'ready' && currentPresentation?.status !== 'needs-attention')
    ) {
      return;
    }
    const selection = currentPresentation.selection;
    const confirmed = await confirmAction(
      {
        title: 'End and remove current presentation?',
        message: `Run ${selection.runId}. Stored only in this browser. This cannot be undone. Open Presenter and participant windows stay open, but they lock and stop controlling this run when they recheck it.`,
        diff: {
          keeps: [
            'This Scenario and its Current Player run',
            'Other presentations, result files, preferences, assets, workspace records, and external files',
          ],
          removes: [
            'The Current presentation pointer',
            'This exact run’s presentation history, facilitated Player state, timer, Mode state, and AI facilitation lineage',
            'Validated unused participant launch tickets for this exact run',
          ],
        },
        confirmLabel: 'End and remove',
        cancelLabel: 'Cancel',
        danger: true,
      },
      event.currentTarget as HTMLElement
    );
    if (!confirmed) return;

    busyAction = 'end-presentation';
    presentationMessage = '';
    try {
      const result = await endAndRemoveCurrentPresentation(selection);
      await refreshCurrentPresentation();
      if (result.status === 'removed' || result.status === 'already-removed') {
        await announcePresentation(
          `Presentation ${selection.runId} ended and was removed from this browser.`
        );
      } else if (result.status === 'changed') {
        await announcePresentation(
          'A different presentation became current. Review its full run UUID before choosing End and remove again.'
        );
      } else if (result.status === 'failed-rolled-back') {
        await announcePresentation(
          'The presentation could not be removed, and its stored records were restored. Try again.'
        );
      } else if (result.status === 'indeterminate') {
        await announcePresentation(
          'Cynario could not verify the final storage state. Reload Scenario Home before taking another presentation action.'
        );
      } else {
        await announcePresentation(
          result.reason === 'unidentifiable-pointer'
            ? 'The current presentation pointer cannot be identified safely. Nothing was removed.'
            : result.reason === 'unsafe-event-index'
              ? 'The presentation history index cannot be verified safely. Nothing was removed.'
              : 'Browser storage is unavailable. Nothing was removed; check storage access and try again.'
        );
      }
    } catch {
      await refreshCurrentPresentation();
      await announcePresentation(
        'The presentation removal failed unexpectedly. Reload Scenario Home and review the current state before retrying.'
      );
    } finally {
      busyAction = null;
    }
  }

  function canPrepareTransfer(): boolean {
    if (!protectedCheckUnavailable) return true;
    announce(
      'Transfer actions are unavailable because protected-source handling could not be checked.'
    );
    return false;
  }

  function openShare() {
    if (!scenario || !canPrepareTransfer()) return;
    shareOpen = true;
  }

  function openSubmission() {
    if (!scenario || !canPrepareTransfer()) return;
    submissionOpen = true;
  }

  function openPublish() {
    if (!scenario || !canPrepareTransfer()) return;
    publishOpen = true;
  }

  async function ensureAiEditKitModal(): Promise<boolean> {
    if (AiEditKitModalComp) return true;
    if (aiEditKitModalLoad) return aiEditKitModalLoad;

    aiEditKitModalLoad = import('@/components/ai-edit-kit/AiEditKitModal.svelte')
      .then((module) => {
        AiEditKitModalComp = module.default;
        return true;
      })
      .catch(() => {
        announce('The AI edit-kit tools could not be loaded locally. Nothing was transferred.');
        return false;
      })
      .finally(() => {
        aiEditKitModalLoad = null;
      });
    return aiEditKitModalLoad;
  }

  async function openAiEditKit(): Promise<void> {
    if (!scenario || aiEditKitOpen) return;
    actionMessage = '';
    const snapshot = JSON.parse(JSON.stringify(scenario)) as Scenario;
    if (!(await ensureAiEditKitModal())) return;
    if (pageState.kind !== 'ready' || pageState.scenario.id !== snapshot.id) {
      announce(
        'The open Scenario changed. Choose Prepare AI edit kit again for the current Scenario.'
      );
      return;
    }
    aiEditKitScenario = snapshot;
    aiEditKitOpen = true;
  }

  function closeAiEditKit(): void {
    aiEditKitOpen = false;
    aiEditKitScenario = null;
  }

  async function handleExport() {
    if (!scenario || busyAction) return;
    busyAction = 'export';
    actionMessage = '';
    const result = await exportScenarioAction(scenario, (disclosure) =>
      confirmAction({
        title: disclosure.title,
        message: disclosure.message,
        confirmLabel: disclosure.confirmLabel,
      })
    );
    busyAction = null;
    if (!result.ok) {
      announce(
        result.reason === 'cancelled'
          ? 'Export cancelled.'
          : result.reason === 'provenance-check-failed'
            ? 'Export is unavailable because protected-source handling could not be checked.'
            : 'The Scenario could not be exported. It remains stored in this browser.'
      );
    }
  }

  async function handleAuthoredPdf(event: MouseEvent, preview = false) {
    if (!scenario || busyAction || !canPrepareTransfer()) return;
    const selected = scenario;
    const trigger = event.currentTarget as HTMLElement;
    const generation = ++printGeneration;
    const stillHere = () => generation === printGeneration && selected === scenario;
    busyAction = 'authored-pdf';
    actionMessage = '';
    try {
      const { printAuthoredScenario } = await import('./printAuthoredScenario');
      if (!stillHere()) return;
      const policy = await applyProtectedTransferPolicy({
        scenarioId: selected.id,
        purpose: 'authored-scenario-pdf',
        requireProtectedDisclosure: protectedHandling,
        confirm: (disclosure) => confirmAction(disclosure, trigger),
      });
      if (!stillHere()) return;
      if (!policy.ok) {
        announce(
          policy.reason === 'cancelled'
            ? 'Print cancelled.'
            : 'Source handling could not be verified. Nothing was printed.'
        );
        return;
      }
      const fresh = inspectProtectedTransferPolicy(selected.id);
      if (!fresh.ok || (fresh.protectedSource && !policy.allowProtectedDisclosure)) {
        announce('Source handling changed. Nothing was printed.');
        return;
      }
      printJob?.end();
      const result = printAuthoredScenario(
        selected,
        () => {
          printJob = undefined;
        },
        preview
          ? () => {
              const checked = inspectProtectedTransferPolicy(selected.id);
              return (
                stillHere() &&
                checked.ok &&
                (!checked.protectedSource || policy.allowProtectedDisclosure)
              );
            }
          : undefined
      );
      if ('job' in result) printJob = result.job.ended() ? undefined : result.job;
      else announce(result.message);
    } catch {
      if (stillHere()) announce('The authored Scenario PDF could not be prepared.');
    } finally {
      busyAction = null;
    }
  }

  async function handleDuplicate() {
    if (!scenario || busyAction) return;
    const confirmed = await confirmAction({
      title: `Duplicate “${scenario.meta.title}”?`,
      message: 'This makes a full local copy of every Scene, path, and setting.',
      confirmLabel: 'Duplicate',
    });
    if (!confirmed) return;

    busyAction = 'duplicate';
    actionMessage = '';
    const result = duplicateScenarioAction(scenario);
    busyAction = null;
    if (result.ok) window.location.href = result.destination;
    else announce('The Scenario could not be duplicated. The original is unchanged.');
  }

  async function handleDelete() {
    if (!scenario || busyAction) return;
    const confirmed = await confirmAction({
      title: `Delete “${scenario.meta.title}”?`,
      message:
        'This removes the Scenario, its current run, and its local workspace records from this browser. You cannot undo this action.',
      confirmLabel: 'Delete Scenario',
      danger: true,
    });
    if (!confirmed) return;

    busyAction = 'delete';
    actionMessage = '';
    const result = deleteScenarioAction(scenario.id);
    busyAction = null;
    if (result.ok) window.location.href = result.destination;
    else announce('The Scenario could not be deleted. It remains stored in this browser.');
  }

  function imported(importedScenario: Scenario) {
    window.location.href = `/scenarios/detail?id=${encodeURIComponent(importedScenario.id)}`;
  }
</script>

{#snippet glyph(name: keyof typeof ICON, classes = '')}
  <svg
    viewBox="0 0 24 24"
    fill={name === 'play' ? 'currentColor' : 'none'}
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class={`size-4 shrink-0 ${classes}`}>{@html ICON[name]}</svg
  >
{/snippet}

{#snippet actionCopy(icon: keyof typeof ICON, label: string, caption = '')}
  {@render glyph(icon, 'mt-0.5 text-fg-muted')}
  <span class="min-w-0">
    <span class="block font-medium text-fg">{label}</span>
    {#if caption}<span class="block text-xs text-fg-muted">{caption}</span>{/if}
  </span>
{/snippet}

{#snippet actionGroup(icon: keyof typeof ICON, label: string, count?: number)}
  {@render glyph(icon, 'text-fg-muted')}
  <span class="flex-1">{label}</span>
  {#if count}<span class="text-xs font-normal text-fg-muted" aria-hidden="true">{count}</span>{/if}
  {@render glyph(
    'chevronDown',
    'text-fg-muted transition-transform motion-reduce:transition-none group-open:rotate-180'
  )}
{/snippet}

{#snippet detailSummary(icon: keyof typeof ICON, label: string, preview: string)}
  <summary class="scenario-summary flex-wrap gap-y-1 rounded-xl px-2.5 py-2" aria-label={label}>
    <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-fg-muted">
      {@render glyph(icon)}
    </span>
    <span class="flex-1">{label}</span>
    <span class="hidden text-right text-xs font-normal text-fg-muted group-open:hidden sm:block"
      >{preview}</span
    >
    {@render glyph(
      'chevronDown',
      'ml-auto text-fg-muted transition-transform motion-reduce:transition-none group-open:rotate-180'
    )}
  </summary>
{/snippet}

{#snippet actionModule()}
  {@const playLabel = currentRun?.actionLabel ?? 'Play'}
  {@const presentLabel = hasCurrentPresentation ? 'Reopen presentation' : 'Present'}
  <section
    class="lg:sticky lg:top-20 lg:rounded-2xl lg:border lg:border-border lg:bg-surface lg:p-4"
    aria-labelledby="scenario-actions-heading"
  >
    <header class="sr-only lg:not-sr-only lg:flex lg:items-baseline lg:justify-between lg:gap-2">
      <h2 id="scenario-actions-heading" class="text-sm font-semibold text-fg">
        Work with this scenario
      </h2>
      <span class="text-xs text-fg-muted">In this browser</span>
    </header>
    <div class="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-2 lg:mt-3 lg:grid-cols-2">
      <div class="grid min-w-0 lg:col-span-2 lg:gap-1.5">
        <a
          href={playerHref}
          aria-describedby="scenario-player-action-caption"
          data-scenario-player-action
          class="scenario-primary justify-center bg-accent-action px-2 font-semibold text-accent-action-fg hover:ring-1 hover:ring-inset hover:ring-accent-action-fg"
        >
          {@render glyph('play')}
          <span>{playLabel}</span>
        </a>
        <p
          id="scenario-player-action-caption"
          class="sr-only text-center text-xs text-fg-muted lg:not-sr-only"
          data-scenario-player-action-caption
        >
          {playLabel === 'Play' ? 'Your own run, from the start' : 'Your own Player run'}
        </p>
      </div>
      <a
        href={presenterHref}
        aria-label={presentLabel}
        aria-describedby="scenario-present-action-caption"
        data-scenario-present-action
        class="scenario-tile"
      >
        {@render glyph('easel', 'text-fg-muted')}
        <span class="min-w-0">
          <span class="block font-semibold">{presentLabel}</span>
          <span
            id="scenario-present-action-caption"
            class="sr-only block text-xs text-fg-muted lg:not-sr-only"
            data-scenario-present-action-caption>Lead a group</span
          >
        </span>
      </a>
      <a
        href={scenario ? `/builder?id=${encodeURIComponent(scenario.id)}` : '/builder'}
        aria-label="Edit"
        class="scenario-tile"
      >
        {@render glyph('pencil', 'text-fg-muted')}
        <span
          ><span class="block font-semibold">Edit</span><span
            class="hidden text-xs text-fg-muted lg:block">Open in Builder</span
          ></span
        >
      </a>
    </div>

    <div
      class="mt-2 rounded-xl border border-transparent lg:mt-4 lg:border-0"
      class:scenario-work-open={mobileActionsOpen}
    >
      <button
        type="button"
        class="scenario-summary w-full rounded-xl px-2.5 lg:!hidden"
        aria-expanded={mobileActionsOpen}
        aria-controls="scenario-secondary-actions"
        onclick={() => (mobileActionsOpen = !mobileActionsOpen)}
      >
        {@render glyph('more', 'text-fg-muted')}
        <span class="flex-1 text-left">More ways to work</span>
        <span class="text-xs font-normal text-fg-muted" aria-hidden="true">AI, share, export</span>
        {@render glyph(
          'chevronDown',
          `text-fg-muted transition-transform motion-reduce:transition-none ${mobileActionsOpen ? 'rotate-180' : ''}`
        )}
      </button>
      <div
        id="scenario-secondary-actions"
        class={mobileActionsOpen ? 'p-1 lg:p-0' : 'hidden lg:block'}
      >
        <details class="group">
          <summary class="scenario-summary rounded-lg px-2.5" aria-label="Use with AI">
            {@render actionGroup('sparkle', 'Use with AI', 4)}
          </summary>
          <div class="py-1 pl-3 sm:pl-6">
            {#if scenario}
              <p class="scenario-action-eyebrow">To edit</p>
              <button
                type="button"
                onclick={() => void openAiEditKit()}
                data-ai-edit-kit-entry
                aria-label="Prepare AI edit kit"
                class="scenario-action-row"
              >
                {@render actionCopy(
                  'file',
                  'Prepare AI edit kit',
                  'Copy the scenario and instructions into an outside AI.'
                )}
              </button>
              <a
                href={`/builder?id=${encodeURIComponent(scenario.id)}&aiChanges=1`}
                data-ai-changes-entry
                aria-label="Apply AI changes"
                class="scenario-action-row"
              >
                {@render actionCopy(
                  'download',
                  'Apply AI changes',
                  'Review and merge the edit the AI sends back.'
                )}
              </a>
            {/if}
            <p class="scenario-action-eyebrow">To run</p>
            <a
              href={aiFacilitationHref}
              data-scenario-ai-facilitation-action
              aria-label="Live AI facilitation"
              class="scenario-action-row"
            >
              {@render actionCopy(
                'chat',
                'Live AI facilitation',
                'An AI co-facilitator alongside your presentation.'
              )}
            </a>
            <button
              type="button"
              onclick={() => (facilitatorContextOpen = true)}
              data-scenario-facilitator-context-action
              aria-label="Prepare facilitator context"
              class="scenario-action-row"
            >
              {@render actionCopy(
                'copy',
                'Prepare facilitator context',
                'Copy full context into your own AI conversation.'
              )}
            </button>
          </div>
        </details>
        <details class="group">
          <summary class="scenario-summary rounded-lg px-2.5" aria-label="Share and export">
            {@render actionGroup('share', 'Share and export', 5)}
          </summary>
          <div class="py-1 pl-3 sm:pl-6">
            <button type="button" class="scenario-action-row" onclick={openShare}>
              {@render actionCopy('link', 'Share encrypted copy or collaborate')}
            </button>
            <button
              type="button"
              class="scenario-action-row"
              aria-haspopup="dialog"
              disabled={!!busyAction}
              onclick={openSubmission}
            >
              {@render actionCopy('store', 'Submit a scenario', 'For Marketplace review.')}
            </button>
            <button
              type="button"
              class="scenario-action-row"
              disabled={busyAction === 'export'}
              onclick={handleExport}
            >
              {@render actionCopy(
                'download',
                busyAction === 'export' ? 'Exporting…' : 'Export Scenario'
              )}
            </button>
            <button
              type="button"
              class="scenario-action-row"
              disabled={!!busyAction}
              data-authored-preview
              onclick={(e) => handleAuthoredPdf(e, true)}
            >
              {@render actionCopy(
                'file',
                'Preview scenario PDF',
                'See each page at presentation width or on paper before printing.'
              )}
            </button>
            <button
              type="button"
              class="scenario-action-row"
              data-authored-scenario-pdf
              disabled={!!busyAction}
              onclick={handleAuthoredPdf}
            >
              {@render actionCopy(
                'file',
                'Print authored Scenario PDF',
                'Print or save the current Scenes, slides and choices on every branch. Run history is separate.'
              )}
            </button>
          </div>
        </details>
        <details class="group">
          <summary class="scenario-summary rounded-lg px-2.5" aria-label="More">
            {@render actionGroup('more', 'More')}
          </summary>
          <div class="py-1 pl-3 sm:pl-6">
            <button
              type="button"
              class="scenario-action-row"
              disabled={busyAction === 'duplicate'}
              onclick={handleDuplicate}
            >
              {@render actionCopy(
                'copy',
                busyAction === 'duplicate' ? 'Duplicating…' : 'Duplicate'
              )}
            </button>
            <button type="button" class="scenario-action-row" onclick={openPublish}>
              {@render actionCopy('fork', 'Sign for self-hosting')}
            </button>
            <a
              href="#scenario-danger-zone"
              class="scenario-action-row text-failure hover:bg-failure/10"
            >
              {@render glyph('trash')}<span>Go to delete</span>
            </a>
          </div>
        </details>
      </div>
    </div>
  </section>
{/snippet}

{#if pageState.kind === 'loading'}
  <main
    class="mx-auto max-w-6xl animate-pulse px-5 py-6"
    aria-busy="true"
    aria-label="Loading Scenario"
  >
    <div class="h-11 w-48 rounded-lg bg-surface-2"></div>
    <div class="mt-4 aspect-[16/5] w-full rounded-2xl bg-surface-2"></div>
    <div class="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_332px]">
      <div class="space-y-3">
        <div class="h-10 w-2/3 rounded bg-surface-2"></div>
        <div class="h-5 w-full max-w-xl rounded bg-surface-2"></div>
      </div>
      <div class="h-72 rounded-2xl bg-surface-2"></div>
    </div>
  </main>
{:else if pageState.kind === 'missing'}
  <main class="mx-auto grid min-h-[60vh] max-w-2xl place-items-center px-5 py-12 text-center">
    <div>
      <p class="text-sm font-semibold text-accent-strong">My scenarios</p>
      <h1 class="mt-2 text-3xl font-bold text-fg">Scenario not found</h1>
      <p class="mx-auto mt-3 max-w-lg text-fg-muted">
        This Scenario is not stored in this browser. It may have been deleted, moved, or opened with
        an incomplete link.
      </p>
      <div class="mt-6 flex flex-wrap justify-center gap-2">
        <a
          href="/scenarios"
          class="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-fg"
        >
          Back to My scenarios
        </a>
        <button
          type="button"
          class="min-h-11 rounded-lg border border-border px-4 font-semibold text-fg"
          onclick={() => (importOpen = true)}
        >
          Import Scenario
        </button>
      </div>
    </div>
  </main>
  <ImportModal open={importOpen} onclose={() => (importOpen = false)} onimported={imported} />
{:else if pageState.kind === 'corrupt'}
  <main class="mx-auto grid min-h-[60vh] max-w-2xl place-items-center px-5 py-12 text-center">
    <div>
      <p class="text-sm font-semibold text-warning">Local record needs attention</p>
      <h1 class="mt-2 text-3xl font-bold text-fg">This Scenario cannot be read</h1>
      <p class="mx-auto mt-3 max-w-lg text-fg-muted">
        Cynario left the stored record untouched so it is not silently destroyed. Return to your
        library and restore it from an export if one is available.
      </p>
      <a
        href="/scenarios"
        class="mt-6 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-accent-fg"
      >
        Back to My scenarios
      </a>
    </div>
  </main>
{:else if pageState.kind === 'storage-unavailable'}
  <main class="mx-auto grid min-h-[60vh] max-w-2xl place-items-center px-5 py-12 text-center">
    <div>
      <p class="text-sm font-semibold text-warning">Browser storage unavailable</p>
      <h1 class="mt-2 text-3xl font-bold text-fg">Cynario cannot open local scenarios</h1>
      <p class="mx-auto mt-3 max-w-lg text-fg-muted">
        Check this browser's storage permissions or private-browsing restrictions, then try again.
      </p>
      <div class="mt-6 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          class="min-h-11 rounded-lg bg-accent px-4 font-semibold text-accent-fg"
          onclick={load}>Retry</button
        >
        <a
          href="/scenarios"
          class="inline-flex min-h-11 items-center rounded-lg border border-border px-4 font-semibold text-fg"
          >Back</a
        >
      </div>
    </div>
  </main>
{:else if scenario && projection && currentRun && currentPresentation && sidecars}
  <main class="mx-auto max-w-6xl min-w-0 px-5 py-6">
    <nav
      aria-label="Breadcrumb"
      class="mb-4 flex min-h-11 min-w-0 items-center gap-2 text-sm text-fg-muted"
    >
      <a
        href="/scenarios"
        class="flex min-h-11 items-center rounded-md pr-1 font-medium hover:text-fg">My scenarios</a
      >
      <span aria-hidden="true">/</span>
      <span class="truncate" aria-current="page">{scenario.meta.title}</span>
    </nav>

    <ScenarioCover
      {scenario}
      class="aspect-[16/5] min-h-[150px] w-full rounded-2xl border border-border shadow-sm"
    />

    <div class="mt-6 grid min-w-0 gap-4 lg:gap-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
      <section class="min-w-0 lg:col-start-1 lg:row-start-1" aria-labelledby="scenario-title">
        <h1
          id="scenario-title"
          class="break-words text-3xl font-bold tracking-tight text-fg sm:text-4xl"
        >
          {scenario.meta.title || 'Untitled Scenario'}
        </h1>
        {#if scenario.meta.description}
          <p class="mt-3 max-w-3xl whitespace-pre-line text-base leading-7 text-fg-muted">
            {scenario.meta.description}
          </p>
        {/if}
        {#if scenario.meta.tags?.length}
          <div class="mt-4 flex flex-wrap gap-2" aria-label="Scenario tags">
            {#each scenario.meta.tags.slice(0, 8) as tag}
              <span
                class="max-w-full truncate rounded-full border border-border bg-surface px-2.5 py-1 text-xs text-fg-muted"
                >{tag}</span
              >
            {/each}
          </div>
        {/if}
        <div class="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
          {#if scenario.meta.author}
            <span
              ><span class="font-medium text-fg">Author field:</span> {scenario.meta.author}</span
            >
          {/if}
          <span>Stored in this browser, modified {formatDate(scenario.meta.modified)}</span>
        </div>
      </section>

      <aside class="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {@render actionModule()}
        {#if actionMessage}
          <p
            class="mt-3 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg-muted"
            aria-live="polite"
          >
            {actionMessage}
          </p>
        {/if}
      </aside>

      <div class="min-w-0 space-y-6 lg:col-start-1 lg:row-start-2">
        {#if currentRun.status === 'stale'}
          <div class="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-fg">
            <strong>Scenario changed since this run.</strong> The Player will let you decide whether to
            continue or restart.
          </div>
        {:else if currentRun.status === 'unreadable'}
          <div class="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-fg">
            <strong>The current run cannot be read.</strong> The Scenario itself is still available to
            edit, export, or play from the beginning.
          </div>
        {/if}
        {#if protectedHandling}
          <div class="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-fg">
            <strong>Protected-source handling applies.</strong> Transfer actions require a fresh disclosure
            confirmation. This does not mean the local copy is encrypted at rest.
          </div>
        {:else if protectedCheckUnavailable}
          <div class="rounded-xl border border-danger/35 bg-danger/10 p-4 text-sm text-fg">
            <strong>Transfer handling cannot be checked.</strong> Sharing, export, and Marketplace preparation
            are blocked until the local provenance record can be read.
          </div>
        {/if}
        {#if media?.status === 'issues'}
          <div class="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-fg">
            <strong>Some local media is missing or could not be verified.</strong> Other Scenario actions
            remain available.
          </div>
        {:else if mediaUnavailable}
          <div class="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-fg">
            <strong>Media status is unavailable.</strong> Cynario could not verify local media for this
            view.
          </div>
        {/if}

        <section aria-labelledby="at-a-glance-heading">
          <h2 id="at-a-glance-heading" class="text-lg font-semibold text-fg">At a glance</h2>
          <dl
            class="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl border border-border bg-surface p-4 sm:grid-cols-3"
          >
            <div>
              <dt class="text-xs text-fg-faint">Scenes</dt>
              <dd class="mt-1 font-semibold text-fg">{projection.facts.scenes}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-faint">Paths</dt>
              <dd class="mt-1 font-semibold text-fg">{projection.facts.paths}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-faint">Branch Scenes</dt>
              <dd class="mt-1 font-semibold text-fg">{projection.facts.branchScenes}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-faint">Endings</dt>
              <dd class="mt-1 font-semibold text-fg">{projection.facts.endings}</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-faint">Estimated play</dt>
              <dd class="mt-1 font-semibold text-fg">{projection.facts.estimatedMinutes} min</dd>
            </div>
            <div>
              <dt class="text-xs text-fg-faint">Scene Modes</dt>
              <dd class="mt-1 text-sm font-medium text-fg">{projection.facts.sceneModes.text}</dd>
            </div>
          </dl>
        </section>

        <section
          class="rounded-2xl border border-border bg-surface p-4"
          aria-labelledby="run-history-heading"
          data-run-history-panel
        >
          <div class="mb-2 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="run-history-heading" class="font-semibold text-fg">Run history</h2>
              <p class="mt-1 text-sm text-fg-muted">
                Solo and presented runs saved on this device.
              </p>
            </div>
            <a
              href={`/scenarios/review?${new URLSearchParams({ id: scenario?.id ?? '' })}`}
              class="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-semibold text-fg hover:bg-surface-2"
              data-review-local-runs
              ><ReviewIcon name="history" />{runHistory.length
                ? `See all ${runHistory.length} ${runHistory.length === 1 ? 'run' : 'runs'}`
                : 'Review local runs'}</a
            >
          </div>
          <RunHistoryList entries={runHistory} compact />
        </section>

        <section
          class="rounded-2xl border border-border bg-surface p-4"
          aria-labelledby="current-presentation-heading"
          data-current-presentation={currentPresentation.status}
        >
          <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="text-xs font-semibold uppercase tracking-wide text-fg-faint">
                Current presentation
              </p>
              <h2 id="current-presentation-heading" class="mt-1 text-lg font-semibold text-fg">
                {currentPresentation.status === 'none'
                  ? 'None'
                  : currentPresentation.status === 'ready'
                    ? currentPresentation.completed
                      ? 'Completed'
                      : 'Ready'
                    : currentPresentation.status === 'needs-attention'
                      ? 'Needs attention'
                      : 'Unidentifiable'}
              </h2>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              {#if currentPresentation.status === 'ready' || currentPresentation.status === 'needs-attention'}
                <button
                  type="button"
                  class="inline-flex min-h-11 items-center rounded-lg border border-danger/45 px-3 text-sm font-semibold text-danger hover:bg-danger/10 disabled:opacity-60"
                  disabled={busyAction === 'end-presentation'}
                  onclick={handleEndPresentation}
                  data-end-current-presentation
                >
                  {busyAction === 'end-presentation' ? 'Removing…' : 'End and remove'}
                </button>
              {/if}
            </div>
          </div>
          {#if currentPresentation.status === 'none'}
            <p class="mt-3 text-sm text-fg-muted">
              No current presentation is stored for this Scenario. Present starts or reopens a
              separate facilitated run.
            </p>
          {:else if currentPresentation.status === 'unidentifiable'}
            <p class="mt-3 text-sm text-danger">
              The stored pointer cannot be identified safely. Nothing can be removed from this
              surface; open Presenter to start a new presentation or restore browser storage access.
            </p>
          {:else}
            <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div class="sm:col-span-2">
                <dt class="text-fg-faint">Run UUID</dt>
                <dd>
                  <code
                    class="mt-1 block max-w-full select-all overflow-x-auto whitespace-nowrap rounded-md bg-inset px-2 py-1.5 font-mono text-xs text-fg"
                    aria-label="Current presentation run UUID"
                    >{currentPresentation.selection.runId}</code
                  >
                </dd>
              </div>
              <div>
                <dt class="text-fg-faint">Selected</dt>
                <dd class="font-medium text-fg">{formatDate(currentPresentation.selectedAt)}</dd>
              </div>
              <div>
                <dt class="text-fg-faint">Storage</dt>
                <dd class="font-medium text-fg">Stored only in this browser</dd>
              </div>
            </dl>
            {#if currentPresentation.status === 'needs-attention'}
              <p class="mt-3 text-sm text-warning">
                One or more exact-run records need attention ({currentPresentation.reason.replaceAll(
                  '-',
                  ' '
                )}). The identifiable run can still be ended and removed safely.
              </p>
            {/if}
          {/if}
          <div class="mt-3 border-t border-border pt-1">
            <a
              href={recoveryHref}
              class="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-fg-muted underline-offset-4 hover:underline"
              data-recover-current-presentation
              ><ReviewIcon name="evidence" size={16} />Recover / audit</a
            >
          </div>
          {#if presentationMessage}
            <p
              bind:this={presentationStatusEl}
              class="mt-3 rounded-lg border border-border bg-inset px-3 py-2 text-sm text-fg"
              role="status"
              aria-live="polite"
              tabindex="-1"
              data-current-presentation-status
            >
              {presentationMessage}
            </p>
          {/if}
        </section>

        {#if currentRun.status !== 'none'}
          <section
            class="rounded-2xl border border-border bg-surface p-4"
            aria-labelledby="current-run-heading"
          >
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p class="text-xs font-semibold uppercase tracking-wide text-fg-faint">
                  Current Player run
                </p>
                <h2 id="current-run-heading" class="mt-1 text-lg font-semibold text-fg">
                  {currentRun.status === 'in-progress'
                    ? 'In progress'
                    : currentRun.status === 'complete'
                      ? 'Complete'
                      : currentRun.status === 'stale'
                        ? 'Stale'
                        : 'Unreadable'}
                </h2>
              </div>
              <a
                href={playerHref}
                class="inline-flex min-h-11 items-center rounded-lg border border-border px-3 text-sm font-semibold text-fg hover:bg-surface-2"
              >
                {currentRun.actionLabel}
              </a>
            </div>
            <dl class="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt class="text-fg-faint">Steps</dt>
                <dd class="font-medium text-fg">{currentRun.stepCount}</dd>
              </div>
              {#if currentRun.currentScene}<div>
                  <dt class="text-fg-faint">Current Scene</dt>
                  <dd class="font-medium text-fg">
                    {currentRun.currentScene.title || 'Title not recorded'}
                  </dd>
                </div>{/if}
              {#if currentRun.lastActivityAt}<div>
                  <dt class="text-fg-faint">Last activity</dt>
                  <dd class="font-medium text-fg">{formatDate(currentRun.lastActivityAt)}</dd>
                </div>{/if}
              {#if currentRun.outcome}<div>
                  <dt class="text-fg-faint">Outcome</dt>
                  <dd class="font-medium text-fg">{currentRun.outcome.label}</dd>
                </div>{/if}
              {#if currentRun.score !== null}<div>
                  <dt class="text-fg-faint">Score</dt>
                  <dd class="font-medium text-fg">{currentRun.score}</dd>
                </div>{/if}
            </dl>
          </section>
        {/if}

        <ScenarioNarrativeMap {scenario} ariaLabel={`Narrative Map for ${scenario.meta.title}`} />

        <section aria-labelledby="scenario-details-heading">
          <h2 id="scenario-details-heading" class="text-lg font-semibold text-fg">
            Scenario details
          </h2>
          <div class="mt-3 grid gap-1 rounded-2xl border border-border bg-surface p-1.5">
            <details class="group rounded-xl open:bg-canvas">
              {@render detailSummary(
                'layers',
                'Content and media',
                `${plural(projection.facts.scenes, 'scene')}, ${media?.summary ?? (mediaUnavailable ? 'Media status unavailable' : 'No media dependencies')}`
              )}
              <div class="space-y-2 pb-4 pl-4 pr-3 sm:pl-[3.25rem] text-sm text-fg-muted">
                <p>{projection.content.summary}</p>
                <p>
                  {projection.content.contentTypes
                    .map((item) => `${item.label}: ${item.count}`)
                    .join(', ')}
                </p>
                <p>
                  {media?.summary ??
                    (mediaUnavailable ? 'Media status unavailable' : 'No media dependencies')}
                </p>
              </div>
            </details>
            <details class="group rounded-xl open:bg-canvas">
              {@render detailSummary(
                'flag',
                'State and endings',
                `${projection.state.summary}, ${projection.endings.summary}`
              )}
              <div class="space-y-2 pb-4 pl-4 pr-3 sm:pl-[3.25rem] text-sm text-fg-muted">
                <p>
                  {projection.state.summary}, {plural(
                    projection.state.mutatingRules,
                    'mutating rule'
                  )}
                </p>
                <p>
                  {projection.endings.summary}, {plural(
                    projection.endings.reusableStatuses,
                    'reusable status',
                    'reusable statuses'
                  )}
                </p>
              </div>
            </details>
            <details class="group rounded-xl open:bg-canvas" data-scenario-facilitation-summary>
              {@render detailSummary(
                'easel',
                'Facilitation',
                `${plural(projection.facilitation.scenesWithContext, 'scene with notes', 'scenes with notes')}, ${plural(projection.facilitation.supportDocuments, 'document')}`
              )}
              <div class="space-y-2 pb-4 pl-4 pr-3 sm:pl-[3.25rem] text-sm text-fg-muted">
                <p>
                  {plural(
                    projection.facilitation.scenesWithContext,
                    'Scene with presenter context',
                    'Scenes with presenter context'
                  )},
                  {plural(projection.facilitation.supportDocuments, 'support document')}
                </p>
                <p>
                  Future runtime-sharing default:
                  <span class="font-medium text-fg">
                    {runtimeSharingLabel(projection.facilitation.runtimeSharingDefault)}
                  </span>
                </p>
                <p class="text-xs leading-relaxed text-fg-faint">
                  Counts only. Presenter notes, AI guidance, and support-document content are not
                  shown on Scenario Home.
                </p>
                <a
                  href={`/builder?id=${encodeURIComponent(scenario.id)}&settings=facilitation`}
                  class="inline-flex min-h-11 items-center font-semibold text-accent-strong hover:text-accent"
                >
                  Manage in Builder Settings
                </a>
              </div>
            </details>
            {#if marketplaceLineage || protectedHandling || protectedCheckUnavailable}
              <details class="group rounded-xl open:bg-canvas">
                {@render detailSummary(
                  'badgeCheck',
                  'Origin and handling',
                  protectedCheckUnavailable
                    ? 'Provenance unavailable'
                    : protectedHandling
                      ? 'Protected source'
                      : 'From Marketplace'
                )}
                <div class="space-y-2 pb-4 pl-4 pr-3 sm:pl-[3.25rem] text-sm text-fg-muted">
                  {#if marketplaceLineage}<p>
                      Marketplace lineage is recorded for this local copy. No source-currentness
                      check was performed.
                    </p>{/if}
                  {#if protectedHandling}<p>
                      Protected-source provenance is recorded separately from Marketplace lineage.
                    </p>{/if}
                  {#if protectedCheckUnavailable}<p>
                      Protected-source provenance could not be read, so transfer actions fail
                      closed.
                    </p>{/if}
                </div>
              </details>
            {/if}
            <details class="group rounded-xl open:bg-canvas">
              {@render detailSummary(
                'code',
                'Technical details',
                `Schema ${projection.technical.schemaVersion}, ${markupLabel(projection.technical)} markup`
              )}
              <dl
                class="grid gap-2 overflow-x-auto pb-4 pl-4 pr-3 sm:pl-[3.25rem] text-sm sm:grid-cols-2"
              >
                <div>
                  <dt class="text-fg-faint">Local ID</dt>
                  <dd class="break-all font-mono text-fg">{projection.technical.scenarioId}</dd>
                </div>
                <div>
                  <dt class="text-fg-faint">Schema</dt>
                  <dd class="text-fg">{projection.technical.schemaVersion}</dd>
                </div>
                <div>
                  <dt class="text-fg-faint">Entry Scene</dt>
                  <dd class="break-all font-mono text-fg">
                    {projection.technical.entrySceneId ?? 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt class="text-fg-faint">Markup</dt>
                  <dd class="text-fg">{markupLabel(projection.technical)}</dd>
                </div>
                <div>
                  <dt class="text-fg-faint">Asset references</dt>
                  <dd class="text-fg">{projection.technical.assetReferences}</dd>
                </div>
                <div>
                  <dt class="text-fg-faint">Storage</dt>
                  <dd class="text-fg">This browser only; export separately for backup.</dd>
                </div>
              </dl>
            </details>
          </div>
        </section>

        <section
          id="scenario-danger-zone"
          class="rounded-2xl border border-danger/35 bg-danger/5 p-4"
          aria-labelledby="danger-zone-heading"
        >
          <h2 id="danger-zone-heading" class="font-semibold text-fg">Danger zone</h2>
          <p class="mt-1 text-sm text-fg-muted">
            Delete this Scenario and its current local run from this browser.
          </p>
          <button
            type="button"
            class="mt-4 min-h-11 rounded-lg border border-danger/45 px-4 text-sm font-semibold text-danger hover:bg-danger/10 disabled:opacity-60"
            disabled={busyAction === 'delete'}
            onclick={handleDelete}
          >
            {busyAction === 'delete' ? 'Deleting…' : 'Delete Scenario'}
          </button>
        </section>
      </div>
    </div>
  </main>

  <FacilitatorScenarioContextDialog
    open={facilitatorContextOpen}
    scenarioId={scenario.id}
    scenarioTitle={scenario.meta.title}
    onclose={() => (facilitatorContextOpen = false)}
  />
  <ShareModal open={shareOpen} {scenario} onclose={() => (shareOpen = false)} />
  {#if submissionOpen}
    <SubmissionTrigger {scenario} onclose={() => (submissionOpen = false)} />
  {/if}
  <PublishWizard open={publishOpen} {scenario} onclose={() => (publishOpen = false)} />
  {#if AiEditKitModalComp && aiEditKitScenario}
    <AiEditKitModalComp
      open={aiEditKitOpen}
      scenario={aiEditKitScenario}
      onclose={closeAiEditKit}
    />
  {/if}
{/if}

<ConfirmDialog />

<style>
  .scenario-summary {
    @apply flex min-h-11 cursor-pointer list-none items-center gap-2.5 text-sm font-semibold text-fg transition-colors hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-mark;
  }
  .scenario-summary::-webkit-details-marker {
    display: none;
  }
  .scenario-primary,
  .scenario-tile {
    @apply flex min-h-11 min-w-0 items-center gap-2 rounded-xl text-sm leading-tight transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-mark;
  }
  .scenario-tile {
    @apply border border-border bg-surface px-2.5 text-fg hover:bg-surface-2 lg:min-h-[52px] lg:border-transparent lg:bg-surface-2 lg:hover:border-border-strong;
  }
  .scenario-action-row {
    @apply flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2.5 py-2.5 text-left text-sm hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-mark disabled:opacity-60;
  }
  .scenario-action-eyebrow {
    @apply px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted;
  }
  @media (max-width: 1023px) {
    .scenario-work-open {
      @apply border-border bg-surface;
    }
  }
</style>
