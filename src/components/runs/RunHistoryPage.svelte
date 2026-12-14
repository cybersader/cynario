<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '../scenario-detail/RunReviewIcon.svelte';
  import RunHistoryList from './RunHistoryList.svelte';
  import { getScenario } from '@/lib/storage';
  import { deleteRun, listRunHistory, type RunHistoryEntry } from '@/lib/runHistory/runHistory';
  import { setSoloRunsEnabled, soloRunsEnabled } from '@/lib/runHistory/soloRuns';
  import { clockText, shortDateText } from '@/lib/runExport/runReportFormat';

  /** Every run of one Scenario saved on this device: solo and presented, newest first. */
  let { scenarioId }: { scenarioId: string } = $props();
  let title = $state('');
  let entries = $state.raw<RunHistoryEntry[]>([]);
  let recording = $state(true);
  let pending = $state<RunHistoryEntry | null>(null);
  let status = $state('');
  let busy = $state(false);

  function refresh() {
    const scenario = getScenario(scenarioId) ?? null;
    title = scenario?.meta.title ?? 'Scenario not found on this device';
    entries = listRunHistory(scenarioId, scenario);
  }
  onMount(() => {
    recording = soloRunsEnabled();
    refresh();
  });
  async function confirmDelete() {
    if (!pending || busy) return;
    busy = true;
    const target = pending;
    const ok = await deleteRun(scenarioId, target);
    busy = false;
    pending = null;
    status = ok
      ? 'Run deleted from this device.'
      : 'The run could not be deleted. Nothing was changed.';
    refresh();
  }
  function toggleRecording(event: Event) {
    const next = (event.currentTarget as HTMLInputElement).checked;
    if (setSoloRunsEnabled(next)) recording = next;
  }
</script>

<div class="page" data-run-history-page>
  <nav aria-label="Run navigation">
    <a href={`/scenarios/detail?${new URLSearchParams({ id: scenarioId })}`}
      ><Icon name="back" size={16} />Scenario Home</a
    >
    <span><Icon name="info" size={15} />Saved only on this device</span>
  </nav>
  <p class="kicker"><Icon name="history" size={15} />Run history</p>
  <h1>{title}</h1>
  <RunHistoryList {entries} ondelete={(entry) => (pending = entry)} />
  <p class="note">
    <Icon name="info" size={15} /> Solo runs are recorded as you play: every step, answer and time. Open
    a run to read it, or export it without opening.
  </p>
  <label class="toggle"
    ><input type="checkbox" checked={recording} onchange={toggleRecording} data-solo-recording />
    Record solo runs on this device</label
  >
  <p class="status" role="status" aria-live="polite">{status}</p>
  {#if pending}
    <div class="modal-layer" role="presentation">
      <section class="modal" role="dialog" aria-modal="true" aria-labelledby="delete-run-heading">
        <h2 id="delete-run-heading">Delete this run?</h2>
        <p>
          {pending.kind === 'presented' ? 'Presented run' : 'Solo run'} from {shortDateText(
            pending.startedAt
          )}, {clockText(pending.startedAt)}. It is removed from this device, including any
          facilitator details typed for it. Files you already exported are not affected.
          {#if pending.current}This is the current presentation, so it also ends it.{/if}
        </p>
        <div class="actions">
          <button
            type="button"
            class="danger"
            disabled={busy}
            onclick={confirmDelete}
            data-run-delete-confirm>Delete run</button
          >
          <button type="button" onclick={() => (pending = null)}>Keep it</button>
        </div>
      </section>
    </div>
  {/if}
</div>

<style>
  .page {
    --surface: var(--review-paper, rgb(var(--surface)));
    --border: var(--review-line, rgb(var(--border-strong)));
    --ink: rgb(var(--fg));
    --muted: rgb(var(--fg-muted));
    --focus: rgb(var(--accent-strong));
    color: var(--ink);
    font:
      1rem/1.5 system-ui,
      sans-serif;
  }
  nav {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.65rem;
    color: var(--muted);
    font-size: 0.9rem;
  }
  nav a,
  nav span {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 44px;
    color: inherit;
    text-decoration: none;
  }
  .kicker {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 1.4rem 0 0;
    font-size: 0.75rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    font-weight: 700;
    color: var(--muted);
  }
  h1 {
    font-size: clamp(1.7rem, 4.4vw, 2.3rem);
    font-weight: 750;
    line-height: 1.15;
    letter-spacing: -0.03em;
    margin: 0.3rem 0 1.1rem;
  }
  .note,
  .toggle {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    color: var(--muted);
    font-size: 0.88rem;
    margin: 0.9rem 0 0;
  }
  .toggle {
    min-height: 44px;
    color: var(--ink);
    font-weight: 600;
  }
  .toggle input {
    width: 1.2rem;
    height: 1.2rem;
  }
  .status:empty {
    display: none;
  }
  .modal-layer {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    background: rgb(0 0 0 / 0.42);
  }
  .modal {
    width: min(30rem, 100%);
    background: var(--surface);
    border-radius: 0.85rem;
    padding: 1.2rem 1.3rem;
  }
  .modal h2 {
    font-size: 1.2rem;
    font-weight: 700;
    margin: 0 0 0.5rem;
  }
  .actions {
    display: flex;
    gap: 0.6rem;
  }
  .actions button {
    min-height: 44px;
    padding: 0 1rem;
    border-radius: 0.45rem;
    border: 1px solid var(--border);
    background: none;
    color: var(--ink);
    font: inherit;
    font-weight: 650;
    cursor: pointer;
  }
  .actions .danger {
    background: rgb(var(--danger, 197 48 48));
    border-color: transparent;
    color: #fff;
  }
</style>
