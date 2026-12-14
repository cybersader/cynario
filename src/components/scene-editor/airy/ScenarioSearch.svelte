<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { get } from 'svelte/store';
  import { currentScenario, replaceScenarioSource } from '@/stores/scenarioStore';
  import { settings } from '@/stores/settingsStore';
  import { engineForScenario } from '@/lib/markup/parser';
  import { flushPendingProse } from '@/lib/editorFlush';
  import { createSearchProjection } from '@/lib/builderSearchProjection';
  import type {
    ReplacementPlan,
    ReplaceRequest,
    SearchDocument,
    SearchHit,
    SearchOptions,
    SearchRequest,
    SearchResponse,
    SearchResults,
  } from '@/lib/builderSearch';
  import type { ScenarioNode } from '@/types/scenario';

  let {
    focusRequest,
    onClose,
    onHit,
  }: {
    focusRequest: number;
    onClose: () => void;
    onHit: (_hit: SearchHit) => void;
  } = $props();

  let query = $state('');
  let replacement = $state('');
  let regex = $state(false);
  let matchCase = $state(false);
  let showReplace = $state(false);
  let busy = $state(false);
  let message = $state('');
  let error = $state('');
  let results = $state.raw<SearchResults | null>(null);
  let preview = $state.raw<{
    plan: ReplacementPlan;
    single: boolean;
    nodes: ScenarioNode[];
    scenarioId: string;
  } | null>(null);
  let input = $state<HTMLInputElement>();
  let previewHeading = $state<HTMLElement>();
  let previewButton = $state<HTMLButtonElement>();
  let closeButton = $state<HTMLButtonElement>();
  const nodes = $derived($currentScenario?.nodes);
  const engine = $derived(engineForScenario($currentScenario, $settings.markupParser));
  const useCrdt = $derived($settings.collabTextCrdt);
  const options: SearchOptions = $derived({ query, regex, matchCase });

  const project = createSearchProjection();
  const lifetime = new AbortController();
  let worker: Worker | undefined;
  let sent: SearchDocument[] | undefined;
  let sequence = 0;
  let pending:
    | { id: number; reject: (_error: Error) => void; timer: ReturnType<typeof setTimeout> }
    | undefined;

  function stopWorker() {
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new DOMException('Search canceled.', 'AbortError'));
      pending = undefined;
    }
    worker?.terminate();
    worker = undefined;
    sent = undefined;
  }

  function send(documents: SearchDocument[], options: SearchOptions, replace?: ReplaceRequest) {
    // Superseding a blocked regex must not queue another request behind it or
    // keep extending its timeout. Ordinary completed queries keep their index.
    if (pending) stopWorker();
    const active = (worker ??= new Worker(
      new URL('../../../lib/builderSearch.worker.ts', import.meta.url),
      { type: 'module' }
    ));
    const id = ++sequence;
    return new Promise<SearchResponse>((resolve, reject) => {
      const fail = (text: string) => {
        if (pending?.id !== id) return;
        reject(new Error(text));
        stopWorker();
      };
      // Regex runs off the UI thread and can be interrupted, even during backtracking.
      pending = {
        id,
        reject,
        timer: setTimeout(
          () => fail('Search took too long. Try a simpler pattern or narrower search.'),
          2500
        ),
      };
      active.onmessage = ({ data }: MessageEvent<SearchResponse>) => {
        if (pending?.id !== data.id) return;
        clearTimeout(pending.timer);
        pending = undefined;
        resolve(data);
      };
      active.onerror = () => fail('Search could not start. Close and reopen Search to try again.');
      const request: SearchRequest = { id, options, replace };
      if (sent !== documents) {
        const previous = new Set(sent);
        const byId = new Set(documents.map(({ id }) => id));
        request.update = {
          upsert: documents.filter((doc) => !previous.has(doc)),
          remove: (sent ?? []).filter(({ id }) => !byId.has(id)).map(({ id }) => id),
        };
      }
      active.postMessage(request);
      sent = documents;
    });
  }
  onDestroy(() => {
    lifetime.abort();
    stopWorker();
  });

  $effect(() => {
    if (focusRequest && input) {
      input.focus();
      input.select();
    }
  });

  $effect(() => {
    const snapshot = nodes;
    const parser = engine;
    const request = options;
    const controller = new AbortController();
    results = null;
    preview = null;
    error = '';
    busy = !!snapshot && !!request.query;
    if (!snapshot || !request.query) return;

    const timer = setTimeout(async () => {
      try {
        const docs = await project(snapshot, parser, controller.signal);
        controller.signal.throwIfAborted();
        const response = await send(docs, request);
        if (controller.signal.aborted) return;
        if ('results' in response) results = response.results;
        else if ('error' in response) error = response.error;
      } catch (err) {
        if (!controller.signal.aborted)
          error = err instanceof Error ? err.message : 'Unable to search this Scenario.';
      } finally {
        if (!controller.signal.aborted) busy = false;
      }
    }, 160);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  async function previewReplace(hit?: SearchHit) {
    if (busy || !results || useCrdt) return;
    const scenario = get(currentScenario);
    if (!scenario) return;
    const request = options;
    const fieldValue = replacement;
    busy = true;
    message = '';
    error = '';
    try {
      const docs = await project(scenario.nodes, engine, lifetime.signal);
      lifetime.signal.throwIfAborted();
      const response = await send(docs, request, { hit, replacement: fieldValue });
      if (
        !showReplace ||
        useCrdt ||
        options !== request ||
        replacement !== fieldValue ||
        get(currentScenario)?.nodes !== scenario.nodes
      )
        return;
      if ('error' in response) error = response.error;
      else if ('plan' in response) {
        if (!response.plan.count) message = 'The replacement would not change any source text.';
        else {
          preview = {
            plan: response.plan,
            single: !!hit,
            nodes: scenario.nodes,
            scenarioId: scenario.id,
          };
          await tick();
          previewHeading?.focus();
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      error = err instanceof Error ? err.message : 'Unable to preview the replacement.';
    } finally {
      if (options === request && nodes === scenario.nodes) busy = false;
    }
  }

  function applyPreview() {
    const approved = preview;
    if (!approved) return;
    flushPendingProse();
    preview = null;
    if (
      get(currentScenario)?.nodes !== approved.nodes ||
      !replaceScenarioSource(approved.scenarioId, approved.plan.edits)
    ) {
      message = 'The source changed. Review a new preview before replacing.';
      return;
    }
    message = `${approved.plan.count} ${approved.plan.count === 1 ? 'replacement' : 'replacements'} applied.`;
    closeButton?.focus();
  }

  async function cancelPreview() {
    preview = null;
    await tick();
    previewButton?.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (preview) void cancelPreview();
    else onClose();
  }

  const fieldLabels: Record<SearchHit['field'], string> = {
    source: 'Source',
    title: 'Title',
    choice: 'Choice',
    rendered: 'Preview',
  };
  const button =
    'rounded border border-border px-2 py-1 text-[12px] font-medium text-fg hover:bg-fg/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50';
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape bubbles from the panel's own controls) -->
<section aria-label="Search scenario" class="flex min-h-0 flex-1 flex-col" onkeydown={handleKey}>
  <div class="space-y-2 border-b border-border px-3 pb-3">
    <div class="flex items-center justify-between gap-1">
      <h2 class="text-[13px] font-semibold">Search scenario</h2>
      <button
        bind:this={closeButton}
        type="button"
        aria-label="Close scenario search"
        title="Close search (Esc)"
        class="rounded p-1 text-fg-muted hover:bg-fg/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        onclick={onClose}
      >
        <svg
          class="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke-linecap="round" /></svg
        >
      </button>
    </div>
    <input
      bind:this={input}
      bind:value={query}
      oninput={() => (message = '')}
      type="search"
      maxlength="512"
      autocomplete="off"
      spellcheck="false"
      aria-label="Search scenario text"
      placeholder="Find in scenes…"
      class="w-full rounded-md border border-border bg-inset px-2 py-1.5 text-[13px] placeholder:text-fg-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    />
    <div class="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        class={button}
        class:search-toggle-on={matchCase}
        aria-pressed={matchCase}
        onclick={() => (matchCase = !matchCase)}>Match case</button
      >
      <button
        type="button"
        class={button}
        class:search-toggle-on={regex}
        aria-pressed={regex}
        title="Use a regular expression in Scene source"
        onclick={() => (regex = !regex)}>Regex</button
      >
      <button
        type="button"
        class="{button} ml-auto"
        aria-expanded={showReplace}
        aria-controls="scenario-search-replace"
        onclick={() => {
          showReplace = !showReplace;
          preview = null;
        }}>Replace</button
      >
    </div>
    {#if showReplace}
      <div id="scenario-search-replace" class="space-y-2">
        <input
          bind:value={replacement}
          oninput={() => {
            preview = null;
            message = '';
          }}
          maxlength="4096"
          autocomplete="off"
          spellcheck="false"
          aria-label="Replacement text"
          placeholder="Replace with…"
          disabled={useCrdt}
          class="w-full rounded-md border border-border bg-inset px-2 py-1.5 text-[13px] placeholder:text-fg-faint focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        />
        <p class="text-[11px] leading-snug text-fg-muted">
          {useCrdt
            ? 'Scenario replace is unavailable while experimental shared-text editing is enabled.'
            : 'Replace edits Scene source only. A blank replacement deletes the match.'}
        </p>
        {#if !useCrdt}
          <button
            bind:this={previewButton}
            type="button"
            class={button}
            disabled={busy || !!preview || !results?.sourceCount}
            onclick={() => previewReplace()}>Preview replace all</button
          >
        {/if}
      </div>
    {/if}
  </div>

  <div class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
    <div class="text-[11px] text-fg-muted" role="status">
      {#if message}<p class="pb-2 text-fg">{message}</p>{/if}
      {#if busy}<p>Searching…</p>
      {:else if error}<p class="text-failure">{error}</p>
      {:else if !query}<p>Find text in Scene titles, source, and choices.</p>
      {:else if results && !preview}
        <p>
          {results.total
            ? `${results.total} ${results.total === 1 ? 'match' : 'matches'}${results.hits.length < results.total ? ` (showing ${results.hits.length})` : ''}`
            : 'No exact matches.'}
        </p>
      {/if}
    </div>

    {#if preview}
      <div class="space-y-2">
        <h3
          class="text-[12px] font-semibold focus:outline-none"
          tabindex="-1"
          bind:this={previewHeading}
        >
          Replacement preview
        </h3>
        <p class="text-[11px] text-fg-muted">
          {preview.plan.count}
          {preview.plan.count === 1 ? 'change' : 'changes'} in {preview.plan.edits.length}
          {preview.plan.edits.length === 1 ? 'Scene' : 'Scenes'}.
        </p>
        {#each preview.plan.examples as { hit, replacement: text } (hit.sceneId + ':' + hit.from)}
          <div class="rounded-md border border-border px-2 py-1.5">
            <p class="truncate text-[12px] font-medium">{hit.title}</p>
            <p class="break-words whitespace-pre-wrap text-[11px] text-fg-muted">
              {hit.before}<del class="rounded bg-failure/10 text-failure"
                >{hit.match || '(empty match)'}</del
              > <ins class="rounded bg-accent/10 text-fg">{text || '(delete)'}</ins>{hit.after}
            </p>
          </div>
        {/each}
        {#if preview.plan.count > preview.plan.examples.length}<p class="text-[11px] text-fg-muted">
            Showing the first {preview.plan.examples.length} changes.
          </p>{/if}
        <div class="flex flex-wrap gap-1.5">
          <button
            type="button"
            class="{button} border-accent/40 bg-accent/10"
            onclick={applyPreview}
            >{preview.single ? 'Apply replacement' : 'Apply all replacements'}</button
          >
          <button type="button" class={button} onclick={cancelPreview}>Cancel</button>
        </div>
      </div>
    {:else if results}
      {#if results.close.length}<h3 class="pb-1 pt-2 text-[11px] font-semibold text-fg-muted">
          Close matches
        </h3>{/if}
      <ul
        class="space-y-1 pt-1"
        aria-label={results.close.length ? 'Close matches' : 'Search matches'}
      >
        {#each results.total ? results.hits : results.close as hit (JSON.stringify( [hit.sceneId, hit.field, hit.outputId, hit.from] ))}
          <li
            class="flex items-start gap-0.5 rounded-md border border-transparent hover:border-border hover:bg-fg/[0.025]"
          >
            <button
              type="button"
              class="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
              onclick={() => onHit(hit)}
            >
              <span class="flex items-baseline justify-between gap-1"
                ><span class="truncate text-[12px] font-medium">{hit.title}</span><span
                  class="text-[10px] text-fg-muted">{fieldLabels[hit.field]}</span
                ></span
              >
              <span class="line-clamp-2 break-words text-[11px] leading-snug text-fg-muted"
                >{hit.before}<mark class="rounded bg-accent/[0.15] text-fg"
                  >{hit.match || '(empty match)'}</mark
                >{hit.after}</span
              >
            </button>
            {#if showReplace && !useCrdt && results.total && hit.field === 'source'}
              <button
                type="button"
                aria-label={`Preview replacing this match in ${hit.title}`}
                title="Preview replacement"
                class="{button} mt-1 shrink-0 px-1"
                disabled={busy}
                onclick={() => previewReplace(hit)}
              >
                <svg
                  class="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  aria-hidden="true"
                  ><path
                    d="M4 7h14m-4-4 4 4-4 4M20 17H6m4-4-4 4 4 4"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  /></svg
                >
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .search-toggle-on {
    background: rgb(var(--accent) / 0.12);
  }
</style>
