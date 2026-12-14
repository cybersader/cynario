<script lang="ts">
  // Paste-adoption PANEL (dd-2026-07-09 §4) — the ONE explicit adoption gesture.
  // Grouped findings (Choices, Inputs, Variables, Unknown tags, Malformed
  // tags) from the pure
  // reconciler; per-item accept + Accept all. Adoption creates the trusted-side
  // homes through the store's `adoptFindings` (ONE undoable op); markup is never
  // rewritten. Unknown-tag rows are INFORMATIONAL (no accept — constructs are a
  // trusted registry, out of scope). Malformed-tag rows (Markdoc only) are also
  // informational: they name a tag Markdoc would print literally, which makes
  // the participant see the withheld notice, and jump to it. Nothing executes here — the report is a pure
  // scan; this component only turns a click into a create.
  import { adoptFindings } from '@/stores/scenarioStore';
  import { adoptableCount, type SceneReconcileReport } from '@/lib/markup/reconcile';
  import type { MarkdocTagIssueReason } from '@/lib/markup/markdoc';

  let {
    nodeId,
    report,
    onclose,
    onjump,
  }: {
    nodeId: string;
    report: SceneReconcileReport;
    onclose?: () => void;
    /** Highlight a source range in the editor (malformed-tag rows). */
    onjump?: (_from: number, _to: number) => void;
  } = $props();

  const MALFORMED_REASON: Record<MarkdocTagIssueReason, string> = {
    'unreadable-condition': 'condition Markdoc cannot read',
    'hidden-character': 'contains a hidden character',
    'malformed-tag': 'malformed tag',
    'orphan-closer': 'closer with no matching opener',
    'parse-error': 'Markdoc could not parse this tag',
    'text-surface-condition': 'Slides cannot evaluate conditions',
  };

  const total = $derived(adoptableCount(report));

  function acceptAll() {
    adoptFindings(
      nodeId,
      {
        choices: report.danglingChoices,
        inputs: report.danglingInputs,
        vars: report.undeclaredVars,
      },
      `Adopt ${total} reference${total === 1 ? '' : 's'}`
    );
  }
  function acceptChoice(id: string) {
    const c = report.danglingChoices.find((x) => x.id === id);
    if (c) adoptFindings(nodeId, { choices: [c] }, 'Create choice');
  }
  function acceptInput(id: string) {
    const i = report.danglingInputs.find((x) => x.id === id);
    if (i) adoptFindings(nodeId, { inputs: [i] }, 'Create input');
  }
  function acceptVar(name: string) {
    const v = report.undeclaredVars.find((x) => x.name === name);
    if (v) adoptFindings(nodeId, { vars: [v] }, 'Declare variable');
  }
</script>

<div
  class="rounded-xl border border-border bg-surface-2/50 p-3 sm:p-4"
  role="region"
  aria-label="Adopt references"
>
  <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
    <span class="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-fg-faint">
      Wire references
    </span>
    <p class="min-w-0 flex-1 text-[12.5px] leading-snug text-fg-muted">
      This markup references entities that don't exist yet. Adopt them to create their homes: your
      markup is never changed.
    </p>
    <div class="flex items-center gap-1.5">
      {#if total > 0}
        <button
          type="button"
          onclick={acceptAll}
          class="rounded-md bg-accent px-2.5 py-1 text-[12px] font-semibold text-accent-fg transition hover:brightness-110"
        >
          Accept all ({total})
        </button>
      {/if}
      {#if onclose}
        <button
          type="button"
          onclick={onclose}
          class="rounded-md p-1 text-fg-faint transition hover:text-fg"
          title="Close"
          aria-label="Close"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      {/if}
    </div>
  </div>

  <div class="flex flex-col gap-3">
    {#if report.danglingChoices.length}
      <section class="flex flex-col gap-1.5">
        <span class="text-[11px] font-semibold text-fg-muted">
          Choices (report.danglingChoices.length)
        </span>
        {#each report.danglingChoices as c (c.id)}
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-inset px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-fg"
              >{c.label || '(choice)'}</span
            >
            <span class="min-w-0 break-all font-mono text-[11px] text-fg-faint">choice:{c.id}</span>
            {#if c.count > 1}
              <span class="text-[11px] text-fg-faint" title="Placed {c.count} times in the markup"
                >placed {c.count}×</span
              >
            {/if}
            <span class="text-[11px] text-fg-faint">→ create choice</span>
            <button
              type="button"
              onclick={() => acceptChoice(c.id)}
              class="rounded-md px-2 py-0.5 text-[12px] font-medium text-accent transition hover:bg-accent/10"
            >
              Add
            </button>
          </div>
        {/each}
      </section>
    {/if}

    {#if report.danglingInputs.length}
      <section class="flex flex-col gap-1.5">
        <span class="text-[11px] font-semibold text-fg-muted">
          Inputs (report.danglingInputs.length)
        </span>
        {#each report.danglingInputs as i (i.id)}
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-inset px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate text-[13px] font-medium text-fg"
              >{i.label || '(input)'}</span
            >
            <span class="min-w-0 break-all font-mono text-[11px] text-fg-faint">input:{i.id}</span>
            {#if i.count > 1}
              <span class="text-[11px] text-fg-faint" title="Placed {i.count} times in the markup"
                >placed {i.count}×</span
              >
            {/if}
            <span class="text-[11px] text-fg-faint">→ create input + capture</span>
            <button
              type="button"
              onclick={() => acceptInput(i.id)}
              class="rounded-md px-2 py-0.5 text-[12px] font-medium text-accent transition hover:bg-accent/10"
            >
              Add
            </button>
          </div>
        {/each}
      </section>
    {/if}

    {#if report.undeclaredVars.length}
      <section class="flex flex-col gap-1.5">
        <span class="text-[11px] font-semibold text-fg-muted">
          Variables (report.undeclaredVars.length)
        </span>
        {#each report.undeclaredVars as v (v.name)}
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-inset px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-fg"
              >{v.name}</span
            >
            <span class="text-[11px] text-fg-faint">→ declare as {v.type}</span>
            <button
              type="button"
              onclick={() => acceptVar(v.name)}
              class="rounded-md px-2 py-0.5 text-[12px] font-medium text-accent transition hover:bg-accent/10"
            >
              Declare
            </button>
          </div>
        {/each}
      </section>
    {/if}

    {#if report.unknownConstructs.length}
      <section class="flex flex-col gap-1.5">
        <span class="text-[11px] font-semibold text-fg-muted">
          Unknown tags (report.unknownConstructs.length)
        </span>
        {#each report.unknownConstructs as u (u.tag)}
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-inset px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate font-mono text-[13px] text-fg-muted"
              >{'{%'} {u.tag} {'%}'}</span
            >
            <span class="text-[11px] italic text-fg-faint"
              >isn't a known construct: renders as nothing</span
            >
          </div>
        {/each}
      </section>
    {/if}

    {#if report.malformedTags.length}
      <section class="flex flex-col gap-1.5">
        <span class="text-[11px] font-semibold text-fg-muted">
          Malformed tags (report.malformedTags.length)
        </span>
        <p class="text-[11.5px] leading-snug text-fg-faint">
          Participants see “content could not be rendered safely” instead of this Scene until these
          are fixed.
        </p>
        {#each report.malformedTags as t (`${t.from}:${t.to}:${t.reason}`)}
          <div
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-inset px-2.5 py-1.5"
          >
            <span class="min-w-0 flex-1 truncate font-mono text-[13px] text-fg-muted"
              >{t.token}</span
            >
            <span class="text-[11px] italic text-fg-faint"
              >line {t.line}, {MALFORMED_REASON[t.reason]}</span
            >
            {#if onjump}
              <button
                type="button"
                onclick={() => onjump(t.from, t.to)}
                class="rounded-md px-2 py-0.5 text-[12px] font-medium text-accent transition hover:bg-accent/10"
              >
                Show
              </button>
            {/if}
          </div>
        {/each}
      </section>
    {/if}
  </div>
</div>
