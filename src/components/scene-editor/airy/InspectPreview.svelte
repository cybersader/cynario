<script module lang="ts">
  // The locked authoring Modes. The canonical
  // registry/type lives in `airy/modes.ts`; this is the shared shape both
  // right-rail pieces type against. Re-exported so the host can
  // `import type { AiryMode } from './InspectPreview.svelte'`.
  export type AiryMode = 'decision' | 'slides' | 'quiz' | 'video' | 'image' | 'custom';
</script>

<script lang="ts">
  // Airy Scene-editor — the RIGHT PANE (P1 / A1 layout). Preview is now a
  // PERSISTENT pane beside the markup source (no longer a tab toggle), and the
  // Inspector is SELECTION-DRIVEN: it only appears for the inspected element (a
  // choice's WHEN/IF/DO, or the Scene rules), riding ABOVE the live preview —
  // never a permanent 4th column.
  //   • Desktop : Inspector shows only while something is selected; Preview is
  //               always on. They stack (Inspector capped, Preview fills).
  //   • Mobile  : the host's Write / Preview / Inspect tabs drive `view`; this
  //               pane shows one region at a time.
  // Calm/airy: hairlines, one accent, no nested boxes.
  //
  // A1 rail extraction: this is now a THIN geometry shell. The two halves live
  // in their own components — `WorkPane` (the selection-driven inspector) and
  // `PreviewSection` (the persistent preview + R4). This shell only owns the
  // stacking geometry and passes props straight through; the future
  // `RightRailSplit` composes the SAME two components under different geometry.
  import type { ScenarioNode } from '@/types/scenario';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockSave } from './logicChips';
  import type { LensId } from './sceneLenses';
  import { isSpatialMode } from './modes';
  import WorkPane from './WorkPane.svelte';
  import PreviewSection from './PreviewSection.svelte';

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
    /** R1: a logic-block builder's emitted snippet → the markup caret (host wires it). */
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
</script>

<div class="flex h-full min-h-0 flex-col" data-inspect-preview-shell>
  <!-- The work and preview regions own independent desktop tracks. Lens content
       scrolls inside the work track and cannot push/rescale the preview below. -->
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
  <div
    data-region="preview"
    class="min-h-0 flex-1 flex-col overflow-hidden {view === 'preview'
      ? 'flex'
      : 'hidden'} lg:flex {isSpatialMode(mode)
      ? 'lg:h-[65%]'
      : 'lg:h-[40%]'} lg:min-h-[180px] lg:flex-none"
  >
    <PreviewSection {node} {mode} {view} />
  </div>
</div>
