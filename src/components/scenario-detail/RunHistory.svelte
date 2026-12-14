<script lang="ts">
  import type { PresentationRunListResult } from '@/lib/presentation/presentationEventLog';
  import Label from './ReviewDisclosureLabel.svelte';
  import Icon from './RunReviewIcon.svelte';
  let {
    scenarioId,
    selected,
    history,
    currentId,
    open,
    disabled,
    ontoggle,
  }: {
    scenarioId: string;
    selected?: string;
    history: PresentationRunListResult;
    currentId: string | null;
    open: boolean;
    disabled: boolean;
    ontoggle: () => void;
  } = $props();
</script>

<nav aria-label="Run navigation">
  <a class="back" href={`/scenarios/detail?${new URLSearchParams({ id: scenarioId })}`}
    ><Icon name="back" size={16} />Scenario Home</a
  >
  <div class="picker" class:open>
    <button
      id="run-history-toggle"
      type="button"
      aria-expanded={open}
      {disabled}
      onclick={ontoggle}
    >
      <Label
        icon="history"
        label={`Run history ${history.status === 'ok' ? history.runs.length : ''}`}
        hint="On this device"
        {open}
      />
    </button>
    {#if open}
      <div class="list">
        <p>Read-only on this device</p>
        {#if history.status === 'ok'}
          {#each [...history.runs].reverse() as entry}
            {#if entry.status === 'ok'}
              {@const run = entry.summary}
              <a
                class="entry"
                aria-current={selected === run.runId ? 'page' : undefined}
                href={`/scenarios/review?${new URLSearchParams({ id: scenarioId, [run.runId === currentId ? 'expectedrun' : 'run']: run.runId })}`}
              >
                <Icon name="history" size={17} />
                <div>
                  <b
                    >{new Intl.DateTimeFormat(undefined, {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    }).format(new Date(run.createdAt))}, {new Intl.DateTimeFormat(undefined, {
                      hour: 'numeric',
                      minute: '2-digit',
                    }).format(new Date(run.createdAt))}</b
                  >
                  <small
                    >{run.runId === currentId ? 'Current: ' : ''}{run.eventCount
                      ? `${run.eventCount} recorded events`
                      : 'No recorded visits'}</small
                  >
                </div>
                <span class="run-id">{run.runId.slice(0, 8)}</span><Icon name="next" size={14} />
              </a>
            {:else}<div class="missing">
                <Icon name="warning" size={16} />
                {entry.runId.slice(0, 8)}, record unavailable
              </div>{/if}
          {/each}
        {:else}<p>
            {history.status === 'none'
              ? 'No indexed runs on this device.'
              : 'The local run index could not be read.'}
          </p>{/if}
        <a
          class="entry all"
          href={`/scenarios/review?${new URLSearchParams({ id: scenarioId })}`}
          data-run-history-all
          ><Icon name="history" size={17} />
          <div><b>All runs</b><small>Solo and presented runs on this device</small></div>
          <Icon name="next" size={14} /></a
        >
      </div>
    {/if}
  </div>
</nav>

<style>
  nav {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.75rem;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.65rem;
  }
  a,
  button,
  .missing {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    color: inherit;
    text-decoration: none;
    min-height: 44px;
    font-size: 0.88rem;
    cursor: pointer;
  }
  .back {
    color: var(--muted);
  }
  button {
    font-weight: 650;
    background: transparent;
    border: none;
    padding: 0;
    font-family: inherit;
    justify-content: flex-end;
  }

  .picker {
    max-width: 100%;
  }
  .picker.open {
    flex-basis: 100%;
  }
  .picker.open button {
    justify-content: flex-start;
  }
  .list {
    max-height: 18rem;
    overflow: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 0.75rem;
    padding: 0.5rem 0.85rem;
  }
  p,
  small {
    color: var(--muted);
    font-size: 0.79rem;
  }
  .entry {
    padding: 0.55rem 0.25rem;
    border-top: 1px solid var(--border);
  }
  .run-id {
    font:
      0.73rem ui-monospace,
      monospace;
    color: var(--muted);
  }
  .entry div {
    flex: 1;
  }
  small {
    display: block;
  }
  .entry[aria-current] {
    font-weight: 650;
  }
  a:hover,
  button:hover {
    text-decoration: underline;
  }
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }
</style>
