<script lang="ts">
  // Landing variant A — "Notebook" (dd-2026-07-12 mobile beginning-page design
  // review, settings.mobileLandingVariant === 'a', OWNER-PICKED default —
  // "probably still the best"). The scenario title reads as a big editable
  // heading with a small pencil glyph as a visible affordance (not a mystery
  // plain-text input) — tap it, type, done. Scenes are clean rows: title +
  // first-line preview + path count, each with variant C's inline "+" grafted
  // on (a real, wired create — addOutput+connectOutput — not decorative).
  // Real store wiring only — `updateMeta` for rename, the live
  // `currentScenario` for the list.
  import { currentScenario, updateMeta } from '@/stores/scenarioStore';
  import { buildAuthoredRows } from '@/lib/mobile/sceneRows';

  let {
    onSelectScene,
    onCreateScene,
  }: {
    onSelectScene: (nodeId: string) => void;
    onCreateScene: (fromNodeId?: string) => void;
  } = $props();

  const rows = $derived(buildAuthoredRows($currentScenario));
</script>

<div class="flex h-full flex-col">
  <div class="border-b border-border px-4 pb-4 pt-5">
    <div class="relative">
      <input
        value={$currentScenario?.meta.title ?? ''}
        oninput={(e) => updateMeta({ title: (e.target as HTMLInputElement).value })}
        aria-label="Scenario title"
        placeholder="Untitled scenario"
        class="min-h-[44px] w-full border-b border-dashed border-border-strong bg-transparent pr-7 text-2xl font-semibold text-fg outline-none placeholder:text-fg-faint focus:border-accent focus:ring-0"
      />
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
        class="pointer-events-none absolute bottom-3 right-0 h-4 w-4 text-fg-faint"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
        />
      </svg>
    </div>
    <p class="mt-1 text-sm text-fg-muted">
      {rows.length}
      {rows.length === 1 ? 'scene' : 'scenes'}
    </p>
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-3">
    <button
      type="button"
      onclick={() => onCreateScene()}
      class="mb-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong text-sm font-medium text-accent hover:bg-surface-2 active:bg-surface-2"
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="h-5 w-5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
      </svg>
      New scene
    </button>

    <div class="flex flex-col gap-2">
      {#each rows as row (row.id)}
        <div class="flex items-stretch gap-1.5">
          <button
            type="button"
            onclick={() => onSelectScene(row.id)}
            aria-label={`Open ${row.title}`}
            class="flex min-h-[64px] flex-1 flex-col items-start gap-0.5 rounded-xl border border-border bg-surface px-4 py-3 text-left hover:bg-surface-2 active:bg-surface-2"
          >
            <span class="flex w-full items-center gap-2">
              <span class="truncate text-base font-medium text-fg">{row.title}</span>
              {#if row.isStart}
                <span
                  class="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent"
                  >Start</span
                >
              {/if}
            </span>
            {#if row.preview}
              <span class="w-full truncate text-sm text-fg-muted">{row.preview}</span>
            {/if}
            <span class="text-xs text-fg-faint">
              {row.terminal
                ? 'Ending'
                : `${row.pathCount} ${row.pathCount === 1 ? 'path' : 'paths'}`}
            </span>
          </button>
          <button
            type="button"
            aria-label={`Add a scene after ${row.title}`}
            title="Add a connected scene"
            onclick={() => onCreateScene(row.id)}
            class="flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-full text-fg-faint hover:bg-surface-2 hover:text-accent active:bg-surface-2"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
            </svg>
          </button>
        </div>
      {/each}
    </div>
  </div>
</div>
