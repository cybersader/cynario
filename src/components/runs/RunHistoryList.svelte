<script lang="ts">
  import Icon from '../scenario-detail/RunReviewIcon.svelte';
  import type { RunHistoryEntry } from '@/lib/runHistory/runHistory';
  import { clockText, minutesText, shortDateText } from '@/lib/runExport/runReportFormat';

  /**
   * Solo and presented runs saved on this device, newest first. `compact` is the Scenario Home
   * panel (a few rows and "See all"); the full list adds filters, Export and Delete.
   */
  let {
    entries,
    compact = false,
    limit = 3,
    allHref,
    ondelete,
  }: {
    entries: readonly RunHistoryEntry[];
    compact?: boolean;
    limit?: number;
    allHref?: string;
    ondelete?: (entry: RunHistoryEntry) => void;
  } = $props();

  let filter = $state<'all' | 'presented' | 'solo'>('all');
  const presentedCount = $derived(entries.filter((entry) => entry.kind === 'presented').length);
  const soloCount = $derived(entries.length - presentedCount);
  const shown = $derived(
    compact
      ? entries.slice(0, limit)
      : entries.filter((entry) => filter === 'all' || entry.kind === filter)
  );
  const weekday = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime())
      ? new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date)
      : '';
  };
  function when(entry: RunHistoryEntry) {
    const day = shortDateText(entry.startedAt).replace(/, \d{4}$/, '');
    return `${weekday(entry.startedAt)}, ${day}, ${clockText(entry.startedAt)}`;
  }
  function outcomeText(entry: RunHistoryEntry) {
    if (!entry.outcome) return { icon: 'warning', text: 'Outcome not available', sub: '' } as const;
    if (!entry.outcome.reached)
      return {
        icon: 'clock',
        text: 'Not finished',
        sub: entry.stoppedAt
          ? `Stopped at ${entry.stoppedAt}`
          : `Stopped after ${entry.steps} steps`,
      } as const;
    return {
      icon: entry.outcome.statusType === 'failure' ? 'close' : 'checked',
      text: entry.outcome.label ?? 'Finished',
      sub: entry.outcome.scoreBand ?? entry.outcome.status ?? '',
    } as const;
  }
</script>

<div class="history" class:compact data-run-history-list>
  {#if !compact}
    <div class="tools">
      <div class="filters" role="group" aria-label="Show runs">
        <button type="button" aria-pressed={filter === 'all'} onclick={() => (filter = 'all')}
          >All {entries.length}</button
        >
        <button
          type="button"
          aria-pressed={filter === 'presented'}
          onclick={() => (filter = 'presented')}
          ><Icon name="people" size={15} />Presented {presentedCount}</button
        >
        <button type="button" aria-pressed={filter === 'solo'} onclick={() => (filter = 'solo')}
          ><Icon name="person" size={15} />Solo {soloCount}</button
        >
      </div>
      <p class="hint"><Icon name="trash" size={14} /> Each run can be deleted on its own</p>
    </div>
  {/if}
  {#if !shown.length}
    <p class="empty">
      {entries.length
        ? 'No runs of this kind yet.'
        : 'No runs on this device yet. Play or present this Scenario to start one.'}
    </p>
  {/if}
  <ul>
    {#each shown as entry (entry.kind + entry.runId)}
      {@const result = outcomeText(entry)}
      <li data-run-history-entry={entry.kind}>
        {#if compact}
          <a class="row-link" href={entry.href}>
            <Icon name={entry.kind === 'presented' ? 'people' : 'person'} size={18} />
            <span class="what"
              ><b>{when(entry)}</b>
              {entry.kind === 'presented' ? 'Presented to a group' : 'Solo run'}</span
            >
            {#if entry.outcome?.reached && entry.outcome.score !== null}<span
                class="score {entry.outcome.statusType}"
                ><Icon name={result.icon} size={13} />Score {entry.outcome.score}</span
              >{:else}<span class="score unspecified"
                ><Icon name={result.icon} size={13} />{result.text}</span
              >{/if}
            <Icon name="next" size={15} />
          </a>
        {:else}
          <span class="avatar"
            ><Icon name={entry.kind === 'presented' ? 'people' : 'person'} size={19} /></span
          >
          <div class="when">
            <b>{when(entry)}</b>
            <small
              >{entry.kind === 'presented'
                ? entry.current
                  ? 'Presented to a group, current presentation'
                  : 'Presented to a group'
                : 'Solo run'}</small
            >
          </div>
          <div class="result">
            <b><Icon name={result.icon} size={15} />{result.text}</b>
            {#if result.sub}<small>{result.sub}</small>{/if}
          </div>
          <div class="numbers">
            {#if entry.outcome?.reached && entry.outcome.score !== null}<b>{entry.outcome.score}</b
              >{/if}
            <small>{minutesText(entry.durationSeconds)}</small>
          </div>
          <div class="actions">
            <a href={entry.href} data-run-history-review><Icon name="review" size={16} />Review</a>
            <a href={`${entry.href}&export=1`} data-run-history-export
              ><Icon name="export" size={16} />Export</a
            >
            {#if ondelete}<button
                type="button"
                class="delete"
                aria-label={`Delete the ${entry.kind} run from ${when(entry)}`}
                onclick={() => ondelete?.(entry)}
                data-run-history-delete><Icon name="trash" size={16} /></button
              >{/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
  {#if compact && allHref && entries.length}
    <a class="see-all" href={allHref} data-run-history-all
      ><Icon name="history" size={16} />See all {entries.length}
      {entries.length === 1 ? 'run' : 'runs'}</a
    >
  {/if}
</div>

<style>
  .history {
    color: var(--ink, rgb(var(--fg)));
    --line: var(--border, rgb(var(--border-strong)));
    --soft: var(--muted, rgb(var(--fg-muted)));
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--line);
  }
  li {
    border-bottom: 1px solid var(--line);
    display: grid;
    grid-template-columns: auto minmax(0, 1.2fr) minmax(0, 1.3fr) auto auto;
    align-items: center;
    gap: 0.4rem 1rem;
    padding: 0.7rem 0;
  }
  .compact li {
    display: block;
    padding: 0;
  }
  .row-link {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 48px;
    color: inherit;
    text-decoration: none;
    padding: 0.35rem 0.1rem;
  }
  .row-link:hover .what b {
    text-decoration: underline;
  }
  .what {
    flex: 1;
    min-width: 0;
    color: var(--soft);
  }
  .what b {
    color: var(--ink, rgb(var(--fg)));
    font-weight: 700;
  }
  .score {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: 0.8rem;
    font-weight: 650;
    padding: 0.15rem 0.55rem;
    border-radius: 999px;
    white-space: nowrap;
    background: color-mix(in srgb, currentColor 10%, transparent);
  }
  .score.success {
    color: color-mix(in srgb, #2f855a 85%, var(--ink, #000));
  }
  .score.failure {
    color: color-mix(in srgb, #c53030 85%, var(--ink, #000));
  }
  .avatar {
    display: grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 50%;
    border: 1px solid var(--line);
  }
  .when,
  .result,
  .numbers {
    display: grid;
    min-width: 0;
    gap: 0.1rem;
  }
  .result b {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }
  small {
    color: var(--soft);
    font-size: 0.82rem;
  }
  .numbers {
    text-align: right;
  }
  .numbers b {
    font-size: 1.15rem;
  }
  .actions {
    display: flex;
    gap: 0.45rem;
  }
  .actions a,
  .actions button,
  .filters button,
  .see-all {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 44px;
    min-width: 44px;
    justify-content: center;
    padding: 0 0.8rem;
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    background: var(--surface, rgb(var(--surface)));
    color: inherit;
    font: inherit;
    font-weight: 650;
    font-size: 0.9rem;
    text-decoration: none;
    cursor: pointer;
  }
  .actions .delete {
    padding: 0;
  }
  .tools {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-bottom: 0.75rem;
  }
  .filters {
    display: inline-flex;
    gap: 0.2rem;
    padding: 0.2rem;
    border: 1px solid var(--line);
    border-radius: 0.65rem;
  }
  .filters button {
    border: 0;
    background: none;
  }
  .filters button[aria-pressed='true'] {
    background: var(--ink, rgb(var(--fg)));
    color: var(--surface, rgb(var(--surface)));
  }
  .hint,
  .empty {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--soft);
    font-size: 0.85rem;
    margin: 0;
  }
  .empty {
    padding: 0.8rem 0;
  }
  .see-all {
    margin-top: 0.75rem;
  }
  a:focus-visible,
  button:focus-visible {
    outline: 2px solid var(--focus, rgb(var(--accent-strong)));
    outline-offset: 2px;
  }
  @media (max-width: 44rem) {
    li {
      grid-template-columns: auto minmax(0, 1fr) auto;
    }
    .result {
      grid-column: 2 / 4;
    }
    .numbers {
      grid-row: 1;
      grid-column: 3;
    }
    .actions {
      grid-column: 1 / 4;
    }
    .actions a {
      flex: 1;
    }
  }
</style>
