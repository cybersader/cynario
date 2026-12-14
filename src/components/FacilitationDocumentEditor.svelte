<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { Compartment, EditorState, Transaction, type Text } from '@codemirror/state';
  import { EditorView, keymap, placeholder } from '@codemirror/view';
  import { history, historyKeymap, defaultKeymap } from '@codemirror/commands';
  import { markdown } from '@codemirror/lang-markdown';
  import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
  import { openSearchPanel, search, searchKeymap } from '@codemirror/search';
  import { tags } from '@lezer/highlight';
  import { confirmAction } from '@/stores/confirmStore';
  import {
    currentScenario,
    removeFacilitationDocument,
    updateFacilitationDocument,
  } from '@/stores/scenarioStore';
  import { registerSupportDocumentFlush } from '@/lib/supportDocumentFlush';
  import {
    changedDocumentCounts,
    documentHeadings,
    supportDocumentText,
    type DocumentHeading,
  } from '@/lib/supportDocumentText';
  import {
    documentPosition,
    documentReadView,
    scrollToDocumentPosition,
    supportDocumentCounts,
    type SupportDocumentPosition,
  } from '@/lib/supportDocumentEditor';
  import {
    FACILITATION_SUPPORT_DOCUMENT_AGGREGATE_MAX_LENGTH as LIMIT,
    FACILITATION_SUPPORT_DOCUMENT_TITLE_MAX_LENGTH as TITLE_LIMIT,
    unicodeCodePointLength,
    type FacilitationSupportDocument,
  } from '@/types/scenario';
  import SettingsIcon from './SettingsIcon.svelte';

  let {
    document: doc,
    otherContentLength,
    position: initialPosition,
    scenarioId,
    pinned = false,
    collapsed = false,
    startEditing = false,
    saveStatus = 'saved',
    onclose,
    onpin,
    ontoggle,
  }: {
    document: FacilitationSupportDocument;
    otherContentLength: number;
    position?: SupportDocumentPosition;
    scenarioId: string;
    pinned?: boolean;
    collapsed?: boolean;
    startEditing?: boolean;
    saveStatus?: 'saved' | 'saving' | 'error';
    onclose: (position: SupportDocumentPosition | undefined, deleted?: boolean) => void;
    onpin?: (position: SupportDocumentPosition | undefined) => void;
    ontoggle?: () => void;
  } = $props();

  const id = untrack(() => doc.id);
  const owner = untrack(() => scenarioId);
  let title = $state(untrack(() => doc.title));
  let committedTitle = untrack(() => doc.title);
  let committedContent = untrack(() => doc.content);
  let committedText: Text;
  let edit = $state(untrack(() => startEditing));
  let saving = $state(false);
  let titleError = $state('');
  let contentError = $state('');
  let outline = $state.raw<DocumentHeading[]>([]);
  let outlinePage = $state(80);
  let showOutline = $state(false);
  let activeHeading = $state<DocumentHeading>();
  let counts = $state({ characters: 0, words: 0 });
  let host: HTMLDivElement;
  let view = $state.raw<EditorView>();
  let titleField = $state.raw<HTMLInputElement>();
  let header: HTMLElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let syncing = false;
  let removed = false;
  let parkedPosition = untrack(() => initialPosition);
  const budget = $derived(Math.max(0, LIMIT - otherContentLength));
  const editing = new Compartment();
  const scrollLabel = 'Support document content';
  const reading = [
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    EditorView.contentAttributes.of({ tabindex: '0', 'aria-readonly': 'true' }),
    documentReadView,
  ];

  function indexText(text: Text) {
    outline = documentHeadings(text);
    syncActiveHeading();
  }

  function syncActiveHeading() {
    if (!view) return;
    const at = documentPosition(view).at;
    let lo = 0;
    let hi = outline.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (outline[mid].from <= at) lo = mid + 1;
      else hi = mid;
    }
    activeHeading = outline[Math.max(0, lo - 1)];
  }

  function scheduleCommit() {
    saving = true;
    clearTimeout(timer);
    timer = setTimeout(() => flush(), 350);
  }

  export function flush(): boolean {
    clearTimeout(timer);
    timer = undefined;
    if (!view || removed || get(currentScenario)?.id !== owner) return true;
    const text = view.state.doc;
    const dirty = text !== committedText;
    if (!title.trim()) {
      title = committedTitle;
      titleError = 'A support document needs a title.';
    }
    const content = dirty ? text.toString() : committedContent;
    if (content === committedContent && title === committedTitle) {
      committedText = text;
      saving = false;
      return true;
    }
    const patch = {
      ...(content !== committedContent ? { content } : {}),
      ...(title !== committedTitle ? { title } : {}),
    };
    if (!updateFacilitationDocument(id, patch)) {
      saving = false;
      contentError =
        counts.characters > budget
          ? `Could not save. This document has ${budget.toLocaleString()} characters available. Your draft is unchanged.`
          : 'Could not save this edit. Your draft is unchanged.';
      return false;
    }
    committedContent = content;
    committedTitle = title;
    committedText = text;
    saving = false;
    contentError = '';
    if (dirty) indexText(text);
    return true;
  }

  export function capturePosition(): SupportDocumentPosition | undefined {
    return view && !collapsed ? documentPosition(view) : parkedPosition;
  }

  export function focusWorkbench() {
    header?.focus({ preventScroll: true });
  }

  function find() {
    if (view) openSearchPanel(view);
  }

  function changeMode(next: boolean) {
    if (edit === next) return;
    const position = capturePosition();
    edit = next;
    view?.dispatch({ effects: editing.reconfigure(next ? [] : reading) });
    if (view && position) scrollToDocumentPosition(view, position);
    if (!next) flush();
  }

  function jumpTo(heading: DocumentHeading) {
    if (!view) return;
    if (showOutline) showOutline = false;
    const at = Math.min(heading.from, view.state.doc.length);
    view.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 0 }),
    });
    view.focus();
  }

  export async function toggleCollapsed() {
    if (!collapsed) parkedPosition = capturePosition();
    ontoggle?.();
    await tick();
    if (view && !collapsed) {
      view.requestMeasure();
      if (parkedPosition) scrollToDocumentPosition(view, parkedPosition);
    }
  }

  function finish() {
    if (flush()) onclose(capturePosition());
  }

  async function remove() {
    const confirmed = await confirmAction({
      title: `Delete “${doc.title}”?`,
      message:
        'This removes the document from the scenario. You can undo the deletion while this editing session remains open.',
      confirmLabel: 'Delete document',
      danger: true,
    });
    if (!confirmed || get(currentScenario)?.id !== owner || !flush()) return;
    if (removeFacilitationDocument(id)) {
      removed = true;
      onclose(undefined, true);
    } else contentError = 'The support document could not be removed.';
  }

  onMount(() => {
    committedText = supportDocumentText(committedContent);
    const editor = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: committedText,
        extensions: [
          EditorState.lineSeparator.of('\n'),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': scrollLabel, spellcheck: 'false' }),
          EditorView.editorAttributes.of({ 'data-support-document-content': id }),
          placeholder('Add Markdown for this scenario.'),
          history({ minDepth: 30 }),
          markdown(),
          syntaxHighlighting(
            HighlightStyle.define([
              { tag: tags.heading, color: 'rgb(var(--accent-strong))', fontWeight: '600' },
              { tag: tags.link, textDecoration: 'underline' },
              { tag: tags.emphasis, fontStyle: 'italic' },
              { tag: tags.strong, fontWeight: '700' },
            ])
          ),
          search({ top: true }),
          keymap.of([
            ...searchKeymap,
            { key: '/', run: () => !edit && !!view && openSearchPanel(view) },
            ...historyKeymap,
            ...defaultKeymap,
          ]),
          supportDocumentCounts,
          editing.of(edit ? [] : reading),
          EditorState.transactionFilter.of((tr) => {
            if (syncing || !tr.docChanged || tr.newDoc.length <= budget) return tr;
            const previous = tr.startState.field(supportDocumentCounts);
            const next = changedDocumentCounts(previous, tr.changes, tr.startState.doc, tr.newDoc);
            if (next.characters <= budget) return tr;
            const remaining = Math.max(0, budget - previous.characters);
            contentError = `Edit refused. ${remaining.toLocaleString()} ${remaining === 1 ? 'character' : 'characters'} remaining across all support documents (limit: ${LIMIT.toLocaleString()}).`;
            return [];
          }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            counts = update.state.field(supportDocumentCounts);
            if (!syncing) {
              contentError = '';
              scheduleCommit();
            }
          }),
        ],
      }),
    });
    view = editor;
    counts = editor.state.field(supportDocumentCounts);
    indexText(committedText);
    if (initialPosition && !collapsed) scrollToDocumentPosition(editor, initialPosition);
    if (startEditing) titleField?.focus();
    const unsubscribe = registerSupportDocumentFlush(flush);
    editor.scrollDOM.addEventListener('scroll', syncActiveHeading, { passive: true });
    return () => {
      flush();
      unsubscribe();
      editor.destroy();
    };
  });

  $effect(() => {
    // Undo, redo and incoming operations update clean editors without
    // overwriting a pending draft or remounting the viewport.
    if (!view) return;
    if (title === committedTitle && doc.title !== committedTitle) {
      committedTitle = doc.title;
      title = doc.title;
    }
    if (view.state.doc === committedText && doc.content !== committedContent) {
      const position = capturePosition();
      syncing = true;
      try {
        committedContent = doc.content;
        committedText = supportDocumentText(doc.content);
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: committedText },
          annotations: Transaction.addToHistory.of(false),
        });
        indexText(view.state.doc);
        committedText = view.state.doc;
        if (position && !collapsed) scrollToDocumentPosition(view, position);
      } finally {
        syncing = false;
      }
    }
  });
</script>

{#snippet outlineItems()}
  <nav aria-label="Document outline" class="outline-items">
    {#if outline.length === 0}
      <p class="px-2 py-2 text-xs text-fg-faint">No headings yet.</p>
    {/if}
    {#each outline.slice(0, outlinePage) as heading (heading.from)}
      <button
        type="button"
        aria-current={activeHeading?.from === heading.from ? 'location' : undefined}
        style:--indent={`${Math.min(heading.level - 1, 4) * 0.65}rem`}
        onclick={() => jumpTo(heading)}>{heading.title}</button
      >
    {/each}
    {#if outlinePage < outline.length}
      <button type="button" onclick={() => (outlinePage += 80)}>More headings</button>
    {/if}
  </nav>
{/snippet}

<div
  class="workbench flex h-full min-h-0 min-w-0 flex-col bg-surface"
  class:pinned
  data-facilitation-document-editor={id}
>
  <header
    bind:this={header}
    tabindex="-1"
    class="flex min-h-14 shrink-0 items-center gap-2 border-b border-border px-4 focus:outline-none sm:px-5"
  >
    <div class="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-fg">
      <span class="text-accent-strong"><SettingsIcon name={pinned ? 'pin' : 'sliders'} /></span>
      <span class="shrink-0">{pinned ? 'Pinned reference' : 'Settings'}</span>
      {#if pinned && collapsed}
        <span class="truncate text-xs font-normal text-fg-muted">{doc.title}</span>
      {:else if !pinned}
        <span class="hidden items-center gap-2 text-xs font-normal text-fg-muted sm:inline-flex">
          <SettingsIcon name="right" class="h-3 w-3" /> Facilitation <SettingsIcon
            name="right"
            class="h-3 w-3"
          /> Support documents
        </span>
      {/if}
    </div>
    {#if pinned}
      <button
        type="button"
        class="quiet-icon tray-toggle"
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand pinned reference' : 'Collapse pinned reference'}
        title={collapsed ? 'Expand pinned reference' : 'Collapse pinned reference'}
        onclick={() => void toggleCollapsed()}
      >
        <span class:rotate-180={collapsed}><SettingsIcon name="down" /></span>
      </button>
    {/if}
    {#if onpin}
      <button
        type="button"
        title="Open beside scene"
        aria-label="Open beside scene"
        class="quiet-icon primary-action pin-action"
        onclick={() => {
          if (flush()) onpin?.(capturePosition());
        }}
      >
        <SettingsIcon name="pin" /><span class="hidden sm:inline">Open beside scene</span>
      </button>
    {/if}
    <button
      type="button"
      class="quiet-icon destructive-action"
      data-remove-facilitation-document
      aria-label="Delete document"
      title="Delete document"
      onclick={() => void remove()}
    >
      <SettingsIcon name="trash" />
    </button>
    <button
      type="button"
      class="quiet-icon primary-action"
      data-facilitation-document-done
      aria-label={pinned ? 'Unpin reference' : 'Return to support documents'}
      title={pinned ? 'Unpin reference' : 'Return to support documents'}
      onclick={finish}
    >
      <SettingsIcon name="check" class="h-5 w-5" />
    </button>
  </header>

  <div class="workbench-body flex min-h-0 flex-1" class:collapsed>
    {#if !pinned}
      <aside class="hidden w-52 shrink-0 flex-col border-r border-border lg:flex">
        <button
          type="button"
          class="mx-3 my-3 flex min-h-11 items-center gap-2 rounded-md px-2 text-left text-sm text-fg-muted hover:bg-surface-2 hover:text-fg"
          onclick={finish}
        >
          <SettingsIcon name="back" /> All support documents
        </button>
        <div
          class="flex items-center justify-between px-5 py-2 text-xs font-semibold text-fg-muted"
        >
          Document outline <SettingsIcon name="outline" />
        </div>
        {@render outlineItems()}
      </aside>
    {/if}
    <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-inset" class:read={!edit}>
      <div class="flex shrink-0 flex-col gap-3 px-4 pb-2 pt-4 sm:px-6 sm:pt-5">
        <div class="flex min-w-0 items-center gap-3">
          <span class="hidden shrink-0 rounded-md bg-accent/10 p-2 text-accent-strong sm:block"
            ><SettingsIcon name="map" class="h-5 w-5" /></span
          >
          <div class="min-w-0 flex-1">
            {#if edit}
              <input
                bind:this={titleField}
                class="w-full min-w-0 rounded-md bg-transparent text-lg font-semibold leading-tight text-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:text-2xl"
                aria-label="Document title"
                aria-invalid={titleError ? 'true' : undefined}
                value={title}
                oninput={(e) => {
                  const input = e.currentTarget;
                  if (unicodeCodePointLength(input.value) > TITLE_LIMIT) {
                    input.value = title;
                    titleError = `Title edit refused. Use at most ${TITLE_LIMIT} characters.`;
                  } else {
                    title = input.value;
                    titleError = '';
                    scheduleCommit();
                  }
                }}
                onblur={flush}
              />
            {:else}
              <h2 class="break-words text-lg font-semibold leading-tight text-fg sm:text-2xl">
                {doc.title}
              </h2>
            {/if}
            <p class="mt-1 text-xs text-fg-muted">Support document in Markdown</p>
          </div>
        </div>
        {#if titleError}<p class="text-xs text-failure" role="status">{titleError}</p>{/if}
        <div class="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
          <div class="flex rounded-lg bg-surface p-0.5" role="group" aria-label="Document mode">
            <button
              type="button"
              class="mode"
              aria-pressed={!edit}
              onclick={() => changeMode(false)}><SettingsIcon name="book" /> Read</button
            >
            <button type="button" class="mode" aria-pressed={edit} onclick={() => changeMode(true)}
              ><SettingsIcon name="edit" /> Edit</button
            >
          </div>
          <button
            type="button"
            class="mode rounded-lg bg-surface px-3 text-fg-muted hover:text-fg"
            onclick={find}
          >
            <SettingsIcon name="search" /> Find in document
          </button>
        </div>
        <div class={pinned ? '' : 'lg:hidden'}>
          <button
            class="flex min-h-11 max-w-full items-center gap-2 rounded-md px-1 text-left text-xs text-accent-strong"
            type="button"
            aria-label="Document outline"
            aria-expanded={showOutline}
            onclick={() => (showOutline = !showOutline)}
          >
            <SettingsIcon name="outline" class="h-4 w-4 shrink-0" />
            <span class="truncate">{activeHeading?.title ?? 'Document outline'}</span>
            <SettingsIcon name="down" class="h-3 w-3 shrink-0" />
          </button>
          {#if showOutline}<div class="max-h-48 overflow-auto rounded-lg bg-surface p-1">
              {@render outlineItems()}
            </div>{/if}
        </div>
      </div>
      <div bind:this={host} class="editor-host min-h-0 min-w-0 flex-1"></div>
    </div>
  </div>
  <footer
    class="counts flex shrink-0 flex-wrap justify-between gap-x-2 border-t border-border bg-surface px-4 py-2 text-[11px] tabular-nums text-fg-muted"
    class:collapsed
  >
    <span data-document-counts
      >{counts.words.toLocaleString()} words, {counts.characters.toLocaleString()} characters</span
    >
    <span data-document-save-status
      >{saveStatus === 'error'
        ? 'Not saved locally'
        : saving || saveStatus === 'saving'
          ? 'Saving…'
          : 'Saved locally'}</span
    >
    {#if contentError}<p class="basis-full text-xs text-failure" role="status">
        {contentError}
      </p>{/if}
  </footer>
</div>

<style>
  .quiet-icon {
    @apply inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-xs text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .quiet-icon.primary-action {
    @apply text-accent-strong;
  }
  .quiet-icon.destructive-action:hover {
    @apply text-failure;
  }
  .mode {
    @apply inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium text-fg-muted hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
  }
  .mode[aria-pressed='true'] {
    @apply bg-surface-2 text-fg;
  }
  .tray-toggle {
    display: none;
  }
  .outline-items {
    @apply min-h-0 overflow-y-auto overscroll-contain px-3 pb-3;
  }
  .outline-items button {
    @apply block min-h-9 w-full truncate rounded-md py-1.5 pr-2 text-left text-xs text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent;
    padding-left: calc(0.5rem + var(--indent, 0rem));
  }
  .outline-items button[aria-current] {
    @apply bg-surface-2 text-fg;
  }
  .editor-host :global(.cm-editor) {
    height: 100%;
    background: transparent;
    color: inherit;
  }
  .editor-host :global(.cm-scroller) {
    font-size: 0.9375rem;
    line-height: 1.75;
    overscroll-behavior: contain;
  }
  .editor-host :global(.cm-content) {
    padding: 0 0 1.5rem;
  }
  .editor-host :global(.cm-line) {
    padding: 0 1rem;
  }
  .editor-host :global(.cm-editor.cm-focused) {
    outline: none;
  }
  .editor-host :global(.cm-content:focus-visible) {
    outline: 2px solid rgb(var(--accent) / 0.5);
    outline-offset: -2px;
  }
  .read .editor-host :global(.cm-scroller) {
    font-family: inherit;
  }
  .editor-host :global(.support-markdown-block) {
    padding-inline: 1rem;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  .editor-host :global(.support-markdown-block :is(h1, h2, h3, h4, h5, h6)) {
    font-size: 1.15em;
    font-weight: 700;
    line-height: 1.45;
  }
  .editor-host :global(.support-markdown-block h1) {
    font-size: 1.4em;
  }
  .editor-host :global(.support-markdown-block h2) {
    font-size: 1.25em;
  }
  .editor-host :global(.support-markdown-block :is(ul, ol)) {
    padding-inline-start: 1.5em;
  }
  .editor-host :global(.support-markdown-block ul) {
    list-style-type: disc;
  }
  .editor-host :global(.support-markdown-block ul ul) {
    list-style-type: circle;
  }
  .editor-host :global(.support-markdown-block ol) {
    list-style-type: decimal;
  }
  .editor-host :global(.support-markdown-block li::marker) {
    color: rgb(var(--fg-muted));
  }
  .editor-host :global(.support-markdown-block a[href]) {
    @apply text-accent-strong underline underline-offset-2;
  }
  .editor-host :global(.support-markdown-block :is(pre, code)) {
    @apply rounded bg-surface-2;
  }
  .editor-host :global(.support-markdown-block pre) {
    @apply overflow-auto p-3;
    white-space: pre;
  }
  .editor-host :global(.support-markdown-block blockquote) {
    @apply border-l-2 border-border pl-3 text-fg-muted;
  }
  .editor-host :global(.support-markdown-block table) {
    @apply block max-w-full overflow-auto;
  }
  .editor-host :global(.support-markdown-block :is(th, td)) {
    @apply border border-border px-2;
  }
  .editor-host :global(.support-markdown-block[data-support-find-match]) {
    background: rgb(var(--warning) / 0.16);
  }
  .editor-host :global(.cm-panels) {
    border-color: rgb(var(--border));
    background: rgb(var(--surface));
    color: inherit;
  }
  .editor-host :global(.cm-panel.cm-search) {
    padding: 0.5rem 2rem 0.5rem 1rem;
  }
  .editor-host :global(.cm-search .cm-textfield),
  .editor-host :global(.cm-search .cm-button) {
    background: rgb(var(--inset));
    color: inherit;
    border-color: rgb(var(--border));
  }
  .editor-host :global(.cm-searchMatch) {
    background: rgb(var(--warning) / 0.28);
  }
  .editor-host :global(.cm-searchMatch.cm-searchMatch-selected) {
    background: rgb(var(--accent) / 0.35);
  }
  @media (min-width: 640px) {
    .pin-action {
      width: auto;
      gap: 0.5rem;
      padding-inline: 0.75rem;
    }
    .editor-host :global(:is(.cm-line, .support-markdown-block)) {
      padding-inline: 1.5rem;
    }
  }
  @media (max-width: 767px), (pointer: coarse) {
    .tray-toggle {
      display: inline-flex;
    }
    .workbench-body.collapsed,
    .counts.collapsed {
      display: none;
    }
    .outline-items button {
      min-height: 44px;
    }
  }
</style>
