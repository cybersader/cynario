<script lang="ts">
  import EditPreviewSwitch from './EditPreviewSwitch.svelte';
  import type { EditPreviewPlacement } from '@/stores/settingsStore';
  // Airy Scene-editor — the PREVIEW half of the right pane (extracted from
  // InspectPreview for the A1 rail split). Owns everything preview-related: the
  // bare "Player preview" header, the R4 "At start" state strip, the persistent
  // `PreviewPane`, and the R4 "Why you see this" trace. Rendered byte-identical
  // to its former inline form; both the `InspectPreview` (panes) and the future
  // `RightRailSplit` geometry containers compose this same section.
  import type { ScenarioNode } from '@/types/scenario';
  import { currentScenario } from '@/stores/scenarioStore';
  import { settings } from '@/stores/settingsStore';
  import PreviewPane from '../PreviewPane.svelte';
  import { lensTraceForNode, type LensVerdict } from '@/lib/runtime/lensTrace';
  import { remediationFor } from './lensRemediation';
  import { portal, popoverPosition, popoverDismiss } from '@/lib/ui/popoverPortal';
  import { revealStateEntry, openComputedDefinition } from '@/stores/lensNavStore';
  import type { AiryMode } from './InspectPreview.svelte';
  import RegionActionMenu from '../../RegionActionMenu.svelte';
  import {
    previewStage,
    clearPreviewUnseen,
    showsAuthoringChrome,
    type PreviewStageState,
  } from './previewStage';

  let {
    node,
    mode = 'decision',
    view = 'preview',
    showLadder = true,
    /**
     * Centre-stage Edit/Preview control (Lab axis). Only the DIRECT centre-stage
     * call site passes these; every wrapper (PreviewTabRail, InspectPreview,
     * RightRailSplit) leaves them undefined and keeps today's behaviour, which is
     * what stops heading behaviour leaking into the other three topologies.
     */
    centerView = null,
    placement = 'mode-bar',
    onCenterView = undefined,
  }: {
    node: ScenarioNode;
    mode?: AiryMode;
    /** Mobile-only single-region switch (the host owns the tabs). */
    view?: 'inspect' | 'preview';
    /**
     * Show the Authoring, Clean, Full ladder in the Preview header. On by
     * default in every topology (owner decision 2026-08-15): without it a
     * layout has no in-editor route to a clean full-size result at all, and
     * Test Scene — the real Player, with play-state semantics — is not that.
     */
    showLadder?: boolean;
    /** Current centre surface, or null when this is not the centre stage. */
    centerView?: 'edit' | 'preview' | null;
    placement?: EditPreviewPlacement;
    onCenterView?: (_next: 'edit' | 'preview') => void;
  } = $props();

  // Only the DIRECT centre-stage call site supplies both a current view and a
  // change callback; a wrapper supplies neither, which is what keeps the
  // placement variants out of preview-tab, panes and split.
  const canSwitch = $derived(centerView !== null && !!onCenterView);

  // The ladder is shared state, not per-container: switching topology must not
  // reset which rung the author was on.
  const stage = $derived($previewStage);

  const LADDER: Array<{ id: PreviewStageState; label: string; title: string }> = [
    {
      id: 'authoring',
      label: 'Authoring',
      title: 'Show region overlays, handles, and draw tools: the stage is the editor',
    },
    {
      id: 'clean',
      label: 'Clean',
      title: 'Render as a player sees it, without authoring overlays: still inside the editor',
    },
  ];

  // Coming back into view clears the unseen-change badge the hiding layouts set.
  $effect(() => {
    if (view === 'preview') clearPreviewUnseen();
  });

  const MODE_LABEL: Record<AiryMode, string> = {
    decision: 'Decision',
    slides: 'Slides',
    quiz: 'Quiz',
    video: 'Video',
    image: 'Image',
    custom: 'Custom',
  };

  // R4 Lens (opt-in behind `settings.lensPreview`, default OFF). When OFF, `lens`
  // is null and NOTHING below renders — the preview is byte-identical. When ON,
  // it surfaces the edit-time state strip + the "why you see this" traces for
  // conditioned choices/branches at the scenario's INITIAL state. These
  // are start-of-scenario values — the preview can't account for mid-play state.
  const lens = $derived(
    $settings.lensPreview && $currentScenario ? lensTraceForNode($currentScenario, node) : null
  );
  const whyVerdicts = $derived(
    lens ? lens.verdicts.filter((v) => v.condition !== undefined || v.why) : []
  );

  // R4 hybrid deep-links — a ∑/computed name routes to its ComputedEditor
  // (openComputedDefinition); a plain var name reveals + edits it in the
  // Explorer (revealStateEntry). Membership in `computed[]` is the ONE test
  // for "is this a ∑ name" (a StateCell already carries `computed`; an
  // operand's bare `vars[]` names need this lookup).
  const computedIds = $derived(new Set(($currentScenario?.computed ?? []).map((c) => c.id)));

  function navigateName(name: string): void {
    if (computedIds.has(name)) openComputedDefinition(name);
    else revealStateEntry(name);
  }

  /** Hover-tip verb for a var-name link — mirrors lensRemediation's tailFor. */
  function revealVerb(v: LensVerdict): 'taken' | 'visible' | 'enabled' {
    if (v.kind === 'branch') return 'taken';
    return v.visible ? 'enabled' : 'visible';
  }

  function nameTitle(name: string, v: LensVerdict): string {
    return computedIds.has(name)
      ? `Edit ${name}'s definition`
      : `Change ${name} in the Explorer to preview this ${revealVerb(v)}`;
  }

  /** Escape a string for embedding as a regex literal. */
  function escapeRegExp(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  interface ExprToken {
    text: string;
    /** Set when this segment IS one of `vars` — the click-target span. */
    name?: string;
  }

  /**
   * Split a rendered operand expression into plain-text segments and named
   * click-target tokens (`input.vars`). Safe (unlike the rung-0 free-text
   * sentence, deliberately left untokenized): `expr` is a MACHINE-GENERATED
   * formula string built only from identifiers matching
   * `[A-Za-z_][A-Za-z0-9_]*` (toIdentifier's grammar), so a `\b`-bounded
   * match against the operand's own known `vars` list can't misfire the way
   * matching a name against free-form author prose could.
   */
  function exprTokens(expr: string, vars: string[]): ExprToken[] {
    if (!vars.length) return [{ text: expr }];
    const alt = [...vars]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join('|');
    const re = new RegExp(`\\b(?:${alt})\\b`, 'g');
    const out: ExprToken[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(expr))) {
      if (m.index > last) out.push({ text: expr.slice(last, m.index) });
      out.push({ text: m[0], name: m[0] });
      last = re.lastIndex;
    }
    if (last < expr.length) out.push({ text: expr.slice(last) });
    return out;
  }

  // R4 hybrid, "why you see this" — rung 0 (plain sentence, at rest) + rung 1
  // (one click reveals the mono trace). One row open at a time, not persisted;
  // a density guard caps rung 0 at 3 rows + a quiet "N more results…" reveal.
  const WHY_CAP = 3;
  let openWhy = $state<string | null>(null);
  let showAllWhy = $state(false);
  const visibleWhy = $derived(showAllWhy ? whyVerdicts : whyVerdicts.slice(0, WHY_CAP));
  const hiddenWhyCount = $derived(Math.max(0, whyVerdicts.length - WHY_CAP));

  function toggleWhy(id: string) {
    openWhy = openWhy === id ? null : id;
  }

  /** Condition truth is labeled separately from the visible/enabled gate outcome. */
  function resultValue(v: LensVerdict): boolean {
    return v.conditionValue ?? (v.visible && v.enabled);
  }

  function statusWord(v: LensVerdict): string {
    if (v.kind === 'branch') return v.enabled ? 'Taken' : 'Not taken';
    if (!v.visible) return 'Hidden';
    return v.enabled ? 'Shown' : 'Disabled';
  }

  /** The rung-0 remediation sentence; falls soft to the plain condition text
   *  when `remediationFor` can't synthesise one (e.g. the `once` verdict, which
   *  has no operand breakdown to point at). */
  function remediationText(v: LensVerdict): string {
    return remediationFor(v) ?? v.condition ?? '';
  }

  // R4, "At start" strip — capped to 6 cells (declaration order); a "+N" chip
  // opens a body-portaled, de-modal popover listing every cell (LogicPicker's
  // shared portal machinery — no bespoke positioning code).
  //
  // PROVENANCE (owner asked 2026-08-05 "where do those come from?"): every cell
  // comes from `buildStateSnapshot` → the SCENARIO's own declarations. A plain
  // cell is a `scenario.variables[]` entry at its `initial` (or the type default
  // when it has none); a ∑ cell is a `scenario.computed[]` entry resolved from
  // those initials by the player's OWN `buildContext`. Nothing here is fixture
  // data, captured input, or per-Scene: the snapshot is scenario-wide and
  // start-of-scenario, so it can't reflect mid-play state. Per project
  // convention the hover title carries the teaching — no baked legend.
  const STRIP_TITLE =
    "This Scenario's own variables at their initial values, plus each ∑ computed value resolved from them. Scenario-wide, not just this Scene: the preview can't account for mid-play state (visits, captured input).";
  // The accessible NAME stays short: a screen reader announces it on entering the
  // group, so the whole teaching sentence would be read out every time. It also
  // must not contain the ∑ glyph — every visible ∑ in this component is
  // `aria-hidden` precisely to keep it out of the accessible name. The teaching
  // lives in the hover title above, which assistive tech can reach on demand.
  const STRIP_ARIA = "At start: this Scenario's variables and computed values";

  /** Hover-tip for a plain variable cell — names its source and where to change it. */
  function varCellTitle(label: string): string {
    return `${label}: a Scenario variable at its initial value. Change it in the Explorer.`;
  }

  /** Hover-tip for a ∑ computed cell — keeps the edit verb, adds provenance. */
  function computedCellTitle(label: string): string {
    return `Edit ${label}'s definition: a ∑ computed value, resolved from the variables at start.`;
  }

  const STRIP_CAP = 6;
  const stateCells = $derived(lens?.state.cells ?? []);
  const cellsById = $derived(new Map(stateCells.map((c) => [c.id, c])));
  const visibleCells = $derived(stateCells.slice(0, STRIP_CAP));
  const overflowCount = $derived(Math.max(0, stateCells.length - STRIP_CAP));

  let stripOpen = $state(false);
  let stripTriggerEl = $state<HTMLButtonElement | undefined>(undefined);
  let stripPanelEl = $state<HTMLElement | undefined>(undefined);
  let stripPanelStyle = $state('');
  let stripOpenUp = $state(false);

  function toggleStrip() {
    if (stripOpen) {
      stripOpen = false;
      return;
    }
    const placement = popoverPosition(stripTriggerEl?.getBoundingClientRect(), {
      maxWidth: 208,
      maxHeight: 240,
      gap: 6,
    });
    stripPanelStyle = placement.style;
    stripOpenUp = placement.openUp;
    stripOpen = true;
  }

  $effect(() => {
    if (!stripOpen) return;
    return popoverDismiss({
      inside: () => [stripTriggerEl, stripPanelEl],
      panel: () => stripPanelEl,
      onDismiss: () => {
        stripOpen = false;
      },
    });
  });

  // Local disclosure state is edit-time only, not persisted — reset it on node
  // navigation so a stale expansion never lingers under a different node.
  $effect(() => {
    node.id;
    openWhy = null;
    showAllWhy = false;
    stripOpen = false;
  });
</script>

<!-- ── PREVIEW, persistent (always on, desktop; fills the rest) ───────────── -->
<svelte:window />

<section
  class="min-h-0 flex-1 flex-col overflow-hidden {view === 'preview' ? 'flex' : 'hidden'} lg:flex"
>
  <!-- Bare header that says what this IS; the hover title carries the teaching
       (mode included) — no baked prose in the interface. -->
  <div
    class="flex flex-none items-center gap-2 border-b border-border bg-inset/60 px-4 py-1.5"
    title="How this Scene renders to a player: {MODE_LABEL[mode]} Mode"
  >
    <!-- Edit/Preview placement (Lab axis, centre-stage only). `mode-bar` and
           `keyboard-only` leave this a plain label; `surface-header` puts the
           switch beside it; `heading-control` makes the heading itself the
           control. The heading-as-control variant carries the owner's own
           caveat — "not sure how you would signal that visually" — so it gets an
           underline-on-hover, a pointer cursor and a title, which is the most a
           heading can do without becoming a button in disguise. -->
    {#if canSwitch && placement === 'heading-control'}
      <button
        type="button"
        onclick={() => onCenterView?.(centerView === 'preview' ? 'edit' : 'preview')}
        class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint cursor-pointer rounded underline-offset-4 transition-colors hover:text-fg hover:underline focus-visible:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        title="Switch between the source and the player preview">Player preview</button
      >
    {:else}
      <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
        >Player preview</span
      >
    {/if}
    {#if canSwitch && placement === 'surface-header'}
      <EditPreviewSwitch view={centerView ?? 'edit'} onchange={(v) => onCenterView?.(v)} compact />
    {/if}
    {#if showLadder}
      <!-- The ladder: Authoring → Clean → Full on ONE mounted stage. "Maximize"
           is not "clean output" — a stage that still shows vertices and draw
           cursors is not what a player sees, so the rungs are explicit rather
           than one preview toggle. Test Scene remains the real Player. -->
      <div
        class="ml-auto flex items-center gap-0.5 rounded-md bg-surface p-0.5"
        role="group"
        aria-label="Preview detail"
      >
        {#each LADDER as rung (rung.id)}
          <button
            type="button"
            onclick={() => previewStage.set(rung.id)}
            aria-pressed={stage === rung.id}
            title={rung.title}
            class="rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider transition-colors {stage ===
            rung.id
              ? 'bg-accent/10 text-accent'
              : 'text-fg-faint hover:text-fg-muted'}"
          >
            {rung.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>
  {#if lens}
    <!-- R4, edit-time state strip — INITIAL values (var + ∑ computed). The
         hover title carries BOTH the provenance (the Scenario's own variables /
         computed values) and the honesty (start-of-scenario, not live play);
         no baked legend in the surface. Every cell repeats its own source on
         hover, so the answer is one hover away wherever the pointer lands. -->
    <div
      role="group"
      aria-label={STRIP_ARIA}
      class="flex flex-none flex-wrap items-center gap-1.5 border-b border-border px-4 py-1.5"
      title={STRIP_TITLE}
    >
      <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint">At start</span>
      {#each visibleCells as c (c.id)}
        {#if c.computed}
          <button
            type="button"
            class="group inline-flex items-center gap-1 rounded-md bg-inset px-1.5 py-0.5 text-[11px] transition-colors hover:bg-fg/[0.05]"
            title={computedCellTitle(c.label)}
            onclick={() => openComputedDefinition(c.id)}
          >
            <span class="font-mono leading-none text-warning" aria-hidden="true">∑</span>
            <span
              class="text-fg-muted transition-colors group-hover:text-accent group-hover:underline"
              >{c.label}</span
            >
            <span class="font-mono text-fg transition-colors group-hover:text-accent"
              >{c.display}</span
            >
          </button>
        {:else}
          <span
            class="inline-flex items-center gap-1 rounded-md bg-inset px-1.5 py-0.5 text-[11px]"
            title={varCellTitle(c.label)}
          >
            <span class="text-fg-muted">{c.label}</span>
            <span class="font-mono text-fg">{c.display}</span>
          </span>
        {/if}
      {/each}
      {#if overflowCount > 0}
        <button
          type="button"
          bind:this={stripTriggerEl}
          class="inline-flex items-center gap-1 rounded-md bg-inset px-1.5 py-0.5 text-[11px] text-fg-faint transition-colors hover:text-fg-muted"
          aria-expanded={stripOpen}
          aria-label="{overflowCount} more values at start"
          title="{overflowCount} more values at start: show every variable and ∑ computed value"
          onclick={toggleStrip}
        >
          +{overflowCount}
        </button>
        {#if stripOpen}
          <div
            use:portal
            bind:this={stripPanelEl}
            style={stripPanelStyle}
            class="fixed z-50 flex w-52 max-h-60 flex-col gap-0.5 overflow-auto rounded-lg border border-border bg-surface p-2 shadow-lg {stripOpenUp
              ? 'origin-bottom'
              : 'origin-top'}"
          >
            {#each stateCells as c (c.id)}
              {#if c.computed}
                <button
                  type="button"
                  class="group flex w-full items-center gap-1 rounded px-1 py-0.5 text-left text-[11px] transition-colors hover:bg-fg/[0.05]"
                  title={computedCellTitle(c.label)}
                  onclick={() => openComputedDefinition(c.id)}
                >
                  <span class="font-mono leading-none text-warning" aria-hidden="true">∑</span>
                  <span
                    class="min-w-0 flex-1 truncate text-fg-muted transition-colors group-hover:text-accent group-hover:underline"
                    >{c.label}</span
                  >
                  <span
                    class="flex-none font-mono text-fg transition-colors group-hover:text-accent"
                    >{c.display}</span
                  >
                </button>
              {:else}
                <div
                  class="flex items-center gap-1 rounded px-1 py-0.5 text-[11px]"
                  title={varCellTitle(c.label)}
                >
                  <span class="min-w-0 flex-1 truncate text-fg-muted">{c.label}</span>
                  <span class="flex-none font-mono text-fg">{c.display}</span>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      {/if}
      {#if !lens.state.cells.length}
        <span class="text-[11px] text-fg-faint">No state yet.</span>
      {/if}
    </div>
  {/if}
  <!-- FIGURE/GROUND — the rendered result sits as a bounded island on a
       contrasting pasteboard, the way a canvas/artboard does in design tools.
       Labels alone do not separate two surfaces that look alike (Premiere's
       near-identical Source/Program monitors are the cautionary case), so the
       Preview gets a backdrop no ordinary control surface uses. -->
  <div
    class="min-h-0 flex-1 overflow-hidden bg-inset/40 p-2 {showsAuthoringChrome(stage)
      ? ''
      : 'preview-clean'}"
    data-preview-stage={stage}
  >
    <div
      class="h-full min-h-0 overflow-hidden rounded-lg border border-border bg-surface shadow-sm"
    >
      <PreviewPane nodeId={node.id} {stage} />
    </div>
  </div>
  {#if lens && whyVerdicts.length}
    <!-- R4, "why you see this" — the GLASS Lens. Condition results at the
         current (initial) state, with remediation for blocked choices/branches;
         the trace itself is the teaching, so no explanatory prose around it. -->
    <div class="flex-none border-t border-border px-4 py-2">
      <span class="text-[10px] font-semibold uppercase tracking-wider text-fg-faint"
        >Why you see this <span class="text-fg-faint tabular-nums">({whyVerdicts.length})</span
        ></span
      >
      <ul class="mt-1 flex flex-col gap-0.5">
        {#each visibleWhy as v (v.id)}
          <li>
            <button
              type="button"
              class="flex w-full items-start gap-1.5 rounded-md px-1 py-0.5 text-left text-[11px] leading-snug transition-colors hover:bg-inset"
              aria-expanded={openWhy === v.id}
              onclick={() => toggleWhy(v.id)}
            >
              <svg
                class="mt-0.5 h-3 w-3 flex-none text-fg-faint transition-transform {openWhy === v.id
                  ? 'rotate-90'
                  : ''}"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                aria-hidden="true"
              >
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
              </svg>
              <span
                data-lens-result={v.id}
                class="inline-flex flex-none rounded-full px-1.5 py-0.5 font-medium {resultValue(v)
                  ? 'bg-success/10 text-success'
                  : 'bg-failure/10 text-failure'}">{resultValue(v) ? 'true' : 'false'}</span
              >
              <span class="min-w-0 flex-1">
                <span class="font-medium text-fg-muted">{statusWord(v)}</span>
                <span
                  class="inline-block max-w-[55%] truncate align-bottom text-fg-muted"
                  title={v.label}>{v.label}</span
                >
                {#if remediationText(v)}
                  <span class="text-fg-faint">: {remediationText(v)}</span>
                {/if}
              </span>
            </button>
            {#if openWhy === v.id}
              <div
                class="ml-1 mt-1 flex flex-col gap-0.5 border-l border-border pl-3 font-mono text-[11px]"
              >
                <div class="text-fg-muted">{v.why ?? v.condition}</div>
                {#each v.inputs as input, i (i)}
                  <div class="flex items-baseline gap-1">
                    <span class="text-fg-muted">
                      {#each exprTokens(input.expr, input.vars) as tok, ti (ti)}
                        {#if tok.name}
                          {@const name = tok.name}
                          <button
                            type="button"
                            class="font-mono text-fg-muted transition-colors hover:text-accent hover:underline"
                            title={nameTitle(name, v)}
                            onclick={() => navigateName(name)}>{tok.text}</button
                          >
                        {:else}{tok.text}{/if}
                      {/each}
                    </span>
                    <span class="flex-1 border-b border-dotted border-border/60"></span>
                    <span class="text-fg-faint">=</span>
                    <span class={input.truthy === false ? 'text-failure' : 'text-fg-muted'}
                      >{input.display}</span
                    >
                  </div>
                  {#each input.vars as name (name)}
                    {@const cell = cellsById.get(name)}
                    {#if cell}
                      <div class="pl-2 text-fg-faint" data-lens-read={name}>
                        {name} = {cell.display}
                      </div>
                    {/if}
                  {/each}
                {/each}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
      {#if hiddenWhyCount > 0 && !showAllWhy}
        <button
          type="button"
          class="mt-1 text-[11px] text-fg-faint transition-colors hover:text-fg-muted"
          onclick={() => (showAllWhy = true)}
        >
          {hiddenWhyCount} more results…
        </button>
      {/if}
    </div>
  {/if}
</section>

<RegionActionMenu />
