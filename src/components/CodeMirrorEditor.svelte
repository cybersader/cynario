<script lang="ts">
  import { onMount } from 'svelte';
  import { EditorView, basicSetup } from 'codemirror';
  import {
    EditorState,
    Compartment,
    StateEffect,
    StateField,
    Transaction,
    Annotation,
    Prec,
    type Extension,
  } from '@codemirror/state';
  import {
    Decoration,
    type DecorationSet,
    keymap,
    placeholder as cmPlaceholder,
  } from '@codemirror/view';
  import { indentWithTab, isolateHistory } from '@codemirror/commands';
  import { openSearchPanel, search } from '@codemirror/search';
  import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
  import { oneDark } from '@codemirror/theme-one-dark';
  import { type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
  import { get } from 'svelte/store';
  import { currentScenario } from '@/stores/scenarioStore';
  import { appColorMode } from '@/stores/themeStore';
  import { diffRange } from '@/lib/textDiff';
  import { computeInsert } from '@/lib/editorInsert';

  interface Props {
    value: string;
    onchange: (_value: string, _isSearchReplace?: boolean) => void;
    sceneSearch?: boolean;
    placeholder?: string;
    class?: string;
    /**
     * Blend the editor into its host surface: strip the editor / gutter
     * backgrounds (incl. oneDark's) so the markup sits on the page, not in a
     * framed well. Opt-in — other consumers keep the boxed look.
     */
    transparent?: boolean;
    /**
     * Opt into the `[[` Scene-link autocomplete: typing `[[` fuzzy-finds the
     * CURRENT scenario's Scenes by title (from the scenario store) and inserts a
     * `[[Scene Title]]` reference on select. This is a pure CodeMirror editor
     * feature — it is FORMAT-AGNOSTIC and behaves identically no matter which
     * Cynario parser variant is active. Off by default so other consumers
     * (e.g. ContentEditorModal) are unaffected.
     */
    sceneLinks?: boolean;
    /**
     * Host-provided CM extensions (e.g. the logic-block chip decorator).
     * Lives in its own Compartment and is RECONFIGURED live whenever the prop
     * changes — pass `[]` to switch the whole set off. Decoration-style
     * extensions never touch the doc, so flipping this is always lossless.
     */
    extensions?: Extension;
    /**
     * Prose reading surface (the approved synthesis mockup's Collapsed view):
     * a calm sans face + relaxed leading instead of the mono code look. Used
     * while logic-block chips are on; Full-raw / Custom keep the mono floor.
     * Lives in a Compartment — flipping it live-restyles, never touches the doc.
     */
    prose?: boolean;
  }

  let {
    value,
    onchange,
    sceneSearch = false,
    placeholder = '',
    class: className = '',
    transparent = false,
    sceneLinks = false,
    extensions = [],
    prose = false,
  }: Props = $props();

  let host: HTMLDivElement;
  let view: EditorView | undefined;

  const themeCompartment = new Compartment();
  const extraCompartment = new Compartment();
  const proseCompartment = new Compartment();
  const syncFromStore = Annotation.define<boolean>();

  const editorSearch = [
    search({ top: true }),
    Prec.high(
      keymap.of([
        { key: 'Mod-f', run: openSearchPanel, scope: 'editor search-panel' },
        // macOS keeps Ctrl-h as delete-backward.
        { win: 'Ctrl-h', linux: 'Ctrl-h', run: openSearchPanel, scope: 'editor search-panel' },
        { mac: 'Alt-Cmd-f', run: openSearchPanel, scope: 'editor search-panel' },
      ])
    ),
    EditorState.transactionExtender.of((tr) =>
      tr.isUserEvent('input.replace') ? { annotations: isolateHistory.of('full') } : null
    ),
  ];

  // The mockup's `.prose` reading feel (Inter 15px, generous leading) for the
  // Collapsed chips view — the doc reads as a document, not code.
  const proseTheme = EditorView.theme({
    '&': { fontSize: '15px' },
    '.cm-scroller': {
      fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
      lineHeight: '1.9',
    },
  });

  // Match the app's input styling; CM's own light theme is the base.
  const baseTheme = EditorView.theme({
    '&': { height: '100%', fontSize: '14px' },
    '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
    '.cm-content': { padding: '12px' },
    '&.cm-focused': { outline: 'none' },
  });

  // "Blended surface" — appended LAST so it overrides oneDark's opaque panel +
  // gutter backgrounds, letting the editor inherit the page surface (no box).
  const blendTheme = EditorView.theme({
    '&': { backgroundColor: 'transparent' },
    '.cm-gutters': { backgroundColor: 'transparent', borderRight: 'none' },
    '.cm-activeLine': { backgroundColor: 'transparent' },
    '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  });

  function themeExtension(dark: boolean) {
    return dark ? oneDark : [];
  }

  // ── transient FLASH highlight ("show me where this is clickable") ──────────
  // A brief accent pulse over a range — the reveal machinery for the scoped
  // choice card's "show me" affordance. A `flashEffect` adds/clears a mark
  // decoration (CSS-animated, house `--accent` token); it maps through edits and
  // is cleared on a timer. Inert until `flashRange` dispatches — safe to keep in
  // the base config for every consumer.
  const flashEffect = StateEffect.define<{ from: number; to: number } | null>();
  const flashMark = Decoration.mark({ class: 'cm-flash' });
  const flashField = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(set, tr) {
      set = set.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(flashEffect)) {
          set =
            e.value && e.value.from < e.value.to
              ? Decoration.set([flashMark.range(e.value.from, e.value.to)])
              : Decoration.none;
        }
      }
      return set;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  // ── `[[` Scene-link autocomplete (format-agnostic editor feature) ──────────
  // Fires on the `[[` trigger, fuzzy-matched by CodeMirror against the current
  // scenario's Scene titles. Reads the store live so newly-added Scenes appear
  // without re-mounting. Selecting a Scene inserts `Title]]` and parks the caret
  // past the closing brackets. Independent of the active Cynario parser variant.
  function sceneLinkCompletions(context: CompletionContext): CompletionResult | null {
    // Match an open `[[` (no closing `]` yet) ending at the cursor.
    const before = context.matchBefore(/\[\[[^\]\n]*$/);
    if (!before) return null;

    const scenario = get(currentScenario);
    const seen = new Set<string>();
    const options = (scenario?.nodes ?? [])
      .map((n) => (n.data.title ?? '').trim())
      .filter((title) => title && !seen.has(title) && (seen.add(title), true))
      .map((title) => ({
        label: title,
        type: 'class',
        apply: (view: EditorView, _completion: unknown, from: number, to: number) => {
          // Don't duplicate a `]]` the user already typed ahead of the caret.
          const hasClose = view.state.sliceDoc(to, to + 2) === ']]';
          const insert = hasClose ? title : `${title}]]`;
          view.dispatch({
            changes: { from, to, insert },
            selection: { anchor: from + title.length + 2 },
          });
        },
      }));
    if (!options.length) return null;

    return {
      from: before.from + 2, // replace only the text after `[[`
      options,
      validFor: /^[^\]\n]*$/, // keep the list open while typing the title
    };
  }

  // Registered as markdown language data so basicSetup's existing
  // autocompletion picks it up additively (no override, no second config).
  const sceneLinkExtension = markdownLanguage.data.of({
    autocomplete: sceneLinkCompletions,
  });

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          ...(sceneSearch ? editorSearch : []),
          keymap.of([indentWithTab]),
          markdown(),
          EditorView.lineWrapping,
          cmPlaceholder(placeholder),
          baseTheme,
          flashField,
          themeCompartment.of(themeExtension($appColorMode === 'dark')),
          EditorView.updateListener.of((update) => {
            if (update.transactions.some((tr) => tr.docChanged && !tr.annotation(syncFromStore))) {
              onchange(
                update.state.doc.toString(),
                update.transactions.some((tr) => tr.isUserEvent('input.replace'))
              );
            }
          }),
          ...(transparent ? [blendTheme] : []),
          ...(sceneLinks ? [sceneLinkExtension] : []),
          proseCompartment.of(prose ? proseTheme : []),
          extraCompartment.of(extensions),
        ],
      }),
    });

    return () => {
      clearTimeout(flashTimer);
      view?.destroy();
    };
  });

  // Prose ⇄ mono tracks the chips state live (Collapsed = prose; Full raw /
  // Custom = the mono floor). Styling only — the doc is untouched.
  $effect(() => {
    const t = prose ? proseTheme : [];
    view?.dispatch({ effects: proseCompartment.reconfigure(t) });
  });

  // External value changes (undo/redo, switching nodes, and — now that a
  // Scene's prose can be CRDT-synced live — a peer's merged edit arriving
  // mid-keystroke) sync into the doc as a MINIMAL diff, not a blind
  // from:0-to:length replace. A full replace would map the caret/selection to
  // "wherever the whole doc got reinserted," which is fine for "switched to a
  // different Scene" but destroys your cursor (and can eat an in-flight IME
  // composition) the moment a remote collaborator's edit lands somewhere else
  // in the SAME field while you're still typing. `view.dispatch` maps the
  // current selection through whatever change range is actually given, so a
  // remote insert elsewhere in the doc no longer disturbs your caret.
  $effect(() => {
    if (!view) return;
    const current = view.state.doc.toString();
    const incoming = value.replace(/\r\n?/g, '\n');
    const diff = diffRange(current, incoming);
    if (!diff) return;
    view.dispatch({
      changes: { from: diff.from, to: diff.to, insert: diff.insert },
      annotations: [syncFromStore.of(true), Transaction.addToHistory.of(false)],
    });
  });

  $effect(() => {
    view?.dispatch({
      effects: themeCompartment.reconfigure(themeExtension($appColorMode === 'dark')),
    });
  });

  // The host swapped its extension set (chips toggle, engine change, Custom
  // mode) — reconfigure the compartment; the doc is untouched.
  $effect(() => {
    const ext = extensions;
    view?.dispatch({ effects: extraCompartment.reconfigure(ext) });
  });

  export function focus() {
    view?.focus();
  }

  /** The live doc — the SOURCE (may be ahead of the store's debounced commit). */
  export function getValue(): string {
    return view?.state.doc.toString() ?? '';
  }

  /**
   * The insertion point for a choice-marker placement — the LIVE doc + a caret
   * offset (or null → the caller appends at the end).
   *   • `focusGated` (default, the Paths-lens rail): the caret counts ONLY while
   *     the editor is focused — an unfocused rail click appends at the end
   *     instead of dropping the marker at a stale caret / doc-start (the bug).
   *   • `focusGated:false` (the in-editor toolbar, which blurs the editor on
   *     click): use the RETAINED caret regardless — it's the "at my cursor"
   *     affordance, and CodeMirror keeps the selection while unfocused.
   */
  export function getInsertion(focusGated = true): { content: string; at: number | null } {
    if (!view) return { content: '', at: null };
    const useCaret = !focusGated || view.hasFocus;
    return {
      content: view.state.doc.toString(),
      at: useCaret ? view.state.selection.main.to : null,
    };
  }

  /** Park the caret at `pos` and focus (e.g. reveal a chip's raw source). */
  export function setCursor(pos: number) {
    if (!view) return;
    view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) } });
    view.focus();
  }

  /** Apply verified in-place changes (the chip-edit rewrite path). */
  export function applyChanges(changes: readonly { from: number; to: number; insert: string }[]) {
    if (!view || changes.length === 0) return;
    view.dispatch({ changes: [...changes] });
  }

  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Reveal + FLASH a range: select it (which reveals any chip over it as raw for
   * a beat), scroll it into view, and pulse an accent highlight that fades on a
   * timer. The "show me where this is clickable" affordance calls this to point
   * at a `[label](choice:id)` marker in the source.
   */
  export function flashRange(from: number, to: number) {
    if (!view) return;
    const len = view.state.doc.length;
    const a = Math.min(Math.max(from, 0), len);
    const b = Math.min(Math.max(to, a), len);
    view.dispatch({
      selection: { anchor: a, head: b },
      effects: [flashEffect.of({ from: a, to: b }), EditorView.scrollIntoView(a, { y: 'center' })],
    });
    view.focus();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => view?.dispatch({ effects: flashEffect.of(null) }), 1100);
  }

  /**
   * Insert text at the cursor (replacing any selection), then place the caret
   * after it — or, if `text` contains a `$|` marker, at that marker (handy for
   * wrapping snippets like `{% if $| %}…`). Refocuses the editor.
   */
  export function insert(text: string) {
    if (!view) return;
    const { from, to } = view.state.selection.main;
    // Wrap the SELECTION instead of overwriting it: for a caret-marked snippet
    // like `**$|**`, the parts around `$|` are the surround markers, so bold /
    // italic / callout etc. surround the selected text rather than deleting it.
    const r = computeInsert(view.state.doc.toString(), from, to, text);
    view.dispatch({
      changes: { from: r.from, to: r.to, insert: r.insert },
      selection: r.head === undefined ? { anchor: r.anchor } : { anchor: r.anchor, head: r.head },
    });
    view.focus();
  }
</script>

<div bind:this={host} class="cm-host {className}"></div>

<style>
  .cm-host {
    height: 100%;
    overflow: hidden;
  }
  .cm-host :global(.cm-editor) {
    height: 100%;
  }
  .cm-host :global(.cm-panels-top .cm-search) {
    background: rgb(var(--surface-2));
    color: rgb(var(--fg));
    padding: 6px 8px;
  }
  .cm-host :global(.cm-search .cm-textfield),
  .cm-host :global(.cm-search .cm-button) {
    background: rgb(var(--inset));
    color: rgb(var(--fg));
    border: 1px solid rgb(var(--border-strong));
    border-radius: 4px;
    font: inherit;
    max-width: 100%;
  }
  .cm-host :global(.cm-search :focus-visible) {
    outline: 2px solid rgb(var(--accent));
    outline-offset: 1px;
  }
  /* transient "show me" flash — an accent pulse that fades out (house token). */
  .cm-host :global(.cm-flash) {
    border-radius: 3px;
    animation: cm-flash-pulse 1.1s ease-out;
  }
  @keyframes cm-flash-pulse {
    0% {
      background-color: rgb(var(--accent) / 0.45);
    }
    100% {
      background-color: rgb(var(--accent) / 0);
    }
  }
  /* Reduced motion: no pulse — a plain static tint (cleared on the same timer). */
  @media (prefers-reduced-motion: reduce) {
    .cm-host :global(.cm-flash) {
      animation: none;
      background-color: rgb(var(--accent) / 0.28);
    }
  }
</style>
