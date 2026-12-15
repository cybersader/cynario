<script lang="ts">
  import { onMount } from 'svelte';
  import PresentationAuditRecovery from '../scenario-detail/PresentationAuditRecovery.svelte';
  import SoloRunReview from './SoloRunReview.svelte';
  import RunHistoryPage from './RunHistoryPage.svelte';
  import MicroFeedbackBar from '../MicroFeedbackBar.svelte';
  import { setOpenExportIntent } from '@/lib/runHistory/reviewIntent';

  /**
   * `/scenarios/review` routes three views: a solo run (`solo=`), the run history (only `id=`),
   * and a presented run (`expectedrun=` or `run=`, handled by the audit review unchanged).
   * Presentation-only display flags are removed from the address first, because the audit review
   * accepts exactly its own parameters.
   */
  let view = $state<'presented' | 'solo' | 'history' | null>(null);
  let scenarioId = $state('');
  let soloId = $state('');
  let autoPrint = $state(false);
  let openExport = $state(false);
  let hasExported = $state(false);
  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    openExport = params.get('export') === '1';
    autoPrint = params.get('print') === '1';
    if (params.has('export') || params.has('print')) {
      params.delete('export');
      params.delete('print');
      history.replaceState(null, '', `${window.location.pathname}?${params}`);
    }
    scenarioId = params.get('id') ?? '';
    soloId = params.get('solo') ?? '';
    setOpenExportIntent(openExport);
    view =
      soloId && scenarioId
        ? 'solo'
        : scenarioId && [...params.keys()].every((key) => key === 'id')
          ? 'history'
          : 'presented';
  });
</script>

{#if view === 'solo'}
  <SoloRunReview
    {scenarioId}
    runId={soloId}
    {autoPrint}
    {openExport}
    onexported={() => (hasExported = true)}
  />
{:else if view === 'history'}
  <RunHistoryPage {scenarioId} />
{:else if view === 'presented'}
  <PresentationAuditRecovery onexported={() => (hasExported = true)} />
{/if}

{#if hasExported && (view === 'solo' || view === 'presented')}
  <MicroFeedbackBar surface="export" />
{/if}
