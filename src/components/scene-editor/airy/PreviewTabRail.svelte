<script lang="ts">
  // Airy Scene-editor — MODEL 3 geometry (DEV-only Phase B prototype behind
  // settings.desktopLayout === 'preview-tab'). Composes the SAME two halves as
  // InspectPreview and RightRailSplit — `WorkPane` and `PreviewSection` — but
  // the rail carries a tab strip and shows one of them at full rail height
  // instead of splitting the height between them.
  //
  // Two things the research says a tabbed preview MUST get right, or it loses
  // the comparison for the wrong reasons:
  //   • Both regions stay MOUNTED (hidden, never destroyed). Storybook's
  //     historical tab bugs were state resets; remounting here would also drop
  //     scroll, media playhead, and in-progress region geometry.
  //   • A hidden preview goes stale silently, so edits made while it is away
  //     raise a freshness badge, and a navigation-intent reveal switches to it
  //     and focuses the target (the Chrome DevTools Inspect pattern).
  import type { ScenarioNode } from '@/types/scenario';
  import type { SceneSelection } from '../shared';
  import type { LogicBlockSave } from './logicChips';
  import { requestedLens, type LensId } from './sceneLenses';
  import type { AiryMode } from './InspectPreview.svelte';
  import WorkPane from './WorkPane.svelte';
  import PreviewSection from './PreviewSection.svelte';
  import {
    previewRevealRequest,
    consumeRevealRequest,
    previewUnseenChanges,
    clearPreviewUnseen,
  } from './previewStage';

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

  /** Desktop-only rail tab. Mobile keeps following the host's `view`. */
  let railTab = $state<'inspect' | 'preview'>('preview');

  const unseen = $derived($previewUnseenChanges);

  function showPreview(): void {
    railTab = 'preview';
    clearPreviewUnseen();
  }

  // A navigation-intent request from a lens must not land on a hidden surface.
  $effect(() => {
    const pending = $previewRevealRequest;
    if (!pending) return;
    if (pending.intent !== 'navigation') return;
    consumeRevealRequest();
    showPreview();
  });

  // Selecting something in the Inspector is the one case where the tab should
  // follow the author without being asked: they just pointed at an object.
  $effect(() => {
    if (selection) railTab = 'inspect';
  });

  // The mirror of the Preview reveal: anything that asks for a LENS (⚡ Scene
  // rules, "Edit details" on a region) is navigation intent toward the
  // Inspector, and in this topology the Inspector may be the hidden half.
  // Without this the action would appear to do nothing.
  //
  // SUBSCRIBE rather than read the store in an effect: `PerspectivePanel`
  // consumes the request and immediately sets it back to null, so an effect
  // reading the current value races with that reset and usually loses. A
  // subscription sees the non-null value at the moment it is published.
  $effect(() =>
    requestedLens.subscribe((lens) => {
      if (lens) railTab = 'inspect';
    })
  );
</script>

<div class="flex h-full min-h-0 flex-col" data-preview-tab-rail>
  <!-- Rail tabs — desktop only; the host's Write/Preview/Inspect row already
       owns the narrow widths. -->
  <div class="hidden flex-none items-center gap-4 border-b border-border px-4 lg:flex">
    <button
      type="button"
      onclick={() => (railTab = 'inspect')}
      aria-pressed={railTab === 'inspect'}
      class="-mb-px border-b-2 py-2 text-[11px] font-semibold uppercase tracking-wider transition-colors {railTab ===
      'inspect'
        ? 'border-accent text-fg'
        : 'border-transparent text-fg-faint hover:text-fg-muted'}"
    >
      Inspector
    </button>
    <button
      type="button"
      onclick={showPreview}
      aria-pressed={railTab === 'preview'}
      title={unseen > 0
        ? `${unseen} change${unseen === 1 ? '' : 's'} since you last looked`
        : undefined}
      class="-mb-px flex items-center gap-1.5 border-b-2 py-2 text-[11px] font-semibold uppercase tracking-wider transition-colors {railTab ===
      'preview'
        ? 'border-accent text-fg'
        : 'border-transparent text-fg-faint hover:text-fg-muted'}"
    >
      Preview
      {#if unseen > 0 && railTab !== 'preview'}
        <!-- Freshness cue: a hidden preview drifting from the source is the
             documented failure of every tabbed arrangement. -->
        <span
          class="inline-flex h-1.5 w-1.5 rounded-full bg-accent"
          aria-label="{unseen} unseen changes"
        ></span>
      {/if}
    </button>
  </div>

  <!-- WORK — mobile follows `view`; desktop follows the rail tab. Hidden, never
       unmounted. -->
  <div
    data-region="work"
    class="min-h-0 flex-1 flex-col overflow-hidden {view === 'inspect'
      ? 'flex'
      : 'hidden'} {railTab === 'inspect' ? 'lg:flex' : 'lg:hidden'}"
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

  <!-- PREVIEW — gets the rail's FULL height when its tab is active, which is
       this model's whole argument over the split. -->
  <div
    data-region="preview"
    class="min-h-0 flex-1 flex-col overflow-hidden {view === 'preview'
      ? 'flex'
      : 'hidden'} {railTab === 'preview' ? 'lg:flex' : 'lg:hidden'}"
  >
    <PreviewSection {node} {mode} {view} showLadder />
  </div>
</div>
