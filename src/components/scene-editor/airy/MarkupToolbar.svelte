<script lang="ts">
  // Airy Scene editor — ENGINE-AWARE markup toolbar (P1a). Every button MUTATES
  // the document: it calls `oninsert` with an engine-correct markdown / Markdoc
  // snippet, and the host pipes that into `CodeMirrorEditor.insert()` — which
  // drops the caret at the `$|` marker (so `**$|**` inserts bold markers with the
  // caret between them).
  //
  // The toolbar reads `$settings.markupParser` and a per-engine capability matrix
  // (markupCapabilities.ts, derived from the REAL variant code) to show only what
  // the active engine can actually render. Core CommonMark controls are always
  // present; GFM-ish controls the engine can't render (strike / table / task list)
  // stay visible but DISABLED with an honest tooltip; genuinely engine-specific
  // groups (Markdoc callouts, remark wiki-links) are HIDDEN unless supported.
  //
  // De-modal (owner): NEVER a centered/floating modal, and NEVER an in-flow tray
  // that shifts the editor down. The three menus (heading / callout / logic-block
  // presets) are ANCHORED POPOVERS riding the shared popoverPortal machinery
  // (LogicPicker's proven pattern): PORTALED to document.body with FIXED
  // positioning off the trigger's rect, so the editor column's overflow-hidden
  // ancestors can never guillotine them at narrow widths. They clamp to the
  // VIEWPORT (edge-flip horizontally, open upward when cramped below) and close
  // on Escape / click-outside (the portaled panel counts as inside) / any outer
  // scroll or resize. Zero layout shift. R1: the logic-block BUILDER itself
  // still never renders here — picking a preset fires `onbuilder` up to the
  // host, which SELECTS the builder so it rides in the RIGHT panel beside
  // Preview. Only the preset menu lives in this toolbar.
  import type { ScenarioNode } from '@/types/scenario';
  import { type LogicBlockCfg } from '../shared';
  import { isInputOutput } from '../inputsLogic';
  import { rendersAsSlides } from './modes';
  import { engineForScenario } from '@/lib/markup/parser';
  import { currentScenario } from '@/stores/scenarioStore';
  import { settings } from '@/stores/settingsStore';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import {
    capabilitiesFor,
    ENGINE_NAME,
    CALLOUT_TYPES,
    COMMON_SNIPPETS,
    FEATURE_SNIPPETS,
    calloutSnippet,
  } from './markupCapabilities';
  import {
    cardSnippet,
    captureBlocksForMode,
    placementBlocksForMode,
    type CaptureBlockKind,
  } from './constructs';
  import { inferSceneMode, type SceneModeId } from './modes';
  import { buildChoiceMarker, buildInputMarker } from '@/lib/markup/choiceMarkers';

  let {
    node,
    oninsert,
    onbuilder,
    onplacechoice,
    onplaceinput,
    onaddmultiplechoice,
    onaddcapture,
  }: {
    /** The Scene being authored — gives the toolbar its Mode context (e.g.
     *  the slide-separator action only makes sense in a Slides Scene). */
    node: ScenarioNode | undefined;
    /** Acting callback: a snippet to insert at the cursor (`$|` = caret stop). */
    oninsert: (_snippet: string) => void;
    /** Open the logic-block builder in the RIGHT panel with the chosen preset cfg. */
    onbuilder?: (_cfg: LogicBlockCfg) => void;
    /**
     * Place an existing choice's marker — the SHARED store place() route (task
     * §3), so choices go through ONE insertion path whether placed from here or
     * the Paths lens. Absent → the toolbar falls back to a plain `oninsert` of
     * the marker snippet (standalone / other hosts).
     */
    onplacechoice?: (_id: string) => void;
    /**
     * Place an existing input's marker — the input sibling of `onplacechoice`,
     * so inputs also route through the store place() path (atomic + undoable +
     * place-feedback). Absent → fall back to a plain `oninsert` of the snippet.
     */
    onplaceinput?: (_id: string) => void;
    /**
     * One-click "Multiple choice" block (BLOCKS-1) — mints an enum capture with
     * starter options AND places its `[label](input:id)` marker as ONE undoable
     * step (the host's addPlacedInput enum-seed route). Absent → the item hides.
     */
    onaddmultiplechoice?: () => void;
    /** One-click "Capture field" block — the text sibling of the above. */
    onaddcapture?: () => void;
  } = $props();

  const isSlides = $derived(!!node && rendersAsSlides(node));

  // ── Authoring Mode (BLOCKS-1) — drives the Insert-block menu's "For this mode"
  //    group. Persisted Mode is authoritative; fall back to the shape inference
  //    for legacy Scenes, and to Custom (the floor — shows everything) with no node.
  const sceneMode = $derived<SceneModeId>(
    node?.data.sceneMode ?? (node ? inferSceneMode(node) : 'custom')
  );
  const captureBlocks = $derived(captureBlocksForMode(sceneMode));
  // Mode-affine placement (marker) inserts — e.g. the Video stage marker. Plain
  // snippet inserts (fire()), always enabled (no wiring precondition).
  const placementBlocks = $derived(placementBlocksForMode(sceneMode));

  // ── Guarded paths (slice 3b) — "Place choice" lists THIS node's existing
  //    choices (activate-to-route outputs, not player-input fields). Picking one
  //    inserts the inert `[label](choice:id)` placement marker at the cursor as
  //    ONE undoable edit. The marker carries ZERO routing — target + guard stay
  //    on the edge; this only PLACES an existing choice inline in the prose.
  //    (Creating a NEW choice+target from here is a later slice.)
  const choices = $derived((node?.data.outputs ?? []).filter((o) => !isInputOutput(o)));
  // Input outputs (text/number/enum/multi/boolean) — placeable inline as
  // `[label](input:id)` markers (markup-first constructs §7). The marker only
  // RELOCATES where the inspector-authored input renders; it carries no config.
  const inputs = $derived((node?.data.outputs ?? []).filter((o) => isInputOutput(o)));
  /** Build the inert marker (single-sourced grammar shared with the store place() route). */
  const choiceSnippet = buildChoiceMarker;
  /** Place an existing choice: the shared store route when wired, else insert the marker. */
  function placeChoice(id: string, label: string | undefined) {
    if (onplacechoice) onplacechoice(id);
    else oninsert(choiceSnippet(id, label));
    openMenu = null;
  }
  /** Build the inert input-placement marker (single-sourced with the store route). */
  const inputSnippet = buildInputMarker;
  /** Place an existing input: the shared store route when wired, else insert the marker. */
  function placeInput(id: string, label: string | undefined) {
    if (onplaceinput) onplaceinput(id);
    else oninsert(inputSnippet(id, label));
    openMenu = null;
  }

  // Reactive engine + its capabilities. When the Settings engine picker changes,
  // these recompute and the whole toolbar re-renders.
  // Stamped engine wins (review repair, 2026-08-08): the toolbar must insert
  // syntax the scenario's own declared engine can render, or the same screen's
  // preview shows the inserted snippet as literal text.
  const engine = $derived(engineForScenario($currentScenario, $settings.markupParser));
  const caps = $derived(capabilitiesFor(engine));
  const engineName = $derived(ENGINE_NAME[engine]);

  // One anchored popover open at a time. BLOCKS-1 CONSOLIDATED the old callout /
  // choice / logic-preset popovers into ONE "insert" menu (the Insert-block menu);
  // 'heading' stays a separate formatting menu.
  type Menu = 'heading' | 'insert' | null;
  let openMenu = $state<Menu>(null);

  // Per-menu anchor wrappers — the portaled popover positions off these, and
  // click-outside tests containment against the OPEN menu's wrapper.
  let headingWrap = $state<HTMLElement | undefined>(undefined);
  let insertWrap = $state<HTMLElement | undefined>(undefined);
  function wrapEl(menu: Exclude<Menu, null>): HTMLElement | undefined {
    return menu === 'heading' ? headingWrap : insertWrap;
  }

  // Each menu's widest/tallest rendered case, px — drives the viewport flips
  // (popoverPosition). Only one menu is open at a time, so one panel el/style. The
  // consolidated Insert-block panel is tall, so it caps its own height + scrolls
  // (max-h + overflow-y-auto below); PANEL_H is the flip hint, not a hard cap.
  const PANEL_W: Record<Exclude<Menu, null>, number> = {
    heading: 176,
    insert: 320,
  };
  const PANEL_H: Record<Exclude<Menu, null>, number> = {
    heading: 56,
    insert: 440,
  };
  let panelEl = $state<HTMLElement | undefined>(undefined);
  let panelStyle = $state('');
  let openUp = $state(false);

  // Closing any open panel when the engine switches keeps state honest (e.g. the
  // callout panel can't linger after switching away from Markdoc).
  $effect(() => {
    engine; // track
    openMenu = null;
  });

  function fire(snippet: string) {
    oninsert(snippet);
    openMenu = null;
  }
  function toggle(menu: Exclude<Menu, null>) {
    if (openMenu === menu) {
      openMenu = null;
      return;
    }
    const placement = popoverPosition(wrapEl(menu)?.getBoundingClientRect(), {
      maxWidth: PANEL_W[menu],
      maxHeight: PANEL_H[menu],
    });
    panelStyle = placement.style;
    openUp = placement.openUp;
    openMenu = menu;
  }

  // While-open dismissal (shared popoverPortal machinery): Escape, click-outside
  // (the portaled panel counts as inside), any outer scroll / resize.
  $effect(() => {
    if (!openMenu) return;
    return popoverDismiss({
      inside: () => [openMenu ? wrapEl(openMenu) : undefined, panelEl],
      panel: () => panelEl,
      onDismiss: () => (openMenu = null),
    });
  });
  // Picking a preset hands the builder cfg up to the host (it opens in the RIGHT
  // panel) and closes the toolbar menu — the builder never expands inline here.
  function openBuilder(cfg: LogicBlockCfg) {
    onbuilder?.(cfg);
    openMenu = null;
  }

  /**
   * Run a one-click capture block (Multiple choice / Capture field). Both route
   * to the host's addPlacedInput transaction (mint the input + place its marker,
   * one undo step, slice-1 tie + place-feedback fire automatically) — the toolbar
   * carries NO insertion logic of its own for these.
   */
  function runCaptureBlock(id: CaptureBlockKind) {
    if (id === 'multiple-choice') onaddmultiplechoice?.();
    else onaddcapture?.();
    openMenu = null;
  }
  /** Is a capture block actionable? (its host callback is wired) */
  function captureWired(id: CaptureBlockKind): boolean {
    return id === 'multiple-choice' ? !!onaddmultiplechoice : !!onaddcapture;
  }

  const btn =
    'rounded-md px-2 py-1 text-[12.5px] leading-none text-fg-faint transition-colors hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-fg-faint';
  const chip =
    'inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-left text-[12px] text-fg-muted transition-colors hover:border-border-strong hover:bg-inset hover:text-fg';
  // BLOCKS-1 — a name-over-hint row in the consolidated Insert-block menu. Each
  // block is named by WHAT IT IS with a quiet `shows X; does Y` hint line (the
  // two-faces taxonomy). Disabled rows dim (a one-click whose host callback isn't
  // wired, or a placement with nothing to place).
  const blockRow =
    'flex w-full flex-col items-start gap-0.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-inset disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent';
  // A section / sub-section label in the Insert-block panel.
  const groupLabel =
    'px-1 pt-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint';
  // Callout menu rows render AS the callout's rendered look — the tinted box +
  // left bar each type gets as `.callout callout-<type>` (tones mirror the token
  // roles the types map to). Unknown / future user-defined types fall back to
  // neutral, so registry growth never breaks the menu.
  const CALLOUT_LOOK: Record<string, string> = {
    note: 'border-info/30 border-l-info bg-info/10 text-info',
    warning: 'border-warning/30 border-l-warning bg-warning/10 text-warning',
    success: 'border-success/30 border-l-success bg-success/10 text-success',
    error: 'border-failure/30 border-l-failure bg-failure/10 text-failure',
  };
  const CALLOUT_FALLBACK = 'border-border border-l-border-strong bg-inset text-fg-muted';
  // Anchored popover panel — LogicPicker's panel look (rounded-xl hairline card
  // on bg-surface with shadow-lg) + its calm open animation. PORTALED + fixed:
  // `panelStyle` carries the viewport-clamped position; z above the mobile
  // full-screen editor takeover (coarse:z-[70]), matching LogicPicker.
  const panel = $derived(
    `fixed z-[100] rounded-xl border border-border bg-surface p-1.5 shadow-lg ${openUp ? 'origin-bottom' : 'origin-top'}`
  );
  // Honest disabled tooltip: name the engine that won't render the feature.
  const cant = (feature: string) => `${feature}, not rendered by the ${engineName} engine`;
</script>

<!-- A calm formatting strip: a wrapping tools row (mobile + desktop). Menus open
     as anchored popovers over the editor — zero layout shift, never a modal. -->
<div class="flex w-full flex-wrap items-center gap-0.5">
  <!-- ── Formatting ─────────────────────────────────────────────────── -->
  <button
    type="button"
    class="{btn} font-semibold"
    title="Bold"
    onclick={() => fire(COMMON_SNIPPETS.bold)}>B</button
  >
  <button
    type="button"
    class="{btn} italic"
    title="Italic"
    onclick={() => fire(COMMON_SNIPPETS.italic)}>i</button
  >
  <button
    type="button"
    class="{btn} line-through"
    title={caps.strikethrough ? 'Strikethrough' : cant('Strikethrough')}
    disabled={!caps.strikethrough}
    onclick={() => fire(FEATURE_SNIPPETS.strikethrough)}>S</button
  >
  <button
    type="button"
    class="{btn} font-mono"
    title="Inline code"
    onclick={() => fire(COMMON_SNIPPETS.inlineCode)}>{'</>'}</button
  >
  <button
    type="button"
    class={btn}
    title="Code block"
    aria-label="Code block"
    onclick={() => fire(COMMON_SNIPPETS.codeFence)}
  >
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M8 9l-3 3 3 3M16 9l3 3-3 3" />
    </svg>
  </button>

  <span class="mx-1.5 h-3.5 w-px bg-border"></span>

  <!-- ── Structure ──────────────────────────────────────────────────── -->
  <span bind:this={headingWrap} class="inline-flex">
    <button
      type="button"
      class="{btn} inline-flex items-center gap-0.5 {openMenu === 'heading' ? 'text-fg' : ''}"
      title="Heading"
      aria-haspopup="menu"
      aria-expanded={openMenu === 'heading'}
      onclick={() => toggle('heading')}>H<span class="text-[9px]">▾</span></button
    >
    {#if openMenu === 'heading'}
      <div
        role="menu"
        tabindex="-1"
        use:portal
        bind:this={panelEl}
        style={panelStyle}
        class="menu-panel {panel} flex w-max items-center gap-1.5"
      >
        <button type="button" class={chip} onclick={() => fire(COMMON_SNIPPETS.h1)}
          ><span class="font-semibold text-[14px]">H1</span></button
        >
        <button type="button" class={chip} onclick={() => fire(COMMON_SNIPPETS.h2)}
          ><span class="font-semibold text-[13px]">H2</span></button
        >
        <button type="button" class={chip} onclick={() => fire(COMMON_SNIPPETS.h3)}
          ><span class="font-semibold text-[12px]">H3</span></button
        >
      </div>
    {/if}
  </span>
  <button
    type="button"
    class={btn}
    title="Bulleted list"
    aria-label="Bulleted list"
    onclick={() => fire(COMMON_SNIPPETS.bullet)}
  >
    <svg class="h-[15px] w-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <circle cx="5" cy="7" r="1" /><circle cx="5" cy="12" r="1" /><circle cx="5" cy="17" r="1" />
      <path stroke-linecap="round" d="M9 7h11M9 12h11M9 17h11" />
    </svg>
  </button>
  <button
    type="button"
    class={btn}
    title="Numbered list"
    aria-label="Numbered list"
    onclick={() => fire(COMMON_SNIPPETS.ordered)}
  >
    <span class="font-mono text-[11px]">1.</span>
  </button>
  <button type="button" class={btn} title="Quote" onclick={() => fire(COMMON_SNIPPETS.blockquote)}>
    <span class="font-serif text-[15px] leading-none">&rdquo;</span>
  </button>
  <button
    type="button"
    class={btn}
    title="Horizontal rule"
    aria-label="Horizontal rule"
    onclick={() => fire(COMMON_SNIPPETS.hr)}
  >
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
    >
      <path d="M4 12h16" />
    </svg>
  </button>

  <span class="mx-1.5 h-3.5 w-px bg-border"></span>

  <!-- ── Insert blocks ──────────────────────────────────────────────── -->
  <button type="button" class={btn} title="Link" onclick={() => fire(COMMON_SNIPPETS.link)}>
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1" />
    </svg>
  </button>
  <button
    type="button"
    class={btn}
    title="Image"
    aria-label="Image"
    onclick={() => fire(COMMON_SNIPPETS.image)}
  >
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="9" r="1.5" /><path
        d="M21 16l-5-5L5 20"
      />
    </svg>
  </button>
  <button
    type="button"
    class={btn}
    title={caps.tables ? 'Table' : cant('Tables')}
    disabled={!caps.tables}
    aria-label="Table"
    onclick={() => fire(FEATURE_SNIPPETS.table)}
  >
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="3" y="4" width="18" height="16" rx="1" /><path d="M3 10h18M3 15h18M12 4v16" />
    </svg>
  </button>
  <button
    type="button"
    class={btn}
    title={caps.taskLists ? 'Task list' : cant('Task lists')}
    disabled={!caps.taskLists}
    aria-label="Task list"
    onclick={() => fire(FEATURE_SNIPPETS.taskList)}
  >
    <svg
      class="h-[15px] w-[15px]"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <rect x="3" y="3" width="8" height="8" rx="1.5" /><path
        d="M5 7l1.5 1.5L9 6M14 7h7M14 17h7"
      /><rect x="3" y="13" width="8" height="8" rx="1.5" />
    </svg>
  </button>
  {#if caps.wikiLinks}
    <button
      type="button"
      class="{btn} font-mono text-[12px]"
      title="Scene wiki-link"
      onclick={() => fire(FEATURE_SNIPPETS.wikiLink)}>{'[[ ]]'}</button
    >
  {/if}

  {#if isSlides}
    <span class="mx-1.5 h-3.5 w-px bg-border"></span>
    <button type="button" class={btn} title="New slide" onclick={() => fire(COMMON_SNIPPETS.slide)}
      >New slide</button
    >
  {/if}

  <span class="mx-1.5 h-3.5 w-px bg-border"></span>

  <!-- ── Insert block, the ONE consolidated block menu (BLOCKS-1) ───────
       Three sections: "For this mode" (mode-affine one-click captures),
       "Everywhere" (universal blocks: capture field, callout/card, logic),
       "Place in this scene" (drop an EXISTING choice / capture inline). Create-
       new above; place-existing below — mirrors the render/logic two-faces model.
       All items are <button>s so Tab traverses the whole panel; Escape / click-
       away close it (shared popoverDismiss, unchanged). -->
  <span bind:this={insertWrap} class="inline-flex">
    <button
      type="button"
      data-tour="insert-block"
      class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium leading-none transition-colors {openMenu ===
      'insert'
        ? 'border-accent/60 bg-accent/15 text-accent-strong'
        : 'border-accent/35 bg-accent/10 text-accent hover:border-accent/60 hover:bg-accent/15 hover:text-accent-strong'}"
      title="Insert a block: a callout, card, logic, a capture, or a choice/capture placed inline"
      aria-haspopup="menu"
      aria-expanded={openMenu === 'insert'}
      onclick={() => toggle('insert')}
    >
      <svg
        class="h-[13px] w-[13px]"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 5v14M5 12h14" />
      </svg>
      Insert block
      <svg
        class="h-3 w-3 text-current opacity-70 transition-transform {openMenu === 'insert'
          ? 'rotate-180'
          : ''}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        aria-hidden="true"
      >
        <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
      </svg>
    </button>
    {#if openMenu === 'insert'}
      <div
        role="menu"
        tabindex="-1"
        use:portal
        bind:this={panelEl}
        style={panelStyle}
        class="menu-panel {panel} flex w-[min(20rem,calc(100vw-2rem))] max-w-[min(20rem,calc(100vw-2rem))] max-h-[min(28rem,calc(100vh-5rem))] flex-col gap-0.5 overflow-y-auto"
      >
        <!-- ── For this mode, mode-affine one-click captures ─────────────
             Hidden entirely when the Mode contributes none (e.g. Slides) — no
             empty header ever renders. -->
        {#if captureBlocks.forMode.length || placementBlocks.length}
          <p class={groupLabel}>For this mode</p>
          {#each captureBlocks.forMode as block (block.id)}
            <button
              type="button"
              class={blockRow}
              disabled={!captureWired(block.id)}
              onclick={() => runCaptureBlock(block.id)}
            >
              <span class="text-[12.5px] font-medium text-fg">{block.label}</span>
              <span class="text-[11px] leading-snug text-fg-faint"
                >shows {block.shows}; does {block.does}</span
              >
            </button>
          {/each}
          {#each placementBlocks as block (block.id)}
            <!-- Placement marker insert (e.g. Video stage): a plain snippet at the
                 caret, always enabled. -->
            <button type="button" class={blockRow} onclick={() => fire(block.snippet)}>
              <span class="text-[12.5px] font-medium text-fg">{block.label}</span>
              <span class="text-[11px] leading-snug text-fg-faint"
                >shows {block.shows}; does {block.does}</span
              >
            </button>
          {/each}
        {/if}

        <!-- ── Everywhere, universal blocks ─────────────────────────────── -->
        <p
          class="{groupLabel} {captureBlocks.forMode.length
            ? 'mt-1 border-t border-border pt-1.5'
            : ''}"
        >
          Everywhere
        </p>
        {#each captureBlocks.everywhere as block (block.id)}
          <button
            type="button"
            class={blockRow}
            disabled={!captureWired(block.id)}
            onclick={() => runCaptureBlock(block.id)}
          >
            <span class="text-[12.5px] font-medium text-fg">{block.label}</span>
            <span class="text-[11px] leading-snug text-fg-faint"
              >shows {block.shows}; does {block.does}</span
            >
          </button>
        {/each}

        {#if caps.callouts}
          <!-- Callout, the tinted-box static construct. Its 4 tones ride WYSIWYG
               pills (each pill IS the callout's rendered look); shows-only. -->
          <div class="px-1 pt-1">
            <div class="flex items-baseline justify-between gap-2">
              <span class="text-[10px] font-semibold uppercase tracking-[0.12em] text-fg-faint"
                >Callout</span
              >
              <span class="text-[10.5px] text-fg-faint">shows a tinted box</span>
            </div>
            <div class="mt-1 flex flex-wrap gap-1">
              {#each CALLOUT_TYPES as type (type)}
                <button
                  type="button"
                  class="rounded-md border border-l-[3px] px-2 py-1 text-[11.5px] font-medium capitalize transition-opacity hover:opacity-80 {CALLOUT_LOOK[
                    type
                  ] ?? CALLOUT_FALLBACK}"
                  title={`{% callout type="${type}" %}`}
                  onclick={() => fire(calloutSnippet(type))}>{type}</button
                >
              {/each}
            </div>
          </div>
          <!-- Card, a bordered surface (the second static construct); shows-only. -->
          <button
            type="button"
            class={blockRow}
            title={'{% card tone="plain" %}'}
            onclick={() => fire(cardSnippet())}
          >
            <span class="text-[12.5px] font-medium text-fg">Card</span>
            <span class="text-[11px] leading-snug text-fg-faint">shows a bordered surface</span>
          </button>
        {/if}

        <!-- Logic, presets → the guided builder OPENS IN THE RIGHT PANEL (Raw is
             the escape hatch). Two faces: SHOWS live/gated text, DOES read/gate. -->
        <p class="{groupLabel} mt-1">Logic</p>
        <button
          type="button"
          class={blockRow}
          title={caps.binding('score')}
          onclick={() => openBuilder({ kind: 'value', selectableKind: false, rawMode: false })}
        >
          <span class="text-[12.5px] font-medium text-fg">Show a value</span>
          <span class="text-[11px] leading-snug text-fg-faint"
            >shows a live value; does read memory</span
          >
        </button>
        <button
          type="button"
          class={blockRow}
          title={caps.ifOpen('…')}
          onclick={() => openBuilder({ kind: 'when', selectableKind: false, rawMode: false })}
        >
          <span class="text-[12.5px] font-medium text-fg">Show text when…</span>
          <span class="text-[11px] leading-snug text-fg-faint"
            >shows text only when a rule holds; does gate content</span
          >
        </button>
        {#if caps.filters}
          <button
            type="button"
            class={blockRow}
            title={caps.filteredBinding('score', 'round')}
            onclick={() => openBuilder({ kind: 'format', selectableKind: false, rawMode: false })}
          >
            <span class="text-[12.5px] font-medium text-fg">Format a value</span>
            <span class="text-[11px] leading-snug text-fg-faint"
              >shows a value rounded, uppercased…; does read memory</span
            >
          </button>
        {/if}
        <button
          type="button"
          class={blockRow}
          onclick={() => openBuilder({ kind: 'value', selectableKind: true, rawMode: false })}
        >
          <span class="text-[12.5px] font-medium text-fg">Logic block builder…</span>
          <span class="text-[11px] leading-snug text-fg-faint">pick the kind in the panel</span>
        </button>
        <button
          type="button"
          class={blockRow}
          title="Type the source yourself: inserted exactly as written"
          onclick={() => openBuilder({ kind: 'value', selectableKind: true, rawMode: true })}
        >
          <span class="text-[12.5px] font-medium text-fg">Raw</span>
          <span class="font-mono text-[11px] text-fg-faint">{'{% … %}'}</span>
        </button>

        <!-- ── Place in this scene, drop an EXISTING choice / capture inline ─
             The marker only RELOCATES where the trusted, inspector-authored
             choice/capture renders; it carries no config (markup-first §7). -->
        <p class="{groupLabel} mt-1 border-t border-border pt-1.5">Place in this scene</p>
        {#if choices.length}
          {#each choices as choice (choice.id)}
            <button
              type="button"
              class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] text-fg-muted transition-colors hover:bg-inset hover:text-fg"
              title={`Insert [${choice.label ?? 'choice'}](choice:${choice.id})`}
              onclick={() => placeChoice(choice.id, choice.label)}
            >
              <svg
                class="h-3.5 w-3.5 flex-none text-accent-strong"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 12h14M13 6l6 6-6 6" />
              </svg>
              <span class="truncate">{choice.label?.trim() || 'Untitled choice'}</span>
            </button>
          {/each}
        {/if}
        {#if inputs.length}
          {#each inputs as input (input.id)}
            <button
              type="button"
              class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] text-fg-muted transition-colors hover:bg-inset hover:text-fg"
              title={`Insert [${input.label ?? 'answer'}](input:${input.id})`}
              onclick={() => placeInput(input.id, input.label)}
            >
              <svg
                class="h-3.5 w-3.5 flex-none text-info/70"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <rect x="3" y="6" width="18" height="12" rx="2" />
                <path stroke-linecap="round" d="M7 12h.01M11 12h6" />
              </svg>
              <span class="truncate">{input.label?.trim() || 'Untitled capture'}</span>
            </button>
          {/each}
        {/if}
        {#if !choices.length && !inputs.length}
          <p class="px-2 py-1.5 text-[11.5px] leading-snug text-fg-faint">
            Nothing to place yet: add a choice or capture, then drop it in the prose.
          </p>
        {/if}
      </div>
    {/if}
  </span>
</div>

<style>
  /* A whisper of motion on open — the same calm entrance as LogicPicker.
     (transform-origin comes from origin-top / origin-bottom per flip side.) */
  .menu-panel {
    animation: menuIn 0.1s ease-out;
  }
  @keyframes menuIn {
    from {
      opacity: 0;
      transform: scale(0.97);
    }
    to {
      opacity: 1;
      transform: scale(1);
    }
  }
</style>
