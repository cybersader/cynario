<script lang="ts">
  // Airy Scene-editor — the rail as it looks in MODEL 2 (DEV-only Phase B
  // prototype behind settings.desktopLayout === 'center-stage'). When the
  // Preview moves to the centre stage the rail stops being a split: it is the
  // Inspector, full height, and nothing else. Same `WorkPane` the panes/split
  // geometries compose, so lens behaviour is identical across all topologies.
  import type { ScenarioNode } from '@/types/scenario';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockSave } from './logicChips';
  import type { LensId } from './sceneLenses';
  import WorkPane from './WorkPane.svelte';

  let {
    node,
    selection = null,
    view = 'inspect',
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
    initialLens?: LensId | null;
    onlenschange?: (_lens: LensId) => void;
    selection?: SceneSelection;
    /** Mobile-only single-region switch (the host owns the tabs). */
    view?: 'inspect' | 'preview';
    onclear?: () => void;
    onselect?: (_sel: SceneSelection) => void;
    oninsert?: (_snippet: string) => void;
    onapply?: (_save: LogicBlockSave) => void;
    onnavigate?: (_sceneId: string) => void;
    onshowmarker?: (_id: string) => { placed: boolean; count: number; index: number };
    onplace?: (_id: string) => void;
    onaddpath?: () => void;
    onrevealcapture?: (_id: string) => { placed: boolean; count: number; index: number };
    onplacecapture?: (_id: string) => void;
    onaddcapture?: () => void;
  } = $props();
</script>

<div
  data-region="work"
  data-inspector-rail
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
