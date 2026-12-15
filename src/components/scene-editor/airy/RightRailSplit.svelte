<script lang="ts">
  // Airy Scene-editor — the SPLIT right-rail geometry (A2, opt-in behind
  // settings.desktopLayout === 'split'; default stays 'panes'). Composes the
  // SAME two extracted halves as InspectPreview — `WorkPane` (selection-driven
  // editor) and `PreviewSection` (persistent preview) — but under a different
  // geometry: the work pane fills the TOP, a horizontal drag handle sits on the
  // seam, and the preview owns its OWN persisted height track pinned to the
  // BOTTOM. The point: because the preview has its own height, opening a logic
  // block in the work pane can never SHOVE it — the 55% cap that plagued the
  // panes layout is gone here. Same props as InspectPreview (the host branches
  // between the two containers passing identical props).
  //   • Desktop : work pane (flex-1), horizontal handle, preview track
  //               (flex-none, persisted height, collapses to a ~28px peek).
  //   • Mobile  : the host's Write/Preview/Inspect tabs drive `view`; exactly
  //               one region shows and fills — the handle + fixed track are
  //               desktop-only, so the mobile chrome is unchanged from panes.
  import type { ScenarioNode } from '@/types/scenario';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockSave } from './logicChips';
  import type { LensId } from './sceneLenses';
  import type { AiryMode } from './InspectPreview.svelte';
  import { isSpatialMode } from './modes';
  import {
    previewPanel,
    previewMaxHeight,
    clampPanelWidth,
    PREVIEW_MIN,
  } from '@/stores/panelStore';
  import WorkPane from './WorkPane.svelte';
  import PreviewSection from './PreviewSection.svelte';
  import PanelResizeHandle from './PanelResizeHandle.svelte';

  let {
    node,
    mode = 'decision',
    selection = null,
    view = 'preview',
    onclear,
    onselect,
    oninsert,
    onapply,
    onnavigate,
    onshowmarker,
    onplace,
    onaddpath,
    onrevealcapture,
    onplacecapture,
    onaddcapture,
    initialLens = null,
    onlenschange,
  }: {
    node: ScenarioNode;
    mode?: AiryMode;
    /** Restored lens passed through to the existing PerspectivePanel state. */
    initialLens?: LensId | null;
    /** Write-through notification from the existing PerspectivePanel state. */
    onlenschange?: (_lens: LensId) => void;
    /** What the Inspector is bound to; null = just the persistent Preview. */
    selection?: SceneSelection;
    /** Mobile-only single-region switch (the host owns the tabs). */
    view?: 'inspect' | 'preview';
    /** Deselect — collapses the Inspector back to Preview-only. */
    onclear?: () => void;
    /** A Paths-lens row was clicked — open that choice's definition takeover. */
    onselect?: (_sel: SceneSelection) => void;
    /** R1: a logic-block builder's emitted snippet → the markup caret. */
    oninsert?: (_snippet: string) => void;
    /** R2: a chip-click EDIT was saved — the host rewrites the token's span. */
    onapply?: (_save: LogicBlockSave) => void;
    /** R3: a References row was clicked — the host switches to that Scene. */
    onnavigate?: (_sceneId: string) => void;
    /** "Show me where this is clickable" — reveal + flash a choice's placement(s). */
    onshowmarker?: (_id: string) => { placed: boolean; count: number; index: number };
    /** Place an EXISTING choice's marker inline as one undoable step (Paths lens). */
    onplace?: (_id: string) => void;
    /** Add a path AND place its marker together as one undoable step (Paths lens). */
    onaddpath?: () => void;
    /** Reveal + flash a PLACED capture's `[…](input:id)` marker (Paths lens). */
    onrevealcapture?: (_id: string) => { placed: boolean; count: number; index: number };
    /** Place an EXISTING capture's marker inline as one undoable step (Paths lens). */
    onplacecapture?: (_id: string) => void;
    /** Add a capture AND place its marker together as one undoable step (Paths lens). */
    onaddcapture?: () => void;
  } = $props();

  // ── the preview's own persisted HEIGHT track (desktop lg:+ only) ───────────
  // `previewPanel.width` doubles as height, `collapsed` as the peek state. The
  // height is restored from the store and clamped against the LIVE aside height
  // (mirrors AiryEditor's aside-WIDTH pattern, one axis over). Mobile ignores it.
  let rootEl = $state<HTMLDivElement>();
  let previewEl = $state<HTMLElement>();
  let previewHeight = $state<number | null>(null);
  let previewCollapsed = $derived($previewPanel.collapsed);

  function previewMax(): number {
    return previewMaxHeight(rootEl?.clientHeight ?? 0);
  }
  function measurePreview(): number {
    return previewEl?.getBoundingClientRect().height ?? PREVIEW_MIN;
  }
  $effect(() => {
    const stored = $previewPanel.width;
    previewHeight = stored === null ? null : clampPanelWidth(stored, PREVIEW_MIN, previewMax());
  });
</script>

<div bind:this={rootEl} class="flex h-full min-h-0 flex-col">
  <!-- WORK region — fills the top; on mobile it is the Inspect view (view-gated
       to match WorkPane's own visibility so an empty flex child never steals
       half the mobile height). -->
  <div
    data-region="work"
    class="min-h-0 flex-1 flex-col overflow-hidden {view === 'inspect' ? 'flex' : 'hidden'} lg:flex"
  >
    <WorkPane
      {node}
      {selection}
      {view}
      {onclear}
      {onselect}
      {oninsert}
      {onapply}
      {onnavigate}
      {onshowmarker}
      {onplace}
      {onaddpath}
      {onrevealcapture}
      {onplacecapture}
      {onaddcapture}
      {initialLens}
      {onlenschange}
    />
  </div>

  <!-- horizontal seam — desktop only, and only while the preview is expanded -->
  {#if !previewCollapsed}
    <PanelResizeHandle
      class="hidden lg:block"
      orientation="horizontal"
      label="Resize the preview"
      side="right"
      min={PREVIEW_MIN}
      max={previewMax}
      value={previewHeight}
      measure={measurePreview}
      onresize={(px) => (previewHeight = px)}
      oncommit={(px) => previewPanel.setWidth(px)}
      onreset={() => previewPanel.setWidth(null)}
      oncollapse={() => previewPanel.setCollapsed(true)}
      collapseLabel="Collapse the preview"
    />
  {/if}

  <!-- PREVIEW region — mobile fills (Preview view); desktop is a flex-none track
       at its own persisted height (or the ~28px peek strip when collapsed). The
       preview is ALWAYS in the flow: opening a logic block above cannot shove
       it. -->
  <div
    bind:this={previewEl}
    data-region="preview"
    style:--preview-h={previewHeight !== null && !previewCollapsed
      ? `${previewHeight}px`
      : undefined}
    class="min-h-0 flex-col overflow-hidden {view === 'preview'
      ? 'flex'
      : 'hidden'} flex-1 lg:flex lg:flex-none {previewCollapsed
      ? 'lg:h-7'
      : isSpatialMode(mode)
        ? 'lg:h-[var(--preview-h,65%)] lg:min-h-[180px]'
        : 'lg:h-[var(--preview-h,40%)] lg:min-h-[180px]'}"
  >
    <!-- full preview — mobile always; desktop only while expanded -->
    <div class="min-h-0 flex-1 flex-col {previewCollapsed ? 'flex lg:hidden' : 'flex'}">
      <PreviewSection {node} {mode} {view} />
    </div>
    {#if previewCollapsed}
      <!-- ~28px labeled peek strip (desktop only): one expand affordance -->
      <button
        type="button"
        aria-label="Expand the preview"
        title="Expand the preview"
        onclick={() => previewPanel.setCollapsed(false)}
        class="hidden h-7 flex-none items-center gap-2 border-t border-border px-4 text-fg-faint transition-colors hover:text-fg lg:flex"
      >
        <svg
          class="h-3.5 w-3.5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />
        </svg>
        <span class="text-[10px] font-semibold uppercase tracking-wider">Preview</span>
      </button>
    {/if}
  </div>
</div>
