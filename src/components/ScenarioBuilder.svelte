<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import type { Component } from 'svelte';
  import { SvelteFlow, Background, BackgroundVariant, MiniMap } from '@xyflow/svelte';
  import type { Node, Edge, NodeTypes, EdgeTypes, Connection, NodeEvents } from '@xyflow/svelte';
  import '@xyflow/svelte/dist/style.css';
  import { v4 as uuidv4 } from 'uuid';
  import { get } from 'svelte/store';
  import {
    currentScenario,
    hasUnsavedChanges,
    selectedNodeId,
    loadScenario,
    newScenario,
    save,
    addNode as addScenarioNode,
    addPlacedChoice,
    duplicateNode as duplicateScenarioNode,
    moveNodes,
    removeNode,
    addEdge as addScenarioEdge,
    removeEdge,
    updateMeta,
    getStartNode,
  } from '@/stores/scenarioStore';
  import { undo, redo, canUndo, canRedo, historyNotice } from '@/stores/historyStore';
  import { downloadScenario, getScenario } from '@/lib/storage';
  import { getScenarioProvenance } from '@/lib/scenarioProvenance';
  import { clearClonedProtectedCheckpoints } from '@/lib/protectedNavigation';
  import { issueBuilderTestLaunch, releaseBuilderTestLaunch } from '@/lib/playerLaunch';
  import type {
    Scenario,
    ScenarioNode,
    Position as FlowPosition,
    VisualPreset,
  } from '@/types/scenario';
  import { getChoice, inferVisualPreset, unicodeCodePointLength } from '@/types/scenario';
  import BuilderToolbar from './BuilderToolbar.svelte';
  import MobileShell from './MobileShell.svelte';
  import { Panel, ConfirmDialog, TourSpotlight } from '@/lib/ui';
  import { placementSignal } from './scene-editor/airy/placementFeedback';
  import { getTour, EMPTY_TOUR_CONTEXT } from '@/lib/tours/tourRegistry';
  import type { TourContext } from '@/lib/tours/tourRegistry';
  import {
    startTour,
    evaluateTourContext,
    maybeAutoStartFirstRun,
    activeTourStep,
  } from '@/stores/tourStore';
  import { activeConfirm, confirmDeleteNode, confirmAction } from '@/stores/confirmStore';
  import UndoRedoControls from './UndoRedoControls.svelte';
  import DebugPanel from './DebugPanel.svelte';
  import AiryExplorer from './scene-editor/airy/AiryExplorer.svelte';
  import PanelResizeHandle from './scene-editor/airy/PanelResizeHandle.svelte';
  import {
    explorerPanel,
    railsAutoCollapsed,
    explorerAutoOverride,
    EXPLORER_BOUNDS,
    clampPanelWidth,
    focusEngaged,
  } from '@/stores/panelStore';
  import { mountElementPicker } from '@/lib/dev/elementPicker';
  import ComputedEditor from './scene-editor/airy/ComputedEditor.svelte';
  import BuilderSettingsSheet from './BuilderSettingsSheet.svelte';
  import PinnedSupportDocument from './PinnedSupportDocument.svelte';
  import type { SupportDocumentPosition } from '@/lib/supportDocumentEditor';
  import { flushPendingSupportDocuments } from '@/lib/supportDocumentFlush';
  import { UnifiedNode } from './nodes';
  import { LabeledEdge } from './edges';
  import { layoutEngines, type LayoutEdgeRoute, type LayoutResult } from '@/lib/layoutEngines';
  import { LatestLayoutRequest, validateLayoutResult } from '@/lib/layoutResult';
  import {
    settings,
    updateSetting,
    PATH_LABELS,
    type LayoutDirection,
  } from '@/stores/settingsStore';
  import { setTheme, initTheme } from '@/stores/themeStore';
  import { APP_THEME_OPTIONS } from '@/lib/theme/appTheme';
  import { flushPendingProse } from '@/lib/editorFlush';
  import type { SearchHit } from '@/lib/builderSearch';
  import {
    connectCanvasHandles,
    finishAddOutputDrag,
    isValidCanvasConnection,
  } from '@/lib/canvasConnections';
  import {
    connectionState,
    cancelConnection,
    startConnection,
    isValidConnectionTarget,
  } from '@/stores/connectionStore';
  import {
    openComputedRequest,
    openScenarioDefaultsRequest,
    type BuilderSettingsTarget,
  } from '@/stores/lensNavStore';
  import ContextMenu from './ContextMenu.svelte';
  import CommandPalette, { type Command } from './CommandPalette.svelte';
  import FlowController, { type FlowApi } from './FlowController.svelte';
  import CanvasControls from './CanvasControls.svelte';
  import SecurityBadge from './SecurityBadge.svelte';
  import BuilderPhoneNotice from './BuilderPhoneNotice.svelte';
  import NodeTabBar from './NodeTabBar.svelte';
  import ShareModal from './ShareModal.svelte';
  import type { AiEditKitRequest } from './ai-edit-kit/types';
  import ScormExportSheet, { type ScormPackageBuilder } from './ScormExportSheet.svelte';
  import { buildScorm12Package, preflightScorm12Export } from '@/lib/learning/scorm12/export';
  import { loadScorm12BuildResources } from '@/lib/learning/scorm12/buildResources';
  import { joinLiveSession, endLiveSession } from '@/lib/p2p/liveSession';
  import { parseLiveCapability } from '@/lib/liveInvite';
  import {
    loadBuilderWorkspace,
    persistBuilderWorkspaceLens,
    persistBuilderWorkspaceTabs,
    readLastBuilderScenario,
    rememberLastBuilderScenario,
    restoredLensFor,
  } from '@/lib/builderWorkspace';
  import { readBuilderScenarioId } from '@/lib/builderNavigation';
  import type { LensId } from './scene-editor/airy/sceneLenses';

  // Register custom node types — all map to UnifiedNode, which infers its
  // visual preset from structure (outputs, startNodeId, outcome data).
  const nodeTypes: NodeTypes = {
    node: UnifiedNode,
    start: UnifiedNode,
    decision: UnifiedNode,
    outcome: UnifiedNode,
    info: UnifiedNode,
    custom: UnifiedNode,
  };

  // Register custom edge types
  const edgeTypes: EdgeTypes = {
    labeled: LabeledEdge,
  };

  // Svelte Flow state - use $state.raw for better performance
  let nodes = $state.raw<Node[]>([]);
  let edges = $state.raw<Edge[]>([]);

  type LayoutIntent =
    | { kind: 'place-new'; nodeId: string }
    | { kind: 'tidy-selection'; nodeIds: string[] }
    | { kind: 'tidy-all' };

  interface LayoutRouteOverlay {
    scenario: Scenario;
    direction: LayoutDirection;
    routesByEdgeId: Map<string, LayoutEdgeRoute>;
  }

  const layoutRequests = new LatestLayoutRequest();
  let layoutRouteOverlay = $state.raw<LayoutRouteOverlay | null>(null);
  let layoutFitTimer: ReturnType<typeof setTimeout> | undefined;

  // Selected node for editing
  let showNodeEditor = $state(false);

  // Node tabs — VS-Code-style strip of the nodes you're working on (builder
  // chrome, owned here, not inside the editor — see NodeTabBar). The ordered
  // open-node list + each tab's pinned/peek flag live here; the ACTIVE tab is
  // simply `selectedNodeId` (single source of truth, kept in sync with the
  // canvas selection). At most one ephemeral "peek" tab (pinned === false) is
  // open at a time; it's replaced by the next peek, VS-Code style.
  type NodeTabEntry = { id: string; pinned: boolean };
  let openTabs = $state<NodeTabEntry[]>([]);
  let workspaceScenarioId = $state<string | null>(null);

  function persistWorkspaceTabs(): void {
    const scenario = get(currentScenario);
    if (!scenario || workspaceScenarioId !== scenario.id) return;
    const selectedId = get(selectedNodeId);
    const activeSceneId =
      showNodeEditor && selectedId && openTabs.some((tab) => tab.id === selectedId)
        ? selectedId
        : null;
    persistBuilderWorkspaceTabs(
      scenario,
      openTabs.map((tab) => ({ id: tab.id, pinned: tab.pinned })),
      activeSceneId
    );
  }

  // Restore once whenever the active Scenario changes. The existing tab list and
  // selectedNodeId remain the only workspace state; persistence only seeds them.
  $effect(() => {
    const scenario = $currentScenario;
    if (!scenario) {
      workspaceScenarioId = null;
      openTabs = [];
      showNodeEditor = false;
      selectedNodeId.set(null);
      return;
    }
    if (workspaceScenarioId === scenario.id) return;

    // The Scenario on screen changed identity — so the URL and the resume
    // pointer have to follow it, whoever swapped it. A live join is the case
    // that needs this: `joinLiveSession` adopts the received snapshot through
    // `saveScenario()` directly and then clears `hasUnsavedChanges`, so neither
    // `persistScenario()` nor the auto-save effect ever runs for it. If the
    // handoff `?id=` names a Scenario this profile doesn't have, the join lands
    // under a NEW id while the address bar still says the old one — and since
    // the capability was already stripped from the hash, a refresh could
    // neither reload the Scenario nor rejoin the session.
    //
    // Gated on the Scenario really being in the library, so a freshly minted
    // unsaved one is never named by the URL. This runs on identity change only,
    // not on every mutation.
    if (getScenario(scenario.id)) {
      syncScenarioIdInUrl(scenario.id);
      rememberScenarioOnce(scenario.id);
    }

    const workspace = loadBuilderWorkspace(scenario);
    workspaceScenarioId = scenario.id;
    openTabs = workspace.tabs.map((tab) => ({ id: tab.id, pinned: tab.pinned }));
    selectedNodeId.set(workspace.activeSceneId);
    showNodeEditor = workspace.activeSceneId !== null;
  });

  function activateTab(id: string) {
    selectedEdgeId = null;
    selectedNodeId.set(id);
    showNodeEditor = true;
    persistWorkspaceTabs();
  }

  // Open a node as a tab. `pin` = permanent (double-click / edit / create);
  // otherwise it's a peek that replaces the current ephemeral tab.
  function openTab(id: string, pin: boolean) {
    const existing = openTabs.find((t) => t.id === id);
    if (existing) {
      if (pin) existing.pinned = true;
    } else if (pin) {
      openTabs.push({ id, pinned: true });
    } else {
      const peekIdx = openTabs.findIndex((t) => !t.pinned);
      if (peekIdx >= 0) openTabs[peekIdx] = { id, pinned: false };
      else openTabs.push({ id, pinned: false });
    }
    activateTab(id);
  }

  function pinTab(id: string) {
    const t = openTabs.find((x) => x.id === id);
    if (t) {
      t.pinned = true;
      persistWorkspaceTabs();
    }
  }

  // Close one tab. Closing the active tab activates a neighbor; closing the
  // last tab closes the editor.
  function closeTab(id: string) {
    const idx = openTabs.findIndex((t) => t.id === id);
    if (idx < 0) return;
    const wasActive = get(selectedNodeId) === id;
    openTabs.splice(idx, 1);
    if (openTabs.length === 0) {
      closeEditor();
      return;
    }
    if (wasActive) {
      const neighbor = openTabs[Math.min(idx, openTabs.length - 1)];
      activateTab(neighbor.id);
    } else {
      persistWorkspaceTabs();
    }
  }

  // Closing the editor ends the working session — the tab strip clears with it.
  function closeEditor() {
    showNodeEditor = false;
    selectedNodeId.set(null);
    openTabs = [];
    persistWorkspaceTabs();
  }

  // Return to the canvas WITHOUT ending the session — the open tabs stay in the
  // strip so you can hop back into a Scene. This is what the Canvas tab does: it
  // swaps the view to the canvas and FULLY DESELECTS (owner: Canvas tab = scenario
  // context, so nothing stays "focused" — simpler than a lingering highlight). The
  // tab strip persists; clicking a Scene tab re-activates it. Distinct from
  // closeEditor, which also clears the strip.
  function showCanvas() {
    selectedEdgeId = null;
    showNodeEditor = false;
    selectedNodeId.set(null);
    persistWorkspaceTabs();
  }

  // Ready-to-render tab views; titles/colors track node edits live.
  let tabViews = $derived(
    openTabs.map((t) => {
      const node = $currentScenario?.nodes.find((n) => n.id === t.id);
      return {
        id: t.id,
        title: node?.data.title?.trim() || 'Untitled',
        color:
          node && $currentScenario
            ? MINIMAP_COLORS[inferVisualPreset(node, $currentScenario)]
            : '#94a3b8',
        pinned: t.pinned,
      };
    })
  );

  // Prune tabs for nodes that no longer exist (deleted on the canvas). If the
  // active node was removed, fall back to a remaining tab or close the editor.
  $effect(() => {
    const ids = new Set($currentScenario?.nodes.map((n) => n.id) ?? []);
    if (!openTabs.some((t) => !ids.has(t.id))) return;
    openTabs = openTabs.filter((t) => ids.has(t.id));
    if (openTabs.length === 0) {
      if (showNodeEditor) closeEditor();
      else persistWorkspaceTabs();
    } else if (showNodeEditor && !ids.has(get(selectedNodeId) ?? '')) {
      // Only fall to a neighbor tab while actually editing — on the canvas
      // (deselected), pruning a deleted node's tab must NOT yank us into the editor.
      activateTab(openTabs[0].id);
    } else {
      persistWorkspaceTabs();
    }
  });

  // Scene editor — the airy editor is the only node editor now (the docked panel
  // and the classic Document/Split/Tabbed editor were removed). Docks into the
  // editor region below the NodeTabBar (full-screen on mobile). Preloaded as soon
  // as the builder mounts: the editor pulls in CodeMirror + slides preview, and
  // waiting until the first "+" click left an already-open production tab exposed
  // to a stale chunk after a new deployment.
  let SceneEditorComp = $state<Component<{
    nodeId: string;
    onclose: () => void;
    onnavigate?: (_sceneId: string) => void;
    onTestScene?: (_nodeId: string, _overrides: Record<string, unknown>) => void;
    autofocusTitle?: boolean;
    onTitleFocused?: () => void;
    onHistoryUndo?: () => void;
    onHistoryRedo?: () => void;
    initialLens?: LensId | null;
    onLensChange?: (_sceneId: string, _lens: LensId) => void;
  }> | null>(null);
  let initialSceneLens = $derived.by((): LensId | null => {
    const scenario = $currentScenario;
    const sceneId = $selectedNodeId;
    if (!scenario || !sceneId || workspaceScenarioId !== scenario.id) return null;
    return restoredLensFor(loadBuilderWorkspace(scenario), sceneId);
  });

  function persistSceneLens(sceneId: string, lens: LensId): void {
    const scenario = get(currentScenario);
    if (
      !scenario ||
      workspaceScenarioId !== scenario.id ||
      !scenario.nodes.some((node) => node.id === sceneId)
    ) {
      return;
    }
    persistBuilderWorkspaceLens(scenario, sceneId, lens);
  }
  // A chunk-load / module-eval failure here used to fail SILENTLY (no .catch),
  // leaving the node tab open over a permanently BLANK editor with nothing in
  // the console. Surface it: log it AND flip a visible fallback so the region
  // shows an honest "couldn't load — reload" message instead of empty space.
  let editorLoadFailed = $state(false);
  // The mounted editor instance — while a Scene is open, the Explorer's
  // computed create/edit routes into ITS right inspector (openComputed) instead
  // of the canvas-level floating panel. Cleared automatically on unmount.
  let sceneEditor = $state<
    | {
        openComputed?: (_id: string | null) => void;
        focusTitle?: () => void;
        revealSearchHit?: (_hit: SearchHit) => Promise<void>;
        prepareTourTarget?: (_anchor: string) => void;
      }
    | undefined
  >();
  let pendingSceneRenameId = $state<string | null>(null);
  // Re-attempt the dynamic import. Called on first open (via the $effect) AND by
  // the fallback's Retry button — in dev the failure is usually transient (Vite
  // re-optimized deps and dropped the chunk after a restart), so clearing the
  // latch and re-importing recovers WITHOUT a hard reload. On success the module
  // is cached; on failure the latch flips back and the fallback re-shows.
  function loadSceneEditor() {
    editorLoadFailed = false;
    import('./scene-editor/airy/AiryEditor.svelte')
      .then((m) => (SceneEditorComp = m.default))
      .catch((err) => {
        editorLoadFailed = true;
        console.error('[ScenarioBuilder] failed to load the Scene editor module', err);
      });
  }
  $effect(() => {
    if (showNodeEditor && !SceneEditorComp && !editorLoadFailed) {
      loadSceneEditor();
    }
  });
  $effect(() => {
    if (
      pendingSceneRenameId &&
      showNodeEditor &&
      $selectedNodeId === pendingSceneRenameId &&
      sceneEditor?.focusTitle
    ) {
      sceneEditor.focusTitle();
      pendingSceneRenameId = null;
    }
  });

  let pendingSearchHit = $state.raw<{ hit: SearchHit; scenarioId: string } | null>(null);
  $effect(() => {
    const request = pendingSearchHit;
    if (!request) return;
    const editor = sceneEditor;
    if (
      $currentScenario?.id !== request.scenarioId ||
      !showNodeEditor ||
      $selectedNodeId !== request.hit.sceneId
    ) {
      pendingSearchHit = null;
    } else if (editor?.revealSearchHit) {
      void tick().then(() => {
        if (pendingSearchHit !== request || sceneEditor !== editor) return;
        pendingSearchHit = null;
        void editor.revealSearchHit?.(request.hit);
      });
    }
  });

  function openSearchHit(hit: SearchHit): void {
    const scenario = get(currentScenario);
    if (!scenario?.nodes.some((node) => node.id === hit.sceneId)) return;
    selectNodeFromExplorer(hit.sceneId);
    pendingSearchHit = { hit, scenarioId: scenario.id };
  }

  function revealTourTarget(anchor: string): void {
    sceneEditor?.prepareTourTarget?.(anchor);
  }

  // A walkthrough step can name a control in a surface that is not currently on
  // screen (Preview instead of Inspect, or a width-collapsed Inspector). Ask the
  // mounted editor to reveal that PRESENTATION before the spotlight measures it.
  // Queueing keeps the view switch outside the store/update flush that advanced
  // the step — the same re-entry boundary the TourContext poll protects.
  let preparedTourStepKey: string | null = null;
  $effect(() => {
    const step = $activeTourStep;
    const editor = sceneEditor;
    if (!step) {
      preparedTourStepKey = null;
      return;
    }
    if (!editor?.prepareTourTarget) return;

    const key = `${step.id}:${$selectedNodeId ?? 'canvas'}`;
    if (key === preparedTourStepKey) return;
    preparedTourStepKey = key;
    queueMicrotask(() => {
      if (get(activeTourStep)?.id === step.id) editor.prepareTourTarget?.(step.anchor);
    });
  });

  // Dev-only one-click element picker — the "Pick element" pill (bottom-left).
  // Arm it, click any element, its descriptor lands on your clipboard. No-op in prod.
  $effect(() => mountElementPicker());

  let showSettings = $state(false);
  let settingsTarget = $state<BuilderSettingsTarget | null>(null);
  let settingsScenarioId = $state<string | null>(null);
  let settingsRequestNonce = $state(0);
  let settingsSheet = $state.raw<ReturnType<typeof BuilderSettingsSheet>>();
  let referencePane = $state.raw<ReturnType<typeof PinnedSupportDocument>>();
  let mobileShell = $state.raw<ReturnType<typeof MobileShell>>();
  let pinnedReference = $state<{ scenarioId: string; documentId: string } | null>(null);
  let pinExplorerExpanded = $state(false);
  let referenceWidth = $state(460);
  let lastReferenceScenarioId: string | undefined;
  const referencePositions = new Map<string, SupportDocumentPosition>();
  const pinnedDocument = $derived(
    pinnedReference?.scenarioId === $currentScenario?.id
      ? $currentScenario?.facilitation?.supportDocuments?.find(
          (doc) => doc.id === pinnedReference?.documentId
        )
      : undefined
  );
  const referenceOtherContent = $derived(
    pinnedDocument
      ? ($currentScenario?.facilitation?.supportDocuments ?? []).reduce(
          (total, doc) =>
            total + (doc.id === pinnedDocument?.id ? 0 : unicodeCodePointLength(doc.content)),
          0
        )
      : 0
  );

  $effect(() => {
    const scenarioId = $currentScenario?.id;
    if (scenarioId !== lastReferenceScenarioId) {
      lastReferenceScenarioId = scenarioId;
      referencePositions.clear();
    }
    if (pinnedReference && !pinnedDocument) pinnedReference = null;
  });

  function pinReference(documentId: string, position?: SupportDocumentPosition) {
    const scenario = get(currentScenario);
    if (!scenario || (referencePane && !referencePane.flush())) return;
    const node =
      scenario.nodes.find((candidate) => candidate.id === get(selectedNodeId)) ??
      getStartNode(scenario) ??
      scenario.nodes[0];
    if (!node) return;
    const previousPosition = referencePane?.capturePosition();
    if (pinnedDocument && previousPosition)
      referencePositions.set(pinnedDocument.id, previousPosition);
    if (position) referencePositions.set(documentId, position);
    if (!closeSettings({ restoreFocus: false })) return;
    pinExplorerExpanded = false;
    pinnedReference = { scenarioId: scenario.id, documentId };
    if (isLiteMode) void mobileShell?.openReferenceScene(node.id);
    else if (!showNodeEditor) selectNodeFromExplorer(node.id);
    void tick().then(() => {
      const control = document.querySelector<HTMLElement>(
        '[data-pinned-reference] [aria-label="Expand pinned reference"]'
      );
      if (control?.getClientRects().length) control.focus();
      else document.querySelector<HTMLElement>('[data-pinned-reference] header')?.focus();
    });
  }

  function unpinReference(position?: SupportDocumentPosition, deleted = false) {
    const id = pinnedReference?.documentId;
    if (id && deleted) referencePositions.delete(id);
    else if (id && position) referencePositions.set(id, position);
    pinnedReference = null;
    pinExplorerExpanded = false;
    void tick().then(() => {
      const target = document.querySelector<HTMLElement>(
        '[aria-label="Scene name"], button[aria-label="Write"], button[aria-label^="App menu"]'
      );
      target?.focus({ preventScroll: true });
    });
  }
  let settingsOpener = $state.raw<HTMLElement | null>(null);
  let pendingScenarioHistoryAlignmentId = $state<string | null>(null);

  function isMeaningfulSettingsOpener(element: Element | null | undefined): element is HTMLElement {
    return (
      element instanceof HTMLElement &&
      element.isConnected &&
      element !== document.body &&
      element !== document.documentElement
    );
  }

  function openSettings(target: BuilderSettingsTarget = { kind: 'root' }, opener?: HTMLElement) {
    if (referencePane && !referencePane.flush()) return;
    const active = document.activeElement;
    if (!showSettings) {
      if (isMeaningfulSettingsOpener(opener)) settingsOpener = opener;
      else settingsOpener = isMeaningfulSettingsOpener(active) ? active : null;
    }
    settingsTarget = target;
    settingsScenarioId = target.kind === 'root' ? null : ($currentScenario?.id ?? null);
    settingsRequestNonce += 1;
    showMoreSheet = false;
    showSettings = true;
  }

  function closeSettings({ restoreFocus = true }: { restoreFocus?: boolean } = {}) {
    if (!showSettings) return true;
    if (settingsSheet && !settingsSheet.prepareToClose()) return false;
    const opener = settingsOpener;
    showSettings = false;
    settingsTarget = null;
    settingsScenarioId = null;
    settingsOpener = null;
    settingsRequestNonce += 1;
    if (!restoreFocus) return true;
    void tick().then(() => {
      const fallback = document.querySelector<HTMLElement>('button[aria-label^="App menu"]');
      (opener?.isConnected ? opener : fallback)?.focus();
    });
    return true;
  }

  // Which Explorer section is active — bound into AiryExplorer so "Variables"
  // (app menu / ⌘K / mobile nav) opens the EXPLORER on its Variables tab (the
  // one state-editing surface; the old floating VariablesPanel is retired).
  let explorerTab = $state<'scenes' | 'variables' | 'library'>('scenes');
  let searchFocusRequest = $state(0);

  function openScenarioSearch() {
    if (!get(currentScenario)) return;
    flushPendingProse();
    if (explorerCollapsed) toggleExplorerRail();
    if (mobileModeCoarsePointer) {
      if (showNodeEditor) showCanvas();
      mobileView = 'outline';
    }
    searchFocusRequest++;
  }
  // The computed-variable DEFINITION editor (R3): false = closed; id string =
  // edit that entry; null = create a new one. Floats like the Variables panel.
  let computedEditor = $state<false | { id: string | null }>(false);
  let showCommandPalette = $state(false); // ⌘K — scalable home for all actions
  let showShareModal = $state(false); // dd-2026-07-12 — encrypted share link modal
  type AiChangesApplyResult =
    | { ok: true; scenarioId: string; resultFingerprint: string }
    | { ok: false; scenarioId: string; message: string };
  type BuilderNotice = {
    kind: 'ai-edit-kit-failure' | 'history' | 'ai-changes-saved' | 'ai-changes-rejected' | 'saved';
    role: 'alert' | 'status';
    message: string;
    result: AiChangesApplyResult | null;
  };
  let showAiChangesModal = $state(false);
  let AiChangesModalComp = $state<
    Component<{
      open?: boolean;
      closeRequest?: number;
      restoreFocusTo?: HTMLElement | null;
      onclose?: () => void;
      onbusychange?: (busy: boolean) => void;
      onapplystatechange?: (applying: boolean, result?: AiChangesApplyResult) => void;
      onprepareeditkit?: (request: AiEditKitRequest) => boolean | Promise<boolean>;
    }>
  >();
  let aiChangesModalLoad: Promise<void> | null = null;
  let aiChangesRestoreFocus = $state.raw<HTMLElement | null>(null);
  let aiChangesCloseRequest = $state(0);
  let aiChangesBusy = $state(false);
  let aiChangesResultNotice = $state.raw<AiChangesApplyResult | null>(null);
  let aiChangesResultNoticeTimer: ReturnType<typeof setTimeout> | undefined;
  let AiEditKitModalComp = $state<
    Component<{
      open?: boolean;
      scenario?: Scenario | null;
      mode?: AiEditKitRequest['mode'];
      expectedFingerprint?: string;
      restoreFocusTo?: HTMLElement | null;
      onclose?: () => void;
    }>
  >();
  let aiEditKitModalLoad: Promise<boolean> | null = null;
  let aiEditKitRequest = $state.raw<AiEditKitRequest | null>(null);
  let aiEditKitRestoreFocus = $state.raw<HTMLElement | null>(null);
  let showAiEditKitModal = $state(false);
  let aiEditKitLocalFailure = $state('');
  let aiEditKitFailureTimer: ReturnType<typeof setTimeout> | undefined;
  let showScormExport = $state(false);
  let focusedShareParticipantId = $state<string | null>(null);

  $effect(() => {
    if (aiChangesResultNotice && aiChangesResultNotice.scenarioId !== $currentScenario?.id) {
      clearAiChangesResultNotice();
    }
  });

  $effect(() => {
    if (!showSettings || !settingsTarget || settingsTarget.kind === 'root') return;
    const scenarioId = $currentScenario?.id ?? null;
    if (scenarioId === settingsScenarioId) return;
    pendingScenarioHistoryAlignmentId = scenarioId && getScenario(scenarioId) ? scenarioId : null;
    closeSettings({ restoreFocus: false });
  });

  function openShare(participantId: string | null = null) {
    if (!flushPendingSupportDocuments()) return;
    focusedShareParticipantId = participantId;
    showShareModal = true;
  }

  function closeShare() {
    showShareModal = false;
    focusedShareParticipantId = null;
  }

  function clearAiChangesResultNotice(): void {
    aiChangesResultNotice = null;
    clearTimeout(aiChangesResultNoticeTimer);
  }

  function openAiChangesReview(restoreFocusTo?: HTMLElement): void {
    clearAiChangesResultNotice();
    aiChangesRestoreFocus = restoreFocusTo?.isConnected ? restoreFocusTo : null;
    aiChangesBusy = false;
    if (AiChangesModalComp) {
      showAiChangesModal = true;
      return;
    }
    if (aiChangesModalLoad) return;

    aiChangesModalLoad = import('./scenario-changes/AiChangesModal.svelte')
      .then((module) => {
        AiChangesModalComp = module.default;
        showAiChangesModal = true;
      })
      .catch((error) => {
        console.error('[ScenarioBuilder] failed to load the AI changes review module', error);
        const focusTarget = aiChangesRestoreFocus;
        aiChangesRestoreFocus = null;
        queueMicrotask(() => {
          if (focusTarget?.isConnected) focusTarget.focus();
        });
      })
      .finally(() => {
        aiChangesModalLoad = null;
      });
  }

  function requestAiChangesReviewClose(): void {
    if (!showAiChangesModal) return;
    aiChangesCloseRequest += 1;
  }

  function handleAiChangesApplyState(applying: boolean, result?: AiChangesApplyResult): void {
    aiChangesBusy = applying;
    if (applying || !result) return;
    if (get(currentScenario)?.id !== result.scenarioId) return;
    aiChangesResultNotice = result;
    clearTimeout(aiChangesResultNoticeTimer);
  }

  function closeAiChangesReview(): void {
    showAiChangesModal = false;
    aiChangesBusy = false;
    aiChangesRestoreFocus = null;
    if (aiChangesResultNotice) {
      clearTimeout(aiChangesResultNoticeTimer);
      aiChangesResultNoticeTimer = setTimeout(() => (aiChangesResultNotice = null), 6000);
    }
  }

  function announceAiEditKitFailure(message: string): void {
    aiEditKitLocalFailure = message;
    clearTimeout(aiEditKitFailureTimer);
    aiEditKitFailureTimer = setTimeout(() => (aiEditKitLocalFailure = ''), 5000);
  }

  async function ensureAiEditKitModal(): Promise<boolean> {
    if (AiEditKitModalComp) return true;
    if (aiEditKitModalLoad) return aiEditKitModalLoad;

    aiEditKitModalLoad = import('./ai-edit-kit/AiEditKitModal.svelte')
      .then((module) => {
        AiEditKitModalComp = module.default;
        return true;
      })
      .catch((error) => {
        console.error('[ScenarioBuilder] failed to load the AI edit-kit module', error);
        announceAiEditKitFailure(
          'The AI edit-kit tools could not be loaded locally. Nothing was transferred.'
        );
        return false;
      })
      .finally(() => {
        aiEditKitModalLoad = null;
      });

    return aiEditKitModalLoad;
  }

  function closeAiEditKit(): void {
    showAiEditKitModal = false;
    aiEditKitRequest = null;
    aiEditKitRestoreFocus = null;
  }

  async function openAiEditKit(request?: AiEditKitRequest): Promise<boolean> {
    aiEditKitLocalFailure = '';
    aiEditKitRestoreFocus = document.querySelector<HTMLElement>('[data-builder-app-menu-trigger]');
    const requestedScenarioId = request?.scenario.id ?? get(currentScenario)?.id ?? null;
    if (!requestedScenarioId) {
      announceAiEditKitFailure('Open a local Scenario before preparing an AI edit kit.');
      return false;
    }

    if (!(await ensureAiEditKitModal())) return false;
    if (get(currentScenario)?.id !== requestedScenarioId) {
      announceAiEditKitFailure(
        'The open Scenario changed. Choose Prepare AI edit kit again for the current Scenario.'
      );
      return false;
    }

    if (request?.mode === 'next-turn') {
      aiEditKitRequest = {
        ...request,
        scenario: structuredClone(request.scenario),
      };
      showAiEditKitModal = true;
      return true;
    }

    try {
      flushPendingProse();
      if (!flushPendingSupportDocuments()) throw new Error('Support document draft not committed');
    } catch {
      announceAiEditKitFailure(
        'AI edit kit could not be prepared because pending Scene edits could not be finalized locally.'
      );
      return false;
    }

    let source = get(currentScenario);
    if (!source) {
      announceAiEditKitFailure('Open a local Scenario before preparing an AI edit kit.');
      return false;
    }

    const needsSave = get(hasUnsavedChanges) || !getScenario(source.id);
    if (needsSave) {
      clearTimeout(autosaveTimer);
      saveStatus = 'saving';
      if (!persistScenario()) {
        saveStatus = 'error';
        announceAiEditKitFailure(
          'AI edit kit could not be prepared because this Scenario was not saved locally. Nothing was transferred.'
        );
        return false;
      }
      saveStatus = 'saved';
      source = get(currentScenario);
      if (!source) {
        announceAiEditKitFailure(
          'The saved Scenario could not be reopened for AI edit-kit export.'
        );
        return false;
      }
    }

    aiEditKitRequest = {
      scenario: structuredClone(source),
      mode: request?.mode ?? 'standard',
      ...(request?.expectedFingerprint ? { expectedFingerprint: request.expectedFingerprint } : {}),
    };
    showAiEditKitModal = true;
    return true;
  }

  let flowApi = $state<FlowApi | undefined>();
  let zoomPct = $state(100);
  // The node created THIS session, for one thing: autofocus its title field
  // the first time its editor mounts (§5b "immediate typing" payoff). Cleared
  // once the editor consumes it — never re-triggers on a later re-open.
  let justCreatedNodeId = $state<string | null>(null);

  // Onboarding tour (dd-2026-07-11) — bumps every "Test this scene" launch;
  // read into the TourContext the tour's step 6 advanceWhen watches.
  let testLaunchNonce = $state(0);

  // The live TourContext the tour's do-to-advance steps observe (§5): reuses
  // this component's own local state + the existing `placementSignal` /
  // `currentScenario` stores — the tour never reaches into internals, it only
  // reads this assembled snapshot.
  let tourCtx = $derived.by((): TourContext => {
    try {
      const openId = showNodeEditor ? $selectedNodeId : null;
      const scenario = $currentScenario;
      const startId = scenario ? getStartNode(scenario)?.id : undefined;
      const openNode = scenario && openId ? scenario.nodes.find((n) => n.id === openId) : undefined;
      const edgeFromOpenNodeExists = !!(
        openId && scenario?.edges.some((e) => e.source === openId && !!e.target)
      );
      return {
        editorOpenNodeId: openId,
        editorOpenIsStart: !!openId && openId === startId,
        editorContentNonEmpty: !!openNode?.data.content?.trim(),
        placementNonce: $placementSignal?.nonce ?? 0,
        edgeFromOpenNodeExists,
        testLaunchNonce,
      };
    } catch (e) {
      console.error('tourCtx derivation failed: tour observation degraded, not fatal', e);
      return EMPTY_TOUR_CONTEXT;
    }
  });

  // Auto-advance the active tour step the instant its gesture predicate is
  // met. POLLED on a plain interval rather than a `$effect` reading `tourCtx`
  // reactively: an end-to-end Playwright walk caught a reactive effect here
  // corrupting the surrounding render — it re-entered Svelte's own update
  // cycle while a nested async store transaction (SceneSource's
  // `afterPlace` — `await tick()` then `signalPlacement`, the "+ Add path"
  // gesture) was still unwinding. A short interval reads the CURRENT
  // `tourCtx` value OUTSIDE Svelte's reactive graph entirely, so it can never
  // itself be part of the flush a nested async transaction is waiting on.
  // 120ms is imperceptible for a do-to-advance gesture.
  $effect(() => {
    const id = setInterval(() => {
      try {
        evaluateTourContext(tourCtx);
      } catch (e) {
        console.error('evaluateTourContext threw: tour auto-advance skipped this tick', e);
      }
    }, 120);
    return () => clearInterval(id);
  });

  // Empty-state canvas hint (dd §3/§6 fork 4) — the ALWAYS-ON floor: a quiet
  // nudge on GENUINE emptiness (just the seeded Start node, nothing written
  // yet), independent of the tour having run. Gated by its own Settings toggle
  // (default on); never shows while the tour is actively teaching the same
  // beat, and never once the scenario stops being empty.
  let showEmptyCanvasHint = $derived(
    $settings.onboardingHints &&
      !showNodeEditor &&
      !$activeTourStep &&
      $currentScenario?.nodes.length === 1 &&
      !$currentScenario.nodes[0].data.content?.trim()
  );

  // Mobile: the hardware/gesture Back button should close an open overlay (node
  // editor, command palette, sheets/panels) instead of leaving the page. We push a
  // history entry when an overlay opens; Back pops it → we close. Closing via the UI
  // pops the entry too, keeping the history stack in sync.
  // The AI edit kit is deliberately excluded: preparation is a read-only local
  // action and must not push or replace browser history. Its own modal handles
  // Escape, focus trapping, and explicit close without a navigation sentinel.
  let hasOverlay = $derived(
    showNodeEditor ||
      showCommandPalette ||
      showMoreSheet ||
      showSettings ||
      computedEditor !== false ||
      showShareModal ||
      showAiChangesModal ||
      showScormExport
  );

  $effect(() => {
    if (!showAiEditKitModal || !aiEditKitRequest) return;
    const openScenarioId = $currentScenario?.id ?? null;
    if (openScenarioId === aiEditKitRequest.scenario.id) return;
    closeAiEditKit();
    announceAiEditKitFailure(
      'The open Scenario changed. Choose Prepare AI edit kit again for the new Scenario.'
    );
  });

  // Map the grid-style setting (string union) to SvelteFlow's BackgroundVariant enum.
  const gridVariantEnum = {
    lines: BackgroundVariant.Lines,
    dots: BackgroundVariant.Dots,
    cross: BackgroundVariant.Cross,
  };
  let backgroundVariant = $derived(gridVariantEnum[$settings.gridVariant]);
  function closeOverlays() {
    // The AI review owns its own close lock and focus restoration. Ask it to
    // close rather than detaching it from above; a busy review refuses safely.
    if (showAiChangesModal) {
      requestAiChangesReviewClose();
      return;
    }

    // Dismiss the editor back to the canvas but keep the open tabs in the strip
    // (the strip persists on the canvas — closing it is per-tab, not a Back press).
    if (showNodeEditor) showCanvas();
    showCommandPalette = false;
    showMoreSheet = false;
    closeSettings({ restoreFocus: false });
    computedEditor = false;
    closeShare();
    closeAiEditKit();
    showScormExport = false;
  }
  $effect(() => {
    if (!hasOverlay) return;
    history.pushState({ cynOverlay: true }, '');
    return () => {
      // closed via UI (not Back) → pop our pushed entry to stay in sync
      if (history.state?.cynOverlay) history.back();
    };
  });
  // Settings is a real top surface above the aggregate editor/overlay sentinel.
  // Opening it over Style therefore consumes one Back by itself; only the next
  // Back reaches the still-open Scene editor.
  $effect(() => {
    if (!showSettings) return;
    history.pushState({ cynSettings: true }, '');
    return () => {
      if (history.state?.cynSettings) history.back();
    };
  });

  function handleTopSurfacePop(event: PopStateEvent): void {
    const state = event.state as Record<string, unknown> | null;
    if (pendingScenarioHistoryAlignmentId) {
      syncScenarioIdInUrl(pendingScenarioHistoryAlignmentId);
    }
    if (showAiChangesModal && !state?.cynOverlay) {
      if (aiChangesBusy) {
        history.pushState({ ...(state ?? {}), cynOverlay: true }, '');
      } else {
        requestAiChangesReviewClose();
      }
      return;
    }
    if (showSettings && !state?.cynSettings) {
      if (!closeSettings()) history.pushState({ cynSettings: true }, '');
      return;
    }
    if (hasOverlay && !state?.cynOverlay) {
      closeOverlays();
      return;
    }
    // An explicit close of Settings-only can expose the aggregate sentinel after
    // both reactive cleanups have already run. Remove that now-inert entry rather
    // than making the next Back appear to do nothing. Persisted Scenario
    // replacement uses the same unwind, while re-stamping every consumed entry
    // with the replacement id so URL and currentScenario never diverge.
    if (!hasOverlay && state?.cynOverlay) {
      history.back();
      return;
    }
    pendingScenarioHistoryAlignmentId = null;
    if (mobileView !== 'canvas' && !state?.cynMobileView) mobileView = 'canvas';
  }
  let mobileView = $state<'canvas' | 'outline'>('canvas'); // which view the mobile bottom-tabs show (desktop shows all panes)

  // ── Mobile mode gate (dd-2026-07-11 §1/§1c, Wave 1) ─────────────────────────
  // A LOCAL, wave-1-scoped narrow/coarse check — deliberately NOT the shared
  // `isMobileUI` axis §2 proposes (that's Wave 0's unification of the existing
  // `pointer: coarse` guards + the scene editor's `lg:` gate; out of scope
  // here). Same OR-rule shape (coarse pointer OR narrow width) so a desktop
  // browser resized to 375px — how this gate is verified — is covered too.
  const MOBILE_MODE_WIDTH_BREAKPOINT = 768; // Tailwind `md`
  let mobileModeViewportWidth = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);
  let mobileModeCoarsePointer = $state(false);
  onMount(() => {
    mobileModeCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const onResize = () => (mobileModeViewportWidth = window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  });
  // Full authoring ALWAYS renders on desktop regardless of the `mobileMode`
  // setting — only a narrow/coarse viewport can show the Lightweight reader,
  // so the default `mobileMode: 'lite'` never changes desktop's render.
  const isLiteMode = $derived(
    $settings.mobileMode === 'lite' &&
      (mobileModeCoarsePointer || mobileModeViewportWidth < MOBILE_MODE_WIDTH_BREAKPOINT)
  );

  // ── resizable / collapsible Explorer rail (desktop fine-pointer only) ───────
  // Applied width in px (null = the CSS default 15rem/240px), restored from the
  // persisted panel store and clamped so a corrupt/stale value can't wedge the
  // rail. Mobile's full-screen outline view ignores all of this.
  let explorerEl = $state<HTMLElement>();
  let explorerWidth = $state<number | null>(null);
  // Collapsed by the author, OR auto-collapsed so a media Scene keeps its centre
  // stage at the tablet band (option D). Display only — the persisted preference
  // is untouched, so widening restores whatever the author actually chose.
  let explorerCollapsed = $derived(
    pinnedDocument
      ? !pinExplorerExpanded
      : $explorerPanel.collapsed || ($railsAutoCollapsed && !$explorerAutoOverride)
  );

  /** Same rule as the Inspector: an explicit expand beats the width default. */
  function toggleExplorerRail(): void {
    if (pinnedDocument) {
      pinExplorerExpanded = !pinExplorerExpanded;
      return;
    }
    if (explorerCollapsed) {
      explorerPanel.setCollapsed(false);
      explorerAutoOverride.set(true);
    } else {
      explorerPanel.setCollapsed(true);
      explorerAutoOverride.set(false);
    }
  }
  function measureExplorer(): number {
    return explorerEl?.getBoundingClientRect().width ?? EXPLORER_BOUNDS.defaultWidth;
  }
  $effect(() => {
    const stored = $explorerPanel.width;
    explorerWidth =
      stored === null ? null : clampPanelWidth(stored, EXPLORER_BOUNDS.min, EXPLORER_BOUNDS.max);
  });
  // Clicking the Explorer TITLE toggles the same collapse the resize-handle
  // chevron / slim-rail chevron drive (reused, not a new mechanism). Collapse is
  // a desktop-only affordance — the slim rail lives behind `fine:` variants; on a
  // coarse pointer the Explorer is the full-screen outline view where collapsing
  // has no visual meaning, so a tap there is a graceful no-op (mirrors the
  // `pointer: coarse` guard in openVariables).
  function toggleExplorerCollapsed() {
    if (window.matchMedia?.('(pointer: coarse)').matches) return;
    // Goes through the same rule as the slim rail: flipping only the stored
    // flag leaves the width term in charge, which is what made the handle inert.
    toggleExplorerRail();
  }
  // Mobile: Canvas is the home view. When the Explorer/outline tab is showing (and no
  // overlay is open — overlays consume Back first), the hardware/gesture Back button
  // should return to the canvas instead of leaving the page. Same history technique as
  // the overlay handler above: push an entry when we leave canvas; Back pops it → we go
  // home. Returning to canvas via the UI pops the entry too, keeping the stack in sync.
  // Gating on !hasOverlay means an open overlay closes first; once it's gone (still on
  // Explorer) this effect re-runs and pushes its own entry.
  $effect(() => {
    if (mobileView === 'canvas' || hasOverlay) return;
    history.pushState({ cynMobileView: true }, '');
    return () => {
      // returned to canvas via the UI (not Back) → pop our pushed entry to stay in sync
      if (history.state?.cynMobileView) history.back();
    };
  });
  let showMoreSheet = $state(false); // mobile "More" bottom sheet (Auto-layout / Variables / Settings)
  let sheetDragY = $state(0); // px the More sheet is dragged down (swipe-to-dismiss)
  let sheetDragStart = 0;
  function sheetTouchStart(e: TouchEvent) {
    sheetDragStart = e.touches[0]?.clientY ?? 0;
  }
  function sheetTouchMove(e: TouchEvent) {
    const y = e.touches[0]?.clientY;
    if (y != null) sheetDragY = Math.max(0, y - sheetDragStart);
  }
  function sheetTouchEnd() {
    if (sheetDragY > 80) showMoreSheet = false;
    sheetDragY = 0;
  }
  // Context menu state (node right-click)
  let contextMenu = $state<{ x: number; y: number; nodeId: string } | null>(null);

  // Pane context menu state (canvas right-click)
  let paneMenu = $state<{ x: number; y: number } | null>(null);

  // Debug panel state
  let showDebugPanel = $state(false);

  // Edge selection state
  let selectedEdgeId = $state<string | null>(null);
  let selectedEdge = $derived(
    selectedEdgeId && $currentScenario
      ? ($currentScenario.edges.find((e) => e.id === selectedEdgeId) ?? null)
      : null
  );
  let edgeSourceNode = $derived(
    selectedEdge && $currentScenario
      ? ($currentScenario.nodes.find((n) => n.id === selectedEdge.source) ?? null)
      : null
  );
  let edgeTargetNode = $derived(
    selectedEdge && $currentScenario
      ? ($currentScenario.nodes.find((n) => n.id === selectedEdge.target) ?? null)
      : null
  );
  let edgeOutputLabel = $derived(
    selectedEdge ? getOutputLabel(selectedEdge.source, selectedEdge.sourceHandle) : ''
  );

  // Track if we're syncing from store to prevent loops
  let isSyncing = false;

  function undoFromSceneTitle(): void {
    if (get(canUndo)) undo();
  }

  function redoFromSceneTitle(): void {
    if (get(canRedo)) redo();
  }

  // Handle the scenario chord before CodeMirror can treat it as local find.
  function handleSearchShortcut(e: KeyboardEvent) {
    if (
      !(e.ctrlKey || e.metaKey) ||
      !e.shiftKey ||
      e.altKey ||
      e.key.toLowerCase() !== 'f' ||
      e.isComposing
    )
      return;
    if (
      showAiChangesModal ||
      showAiEditKitModal ||
      showSettings ||
      showShareModal ||
      showCommandPalette ||
      showScormExport ||
      $activeConfirm ||
      !get(currentScenario)
    )
      return;
    e.preventDefault();
    e.stopPropagation();
    openScenarioSearch();
  }

  // Keyboard shortcut handler
  function handleKeyDown(e: KeyboardEvent) {
    // A nested editor may already have consumed Escape to close its search.
    if (e.defaultPrevented) return;
    // Skip undo/redo when focused in text inputs (let browser handle)
    const target = e.target as HTMLElement;
    const isTextInput =
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

    // The AI review is modal Builder chrome. While it is open, its own controls
    // own every keystroke; underlying canvas/editor shortcuts must not mutate the
    // Scenario behind the review.
    if (showAiChangesModal || showAiEditKitModal) return;

    // Cmd/Ctrl+K — command palette (the scalable home for all actions)
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      showCommandPalette = !showCommandPalette;
      return;
    }

    // Ctrl+Z or Cmd+Z to undo
    if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
      if (!isTextInput && get(canUndo)) {
        e.preventDefault();
        undo();
      }
      return;
    }

    // Ctrl+Shift+Z, Cmd+Shift+Z, or Ctrl+Y to redo
    if (
      ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'z') ||
      ((e.ctrlKey || e.metaKey) && e.key === 'y')
    ) {
      if (!isTextInput && get(canRedo)) {
        e.preventDefault();
        redo();
      }
      return;
    }

    // Ctrl+Shift+D to toggle debug panel
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      showDebugPanel = !showDebugPanel;
      return;
    }

    // Ctrl+Shift+S — Share (dd-2026-07-12). Distinct from Ctrl+S (save) below;
    // browsers report e.key as 'S' (uppercase) with Shift held, so this never
    // collides with the save branch.
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (showShareModal) showShareModal = false;
      else if (!showSettings) openShare();
      return;
    }

    // Ctrl+S or Cmd+S to save
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      handleSave(); // always: persist + show the "saved, auto-save is on" toast
      return;
    }

    // N to create a new node at the viewport center
    if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTextInput) {
      e.preventDefault();
      createNode(smartCreatePosition());
      return;
    }

    // Escape to close editor panel or cancel connection
    if (e.key === 'Escape') {
      // Cancel click-to-connect if active
      if ($connectionState.isConnecting) {
        cancelConnection();
        return;
      }
      if (selectedEdgeId) {
        selectedEdgeId = null;
        return;
      }
      if (computedEditor !== false) {
        computedEditor = false;
        return;
      }
      if (showSettings) {
        closeSettings();
        return;
      }
      // Focus sits ABOVE leaving the editor: a mode that hid your panels must
      // be one keystroke from over, and that keystroke must not also throw you
      // out of the Scene you were concentrating on.
      if ($focusEngaged) {
        focusEngaged.set(false);
        return;
      }
      if (showNodeEditor) {
        // Escape returns to the canvas but keeps the open tabs in the strip
        // (VS-Code-style: the strip persists; you close tabs individually).
        showCanvas();
      }
      return;
    }
  }

  onMount(() => {
    // Sync the theme store with the persisted/system theme. Previously the
    // toolbar's ThemeToggle did this on mount; theme now lives in the app menu,
    // so the builder owns initialization.
    initTheme();

    // Fetch the Scene editor chunk while this deployment is definitely current.
    // Once cached in this tab, a later deploy cannot turn the first canvas "+"
    // click into a stale-chunk failure after the node itself was already added.
    loadSceneEditor();

    // Register keyboard shortcuts and the one top-surface Back router.
    window.addEventListener('keydown', handleSearchShortcut, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('popstate', handleTopSurfacePop);
    window.addEventListener('pagehide', saveSupportDocumentsOnExit);

    // Check URL for scenario ID
    const params = new URLSearchParams(window.location.search);
    const scenarioId = readBuilderScenarioId(window.location.search);
    const isLiveJoin = params.get('live') === '1';
    const aiChangesValues = params.getAll('aiChanges');
    const wantsAiChanges = aiChangesValues.length === 1 && aiChangesValues[0] === '1';
    const settingsValues = params.getAll('settings');
    const wantsFacilitationSettings =
      settingsValues.length === 1 && settingsValues[0] === 'facilitation';

    // A bare `/builder` resumes where you left off — it's reached by a
    // bookmark, a typed URL, or the "Open the builder" / "Open builder" nav
    // links, none of which mean "mint me an empty Scenario". The failure that
    // costs real work is arriving to a blank canvas when you wanted your
    // Scenario back.
    //
    // `?new=1` is the OPPOSITE intent, and it has to be explicit: the library's
    // "Create new" used to be a bare /builder link, so resume alone turned a
    // button that promises a blank Scenario into one that reopens an existing
    // one — and then auto-save would write the author's "new" work over it.
    // The label was always the signal; now the URL carries it.
    //
    // The flag is stripped immediately. Left in place it would mint a fresh
    // Scenario on every refresh, which is the original abandoned-workspace bug
    // wearing a different hat.
    //
    // Both resume paths fail closed: `loadScenario` returns false for an id the
    // library doesn't know (deleted, or another profile's), and we mint a fresh
    // Scenario exactly as before.
    const wantsFresh = params.get('new') === '1';
    if (wantsFresh) {
      params.delete('new');
      const query = params.toString();
      history.replaceState(
        null,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
    }

    let requestedScenarioLoaded = false;
    if (scenarioId) {
      requestedScenarioLoaded = loadScenario(scenarioId);
      if (requestedScenarioLoaded) rememberScenarioOnce(scenarioId);
      else newScenario();
    } else if (wantsFresh) {
      newScenario();
    } else {
      const resumeId = readLastBuilderScenario();
      if (resumeId && loadScenario(resumeId)) {
        syncScenarioIdInUrl(resumeId);
        rememberedScenarioId = resumeId;
      } else {
        newScenario();
      }
    }

    // `aiChanges=1` is a one-shot instruction tied to the explicit requested
    // Scenario. Consume it only after the load decision, preserve every other
    // query coordinate and the hash, and open exactly once only when that exact
    // Scenario is now in Builder. Duplicate/unknown values are removed but never
    // treated as permission to open against a fallback or freshly minted Scenario.
    if (aiChangesValues.length > 0) {
      params.delete('aiChanges');
      const query = params.toString();
      history.replaceState(
        history.state,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
      if (wantsAiChanges && scenarioId && requestedScenarioLoaded) {
        openAiChangesReview();
      }
    }

    // Scenario Home can link to one canonical Scenario-owned settings section.
    // Consume the coordinate once so refresh does not keep reopening the panel.
    if (settingsValues.length > 0) {
      params.delete('settings');
      const query = params.toString();
      history.replaceState(
        history.state,
        '',
        `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`
      );
      if (wantsFacilitationSettings && scenarioId && requestedScenarioLoaded) {
        openSettings({ kind: 'facilitation' });
      }
    }

    // Compact bootstrap uses `#liveCapability=`; legacy `.live` snapshot links
    // still hand off through `#roomKey=`. Read either bearer value and strip it
    // immediately before validating/joining.
    if (isLiveJoin) {
      const hash = window.location.hash;
      const prefix = hash.startsWith('#liveCapability=')
        ? '#liveCapability='
        : hash.startsWith('#roomKey=')
          ? '#roomKey='
          : null;
      if (prefix) {
        const capability = hash.slice(prefix.length);
        history.replaceState(null, '', window.location.pathname + window.location.search);
        const parsed = parseLiveCapability(capability);
        if (parsed.ok) void joinLiveSession(parsed.capability);
      }
    }
  });

  // Onboarding tour (dd-2026-07-11 §6) — the genuinely-first builder open
  // only (no localStorage-persisted scenarios anywhere, tour unseen). Never
  // fires for a returning user; never mid-work. Gated on !isLiteMode because
  // TourSpotlight and every anchor the tour points at render in the Full
  // branch only: a desktop-mode phone (width ≥640 but coarse pointer → Lite)
  // would otherwise start the tour invisibly against UI that doesn't exist.
  // As an effect (not onMount) the Lite → "Full editor" switch starts the
  // tour at the moment the builder becomes visible; the store's own guards
  // (seen / scenarios>0 / already running / <640px) keep it idempotent.
  $effect(() => {
    if (!isLiteMode) maybeAutoStartFirstRun();
  });

  onDestroy(() => {
    window.removeEventListener('keydown', handleSearchShortcut, true);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('popstate', handleTopSurfacePop);
    window.removeEventListener('pagehide', saveSupportDocumentsOnExit);
    layoutRequests.invalidate();
    clearTimeout(layoutFitTimer);
    clearTimeout(aiEditKitFailureTimer);
    clearTimeout(aiChangesResultNoticeTimer);
    // Clean session end: leaving the builder (navigating away, closing the
    // tab) ends any active live session rather than leaving a ghost peer
    // connected with nobody watching it.
    void endLiveSession();
  });

  // Helper to find output label for an edge
  function getOutputLabel(sourceNodeId: string, sourceHandle: string | undefined): string {
    const scenario = get(currentScenario);
    if (!scenario) return '';
    return getChoice(scenario, sourceNodeId, sourceHandle).output?.label || '';
  }

  // Sync scenario store -> Svelte Flow (one-way, on store change)
  $effect(() => {
    if ($currentScenario && !isSyncing) {
      isSyncing = true;
      const overlay = layoutRouteOverlay;
      const routesByEdgeId =
        overlay &&
        overlay.scenario === $currentScenario &&
        overlay.direction === $settings.layoutDirection
          ? overlay.routesByEdgeId
          : null;

      nodes = $currentScenario.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: { ...node.position },
        data: { ...node.data },
        selectable: true,
        draggable: true,
      }));

      // Count edges per source→target pair so parallel edges (e.g. two choices
      // that converge on one node) can be fanned apart instead of stacking.
      const pairTotal = new Map<string, number>();
      for (const e of $currentScenario.edges) {
        const k = `${e.source}->${e.target}`;
        pairTotal.set(k, (pairTotal.get(k) ?? 0) + 1);
      }
      const pairSeen = new Map<string, number>();

      // Map edges with labels from outputs
      edges = $currentScenario.edges.map((edge) => {
        const label = getOutputLabel(edge.source, edge.sourceHandle);
        const key = `${edge.source}->${edge.target}`;
        const parallelCount = pairTotal.get(key) ?? 1;
        const parallelIndex = pairSeen.get(key) ?? 0;
        pairSeen.set(key, parallelIndex + 1);
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle,
          // Custom edge for every edge: draws a plain smoothstep when unlabeled,
          // and fans parallel edges apart via a center offset.
          type: 'labeled',
          data: {
            label: $settings.showEdgeLabels && label ? label : '',
            parallelIndex,
            parallelCount,
            route: routesByEdgeId?.get(edge.id),
          },
          animated: false,
          selectable: true,
          markerEnd: { type: 'arrowclosed' as const },
        };
      });

      // Reset sync flag after a tick
      setTimeout(() => {
        isSyncing = false;
      }, 0);
    }
  });

  function invalidateLayoutOverlay() {
    layoutRequests.invalidate();
    clearTimeout(layoutFitTimer);
    layoutRouteOverlay = null;
  }

  // Absolute ELK routes are tied to the solved positions. Drop them as soon as
  // a manual drag starts, before the scenario store receives the final position.
  function handleNodeDragStart() {
    invalidateLayoutOverlay();
  }

  // Persist the whole drag, including selected groups, as one undoable move.
  function handleNodeDragStop(event: Parameters<NonNullable<NodeEvents['onnodedragstop']>>[0]) {
    moveNodes(
      event.nodes.map((node) => ({
        nodeId: node.id,
        position: { x: node.position.x, y: node.position.y },
      }))
    );
  }

  // Handle new connections
  function handleConnect(connection: Connection) {
    connectCanvasHandles(connection);
  }

  // Gate ALL canvas deletions (Delete key, programmatic): protect the start node
  // and confirm node deletions. Returning false cancels; returning a trimmed set
  // deletes only those. Honors the "don't ask again" setting via confirmDeleteNode.
  async function handleBeforeDelete(event: {
    nodes: Node[];
    edges: Edge[];
  }): Promise<boolean | { nodes: Node[]; edges: Edge[] }> {
    const scenario = get(currentScenario);
    const entryId = scenario ? getStartNode(scenario)?.id : undefined;
    const deletableNodes = event.nodes.filter((n) => n.id !== entryId);
    // Nothing actually deletable (e.g. only the start node was selected).
    if (deletableNodes.length === 0 && event.edges.length === 0) return false;
    if (deletableNodes.length > 0) {
      const ok = await confirmDeleteNode(deletableNodes.length);
      if (!ok) return false;
    }
    // If we filtered out the protected start node, hand back the trimmed set.
    if (deletableNodes.length !== event.nodes.length) {
      return { nodes: deletableNodes, edges: event.edges };
    }
    return true;
  }

  // Handle node deletion via keyboard
  function handleDelete(event: { nodes: Node[]; edges: Edge[] }) {
    const scenario = get(currentScenario);
    const entryId = scenario ? getStartNode(scenario)?.id : undefined;
    for (const node of event.nodes) {
      if (node.id !== entryId) {
        removeNode(node.id);
      }
    }
    for (const edge of event.edges) {
      removeEdge(edge.id);
    }
  }

  function selectNodeFromExplorer(id: string) {
    // Single Explorer click = peek (ephemeral tab), VS-Code style. On a coarse
    // mobile layout the editor lives in the canvas column, so reveal that column
    // as part of the same navigation instead of opening a hidden Scene tab.
    openTab(id, false);
    mobileView = 'canvas';
  }

  // Tap/click a node: single = select + contextual menu; double = open the editor.
  // Unified across desktop + mobile (right-click opens the same menu). This keeps
  // a single tap from taking over the screen and surfaces per-node actions.
  let lastNodeClick: { id: string; time: number } | null = null;

  function pointerXY(e: MouseEvent | TouchEvent): { x: number; y: number } {
    if ('clientX' in e) return { x: e.clientX, y: e.clientY };
    const t = e.changedTouches?.[0] ?? e.touches?.[0];
    return {
      x: t?.clientX ?? window.innerWidth / 2,
      y: t?.clientY ?? window.innerHeight / 2,
    };
  }

  function openNodeEditor(nodeId: string) {
    // Explicit open (double-click / context menu / create) = a pinned tab.
    contextMenu = null;
    openTab(nodeId, true);
  }

  function requestSceneRename(nodeId: string) {
    // On coarse/mobile layouts the Explorer and editor occupy different host
    // views. Reveal the canonical title field before the focus effect runs.
    mobileView = 'canvas';
    pendingSceneRenameId = nodeId;
    openNodeEditor(nodeId);
  }

  function handleNodeClick(event: { node: Node; event: MouseEvent | TouchEvent }) {
    // If in click-to-connect mode, complete the connection
    if ($connectionState.isConnecting && $connectionState.sourceNodeId) {
      // Target legality lives in isValidConnectionTarget (review repair,
      // 2026-08-10): never the source itself, never the entry Scene. An
      // illegal target cancels the pending connection with no edge written —
      // the same semantics a self-click always had.
      const scenarioNow = get(currentScenario);
      const entryId = scenarioNow ? getStartNode(scenarioNow)?.id : undefined;
      if (isValidConnectionTarget($connectionState, event.node.id, entryId)) {
        addScenarioEdge({
          id: uuidv4(),
          source: $connectionState.sourceNodeId,
          target: event.node.id,
          sourceHandle: $connectionState.sourceOutputId ?? undefined,
        });
      }
      cancelConnection();
      return;
    }

    // If the editor is already open, a click just switches it to the clicked
    // node — peeking it into a tab (replaces the current ephemeral tab).
    if (showNodeEditor) {
      openTab(event.node.id, false);
      return;
    }

    const now = Date.now();
    // Double-click/tap → open the full editor.
    if (lastNodeClick && lastNodeClick.id === event.node.id && now - lastNodeClick.time < 350) {
      lastNodeClick = null;
      openNodeEditor(event.node.id);
      return;
    }
    lastNodeClick = { id: event.node.id, time: now };

    // Single click/tap → select + contextual menu anchored at the pointer.
    selectedEdgeId = null;
    selectedNodeId.set(event.node.id);
    paneMenu = null;
    contextMenu = { ...pointerXY(event.event), nodeId: event.node.id };
  }

  function handleEdgeClick(event: { edge: Edge }) {
    if ($connectionState.isConnecting) {
      cancelConnection();
      return;
    }

    selectedEdgeId = event.edge.id;
    // Switch to the canvas to show the edge panel, but keep the open tabs in the
    // strip (the working session isn't over — you can hop back into a Scene).
    showNodeEditor = false;
  }

  // Convert screen coordinates to flow coordinates by reading the viewport
  // transform from the DOM. Svelte Flow's useSvelteFlow() hook only works in
  // child components of the flow, so we read the pane transform directly.
  function screenToFlow(clientX: number, clientY: number): FlowPosition {
    const pane = document.querySelector('.svelte-flow__pane');
    const viewport = document.querySelector('.svelte-flow__viewport');
    if (!pane || !viewport) return { x: 250, y: 100 };

    const rect = pane.getBoundingClientRect();
    const t = new DOMMatrixReadOnly(window.getComputedStyle(viewport).transform);
    const zoom = t.a || 1;
    return {
      x: (clientX - rect.left - t.e) / zoom,
      y: (clientY - rect.top - t.f) / zoom,
    };
  }

  // Center of the visible canvas, in flow coordinates
  function viewportCenter(): FlowPosition {
    const pane = document.querySelector('.svelte-flow__pane');
    if (!pane) return { x: 250, y: 100 };
    const rect = pane.getBoundingClientRect();
    return screenToFlow(rect.left + rect.width / 2, rect.top + rect.height / 2);
  }

  // Steady-viewport discipline (Excalidraw study, dd-2026-07-11 §4/§5b): only
  // pan when a flow-space box is NOT already comfortably visible. Approximate
  // node size — the real (measured) size isn't known yet for a node that
  // hasn't rendered a single frame.
  function isPositionInView(
    pos: FlowPosition,
    size: { width: number; height: number } = { width: 280, height: 150 },
    margin = 40
  ): boolean {
    if (!flowApi) return true; // no API yet — don't fight for the viewport
    const pane = document.querySelector('.svelte-flow__pane');
    if (!pane) return true;
    const rect = pane.getBoundingClientRect();
    const vp = flowApi.getViewport();
    const left = -vp.x / vp.zoom;
    const top = -vp.y / vp.zoom;
    const right = left + rect.width / vp.zoom;
    const bottom = top + rect.height / vp.zoom;
    return (
      pos.x - margin >= left &&
      pos.x + size.width + margin <= right &&
      pos.y - margin >= top &&
      pos.y + size.height + margin <= bottom
    );
  }

  // Where a new node should go when no explicit position was given:
  // offset from the selected node (following the layout direction) so it
  // lands where the author is working, else viewport center. Nudges off
  // occupied spots so repeated creates don't stack.
  function smartCreatePosition(): FlowPosition {
    const scenario = get(currentScenario);
    const selId = get(selectedNodeId);
    const selected = selId ? scenario?.nodes.find((n) => n.id === selId) : undefined;

    let pos: FlowPosition = selected
      ? $settings.layoutDirection === 'LR'
        ? { x: selected.position.x + 300, y: selected.position.y }
        : { x: selected.position.x, y: selected.position.y + 170 }
      : viewportCenter();

    const occupied = (p: FlowPosition) =>
      scenario?.nodes.some(
        (n) => Math.abs(n.position.x - p.x) < 60 && Math.abs(n.position.y - p.y) < 60
      ) ?? false;

    let guard = 0;
    while (occupied(pos) && guard++ < 20) {
      pos = { x: pos.x + 50, y: pos.y + 50 };
    }
    return pos;
  }

  // Minimap blocks mirror the canvas node colors (same preset themes)
  const MINIMAP_COLORS: Record<VisualPreset, string> = {
    start: '#a855f7',
    decision: '#3b82f6',
    passthrough: '#64748b',
    success: '#22c55e',
    failure: '#ef4444',
    neutral: '#6b7280',
    terminal: '#6b7280',
    generic: '#94a3b8',
  };

  function minimapNodeColor(node: Node): string {
    const scenario = get(currentScenario);
    const scenarioNode = scenario?.nodes.find((n) => n.id === node.id);
    if (!scenario || !scenarioNode) return '#94a3b8';
    return MINIMAP_COLORS[inferVisualPreset(scenarioNode, scenario)];
  }

  // Manual double-click detection — Svelte Flow has no pane dblclick event
  let lastPaneClickAt = 0;
  let lastPaneClickPos = { x: 0, y: 0 };

  function handlePaneClick(event: { event: MouseEvent }) {
    // Cancel click-to-connect if active
    if ($connectionState.isConnecting) {
      cancelConnection();
      return;
    }

    // Clicking empty canvas deselects, but the tab strip persists on the canvas —
    // so we just drop the selection/edit view and keep the open tabs.
    showNodeEditor = false;
    selectedNodeId.set(null);
    selectedEdgeId = null;
    closeContextMenu();

    const me = event.event;
    const now = Date.now();
    const moved =
      Math.abs(me.clientX - lastPaneClickPos.x) > 8 ||
      Math.abs(me.clientY - lastPaneClickPos.y) > 8;
    if (now - lastPaneClickAt < 350 && !moved) {
      createNode(screenToFlow(me.clientX, me.clientY));
      lastPaneClickAt = 0;
      return;
    }
    lastPaneClickAt = now;
    lastPaneClickPos = { x: me.clientX, y: me.clientY };
  }

  // Create a generic node. Visual preset and behavior derive from structure.
  function createNode(position?: FlowPosition) {
    const pos = position ?? { x: 250, y: nodes.length * 120 + 100 };

    const newNode: ScenarioNode = {
      id: uuidv4(),
      type: 'node',
      position: pos,
      data: {
        title: 'New Node',
        content: '',
        outputs: [],
      },
    };
    addScenarioNode(newNode);

    // Add-node-moves-view (dd-2026-07-11 §5b): ease the viewport to the new
    // node if it landed outside the current view — steady-viewport discipline,
    // so we skip the pan entirely when it's already comfortably visible.
    if ($settings.followNewNode && !isPositionInView(pos)) {
      flowApi?.setCenter(pos.x + 140, pos.y + 75, { duration: 300 });
    }
    justCreatedNodeId = newNode.id;

    // Open the editor for immediate configuration — pinned (you're authoring it).
    openNodeEditor(newNode.id);
  }

  /**
   * Keep `?id=` pointing at the scenario actually being edited.
   *
   * Bare `/builder` mints a scenario with `newScenario()` and auto-save then
   * persists it — but nothing ever put its id in the URL, so a refresh ran the
   * same mount path again and minted ANOTHER one. The work wasn't destroyed
   * (it's indexed, reachable from the library) but it was silently abandoned:
   * canvas back to one node, editor closed. The per-scenario workspace record
   * was never the problem — it's keyed by scenario id, and the id it was keyed
   * to was the one the builder stopped opening.
   *
   * Stamped on SAVE rather than on mount so the URL only ever names a scenario
   * that is really in the library: a `?id=` for something never persisted would
   * be a link that quietly resolves to a different, empty scenario.
   *
   * `replaceState`, not `pushState` — this is the same document, and Back
   * should still leave the builder rather than walk a history of ids the user
   * never chose to visit.
   */
  function syncScenarioIdInUrl(id: string): void {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('id') === id) return;
    url.searchParams.set('id', id);
    history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  /**
   * The resume pointer means "the Scenario this builder most recently OPENED",
   * so it's written once per Scenario and not again on every auto-save.
   *
   * Rewriting it on each save made it mean "most recently saved", which two
   * tabs get wrong: open A in one tab and B in another, and an auto-save timer
   * still pending in tab A puts A back as the resume target after B was opened.
   * Background tabs have their timers throttled, so that stale write can land
   * arbitrarily late. Writing once collapses the window to the moment of
   * opening, which is the thing the pointer is actually about.
   */
  let rememberedScenarioId: string | null = null;
  function rememberScenarioOnce(id: string): void {
    if (rememberedScenarioId === id) return;
    rememberedScenarioId = id;
    rememberLastBuilderScenario(id);
  }

  /** Persist, then point the URL at whatever we just persisted. */
  function persistScenario(): boolean {
    if (!flushPendingSupportDocuments()) return false;
    const ok = save();
    if (ok) {
      const id = get(currentScenario)?.id;
      if (id) {
        syncScenarioIdInUrl(id);
        // A Scenario minted in this tab becomes resumable at its FIRST save —
        // that's the moment it's really in the library. Later saves don't touch
        // the pointer.
        rememberScenarioOnce(id);
      }
    }
    return ok;
  }

  function saveSupportDocumentsOnExit() {
    if (
      (pinnedDocument || settingsSheet) &&
      flushPendingSupportDocuments() &&
      get(hasUnsavedChanges)
    )
      save();
  }

  function handleSave() {
    const ok = persistScenario();
    saveStatus = ok ? 'saved' : 'error';
    if (ok) showSavedToast();
  }

  // Auto-save: debounce-persist on edit (local-first). The top-bar Save button is
  // now a quiet 'Saved/Saving' status; Ctrl+S or clicking it forces a save now.
  // 'error' = the localStorage write FAILED (quota exceeded is the usual cause)
  // — surfaced honestly instead of a false green "Saved".
  let saveStatus = $state<'saved' | 'saving' | 'error'>('saved');
  let autosaveReady = false;
  let autosaveTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void $currentScenario; // re-run on every scenario mutation
    if (!autosaveReady) {
      autosaveReady = true; // skip the initial load — only auto-save real edits
      return;
    }
    if (!get(hasUnsavedChanges)) return;
    saveStatus = 'saving';
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      saveStatus = persistScenario() ? 'saved' : 'error';
    }, 800);
  });

  // Brief acknowledgement when the user explicitly saves (Ctrl+S / clicks status).
  let savedToast = $state(false);
  let savedToastTimer: ReturnType<typeof setTimeout> | undefined;
  function showSavedToast() {
    savedToast = true;
    clearTimeout(savedToastTimer);
    savedToastTimer = setTimeout(() => (savedToast = false), 1800);
  }

  let activeBuilderNotice = $derived.by((): BuilderNotice | null => {
    if (aiEditKitLocalFailure) {
      return {
        kind: 'ai-edit-kit-failure',
        role: 'alert',
        message: aiEditKitLocalFailure,
        result: null,
      };
    }
    if ($historyNotice) {
      return { kind: 'history', role: 'status', message: $historyNotice, result: null };
    }
    if (aiChangesResultNotice) {
      return aiChangesResultNotice.ok
        ? {
            kind: 'ai-changes-saved',
            role: 'status',
            message: 'AI changes applied and saved.',
            result: aiChangesResultNotice,
          }
        : {
            kind: 'ai-changes-rejected',
            role: 'alert',
            message: `AI changes were not applied. ${aiChangesResultNotice.message}`,
            result: aiChangesResultNotice,
          };
    }
    if (savedToast) {
      return {
        kind: 'saved',
        role: 'status',
        message: 'Saved. Auto-save is on',
        result: null,
      };
    }
    return null;
  });

  async function requestLayout(intent: LayoutIntent) {
    // The permanent Auto-layout affordance remains Tidy all. Place-new already
    // uses smartCreatePosition without moving existing nodes; tidy-selection is
    // an internal seam until multi-selection has an intentional product model.
    if (intent.kind !== 'tidy-all' || nodes.length === 0) return;

    const scenarioSnapshot = get(currentScenario);
    if (!scenarioSnapshot) return;
    const settingsSnapshot = get(settings);
    const requestId = layoutRequests.begin();
    clearTimeout(layoutFitTimer);

    const inputNodes = nodes.map((node) => ({
      ...node,
      position: { ...node.position },
      measured: node.measured ? { ...node.measured } : undefined,
      data: { ...node.data },
    }));
    const inputEdges = edges.map((edge) => ({
      ...edge,
      data: edge.data ? { ...edge.data } : undefined,
    }));

    let result: LayoutResult;
    try {
      result = await layoutEngines[settingsSnapshot.layoutEngine].layoutResult(
        inputNodes,
        inputEdges,
        { direction: settingsSnapshot.layoutDirection }
      );
    } catch (error) {
      if (layoutRequests.isCurrent(requestId)) {
        console.warn('Auto-layout could not produce a valid result.', error);
      }
      return;
    }

    const validationError = validateLayoutResult(
      result,
      inputNodes.map((node) => node.id),
      inputEdges.map((edge) => edge.id)
    );
    const currentSettings = get(settings);
    if (
      validationError ||
      !layoutRequests.isCurrent(requestId) ||
      get(currentScenario) !== scenarioSnapshot ||
      currentSettings.layoutEngine !== settingsSnapshot.layoutEngine ||
      currentSettings.layoutDirection !== settingsSnapshot.layoutDirection
    ) {
      if (validationError && layoutRequests.isCurrent(requestId)) {
        console.warn(`Auto-layout result was ignored: ${validationError}`);
      }
      return;
    }

    // Commit only after the asynchronous solve has succeeded and is still
    // current. moveNodes records all changed positions as one undoable step.
    moveNodes(
      result.nodes.map((node) => ({ nodeId: node.id, position: node.position })),
      'Auto-layout'
    );

    const committedScenario = get(currentScenario);
    if (!committedScenario || committedScenario.id !== scenarioSnapshot.id) return;
    layoutRouteOverlay = {
      scenario: committedScenario,
      direction: settingsSnapshot.layoutDirection,
      routesByEdgeId: new Map((result.edgeRoutes ?? []).map((route) => [route.edgeId, route])),
    };

    // Auto-layout is an explicit reorganize → fit the viewport so the result is
    // visible. Guard the deferred fit so a newer request/edit cannot move the
    // viewport after this result has become stale.
    layoutFitTimer = setTimeout(() => {
      const latestSettings = get(settings);
      if (
        layoutRequests.isCurrent(requestId) &&
        get(currentScenario) === committedScenario &&
        latestSettings.layoutDirection === settingsSnapshot.layoutDirection
      ) {
        flowApi?.fitView({ padding: 0.2, duration: 400 });
      }
    }, 60);
  }

  async function handleAutoLayout() {
    await requestLayout({ kind: 'tidy-all' });
  }

  function toggleSettings() {
    if (showSettings) closeSettings();
    else openSettings();
  }

  // "Variables" (app menu / ⌘K / mobile nav) opens the EXPLORER on its
  // Variables tab — the one state-editing surface. Works from within the Scene
  // editor too (the Explorer stays visible beside it on desktop); on coarse
  // pointers the Explorer is the full-screen outline view, so switch to it.
  function openVariables() {
    explorerTab = 'variables';
    if (pinnedDocument) pinExplorerExpanded = true;
    else explorerPanel.setCollapsed(false);
    if (window.matchMedia?.('(pointer: coarse)').matches) mobileView = 'outline';
    closeSettings({ restoreFocus: false });
    showMoreSheet = false;
  }

  // SOLE entry point for opening the computed-definition editor — every future
  // caller (command palette, canvas logic-chip, search result) MUST route here.
  // Context-aware: an OPEN Scene editor hosts the definition in its right
  // inspector (openComputed); the floating panel is the canvas-context host.
  // The optional-chaining fallback keeps the floating panel if the ref is unbound.
  function openComputedEditor(id: string | null) {
    if (showNodeEditor && sceneEditor?.openComputed) sceneEditor.openComputed(id);
    else computedEditor = { id };
  }

  // R4 hybrid, a ∑-name click in the Lens (PreviewSection, inside the Scene
  // editor's OWN subtree) requests `openComputedDefinition` over the
  // lensNavStore side-channel — reacted to HERE rather than inside the editor
  // itself so it reuses the SOLE `openComputedEditor` entry point above
  // (context-aware: the open editor's inspector when a Scene is open, the
  // floating panel otherwise), instead of duplicating that routing decision.
  // Snapshot whatever's already in the store at mount — see AiryExplorer's
  // matching `revealStateRequest` guard for why a fresh mount must not replay
  // a stale leftover request instead of only reacting to new ones.
  let lastComputedNavNonce = get(openComputedRequest)?.nonce ?? -1;
  $effect(() => {
    const req = $openComputedRequest;
    if (!req || req.nonce === lastComputedNavNonce) return;
    lastComputedNavNonce = req.nonce;
    openComputedEditor(req.id);
  });

  let lastScenarioDefaultsNavNonce = get(openScenarioDefaultsRequest)?.nonce ?? -1;
  $effect(() => {
    const req = $openScenarioDefaultsRequest;
    if (!req || req.nonce === lastScenarioDefaultsNavNonce) return;
    lastScenarioDefaultsNavNonce = req.nonce;
    if (req.sourceKind !== 'style-lens') return;
    const scenario = $currentScenario;
    if (!scenario?.nodes.some((node) => node.id === req.originSceneId)) return;
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    openSettings({ kind: 'scenario-presentation', mode: req.mode }, opener);
  });

  function openBuilderTest(destination: string) {
    let child: Window | null = null;
    let issuerReleased = false;
    try {
      child = window.open('about:blank', '_blank');
      if (!child) throw new Error('Popup blocked');
      child.opener = null;
      clearClonedProtectedCheckpoints(child.sessionStorage);
      issuerReleased = releaseBuilderTestLaunch(destination);
      if (!issuerReleased) throw new Error('Ticket unavailable');
      child.location.replace(destination);
    } catch {
      child?.close();
      if (!issuerReleased && !releaseBuilderTestLaunch(destination)) {
        window.alert(
          'Test mode did not open. A test ticket may remain in this tab. Close the tab before retrying.'
        );
      } else window.alert('Test mode did not open. Allow popups and site storage, then retry.');
    }
  }

  // Test the entire scenario from start
  function handleTestScenario() {
    const scenario = get(currentScenario);
    if (!scenario) return;

    // Save first if there are unsaved changes
    if (get(hasUnsavedChanges)) {
      save();
    }

    // Test mode is a one-use sessionStorage capability, not a URL flag. If the
    // ticket cannot be stored, do not silently open a normal persisted run.
    const destination = issueBuilderTestLaunch(scenario);
    if (!destination) {
      window.alert('Test mode could not be opened in this browser.');
      return;
    }
    openBuilderTest(destination);
  }

  // Command palette registry — the scalable action surface. Adding a feature =
  // registering a command here, not adding a button to a bar.
  // Leave the builder for any app route, guarding unsaved work with a confirm.
  async function leaveTo(url: string) {
    if (!flushPendingSupportDocuments() || get(hasUnsavedChanges)) {
      const ok = await confirmAction({
        title: 'Leave the builder?',
        message: 'You have unsaved changes. Save first, or leave to discard them.',
        confirmLabel: 'Leave',
        cancelLabel: 'Stay',
        danger: true,
      });
      if (!ok) return;
    }
    window.location.href = url;
  }
  // "Get out of the sandbox" → the scenario Workspaces (/scenarios), matching the
  // top-bar logo. The marketing landing (/) isn't a useful in-builder target.
  async function exitToWorkspaces() {
    await leaveTo('/scenarios');
  }

  // Export the current scenario as a downloadable .cynario file (reuses
  // storage) — or a `.cynario.zip` bundle when it references uploaded media
  // (video-upload v3; downloadScenario decides, zero change otherwise). A
  // large bundle gets a heads-up confirm first, mirroring ExportBundleSheet's
  // "large" warning tone/threshold.
  async function handleExportForLms() {
    if (!flushPendingSupportDocuments()) return;
    const scenario = get(currentScenario);
    if (!scenario) return;
    if (getScenarioProvenance(scenario.id)) {
      const disclosed = await confirmAction({
        title: 'Export this protected-source scenario for an LMS?',
        message:
          'The SCORM ZIP contains plaintext Scenario prose and media for the LMS to store and deliver. Anyone with access to the package may be able to read or redistribute that content. Only continue if you are allowed to disclose the original protected content.',
        confirmLabel: 'Continue to LMS export',
      });
      if (!disclosed) return;
    }
    showScormExport = true;
  }

  const buildScormPackage: ScormPackageBuilder = async ({ content, scorePolicy }) => {
    const preflight = await preflightScorm12Export({ content, scorePolicy });
    if ('summary' in preflight || !preflight.ok) {
      throw new Error('SCORM package build requires a successful current preflight.');
    }
    const resources = await loadScorm12BuildResources();
    return buildScorm12Package({ content, scorePolicy, preflight, resources });
  };

  let scenarioExportBusy = $state(false);
  let scenarioExportMessage = $state('');
  async function handleExport() {
    if (!flushPendingSupportDocuments()) return;
    const scenario = get(currentScenario);
    if (!scenario || scenarioExportBusy) return;
    scenarioExportBusy = true;
    scenarioExportMessage = '';
    try {
      const protectedSource = !!getScenarioProvenance(scenario.id);
      if (protectedSource) {
        const disclosed = await confirmAction({
          title: 'Export this protected-source scenario?',
          message:
            'This creates a plaintext copy outside Cynario. Anyone who receives it can read, edit, and redistribute it. Only continue if you are allowed to disclose the original protected content.',
          confirmLabel: 'Export plaintext copy',
        });
        if (!disclosed) {
          scenarioExportMessage = 'Export cancelled.';
          return;
        }
      }
      const outcome = await downloadScenario(scenario, {
        allowProtectedDisclosure: protectedSource,
      });
      scenarioExportMessage =
        outcome === 'cancelled' ? 'Export cancelled.' : 'Scenario downloaded.';
    } catch {
      scenarioExportMessage =
        'The Scenario could not be exported. It remains stored in this browser.';
    } finally {
      scenarioExportBusy = false;
    }
  }

  const commands: Command[] = [
    {
      id: 'add-node',
      label: 'Add node',
      group: 'Create',
      shortcut: 'N',
      icon: 'M12 4v16m8-8H4',
      run: () => createNode(smartCreatePosition()),
    },
    {
      id: 'test',
      label: 'Test scenario',
      group: 'Run',
      keywords: 'play run preview',
      icon: 'M5 3l14 9-14 9V3z',
      run: handleTestScenario,
    },
    {
      id: 'share',
      label: 'Share scenario',
      group: 'Run',
      shortcut: 'Ctrl+Shift+S',
      keywords: 'link encrypt qr export collaborate',
      icon: 'M12 16V4m0 0L8 8m4-4 4 4M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4',
      run: () => openShare(),
    },
    {
      id: 'auto-layout',
      label: 'Auto-layout',
      group: 'Layout',
      keywords: 'arrange tidy',
      icon: 'M4 6h16M4 10h10M4 14h16M4 18h10',
      run: handleAutoLayout,
    },
    {
      id: 'fit-view',
      label: 'Fit to view',
      group: 'View',
      keywords: 'center zoom recenter reset',
      icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4',
      run: () => flowApi?.fitView({ padding: 0.2, duration: 400 }),
    },
    {
      id: 'show-tour',
      label: 'Show the builder tour',
      group: 'Help',
      keywords: 'onboarding help walkthrough guide tutorial',
      icon: 'M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
      run: () => startTour(getTour('builder-first-run'), tourCtx),
    },
    {
      id: 'exit-home',
      label: 'Back to Workspaces',
      group: 'Navigate',
      keywords: 'back leave close quit exit home workspaces scenarios my',
      icon: 'M10 19l-7-7m0 0l7-7m-7 7h18',
      run: exitToWorkspaces,
    },
    {
      id: 'variables',
      label: 'Variables & state',
      group: 'Edit',
      keywords: 'state explorer',
      icon: 'M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4',
      run: openVariables,
    },
    {
      id: 'settings',
      label: 'Settings',
      group: 'Edit',
      keywords: 'preferences options',
      icon: 'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
      run: () => openSettings(),
    },
    {
      id: 'save',
      label: 'Save scenario',
      group: 'File',
      shortcut: '⌘S',
      icon: 'M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3',
      run: handleSave,
    },
    {
      id: 'undo',
      label: 'Undo',
      group: 'Edit',
      shortcut: '⌘Z',
      icon: 'M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6',
      run: () => undo(),
    },
    {
      id: 'redo',
      label: 'Redo',
      group: 'Edit',
      shortcut: '⌘⇧Z',
      icon: 'M21 10h-10a8 8 0 00-8 8v2M21 10l-6 6m6-6l-6-6',
      run: () => redo(),
    },
    ...APP_THEME_OPTIONS.map(({ value, label }) => ({
      id: `theme-${value}`,
      label: `Theme: ${label}`,
      group: 'Appearance',
      icon: 'M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
      run: () => setTheme(value),
    })),
  ];

  // Right-click context menu handler
  function handleNodeContextMenu(event: { event: MouseEvent; node: Node }) {
    event.event.preventDefault();
    paneMenu = null;
    contextMenu = {
      x: event.event.clientX,
      y: event.event.clientY,
      nodeId: event.node.id,
    };
  }

  function closeContextMenu() {
    contextMenu = null;
    paneMenu = null;
  }

  // Right-click on empty canvas
  function handlePaneContextMenu(event: { event: MouseEvent }) {
    event.event.preventDefault();
    contextMenu = null;
    paneMenu = { x: event.event.clientX, y: event.event.clientY };
  }

  function getPaneMenuItems(screenX: number, screenY: number) {
    return [
      {
        label: 'Add Node (N)',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>',
        action: () => createNode(screenToFlow(screenX, screenY)),
      },
      {
        label: 'Auto Layout',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"></path></svg>',
        action: handleAutoLayout,
      },
    ];
  }

  // Per-Scene actions shared by the canvas context menu and Explorer menu.
  // Every content mutation routes through scenarioStore so undo/redo and the
  // operation log see the same action regardless of where it was invoked.
  function duplicateNode(nodeId: string) {
    // Commit any in-flight debounced prose FIRST (review repair, 2026-08-10):
    // cloning from the store mid-debounce silently drops the last keystrokes.
    flushPendingProse();
    duplicateScenarioNode(nodeId);
  }

  async function deleteNodeFromExplorer(nodeId: string): Promise<void> {
    const scenario = get(currentScenario);
    if (!scenario || getStartNode(scenario)?.id === nodeId) return;
    if (await confirmDeleteNode(1)) removeNode(nodeId);
  }

  function addPathFromExplorer(nodeId: string): void {
    // Same flush rule as Duplicate — and it also disarms the stale-timer
    // clobber: a surviving debounce would otherwise overwrite the marker
    // this action is about to place.
    flushPendingProse();
    const scenario = get(currentScenario);
    const node = scenario?.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) return;

    // Reuse the canvas +path transaction: create the output AND its placed
    // marker as one undo step, then enter the blessed click-to-connect flow.
    const output = addPlacedChoice(
      nodeId,
      { type: 'button', label: `New ${PATH_LABELS.pathLower}` },
      { content: node.data.content ?? '', at: null }
    );
    startConnection(nodeId, output.id, output.label || PATH_LABELS.path);
    mobileView = 'canvas';
    showCanvas();
  }

  async function jumpToNodeOnCanvas(nodeId: string): Promise<void> {
    const scenario = get(currentScenario);
    const node = scenario?.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) return;

    cancelConnection();
    mobileView = 'canvas';
    showNodeEditor = false;
    selectedEdgeId = null;
    selectedNodeId.set(nodeId);
    await tick();
    const zoom = Math.max(flowApi?.getZoom() ?? 1, 0.8);
    flowApi?.setCenter(node.position.x + 140, node.position.y + 75, { zoom, duration: 300 });
  }

  // Launch an EPHEMERAL "Test this scene" run entering at `nodeId`. Scenario,
  // custom start, and sanitized overrides are bound into a one-use nonce ticket;
  // none can be activated by editing the Player URL. Save first so the Player's
  // storage read sees the current scene.
  function testScene(nodeId: string, overrides?: Record<string, unknown>) {
    const scenario = get(currentScenario);
    if (!scenario) return;
    testLaunchNonce++; // onboarding tour step 6's advance signal (dd §4)
    if (get(hasUnsavedChanges)) {
      save();
    }
    const destination = issueBuilderTestLaunch(scenario, { startNodeId: nodeId, overrides });
    if (!destination) {
      window.alert('Test mode could not be opened in this browser.');
      return;
    }
    openBuilderTest(destination);
  }

  // Context-menu "Test from here" — the same scene-entry launch, no overrides.
  function testFromNode(nodeId: string) {
    testScene(nodeId);
  }

  function getContextMenuItems(nodeId: string) {
    const scenario = get(currentScenario);
    const isStart = scenario ? getStartNode(scenario)?.id === nodeId : false;

    return [
      {
        label: 'Edit',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path></svg>',
        action: () => openNodeEditor(nodeId),
      },
      {
        label: 'Test from here',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"></path><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>',
        action: () => testFromNode(nodeId),
      },
      {
        label: 'Duplicate',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"></path></svg>',
        action: () => duplicateNode(nodeId),
        disabled: isStart,
      },
      { divider: true, label: '', action: () => {} },
      {
        label: 'Delete',
        icon: '<svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>',
        action: async () => {
          if (await confirmDeleteNode(1)) removeNode(nodeId);
        },
        disabled: isStart,
        danger: true,
      },
    ];
  }
</script>

{#if isLiteMode}
  <!-- The phone shell (dd-2026-07-12 mobile beginning-page design review) —
       the mobile DEFAULT. Bottom tabs (Scenes/Write/Play/More); the whole
       builder below is one tap away via More → "Full editor". Supersedes
       MobileLiteReader.svelte (v1: too basic per the owner's first real
       phone session). Desktop (isLiteMode always false there) never reaches
       this branch — byte-unchanged. -->
  <div class="flex h-full min-h-0 flex-col" inert={showSettings}>
    <BuilderPhoneNotice />
    <div class="min-h-0 flex-1">
      <MobileShell
        bind:this={mobileShell}
        referencePinned={!!pinnedDocument}
        inert={showSettings}
        onOpenSettings={(opener) => openSettings({ kind: 'root' }, opener)}
        onNavigateScenarioHome={() => {
          if ($currentScenario) {
            void leaveTo(`/scenarios/detail?id=${encodeURIComponent($currentScenario.id)}`);
          }
        }}
      />
    </div>
  </div>
{:else}
  <div
    class="builder-base flex h-full flex-col"
    class:has-reference={!!pinnedDocument}
    style:--reference-width={`${referenceWidth}px`}
    inert={showSettings}
    data-scenario-builder
    data-scenario-id={$currentScenario?.id ?? ''}
  >
    <!-- Toolbar -->
    <BuilderToolbar
      onShare={() => openShare()}
      onShareParticipant={(participantId) => openShare(participantId)}
      title={$currentScenario?.meta.title ?? ''}
      {saveStatus}
      onTitleInput={(v) => updateMeta({ title: v })}
      onTest={handleTestScenario}
      sceneOpen={showNodeEditor && !!$selectedNodeId}
      onTestScene={() => {
        if ($selectedNodeId) testScene($selectedNodeId);
      }}
      onSave={handleSave}
      onCommandPalette={() => (showCommandPalette = true)}
      onNavigateScenarioHome={() => {
        if ($currentScenario) {
          void leaveTo(`/scenarios/detail?id=${encodeURIComponent($currentScenario.id)}`);
        }
      }}
      onNavigateScenarios={() => leaveTo('/scenarios')}
      onNavigateMarketplace={() => leaveTo('/marketplace')}
      onExport={handleExport}
      onExportLms={handleExportForLms}
      onExportAiEditKit={() => void openAiEditKit()}
      onApplyAiChanges={openAiChangesReview}
      onToggleVariables={openVariables}
      onToggleSettings={toggleSettings}
    />
    <BuilderPhoneNotice />

    {#if showCommandPalette}
      <CommandPalette {commands} onclose={() => (showCommandPalette = false)} />
    {/if}

    <ShareModal
      open={showShareModal}
      scenario={$currentScenario}
      focusedParticipantId={focusedShareParticipantId}
      onclose={closeShare}
    />

    {#if $currentScenario}
      <ScormExportSheet
        open={showScormExport}
        content={{ kind: 'scenario', scenario: $currentScenario }}
        onBuildPackage={buildScormPackage}
        onclose={() => (showScormExport = false)}
      />
    {/if}

    <!-- Onboarding tour (dd-2026-07-11) — renders nothing while no tour is active. -->
    <TourSpotlight ctx={tourCtx} onreveal={revealTourTarget} />

    <!-- Main row: explorer, canvas, node editor. `relative` so the editor region
       can dock inside it (covering explorer + canvas) WITHOUT a full-screen
       takeover — the toolbar above and status bar below stay (integration, not
       takeover). -->
    <div class="relative flex min-h-0 flex-1">
      <!-- Explorer / Outline — docked pane on desktop, full-screen view on mobile
         (bottom-tab switched). Desktop: drag the shared border to resize
         (double-click resets), chevron collapses to a slim rail. Width +
         collapsed state persist via explorerPanel. -->
      <aside
        bind:this={explorerEl}
        style:--explorer-w={explorerWidth !== null && !explorerCollapsed
          ? `${explorerWidth}px`
          : undefined}
        class="{mobileView === 'outline'
          ? 'flex w-full'
          : 'hidden'} min-w-0 overflow-hidden flex-col border-border bg-surface fine:flex fine:shrink-0 fine:border-r {explorerCollapsed
          ? 'fine:w-9'
          : 'fine:w-[var(--explorer-w,15rem)]'}"
      >
        <!-- The full Explorer — always the mobile outline body; hidden on desktop
           only while collapsed to the rail. -->
        <div class="flex min-h-0 flex-1 flex-col {explorerCollapsed ? 'fine:hidden' : ''}">
          <AiryExplorer
            bind:tab={explorerTab}
            {searchFocusRequest}
            onOpenSearch={openScenarioSearch}
            onSearchHit={openSearchHit}
            onSelectNode={selectNodeFromExplorer}
            onRenameNode={requestSceneRename}
            onDeleteNode={deleteNodeFromExplorer}
            onDuplicateNode={duplicateNode}
            onAddPathFromNode={addPathFromExplorer}
            onJumpToCanvas={jumpToNodeOnCanvas}
            onOpenScenarioPresentation={(opener) =>
              openSettings({ kind: 'scenario-presentation', mode: 'decision' }, opener)}
            editing={showNodeEditor}
            onEditComputed={openComputedEditor}
            collapsed={explorerCollapsed}
            onToggleCollapse={toggleExplorerCollapsed}
          />
        </div>
        {#if explorerCollapsed}
          <!-- slim rail (desktop): the WHOLE rail is one expand target — the chevron
             AND the vertical "Explorer" word both uncollapse (symmetric with the
             title-click collapse). -->
          <div class="hidden min-h-0 flex-1 flex-col items-center pt-2 fine:flex">
            <button
              type="button"
              aria-label="Expand the Explorer"
              title="Expand the Explorer"
              onclick={toggleExplorerRail}
              class="flex flex-col items-center gap-3 rounded-md pb-3 pt-1 text-fg-faint transition-colors hover:bg-fg/[0.05] hover:text-fg focus-visible:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
            >
              <span class="flex h-7 w-7 items-center justify-center">
                <svg
                  class="h-3.5 w-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </span>
              <span
                class="text-[10px] font-semibold uppercase tracking-[0.14em] [writing-mode:vertical-rl]"
                aria-hidden="true">Explorer</span
              >
            </button>
          </div>
        {/if}
      </aside>
      {#if !explorerCollapsed}
        <PanelResizeHandle
          class="hidden fine:block"
          label="Resize the Explorer"
          side="left"
          min={EXPLORER_BOUNDS.min}
          max={() => EXPLORER_BOUNDS.max}
          value={explorerWidth}
          measure={measureExplorer}
          onresize={(px) => (explorerWidth = px)}
          oncommit={(px) => explorerPanel.setWidth(px)}
          onreset={() => explorerPanel.setWidth(null)}
          oncollapse={() => {
            if (pinnedDocument) pinExplorerExpanded = false;
            else explorerPanel.setCollapsed(true);
          }}
          collapseLabel="Collapse the Explorer"
        />
      {/if}

      <!-- Canvas column — a persistent tab strip on top, then the canvas (SvelteFlow)
         or, when a node tab is active, the Scene editor mounted over the canvas
         area below the strip. The strip stays whether you're on the canvas OR
         editing; the Explorer (left), toolbar (above) and status bar (below) all
         stay put either way — integration, not takeover. -->
      <div
        data-builder-canvas-column
        class="relative flex min-w-0 flex-1 flex-col {mobileView !== 'canvas' && !showSettings
          ? 'coarse:hidden'
          : ''}"
      >
        <!-- Node tabs — builder chrome. On fine pointers (desktop) the strip is
           ALWAYS present so the Canvas (home) tab is a persistent anchor, even with
           zero open node tabs. On coarse/mobile it stays out of the way until a node
           tab exists (saves vertical space). `display: contents` keeps the strip a
           direct flex child of the column whichever way it shows. -->
        <div class={openTabs.length > 0 ? 'contents' : 'hidden fine:contents'}>
          <NodeTabBar
            tabs={tabViews}
            activeId={$selectedNodeId}
            onSelect={activateTab}
            onClose={closeTab}
            onPin={pinTab}
            onRename={requestSceneRename}
            onCanvas={showCanvas}
            canvasActive={!showNodeEditor}
            overflowMode={$settings.sceneTabOverflowMode}
          />
        </div>

        <!-- Canvas surface — SvelteFlow plus its floating controls/panels. The Scene
           editor overlays just this region (absolute inset-0) when a tab is active. -->
        <div
          class="graph-canvas relative min-h-0 flex-1"
          class:connecting-mode={$connectionState.isConnecting}
        >
          <SvelteFlow
            bind:nodes
            bind:edges
            {nodeTypes}
            {edgeTypes}
            onnodedragstart={handleNodeDragStart}
            onnodedragstop={handleNodeDragStop}
            onconnect={handleConnect}
            onconnectend={finishAddOutputDrag}
            isValidConnection={isValidCanvasConnection}
            onbeforedelete={handleBeforeDelete}
            ondelete={handleDelete}
            onnodeclick={handleNodeClick}
            onedgeclick={handleEdgeClick}
            onpaneclick={handlePaneClick}
            onpanecontextmenu={handlePaneContextMenu}
            onnodecontextmenu={handleNodeContextMenu}
            deleteKey="Delete"
            fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.3 }}
            minZoom={0.3}
            zoomOnDoubleClick={false}
            defaultEdgeOptions={{ type: 'smoothstep' }}
            onmove={(_e, vp) => (zoomPct = Math.round(vp.zoom * 100))}
          >
            {#if $settings.showGrid}
              <!-- variant switchable in Settings (default dots) -->
              <Background variant={backgroundVariant} />
            {/if}
            {#if $settings.showMinimap}
              <MiniMap width={150} height={100} nodeColor={minimapNodeColor} />
            {/if}
            <FlowController onReady={(api) => (flowApi = api)} />
          </SvelteFlow>

          {#if showEmptyCanvasHint}
            <!-- persistent empty-state floor (dd §3/§6): shows only on genuine emptiness; survives after the tour ends. -->
            <p
              class="pointer-events-none absolute left-1/2 top-4 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-surface/90 px-3.5 py-1.5 text-[12px] text-fg-faint shadow-sm"
            >
              Double-click Start to write your first scene
            </p>
          {/if}

          <!-- Desktop: one consolidated control bar (undo/redo, zoom, fit, minimap) -->
          <div class="absolute bottom-4 left-4 z-10 hidden fine:block">
            <CanvasControls
              zoom={zoomPct}
              onAddNode={() => createNode(smartCreatePosition())}
              onAutoLayout={handleAutoLayout}
              onZoomIn={() => flowApi?.zoomIn()}
              onZoomOut={() => flowApi?.zoomOut()}
              onFit={() => flowApi?.fitView({ padding: 0.2, duration: 300 })}
              minimapOn={$settings.showMinimap}
              onToggleMinimap={() =>
                settings.update((s) => ({ ...s, showMinimap: !s.showMinimap }))}
            />
          </div>

          <!-- Mobile: simple undo/redo (zoom is native pinch). Hidden in the dock
           variant — the dock has its own undo/redo so they don't overlap. -->
          {#if $settings.mobileLayout !== 'dock'}
            <div class="absolute bottom-4 right-4 z-10 fine:hidden">
              <UndoRedoControls />
            </div>
          {/if}

          <!-- Mobile FAB: add node (primary create) — bottom-left so it clears undo/redo -->
          <button
            class="absolute bottom-4 left-4 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-accent shadow-md active:bg-surface-2 fine:hidden"
            onclick={() => createNode(smartCreatePosition())}
            aria-label="Add node"
            title="Add node"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M12 4v16m8-8H4"
              /></svg
            >
          </button>

          <!-- Click-to-Connect Indicator -->
          {#if $connectionState.isConnecting}
            <div
              class="absolute left-1/2 top-4 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-accent px-4 py-2 text-accent-fg shadow-xl"
            >
              <svg
                class="h-5 w-5 animate-pulse"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
                />
              </svg>
              <span class="text-sm font-medium">
                Click a node to connect "{$connectionState.sourceOutputLabel}"
              </span>
              <button
                onclick={() => cancelConnection()}
                class="ml-2 rounded p-1 transition-colors hover:bg-black/20"
                title="Cancel (Esc)"
              >
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>
          {/if}

          <!-- (variables live in the Explorer's Variables tab — the floating
           VariablesPanel is retired; openVariables() routes there) -->

          <!-- Computed-variable definition editor (edit-once-use-everywhere) —
           floats like the Variables panel; ComputedEditor brings its own
           header/footer, so the Panel is bare chrome. -->
          {#if computedEditor !== false}
            <Panel
              class="fixed inset-0 z-[70] flex w-full flex-col fine:absolute fine:inset-auto fine:left-4 fine:top-4 fine:z-10 fine:max-h-[calc(100dvh-2rem)] fine:w-96"
            >
              <ComputedEditor
                id={computedEditor.id}
                onsaved={() => (computedEditor = false)}
                oncancel={() => (computedEditor = false)}
                onnavigate={(sceneId) => {
                  computedEditor = false;
                  selectNodeFromExplorer(sceneId);
                }}
              />
            </Panel>
          {/if}

          <!-- (node editor is docked below, as a sibling pane outside the canvas) -->

          <!-- Edge Info Panel -->
          {#if selectedEdgeId && selectedEdge}
            <Panel
              title="Edge Details"
              onclose={() => (selectedEdgeId = null)}
              class="absolute right-4 top-4 z-10 w-80"
            >
              <div class="space-y-3 p-4">
                <div>
                  <span class="mb-1 block text-xs font-medium text-fg-faint">From</span>
                  <span class="text-sm text-fg">{edgeSourceNode?.data.title ?? 'Unknown'}</span>
                </div>
                {#if edgeOutputLabel}
                  <div>
                    <span class="mb-1 block text-xs font-medium text-fg-faint">Choice</span>
                    <span class="text-sm text-fg">{edgeOutputLabel}</span>
                  </div>
                {/if}
                <div>
                  <span class="mb-1 block text-xs font-medium text-fg-faint">To</span>
                  <span class="text-sm text-fg">{edgeTargetNode?.data.title ?? 'Unknown'}</span>
                </div>
              </div>
              <div class="border-t border-border px-4 py-3">
                <button
                  onclick={() => {
                    removeEdge(selectedEdge.id);
                    selectedEdgeId = null;
                  }}
                  class="text-sm text-failure hover:underline"
                >
                  Delete this edge
                </button>
              </div>
            </Panel>
          {/if}

          <!-- Context Menu (node) -->
          {#if contextMenu}
            <ContextMenu
              x={contextMenu.x}
              y={contextMenu.y}
              items={getContextMenuItems(contextMenu.nodeId)}
              onClose={closeContextMenu}
            />
          {/if}

          <!-- Context Menu (canvas) -->
          {#if paneMenu}
            <ContextMenu
              x={paneMenu.x}
              y={paneMenu.y}
              items={getPaneMenuItems(paneMenu.x, paneMenu.y)}
              onClose={closeContextMenu}
            />
          {/if}

          <!-- Debug Panel -->
          {#if showDebugPanel}
            <div
              class="absolute bottom-4 right-4 z-[61] w-80 overflow-hidden rounded-xl border border-border bg-surface shadow-xl coarse:z-[71]"
            >
              <DebugPanel onclose={() => (showDebugPanel = false)} />
            </div>
          {/if}
          <!-- Scene editor — overlays the canvas surface (below the persistent tab
             strip) only while a node tab is active. On coarse pointers it goes
             full-screen (fixed) so mobile editing stays a clean takeover; on
             desktop it sits over the canvas with the Explorer/toolbar/status bar
             still visible. Lazy-loaded (the airy editor). -->
          {#if showNodeEditor && $selectedNodeId && SceneEditorComp}
            <div
              class="fullscreen-scene absolute inset-0 z-[60] bg-surface coarse:fixed coarse:z-[70]"
            >
              <!-- onnavigate: a References row inside the editor — same node-tab
                 switch the floating ComputedEditor host uses (peek tab). -->
              <SceneEditorComp
                bind:this={sceneEditor}
                nodeId={$selectedNodeId}
                onclose={showCanvas}
                onnavigate={selectNodeFromExplorer}
                onTestScene={testScene}
                autofocusTitle={$selectedNodeId === justCreatedNodeId}
                onTitleFocused={() => (justCreatedNodeId = null)}
                onHistoryUndo={undoFromSceneTitle}
                onHistoryRedo={redoFromSceneTitle}
                initialLens={initialSceneLens}
                onLensChange={persistSceneLens}
              />
            </div>
          {:else if showNodeEditor && $selectedNodeId && editorLoadFailed}
            <!-- The editor module failed to load (stale chunk / eval error). Never
               leave a blank editor: show an honest, recoverable message. -->
            <div
              class="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-surface px-6 text-center coarse:fixed coarse:z-[70]"
            >
              <p class="text-sm font-medium text-fg">The Scene editor failed to load.</p>
              <p class="max-w-sm text-xs text-fg-faint">
                This is usually transient: in development the dev server may have restarted and
                dropped the editor chunk. Retry to re-fetch it; if that keeps failing, reload the
                page.
              </p>
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  onclick={loadSceneEditor}
                  class="rounded-lg bg-accent-action px-3 py-1.5 text-xs font-medium text-accent-action-fg hover:opacity-90"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onclick={() => location.reload()}
                  class="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-inset"
                >
                  Reload
                </button>
                <button
                  type="button"
                  onclick={showCanvas}
                  class="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-fg-muted hover:bg-inset"
                >
                  Back to canvas
                </button>
              </div>
            </div>
          {/if}
        </div>
      </div>
    </div>

    <!-- Status bar — single line; on coarse pointers (mobile) condense words to
       icons/short labels so it never wraps or grows taller. -->
    <footer
      class="flex min-w-0 flex-nowrap items-center gap-5 overflow-hidden border-t border-border bg-surface px-4 py-2 text-xs text-fg-faint coarse:gap-2.5 coarse:py-1.5 coarse:text-[11px] sm:px-5"
    >
      <span class="flex shrink-0 items-center gap-1.5">
        <span class="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true"></span> Ready
      </span>
      <!-- nodes: icon + count on coarse, words on fine -->
      <span class="flex shrink-0 items-center gap-1">
        <svg
          class="h-3.5 w-3.5 coarse:inline fine:hidden"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="4" />
        </svg>
        <span class="sr-only">nodes:</span>
        {$currentScenario?.nodes.length ?? 0}<span class="coarse:hidden">
          {($currentScenario?.nodes.length ?? 0) === 1 ? 'node' : 'nodes'}</span
        >
      </span>
      <!-- paths: icon + count on coarse, words on fine -->
      <span class="flex shrink-0 items-center gap-1">
        <svg
          class="h-3.5 w-3.5 coarse:inline fine:hidden"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M6 3v6a3 3 0 0 0 3 3h9" />
          <path d="m15 9 3 3-3 3" />
        </svg>
        <span class="sr-only">paths:</span>
        {$currentScenario?.edges.length ?? 0}<span class="coarse:hidden">
          {($currentScenario?.edges.length ?? 0) === 1 ? 'path' : 'paths'}</span
        >
      </span>
      <div class="ml-auto flex shrink-0 items-center gap-2.5">
        {#if saveStatus === 'saving'}
          <span>Saving…</span>
        {:else}
          <span class="coarse:hidden">All changes saved locally</span>
          <span class="hidden coarse:inline">Saved</span>
        {/if}
        <span class="h-3 w-px bg-border" aria-hidden="true"></span>
        <!-- Debug panel toggle — icon-only affordance so the panel is reachable
           in every view without the browser-hijacked Ctrl+Shift+D shortcut. -->
        <button
          type="button"
          onclick={() => (showDebugPanel = !showDebugPanel)}
          title="Debug panel"
          aria-label="Debug panel"
          aria-pressed={showDebugPanel}
          class="hidden shrink-0 rounded p-0.5 text-fg-faint transition-colors hover:text-fg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent aria-pressed:text-accent fine:inline-flex"
        >
          <svg
            class="h-3.5 w-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m8 2 1.88 1.88" />
            <path d="M14.12 3.88 16 2" />
            <path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1" />
            <path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6" />
            <path d="M12 20v-9" />
            <path d="M6.53 9C4.6 8.8 3 7.1 3 5" />
            <path d="M6 13H2" />
            <path d="M3 21c0-2.1 1.7-3.9 3.8-4" />
            <path d="M20.97 5c0 2.1-1.6 3.8-3.5 4" />
            <path d="M22 13h-4" />
            <path d="M17.2 17c2.1.1 3.8 1.9 3.8 4" />
          </svg>
        </button>
        <span class="hidden h-3 w-px bg-border fine:inline-block" aria-hidden="true"></span>
        <SecurityBadge />
      </div>
    </footer>

    {#if $settings.mobileLayout === 'expanded'}
      <!-- Variant: expanded bottom bar — all key actions surfaced directly, no More sheet -->
      <nav
        class="relative z-[60] grid grid-cols-5 border-t border-border bg-surface fine:hidden"
        style="padding-bottom: env(safe-area-inset-bottom);"
      >
        <button
          class="flex min-h-[52px] flex-col items-center justify-center gap-0.5 {mobileView ===
          'outline'
            ? 'text-accent'
            : 'text-fg-faint'}"
          onclick={() => (mobileView = 'outline')}
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4 6h16M4 12h16M4 18h16"
            /></svg
          >
          <span class="text-[11px] font-medium">Explorer</span>
        </button>
        <button
          class="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-fg-faint"
          onclick={openVariables}
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
            /></svg
          >
          <span class="text-[11px] font-medium">Variables</span>
        </button>
        <button
          class="flex min-h-[52px] flex-col items-center justify-center gap-0.5 {mobileView ===
          'canvas'
            ? 'text-accent'
            : 'text-fg-faint'}"
          onclick={() => (mobileView = 'canvas')}
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><rect x="3" y="4" width="18" height="16" rx="2" stroke-width="2" /><circle
              cx="12"
              cy="12"
              r="2.5"
              stroke-width="2"
            /></svg
          >
          <span class="text-[11px] font-medium">Canvas</span>
        </button>
        <button
          class="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-fg-faint"
          onclick={(event) => openSettings({ kind: 'root' }, event.currentTarget)}
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
            /><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
            /></svg
          >
          <span class="text-[11px] font-medium">Settings</span>
        </button>
        <button
          class="flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-fg-faint"
          onclick={handleAutoLayout}
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            ><path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4 6h16M4 10h10M4 14h16M4 18h10"
            /></svg
          >
          <span class="text-[11px] font-medium">Layout</span>
        </button>
      </nav>
    {:else if $settings.mobileLayout === 'dock'}
      <!-- Variant: floating rounded dock (Excalidraw-style) over the canvas -->
      <nav
        class="pointer-events-none fixed inset-x-0 z-[60] flex justify-center fine:hidden"
        style="bottom: calc(2.5rem + env(safe-area-inset-bottom));"
      >
        <div
          class="pointer-events-auto flex max-w-[calc(100vw-1.5rem)] items-center gap-0.5 overflow-x-auto rounded-2xl border border-border bg-surface p-1.5 shadow-xl"
        >
          <button
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-fg-muted hover:bg-surface-2 disabled:opacity-40"
            onclick={() => undo()}
            disabled={!$canUndo}
            aria-label="Undo"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6"
              /></svg
            >
          </button>
          <button
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-fg-muted hover:bg-surface-2 disabled:opacity-40"
            onclick={() => redo()}
            disabled={!$canRedo}
            aria-label="Redo"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M21 10h-10a8 8 0 00-8 8v2M21 10l-6 6m6-6l-6-6"
              /></svg
            >
          </button>
          <div class="mx-1 h-6 w-px shrink-0 bg-border"></div>
          <button
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl {mobileView ===
            'canvas'
              ? 'bg-surface-2 text-accent'
              : 'text-fg-muted'}"
            onclick={() => (mobileView = 'canvas')}
            aria-label="Canvas"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><rect x="3" y="4" width="18" height="16" rx="2" stroke-width="2" /><circle
                cx="12"
                cy="12"
                r="2.5"
                stroke-width="2"
              /></svg
            >
          </button>
          <button
            class="flex h-11 w-11 items-center justify-center rounded-xl {mobileView === 'outline'
              ? 'bg-surface-2 text-accent'
              : 'text-fg-muted'}"
            onclick={() => (mobileView = 'outline')}
            aria-label="Explorer"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M4 6h16M4 12h16M4 18h16"
              /></svg
            >
          </button>
          <div class="mx-1 h-6 w-px bg-border"></div>
          <button
            class="flex h-11 w-11 items-center justify-center rounded-xl text-fg-muted hover:bg-surface-2"
            onclick={openVariables}
            aria-label="Variables"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
              /></svg
            >
          </button>
          <button
            class="flex h-11 w-11 items-center justify-center rounded-xl text-fg-muted hover:bg-surface-2"
            onclick={(event) => openSettings({ kind: 'root' }, event.currentTarget)}
            aria-label="Settings"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
              /><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              /></svg
            >
          </button>
          <button
            class="flex h-11 w-11 items-center justify-center rounded-xl text-fg-muted hover:bg-surface-2"
            onclick={handleAutoLayout}
            aria-label="Auto-layout"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M4 6h16M4 10h10M4 14h16M4 18h10"
              /></svg
            >
          </button>
        </div>
      </nav>
    {:else}
      <!-- Variant (default): bottom tab bar + More sheet. The full-screen node editor
         sits above it with its own Done bar — switch view in the thumb zone -->
      <nav
        class="relative z-[60] flex border-t border-border bg-surface fine:hidden"
        style="padding-bottom: env(safe-area-inset-bottom);"
      >
        {#each [['outline', 'Explorer', 'M4 6h16M4 12h16M4 18h16'], ['canvas', 'Canvas', 'M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z']] as [id, label, d]}
          <button
            class="flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 {mobileView ===
            id
              ? 'text-accent'
              : 'text-fg-faint'}"
            onclick={() => (mobileView = id as typeof mobileView)}
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
              ><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" {d} /></svg
            >
            <span class="text-[11px] font-medium">{label}</span>
          </button>
        {/each}
        <button
          class="flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-fg-faint"
          onclick={() => (showMoreSheet = !showMoreSheet)}
          aria-label="More tools"
        >
          <svg class="h-5 w-5" fill="currentColor" viewBox="0 0 24 24"
            ><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle
              cx="19"
              cy="12"
              r="1.6"
            /></svg
          >
          <span class="text-[11px] font-medium">More</span>
        </button>
      </nav>

      <!-- Mobile "More" sheet — Auto-layout / Variables / Settings, in thumb reach -->
      {#if showMoreSheet}
        <button
          class="fixed inset-0 z-40 bg-black/50 fine:hidden"
          aria-label="Close menu"
          onclick={() => (showMoreSheet = false)}
        ></button>
        <div
          class="fixed inset-x-0 bottom-0 z-50 touch-none select-none rounded-t-2xl border-t border-border bg-surface fine:hidden"
          style="padding-bottom: calc(52px + 0.75rem + env(safe-area-inset-bottom)); overscroll-behavior: none; transform: translateY({sheetDragY}px); transition: {sheetDragY
            ? 'none'
            : 'transform 0.2s ease'};"
          ontouchstart={sheetTouchStart}
          ontouchmove={sheetTouchMove}
          ontouchend={sheetTouchEnd}
        >
          <!-- grab handle (swipe anywhere on the sheet to dismiss) -->
          <div class="flex cursor-grab justify-center py-2.5">
            <div class="h-1.5 w-10 rounded-full bg-border-strong"></div>
          </div>
          <div class="space-y-1 px-2 pb-2">
            <button
              class="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-left text-fg hover:bg-surface-2"
              onclick={() => {
                showMoreSheet = false;
                handleAutoLayout();
              }}
            >
              <svg
                class="h-5 w-5 text-fg-muted"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"
                /></svg
              >
              <span class="text-sm font-medium">Auto-layout</span>
            </button>
            <button
              class="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-left text-fg hover:bg-surface-2"
              onclick={openVariables}
            >
              <svg
                class="h-5 w-5 text-fg-muted"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4"
                /></svg
              >
              <span class="text-sm font-medium">Variables</span>
            </button>
            {#if mobileModeCoarsePointer || mobileModeViewportWidth < MOBILE_MODE_WIDTH_BREAKPOINT}
              <!-- One-tap back to the Lightweight reader (§1c: the switch is
                 reachable BOTH ways without opening Settings) — only offered
                 on a phone-sized/coarse viewport, mirroring the Lite header's
                 own "Full editor" chip. -->
              <button
                class="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-left text-fg hover:bg-surface-2"
                onclick={() => {
                  showMoreSheet = false;
                  updateSetting('mobileMode', 'lite');
                }}
              >
                <svg
                  class="h-5 w-5 text-fg-muted"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  ><path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s4.332.477 5.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.746 0 3.332.477 4.5 1.253v13C19.832 18.477 18.246 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                  /></svg
                >
                <span class="text-sm font-medium">Lightweight reader</span>
              </button>
            {/if}
            <button
              class="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-left text-fg hover:bg-surface-2"
              onclick={(event) => openSettings({ kind: 'root' }, event.currentTarget)}
            >
              <svg
                class="h-5 w-5 text-fg-muted"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                /><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                /></svg
              >
              <span class="text-sm font-medium">Settings</span>
            </button>
            <div class="my-1 border-t border-border"></div>
            <button
              class="flex min-h-[52px] w-full items-center gap-3 rounded-lg px-3 text-left text-fg-muted hover:bg-surface-2"
              onclick={() => {
                showMoreSheet = false;
                exitToWorkspaces();
              }}
            >
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"
                ><path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M10 19l-7-7m0 0l7-7m-7 7h18"
                /></svg
              >
              <span class="text-sm font-medium">Back to Workspaces</span>
            </button>
          </div>
        </div>
      {/if}
    {/if}
  </div>
{/if}

{#if pinnedDocument && pinnedReference}
  {#key `${pinnedReference.scenarioId}:${pinnedReference.documentId}`}
    <PinnedSupportDocument
      bind:this={referencePane}
      bind:paneWidth={referenceWidth}
      inert={showSettings}
      document={pinnedDocument}
      scenarioId={pinnedReference.scenarioId}
      otherContentLength={referenceOtherContent}
      position={referencePositions.get(pinnedDocument.id)}
      {saveStatus}
      lite={isLiteMode}
      onclose={unpinReference}
    />
  {/key}
{/if}

<ConfirmDialog />

{#if showSettings && settingsTarget}
  <BuilderSettingsSheet
    bind:this={settingsSheet}
    target={settingsTarget}
    requestNonce={settingsRequestNonce}
    {saveStatus}
    pinnedId={pinnedDocument?.id ?? null}
    positions={referencePositions}
    onclose={() => closeSettings()}
    onreplaytour={() => {
      closeSettings({ restoreFocus: !isLiteMode });
      if (isLiteMode) updateSetting('mobileMode', 'full');
    }}
    onpin={pinReference}
    onactivatepinned={() => {
      if (closeSettings({ restoreFocus: false })) void referencePane?.reveal();
    }}
  />
{/if}

{#if scenarioExportMessage}
  <p
    role="status"
    class="fixed bottom-14 left-1/2 z-[90] -translate-x-1/2 rounded-lg border border-border bg-surface px-4 py-2 text-sm text-fg-muted"
  >
    {scenarioExportMessage}
  </p>
{/if}

{#if activeBuilderNotice}
  <div
    class="pointer-events-none fixed bottom-16 left-1/2 z-[80] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-medium text-fg shadow-lg"
    role={activeBuilderNotice.role}
    aria-live="polite"
    data-builder-notice={activeBuilderNotice.kind}
    data-ai-edit-kit-local-failure={activeBuilderNotice.kind === 'ai-edit-kit-failure'
      ? ''
      : undefined}
    data-ai-changes-result-notice={activeBuilderNotice.result
      ? activeBuilderNotice.result.ok
        ? 'saved'
        : 'rejected'
      : undefined}
    data-ai-changes-result-scenario-id={activeBuilderNotice.result?.scenarioId}
    data-ai-changes-result-fingerprint={activeBuilderNotice.result?.ok
      ? activeBuilderNotice.result.resultFingerprint
      : undefined}
  >
    {#if activeBuilderNotice.kind === 'ai-changes-saved'}
      <span class="text-success">{activeBuilderNotice.message}</span>
      Undo and redo are available.
    {:else if activeBuilderNotice.kind === 'saved'}
      <span class="text-success">✓</span> {activeBuilderNotice.message}
    {:else}
      <span class:text-failure={activeBuilderNotice.role === 'alert'}
        >{activeBuilderNotice.message}</span
      >
    {/if}
  </div>
{/if}

{#if AiChangesModalComp}
  <AiChangesModalComp
    open={showAiChangesModal}
    closeRequest={aiChangesCloseRequest}
    restoreFocusTo={aiChangesRestoreFocus}
    onclose={closeAiChangesReview}
    onbusychange={(busy) => (aiChangesBusy = busy)}
    onapplystatechange={handleAiChangesApplyState}
    onprepareeditkit={openAiEditKit}
  />
{/if}

{#if AiEditKitModalComp && aiEditKitRequest}
  <AiEditKitModalComp
    open={showAiEditKitModal}
    scenario={aiEditKitRequest.scenario}
    mode={aiEditKitRequest.mode}
    expectedFingerprint={aiEditKitRequest.expectedFingerprint}
    restoreFocusTo={aiEditKitRestoreFocus}
    onclose={closeAiEditKit}
  />
{/if}

<style>
  .builder-base.has-reference {
    width: calc(100% - var(--reference-width));
  }
  @media (max-width: 767px), (pointer: coarse) {
    .builder-base.has-reference {
      width: 100%;
    }
  }
  @media (pointer: coarse) {
    .has-reference .fullscreen-scene {
      bottom: calc(3.5rem + env(safe-area-inset-bottom, 0px));
    }
  }
  @media (max-width: 767px) and (pointer: fine) {
    .has-reference {
      padding-bottom: 3.5rem;
    }
  }

  :global(.svelte-flow) {
    width: 100%;
    height: 100%;
  }

  /* Hand ALL multi-touch to the canvas pan/zoom engine so the browser's native
     two-finger pan doesn't run concurrently and fight it — this is what made the
     dots "scroll like crazy" on pinch-zoom-out. Scoped to the canvas only; the
     side panels / sheets / node editor keep native touch scrolling. */
  :global(.svelte-flow__pane),
  :global(.svelte-flow__viewport) {
    touch-action: none;
  }

  /* Feedback only: the flow still owns every pan, selection and drag gesture.
     FlowController projects its live state without a second gesture store. */
  .graph-canvas {
    --graph-pane-cursor: default;
    --graph-node-cursor: default;
    --graph-hover-outline: rgb(var(--border-strong));
    --graph-target-outline: rgb(var(--success));
  }

  .graph-canvas:has(:global([data-flow-pan-key='true'])) {
    --graph-pane-cursor: grab;
  }

  .graph-canvas:has(:global(.svelte-flow__pane.selection)) {
    --graph-pane-cursor: crosshair;
  }

  .graph-canvas.connecting-mode,
  .graph-canvas:has(:global([data-flow-connecting='true'])) {
    --graph-pane-cursor: crosshair;
    --graph-node-cursor: crosshair;
  }

  .graph-canvas :global(.svelte-flow .svelte-flow__pane) {
    cursor: var(--graph-pane-cursor);
  }

  .graph-canvas :global(.svelte-flow .svelte-flow__node) {
    cursor: var(--graph-node-cursor);
  }

  /* These controls stand aside for the card's destination click while armed.
     Expansion controls still consume their own click and keep their pointer. */
  .graph-canvas :global(.connection-active .add-path),
  .graph-canvas :global(.connection-active .output-pill),
  .graph-canvas :global(.connection-active .lr-output-row) {
    cursor: crosshair;
  }

  .graph-canvas :global(.svelte-flow .svelte-flow__pane.dragging),
  .graph-canvas :global(.svelte-flow .svelte-flow__node.dragging) {
    cursor: grabbing;
  }

  .graph-canvas :global(.svelte-flow__node:focus-visible) {
    outline: 2px solid rgb(var(--accent-strong));
    outline-offset: 4px;
    border-radius: 8px;
  }

  .graph-canvas :global(.svelte-flow__node button:focus-visible) {
    outline: 2px solid rgb(var(--accent-strong));
    outline-offset: 2px;
  }

  .graph-canvas :global(.svelte-flow__node:has(.valid-connection-target):focus-visible) {
    outline: 3px solid var(--graph-target-outline);
    outline-offset: 4px;
  }

  @media (hover: hover) and (pointer: fine) {
    .graph-canvas :global(.svelte-flow__node:not(.selected):not(:has(.connection-active)):hover) {
      outline: 1px solid var(--graph-hover-outline);
      outline-offset: 3px;
      border-radius: 8px;
    }

    .graph-canvas :global(.svelte-flow__node:has(.valid-connection-target):hover) {
      outline: 3px solid var(--graph-target-outline);
      outline-offset: 4px;
      border-radius: 8px;
    }
  }

  :global(.svelte-flow__edge-path) {
    stroke: rgb(var(--border-strong));
    stroke-width: 2;
  }

  /* Selected edge styling */
  :global(.svelte-flow__edge.selected .svelte-flow__edge-path) {
    stroke: rgb(var(--accent-strong));
    stroke-width: 3;
  }
</style>
