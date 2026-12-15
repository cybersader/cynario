<script lang="ts">
  import { get } from 'svelte/store';
  import { onMount } from 'svelte';
  import { currentScenario, updateNodeData, updateNodeProse } from '@/stores/scenarioStore';
  import type { ContentType } from '@/types/scenario';
  import CodeMirrorEditor from './CodeMirrorEditor.svelte';
  import Markdown from './Markdown.svelte';
  import SlidesView from './SlidesView.svelte';
  import { parseDeck } from '@/lib/slides/parseDeck';

  interface Props {
    nodeId: string;
    onclose: () => void;
  }

  let { nodeId, onclose }: Props = $props();

  let node = $derived($currentScenario?.nodes.find((n) => n.id === nodeId));

  // Insert-tools rail: declared variables + templating snippets, dropped in at
  // the CodeMirror cursor (the click-to-insert lane — see defaults memory).
  let variables = $derived($currentScenario?.variables ?? []);
  let editor = $state<{ insert: (_text: string) => void; focus: () => void } | undefined>();
  function insertText(text: string) {
    editor?.insert(text);
  }
  // Land the caret in the editor on open so typing/Enter work right away.
  onMount(() => editor?.focus());

  // Draft buffer: CodeMirror edits land here immediately; the store commit is
  // debounced so undo history gets one operation per pause, not per keystroke.
  let draft = $state('');
  let contentType = $state<ContentType>('markdown');
  let showPreview = $state(true);
  let slidesPreview = $state('');
  const slidesDeck = $derived(parseDeck(slidesPreview));

  $effect(() => {
    void nodeId;
    const n = get(currentScenario)?.nodes.find((nd) => nd.id === nodeId);
    draft = n?.data.content ?? '';
    contentType = n?.data.contentType ?? 'markdown';
    slidesPreview = draft;
  });

  let commitTimer: ReturnType<typeof setTimeout> | undefined;

  function handleChange(value: string) {
    draft = value;
    clearTimeout(commitTimer);
    commitTimer = setTimeout(commit, 600);
  }

  function commit() {
    clearTimeout(commitTimer);
    commitTimer = undefined;
    if (node && draft !== node.data.content) {
      updateNodeProse(nodeId, draft);
    }
  }

  function handleContentTypeChange(e: Event) {
    const value = (e.target as HTMLSelectElement).value as ContentType;
    contentType = value;
    updateNodeData(nodeId, { contentType: value });
  }

  // Slide decks rebuild an entire iframe srcdoc per change — debounce the
  // preview input so it refreshes on pause instead of every keystroke.
  // Markdown preview is cheap and tracks the draft live.
  $effect(() => {
    const value = draft;
    if (contentType !== 'slides') return;
    const timer = setTimeout(() => (slidesPreview = value), 700);
    return () => clearTimeout(timer);
  });

  function close() {
    commit();
    onclose();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

{#if node}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6">
    <!-- Backdrop -->
    <button
      class="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
      onclick={close}
      aria-label="Close editor"
    ></button>

    <!-- Panel -->
    <div
      class="relative flex flex-col w-full h-full max-w-7xl bg-white dark:bg-gray-800 rounded-xl shadow-2xl border border-gray-200 dark:border-gray-700 overflow-hidden"
    >
      <!-- Header -->
      <div
        class="flex items-center gap-3 px-4 py-3 border-b border-gray-200 dark:border-gray-700 shrink-0"
      >
        <span class="text-sm font-semibold text-gray-900 dark:text-white truncate">
          {node.data.title || 'Untitled node'}
        </span>
        <select
          value={contentType}
          onchange={handleContentTypeChange}
          class="ml-auto text-sm px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-cynario-500"
        >
          <option value="markdown">Markdown</option>
          <option value="slides">Slide deck</option>
        </select>
        <button
          onclick={() => (showPreview = !showPreview)}
          class="p-1.5 rounded-md transition-colors {showPreview
            ? 'text-cynario-600 dark:text-cynario-400 bg-cynario-50 dark:bg-cynario-900/20'
            : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700'}"
          title={showPreview ? 'Hide preview' : 'Show preview'}
          aria-label={showPreview ? 'Hide preview' : 'Show preview'}
        >
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M9 4.5v15m6-15v15M4.5 19.5h15a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5h-15A1.5 1.5 0 003 6v12a1.5 1.5 0 001.5 1.5z"
            />
          </svg>
        </button>
        <button
          onclick={close}
          class="p-1.5 rounded-md text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          title="Close (Esc)"
        >
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>

      <!-- Body: insert rail | editor | preview -->
      <div class="flex-1 min-h-0 flex">
        <!-- Insert tools -->
        <aside
          class="w-44 shrink-0 overflow-y-auto border-r border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3 space-y-4"
        >
          <div>
            <p
              class="text-[10px] uppercase tracking-wide font-semibold text-gray-500 dark:text-gray-400 mb-1.5"
            >
              Insert variable
            </p>
            {#if variables.length}
              <div class="flex flex-wrap gap-1">
                {#each variables as v (v.id)}
                  <button
                    type="button"
                    onclick={() => insertText(`{{ ${v.id} }}`)}
                    class="px-1.5 py-0.5 text-xs font-mono rounded border border-gray-300 dark:border-gray-600 text-cynario-600 dark:text-cynario-400 hover:bg-cynario-50 dark:hover:bg-cynario-900/20 transition-colors"
                    title={`Insert {{ ${v.id} }}`}
                  >
                    {v.id}
                  </button>
                {/each}
              </div>
            {:else}
              <p class="text-xs text-gray-400 dark:text-gray-500 italic leading-relaxed">
                No variables yet: add them in the Variables panel.
              </p>
            {/if}
          </div>

          <div>
            <p
              class="text-[10px] uppercase tracking-wide font-semibold text-gray-500 dark:text-gray-400 mb-1.5"
            >
              Templating
            </p>
            <div class="space-y-1">
              <button
                type="button"
                onclick={() => insertText('{{ $| }}')}
                class="w-full text-left px-2 py-1 text-xs rounded border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-800 transition-colors"
              >
                Value <span class="font-mono text-gray-400">{'{{ }}'}</span>
              </button>
              <button
                type="button"
                onclick={() => insertText('{% if $| %}\n\n{% else %}\n\n{% endif %}')}
                class="w-full text-left px-2 py-1 text-xs rounded border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-800 transition-colors"
              >
                If / else <span class="font-mono text-gray-400">{'{% %}'}</span>
              </button>
              <button
                type="button"
                onclick={() => insertText(' | upper')}
                class="w-full text-left px-2 py-1 text-xs rounded border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-white dark:hover:bg-gray-800 transition-colors"
              >
                Filter <span class="font-mono text-gray-400">| upper</span>
              </button>
            </div>
          </div>
        </aside>

        <!-- editor / preview split -->
        <div
          class="flex-1 min-h-0 grid {showPreview ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}"
        >
          <div
            class="min-h-0 overflow-hidden {showPreview
              ? 'border-b md:border-b-0 md:border-r border-gray-200 dark:border-gray-700'
              : ''}"
          >
            <CodeMirrorEditor
              bind:this={editor}
              value={draft}
              onchange={handleChange}
              placeholder={contentType === 'slides'
                ? 'Write slide markdown: separate slides with --- on its own line…'
                : 'Describe this scenario step…'}
            />
          </div>
          {#if showPreview}
            <div class="min-h-0 overflow-y-auto p-4 bg-gray-50 dark:bg-gray-900/40">
              {#if contentType === 'slides'}
                {#if slidesPreview}
                  <SlidesView deck={slidesDeck} />
                  <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
                    Preview refreshes when you pause typing. <code>---</code> = new slide,
                    <code>--</code> = vertical slide.
                  </p>
                {:else}
                  <p class="text-sm text-gray-400 dark:text-gray-500 italic">
                    Deck preview appears here.
                  </p>
                {/if}
              {:else if draft}
                <Markdown content={draft} class="text-gray-700 dark:text-gray-300" />
              {:else}
                <p class="text-sm text-gray-400 dark:text-gray-500 italic">No content yet.</p>
              {/if}
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}
