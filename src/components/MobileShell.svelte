<script lang="ts">
  // The phone shell (dd-2026-07-12 mobile beginning-page design review) —
  // supersedes `MobileLiteReader.svelte` (v1: "reader with a pencil", too
  // basic per the owner's first real phone session — couldn't rename the
  // scenario or "Start", "Play Again" was a dead end, low discoverability).
  // An experimental phone-flow foundation: bottom tabs (Scenes, Write, Play,
  // More), data-driven from `lib/mobile/tabs.ts` so the tab SET stays
  // changeable pending the owner's confirmation. These are live A/B surfaces,
  // not a finished mobile-authoring claim; M5 still needs substantial dedicated
  // touch, density, keyboard, and real-device work.
  //
  // Scenes tab renders one of THREE live landing variants
  // (settings.mobileLandingVariant) for the owner to A/B on a real phone and
  // pick a direction from — see MobileLanding{Notebook,Cards,Outline}.svelte.
  //
  // Mobile flow round 2 (dd-2026-07-12): fills in the two surfaces this shell
  // left thin — Play (now real chrome: progress hint, restart, jump-to-edit)
  // and More (reorganized into thumb-reach groups, gains presence identity +
  // Settings + Share entries) — plus the honest live-session posture: opening
  // a compact invite or legacy `.live` snapshot handoff lands on Play with
  // real presence visible.
  import { onMount, tick } from 'svelte';
  import {
    currentScenario,
    addNode as addScenarioNode,
    addOutput,
    connectOutput,
    updateNodeData,
    updateOutput,
    save,
  } from '@/stores/scenarioStore';
  import {
    settings,
    updateSetting,
    mobileLandingVariantLabels,
    mobileSceneDetailVariantLabels,
    mobileEditorToolbarLabels,
    mobileScenesSurfaceLabels,
    mobileExploreVariantLabels,
  } from '@/stores/settingsStore';
  import type {
    MobileLandingVariant,
    MobileSceneDetailVariant,
    MobileEditorToolbar,
    MobileScenesSurface,
    MobileExploreVariant,
  } from '@/stores/settingsStore';
  import { getNodeOutputs, type Output, type ScenarioNode } from '@/types/scenario';
  import { buildNodeNeighbors, type SceneNeighbors } from '@/lib/mobile/sceneRows';
  import { uuid } from '@/lib/uuid';
  import { MOBILE_TABS, type MobileTabId } from '@/lib/mobile/tabs';
  import { liveSessionStatus, liveSessionPeerCount } from '@/lib/p2p/liveSession';
  import ScenarioPlayer from './ScenarioPlayer.svelte';
  import ParticipantDisplayControl from './ParticipantDisplayControl.svelte';
  import { inferSceneMode } from './scene-editor/airy/modes';
  import MobileLandingNotebook from './mobile/MobileLandingNotebook.svelte';
  import MobileLandingCards from './mobile/MobileLandingCards.svelte';
  import MobileLandingOutline from './mobile/MobileLandingOutline.svelte';
  import MobileSceneRadial from './mobile/MobileSceneRadial.svelte';
  import MobileSceneThread from './mobile/MobileSceneThread.svelte';
  import MobileSceneChecklist from './mobile/MobileSceneChecklist.svelte';
  import MobileWriteEditor from './mobile/MobileWriteEditor.svelte';
  import MobileExploreLibrary from './mobile/MobileExploreLibrary.svelte';
  import MobileExploreGrouped from './mobile/MobileExploreGrouped.svelte';
  import MobileExploreTimeline from './mobile/MobileExploreTimeline.svelte';
  import AvatarStack from './AvatarStack.svelte';
  import ShareModal from './ShareModal.svelte';
  import { flushPendingSupportDocuments } from '@/lib/supportDocumentFlush';

  interface Props {
    onNavigateScenarioHome: () => void;
    onOpenSettings: (opener: HTMLElement) => void;
    referencePinned?: boolean;
    inert?: boolean;
  }

  let { onNavigateScenarioHome, onOpenSettings, referencePinned = false, inert }: Props = $props();

  // A compact (`#liveCapability=`) or legacy (`#roomKey=`) handoff is handled
  // by ScenarioBuilder's onMount (it strips the fragment and calls
  // `joinLiveSession` regardless of Lite/Full mode). This shell only needs to
  // know the query
  // param was present so it lands the viewer on Play — the honest "you were
  // invited to watch/collaborate live" landing — instead of the ordinary
  // Scenes default. Read-only; never mutates the URL itself.
  let activeTab = $state<MobileTabId>('scenes');
  onMount(() => {
    const isLiveJoin = new URLSearchParams(window.location.search).get('live') === '1';
    if (isLiveJoin) activeTab = 'play';
  });
  let selectedNodeId = $state<string | null>(null);
  // Write tab has two sub-views once a scene is open: 'detail' (the
  // scene-detail exploration — the default "explode a scene" landing) and
  // 'edit' (the real content/choice-label editor). Reset to 'detail' whenever
  // the open scene changes, below.
  let sceneWriteView = $state<'detail' | 'edit'>('detail');

  const node = $derived<ScenarioNode | null>(
    $currentScenario?.nodes.find((n) => n.id === selectedNodeId) ?? null
  );
  const outputs = $derived<Output[]>(node ? getNodeOutputs(node) : []);
  const neighbors = $derived<SceneNeighbors>(
    node ? buildNodeNeighbors($currentScenario, node.id) : { incoming: [], outgoing: [] }
  );

  export async function openReferenceScene(fallbackId: string) {
    openScene(node?.id ?? fallbackId);
    await tick();
    sceneWriteView = 'edit';
  }

  function openScene(id: string) {
    selectedNodeId = id;
    activeTab = 'write';
  }

  /**
   * Real "+ New scene" — used by all three landing variants. When `fromNodeId`
   * is given (the Outline variant's inline per-row affordance), it genuinely
   * WIRES the new scene as a path off that scene (addOutput + connectOutput) —
   * never a decorative plus that claims to connect but doesn't.
   */
  function createScene(fromNodeId?: string): void {
    const newNode: ScenarioNode = {
      id: uuid(),
      type: 'node',
      position: { x: 250, y: ($currentScenario?.nodes.length ?? 0) * 120 + 100 },
      data: { title: 'New scene', content: '', outputs: [] },
    };
    addScenarioNode(newNode);
    if (fromNodeId) {
      const output = addOutput(fromNodeId, { label: 'Continue' });
      connectOutput(fromNodeId, output.id, newNode.id);
    }
    openScene(newNode.id);
  }

  /**
   * Scene-detail linking, take 1 (radial/thread variants): an EXISTING
   * unconnected output gets a brand-new scene created and wired to it
   * instantly — no intermediate picker. Hops into the new scene immediately
   * (same "go there now" feedback as `createScene`).
   */
  function linkNewScene(outputId: string): void {
    if (!node) return;
    const newNode: ScenarioNode = {
      id: uuid(),
      type: 'node',
      position: { x: 250, y: ($currentScenario?.nodes.length ?? 0) * 120 + 100 },
      data: { title: 'New scene', content: '', outputs: [] },
    };
    addScenarioNode(newNode);
    connectOutput(node.id, outputId, newNode.id);
    openScene(newNode.id);
  }

  /**
   * Scene-detail linking, take 2 (checklist variant): an EXISTING unconnected
   * output gets wired to an EXISTING other scene, chosen from
   * MobilePickTargetSheet. Stays on the current scene so the now-connected
   * status is the visible confirmation.
   */
  function linkExistingScene(outputId: string, targetId: string): void {
    if (!node) return;
    connectOutput(node.id, outputId, targetId);
  }

  // Write tab — draft state mirrors MobileLiteReader v1's edit-sheet model,
  // now living as a persistent tab instead of a bottom sheet.
  let draftContent = $state('');
  let draftLabels = $state<Record<string, string>>({});
  let draftForNodeId = $state<string | null>(null);

  $effect(() => {
    if (node && node.id !== draftForNodeId) {
      draftContent = node.data.content ?? '';
      const seed: Record<string, string> = {};
      for (const o of getNodeOutputs(node)) seed[o.id] = o.label ?? '';
      draftLabels = seed;
      draftForNodeId = node.id;
      sceneWriteView = 'detail';
    }
  });

  function commitContent(v: string) {
    draftContent = v;
    if (!node) return;
    if (v !== (node.data.content ?? '')) updateNodeData(node.id, { content: v });
  }

  function commitLabel(outputId: string, v: string) {
    draftLabels = { ...draftLabels, [outputId]: v };
    if (!node) return;
    const current = outputs.find((o) => o.id === outputId);
    if (current && v !== (current.label ?? '')) updateOutput(node.id, outputId, { label: v });
  }

  const VARIANTS: MobileLandingVariant[] = ['a', 'b', 'c'];
  const SCENE_DETAIL_VARIANTS: MobileSceneDetailVariant[] = ['radial', 'thread', 'checklist'];
  const EDITOR_TOOLBAR_VARIANTS: MobileEditorToolbar[] = ['minimal', 'labeled'];
  const SCENES_SURFACE_VARIANTS: MobileScenesSurface[] = ['landing', 'explore'];
  const EXPLORE_VARIANTS: MobileExploreVariant[] = ['library', 'grouped', 'timeline'];

  // Play tab (mobile flow round 2) — the embedded `ScenarioPlayer` instance
  // (for the imperative Restart affordance) + the progress hint it reports.
  let playerRef = $state<{ restart: () => void } | undefined>();
  let playProgress = $state<{ title: string; percent: number; isComplete: boolean } | null>(null);
  const activePlayMode = $derived(node ? (node.data.sceneMode ?? inferSceneMode(node)) : null);

  // More tab (mobile flow round 2) — the two full-surface reuses: the SAME
  // Settings panel + Share modal the desktop toolbar opens (`ScenarioBuilder`
  // `showSettings`/`showShareModal`), re-presented as phone sheets so nothing
  // in More invents a second settings/share surface.
  let showShareModal = $state(false);
  let focusedShareParticipantId = $state<string | null>(null);

  function openShare(participantId: string | null = null) {
    if (!flushPendingSupportDocuments()) return;
    focusedShareParticipantId = participantId;
    showShareModal = true;
  }

  function closeShare() {
    showShareModal = false;
    focusedShareParticipantId = null;
  }
</script>

<div class="flex h-full flex-col" {inert}>
  <div class="min-h-0 flex-1 overflow-hidden" class:pb-14={referencePinned}>
    {#if activeTab === 'scenes'}
      {#if $settings.mobileScenesSurface === 'explore'}
        {#if $settings.mobileExploreVariant === 'grouped'}
          <MobileExploreGrouped scenario={$currentScenario} onSelectScene={openScene} />
        {:else if $settings.mobileExploreVariant === 'timeline'}
          <MobileExploreTimeline scenario={$currentScenario} onSelectScene={openScene} />
        {:else}
          <MobileExploreLibrary scenario={$currentScenario} onSelectScene={openScene} />
        {/if}
      {:else if $settings.mobileLandingVariant === 'b'}
        <MobileLandingCards onSelectScene={openScene} onCreateScene={createScene} />
      {:else if $settings.mobileLandingVariant === 'c'}
        <MobileLandingOutline onSelectScene={openScene} onCreateScene={createScene} />
      {:else}
        <MobileLandingNotebook onSelectScene={openScene} onCreateScene={createScene} />
      {/if}
    {:else if activeTab === 'write'}
      {#if node}
        {#if sceneWriteView === 'edit'}
          <MobileWriteEditor
            {node}
            {outputs}
            {draftContent}
            {draftLabels}
            onBack={() => (sceneWriteView = 'detail')}
            onContentChange={commitContent}
            onLabelChange={commitLabel}
            onSave={() => flushPendingSupportDocuments() && save()}
          />
        {:else if $settings.mobileSceneDetailVariant === 'thread'}
          <MobileSceneThread
            {node}
            {neighbors}
            onNavigate={(id) => (selectedNodeId = id)}
            onEdit={() => (sceneWriteView = 'edit')}
            onCreateScene={createScene}
            onLinkNew={linkNewScene}
          />
        {:else if $settings.mobileSceneDetailVariant === 'checklist'}
          <MobileSceneChecklist
            {node}
            scenario={$currentScenario}
            {neighbors}
            onNavigate={(id) => (selectedNodeId = id)}
            onEdit={() => (sceneWriteView = 'edit')}
            onCreateScene={createScene}
            onLinkNew={linkNewScene}
            onLinkExisting={linkExistingScene}
          />
        {:else}
          <MobileSceneRadial
            {node}
            {neighbors}
            onNavigate={(id) => (selectedNodeId = id)}
            onEdit={() => (sceneWriteView = 'edit')}
            onCreateScene={createScene}
            onLinkNew={linkNewScene}
          />
        {/if}
      {:else}
        <div class="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <p class="text-sm text-fg-muted">Tap a scene in Scenes to write it.</p>
          <button
            type="button"
            onclick={() => (activeTab = 'scenes')}
            class="min-h-[44px] rounded-lg border border-border-strong px-4 text-sm font-medium text-fg hover:bg-surface-2"
          >
            Go to Scenes
          </button>
        </div>
      {/if}
    {:else if activeTab === 'play'}
      <div class="flex h-full flex-col">
        <!-- Live-session posture (honest, view-first): a `.live` link's join
             genuinely connects on a phone today (ScenarioBuilder's onMount
             calls `joinLiveSession` regardless of Lite/Full mode) — this bar
             surfaces the SAME real presenceStore/liveSession state the
             desktop ShareModal reads, never a simulated one. No mobile
             editing claim here; Play is a watch/consume surface either way. -->
        {#if $liveSessionStatus === 'connected'}
          <div
            class="flex shrink-0 items-center gap-2 border-b border-border bg-surface-2/70 px-3 py-1.5"
          >
            <AvatarStack
              onparticipantclick={(participantId) => openShare(participantId)}
              onoverflowclick={() => openShare()}
            />
            <span class="min-w-0 flex-1 truncate text-xs text-fg-muted">
              {$liveSessionPeerCount > 0
                ? `Watching live with ${$liveSessionPeerCount} other${$liveSessionPeerCount === 1 ? '' : 's'} here`
                : 'Watching live'}
            </span>
          </div>
        {:else if $liveSessionStatus === 'connecting'}
          <div class="shrink-0 border-b border-border px-3 py-1.5 text-xs text-fg-faint">
            Connecting to the live session…
          </div>
        {/if}

        <!-- Phone-right chrome: the current rendered title reported by the
             embedded Player, "jump to editing this scene" (the loop-closer
             instead of a dead-end Play Again), and Restart — reachable at any
             point in the playthrough, not only its end. The compatibility
             progress field remains internal and is deliberately not displayed. -->
        {#if $currentScenario}
          <div class="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-medium text-fg">
                {playProgress?.title ?? $currentScenario.meta.title}
              </p>
            </div>
            <ParticipantDisplayControl activeMode={activePlayMode} />
            <button
              type="button"
              onclick={() => (activeTab = 'write')}
              aria-label="Edit this scene"
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-5 w-5"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                />
              </svg>
            </button>
            <button
              type="button"
              onclick={() => playerRef?.restart()}
              aria-label="Restart"
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-5 w-5"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99"
                />
              </svg>
            </button>
          </div>
        {/if}

        <div class="min-h-0 flex-1 overflow-y-auto">
          {#if $currentScenario}
            <ScenarioPlayer
              bind:this={playerRef}
              embedded
              liveScenario={$currentScenario}
              onNodeChange={(id) => (selectedNodeId = id)}
              onProgress={(info) => (playProgress = info)}
            />
          {:else}
            <div class="flex h-full items-center justify-center">
              <div class="animate-pulse text-fg-faint">Loading…</div>
            </div>
          {/if}
        </div>
      </div>
    {:else if activeTab === 'more'}
      <div class="flex h-full flex-col gap-6 overflow-y-auto px-4 py-5">
        <!-- You — presence identity at a glance (the same real
             displayName/avatarColor a live session's peers will see, and
             AvatarStack's local circle). Tap opens Settings, where the
             name/color actually live — one identity editor, not two. -->
        <button
          type="button"
          onclick={(event) => onOpenSettings(event.currentTarget)}
          class="flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-border-strong px-3 text-left hover:bg-surface-2"
        >
          <span
            class="grid h-10 w-10 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
            style="background-color: {$settings.avatarColor};"
          >
            {($settings.displayName.trim() || 'You').slice(0, 2).toUpperCase()}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-fg">
              {$settings.displayName.trim() || 'You'}
            </span>
            <span class="block text-xs text-fg-faint">Tap to edit your name &amp; color</span>
          </span>
          <svg
            class="h-4 w-4 shrink-0 text-fg-faint"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </button>

        <!-- App — the everyday, thumb-reach actions. -->
        <div class="space-y-2">
          {#if $currentScenario}
            <button
              type="button"
              onclick={onNavigateScenarioHome}
              class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border-strong px-3 text-left text-fg hover:bg-surface-2"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                class="h-5 w-5 shrink-0 text-fg-muted"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M3 11.5 12 4l9 7.5M5.5 10v10h13V10M9 20v-6h6v6"
                />
              </svg>
              <span class="text-sm font-medium">Scenario Home</span>
            </button>
          {/if}
          <button
            type="button"
            onclick={() => updateSetting('mobileMode', 'full')}
            class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border-strong px-3 text-left text-fg hover:bg-surface-2"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5 shrink-0 text-fg-muted"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16M4 12h16M4 18h16" />
            </svg>
            <span class="text-sm font-medium">Full editor</span>
          </button>
          <button
            type="button"
            onclick={() => openShare()}
            class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border-strong px-3 text-left text-fg hover:bg-surface-2"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5 shrink-0 text-fg-muted"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"
              />
            </svg>
            <span class="text-sm font-medium">Share this scenario</span>
          </button>
          <button
            type="button"
            onclick={(event) => onOpenSettings(event.currentTarget)}
            class="flex min-h-[52px] w-full items-center gap-3 rounded-xl border border-border-strong px-3 text-left text-fg hover:bg-surface-2"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              class="h-5 w-5 shrink-0 text-fg-muted"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              />
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
            <span class="text-sm font-medium">Settings</span>
          </button>
        </div>

        <!-- Design review — the mobile UI variant switches, grouped in their
             own card so they read as an internal A/B bucket, distinct from
             the App actions above (one screen, one scroll, no nesting). -->
        <div class="space-y-5 rounded-xl border border-border-strong/60 p-3">
          <p class="text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
            Design review: mobile UI variants
          </p>

          <div>
            <p class="mb-2 text-sm font-medium text-fg">Scenes landing (design review)</p>
            <div class="flex overflow-hidden rounded-lg border border-border-strong">
              {#each VARIANTS as v (v)}
                <button
                  type="button"
                  onclick={() => updateSetting('mobileLandingVariant', v)}
                  class="min-h-[44px] flex-1 border-r border-border-strong px-2 text-sm font-medium last:border-r-0 {$settings.mobileLandingVariant ===
                  v
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-muted hover:bg-surface-2'}"
                >
                  {mobileLandingVariantLabels[v]}
                </button>
              {/each}
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-fg">Scene detail (design review)</p>
            <div class="flex overflow-hidden rounded-lg border border-border-strong">
              {#each SCENE_DETAIL_VARIANTS as v (v)}
                <button
                  type="button"
                  onclick={() => updateSetting('mobileSceneDetailVariant', v)}
                  class="min-h-[44px] flex-1 border-r border-border-strong px-2 text-xs font-medium last:border-r-0 {$settings.mobileSceneDetailVariant ===
                  v
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-muted hover:bg-surface-2'}"
                >
                  {mobileSceneDetailVariantLabels[v]}
                </button>
              {/each}
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-fg">Write toolbar (design review)</p>
            <div class="flex overflow-hidden rounded-lg border border-border-strong">
              {#each EDITOR_TOOLBAR_VARIANTS as v (v)}
                <button
                  type="button"
                  onclick={() => updateSetting('mobileEditorToolbar', v)}
                  class="min-h-[44px] flex-1 border-r border-border-strong px-2 text-xs font-medium last:border-r-0 {$settings.mobileEditorToolbar ===
                  v
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-muted hover:bg-surface-2'}"
                >
                  {mobileEditorToolbarLabels[v]}
                </button>
              {/each}
            </div>
          </div>

          <div>
            <p class="mb-2 text-sm font-medium text-fg">Scenes tab surface (design review)</p>
            <div class="flex overflow-hidden rounded-lg border border-border-strong">
              {#each SCENES_SURFACE_VARIANTS as v (v)}
                <button
                  type="button"
                  onclick={() => updateSetting('mobileScenesSurface', v)}
                  class="min-h-[44px] flex-1 border-r border-border-strong px-2 text-xs font-medium last:border-r-0 {$settings.mobileScenesSurface ===
                  v
                    ? 'bg-accent text-accent-fg'
                    : 'bg-surface text-fg-muted hover:bg-surface-2'}"
                >
                  {mobileScenesSurfaceLabels[v]}
                </button>
              {/each}
            </div>
          </div>

          {#if $settings.mobileScenesSurface === 'explore'}
            <div>
              <p class="mb-2 text-sm font-medium text-fg">Explore variant (design review)</p>
              <div class="flex overflow-hidden rounded-lg border border-border-strong">
                {#each EXPLORE_VARIANTS as v (v)}
                  <button
                    type="button"
                    onclick={() => updateSetting('mobileExploreVariant', v)}
                    class="min-h-[44px] flex-1 border-r border-border-strong px-1.5 text-[11px] font-medium last:border-r-0 {$settings.mobileExploreVariant ===
                    v
                      ? 'bg-accent text-accent-fg'
                      : 'bg-surface text-fg-muted hover:bg-surface-2'}"
                  >
                    {mobileExploreVariantLabels[v]}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        </div>
      </div>
    {/if}
  </div>

  <!-- Reuses the SAME encrypted Share modal the desktop toolbar opens
       (`ScenarioBuilder`'s `ShareModal`) — real crypto, real "Start live
       session", real AvatarStack; always-mounted so a session already in
       progress keeps showing the same link peers joined with (see the
       component's own doc comment). -->
  <ShareModal
    open={showShareModal}
    scenario={$currentScenario}
    focusedParticipantId={focusedShareParticipantId}
    onclose={closeShare}
  />

  <nav
    class="flex shrink-0 border-t border-border bg-surface"
    style="padding-bottom: env(safe-area-inset-bottom, 0px)"
  >
    {#each MOBILE_TABS as tab (tab.id)}
      <button
        type="button"
        onclick={() => (activeTab = tab.id)}
        aria-label={tab.label}
        aria-current={activeTab === tab.id ? 'page' : undefined}
        class="flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 {activeTab ===
        tab.id
          ? 'text-accent'
          : 'text-fg-muted'}"
      >
        <span class="h-5 w-5">{@html tab.icon}</span>
        <span class="text-[11px] font-medium">{tab.label}</span>
      </button>
    {/each}
  </nav>
</div>
