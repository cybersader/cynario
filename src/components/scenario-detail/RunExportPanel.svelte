<script lang="ts">
  import SceneAppendixOptions, { type SceneAppendixMode } from './SceneAppendixOptions.svelte';

  import Icon from './RunReviewIcon.svelte';
  import type { RunExportChoice } from '@/lib/runExport/runExport';

  /**
   * The one Export area for a run: a sidebar on wide screens and the body of a sheet on phones.
   * Report, Run data and Spreadsheet follow the audience setting; the Evidence bundle is always the
   * full raw record and asks for confirmation before it is saved.
   */
  let {
    audienceLabel,
    appendixMode,
    onappendix,
    mapEnabled = false,
    onmap,
    onexport,
    disabled = false,
    busy = null,
    blockedReason = null,
    showBundle = true,
    typedAnswersWarning = false,
    headingId = 'run-export-heading',
    status = '',
  }: {
    audienceLabel: string;
    appendixMode?: SceneAppendixMode;
    mapEnabled?: boolean;
    onmap?: (value: boolean) => void;
    onappendix?: (value: SceneAppendixMode) => void;
    onexport: (choice: RunExportChoice) => void;
    disabled?: boolean;
    busy?: RunExportChoice | null;
    blockedReason?: string | null;
    showBundle?: boolean;
    typedAnswersWarning?: boolean;
    headingId?: string;
    status?: string;
  } = $props();

  const items: readonly {
    id: RunExportChoice;
    icon: 'report' | 'braces' | 'table' | 'shield';
    title: string;
    badge: string;
    text: string;
  }[] = [
    {
      id: 'report',
      icon: 'report',
      title: 'Readable report',
      badge: 'PDF',
      text: 'A formatted report to print or save as PDF.',
    },
    {
      id: 'json',
      icon: 'braces',
      title: 'Run data',
      badge: 'JSON',
      text: 'Every step, answer and variable in one documented file.',
    },
    {
      id: 'csv',
      icon: 'table',
      title: 'Spreadsheet',
      badge: 'CSV',
      text: 'One row per step, slide and answer, for Excel or Sheets.',
    },
    {
      id: 'bundle',
      icon: 'shield',
      title: 'Evidence bundle',
      badge: 'RAW',
      text: 'The raw saved records with checksums, for integrity checks. Always includes notes and answers, so it asks first.',
    },
  ];
</script>

<div class="export" data-run-export>
  <h2 id={headingId}><Icon name="export" size={19} /> Export</h2>
  <p class="uses">Uses the audience setting: <b>{audienceLabel}</b></p>
  {#if (appendixMode || onmap) && onappendix}<SceneAppendixOptions
      mode={appendixMode}
      {mapEnabled}
      {onmap}
      onchange={onappendix}
      disabled={disabled || !!busy}
    />{/if}
  <button
    class="pdf-action"
    type="button"
    data-run-preview
    disabled={disabled || !!busy}
    onclick={() => onexport('preview')}><Icon name="review" size={17} /> Preview PDF layouts</button
  >
  <ul>
    {#each items.filter((item) => showBundle || item.id !== 'bundle') as item (item.id)}
      <li>
        <button
          type="button"
          class="item"
          disabled={disabled || !!busy}
          aria-busy={busy === item.id}
          onclick={() => onexport(item.id)}
          data-run-export-choice={item.id}
        >
          <span class="icon"><Icon name={item.icon} size={20} /></span>
          <span class="text">
            <span class="title">{item.title} <span class="badge">{item.badge}</span></span>
            <span class="desc">{item.text}</span>
          </span>
          <span class="go"
            ><Icon name={item.id === 'report' ? 'print' : 'download'} size={18} /></span
          >
        </button>
      </li>
    {/each}
  </ul>
  {#if blockedReason}<p class="note warn" role="status">{blockedReason}</p>{/if}
  <p class="note done" role="status" aria-live="polite" data-run-export-status>{status}</p>
  {#if typedAnswersWarning}<p class="note">
      <Icon name="warning" size={15} /> Run data and the spreadsheet include what was typed. Share them
      only with people who should read those answers.
    </p>{/if}
  <p class="note">
    <Icon name="info" size={15} /> Files are made on this device. Nothing is uploaded.
  </p>
</div>

<style>
  .pdf-action {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
    padding: 0.5rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
    font-weight: 600;
    text-align: start;
  }
  .export {
    display: grid;
    gap: 0.35rem;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    font-size: 1.15rem;
    font-weight: 700;
  }
  .uses {
    margin: 0 0 0.4rem;
    font-size: 0.88rem;
    color: var(--muted);
  }
  .uses b {
    color: var(--ink);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--border);
  }
  li {
    border-bottom: 1px solid var(--border);
  }
  .item {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    width: 100%;
    min-height: 64px;
    padding: 0.7rem 0.2rem;
    background: none;
    border: 0;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .item:hover .title {
    text-decoration: underline;
  }
  .item:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
  .item:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
    border-radius: 0.4rem;
  }
  .icon {
    flex: 0 0 auto;
    display: grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 0.6rem;
    border: 1px solid var(--border);
    background: var(--button);
    color: var(--focus);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 0.1rem;
  }
  .title {
    font-weight: 700;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }
  .badge {
    font:
      600 0.68rem ui-monospace,
      monospace;
    padding: 0.05rem 0.4rem;
    border: 1px solid var(--border);
    border-radius: 0.35rem;
    color: var(--muted);
  }
  .desc {
    font-size: 0.86rem;
    color: var(--muted);
    line-height: 1.35;
  }
  .go {
    color: var(--muted);
  }
  .note {
    display: flex;
    gap: 0.45rem;
    align-items: flex-start;
    margin: 0.35rem 0 0;
    font-size: 0.82rem;
    color: var(--muted);
  }
  .warn,
  .done {
    color: var(--ink);
    font-weight: 600;
  }
  .done:empty {
    display: none;
  }
</style>
