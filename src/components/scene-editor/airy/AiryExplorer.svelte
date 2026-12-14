<script lang="ts">
  // Airy Explorer — the builder's LEFT RAIL, restyled to sit calmly BESIDE the
  // airy Scene editor (the classic Explorer clashes with it). Mode-agnostic: the
  // rail stays the scenario MAP while you author a Scene and never vanishes; it
  // highlights the Scene being edited with the one accent (the `.trow.sel` bar).
  //
  // Organization = compact LABELED tabs (Scenes, Variables, Library) + a calm
  // filter — the DEFAULT org variant, NOT thick dropdown sections. Style target:
  // design-catalog/2-style-calm-airy.html `.ex`; tokens/structure match its
  // neighbour src/components/scene-editor/airy/AiryEditor.svelte.
  //
  // Preserves the classic Explorer's FUNCTION (tabs + scene list + selection):
  // ScenarioBuilder.svelte's `selectNodeFromExplorer(id)` is the `onSelectNode`
  // prop; the `$selectedNodeId` highlight and `$currentScenario` nodes are read
  // straight from the stores, exactly as the classic Explorer does.
  // Plan: knowledge-base/01-working/2026-06-26-airy-editor-build-plan.md (Slice 5)
  import {
    currentScenario,
    selectedNodeId,
    addVariable,
    updateVariable,
    renameVariable,
    removeVariable,
  } from '@/stores/scenarioStore';
  import { getStartNode, inferVisualPreset } from '@/types/scenario';
  import type { ScenarioNode, ScenarioVariable, VarType, VisualPreset } from '@/types/scenario';
  import { isPlayTerminal } from '@/lib/runtime/resultSummary';
  import { outcomePresentation, type OutcomePresentation } from '@/lib/outcomePresentation';
  import type { LogicNode } from '@/lib/logic/types';
  import { usageIndex, findReferences, type ReferenceKind } from '@/lib/logic/references';
  import { safeEmitFormula } from '@/lib/logic/formula';
  import { toIdentifier, validateStateId } from '@/lib/logic/identifiers';
  import { LogicPicker, type PickerOption } from '@/lib/ui';
  import FormulaField from '@/components/FormulaField.svelte';
  import ContextMenu from '@/components/ContextMenu.svelte';
  import { settings } from '@/stores/settingsStore';
  import { buildStateSnapshot } from '@/lib/runtime/lensTrace';
  import { revealStateRequest } from '@/stores/lensNavStore';
  import { tick } from 'svelte';
  import { get } from 'svelte/store';
  import ScenarioSearch from './ScenarioSearch.svelte';
  import type { SearchHit } from '@/lib/builderSearch';

  type Tab = 'scenes' | 'variables' | 'library';

  // `editing` = the editor view is actually open (NOT merely "a node is selected").
  // A Scene stays selected/highlighted while you're back on the canvas for context,
  // so the "Editing" eyebrow must track the editor view, not the selection.
  let {
    onSelectNode,
    onRenameNode,
    onDeleteNode,
    onDuplicateNode,
    onAddPathFromNode,
    onJumpToCanvas,
    onOpenScenarioPresentation,
    editing = false,
    onEditComputed,
    tab = $bindable('scenes'),
    collapsed = false,
    onToggleCollapse,
    searchFocusRequest = 0,
    onOpenSearch,
    onSearchHit,
  }: {
    onSelectNode: (id: string) => void;
    onRenameNode?: (id: string) => void;
    onDeleteNode?: (id: string) => void | Promise<void>;
    onDuplicateNode?: (id: string) => void;
    onAddPathFromNode?: (id: string) => void;
    onJumpToCanvas?: (id: string) => void;
    /** Open the sole Scenario presentation form without changing Explorer state. */
    onOpenScenarioPresentation?: (opener: HTMLElement) => void;
    editing?: boolean;
    /** Open the computed DEFINITION editor (id = edit; null = create new). */
    onEditComputed?: (id: string | null) => void;
    /** The active section — bindable so the builder can route "Variables"
     *  (app menu / ⌘K / mobile nav) straight to the Variables tab. */
    tab?: Tab;
    /** Whether the host rail is collapsed — drives the title's aria-expanded so
     *  the clickable "Explorer" title announces the same state as the rail's
     *  own collapse/expand controls. */
    collapsed?: boolean;
    /** Toggle the host rail's collapsed state. Provided ⇒ the "Explorer" title
     *  becomes a real button that fires the SAME collapse the resize-handle /
     *  slim-rail chevron use (reused, not reinvented). Absent ⇒ plain label. */
    onToggleCollapse?: () => void;
    searchFocusRequest?: number;
    onOpenSearch?: () => void;
    onSearchHit?: (_hit: SearchHit) => void;
  } = $props();

  let searchOpen = $state(false);
  let searchButton = $state<HTMLButtonElement>();
  $effect(() => {
    if (searchFocusRequest) searchOpen = true;
  });
  $effect(() => {
    if (!$currentScenario) searchOpen = false;
  });
  async function closeSearch() {
    searchOpen = false;
    await tick();
    searchButton?.focus();
  }

  let query = $state('');

  let nodes = $derived($currentScenario?.nodes ?? []);
  let variables = $derived($currentScenario?.variables ?? []);
  let computedList = $derived($currentScenario?.computed ?? []);

  // Reference counts + usage scope for every state name — ONE scan per
  // scenario mutation (derived off the store), never per row.
  let usage = $derived($currentScenario ? usageIndex($currentScenario) : new Map());

  // R4 Lens (opt-in behind settings.lensPreview, default OFF): each state
  // entry's edit-time VALUE at the scenario's start. OFF = null and every row
  // is byte-identical; ON = a quiet "at start" value pill rides each row. These
  // are INITIAL values — they can't reflect mid-play state.
  let liveValues = $derived.by<Map<string, string> | null>(() => {
    if (!$settings.lensPreview || !$currentScenario) return null;
    const m = new Map<string, string>();
    for (const c of buildStateSnapshot($currentScenario).cells) m.set(c.id, c.display);
    return m;
  });

  // The state rail lists variables AND computed values as one vocabulary,
  // framed by USAGE: an entry referenced by exactly one Scene reads as
  // "this scene"; everything else (or any scenario-level reference) reads as
  // "this scenario". Storage is always scenario-wide — this frames usage.
  interface StateEntry {
    id: string;
    label: string;
    type: VarType;
    computed: boolean;
    /** "= 0" initial (variables) / the expression formula (computed). */
    summary: string;
    count: number;
    sceneId: string | null; // set when scope = exactly one Scene
  }
  let stateEntries = $derived.by<StateEntry[]>(() => {
    const entries: StateEntry[] = [];
    for (const v of variables) {
      const u = usage.get(v.id);
      const emitted = v.initial === undefined ? '' : safeEmitFormula(v.initial);
      entries.push({
        id: v.id,
        label: v.label || v.id,
        type: v.type,
        computed: false,
        summary: emitted ? `= ${emitted}` : '',
        count: u?.count ?? 0,
        sceneId: u?.scope.kind === 'scene' ? u.scope.sceneId : null,
      });
    }
    for (const c of computedList) {
      const u = usage.get(c.id);
      const emitted = safeEmitFormula(c.expr);
      entries.push({
        id: c.id,
        label: c.label || c.id,
        type: c.type,
        computed: true,
        summary: emitted ? `= ${emitted}` : '',
        count: u?.count ?? 0,
        sceneId: u?.scope.kind === 'scene' ? u.scope.sceneId : null,
      });
    }
    return entries;
  });

  let q = $derived(query.trim().toLowerCase());
  let visibleScenes = $derived(
    q ? nodes.filter((n) => sceneTitle(n).toLowerCase().includes(q)) : nodes
  );
  let visibleVars = $derived(
    q
      ? stateEntries.filter(
          (e) => e.label.toLowerCase().includes(q) || e.id.toLowerCase().includes(q)
        )
      : stateEntries
  );

  // Scope groups: "used in this scene" surfaces only while that Scene is the
  // selected one; everything else sits under "this scenario" — which header
  // also frames the flat list when NO Scene is selected. An entry used by
  // exactly one OTHER Scene keeps a "used in" scene-name hint on its row.
  let sceneScoped = $derived(
    $selectedNodeId ? visibleVars.filter((e) => e.sceneId === $selectedNodeId) : []
  );
  let scenarioScoped = $derived(visibleVars.filter((e) => !sceneScoped.includes(e)));

  // Expandable rows — click a name to unfold its live references (find-usages)
  // and, for a plain variable, its IN-PLACE editor (the one editing model —
  // the old floating VariablesPanel is retired; the Explorer owns variables).
  let expandedId = $state<string | null>(null);
  function toggleExpand(id: string) {
    expandedId = expandedId === id ? null : id;
  }
  let expandedRefs = $derived(
    expandedId && $currentScenario ? findReferences($currentScenario, expandedId) : []
  );

  // R4 hybrid, `revealStateEntry` reaction — a var-name click in the Lens
  // (PreviewSection, a different subtree) lands here via the store side-
  // channel: switch to Variables, open the row's in-place editor, scroll it
  // into view. Guarded to REAL variables only — a computed id routes through
  // `openComputedDefinition` instead (this rail has no computed editor).
  let sectionEl = $state<HTMLDivElement>();
  // Snapshot whatever nonce is ALREADY in the store at mount — a fresh mount
  // must not replay a stale request left over from before this instance
  // existed (e.g. a Scene-editor remount); only requests fired WHILE this
  // Explorer is alive and listening should react.
  let lastRevealNonce = get(revealStateRequest)?.nonce ?? -1;
  $effect(() => {
    const req = $revealStateRequest;
    if (!req || req.nonce === lastRevealNonce) return;
    lastRevealNonce = req.nonce;
    if (!variables.some((v) => v.id === req.id)) return;
    tab = 'variables';
    expandedId = req.id;
    const id = req.id;
    // Match by dataset comparison, not a CSS-attribute selector — sidesteps
    // needing `CSS.escape` for a value that's already a validated identifier,
    // and keeps this portable to test DOMs that don't polyfill `CSS.escape`.
    tick().then(() => {
      const rows = sectionEl?.querySelectorAll<HTMLElement>('[data-var-row]') ?? [];
      for (const row of rows) {
        if (row.dataset.varRow === id) {
          // optional-chained: jsdom (the test DOM) doesn't implement
          // scrollIntoView — never let a missing polyfill throw here.
          row.scrollIntoView?.({ block: 'nearest' });
          break;
        }
      }
    });
  });

  // ── in-place variable editing (R1.5 vocabulary — LogicPicker, no bare selects) ──
  let expandedVar = $derived(expandedId ? variables.find((v) => v.id === expandedId) : undefined);
  let nameDraft = $state('');
  let confirmDelete = $state(false);
  let lastExpanded: string | null | undefined; // sync guard — reset drafts per entry
  $effect(() => {
    if (expandedId === lastExpanded) return;
    lastExpanded = expandedId;
    nameDraft = expandedVar?.id ?? '';
    confirmDelete = false;
  });

  // Live rename validation against the shared flat namespace (variables ∪
  // computed ∪ segments) — same fail-closed rules the store rename applies.
  let nameError = $derived.by(() => {
    if (!expandedVar || !$currentScenario) return null;
    if (nameDraft === '' || nameDraft === expandedVar.id) return null;
    return validateStateId(nameDraft, $currentScenario, expandedVar.id);
  });

  function commitRename(v: ScenarioVariable) {
    const next = toIdentifier(nameDraft);
    nameDraft = next;
    if (!next || next === v.id) {
      nameDraft = v.id;
      return;
    }
    // The store rename rewrites every `{{ id }}` / AST reference as ONE
    // undoable operation and fails closed on invalid / taken names.
    if (renameVariable(v.id, next)) {
      expandedId = next;
      nameDraft = next;
    }
  }

  // Plain-language gloss per type — the SINGLE source for the hover-tips that
  // explain each type to a non-coder (the rail badge AND the type picker reuse
  // it). Hover-tips only; no baked prose in the layout (progressive disclosure).
  const VAR_TYPE_GLOSS: Record<VarType, string> = {
    number: 'A number, such as a score or a count.',
    boolean: 'On or off (true / false).',
    string: 'Free text: any words.',
    enum: 'One choice from a fixed set of options.',
    list: 'A list of several values.',
  };

  const VAR_TYPE_OPTS: PickerOption[] = [
    { value: 'number', label: 'number', title: VAR_TYPE_GLOSS.number },
    { value: 'boolean', label: 'on / off', title: VAR_TYPE_GLOSS.boolean },
    { value: 'string', label: 'text', title: VAR_TYPE_GLOSS.string },
    { value: 'enum', label: 'one of a list', title: VAR_TYPE_GLOSS.enum },
    { value: 'list', label: 'a list', title: VAR_TYPE_GLOSS.list },
  ];
  // Preserve a legacy type (e.g. list) on an existing entry instead of hiding it.
  let varTypeOptions = $derived<PickerOption[]>(
    !expandedVar || VAR_TYPE_OPTS.some((t) => t.value === expandedVar!.type)
      ? VAR_TYPE_OPTS
      : [
          ...VAR_TYPE_OPTS,
          {
            value: expandedVar.type,
            label: expandedVar.type,
            title: VAR_TYPE_GLOSS[expandedVar.type],
          },
        ]
  );

  function changeType(v: ScenarioVariable, next: VarType) {
    if (next === v.type) return;
    const initial: LogicNode =
      next === 'number'
        ? 0
        : next === 'boolean'
          ? false
          : next === 'list'
            ? []
            : next === 'enum'
              ? ((v.enumValues ?? [])[0] ?? '')
              : '';
    updateVariable(v.id, { type: next, initial });
  }

  // ── enum options editor (the SceneSource inline pattern: add/rename/remove/reorder) ──
  function addEnumOption(v: ScenarioVariable) {
    updateVariable(v.id, { enumValues: [...(v.enumValues ?? []), ''] });
  }
  function renameEnumOption(v: ScenarioVariable, i: number, text: string) {
    const opts = [...(v.enumValues ?? [])];
    const old = opts[i];
    opts[i] = text;
    const updates: Partial<ScenarioVariable> = { enumValues: opts };
    if (v.initial === old) updates.initial = text; // keep the initial pointing at the renamed option
    updateVariable(v.id, updates);
  }
  function removeEnumOption(v: ScenarioVariable, i: number) {
    const removed = (v.enumValues ?? [])[i];
    const opts = (v.enumValues ?? []).filter((_, j) => j !== i);
    const updates: Partial<ScenarioVariable> = { enumValues: opts };
    if (v.initial === removed) updates.initial = opts[0] ?? '';
    updateVariable(v.id, updates);
  }
  function moveEnumOption(v: ScenarioVariable, i: number, j: number) {
    const opts = [...(v.enumValues ?? [])];
    if (j < 0 || j >= opts.length) return;
    const [moved] = opts.splice(i, 1);
    opts.splice(j, 0, moved);
    updateVariable(v.id, { enumValues: opts });
  }
  let enumInitialOptions = $derived<PickerOption[]>(
    (expandedVar?.enumValues ?? []).filter((o) => o !== '').map((o) => ({ value: o, label: o }))
  );

  function deleteVariable(v: ScenarioVariable) {
    if (!confirmDelete) {
      confirmDelete = true; // two-step — warn (references keep matching nothing)
      return;
    }
    removeVariable(v.id);
    expandedId = null;
  }

  function createVariable() {
    const v = addVariable(); // number, initial 0 — edit in place right away
    expandedId = v.id;
  }

  const lbl = 'text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint';
  function refSceneTitle(sceneId: string): string {
    return nodes.find((n) => n.id === sceneId)?.data.title || 'Untitled Scene';
  }
  const REF_KIND_LABEL: Record<ReferenceKind, string> = {
    markup: 'markup',
    guard: 'if',
    visibility: 'show-if',
    onChoice: 'does',
    onEnter: 'arrive',
    onExit: 'leave',
    display: 'binds',
    input: 'input',
    computed: '∑ expr',
    segment: 'segment',
    outcomeRule: 'outcome',
    variableInitial: 'initial',
  };

  let searchPlaceholder = $derived(
    tab === 'variables'
      ? 'Find a variable…'
      : tab === 'library'
        ? 'Search the library…'
        : 'Find a Scene…'
  );

  const TABS: { id: Tab; label: string }[] = [
    { id: 'scenes', label: 'Scenes' },
    { id: 'variables', label: 'Variables' },
    { id: 'library', label: 'Library' },
  ];

  // Library is a future surface — show no count badge for it.
  function tabCount(id: Tab): number | null {
    if (id === 'scenes') return nodes.length;
    if (id === 'variables') return variables.length + computedList.length;
    return null;
  }

  function sceneTitle(node: ScenarioNode): string {
    return node.data?.title || 'Untitled Scene';
  }

  function presetOf(node: ScenarioNode): VisualPreset {
    return $currentScenario ? inferVisualPreset(node, $currentScenario) : 'generic';
  }

  // The leading dot is visual-preset styling only. Terminal outcome meaning has
  // its own trailing dot with a full tooltip + accessible name.
  function dotClass(preset: VisualPreset): string {
    if (preset === 'start') return 'bg-accent';
    if (preset === 'success') return 'bg-success';
    if (preset === 'failure') return 'bg-failure';
    return 'bg-fg-faint';
  }

  function sceneOutcome(node: ScenarioNode): OutcomePresentation | null {
    if (node.data.outcome) {
      return outcomePresentation({
        terminalOutcome: node.data.outcome,
        statuses: $currentScenario?.statuses,
      });
    }
    if ($currentScenario && isPlayTerminal($currentScenario, node.id)) return outcomePresentation();
    return null;
  }

  function outcomeDotClass(outcome: OutcomePresentation): string {
    if (outcome.type === 'success') return 'bg-success';
    if (outcome.type === 'failure') return 'bg-failure';
    if (outcome.type === 'neutral') return 'bg-fg-muted';
    return 'bg-fg-faint';
  }

  let sceneMenu = $state<{ nodeId: string; x: number; y: number } | null>(null);
  // Close the menu the moment its Scene disappears (adversarial finding
  // 2026-08-10, low): a collaborator's delete left the orphan menu clickable —
  // host guards made every action a no-op, but Delete still showed a needless
  // confirmation for a Scene that no longer exists.
  $effect(() => {
    if (sceneMenu && !nodes.some((n) => n.id === sceneMenu!.nodeId)) sceneMenu = null;
  });

  function openSceneMenu(event: MouseEvent, nodeId: string): void {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget as HTMLElement;
    const rect = button.getBoundingClientRect();
    sceneMenu = {
      nodeId,
      x: event.type === 'contextmenu' ? event.clientX : rect.right,
      y: event.type === 'contextmenu' ? event.clientY : rect.bottom,
    };
  }

  function sceneMenuItems(nodeId: string) {
    const scenario = $currentScenario;
    const isStart = scenario ? getStartNode(scenario)?.id === nodeId : false;
    return [
      {
        label: 'Duplicate',
        action: () => onDuplicateNode?.(nodeId),
        disabled: !onDuplicateNode,
      },
      {
        label: 'Add path from here',
        action: () => onAddPathFromNode?.(nodeId),
        disabled: !onAddPathFromNode,
      },
      {
        label: 'Jump to canvas',
        action: () => onJumpToCanvas?.(nodeId),
        disabled: !onJumpToCanvas,
      },
      { divider: true, label: '', action: () => {} },
      {
        label: 'Delete',
        action: () => {
          void onDeleteNode?.(nodeId);
        },
        disabled: isStart || !onDeleteNode,
        danger: true,
      },
    ];
  }

  // VarType → the short label the rail shows (a boolean reads as a "flag").
  const VAR_TYPE_LABEL: Record<VarType, string> = {
    number: 'number',
    boolean: 'flag',
    string: 'text',
    enum: 'enum',
    list: 'list',
  };
</script>

<!-- Fills the host's left rail (the builder's aside owns the width + mobile
     chrome). Same calm base as AiryEditor: hairlines, one accent, whitespace. -->
<div
  class="flex h-full min-w-0 flex-col overflow-hidden bg-surface text-[13px] leading-relaxed text-fg"
>
  <!-- Header — calm eyebrow. The rail is mode-agnostic + always present; when a
       Scene is open the right-side hint signals the context-aware "editing" state. -->
  <div class="flex flex-none items-center gap-2 px-4 pb-2 pt-4">
    {#if onToggleCollapse}
      <!-- Clicking the title collapses/expands the rail — the SAME action as the
           resize-handle chevron / slim-rail chevron (reused via onToggleCollapse).
           A real <button> gives Enter/Space + focus for free; styled to look like
           the plain label, with only a quiet cursor + hover cue. -->
      <button
        type="button"
        onclick={onToggleCollapse}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Expand the Explorer' : 'Collapse the Explorer'}
        title={collapsed ? 'Expand the Explorer' : 'Collapse the Explorer'}
        class="cursor-pointer rounded text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-muted transition-colors hover:text-fg focus-visible:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >Explorer</button
      >
    {:else}
      <span class="text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-muted"
        >Explorer</span
      >
    {/if}
    {#if editing}
      <span class="ml-auto text-[10px] font-medium uppercase tracking-[0.08em] text-fg-faint">
        Editing
      </span>
    {/if}
    {#if onOpenSearch && $currentScenario && !searchOpen}
      <button
        bind:this={searchButton}
        type="button"
        aria-label="Search scenario"
        aria-keyshortcuts="Control+Shift+F Meta+Shift+F"
        title="Search scenario (Ctrl or Cmd+Shift+F)"
        class="rounded p-1 text-fg-muted hover:bg-fg/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent {editing
          ? ''
          : 'ml-auto'}"
        onclick={onOpenSearch}
      >
        <svg
          class="h-4 w-4"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
          ><circle cx="10.5" cy="10.5" r="5.5" /><path
            d="m15 15 4.5 4.5"
            stroke-linecap="round"
          /></svg
        >
      </button>
    {/if}
  </div>
  {#if searchOpen && onSearchHit}
    {#key $currentScenario?.id}
      <ScenarioSearch focusRequest={searchFocusRequest} onClose={closeSearch} onHit={onSearchHit} />
    {/key}
  {:else}
    {@render browseExplorer()}
  {/if}
</div>

{#snippet browseExplorer()}
  {#if onOpenScenarioPresentation}
    <!-- Scenario-level navigation, not a fourth Explorer tab: it stays available
         across every tab/filter and never participates in counts or selection. -->
    <button
      type="button"
      data-scenario-presentation-nav
      class="flex min-h-11 w-full flex-none items-center gap-2 border-y border-border px-4 text-left transition-colors hover:bg-fg/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/40"
      onclick={(event) => onOpenScenarioPresentation?.(event.currentTarget)}
    >
      <svg
        class="h-4 w-4 flex-none text-fg-faint"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h10M4 18h7" />
        <path stroke-linecap="round" stroke-linejoin="round" d="m16 15 3 3 3-3" />
      </svg>
      <span class="min-w-0 flex-1 py-1.5">
        <span class="block truncate text-[12px] font-medium text-fg">Scenario presentation</span>
        <span class="block truncate text-[10.5px] text-fg-faint">Defaults inherited by Scenes</span>
      </span>
      <svg
        class="h-3.5 w-3.5 flex-none text-fg-faint"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="m9 18 6-6-6-6" />
      </svg>
    </button>
  {/if}

  <!-- Compact LABELED tabs (the default org variant) — a hairline underline, the
       active tab carrying the one accent. No thick dropdown section headers. -->
  <div
    role="tablist"
    aria-label="Explorer sections"
    class="flex min-w-0 flex-none items-center gap-2 overflow-hidden border-b border-border px-4 sm:gap-4"
  >
    {#each TABS as t (t.id)}
      {@const count = tabCount(t.id)}
      <button
        type="button"
        role="tab"
        aria-selected={tab === t.id}
        class="relative -mb-px flex min-w-0 items-center gap-1.5 border-b-2 pb-2 pt-1 text-[12px] font-medium transition-colors {tab ===
        t.id
          ? 'border-accent text-fg'
          : 'border-transparent text-fg-faint hover:text-fg-muted'}"
        onclick={() => (tab = t.id)}
      >
        <span class="min-w-0 truncate">{t.label}</span>
        {#if count !== null}
          <span class="flex-none text-[11px] tabular-nums text-fg-faint">{count}</span>
        {/if}
      </button>
    {/each}
  </div>

  <!-- Calm filter — a soft inset well, no border box, a single quiet icon. -->
  <div class="flex min-w-0 flex-none items-center px-3 py-2.5">
    <div
      class="flex min-w-0 max-w-full flex-1 items-center gap-2 overflow-hidden rounded-lg bg-inset px-2.5 py-1.5"
    >
      <svg
        class="h-3.5 w-3.5 flex-none text-fg-faint"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <circle cx="11" cy="11" r="7" stroke-width="2" />
        <path stroke-linecap="round" stroke-width="2" d="M21 21l-4-4" />
      </svg>
      <input
        bind:value={query}
        type="text"
        placeholder={searchPlaceholder}
        aria-label="Filter the Explorer"
        class="min-w-0 flex-1 bg-transparent text-[12px] text-fg placeholder:text-fg-faint focus:outline-none"
      />
    </div>
  </div>

  <!-- Active section -->
  <div bind:this={sectionEl} class="min-h-0 flex-1 overflow-y-auto pb-3">
    {#if tab === 'scenes'}
      {#each visibleScenes as n (n.id)}
        {@const preset = presetOf(n)}
        {@const outcome = sceneOutcome(n)}
        {@const selected = $selectedNodeId === n.id}
        <div
          role="group"
          aria-label={sceneTitle(n)}
          class="group relative flex w-full items-center transition-colors {selected
            ? 'bg-accent/[0.09] text-fg'
            : 'text-fg-muted hover:bg-fg/[0.04]'}"
          oncontextmenu={(event) => openSceneMenu(event, n.id)}
        >
          {#if selected}
            <!-- selection accent bar — like the mockup's .trow.sel::before -->
            <span
              class="absolute bottom-[5px] left-0 top-[5px] w-[2.5px] rounded-full bg-accent"
              aria-hidden="true"
            ></span>
          {/if}
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2.5 py-[7px] pl-6 pr-1 text-left"
            onclick={() => onSelectNode(n.id)}
            onkeydown={(event) => {
              if (event.key === 'F2' && onRenameNode) {
                event.preventDefault();
                onRenameNode(n.id);
              }
            }}
          >
            <span class="h-2 w-2 flex-none rounded-[3px] {dotClass(preset)}"></span>
            <span class="flex-1 truncate text-[12.5px]">{sceneTitle(n)}</span>
            {#if outcome}
              <!-- Owner decisions #5 + #8 COMPOSE (review repair, 2026-08-10):
                   the compact dot takes a resolved custom status's authored
                   colour — already VALIDATED as a six-digit hex by the status
                   normalizer, bound to one known style property, never
                   interpolated CSS — with the semantic token class as the
                   fallback, and the full status name stays in title/aria. -->
              <span
                class="h-2.5 w-2.5 flex-none rounded-full ring-1 ring-inset ring-black/10 {outcome.colour
                  ? ''
                  : outcomeDotClass(outcome)}"
                style={outcome.colour ? `background-color: ${outcome.colour}` : undefined}
                data-outcome-dot={outcome.type}
                role="img"
                aria-label={outcome.label}
                title={outcome.label}
              ></span>
            {:else if preset === 'start'}
              <span
                class="flex-none text-[9px] font-semibold uppercase tracking-wide text-fg-faint"
              >
                Start
              </span>
            {/if}
          </button>
          {#if onRenameNode}
            <button
              type="button"
              onclick={() => onRenameNode?.(n.id)}
              aria-label="Rename {sceneTitle(n)}"
              title="Rename Scene (F2)"
              class="flex h-7 w-7 flex-none items-center justify-center rounded-md text-fg-faint opacity-0 transition hover:bg-surface-2 hover:text-fg focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent/40 group-hover:opacity-100 coarse:h-11 coarse:w-11 coarse:opacity-100"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Zm9.5-12.5 3 3"
                />
              </svg>
            </button>
          {/if}
          <button
            type="button"
            onclick={(event) => openSceneMenu(event, n.id)}
            aria-label="Actions for {sceneTitle(n)}"
            title="Scene actions"
            aria-haspopup="menu"
            class="mr-1 flex h-7 w-7 flex-none items-center justify-center rounded-md text-fg-faint opacity-0 transition hover:bg-surface-2 hover:text-fg focus:opacity-100 focus-visible:ring-2 focus-visible:ring-accent/40 group-hover:opacity-100 coarse:mr-0 coarse:h-11 coarse:w-11 coarse:opacity-100"
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="5" cy="12" r="1.6" />
              <circle cx="12" cy="12" r="1.6" />
              <circle cx="19" cy="12" r="1.6" />
            </svg>
          </button>
        </div>
      {/each}
      {#if sceneMenu}
        <ContextMenu
          x={sceneMenu.x}
          y={sceneMenu.y}
          items={sceneMenuItems(sceneMenu.nodeId)}
          onClose={() => (sceneMenu = null)}
        />
      {/if}
      {#if !visibleScenes.length}
        <p class="px-6 py-4 text-[11.5px] leading-relaxed text-fg-faint">
          {nodes.length
            ? 'No Scene matches your filter.'
            : 'No Scenes yet. Add one from the toolbar.'}
        </p>
      {/if}
    {:else if tab === 'variables'}
      {#snippet entryRow(e: StateEntry)}
        {@const open = expandedId === e.id}
        <button
          type="button"
          data-var-row={e.id}
          aria-expanded={open}
          onclick={() => toggleExpand(e.id)}
          class="flex w-full items-center gap-2 py-[6px] pl-6 pr-4 text-left transition-colors coarse:py-2.5 {open
            ? 'bg-fg/[0.04] text-fg'
            : 'text-fg-muted hover:bg-fg/[0.04]'}"
        >
          {#if e.computed}
            <span
              class="flex-none rounded border border-warning/30 bg-warning/10 px-1 font-mono text-[10px] leading-[1.5] text-warning"
              aria-hidden="true">∑</span
            >
          {/if}
          <span class="min-w-0 flex-none truncate text-[12.5px]">{e.label}</span>
          {#if e.summary}
            <span class="min-w-0 flex-1 truncate font-mono text-[10.5px] text-fg-faint"
              >{e.summary}</span
            >
          {:else}
            <span class="min-w-0 flex-1"></span>
          {/if}
          {#if liveValues?.has(e.id)}
            <!-- R4, edit-time value (at start) — the state-list value from the mockup -->
            <span
              class="flex-none rounded bg-inset px-1 font-mono text-[10px] text-fg-muted"
              title="Value at the start of the scenario">{liveValues.get(e.id)}</span
            >
          {/if}
          {#if e.sceneId && e.sceneId !== $selectedNodeId}
            <!-- Name the single-Scene usage, also when no Scene is selected. -->
            <span
              class="max-w-[7rem] flex-none truncate text-[10px] text-fg-faint"
              title={refSceneTitle(e.sceneId)}>used in: {refSceneTitle(e.sceneId)}</span
            >
          {/if}
          {#if e.count > 0}
            <span
              class="flex-none text-[10px] tabular-nums text-fg-faint"
              title="{e.count} reference{e.count === 1 ? '' : 's'}">{e.count}×</span
            >
          {/if}
          <span
            class="flex-none text-[9px] font-semibold uppercase tracking-wide text-fg-faint"
            title={VAR_TYPE_GLOSS[e.type]}
          >
            {VAR_TYPE_LABEL[e.type]}
          </span>
        </button>
        {#if open}
          <div class="flex flex-col gap-0.5 pb-2 pl-6 pr-4 pt-0.5">
            {#if !e.computed && expandedVar}
              {@const v = expandedVar}
              {@const refCount = usage.get(v.id)?.count ?? 0}
              <!-- IN-PLACE editor — the one variable-editing surface (VariablesPanel
                   retired). Same designed vocabulary as ComputedEditor: mono name
                   field, LogicPicker type, type-aware initial, two-step delete. -->
              <div class="flex flex-col gap-2.5 pb-2 pt-1">
                <div class="flex flex-col gap-1.5">
                  <label class={lbl} for="explorer-var-name">Name</label>
                  <input
                    id="explorer-var-name"
                    type="text"
                    value={nameDraft}
                    oninput={(e2) => (nameDraft = toIdentifier(e2.currentTarget.value))}
                    onchange={() => commitRename(v)}
                    spellcheck="false"
                    autocomplete="off"
                    autocapitalize="off"
                    aria-label="Variable name"
                    aria-invalid={nameError ? 'true' : 'false'}
                    class="w-full rounded-md border bg-inset px-2 py-1 font-mono text-[12.5px] text-fg focus:outline-none focus:ring-[3px] coarse:py-2 {nameError
                      ? 'border-failure focus:ring-failure/15'
                      : 'border-border hover:border-border-strong focus:border-accent focus:ring-accent/15'}"
                  />
                  {#if nameError}
                    <p class="text-[11px] leading-tight text-failure">{nameError}</p>
                  {:else if nameDraft !== v.id && nameDraft !== '' && refCount > 0}
                    <p class="text-[11px] leading-relaxed text-fg-faint">
                      Renaming updates {refCount} reference{refCount === 1 ? '' : 's'} across the scenario.
                    </p>
                  {/if}
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class={lbl}>Type</span>
                  <LogicPicker
                    class="w-full"
                    value={v.type}
                    options={varTypeOptions}
                    ariaLabel="Variable type"
                    onchange={(t) => changeType(v, t as VarType)}
                  />
                </div>

                <div class="flex flex-col gap-1.5">
                  <span class={lbl}>Starts as</span>
                  {#if v.type === 'boolean'}
                    <div class="flex items-center gap-2">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={v.initial === true}
                        onclick={() => updateVariable(v.id, { initial: v.initial !== true })}
                        class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors {v.initial ===
                        true
                          ? 'bg-accent'
                          : 'bg-surface-2'}"
                        aria-label="Initial value"
                      >
                        <span
                          class="inline-block h-4 w-4 transform rounded-full bg-white transition-transform {v.initial ===
                          true
                            ? 'translate-x-6'
                            : 'translate-x-1'}"
                        ></span>
                      </button>
                      <span class="font-mono text-[11px] text-fg-muted">
                        {v.initial === true ? 'on' : 'off'}
                      </span>
                    </div>
                  {:else if v.type === 'enum'}
                    <LogicPicker
                      class="w-full"
                      value={typeof v.initial === 'string' ? v.initial : ''}
                      options={enumInitialOptions}
                      placeholder="pick an option…"
                      ariaLabel="Initial value"
                      onchange={(val) => updateVariable(v.id, { initial: val })}
                    />
                  {:else if v.type === 'number'}
                    <!-- a formula fits here — the initial is a LogicNode -->
                    <FormulaField
                      value={v.initial}
                      variables={variables.filter((x) => x.id !== v.id)}
                      computed={computedList}
                      numeric
                      ariaLabel="Initial value"
                      onchange={(next) => updateVariable(v.id, { initial: next ?? 0 })}
                    />
                  {:else}
                    <input
                      type="text"
                      value={typeof v.initial === 'string' ? v.initial : ''}
                      onchange={(e2) => updateVariable(v.id, { initial: e2.currentTarget.value })}
                      placeholder="initial text"
                      aria-label="Initial value"
                      class="w-full rounded-md border border-border bg-inset px-2 py-1 text-[12.5px] text-fg hover:border-border-strong focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 coarse:py-2"
                    />
                  {/if}
                </div>

                {#if v.type === 'enum'}
                  <!-- inline options editor (add / rename / remove / reorder) -->
                  <div class="flex flex-col gap-1.5">
                    <span class={lbl}>Options</span>
                    {#each v.enumValues ?? [] as opt, oi (oi)}
                      <div class="flex items-center gap-1">
                        <input
                          value={opt}
                          onchange={(e2) => renameEnumOption(v, oi, e2.currentTarget.value)}
                          placeholder={`Option ${oi + 1}`}
                          aria-label={`Option ${oi + 1}`}
                          class="min-w-0 flex-1 rounded-md border border-border bg-inset px-2 py-1 text-[12px] text-fg hover:border-border-strong focus:border-accent focus:outline-none focus:ring-[3px] focus:ring-accent/15 coarse:py-2"
                        />
                        <button
                          type="button"
                          onclick={() => moveEnumOption(v, oi, oi - 1)}
                          disabled={oi === 0}
                          class="flex-none rounded p-1 text-fg-faint hover:text-fg disabled:opacity-30 coarse:p-2"
                          title="Move up"
                          aria-label="Move option up"
                        >
                          <svg
                            class="h-3.5 w-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                          >
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              d="M5 15l7-7 7 7"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onclick={() => moveEnumOption(v, oi, oi + 1)}
                          disabled={oi === (v.enumValues?.length ?? 0) - 1}
                          class="flex-none rounded p-1 text-fg-faint hover:text-fg disabled:opacity-30 coarse:p-2"
                          title="Move down"
                          aria-label="Move option down"
                        >
                          <svg
                            class="h-3.5 w-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                          >
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              d="M19 9l-7 7-7-7"
                            />
                          </svg>
                        </button>
                        <button
                          type="button"
                          onclick={() => removeEnumOption(v, oi)}
                          class="flex-none rounded p-1 text-fg-faint hover:text-failure coarse:p-2"
                          title="Remove option"
                          aria-label="Remove option"
                        >
                          <svg
                            class="h-3.5 w-3.5"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="2"
                          >
                            <path
                              stroke-linecap="round"
                              stroke-linejoin="round"
                              d="M6 6l12 12M18 6L6 18"
                            />
                          </svg>
                        </button>
                      </div>
                    {/each}
                    <button
                      type="button"
                      onclick={() => addEnumOption(v)}
                      class="inline-flex items-center gap-1.5 self-start rounded-md px-1 py-1 text-[11.5px] font-medium text-fg-faint transition-colors hover:text-accent coarse:py-2"
                    >
                      <svg
                        class="h-3.5 w-3.5"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                      >
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
                      </svg>
                      option
                    </button>
                  </div>
                {/if}
              </div>
            {/if}

            <!-- every reference throughout the scenario (find-usages) -->
            {#if expandedRefs.length === 0}
              <p class="py-1 text-[11px] leading-relaxed text-fg-faint">Not referenced yet.</p>
            {:else}
              {#each expandedRefs as r, ri (ri)}
                <button
                  type="button"
                  disabled={!r.sceneId}
                  onclick={() => r.sceneId && onSelectNode(r.sceneId)}
                  class="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors {r.sceneId
                    ? 'hover:bg-fg/[0.05]'
                    : 'cursor-default'}"
                  title={r.sceneId ? `Open “${refSceneTitle(r.sceneId)}”` : undefined}
                >
                  <span
                    class="flex-none rounded bg-inset px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-fg-muted"
                    >{REF_KIND_LABEL[r.kind]}</span
                  >
                  <span class="min-w-0 flex-none truncate text-[10.5px] text-fg-muted">
                    {r.sceneId ? refSceneTitle(r.sceneId) : 'Scenario'}
                  </span>
                  <span class="min-w-0 flex-1 truncate font-mono text-[10px] text-fg-faint"
                    >{r.snippet}</span
                  >
                </button>
              {/each}
            {/if}
            {#if e.computed}
              <!-- computed stays edit-once-use-everywhere: the DEFINITION editor -->
              <button
                type="button"
                onclick={() => onEditComputed?.(e.id)}
                class="mt-0.5 inline-flex items-center gap-1 self-start rounded-md px-1.5 py-1 text-[11px] font-medium text-fg-muted transition-colors hover:text-accent coarse:py-2"
              >
                <svg
                  class="h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M11 4H6a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2v-5m-5-9l6 6m-9 3l8.5-8.5a2.121 2.121 0 00-3-3L9 12v3h3z"
                  />
                </svg>
                Edit definition
              </button>
            {:else if expandedVar}
              <!-- quiet, two-step delete (warns when references would stop matching) -->
              <button
                type="button"
                onclick={() => deleteVariable(expandedVar!)}
                class="mt-0.5 self-start rounded-md px-1.5 py-1 text-left text-[11px] transition-colors coarse:py-2 {confirmDelete
                  ? 'font-medium text-failure'
                  : 'text-fg-faint hover:text-failure'}"
              >
                {confirmDelete
                  ? expandedRefs.length > 0
                    ? `Really delete? ${expandedRefs.length} reference${expandedRefs.length === 1 ? '' : 's'} will stop matching.`
                    : 'Really delete?'
                  : 'Delete variable'}
              </button>
            {/if}
          </div>
        {/if}
      {/snippet}

      {#if sceneScoped.length}
        <!-- "Only used here" is deliberately STATISTICAL wording, not scope: the
             group is emergent from usage (a second Scene referencing the entry
             migrates it to "This scenario"). If real scene-local scope ever
             ships (VarScope's unused 'node-local'), groups switch to actual
             scope and usage becomes a badge — see the roadmap note. -->
        <p
          class="px-6 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint"
        >
          Only used here
        </p>
        {#each sceneScoped as e (e.id)}
          {@render entryRow(e)}
        {/each}
      {/if}
      {#if scenarioScoped.length}
        <p
          class="px-6 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-fg-faint"
        >
          This scenario
        </p>
      {/if}
      {#each scenarioScoped as e (e.id)}
        {@render entryRow(e)}
      {/each}
      {#if !visibleVars.length}
        <p class="px-6 py-4 text-[11.5px] leading-relaxed text-fg-faint">
          {stateEntries.length
            ? 'No variable matches your filter.'
            : 'No variables yet: scenario state will appear here as you add it.'}
        </p>
      {/if}
      <button
        type="button"
        onclick={createVariable}
        class="mt-1 flex w-full items-center gap-1.5 py-2 pl-6 pr-4 text-left text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent coarse:py-3"
      >
        <svg class="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
        </svg>
        New variable
      </button>
      {#if onEditComputed}
        <button
          type="button"
          onclick={() => onEditComputed?.(null)}
          class="flex w-full items-center gap-1.5 py-2 pl-6 pr-4 text-left text-[11.5px] font-medium text-fg-muted transition-colors hover:text-accent coarse:py-3"
        >
          <svg
            class="h-3 w-3"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          New computed variable
        </button>
      {/if}
    {:else}
      <p class="px-6 py-4 text-[11.5px] leading-relaxed text-fg-faint">
        <span class="font-medium text-fg-muted">Library</span>: reusable Scenes and snippets to drop
        into a scenario. Coming later.
      </p>
    {/if}
  </div>
{/snippet}
