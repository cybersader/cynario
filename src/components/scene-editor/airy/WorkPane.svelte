<script lang="ts">
  // Airy Scene-editor — the WORK half of the right pane. SELECTION-DRIVEN, but no
  // longer a PANEL HIJACK: `PerspectivePanel` owns the whole work region now —
  // the base lens strip PLUS the transient editor tab a selection opens (the
  // logic-block builder / computed editor / scoped choice-scene rules all ride
  // inside that one strip). The parent shell owns track allocation; this component
  // fills and scrolls within that stable work track and threads the host callbacks
  // straight through. The old ‹ back panel-head is GONE — the tabs are the
  // navigation now (dd-2026-07-07 §4, revised, thrice-confirmed owner feedback:
  // a takeover that replaces the panel is a jarring context switch).
  import type { ScenarioNode } from '@/types/scenario';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockSave } from './logicChips';
  import type { LensId } from './sceneLenses';
  import PerspectivePanel from './PerspectivePanel.svelte';

  let {
    node,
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
    /** Restored lens passed into the existing PerspectivePanel state. */
    initialLens?: LensId | null;
    /** Write-through notification from the existing PerspectivePanel state. */
    onlenschange?: (_lens: LensId) => void;
    /** What the work pane is bound to; null = the base lens strip only. */
    selection?: SceneSelection;
    /** Mobile-only single-region switch (the host owns the tabs). */
    view?: 'inspect' | 'preview';
    /** × / save / cancel on the transient editor tab — clears the selection. */
    onclear?: () => void;
    /** A Paths-lens row was clicked — open that choice's definition editor. */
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

<!-- ── WORK region, selection-driven (mobile: view==='inspect', desktop: always) ──
     The parent allocates the track; this surface fills it without content-sized
     geometry, so opening or growing a lens cannot move the Preview boundary. -->
<section
  class="min-h-0 flex-1 flex-col overflow-hidden border-b border-border {view === 'inspect'
    ? 'flex'
    : 'hidden'} lg:flex"
>
  <PerspectivePanel
    {node}
    {selection}
    {onselect}
    {oninsert}
    {onapply}
    {onnavigate}
    {onclear}
    {onshowmarker}
    {onplace}
    {onaddpath}
    {onrevealcapture}
    {onplacecapture}
    {onaddcapture}
    {initialLens}
    {onlenschange}
  />
</section>
